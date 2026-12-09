import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { AppDeps } from "../app.ts";
import type { CareEngine } from "../care/engine.ts";
import type { ReferralService } from "../care/referral.ts";
import { checkRedeem, logVoucherEvent } from "../care/voucher.ts";
import { checkPromoUse, findPromoByCode, insertPromoUse } from "../care/promotion.ts";
import { inList, loadGroups } from "../care/customers.ts";
import { now, runAsSystem, setRequestScope, tx } from "../db.ts";

import { HttpError, bad, requirePerm } from "../http.ts";
import { parseDate } from "./care.ts";

/**
 * Cổng nhận dữ liệu bán hàng từ phần mềm POS (VD ZENPOS): mỗi đơn → một lần mua của khách (khớp theo SĐT),
 * kèm mã ưu đãi đã dùng (nếu có). Xác thực bằng khoá bí mật trong header `x-api-key`.
 * Tài liệu cho bên tích hợp: docs/tich-hop-pos.md
 */
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const normPhone = (p: string) => p.replace(/\D/g, "").replace(/^84/, "0");

type IntegrationSetting = { tokenHash: string; last4: string; createdAt: number };

export async function integrationRoutes(app: FastifyInstance, deps: AppDeps & { care: CareEngine; referral: ReferralService }) {
  const { db, care, referral } = deps;

  const getSetting = async () => {
    const r = (await db.prepare("SELECT value FROM settings WHERE key = 'integration'").get()) as { value: string } | undefined;
    return r ? (JSON.parse(r.value) as IntegrationSetting) : null;
  };

  /**
   * Khoá tích hợp riêng cho từng đơn vị: tìm đơn vị có khoá khớp (phạm vi hệ thống), rồi chuyển yêu cầu
   * sang phạm vi đơn vị đó — mọi dữ liệu đọc/ghi sau đó chỉ thuộc đơn vị của khoá.
   */
  const requireKey = async (req: FastifyRequest) => {
    const key = req.headers["x-api-key"];
    if (typeof key !== "string" || !key) throw new HttpError(401, "Thiếu hoặc sai khoá tích hợp");
    const hash = sha256(key);
    const rows = (await runAsSystem(() =>
      db
        .prepare(
          `SELECT s.unit_id, s.value FROM settings s JOIN units n ON n.id = s.unit_id
           WHERE s.key = 'integration' AND n.active = 1 AND s.value::jsonb ->> 'tokenHash' = ?`,
        )
        .all(hash),
    )) as { unit_id: number; value: string }[];
    const hit = rows.find((r) => {
      const a = Buffer.from(hash);
      const b = Buffer.from((JSON.parse(r.value) as IntegrationSetting).tokenHash);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    });
    if (!hit || !req.scope) throw new HttpError(401, "Thiếu hoặc sai khoá tích hợp");
    setRequestScope(req.scope.store, { kind: "unit", unitId: hit.unit_id });
    return hit.unit_id;
  };

  app.get("/care/integration", async (req) => {
    requirePerm(req, "INTEGRATION_MANAGE");
    const s = await getSetting();
    return s ? { enabled: true, last4: s.last4, createdAt: s.createdAt } : { enabled: false };
  });

  /** Tạo khoá mới (khoá cũ hết hiệu lực). Khoá chỉ hiện MỘT lần. */
  app.post("/care/integration/token", async (req) => {
    requirePerm(req, "INTEGRATION_MANAGE");
    const token = `zps_${crypto.randomBytes(24).toString("base64url")}`;
    const s: IntegrationSetting = { tokenHash: sha256(token), last4: token.slice(-4), createdAt: now() };
    await db.prepare("INSERT INTO settings (key, value) VALUES ('integration', ?) ON CONFLICT(unit_id, key) DO UPDATE SET value = excluded.value").run(JSON.stringify(s));
    return { token, last4: s.last4, createdAt: s.createdAt };
  });

  app.delete("/care/integration/token", async (req) => {
    requirePerm(req, "INTEGRATION_MANAGE");
    await db.prepare("DELETE FROM settings WHERE key = 'integration'").run();
    return { ok: true };
  });

  app.post("/integrations/purchases", async (req) => {
    const unitId = await requireKey(req);
    const b = req.body as { orders?: unknown } | null;
    const orders = b && Array.isArray(b.orders) ? b.orders : null;
    if (!orders) throw bad('Cần trường "orders" là danh sách đơn hàng');
    if (orders.length > 500) throw bad("Tối đa 500 đơn mỗi lần gửi");

    const convsByPhone = (await db.prepare("SELECT id, phone FROM conversations WHERE thread_type = 0 AND phone IS NOT NULL").all()) as { id: number; phone: string }[];
    const groups = await loadGroups(db);
    const services = (await db.prepare("SELECT id, name FROM services").all()) as { id: number; name: string }[];
    const ins = db.prepare(
      `INSERT OR IGNORE INTO purchases (conversation_id, service_id, amount_vnd, performed_at, note, source, external_ref, created_at)
       VALUES (?, ?, ?, ?, ?, 'pos', ?, ?)`,
    );
    const results: { ref: string; status: "created" | "duplicate" | "no_customer" | "invalid"; error?: string; voucher?: string }[] = [];

    for (const raw of orders) {
      const o = (raw ?? {}) as Record<string, unknown>;
      const ref = typeof o.ref === "string" || typeof o.ref === "number" ? String(o.ref).slice(0, 100) : "";
      const phone = typeof o.phone === "string" ? normPhone(o.phone) : "";
      const amount = o.amountVnd === undefined || o.amountVnd === null ? null : Number(o.amountVnd);
      const at = orderTime(o);
      if (!ref || !phone || at === null || (amount !== null && (!Number.isFinite(amount) || amount < 0))) {
        results.push({ ref, status: "invalid", error: "Cần ref, phone, date (hoặc performedAt) hợp lệ" });
        continue;
      }
      const match = convsByPhone.find((c) => normPhone(c.phone) === phone);
      if (!match) {
        results.push({ ref, status: "no_customer" });
        continue;
      }
      const svcName = typeof o.service === "string" ? o.service.trim().slice(0, 200) : "";
      let svc = svcName ? services.find((s) => s.name.toLowerCase() === svcName.toLowerCase()) : undefined;
      if (!svc && svcName) {
        svc = (await db.prepare("INSERT INTO services (name, created_at) VALUES (?, ?) RETURNING id, name").get(svcName, now())) as { id: number; name: string };
        services.push(svc);
      }
      // Một SĐT = một khách (dù nhắn với nhiều số Zalo): ghi MỘT lần mua vào hội thoại chính (khách nhắn gần nhất)
      const ids = groups.groupOf(match.id);
      const cid = groups.primaryOf(match.id);
      const key = `${ref}|g${groups.anchorOf(match.id)}`;
      // Chống trùng cả với dữ liệu cũ (trước khi gộp khách, khoá có dạng <ref>|c<id hội thoại>)
      const dup = await db
        .prepare(`SELECT 1 FROM purchases WHERE source = 'pos' AND external_ref IN (?, ${inList(ids)})`)
        .get(key, ...ids.map((i) => `${ref}|c${i}`));
      const created = dup ? 0 : Number((await ins.run(cid, svc?.id ?? null, amount, at, `Đơn POS ${ref}`, key, now())).changes);
      if (created && at <= now()) await referral.onPurchase(cid);
      const r: (typeof results)[number] = { ref, status: created ? "created" : "duplicate" };
      // Đơn có dùng mã ưu đãi: đánh dấu đã dùng (chỉ khi mã thuộc đúng khách và còn hiệu lực)
      const code = typeof o.voucherCode === "string" ? o.voucherCode.trim().toUpperCase() : "";
      if (code && created) {
        const v = (await db.prepare("SELECT * FROM vouchers WHERE code = ? AND unit_id = ?").get(code, unitId)) as
          | { id: number; conversation_id: number; kind: "percent" | "amount"; value: number; min_spend_vnd: number; status: "issued" | "redeemed" | "expired" | "void"; expires_at: number }
          | undefined;
        const promo = v ? undefined : await findPromoByCode(db, code);
        if (promo) {
          // Mã chung của chương trình khuyến mãi: ghi một lượt dùng (đơn POS giữ nguyên nếu sau này hoàn tác)
          try {
            const bill = Number(o.billVnd ?? amount ?? 0);
            await tx(db, async () => {
              const t = now();
              const { discountVnd } = await checkPromoUse(db, promo, cid, bill, t);
              await insertPromoUse(db, {
                promotionId: promo.id,
                conversationId: cid,
                billVnd: bill,
                discountVnd,
                purchaseId: null,
                note: `Đơn POS ${ref}`,
                source: "pos",
                externalRef: ref,
                usedBy: null,
                at: t,
              });
            });
            r.voucher = "redeemed";
          } catch (e) {
            r.voucher = `rejected: ${e instanceof Error ? e.message : String(e)}`;
          }
        } else {
          try {
            if (!v || !ids.includes(v.conversation_id)) throw new Error("Mã không thuộc khách này");
            const bill = Number(o.billVnd ?? amount ?? 0);
            const { discountVnd } = checkRedeem(
              { conversationId: v.conversation_id, kind: v.kind, value: v.value, minSpendVnd: v.min_spend_vnd, status: v.status, expiresAt: v.expires_at },
              null,
              bill,
              now(),
            );
            await tx(db, async () => {
              const t = now();
              const u = await db
                .prepare(
                  "UPDATE vouchers SET status = 'redeemed', redeemed_at = ?, bill_vnd = ?, discount_vnd = ?, redeem_source = 'pos', redeem_note = ? WHERE id = ? AND status = 'issued'",
                )
                .run(t, bill, discountVnd, `Đơn POS ${ref}`, v.id);
              if (!u.changes) throw new Error("Mã vừa được sử dụng");
              await logVoucherEvent(db, v.id, "redeemed", null, { source: "pos", ref, billVnd: bill, discountVnd }, t);
            });
            r.voucher = "redeemed";
          } catch (e) {
            r.voucher = `rejected: ${e instanceof Error ? e.message : String(e)}`;
          }
        }
      }
      results.push(r);
    }
    await care.expireVouchers();
    return {
      received: orders.length,
      created: results.filter((r) => r.status === "created").length,
      results,
    };
  });
}

/** Thời điểm đơn: performedAt (ms), hoặc date "YYYY-MM-DD" / "DD/MM/YYYY" / ISO đầy đủ có giờ. */
function orderTime(o: Record<string, unknown>): number | null {
  if (typeof o.performedAt === "number" && Number.isFinite(o.performedAt)) return o.performedAt;
  if (typeof o.date !== "string") return null;
  const d = o.date.trim();
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(d) || /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(d)) return parseDate(d);
  const t = Date.parse(d);
  return Number.isNaN(t) ? null : t;
}

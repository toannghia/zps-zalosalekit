import type { FastifyInstance, FastifyRequest } from "fastify";
import type { AppDeps } from "../app.ts";
import type { CareEngine } from "../care/engine.ts";
import type { ReferralService } from "../care/referral.ts";
import { groupIdsOf } from "../care/customers.ts";
import { DAY } from "../care/segments.ts";
import { checkRedeem, expiryFor, logVoucherEvent, normalizeCode, VoucherError } from "../care/voucher.ts";
import { now, tx } from "../db.ts";
import { HttpError, bad, body, forbidden, intParam, me, notFound, requirePerm, str } from "../http.ts";
import { getAccess } from "../permissions.ts";
import { loadConversationFor } from "../views.ts";
import { promoUsesBetween } from "./promotions.ts";
import { parseDate, stateOf, VOUCHER_SELECT, voucherOrigin, voucherView, type VoucherRow } from "./care.ts";

/**
 * Quản lý & xác nhận mã ưu đãi.
 *  - Tra mã / xác nhận dùng mã: nhân viên thấy khách và được gửi tin (như trước), HOẶC có quyền
 *    "Xác nhận mã ưu đãi" trên số Zalo của khách (thu ngân/lễ tân không cần phụ trách khách).
 *  - Danh sách, báo cáo, xuất file, huỷ, gia hạn, hoàn tác: chỉ admin.
 * Mọi thay đổi trạng thái đều ghi vào voucher_events.
 */
const VN = 7 * 3_600_000;
const dayStart = (t: number) => Math.floor((t + VN) / DAY) * DAY - VN;

type Filter = { status?: string; q?: string; origin?: string; from?: string; to?: string; dateField?: string };

export async function voucherRoutes(app: FastifyInstance, deps: AppDeps & { care: CareEngine; referral: ReferralService }) {
  const { db, care, referral } = deps;

  const findVoucher = async (code: string) => (await db.prepare(`${VOUCHER_SELECT} WHERE v.code = ?`).get(normalizeCode(code))) as VoucherRow | undefined;

  /** Quyền của người xem với một mã. Không có quyền gì thì báo như không tồn tại. */
  const access = async (req: FastifyRequest, code: string) => {
    const v = await findVoucher(code);
    if (!v) throw notFound("Không tìm thấy mã ưu đãi");
    const u = me(req);
    if (u.role === "admin") return { v, canRedeem: true, chatId: v.conversation_id as number | null };
    // Khách gộp theo SĐT: xét mọi hội thoại của khách
    let canRedeem = false;
    let chatId: number | null = null;
    let found = false;
    for (const id of await groupIdsOf(db, v.conversation_id)) {
      const loaded = await loadConversationFor(db, u, id);
      if (loaded) {
        found = true;
        chatId ??= id;
        if (loaded.perms.canRedeemVoucher) canRedeem = true;
        continue;
      }
      const acc = (await db.prepare("SELECT zalo_account_id FROM conversations WHERE id = ?").get(id)) as { zalo_account_id: number } | undefined;
      if (acc && (await getAccess(db, u.id, acc.zalo_account_id))?.can_redeem_vouchers === 1) {
        found = true;
        canRedeem = true;
      }
    }
    if (!found) throw notFound("Không tìm thấy mã ưu đãi");
    return { v, canRedeem, chatId };
  };

  const events = async (voucherId: number) =>
    (
      (await db
        .prepare(
          `SELECT e.action, e.detail, e.created_at AS createdAt, u.display_name AS actorName
           FROM voucher_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.voucher_id = ? ORDER BY e.id`,
        )
        .all(voucherId)) as { detail: string | null }[]
    ).map((e) => ({ ...e, detail: e.detail ? JSON.parse(e.detail) : null }));

  const full = async (code: string, extra: { canRedeem: boolean; chatId: number | null }) => {
    const v = (await findVoucher(code))!;
    return { ...voucherView(v), events: await events(v.id), canRedeem: extra.canRedeem, chatId: extra.chatId };
  };

  // ----- Tra mã & xác nhận (thu ngân, lễ tân, nhân viên) -----
  app.get("/vouchers/:code", async (req) => {
    await care.expireVouchers();
    const a = await access(req, (req.params as { code: string }).code);
    return full(a.v.code, a);
  });

  /** Dùng mã khi khách thanh toán: tính số tiền giảm, ghi nhận lần mua (để đo khách quay lại). */
  app.post("/vouchers/:code/redeem", async (req) => {
    const u = me(req);
    await care.expireVouchers();
    const a = await access(req, (req.params as { code: string }).code);
    const v = a.v;
    if (!a.canRedeem) throw forbidden("Bạn chưa được cấp quyền xác nhận mã ưu đãi cho khách này");
    const b = body(req);
    const billVnd = Number(b.billVnd);
    const serviceId = b.serviceId === undefined || b.serviceId === null || b.serviceId === "" ? null : intParam(b.serviceId, "serviceId");
    const note = str(b, "note", { optional: true, max: 300 }) || null;
    const t = now();
    let discountVnd = 0;
    try {
      discountVnd = checkRedeem(stateOf(v), null, billVnd, t).discountVnd;
    } catch (e) {
      if (e instanceof VoucherError) throw new HttpError(409, e.message);
      throw e;
    }
    const record = b.recordPurchase !== false;
    await tx(db, async () => {
      let purchaseId: number | null = null;
      if (record) {
        purchaseId = Number(
          (await db
            .prepare(
              "INSERT INTO purchases (conversation_id, service_id, amount_vnd, performed_at, note, source, created_by, created_at) VALUES (?, ?, ?, ?, ?, 'manual', ?, ?)",
            )
            .run(v.conversation_id, serviceId, billVnd - discountVnd, t, `Dùng mã ${v.code}${note ? ` – ${note}` : ""}`, u.id, t)).lastInsertRowid,
        );
      }
      const r = await db
        .prepare(
          `UPDATE vouchers SET status = 'redeemed', redeemed_at = ?, redeemed_by = ?, bill_vnd = ?, discount_vnd = ?, purchase_id = ?, redeem_note = ?, redeem_source = 'salekit'
           WHERE id = ? AND status = 'issued'`,
        )
        .run(t, u.id, billVnd, discountVnd, purchaseId, note, v.id);
      if (!r.changes) throw new HttpError(409, "Mã ưu đãi vừa được sử dụng");
      await logVoucherEvent(db, v.id, "redeemed", u.id, { billVnd, discountVnd, note }, t);
    });
    if (record) await referral.onPurchase(v.conversation_id);
    return full(v.code, a);
  });

  /** Lịch sử xác nhận trong một ngày: nhân viên thấy của mình, admin thấy tất cả. */
  app.get("/voucher-redemptions", async (req) => {
    const u = me(req);
    const q = req.query as { day?: string; all?: string };
    const t = q.day ? parseDate(q.day) : now();
    if (t === null) throw bad("Ngày không hợp lệ");
    const from = dayStart(t);
    const mine = u.role !== "admin" || q.all !== "1";
    const rows = (
      (await db
        .prepare(`${VOUCHER_SELECT} WHERE v.status = 'redeemed' AND v.redeemed_at >= ? AND v.redeemed_at < ? ${mine ? "AND v.redeemed_by = ?" : ""} ORDER BY v.redeemed_at DESC`)
        .all(...[from, from + DAY, ...(mine ? [u.id] : [])])) as VoucherRow[]
    ).map(voucherView);
    const promos = await promoUsesBetween(db, from, from + DAY, mine ? u.id : null);
    return {
      day: from,
      items: rows,
      promos,
      count: rows.length + promos.length,
      billVnd: rows.reduce((s, r) => s + (r.billVnd ?? 0), 0) + promos.reduce((s, r) => s + r.billVnd, 0),
      discountVnd: rows.reduce((s, r) => s + (r.discountVnd ?? 0), 0) + promos.reduce((s, r) => s + r.discountVnd, 0),
    };
  });

  // ----- Quản lý (admin) -----
  const filtered = async (f: Filter, limit: number) => {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (f.status) {
      if (!["issued", "redeemed", "expired", "void"].includes(f.status)) throw bad("Trạng thái không hợp lệ");
      where.push("v.status = ?");
      params.push(f.status);
    }
    if (f.q) {
      const like = `%${f.q.trim().replace(/[%_]/g, "")}%`;
      where.push("(v.code LIKE ? OR c.name LIKE ? OR c.nickname LIKE ?)");
      params.push(like.toUpperCase(), like, like);
    }
    const field = f.dateField === "redeemed" ? "v.redeemed_at" : "v.issued_at";
    if (f.from) {
      const t = parseDate(f.from);
      if (t === null) throw bad("Ngày bắt đầu không hợp lệ");
      where.push(`${field} >= ?`);
      params.push(dayStart(t));
    }
    if (f.to) {
      const t = parseDate(f.to);
      if (t === null) throw bad("Ngày kết thúc không hợp lệ");
      where.push(`${field} < ?`);
      params.push(dayStart(t) + DAY);
    }
    let rows = (await db.prepare(`${VOUCHER_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY v.id DESC LIMIT ?`).all(...params, limit)) as VoucherRow[];
    if (f.origin) rows = rows.filter((r) => voucherOrigin(r) === f.origin);
    return rows;
  };

  app.get("/care/vouchers", async (req) => {
    requirePerm(req, "VOUCHER_MANAGE");
    await care.expireVouchers();
    return (await filtered(req.query as Filter, 500)).map(voucherView);
  });

  app.get("/care/vouchers/stats", async (req) => {
    requirePerm(req, "VOUCHER_MANAGE");
    await care.expireVouchers();
    const q = req.query as Filter;
    const rows = await filtered({ from: q.from, to: q.to }, 100_000);
    const by = new Map<string, { origin: string; issued: number; redeemed: number; expired: number; void: number; billVnd: number; discountVnd: number }>();
    const staff = new Map<string, { name: string; count: number; discountVnd: number }>();
    const tot = { issued: 0, active: 0, redeemed: 0, expired: 0, void: 0, billVnd: 0, discountVnd: 0, pos: 0 };
    for (const r of rows) {
      const o = voucherOrigin(r);
      const g = by.get(o) ?? { origin: o, issued: 0, redeemed: 0, expired: 0, void: 0, billVnd: 0, discountVnd: 0 };
      if (r.status !== "void") (g.issued++, tot.issued++);
      if (r.status === "issued") tot.active++;
      if (r.status === "expired") (g.expired++, tot.expired++);
      if (r.status === "void") (g.void++, tot.void++);
      if (r.status === "redeemed") {
        g.redeemed++;
        tot.redeemed++;
        g.billVnd += r.bill_vnd ?? 0;
        g.discountVnd += r.discount_vnd ?? 0;
        tot.billVnd += r.bill_vnd ?? 0;
        tot.discountVnd += r.discount_vnd ?? 0;
        if (r.redeem_source === "pos") tot.pos++;
        const name = r.redeem_source === "pos" ? "Máy POS" : (r.redeemed_by_name ?? "—");
        const s = staff.get(name) ?? { name, count: 0, discountVnd: 0 };
        s.count++;
        s.discountVnd += r.discount_vnd ?? 0;
        staff.set(name, s);
      }
      by.set(o, g);
    }
    return {
      totals: { ...tot, redemptionRate: tot.issued ? tot.redeemed / tot.issued : 0 },
      byOrigin: [...by.values()].sort((a, b) => b.issued - a.issued),
      byStaff: [...staff.values()].sort((a, b) => b.count - a.count),
    };
  });

  app.get("/care/vouchers/export.csv", async (req, reply) => {
    requirePerm(req, "VOUCHER_MANAGE");
    await care.expireVouchers();
    const rows = (await filtered(req.query as Filter, 100_000)).map(voucherView);
    const STATUS: Record<string, string> = { issued: "Còn hiệu lực", redeemed: "Đã dùng", expired: "Hết hạn", void: "Đã huỷ" };
    const d = (t: number | null) => (t ? new Date(t + VN).toISOString().slice(0, 16).replace("T", " ") : "");
    const cell = (x: unknown) => {
      const s = x === null || x === undefined ? "" : String(x);
      return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    };
    const head = ["Mã", "Khách", "Ưu đãi", "Nguồn", "Ngày cấp", "Hạn dùng", "Trạng thái", "Ngày dùng", "Người xác nhận", "Hoá đơn", "Giảm", "Ghi chú"];
    const lines = rows.map((v) =>
      [
        v.code,
        v.customerName,
        v.offer,
        v.origin,
        d(v.issuedAt),
        d(v.expiresAt),
        STATUS[v.status],
        d(v.redeemedAt),
        v.redeemSource === "pos" ? "Máy POS" : (v.redeemedBy ?? ""),
        v.billVnd ?? "",
        v.discountVnd ?? "",
        v.status === "void" ? v.voidReason : v.redeemNote,
      ]
        .map(cell)
        .join(","),
    );
    reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="ma-uu-dai.csv"`);
    return `﻿${[head.join(","), ...lines].join("\n")}\n`;
  });

  app.post("/vouchers/:code/void", async (req) => {
    const u = requirePerm(req, "VOUCHER_MANAGE");
    const v = await findVoucher((req.params as { code: string }).code);
    if (!v) throw notFound("Không tìm thấy mã ưu đãi");
    const reason = str(body(req), "reason", { optional: true, max: 300 }) || "Huỷ thủ công";
    await tx(db, async () => {
      if (!(await db.prepare("UPDATE vouchers SET status = 'void', void_reason = ? WHERE id = ? AND status IN ('issued','expired')").run(reason, v.id)).changes)
        throw bad("Chỉ huỷ được mã chưa dùng");
      await logVoucherEvent(db, v.id, "void", u.id, { reason }, now());
    });
    return full(v.code, { canRedeem: true, chatId: v.conversation_id });
  });

  /** Gia hạn mã còn hiệu lực hoặc đã hết hạn: hạn mới = N ngày kể từ hôm nay. */
  app.post("/vouchers/:code/extend", async (req) => {
    const u = requirePerm(req, "VOUCHER_MANAGE");
    await care.expireVouchers();
    const v = await findVoucher((req.params as { code: string }).code);
    if (!v) throw notFound("Không tìm thấy mã ưu đãi");
    const days = Number(body(req).days);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw bad("Số ngày gia hạn phải từ 1 đến 365");
    const t = now();
    const to = expiryFor(t, days);
    await tx(db, async () => {
      if (!(await db.prepare("UPDATE vouchers SET status = 'issued', expires_at = ? WHERE id = ? AND status IN ('issued','expired')").run(to, v.id)).changes)
        throw bad("Chỉ gia hạn được mã chưa dùng và chưa huỷ");
      await logVoucherEvent(db, v.id, "extended", u.id, { from: v.expires_at, to, days }, t);
    });
    return full(v.code, { canRedeem: true, chatId: v.conversation_id });
  });

  /** Hoàn tác khi xác nhận nhầm: mã trở lại chưa dùng, xoá lần mua tạo ra lúc xác nhận. */
  app.post("/vouchers/:code/unredeem", async (req) => {
    const u = requirePerm(req, "VOUCHER_MANAGE");
    const v = await findVoucher((req.params as { code: string }).code);
    if (!v) throw notFound("Không tìm thấy mã ưu đãi");
    if (v.status !== "redeemed") throw bad("Mã này chưa được sử dụng");
    const reason = str(body(req), "reason", { max: 300 });
    const t = now();
    await tx(db, async () => {
      if (v.purchase_id) await db.prepare("DELETE FROM purchases WHERE id = ?").run(v.purchase_id);
      await db.prepare(
        `UPDATE vouchers SET status = CASE WHEN expires_at < ? THEN 'expired' ELSE 'issued' END,
           redeemed_at = NULL, redeemed_by = NULL, bill_vnd = NULL, discount_vnd = NULL, purchase_id = NULL, redeem_note = NULL, redeem_source = NULL
         WHERE id = ?`,
      ).run(t, v.id);
      await logVoucherEvent(
        db,
        v.id,
        "unredeemed",
        u.id,
        { reason, billVnd: v.bill_vnd, discountVnd: v.discount_vnd, redeemedAt: v.redeemed_at, by: v.redeem_source === "pos" ? "POS" : v.redeemed_by_name, purchaseRemoved: !!v.purchase_id },
        t,
      );
    });
    return full(v.code, { canRedeem: true, chatId: v.conversation_id });
  });
}

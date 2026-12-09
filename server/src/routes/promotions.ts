import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import type { ReferralService } from "../care/referral.ts";
import {
  checkPromoUse,
  describePromo,
  findPromoByCode,
  insertPromoUse,
  PROMO_STATE_LABEL,
  PromoError,
  promoState,
  validatePromotion,
  vnDayStr,
  type PromotionRow,
} from "../care/promotion.ts";
import { now, tx } from "../db.ts";
import { HttpError, bad, body, forbidden, intParam, me, notFound, requirePerm, str, type AuthedUser } from "../http.ts";
import { getAccess, maskPhone, visibilitySql } from "../permissions.ts";
import { loadConversationFor } from "../views.ts";

/**
 * Chương trình khuyến mãi (mã chung).
 *  - Tạo, sửa, tạm dừng, kết thúc, xoá, thống kê, xuất CSV, hoàn tác lượt dùng: chỉ admin.
 *  - Tra mã & ghi nhận lượt dùng ở quầy: admin hoặc nhân viên có quyền gửi tin / xác nhận mã trên ít nhất một số Zalo.
 */
const VN = 7 * 3_600_000;

type UseRow = {
  id: number;
  promotion_id: number;
  conversation_id: number | null;
  customer_name: string | null;
  bill_vnd: number;
  discount_vnd: number;
  purchase_id: number | null;
  note: string | null;
  source: "salekit" | "pos";
  external_ref: string | null;
  used_by: number | null;
  used_by_name: string | null;
  used_at: number;
  reverted_at: number | null;
  reverted_by_name: string | null;
  revert_reason: string | null;
  promo_code: string;
  promo_name: string;
};

const USE_SELECT = `SELECT pu.*, COALESCE(NULLIF(c.nickname, ''), c.name) AS customer_name, u.display_name AS used_by_name, rb.display_name AS reverted_by_name,
    p.code AS promo_code, p.name AS promo_name
  FROM promotion_uses pu JOIN promotions p ON p.id = pu.promotion_id LEFT JOIN conversations c ON c.id = pu.conversation_id
  LEFT JOIN users u ON u.id = pu.used_by LEFT JOIN users rb ON rb.id = pu.reverted_by`;

export const useView = (r: UseRow) => ({
  id: r.id,
  promotionId: r.promotion_id,
  code: r.promo_code,
  promotionName: r.promo_name,
  conversationId: r.conversation_id,
  customerName: r.customer_name,
  billVnd: r.bill_vnd,
  discountVnd: r.discount_vnd,
  note: r.note,
  source: r.source,
  externalRef: r.external_ref,
  usedBy: r.source === "pos" ? "Máy POS" : r.used_by_name,
  usedAt: r.used_at,
  revertedAt: r.reverted_at,
  revertedBy: r.reverted_by_name,
  revertReason: r.revert_reason,
  purchaseRecorded: !!r.purchase_id,
});

/** Lượt dùng mã khuyến mãi trong khoảng thời gian (cho tab "Đã xác nhận"). */
export async function promoUsesBetween(db: AppDeps["db"], from: number, to: number, userId: number | null) {
  return (
    (await db
      .prepare(`${USE_SELECT} WHERE pu.reverted_at IS NULL AND pu.used_at >= ? AND pu.used_at < ? ${userId !== null ? "AND pu.used_by = ?" : ""} ORDER BY pu.used_at DESC`)
      .all(...[from, to, ...(userId !== null ? [userId] : [])])) as UseRow[]
  ).map(useView);
}

export async function promotionRoutes(app: FastifyInstance, deps: AppDeps & { referral: ReferralService }) {
  const { db, referral } = deps;

  const promoErr = async <T>(fn: () => T | Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof PromoError) throw new HttpError(409, e.message);
      throw e;
    }
  };

  const totalsStmt = db.prepare(
    `SELECT COUNT(*) AS uses, COUNT(DISTINCT conversation_id) AS customers, COALESCE(SUM(bill_vnd), 0) AS billVnd, COALESCE(SUM(discount_vnd), 0) AS discountVnd
     FROM promotion_uses WHERE promotion_id = ? AND reverted_at IS NULL`,
  );
  type Totals = { uses: number; customers: number; billVnd: number; discountVnd: number };

  const view = async (p: PromotionRow, t = now()) => {
    const tot = (await totalsStmt.get(p.id)) as Totals;
    const state = promoState(p, tot.uses, t);
    return {
      id: p.id,
      name: p.name,
      code: p.code,
      kind: p.kind,
      value: p.value,
      maxDiscountVnd: p.max_discount_vnd,
      minSpendVnd: p.min_spend_vnd,
      offer: describePromo(p),
      startsAt: p.starts_at,
      endsAt: p.ends_at,
      startDate: vnDayStr(p.starts_at),
      endDate: vnDayStr(p.ends_at),
      maxUses: p.max_uses,
      perCustomer: p.per_customer,
      status: p.status,
      state,
      stateLabel: PROMO_STATE_LABEL[state],
      note: p.note,
      createdAt: p.created_at,
      stats: tot,
    };
  };

  const getPromo = async (id: number) => {
    const p = (await db.prepare("SELECT * FROM promotions WHERE id = ?").get(id)) as PromotionRow | undefined;
    if (!p) throw notFound("Không tìm thấy chương trình");
    return p;
  };

  const codeTaken = async (code: string, exceptId: number | null) =>
    !!(await db.prepare("SELECT 1 FROM promotions WHERE code = ? AND id IS DISTINCT FROM ?::bigint").get(code, exceptId)) ||
    !!(await db.prepare("SELECT 1 FROM vouchers WHERE code = ?").get(code));

  // ----- Quản lý (admin) -----
  app.get("/promotions", async (req) => {
    requirePerm(req, "PROMOTION_MANAGE");
    const t = now();
    return Promise.all(((await db.prepare("SELECT * FROM promotions ORDER BY id DESC").all()) as PromotionRow[]).map((p) => view(p, t)));
  });

  app.post("/promotions", async (req) => {
    const u = requirePerm(req, "PROMOTION_MANAGE");
    const p = await promoErr(() => validatePromotion(body(req)));
    if (await codeTaken(p.code, null)) throw bad(`Mã ${p.code} đã được dùng`);
    const t = now();
    const row = (await db
      .prepare(
        `INSERT INTO promotions (name, code, kind, value, max_discount_vnd, min_spend_vnd, starts_at, ends_at, max_uses, per_customer, status, note, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?) RETURNING *`,
      )
      .get(p.name, p.code, p.kind, p.value, p.maxDiscountVnd, p.minSpendVnd, p.startsAt, p.endsAt, p.maxUses, p.perCustomer, p.note, u.id, t, t)) as PromotionRow;
    return view(row);
  });

  app.patch("/promotions/:id", async (req) => {
    requirePerm(req, "PROMOTION_MANAGE");
    const old = await getPromo(intParam((req.params as { id: string }).id));
    const p = await promoErr(() => validatePromotion(body(req)));
    if (p.code !== old.code) {
      if (await db.prepare("SELECT 1 FROM promotion_uses WHERE promotion_id = ?").get(old.id)) throw bad("Chương trình đã có lượt dùng, không đổi được mã");
      if (await codeTaken(p.code, old.id)) throw bad(`Mã ${p.code} đã được dùng`);
    }
    const row = (await db
      .prepare(
        `UPDATE promotions SET name = ?, code = ?, kind = ?, value = ?, max_discount_vnd = ?, min_spend_vnd = ?, starts_at = ?, ends_at = ?, max_uses = ?, per_customer = ?, note = ?, updated_at = ?
         WHERE id = ? RETURNING *`,
      )
      .get(p.name, p.code, p.kind, p.value, p.maxDiscountVnd, p.minSpendVnd, p.startsAt, p.endsAt, p.maxUses, p.perCustomer, p.note, now(), old.id)) as PromotionRow;
    return view(row);
  });

  /** active = chạy/tiếp tục, paused = tạm dừng, ended = kết thúc hẳn (có thể mở lại bằng active). */
  app.post("/promotions/:id/status", async (req) => {
    requirePerm(req, "PROMOTION_MANAGE");
    const p = await getPromo(intParam((req.params as { id: string }).id));
    const status = body(req).status;
    if (status !== "active" && status !== "paused" && status !== "ended") throw bad("Trạng thái không hợp lệ");
    const row = (await db.prepare("UPDATE promotions SET status = ?, updated_at = ? WHERE id = ? RETURNING *").get(status, now(), p.id)) as PromotionRow;
    return view(row);
  });

  app.delete("/promotions/:id", async (req) => {
    requirePerm(req, "PROMOTION_MANAGE");
    const p = await getPromo(intParam((req.params as { id: string }).id));
    if (await db.prepare("SELECT 1 FROM promotion_uses WHERE promotion_id = ?").get(p.id)) throw bad("Chương trình đã có lượt dùng: hãy bấm Kết thúc thay vì xoá");
    await db.prepare("DELETE FROM promotions WHERE id = ?").run(p.id);
    return { ok: true };
  });

  /** Chi tiết + thống kê một chương trình. */
  app.get("/promotions/:id", async (req) => {
    requirePerm(req, "PROMOTION_MANAGE");
    const p = await getPromo(intParam((req.params as { id: string }).id));
    const uses = (await db.prepare(`${USE_SELECT} WHERE pu.promotion_id = ? ORDER BY pu.used_at DESC`).all(p.id)) as UseRow[];
    const live = uses.filter((u) => u.reverted_at === null);
    const byDay = new Map<string, { day: string; uses: number; billVnd: number; discountVnd: number }>();
    const byStaff = new Map<string, { name: string; uses: number; discountVnd: number }>();
    for (const u of live) {
      const day = vnDayStr(u.used_at);
      const d = byDay.get(day) ?? { day, uses: 0, billVnd: 0, discountVnd: 0 };
      d.uses++;
      d.billVnd += u.bill_vnd;
      d.discountVnd += u.discount_vnd;
      byDay.set(day, d);
      const name = u.source === "pos" ? "Máy POS" : (u.used_by_name ?? "—");
      const s = byStaff.get(name) ?? { name, uses: 0, discountVnd: 0 };
      s.uses++;
      s.discountVnd += u.discount_vnd;
      byStaff.set(name, s);
    }
    const newCustomers = (
      (await db
        .prepare(
          `SELECT COUNT(DISTINCT pu.conversation_id) AS n FROM promotion_uses pu JOIN conversations c ON c.id = pu.conversation_id
           WHERE pu.promotion_id = ? AND pu.reverted_at IS NULL AND c.created_at >= ?`,
        )
        .get(p.id, p.starts_at)) as { n: number }
    ).n;
    const v = await view(p);
    return {
      ...v,
      report: {
        ...v.stats,
        anonymous: live.filter((u) => u.conversation_id === null).length,
        newCustomers,
        avgBillVnd: live.length ? Math.round(v.stats.billVnd / live.length) : 0,
        reverted: uses.length - live.length,
        remaining: p.max_uses === null ? null : Math.max(p.max_uses - live.length, 0),
        byDay: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)),
        byStaff: [...byStaff.values()].sort((a, b) => b.uses - a.uses),
      },
      uses: uses.slice(0, 500).map(useView),
    };
  });

  app.get("/promotions/:id/uses.csv", async (req, reply) => {
    requirePerm(req, "PROMOTION_MANAGE");
    const p = await getPromo(intParam((req.params as { id: string }).id));
    const rows = ((await db.prepare(`${USE_SELECT} WHERE pu.promotion_id = ? ORDER BY pu.used_at DESC`).all(p.id)) as UseRow[]).map(useView);
    const d = (t: number | null) => (t ? new Date(t + VN).toISOString().slice(0, 16).replace("T", " ") : "");
    const cell = (x: unknown) => {
      const s = x === null || x === undefined ? "" : String(x);
      return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    };
    const head = ["Thời gian", "Mã", "Khách", "Hoá đơn", "Giảm", "Khách trả", "Người xác nhận", "Ghi chú", "Trạng thái"];
    const lines = rows.map((u) =>
      [d(u.usedAt), u.code, u.customerName ?? "Khách lẻ", u.billVnd, u.discountVnd, u.billVnd - u.discountVnd, u.usedBy ?? "", u.note ?? u.externalRef ?? "", u.revertedAt ? `Đã hoàn tác: ${u.revertReason}` : "Đã dùng"]
        .map(cell)
        .join(","),
    );
    reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="khuyen-mai-${p.code}.csv"`);
    return `﻿${[head.join(","), ...lines].join("\n")}\n`;
  });

  /** Hoàn tác một lượt dùng nhập nhầm: trả lại lượt, xoá lần mua đã ghi. */
  app.post("/promotion-uses/:id/revert", async (req) => {
    const u = requirePerm(req, "PROMOTION_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    const reason = str(body(req), "reason", { max: 300 });
    const row = (await db.prepare("SELECT * FROM promotion_uses WHERE id = ?").get(id)) as { purchase_id: number | null; reverted_at: number | null } | undefined;
    if (!row) throw notFound("Không tìm thấy lượt dùng");
    if (row.reverted_at) throw bad("Lượt dùng này đã được hoàn tác");
    await tx(db, async () => {
      if (row.purchase_id) await db.prepare("DELETE FROM purchases WHERE id = ?").run(row.purchase_id);
      await db.prepare("UPDATE promotion_uses SET reverted_at = ?, reverted_by = ?, revert_reason = ?, purchase_id = NULL WHERE id = ?").run(now(), u.id, reason, id);
    });
    return useView((await db.prepare(`${USE_SELECT} WHERE pu.id = ?`).get(id)) as UseRow);
  });

  // ----- Quầy: tra mã, chọn khách, ghi nhận lượt dùng -----
  const canUsePromos = async (u: AuthedUser) =>
    u.role === "admin" || !!(await db.prepare("SELECT 1 FROM staff_zalo_access WHERE user_id = ? AND (can_send = 1 OR can_redeem_vouchers = 1)").get(u.id));

  /** Khách nhân viên được chọn khi ghi lượt dùng: thấy được hội thoại, hoặc thuộc số Zalo có quyền xác nhận mã. */
  const canPickCustomer = async (u: AuthedUser, conversationId: number) => {
    if (await loadConversationFor(db, u, conversationId)) return true;
    const c = (await db.prepare("SELECT zalo_account_id FROM conversations WHERE id = ?").get(conversationId)) as { zalo_account_id: number } | undefined;
    return !!c && (await getAccess(db, u.id, c.zalo_account_id))?.can_redeem_vouchers === 1;
  };

  const lookup = async (u: AuthedUser, code: string) => {
    if (!(await canUsePromos(u))) throw notFound("Không tìm thấy mã");
    const p = await findPromoByCode(db, code);
    if (!p) throw notFound("Không tìm thấy mã ưu đãi hoặc mã khuyến mãi");
    return p;
  };

  app.get("/promo-codes/customers", async (req) => {
    const u = me(req);
    if (!(await canUsePromos(u))) throw forbidden();
    const q = String((req.query as { q?: string }).q ?? "").trim();
    if (q.length < 2) return [];
    const digits = q.replace(/\D/g, "");
    const params: Record<string, string | number> = { uid: u.id, q: `%${q.replace(/[%_]/g, "")}%` };
    let match = "(c.name LIKE :q OR c.nickname LIKE :q)";
    if (digits.length >= 6) {
      match = `(${match} OR REPLACE(REPLACE(c.phone, ' ', ''), '+84', '0') LIKE :p)`;
      params.p = `%${digits.replace(/^84/, "0")}%`;
    }
    const scope =
      u.role === "admin"
        ? "1 = 1"
        : `(${visibilitySql(u)} OR EXISTS (SELECT 1 FROM staff_zalo_access s2 WHERE s2.user_id = :uid AND s2.zalo_account_id = c.zalo_account_id AND s2.can_redeem_vouchers = 1))`;
    const stmt = db.prepare(
      `SELECT c.id, COALESCE(NULLIF(c.nickname, ''), c.name) AS name, c.phone, z.display_name AS account
       FROM conversations c JOIN zalo_accounts z ON z.id = c.zalo_account_id
       WHERE c.thread_type = 0 AND ${match} AND ${scope} ORDER BY COALESCE(c.last_message_at, c.created_at) DESC LIMIT 20`,
    );
    return ((await stmt.all(params)) as { id: number; name: string; phone: string | null; account: string }[]).map((c) => ({
      id: c.id,
      name: c.name,
      account: c.account,
      phone: u.role === "admin" ? c.phone : maskPhone(c.phone),
    }));
  });

  app.get("/promo-codes/:code", async (req) => {
    const u = me(req);
    const p = await lookup(u, (req.params as { code: string }).code);
    const v = await view(p);
    // Nhân viên chỉ cần thông tin để áp mã, không cần doanh thu của chương trình
    return { ...v, stats: u.role === "admin" ? v.stats : undefined, remaining: p.max_uses === null ? null : Math.max(p.max_uses - v.stats.uses, 0) };
  });

  app.post("/promo-codes/:code/redeem", async (req) => {
    const u = me(req);
    const p = await lookup(u, (req.params as { code: string }).code);
    const b = body(req);
    const billVnd = Number(b.billVnd);
    const conversationId = b.conversationId === undefined || b.conversationId === null || b.conversationId === "" ? null : intParam(b.conversationId, "conversationId");
    if (conversationId !== null) {
      const c = (await db.prepare("SELECT thread_type FROM conversations WHERE id = ?").get(conversationId)) as { thread_type: number } | undefined;
      if (!c || c.thread_type !== 0 || !(await canPickCustomer(u, conversationId))) throw bad("Khách không hợp lệ");
    }
    const note = str(b, "note", { optional: true, max: 300 }) || null;
    const t = now();
    const useId = await tx(db, async () => {
      const { discountVnd } = await promoErr(() => checkPromoUse(db, p, conversationId, billVnd, t));
      let purchaseId: number | null = null;
      if (conversationId !== null) {
        purchaseId = Number(
          (
            await db.prepare(
              "INSERT INTO purchases (conversation_id, service_id, amount_vnd, performed_at, note, source, created_by, created_at) VALUES (?, NULL, ?, ?, ?, 'manual', ?, ?)",
            )
            .run(conversationId, billVnd - discountVnd, t, `Khuyến mãi ${p.code}${note ? ` – ${note}` : ""}`, u.id, t)
          ).lastInsertRowid,
        );
      }
      return insertPromoUse(db, { promotionId: p.id, conversationId, billVnd, discountVnd, purchaseId, note, source: "salekit", usedBy: u.id, at: t });
    });
    if (conversationId !== null) await referral.onPurchase(conversationId);
    return useView((await db.prepare(`${USE_SELECT} WHERE pu.id = ?`).get(useId)) as UseRow);
  });

}

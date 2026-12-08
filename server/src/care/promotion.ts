/**
 * Chương trình khuyến mãi dùng MÃ CHUNG (VD "TET2027"): một mã cho nhiều khách, có thời gian chạy,
 * giới hạn tổng lượt và lượt mỗi khách. Khác mã ưu đãi riêng (bảng vouchers) – mỗi mã một khách.
 * Toàn bộ truy vấn khuyến mãi nằm ở đây và routes/promotions.ts.
 */
import type { DB } from "../db.ts";
import { groupIdsOf, inList } from "./customers.ts";
import { DAY } from "./segments.ts";

export class PromoError extends Error {}

export type PromotionRow = {
  id: number;
  name: string;
  code: string;
  kind: "percent" | "amount";
  value: number;
  max_discount_vnd: number | null;
  min_spend_vnd: number;
  starts_at: number;
  ends_at: number;
  max_uses: number | null;
  per_customer: number | null;
  status: "active" | "paused" | "ended";
  note: string | null;
  created_by: number | null;
  created_at: number;
  updated_at: number;
};

export type PromoInput = {
  name: string;
  code: string;
  kind: "percent" | "amount";
  value: number;
  maxDiscountVnd: number | null;
  minSpendVnd: number;
  startsAt: number;
  endsAt: number;
  maxUses: number | null;
  perCustomer: number | null;
  note: string | null;
};

/** Trạng thái hiển thị (tính theo thời gian và số lượt, không chỉ cột status). */
export type PromoState = "scheduled" | "running" | "paused" | "ended" | "expired" | "soldout";
export const PROMO_STATE_LABEL: Record<PromoState, string> = {
  scheduled: "Sắp diễn ra",
  running: "Đang chạy",
  paused: "Tạm dừng",
  ended: "Đã kết thúc",
  expired: "Hết hạn",
  soldout: "Hết lượt",
};

const VN = 7 * 3_600_000;
const CODE_RE = /^[A-Z0-9][A-Z0-9-]{2,19}$/;
export const normalizePromoCode = (s: string) => s.trim().toUpperCase().replace(/\s+/g, "");
const vnd = (n: number) => `${n.toLocaleString("vi-VN")}₫`;

/** "YYYY-MM-DD" (giờ VN) → [đầu ngày, cuối ngày]. */
export function vnDayRange(s: string): [number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? "").trim());
  if (!m) return null;
  const start = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - VN;
  const back = new Date(start + VN);
  if (back.getUTCDate() !== Number(m[3]) || back.getUTCMonth() !== Number(m[2]) - 1) return null;
  return [start, start + DAY - 1];
}
export const vnDayStr = (t: number) => new Date(t + VN).toISOString().slice(0, 10);

const optInt = (v: unknown, what: string, min: number): number | null => {
  if (v === undefined || v === null || v === "" || v === 0 || v === "0") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min) throw new PromoError(`${what} không hợp lệ`);
  return n;
};

export function validatePromotion(raw: unknown): PromoInput {
  if (!raw || typeof raw !== "object") throw new PromoError("Thiếu thông tin chương trình");
  const o = raw as Record<string, unknown>;
  const name = String(o.name ?? "").trim();
  if (!name || name.length > 120) throw new PromoError("Tên chương trình 1–120 ký tự");
  const code = normalizePromoCode(String(o.code ?? ""));
  if (!CODE_RE.test(code)) throw new PromoError("Mã 3–20 ký tự, chỉ gồm chữ không dấu, số và dấu gạch ngang (VD TET2027)");
  const kind = o.kind;
  if (kind !== "percent" && kind !== "amount") throw new PromoError("Loại ưu đãi phải là % hoặc số tiền");
  const value = Number(o.value);
  if (kind === "percent" && (!Number.isInteger(value) || value < 1 || value > 100)) throw new PromoError("Ưu đãi phần trăm phải từ 1 đến 100%");
  if (kind === "amount" && (!Number.isInteger(value) || value < 1000 || value > 100_000_000)) throw new PromoError("Số tiền giảm phải từ 1.000₫");
  const maxDiscountVnd = kind === "percent" ? optInt(o.maxDiscountVnd, "Mức giảm tối đa", 1000) : null;
  const minSpendVnd = Number(o.minSpendVnd ?? 0);
  if (!Number.isInteger(minSpendVnd) || minSpendVnd < 0) throw new PromoError("Đơn tối thiểu không hợp lệ");
  const from = vnDayRange(String(o.startDate ?? ""));
  const to = vnDayRange(String(o.endDate ?? ""));
  if (!from) throw new PromoError("Ngày bắt đầu không hợp lệ");
  if (!to) throw new PromoError("Ngày kết thúc không hợp lệ");
  if (to[1] < from[0]) throw new PromoError("Ngày kết thúc phải sau ngày bắt đầu");
  const maxUses = optInt(o.maxUses, "Tổng số lượt", 1);
  const perCustomer = optInt(o.perCustomer, "Số lượt mỗi khách", 1);
  const note = String(o.note ?? "").trim().slice(0, 500) || null;
  return { name, code, kind, value, maxDiscountVnd, minSpendVnd, startsAt: from[0], endsAt: to[1], maxUses, perCustomer, note };
}

/** "giảm 20% (tối đa 100.000₫) cho hoá đơn từ 300.000₫". */
export function describePromo(p: Pick<PromotionRow, "kind" | "value" | "max_discount_vnd" | "min_spend_vnd">): string {
  let s = p.kind === "percent" ? `giảm ${p.value}%` : `giảm ${vnd(p.value)}`;
  if (p.kind === "percent" && p.max_discount_vnd) s += ` (tối đa ${vnd(p.max_discount_vnd)})`;
  if (p.min_spend_vnd > 0) s += ` cho hoá đơn từ ${vnd(p.min_spend_vnd)}`;
  return s;
}

export function promoDiscount(p: Pick<PromotionRow, "kind" | "value" | "max_discount_vnd">, billVnd: number): number {
  if (p.kind === "amount") return Math.min(p.value, billVnd);
  const d = Math.floor((billVnd * p.value) / 100);
  return p.max_discount_vnd ? Math.min(d, p.max_discount_vnd) : d;
}

export const usedCount = async (db: DB, promoId: number) =>
  ((await db.prepare("SELECT COUNT(*) AS n FROM promotion_uses WHERE promotion_id = ? AND reverted_at IS NULL").get(promoId)) as { n: number }).n;

/** Số lượt khách đã dùng (gộp mọi hội thoại cùng SĐT). */
export async function customerUses(db: DB, promoId: number, conversationId: number): Promise<number> {
  const ids = await groupIdsOf(db, conversationId);
  return (
    (await db
      .prepare(`SELECT COUNT(*) AS n FROM promotion_uses WHERE promotion_id = ? AND reverted_at IS NULL AND conversation_id IN (${inList(ids)})`)
      .get(promoId, ...ids)) as { n: number }
  ).n;
}

export function promoState(p: PromotionRow, used: number, now: number): PromoState {
  if (p.status === "ended") return "ended";
  if (now > p.ends_at) return "expired";
  if (p.max_uses !== null && used >= p.max_uses) return "soldout";
  if (p.status === "paused") return "paused";
  if (now < p.starts_at) return "scheduled";
  return "running";
}

const STATE_ERROR: Record<Exclude<PromoState, "running">, string> = {
  scheduled: "Chương trình chưa bắt đầu",
  paused: "Chương trình đang tạm dừng",
  ended: "Chương trình đã kết thúc",
  expired: "Chương trình đã hết hạn",
  soldout: "Chương trình đã hết lượt",
};

/**
 * Kiểm tra trước khi ghi nhận một lượt dùng; trả về số tiền giảm. PHẢI gọi trong tx(): khoá dòng chương trình
 * (SELECT … FOR UPDATE) để hai lượt dùng cùng lúc không cùng vượt giới hạn lượt.
 */
export async function checkPromoUse(db: DB, p: PromotionRow, conversationId: number | null, billVnd: number, now: number): Promise<{ discountVnd: number }> {
  const locked = (await db.prepare("SELECT * FROM promotions WHERE id = ? FOR UPDATE").get(p.id)) as PromotionRow | undefined;
  if (!locked) throw new PromoError("Không tìm thấy chương trình");
  p = locked;
  const state = promoState(p, await usedCount(db, p.id), now);
  if (state !== "running") throw new PromoError(STATE_ERROR[state]);
  if (!Number.isInteger(billVnd) || billVnd <= 0) throw new PromoError("Số tiền hoá đơn không hợp lệ");
  if (billVnd < p.min_spend_vnd) throw new PromoError(`Hoá đơn chưa đạt tối thiểu ${vnd(p.min_spend_vnd)}`);
  if (p.per_customer !== null) {
    if (conversationId === null) throw new PromoError("Chương trình giới hạn lượt mỗi khách: cần chọn khách");
    if ((await customerUses(db, p.id, conversationId)) >= p.per_customer) throw new PromoError(`Khách đã dùng hết ${p.per_customer} lượt của chương trình này`);
  }
  return { discountVnd: promoDiscount(p, billVnd) };
}

export const findPromoByCode = async (db: DB, code: string) =>
  (await db.prepare("SELECT * FROM promotions WHERE code = ?").get(normalizePromoCode(code))) as PromotionRow | undefined;

/** Ghi một lượt dùng (đã kiểm tra). */
export async function insertPromoUse(
  db: DB,
  u: { promotionId: number; conversationId: number | null; billVnd: number; discountVnd: number; purchaseId: number | null; note: string | null; source: "salekit" | "pos"; externalRef?: string | null; usedBy: number | null; at: number },
): Promise<number> {
  return Number(
    (
      await db
        .prepare(
          `INSERT INTO promotion_uses (promotion_id, conversation_id, bill_vnd, discount_vnd, purchase_id, note, source, external_ref, used_by, used_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(u.promotionId, u.conversationId, u.billVnd, u.discountVnd, u.purchaseId, u.note, u.source, u.externalRef ?? null, u.usedBy, u.at)
    ).lastInsertRowid,
  );
}


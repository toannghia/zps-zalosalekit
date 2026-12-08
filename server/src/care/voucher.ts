/**
 * Mã ưu đãi riêng cho từng khách. Port từ zalo-cskh-spec (packages/core/src/retention.ts:
 * newVoucherCode / issueVoucher / redeemVoucher), bỏ phần chương trình/chi nhánh.
 * Nguyên tắc giữ nguyên: CHỈ phát mã khi tin thật sự được gửi; gửi lỗi thì huỷ mã.
 */
import { randomBytes } from "node:crypto";
import type { DB } from "../db.ts";
import { DAY } from "./segments.ts";

export type VoucherKind = "percent" | "amount";
export type VoucherSpec = { kind: VoucherKind; value: number; validDays: number; minSpendVnd: number };

/** Ký hiệu giữ chỗ trong tin đang chờ; thay bằng mã thật lúc gửi. */
export const VOUCHER_TOKEN = "⟦MA_UU_DAI⟧";
export const EXPIRY_TOKEN = "⟦HAN_DUNG⟧";
export const VOUCHER_VARS = ["voucher", "uu_dai", "han_dung"] as const;

export class VoucherError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** Mã 6 ký tự, bỏ ký tự dễ nhầm (0/O, 1/I). */
export function newVoucherCode(prefix = "ZPS"): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return `${prefix}-${[...randomBytes(6)].map((x) => alphabet[x % alphabet.length]).join("")}`;
}

export const normalizeCode = (s: string) => s.trim().toUpperCase().replace(/\s+/g, "");

export function validateSpec(v: unknown): VoucherSpec {
  if (!v || typeof v !== "object") throw new VoucherError("VOUCHER_INVALID", "Thiếu thông tin ưu đãi");
  const o = v as Record<string, unknown>;
  const kind = o.kind;
  if (kind !== "percent" && kind !== "amount") throw new VoucherError("VOUCHER_INVALID", "Loại ưu đãi phải là % hoặc số tiền");
  const value = Number(o.value);
  const validDays = Number(o.validDays ?? 30);
  const minSpendVnd = Number(o.minSpendVnd ?? 0);
  if (!Number.isInteger(validDays) || validDays < 1 || validDays > 365) throw new VoucherError("VOUCHER_INVALID", "Hạn dùng phải từ 1 đến 365 ngày");
  if (kind === "percent" && (!Number.isInteger(value) || value < 1 || value > 50)) throw new VoucherError("VOUCHER_INVALID", "Ưu đãi phần trăm phải trong khoảng 1–50%");
  if (kind === "amount" && (!Number.isInteger(value) || value < 1000 || value > 100_000_000)) throw new VoucherError("VOUCHER_INVALID", "Giá trị ưu đãi phải từ 1.000₫");
  if (!Number.isInteger(minSpendVnd) || minSpendVnd < 0) throw new VoucherError("VOUCHER_INVALID", "Đơn tối thiểu không hợp lệ");
  return { kind, value, validDays, minSpendVnd };
}

const vnd = (n: number) => `${n.toLocaleString("vi-VN")}₫`;

/** "giảm 20%" / "giảm 50.000₫" (+ "cho hoá đơn từ 300.000₫"). */
export function describeOffer(s: Pick<VoucherSpec, "kind" | "value" | "minSpendVnd">): string {
  const base = s.kind === "percent" ? `giảm ${s.value}%` : `giảm ${vnd(s.value)}`;
  return s.minSpendVnd > 0 ? `${base} cho hoá đơn từ ${vnd(s.minSpendVnd)}` : base;
}

/** Ngày hết hạn = cuối ngày (giờ VN) của ngày thứ validDays kể từ khi phát. */
export function expiryFor(issuedAt: number, validDays: number): number {
  const vnMidnight = Math.floor((issuedAt + 7 * 3_600_000) / DAY) * DAY - 7 * 3_600_000;
  return vnMidnight + (validDays + 1) * DAY - 1;
}

export const fmtVnDate = (t: number) => {
  const d = new Date(t + 7 * 3_600_000);
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
};

/** Điền mã thật và hạn dùng vào tin đang chờ. */
export function fillVoucher(text: string, code: string, expiresAt: number): string {
  return text.replaceAll(VOUCHER_TOKEN, code).replaceAll(EXPIRY_TOKEN, fmtVnDate(expiresAt));
}

export const hasVoucherToken = (text: string) => text.includes(VOUCHER_TOKEN) || text.includes(EXPIRY_TOKEN);

/** Hiển thị tin chờ cho người xem: thay ký hiệu giữ chỗ bằng chữ dễ hiểu. */
export const displayPending = (text: string) => text.replaceAll(VOUCHER_TOKEN, "[mã ưu đãi]").replaceAll(EXPIRY_TOKEN, "[hạn dùng]");

export type VoucherState = {
  conversationId: number;
  kind: VoucherKind;
  value: number;
  minSpendVnd: number;
  status: "issued" | "redeemed" | "expired" | "void";
  expiresAt: number;
};

/** Kiểm tra trước khi dùng mã và tính số tiền giảm. */
export function checkRedeem(v: VoucherState | undefined, conversationId: number | null, billVnd: number, now: number): { discountVnd: number } {
  if (!v) throw new VoucherError("VOUCHER_NOT_FOUND", "Không tìm thấy mã ưu đãi");
  if (conversationId !== null && v.conversationId !== conversationId) throw new VoucherError("VOUCHER_NOT_OWNER", "Mã ưu đãi không thuộc khách này");
  if (v.status === "redeemed") throw new VoucherError("VOUCHER_USED", "Mã ưu đãi đã được sử dụng");
  if (v.status === "void") throw new VoucherError("VOUCHER_VOID", "Mã ưu đãi đã bị huỷ");
  if (v.status === "expired" || v.expiresAt < now) throw new VoucherError("VOUCHER_EXPIRED", "Mã ưu đãi đã hết hạn");
  if (!Number.isInteger(billVnd) || billVnd <= 0) throw new VoucherError("BILL_INVALID", "Số tiền hoá đơn không hợp lệ");
  if (billVnd < v.minSpendVnd) throw new VoucherError("MIN_SPEND", `Hoá đơn chưa đạt tối thiểu ${vnd(v.minSpendVnd)}`);
  const discountVnd = v.kind === "percent" ? Math.floor((billVnd * v.value) / 100) : Math.min(v.value, billVnd);
  return { discountVnd };
}

export type VoucherAction = "issued" | "redeemed" | "unredeemed" | "extended" | "void";

/** Ghi lịch sử một mã (cấp, xác nhận, hoàn tác, gia hạn, huỷ). */
export async function logVoucherEvent(db: DB, voucherId: number, action: VoucherAction, actorId: number | null, detail: Record<string, unknown> | null, at: number) {
  await db.prepare("INSERT INTO voucher_events (voucher_id, action, actor_id, detail, created_at) VALUES (?, ?, ?, ?, ?)").run(
    voucherId,
    action,
    actorId,
    detail ? JSON.stringify(detail) : null,
    at,
  );
}

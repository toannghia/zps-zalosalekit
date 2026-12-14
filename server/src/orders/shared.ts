/**
 * Đơn hàng: phần dùng chung cho server và web (nhãn trạng thái, chuyển trạng thái, tính tiền, tóm tắt gửi khách).
 * Không import gì của server: web dùng lại file này (nhớ chép thêm vào bước build web trong Dockerfile).
 */

export const ORDER_STATUSES = ["new", "confirmed", "shipping", "done", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const isOrderStatus = (v: unknown): v is OrderStatus => ORDER_STATUSES.includes(v as OrderStatus);

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  new: "Mới",
  confirmed: "Đã xác nhận",
  shipping: "Đang giao",
  done: "Hoàn thành",
  cancelled: "Đã huỷ",
};

/**
 * Chuyển trạng thái được phép. Đơn hoàn thành vẫn huỷ được (khách trả hàng): hoàn tồn và xoá lần mua đã ghi.
 * Đơn đã huỷ không mở lại được (lên đơn mới).
 */
export const ORDER_NEXT: Record<OrderStatus, OrderStatus[]> = {
  new: ["confirmed", "cancelled"],
  confirmed: ["shipping", "done", "new", "cancelled"],
  shipping: ["done", "confirmed", "cancelled"],
  done: ["cancelled"],
  cancelled: [],
};

/** Trạng thái đã giữ hàng (trừ tồn kho). */
export const holdsStock = (s: OrderStatus) => s === "confirmed" || s === "shipping" || s === "done";
/** Sửa món / giá / giao hàng được khi đơn chưa đi giao. */
export const itemsEditable = (s: OrderStatus) => s === "new" || s === "confirmed";

export const PAYMENT_METHODS = ["cod", "transfer", "cash"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const isPaymentMethod = (v: unknown): v is PaymentMethod => PAYMENT_METHODS.includes(v as PaymentMethod);
export const PAYMENT_LABEL: Record<PaymentMethod, string> = { cod: "Thu hộ (COD)", transfer: "Chuyển khoản", cash: "Tiền mặt" };

export type PaymentState = "unpaid" | "partial" | "paid";
export const PAYMENT_STATE_LABEL: Record<PaymentState, string> = { unpaid: "Chưa thanh toán", partial: "Đã cọc", paid: "Đã thanh toán" };
export const paymentState = (paidVnd: number, totalVnd: number): PaymentState => (paidVnd <= 0 ? "unpaid" : paidVnd >= totalVnd ? "paid" : "partial");

export type OrderLine = { name: string; unitPriceVnd: number; quantity: number };

export function orderTotals(items: OrderLine[], discountVnd: number, shippingFeeVnd: number) {
  const subtotalVnd = items.reduce((s, i) => s + i.unitPriceVnd * i.quantity, 0);
  const discount = Math.min(Math.max(discountVnd, 0), subtotalVnd);
  return { subtotalVnd, discountVnd: discount, shippingFeeVnd: Math.max(shippingFeeVnd, 0), totalVnd: subtotalVnd - discount + Math.max(shippingFeeVnd, 0) };
}

/** Mã đơn hiển thị: DH000123 (theo id). */
export const orderCode = (id: number) => `DH${String(id).padStart(6, "0")}`;
/** "DH000123", "dh123", "#123", "123" → 123. */
export function parseOrderCode(q: string): number | null {
  const m = /^\s*(?:dh|#)?\s*0*(\d{1,12})\s*$/i.exec(q);
  return m ? Number(m[1]) : null;
}

export const fmtMoney = (n: number) => `${Math.round(n).toLocaleString("vi-VN")}đ`;

export type OrderSummaryInput = {
  id: number;
  status: OrderStatus;
  items: OrderLine[];
  subtotalVnd: number;
  discountVnd: number;
  shippingFeeVnd: number;
  totalVnd: number;
  paymentMethod: PaymentMethod;
  paidVnd: number;
  customerName: string;
  phone: string | null;
  address: string | null;
  note: string | null;
};

/** Tin tóm tắt đơn gửi khách qua Zalo (văn bản thuần, Zalo không có định dạng). */
export function orderSummaryText(o: OrderSummaryInput): string {
  const lines = [`📋 Đơn hàng ${orderCode(o.id)} – ${ORDER_STATUS_LABEL[o.status]}`];
  o.items.forEach((i, n) => lines.push(`${n + 1}. ${i.name} x${i.quantity} = ${fmtMoney(i.unitPriceVnd * i.quantity)}`));
  lines.push(`Tạm tính: ${fmtMoney(o.subtotalVnd)}`);
  if (o.discountVnd > 0) lines.push(`Giảm giá: -${fmtMoney(o.discountVnd)}`);
  if (o.shippingFeeVnd > 0) lines.push(`Phí giao hàng: ${fmtMoney(o.shippingFeeVnd)}`);
  lines.push(`Tổng cộng: ${fmtMoney(o.totalVnd)}`);
  const pay = paymentState(o.paidVnd, o.totalVnd);
  let payLine = `Thanh toán: ${PAYMENT_LABEL[o.paymentMethod]}`;
  if (pay === "paid") payLine += " – đã thanh toán";
  else if (pay === "partial") payLine += ` – đã cọc ${fmtMoney(o.paidVnd)}, còn ${fmtMoney(o.totalVnd - o.paidVnd)}`;
  lines.push(payLine);
  const ship = [o.customerName, o.phone, o.address].filter(Boolean).join(" – ");
  if (ship) lines.push(`Giao tới: ${ship}`);
  if (o.note) lines.push(`Ghi chú: ${o.note}`);
  return lines.join("\n");
}

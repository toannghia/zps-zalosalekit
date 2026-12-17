/**
 * Thanh toán: chuỗi VietQR (chuẩn EMVCo/NAPAS 247 — mọi app ngân hàng VN quét được), danh sách ngân hàng,
 * mã hoá đơn và tin hoá đơn gửi khách. Dùng chung cho server và web (không import gì của server;
 * nhớ chép file này vào bước build web trong Dockerfile).
 */
import { PAYMENT_LABEL, fmtMoney, orderCode, type OrderLine, type PaymentMethod } from "./shared.ts";

/** Ngân hàng nhận tiền: mã BIN NAPAS (6 số) và tên ngắn hiển thị. */
export const BANKS: { bin: string; short: string; name: string }[] = [
  { bin: "970436", short: "Vietcombank", name: "Ngoại thương Việt Nam" },
  { bin: "970415", short: "VietinBank", name: "Công thương Việt Nam" },
  { bin: "970418", short: "BIDV", name: "Đầu tư và Phát triển Việt Nam" },
  { bin: "970405", short: "Agribank", name: "Nông nghiệp và Phát triển Nông thôn" },
  { bin: "970407", short: "Techcombank", name: "Kỹ thương Việt Nam" },
  { bin: "970422", short: "MB Bank", name: "Quân đội" },
  { bin: "970416", short: "ACB", name: "Á Châu" },
  { bin: "970432", short: "VPBank", name: "Việt Nam Thịnh Vượng" },
  { bin: "970423", short: "TPBank", name: "Tiên Phong" },
  { bin: "970403", short: "Sacombank", name: "Sài Gòn Thương Tín" },
  { bin: "970437", short: "HDBank", name: "Phát triển TP.HCM" },
  { bin: "970441", short: "VIB", name: "Quốc tế Việt Nam" },
  { bin: "970443", short: "SHB", name: "Sài Gòn – Hà Nội" },
  { bin: "970431", short: "Eximbank", name: "Xuất Nhập khẩu Việt Nam" },
  { bin: "970426", short: "MSB", name: "Hàng Hải Việt Nam" },
  { bin: "970448", short: "OCB", name: "Phương Đông" },
  { bin: "970440", short: "SeABank", name: "Đông Nam Á" },
  { bin: "970449", short: "LPBank", name: "Lộc Phát Việt Nam" },
  { bin: "970428", short: "Nam A Bank", name: "Nam Á" },
  { bin: "970409", short: "Bac A Bank", name: "Bắc Á" },
  { bin: "970412", short: "PVcomBank", name: "Đại chúng Việt Nam" },
  { bin: "970425", short: "ABBANK", name: "An Bình" },
  { bin: "970427", short: "VietABank", name: "Việt Á" },
  { bin: "970438", short: "BaoViet Bank", name: "Bảo Việt" },
  { bin: "970454", short: "BVBank", name: "Bản Việt" },
  { bin: "970452", short: "KienlongBank", name: "Kiên Long" },
  { bin: "970419", short: "NCB", name: "Quốc Dân" },
  { bin: "970430", short: "PGBank", name: "Thịnh vượng và Phát triển" },
  { bin: "970433", short: "VietBank", name: "Việt Nam Thương Tín" },
  { bin: "970400", short: "Saigonbank", name: "Sài Gòn Công Thương" },
  { bin: "970424", short: "Shinhan Bank", name: "Shinhan Việt Nam" },
  { bin: "970457", short: "Woori Bank", name: "Woori Việt Nam" },
  { bin: "546034", short: "CAKE", name: "CAKE by VPBank" },
  { bin: "546035", short: "Ubank", name: "Ubank by VPBank" },
];
export const bankByBin = (bin: string) => BANKS.find((b) => b.bin === bin) ?? null;
export const bankLabel = (bin: string) => bankByBin(bin)?.short ?? `Ngân hàng ${bin}`;

export type BankAccount = { bin: string; accountNo: string; accountName: string };

export const isBin = (v: string) => /^\d{6}$/.test(v);
export const isAccountNo = (v: string) => /^[0-9A-Za-z]{4,19}$/.test(v);

/** Bỏ dấu tiếng Việt, chỉ giữ chữ, số, khoảng trắng (nội dung chuyển khoản nhiều ngân hàng không nhận ký tự khác). */
export function plainText(s: string, max = 50): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^0-9A-Za-z ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const tlv = (id: string, value: string) => `${id}${String(value.length).padStart(2, "0")}${value}`;

export function crc16(s: string): string {
  let crc = 0xffff;
  for (const b of new TextEncoder().encode(s)) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** Chuỗi VietQR chuyển khoản tới tài khoản, kèm số tiền và nội dung (để trống số tiền = khách tự nhập). */
export function vietQrPayload(acc: Pick<BankAccount, "bin" | "accountNo">, amountVnd: number, content: string): string {
  const merchant = tlv("00", "A000000727") + tlv("01", tlv("00", acc.bin) + tlv("01", acc.accountNo)) + tlv("02", "QRIBFTTA");
  const amount = Math.max(Math.round(amountVnd), 0);
  const info = plainText(content, 25);
  const body =
    tlv("00", "01") +
    tlv("01", amount > 0 ? "12" : "11") +
    tlv("38", merchant) +
    tlv("53", "704") +
    (amount > 0 ? tlv("54", String(amount)) : "") +
    tlv("58", "VN") +
    (info ? tlv("62", tlv("08", info)) : "") +
    "6304";
  return body + crc16(body);
}

// ---------------------------------------------------------------- Hoá đơn

/** Mã hoá đơn hiển thị: HD000123 (theo id). Cũng là nội dung chuyển khoản để tự khớp tiền về. */
export const invoiceCode = (id: number) => `HD${String(id).padStart(6, "0")}`;

/** Tìm mã hoá đơn / mã đơn trong nội dung chuyển khoản ("...HD000123 FT2345..." → { invoiceId: 123 }). */
export function findPaymentRef(content: string): { invoiceId: number } | { orderId: number } | null {
  // Mã luôn đủ 6 số trở lên; ngân hàng hay dính liền chữ ("THANHTOANHD000123") nên không đòi ký tự ngăn cách phía trước
  const s = content.toUpperCase();
  const hd = /HD\s?(\d{6,12})(?!\d)/.exec(s);
  if (hd && Number(hd[1]) > 0) return { invoiceId: Number(hd[1]) };
  const dh = /DH\s?(\d{6,12})(?!\d)/.exec(s);
  if (dh && Number(dh[1]) > 0) return { orderId: Number(dh[1]) };
  return null;
}

export type InvoiceTextInput = {
  id: number;
  orderId: number;
  issuedAt: number;
  shopName: string;
  items: OrderLine[];
  subtotalVnd: number;
  discountVnd: number;
  shippingFeeVnd: number;
  totalVnd: number;
  paidVnd: number;
  paymentMethod: PaymentMethod;
  customerName: string;
  bank: BankAccount | null;
  footer: string | null;
};

const fmtDate = (t: number) => new Date(t).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });

/** Tin hoá đơn gửi khách qua Zalo (văn bản thuần). Ảnh QR gửi kèm ngay sau. */
export function invoiceText(o: InvoiceTextInput): string {
  const due = Math.max(o.totalVnd - o.paidVnd, 0);
  const lines = [`🧾 HOÁ ĐƠN BÁN HÀNG ${invoiceCode(o.id)}`, `${o.shopName} · Đơn ${orderCode(o.orderId)} · ${fmtDate(o.issuedAt)}`, `Khách hàng: ${o.customerName}`, ""];
  o.items.forEach((i, n) => lines.push(`${n + 1}. ${i.name} x${i.quantity} = ${fmtMoney(i.unitPriceVnd * i.quantity)}`));
  lines.push("");
  lines.push(`Tạm tính: ${fmtMoney(o.subtotalVnd)}`);
  if (o.discountVnd > 0) lines.push(`Giảm giá: -${fmtMoney(o.discountVnd)}`);
  if (o.shippingFeeVnd > 0) lines.push(`Phí giao hàng: ${fmtMoney(o.shippingFeeVnd)}`);
  lines.push(`TỔNG CỘNG: ${fmtMoney(o.totalVnd)}`);
  if (o.paidVnd > 0) lines.push(`Đã thanh toán: ${fmtMoney(o.paidVnd)}`);
  if (due > 0) {
    lines.push(`CÒN PHẢI TRẢ: ${fmtMoney(due)}`);
    if (o.bank) {
      lines.push("");
      lines.push(`💳 Chuyển khoản: ${bankLabel(o.bank.bin)} – ${o.bank.accountNo} – ${o.bank.accountName}`);
      lines.push(`Nội dung CK: ${invoiceCode(o.id)}`);
      lines.push("Quý khách quét mã QR bên dưới để chuyển đúng số tiền và nội dung.");
    } else {
      lines.push(`Hình thức thanh toán: ${PAYMENT_LABEL[o.paymentMethod]}`);
    }
  } else {
    lines.push("✅ Đã thanh toán đủ.");
  }
  if (o.footer) lines.push("", o.footer);
  return lines.join("\n");
}

/** Tin cảm ơn khi nhận đủ tiền. */
export function paidText(invoiceId: number | null, orderId: number, amountVnd: number, totalPaidVnd: number, totalVnd: number): string {
  const ref = invoiceId ? `hoá đơn ${invoiceCode(invoiceId)}` : `đơn ${orderCode(orderId)}`;
  if (totalPaidVnd >= totalVnd) return `✅ Shop đã nhận ${fmtMoney(amountVnd)} cho ${ref}. Đơn đã thanh toán đủ. Cảm ơn quý khách!`;
  return `✅ Shop đã nhận ${fmtMoney(amountVnd)} cho ${ref}. Còn lại ${fmtMoney(totalVnd - totalPaidVnd)}. Cảm ơn quý khách!`;
}

// ---------------------------------------------------------------- Kho

export const STOCK_KINDS = ["in", "out", "adjust", "order", "cancel"] as const;
export type StockKind = (typeof STOCK_KINDS)[number];
export const STOCK_KIND_LABEL: Record<StockKind, string> = {
  in: "Nhập kho",
  out: "Xuất kho",
  adjust: "Kiểm kê",
  order: "Theo đơn hàng",
  cancel: "Huỷ phiếu",
};
const STOCK_PREFIX: Record<StockKind, string> = { in: "PN", out: "PX", adjust: "KK", order: "DX", cancel: "PH" };
/** Mã phiếu kho: PN000012 (nhập), PX (xuất), KK (kiểm kê), DX (theo đơn), PH (huỷ phiếu). */
export const stockDocCode = (kind: StockKind, id: number) => `${STOCK_PREFIX[kind]}${String(id).padStart(6, "0")}`;

import { useCallback, useEffect, useState } from "react";
import { api, fmtDateTime } from "../api.ts";
import { errText, Modal, useToast } from "../components/ui.tsx";
import { PAYMENT_LABEL, PAYMENT_METHODS, PAYMENT_STATE_LABEL, fmtMoney, type OrderLine, type PaymentMethod, type PaymentState } from "../../../server/src/orders/shared.ts";
import { BANKS } from "../../../server/src/orders/payment.ts";

/** Hoá đơn bán hàng, thanh toán của đơn, cài đặt thanh toán (tài khoản nhận tiền, tự gửi hoá đơn, webhook ngân hàng). */

export type Invoice = {
  id: number;
  code: string;
  orderId: number;
  orderCode: string;
  conversationId: number;
  conversationName: string;
  status: "issued" | "void";
  items: OrderLine[];
  subtotalVnd: number;
  discountVnd: number;
  shippingFeeVnd: number;
  totalVnd: number;
  paidVnd: number;
  dueVnd: number;
  paymentState: PaymentState;
  paymentMethod: PaymentMethod;
  customerName: string;
  phone: string | null;
  address: string | null;
  issuedBy: string | null;
  issuedAt: number;
  sentAt: number | null;
  voidedAt: number | null;
  voidReason: string | null;
  qr: { dataUrl: string; bankLabel: string; accountNo: string; accountName: string; amountVnd: number; content: string } | null;
};
type Payment = { id: number; amountVnd: number; method: PaymentMethod; source: "manual" | "bank"; bankRef: string | null; content: string | null; at: number; by: string | null };
type InvoiceResp = { invoice: Invoice | null; history: { id: number; code: string; status: string; totalVnd: number; issuedAt: number; voidReason: string | null }[]; payments: Payment[] };

const digits = (s: string) => Number(s.replace(/\D/g, "").slice(0, 12)) || 0;
const moneyText = (n: number) => (n ? n.toLocaleString("vi-VN") : "");

// ---------------------------------------------------------------- Hoá đơn trong chi tiết đơn

/** Khối "Hoá đơn & thanh toán" trong chi tiết đơn. `version` đổi khi đơn đổi (realtime) để tải lại. */
export function InvoiceBox({
  orderId,
  version,
  status,
  canEdit,
  canMessage,
  onChanged,
}: {
  orderId: number;
  version: number;
  status: string;
  canEdit: boolean;
  canMessage: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [d, setD] = useState<InvoiceResp | null>(null);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  const load = useCallback(() => {
    api<InvoiceResp>("GET", `/orders/${orderId}/invoice`)
      .then(setD)
      .catch(() => setD(null));
  }, [orderId]);
  useEffect(load, [load, version]);
  if (!d) return null;
  const inv = d.invoice;
  const cancelled = status === "cancelled";
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast(ok);
      load();
      onChanged();
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="invoice-box">
      <div className="row between wrap gap">
        <h4>
          🧾 Hoá đơn {inv && <span className="mono">{inv.code}</span>}
          {inv && <span className={`tag order-pay order-pay-${inv.paymentState}`}>{PAYMENT_STATE_LABEL[inv.paymentState]}</span>}
        </h4>
        {inv?.sentAt && <span className="muted small">Đã gửi khách {fmtDateTime(inv.sentAt)}</span>}
      </div>
      {!inv && !cancelled && <p className="muted small">Chưa xuất hoá đơn{d.history.length ? " (hoá đơn trước đã huỷ vì đơn đổi tiền)" : ""}. Gửi hoá đơn sẽ tự xuất và kèm mã QR thanh toán.</p>}
      {inv && (
        <div className="invoice-grid">
          <dl className="voucher-dl">
            <dt>Tổng hoá đơn</dt>
            <dd>
              <b>{fmtMoney(inv.totalVnd)}</b>
            </dd>
            <dt>Đã thanh toán</dt>
            <dd>{fmtMoney(inv.paidVnd)}</dd>
            <dt>Còn phải trả</dt>
            <dd>
              <b className={inv.dueVnd > 0 ? "warn" : "ok"}>{fmtMoney(inv.dueVnd)}</b>
            </dd>
            <dt>Xuất lúc</dt>
            <dd className="small">
              {fmtDateTime(inv.issuedAt)}
              {inv.issuedBy ? ` · ${inv.issuedBy}` : ""}
            </dd>
          </dl>
          {inv.qr && (
            <div className="invoice-qr">
              <img src={inv.qr.dataUrl} alt={`Mã QR chuyển khoản ${inv.code}`} />
              <div className="small">
                <b>{inv.qr.bankLabel}</b> · <span className="mono">{inv.qr.accountNo}</span>
                <div className="muted">{inv.qr.accountName}</div>
                <div>
                  ND: <b className="mono">{inv.qr.content}</b>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
      {!cancelled && (
        <div className="row gap wrap">
          {canMessage && (
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => run(() => api("POST", `/orders/${orderId}/invoice/send`), "Đã gửi hoá đơn cho khách qua Zalo")}>
              💬 Gửi hoá đơn{inv?.qr || !inv ? " + QR" : ""}
            </button>
          )}
          {canEdit && (
            <button className="btn btn-sm" disabled={busy} onClick={() => run(() => api("POST", `/orders/${orderId}/invoice`), "Đã xuất hoá đơn")}>
              {inv ? "Xuất lại" : "Xuất hoá đơn"}
            </button>
          )}
          {inv && (
            <button className="btn btn-sm" onClick={() => printInvoice(inv)}>
              🖨 In hoá đơn
            </button>
          )}
          {canEdit && (!inv || inv.dueVnd > 0) && (
            <button className="btn btn-sm" onClick={() => setPaying(true)}>
              + Ghi nhận thanh toán
            </button>
          )}
        </div>
      )}
      {d.payments.length > 0 && (
        <ul className="log invoice-payments">
          {d.payments.map((p) => (
            <li key={p.id} className="small">
              <b>+{fmtMoney(p.amountVnd)}</b> · {p.source === "bank" ? "🏦 Ngân hàng báo về" : PAYMENT_LABEL[p.method]}
              {p.content && <span className="muted"> · {p.content}</span>}
              <div className="muted">
                {fmtDateTime(p.at)}
                {p.by ? ` · ${p.by}` : ""}
              </div>
            </li>
          ))}
        </ul>
      )}
      {paying && (
        <PaymentDialog
          orderId={orderId}
          due={inv?.dueVnd}
          canMessage={canMessage}
          onClose={() => setPaying(false)}
          onSaved={() => {
            setPaying(false);
            load();
            onChanged();
          }}
        />
      )}
    </div>
  );
}

function PaymentDialog({ orderId, due, canMessage, onClose, onSaved }: { orderId: number; due?: number; canMessage: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [amount, setAmount] = useState(due ?? 0);
  const [method, setMethod] = useState<PaymentMethod>("transfer");
  const [note, setNote] = useState("");
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api("POST", `/orders/${orderId}/payments`, { amountVnd: amount, method, note, notify: canMessage && notify });
      toast("Đã ghi nhận thanh toán");
      onSaved();
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Ghi nhận thanh toán" onClose={onClose} width={420}>
      <div className="order-detail">
        <label>
          Số tiền khách trả (đ)
          <input inputMode="numeric" value={moneyText(amount)} onChange={(e) => setAmount(digits(e.target.value))} autoFocus />
          {due !== undefined && <span className="muted small">Còn phải thu {fmtMoney(due)}</span>}
        </label>
        <label>
          Hình thức
          <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {PAYMENT_LABEL[m]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Ghi chú
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="VD: Khách chuyển qua MoMo" />
        </label>
        {canMessage && (
          <label className="check">
            <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Nhắn khách xác nhận đã nhận tiền
          </label>
        )}
        <div className="row gap">
          <button className="btn btn-primary" disabled={busy || amount <= 0} onClick={save}>
            Lưu
          </button>
          <button className="btn" onClick={onClose}>
            Đóng
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- In hoá đơn

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Hoá đơn khổ A5, có mã QR thanh toán nếu còn phải trả. */
export function printInvoice(inv: Invoice) {
  const w = window.open("", "_blank", "width=720,height=900");
  if (!w) return;
  const rows = inv.items
    .map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.name)}</td><td class="r">${i.quantity}</td><td class="r">${fmtMoney(i.unitPriceVnd)}</td><td class="r">${fmtMoney(i.unitPriceVnd * i.quantity)}</td></tr>`)
    .join("");
  const line = (k: string, v: string, b = false) => `<tr${b ? ' class="b"' : ""}><td>${k}</td><td class="r">${v}</td></tr>`;
  const qr = inv.qr
    ? `<div class="qr"><img src="${inv.qr.dataUrl}" alt=""><div><b>Quét mã để thanh toán</b><br>${esc(inv.qr.bankLabel)} · ${esc(inv.qr.accountNo)}<br>${esc(inv.qr.accountName)}<br>Số tiền: <b>${fmtMoney(
        inv.qr.amountVnd,
      )}</b><br>Nội dung: <b>${esc(inv.qr.content)}</b></div></div>`
    : "";
  w.document.write(`<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${inv.code}</title><style>
    @page { size: A5; margin: 10mm; }
    body { font-family: Montserrat, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #0d1b3d; font-size: 12px; margin: 0; }
    h1 { font-size: 18px; margin: 0; } .muted { color: #64748b; } .r { text-align: right; }
    header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0d1b3d; padding-bottom: 6px; margin-bottom: 10px; }
    table { width: 100%; border-collapse: collapse; } th, td { padding: 4px 2px; vertical-align: top; }
    .items th { text-align: left; border-bottom: 1px solid #cbd5e1; font-size: 11px; color: #64748b; } .items td { border-bottom: 1px dashed #e2e8f0; }
    .sum { width: 60%; margin-left: auto; margin-top: 8px; } .sum .b td { font-weight: 700; font-size: 14px; border-top: 1px solid #0d1b3d; }
    .box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 10px; margin-top: 10px; line-height: 1.6; }
    .qr { display: flex; gap: 12px; align-items: center; border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px; margin-top: 12px; line-height: 1.6; }
    .qr img { width: 120px; height: 120px; image-rendering: pixelated; }
  </style></head><body>
  <header><div><h1>HOÁ ĐƠN BÁN HÀNG</h1><div class="muted">Đơn ${inv.orderCode}</div></div>
  <div class="r"><b>${inv.code}</b><div class="muted">${fmtDateTime(inv.issuedAt)}</div></div></header>
  <div class="box"><b>Khách hàng:</b> ${esc(inv.customerName)}${inv.phone ? ` · ${esc(inv.phone)}` : ""}${inv.address ? `<br><b>Địa chỉ:</b> ${esc(inv.address)}` : ""}</div>
  <table class="items" style="margin-top:10px"><thead><tr><th>#</th><th>Hàng hoá</th><th class="r">SL</th><th class="r">Đơn giá</th><th class="r">Thành tiền</th></tr></thead><tbody>${rows}</tbody></table>
  <table class="sum">${line("Tạm tính", fmtMoney(inv.subtotalVnd))}${inv.discountVnd ? line("Giảm giá", `-${fmtMoney(inv.discountVnd)}`) : ""}${
    inv.shippingFeeVnd ? line("Phí giao hàng", fmtMoney(inv.shippingFeeVnd)) : ""
  }${line("Tổng cộng", fmtMoney(inv.totalVnd), true)}${inv.paidVnd ? line("Đã thanh toán", fmtMoney(inv.paidVnd)) : ""}${line("Còn phải trả", fmtMoney(inv.dueVnd), true)}</table>
  ${qr}
  <p class="muted" style="margin-top:14px">Cảm ơn quý khách!</p>
  <script>window.onload = () => { window.print(); };</script>
  </body></html>`);
  w.document.close();
}

// ---------------------------------------------------------------- Danh sách hoá đơn

type ListItem = Omit<Invoice, "qr" | "items"> & { itemCount: number };
type ListResp = { items: ListItem[]; total: number; pageSize: number; totals: { totalVnd: number; paidVnd: number } };

export function InvoiceList({ manage, onOpenOrder }: { manage: boolean; onOpenOrder: (orderId: number) => void }) {
  const [status, setStatus] = useState<"" | "unpaid" | "paid" | "void">("");
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListResp | null>(null);
  const load = useCallback(() => {
    const p = new URLSearchParams({ page: String(page) });
    if (status) p.set("status", status);
    if (term) p.set("q", term);
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    api<ListResp>("GET", `/invoices?${p}`)
      .then(setData)
      .catch(() => {});
  }, [status, term, from, to, page]);
  useEffect(load, [load]);
  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      setTerm(q.trim());
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const pages = data ? Math.max(Math.ceil(data.total / data.pageSize), 1) : 1;
  const chip = (v: typeof status, label: string) => (
    <button className={`chip ${status === v ? "on" : ""}`} onClick={() => (setStatus(v), setPage(1))}>
      {label}
    </button>
  );
  return (
    <>
      <div className="card">
        <div className="filters">
          {chip("", "Còn hiệu lực")}
          {chip("unpaid", "Chưa thu đủ")}
          {chip("paid", "Đã thanh toán")}
          {chip("void", "Đã huỷ")}
        </div>
        <div className="row gap wrap voucher-filters">
          <input className="order-search" placeholder="Tìm mã hoá đơn (HD000123), mã đơn, tên khách" value={q} onChange={(e) => setQ(e.target.value)} />
          <input type="date" value={from} onChange={(e) => (setFrom(e.target.value), setPage(1))} />
          <span className="muted">→</span>
          <input type="date" value={to} onChange={(e) => (setTo(e.target.value), setPage(1))} />
        </div>
        {data && status !== "void" && (
          <p className="small">
            {data.total} hoá đơn · tổng <b>{fmtMoney(data.totals.totalVnd)}</b> · đã thu <b className="ok">{fmtMoney(data.totals.paidVnd)}</b> · còn phải thu{" "}
            <b className="warn">{fmtMoney(data.totals.totalVnd - data.totals.paidVnd)}</b>
          </p>
        )}
        <table className="table">
          <thead>
            <tr>
              <th>Hoá đơn</th>
              <th>Khách</th>
              <th className="num">Tổng</th>
              <th className="num">Còn phải trả</th>
              <th>Thanh toán</th>
              <th>Ngày xuất</th>
            </tr>
          </thead>
          <tbody>
            {data?.items.length === 0 && (
              <tr>
                <td colSpan={6} className="muted empty-state">
                  Chưa có hoá đơn nào. Hoá đơn được xuất từ chi tiết đơn hàng (hoặc tự động khi xác nhận đơn nếu bật trong Cài đặt thanh toán).
                </td>
              </tr>
            )}
            {data?.items.map((i) => (
              <tr key={i.id} className={`order-tr ${i.status === "void" ? "inactive" : ""}`} onClick={() => onOpenOrder(i.orderId)}>
                <td className="mono">
                  {i.code}
                  <div className="muted small">{i.orderCode}</div>
                </td>
                <td>
                  <b>{i.customerName}</b>
                  <div className="muted small">
                    {i.phone ?? ""} · {i.itemCount} món
                  </div>
                </td>
                <td className="num">{fmtMoney(i.totalVnd)}</td>
                <td className="num">{i.status === "void" ? <span className="muted small">{i.voidReason}</span> : <b className={i.dueVnd > 0 ? "warn" : ""}>{fmtMoney(i.dueVnd)}</b>}</td>
                <td>
                  <span className={`tag order-pay order-pay-${i.paymentState}`}>{PAYMENT_STATE_LABEL[i.paymentState]}</span>
                  {i.sentAt && <div className="muted small">Đã gửi khách</div>}
                </td>
                <td className="small muted">
                  {fmtDateTime(i.issuedAt)}
                  {i.issuedBy && <div>{i.issuedBy}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {pages > 1 && (
          <div className="row gap order-pager">
            <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              ‹ Trước
            </button>
            <span className="small muted">
              Trang {page}/{pages}
            </span>
            <button className="btn btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
              Sau ›
            </button>
          </div>
        )}
      </div>
      {manage && <BankTransactions />}
    </>
  );
}

/** Tiền ngân hàng báo về nhưng nội dung CK không có mã hoá đơn / mã đơn: gán tay vào đơn. */
function BankTransactions() {
  const toast = useToast();
  const [list, setList] = useState<{ id: number; amountVnd: number; bankRef: string | null; content: string | null; at: number }[]>([]);
  const [assign, setAssign] = useState<Record<number, string>>({});
  const load = useCallback(() => {
    api<typeof list>("GET", "/bank-transactions")
      .then(setList)
      .catch(() => {});
  }, []);
  useEffect(load, [load]);
  if (!list.length) return null;
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h4>🏦 Tiền về chưa khớp đơn ({list.length})</h4>
      <p className="muted small">Khách chuyển khoản nhưng nội dung không có mã hoá đơn (HD…) hoặc mã đơn (DH…). Nhập mã đơn để gán khoản tiền vào đơn.</p>
      <table className="table">
        <tbody>
          {list.map((t) => (
            <tr key={t.id}>
              <td>
                <b>{fmtMoney(t.amountVnd)}</b>
                <div className="muted small">{fmtDateTime(t.at)}</div>
              </td>
              <td className="small">{t.content}</td>
              <td className="num">
                <div className="row gap order-stock">
                  <input placeholder="DH000123" value={assign[t.id] ?? ""} onChange={(e) => setAssign({ ...assign, [t.id]: e.target.value })} />
                  <button
                    className="btn btn-sm"
                    disabled={!assign[t.id]?.trim()}
                    onClick={async () => {
                      try {
                        await api("POST", `/bank-transactions/${t.id}/assign`, { order: assign[t.id] });
                        toast("Đã gán vào đơn");
                        load();
                      } catch (e) {
                        toast(errText(e), "err");
                      }
                    }}
                  >
                    Gán
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- Cài đặt thanh toán

type Settings = {
  bank: { bin: string; accountNo: string; accountName: string } | null;
  bankLabel: string | null;
  autoSendOnConfirm: boolean;
  thankOnPaid: boolean;
  invoiceFooter: string | null;
  previewQr: string | null;
  webhook: { enabled: boolean; last4?: string; createdAt?: number };
};

export function PaymentSettings({ canEdit }: { canEdit: boolean }) {
  const toast = useToast();
  const [s, setS] = useState<Settings | null>(null);
  const [f, setF] = useState({ bin: "970436", accountNo: "", accountName: "", autoSendOnConfirm: false, thankOnPaid: true, invoiceFooter: "" });
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const apply = (x: Settings) => {
    setS(x);
    setF({
      bin: x.bank?.bin ?? "970436",
      accountNo: x.bank?.accountNo ?? "",
      accountName: x.bank?.accountName ?? "",
      autoSendOnConfirm: x.autoSendOnConfirm,
      thankOnPaid: x.thankOnPaid,
      invoiceFooter: x.invoiceFooter ?? "",
    });
  };
  useEffect(() => {
    api<Settings>("GET", "/sales-settings")
      .then(apply)
      .catch((e) => toast(errText(e), "err"));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return null;
  const save = async () => {
    setBusy(true);
    try {
      apply(
        await api<Settings>("PUT", "/sales-settings", {
          bank: f.accountNo.trim() ? { bin: f.bin, accountNo: f.accountNo, accountName: f.accountName } : null,
          autoSendOnConfirm: f.autoSendOnConfirm,
          thankOnPaid: f.thankOnPaid,
          invoiceFooter: f.invoiceFooter,
        }),
      );
      toast("Đã lưu cài đặt thanh toán");
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setBusy(false);
    }
  };
  const newToken = async () => {
    if (s.webhook.enabled && !confirm("Tạo khoá mới sẽ làm khoá cũ ngừng hoạt động. Tiếp tục?")) return;
    try {
      const r = await api<{ token: string; last4: string; createdAt: number }>("POST", "/sales-settings/webhook-token");
      setToken(r.token);
      setS({ ...s, webhook: { enabled: true, last4: r.last4, createdAt: r.createdAt } });
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const webhookUrl = `${location.origin}/api/integrations/payments`;
  return (
    <div className="card payment-settings">
      <h4>Tài khoản nhận tiền</h4>
      <p className="muted small">Dùng để tạo mã VietQR trên hoá đơn: khách quét bằng app ngân hàng bất kỳ là điền sẵn số tài khoản, số tiền và nội dung (mã hoá đơn).</p>
      <div className="invoice-grid">
        <div className="order-detail">
          <label>
            Ngân hàng
            <select value={f.bin} disabled={!canEdit} onChange={(e) => setF({ ...f, bin: e.target.value })}>
              {BANKS.map((b) => (
                <option key={b.bin} value={b.bin}>
                  {b.short} – {b.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Số tài khoản
            <input value={f.accountNo} disabled={!canEdit} onChange={(e) => setF({ ...f, accountNo: e.target.value })} inputMode="numeric" />
          </label>
          <label>
            Tên chủ tài khoản
            <input value={f.accountName} disabled={!canEdit} onChange={(e) => setF({ ...f, accountName: e.target.value })} placeholder="NGUYEN VAN A" />
          </label>
        </div>
        {s.previewQr && (
          <div className="invoice-qr">
            <img src={s.previewQr} alt="Mã QR thử" />
            <span className="muted small">Quét thử bằng app ngân hàng để kiểm tra đúng tài khoản ({s.bankLabel}).</span>
          </div>
        )}
      </div>

      <h4>Tự động</h4>
      <label className="check">
        <input type="checkbox" disabled={!canEdit} checked={f.autoSendOnConfirm} onChange={(e) => setF({ ...f, autoSendOnConfirm: e.target.checked })} />
        Khi xác nhận đơn: tự xuất hoá đơn và gửi khách qua Zalo kèm mã QR thanh toán
      </label>
      <label className="check">
        <input type="checkbox" disabled={!canEdit} checked={f.thankOnPaid} onChange={(e) => setF({ ...f, thankOnPaid: e.target.checked })} />
        Khi ngân hàng báo tiền về: tự nhắn khách xác nhận đã nhận tiền
      </label>
      <label>
        Lời chào cuối hoá đơn
        <input value={f.invoiceFooter} disabled={!canEdit} onChange={(e) => setF({ ...f, invoiceFooter: e.target.value })} placeholder="Cảm ơn quý khách đã mua hàng!" />
      </label>
      {canEdit && (
        <div>
          <button className="btn btn-primary" disabled={busy} onClick={save}>
            Lưu cài đặt
          </button>
        </div>
      )}

      <h4>Tự ghi nhận tiền chuyển khoản (webhook ngân hàng)</h4>
      <p className="muted small">
        Kết nối tài khoản ngân hàng với SePay hoặc Casso, rồi khai báo webhook dưới đây. Khi tiền về có nội dung chứa mã hoá đơn (HD…) hoặc mã đơn (DH…), SaleKit tự
        cộng vào "đã thanh toán" của đơn; khoản không khớp hiện ở trang Hoá đơn để gán tay.
      </p>
      <dl className="voucher-dl">
        <dt>Địa chỉ webhook</dt>
        <dd className="mono small">{webhookUrl}</dd>
        <dt>Xác thực</dt>
        <dd className="small">
          API Key — SePay: chọn "API Key" và dán khoá; Casso / khác: gửi header <span className="mono">x-api-key</span>
        </dd>
        <dt>Khoá</dt>
        <dd className="small">{s.webhook.enabled ? <span className="mono">…{s.webhook.last4}</span> : <span className="muted">Chưa tạo</span>}</dd>
      </dl>
      {token && (
        <div className="banner-info card small">
          Khoá mới (chỉ hiện một lần, hãy sao chép ngay): <b className="mono">{token}</b>
        </div>
      )}
      {canEdit && (
        <div className="row gap">
          <button className="btn btn-sm" onClick={newToken}>
            {s.webhook.enabled ? "Tạo khoá mới" : "Tạo khoá webhook"}
          </button>
          {s.webhook.enabled && (
            <button
              className="btn btn-sm btn-danger-outline"
              onClick={async () => {
                if (!confirm("Tắt webhook? Tiền về sẽ không được tự ghi nhận nữa.")) return;
                await api("DELETE", "/sales-settings/webhook-token");
                setToken(null);
                setS({ ...s, webhook: { enabled: false } });
              }}
            >
              Tắt webhook
            </button>
          )}
        </div>
      )}
      {!canEdit && <p className="muted small">Chỉ người có quyền "Thông tin đơn vị" sửa được cài đặt thanh toán.</p>}
    </div>
  );
}

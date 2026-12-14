import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { NavIcon } from "../components/icons.tsx";
import { api, can, fmtDateTime, subscribeRealtime, type Conversation, type User } from "../api.ts";
import { Avatar, errText, Modal, useToast } from "../components/ui.tsx";
import {
  ORDER_STATUSES,
  ORDER_STATUS_LABEL,
  PAYMENT_LABEL,
  PAYMENT_METHODS,
  PAYMENT_STATE_LABEL,
  fmtMoney,
  orderTotals,
  type OrderStatus,
  type PaymentMethod,
  type PaymentState,
} from "../../../server/src/orders/shared.ts";

export type OrderItem = { id: number; productId: number | null; name: string; unitPriceVnd: number; quantity: number; image: string | null };
export type Order = {
  id: number;
  code: string;
  conversationId: number;
  conversationName: string;
  conversationAvatar: string | null;
  accountName: string;
  status: OrderStatus;
  customerName: string;
  phone: string | null;
  address: string | null;
  note: string | null;
  items: OrderItem[];
  subtotalVnd: number;
  discountVnd: number;
  shippingFeeVnd: number;
  totalVnd: number;
  paymentMethod: PaymentMethod;
  paidVnd: number;
  paymentState: PaymentState;
  stockHeld: boolean;
  cancelReason: string | null;
  createdBy: string | null;
  createdAt: number;
  updatedBy: string | null;
  updatedAt: number;
  summarySentAt: number | null;
  next: OrderStatus[];
  editable: boolean;
  canEdit: boolean;
  canMessage: boolean;
};
type OrderEvent = { action: string; detail: Record<string, unknown> | null; at: number; actor: string | null };
type OrderDetail = Order & { events: OrderEvent[] };
type OrderProduct = { id: number; catalogName: string | null; name: string; price: number; image: string | null; stock: number | null; enabled: boolean };
type ListResp = { items: Order[]; total: number; page: number; pageSize: number; byStatus: Partial<Record<OrderStatus, { count: number; totalVnd: number }>> };

/** Nút chuyển trạng thái: chữ trên nút theo trạng thái đích. */
const ACTION_LABEL: Record<OrderStatus, string> = {
  new: "Đưa về Mới",
  confirmed: "Xác nhận đơn",
  shipping: "Giao hàng",
  done: "Hoàn thành",
  cancelled: "Huỷ đơn",
};

export function OrderStatusTag({ status }: { status: OrderStatus }) {
  return <span className={`tag order-st order-st-${status}`}>{ORDER_STATUS_LABEL[status]}</span>;
}
function PayTag({ o }: { o: Pick<Order, "paymentState" | "paidVnd"> }) {
  return <span className={`tag order-pay order-pay-${o.paymentState}`}>{PAYMENT_STATE_LABEL[o.paymentState]}</span>;
}

const digits = (s: string) => {
  const n = Number(s.replace(/\D/g, "").slice(0, 12));
  return Number.isFinite(n) ? n : 0;
};
const moneyInput = (n: number) => (n ? n.toLocaleString("vi-VN") : "");

/** Nghe đơn thay đổi (realtime). */
function useOrderUpdates(fn: (o: Order) => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => subscribeRealtime({ "order:updated": (o: unknown) => ref.current(o as Order) }).off, []);
}

// ---------------------------------------------------------------- Bảng bên phải khung chat

/** Đơn hàng của khách (cùng SĐT = cùng khách) và nút lên đơn mới. */
export function OrdersPanel({ conv, readOnly }: { conv: Conversation; readOnly: boolean }) {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const load = useCallback(() => {
    api<Order[]>("GET", `/conversations/${conv.id}/orders`)
      .then(setOrders)
      .catch(() => setOrders([]));
  }, [conv.id]);
  useEffect(load, [load]);
  useOrderUpdates((o) => {
    if (o.conversationId === conv.id || orders?.some((x) => x.id === o.id)) load();
  });

  const active = orders?.filter((o) => o.status !== "done" && o.status !== "cancelled").length ?? 0;
  const shown = all ? orders : orders?.slice(0, 4);
  return (
    <div className="care-panel order-panel">
      <div className="row between">
        <h4>
          📋 Đơn hàng {active > 0 && <span className="muted small">· {active} đang xử lý</span>}
        </h4>
        {!readOnly && (
          <button className="btn btn-primary btn-sm" onClick={() => setEditing(true)}>
            + Lên đơn
          </button>
        )}
      </div>
      <ul className="log">
        {orders?.length === 0 && <li className="muted small">Chưa có đơn nào. Bấm "Lên đơn" khi khách chốt mua.</li>}
        {shown?.map((o) => (
          <li key={o.id}>
            <button className="order-row" onClick={() => setOpen(o.id)}>
              <span className="row between gap">
                <b className="mono">{o.code}</b>
                <OrderStatusTag status={o.status} />
              </span>
              <span className="small order-row-items">{o.items.map((i) => `${i.name} x${i.quantity}`).join(", ")}</span>
              <span className="row between gap small">
                <b>{fmtMoney(o.totalVnd)}</b>
                <span className="muted">{fmtDateTime(o.createdAt)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {orders && orders.length > 4 && (
        <button className="btn btn-sm" onClick={() => setAll(!all)}>
          {all ? "Thu gọn" : `Xem tất cả ${orders.length} đơn`}
        </button>
      )}
      {editing && (
        <OrderEditor
          convId={conv.id}
          defaults={{ customerName: conv.nickname || conv.name, phone: conv.perms.canSeePhone ? (conv.phone ?? "") : "" }}
          onClose={() => setEditing(false)}
          onSaved={(o) => {
            setEditing(false);
            load();
            setOpen(o.id);
          }}
        />
      )}
      {open !== null && <OrderDetailModal id={open} onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  );
}

// ---------------------------------------------------------------- Lên / sửa đơn

type Line = { key: number; productId: number | null; name: string; unitPriceVnd: number; quantity: number; stock: number | null };
let lineKey = 0;

function OrderEditor({
  convId,
  order,
  defaults,
  onClose,
  onSaved,
}: {
  convId?: number;
  order?: OrderDetail;
  defaults?: { customerName: string; phone: string };
  onClose: () => void;
  onSaved: (o: OrderDetail) => void;
}) {
  const toast = useToast();
  const [products, setProducts] = useState<OrderProduct[]>([]);
  const [q, setQ] = useState("");
  const [pickOpen, setPickOpen] = useState(false);
  const [lines, setLines] = useState<Line[]>(
    () => order?.items.map((i) => ({ key: ++lineKey, productId: i.productId, name: i.name, unitPriceVnd: i.unitPriceVnd, quantity: i.quantity, stock: null })) ?? [],
  );
  const [f, setF] = useState({
    customerName: order?.customerName ?? defaults?.customerName ?? "",
    phone: order?.phone ?? defaults?.phone ?? "",
    address: order?.address ?? "",
    note: order?.note ?? "",
    discountVnd: order?.discountVnd ?? 0,
    shippingFeeVnd: order?.shippingFeeVnd ?? 0,
    paymentMethod: (order?.paymentMethod ?? "cod") as PaymentMethod,
    paidVnd: order?.paidVnd ?? 0,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const itemsLocked = !!order && !order.editable;

  useEffect(() => {
    api<OrderProduct[]>("GET", "/order-products")
      .then((list) => {
        setProducts(list);
        const stock = new Map(list.map((p) => [p.id, p.stock]));
        setLines((ls) => ls.map((l) => (l.productId ? { ...l, stock: stock.get(l.productId) ?? null } : l)));
      })
      .catch(() => {});
  }, []);

  const found = useMemo(() => {
    const t = q.trim().toLowerCase();
    return products.filter((p) => p.enabled && (!t || p.name.toLowerCase().includes(t) || p.catalogName?.toLowerCase().includes(t))).slice(0, 30);
  }, [products, q]);

  const add = (p: OrderProduct) => {
    setLines((ls) => {
      const same = ls.find((l) => l.productId === p.id);
      if (same) return ls.map((l) => (l === same ? { ...l, quantity: l.quantity + 1 } : l));
      return [...ls, { key: ++lineKey, productId: p.id, name: p.name, unitPriceVnd: p.price, quantity: 1, stock: p.stock }];
    });
    setQ("");
    setPickOpen(false);
  };
  const addCustom = () => {
    setLines((ls) => [...ls, { key: ++lineKey, productId: null, name: q.trim(), unitPriceVnd: 0, quantity: 1, stock: null }]);
    setQ("");
  };
  const upd = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const t = orderTotals(lines, f.discountVnd, f.shippingFeeVnd);

  const save = async (confirm: boolean) => {
    setError("");
    if (!lines.length) return setError("Thêm ít nhất 1 món");
    if (lines.some((l) => !l.name.trim())) return setError("Món gõ tay cần có tên");
    if (!f.customerName.trim()) return setError("Nhập tên người nhận");
    setBusy(true);
    try {
      const payload = {
        ...f,
        ...(itemsLocked ? {} : { items: lines.map((l) => ({ productId: l.productId, name: l.name, unitPriceVnd: l.unitPriceVnd, quantity: l.quantity })) }),
        ...(itemsLocked ? { discountVnd: undefined, shippingFeeVnd: undefined } : {}),
      };
      const saved = order
        ? await api<OrderDetail>("PUT", `/orders/${order.id}`, payload)
        : await api<OrderDetail>("POST", `/conversations/${convId}/orders`, { ...payload, status: confirm ? "confirmed" : "new" });
      toast(order ? "Đã lưu đơn" : `Đã lên đơn ${saved.code}`);
      onSaved(saved);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={order ? `Sửa đơn ${order.code}` : "Lên đơn cho khách"} onClose={onClose} width={720}>
      <div className="form order-form">
        <fieldset className="form-group">
          <legend>Món hàng</legend>
          {itemsLocked ? (
            <div className="muted small">Đơn {ORDER_STATUS_LABEL[order!.status].toLowerCase()}: không sửa món, giá, giảm giá, phí giao được nữa.</div>
          ) : (
            <div className="order-pick">
              <input
                placeholder={products.length ? "Tìm sản phẩm trong danh mục, hoặc gõ tên món rồi bấm “Thêm món gõ tay”" : "Gõ tên món"}
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPickOpen(true);
                }}
                onFocus={() => setPickOpen(true)}
                onBlur={() => setTimeout(() => setPickOpen(false), 150)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (found[0] && q.trim()) add(found[0]);
                    else if (q.trim()) addCustom();
                  }
                }}
              />
              <button className="btn btn-sm" type="button" onClick={addCustom}>
                + Thêm món gõ tay
              </button>
              {pickOpen && found.length > 0 && (
                <ul className="order-pick-list" role="listbox">
                  {found.map((p) => (
                    <li key={p.id}>
                      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => add(p)} disabled={p.stock === 0}>
                        {p.image ? <img src={p.image} alt="" /> : <span className="order-pick-noimg" />}
                        <span className="order-pick-name">
                          {p.name}
                          {p.catalogName && <span className="muted small"> · {p.catalogName}</span>}
                        </span>
                        <span className="small">{p.price ? fmtMoney(p.price) : "Liên hệ"}</span>
                        {p.stock !== null && <span className={`small ${p.stock === 0 ? "warn" : "muted"}`}>{p.stock === 0 ? "Hết hàng" : `Còn ${p.stock}`}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {lines.length > 0 && (
            <table className="table order-lines">
              <thead>
                <tr>
                  <th>Món</th>
                  <th className="num">SL</th>
                  <th className="num">Đơn giá</th>
                  <th className="num">Thành tiền</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.key}>
                    <td>
                      {l.productId ? (
                        <span>{l.name}</span>
                      ) : (
                        <input value={l.name} disabled={itemsLocked} placeholder="Tên món" onChange={(e) => upd(l.key, { name: e.target.value })} />
                      )}
                      {l.stock !== null && l.quantity > l.stock && !order?.stockHeld && <div className="warn small">Kho chỉ còn {l.stock}</div>}
                    </td>
                    <td className="num">
                      <input
                        className="order-qty"
                        inputMode="numeric"
                        disabled={itemsLocked}
                        value={l.quantity}
                        onChange={(e) => upd(l.key, { quantity: Math.max(digits(e.target.value), 1) })}
                      />
                    </td>
                    <td className="num">
                      <input className="order-money" inputMode="numeric" disabled={itemsLocked} value={moneyInput(l.unitPriceVnd)} onChange={(e) => upd(l.key, { unitPriceVnd: digits(e.target.value) })} />
                    </td>
                    <td className="num">{fmtMoney(l.unitPriceVnd * l.quantity)}</td>
                    <td>
                      {!itemsLocked && (
                        <button className="tag-x" type="button" title="Bỏ món" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                          ✕
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="form-row">
            <label>
              Giảm giá (đ)
              <input inputMode="numeric" disabled={itemsLocked} value={moneyInput(f.discountVnd)} onChange={(e) => setF({ ...f, discountVnd: digits(e.target.value) })} />
            </label>
            <label>
              Phí giao hàng (đ)
              <input inputMode="numeric" disabled={itemsLocked} value={moneyInput(f.shippingFeeVnd)} onChange={(e) => setF({ ...f, shippingFeeVnd: digits(e.target.value) })} />
            </label>
          </div>
          <OrderMoney o={t} />
        </fieldset>

        <fieldset className="form-group">
          <legend>Giao hàng</legend>
          <div className="form-row">
            <label>
              Người nhận
              <input value={f.customerName} onChange={(e) => setF({ ...f, customerName: e.target.value })} />
            </label>
            <label>
              Số điện thoại
              <input inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
            </label>
          </div>
          <label>
            Địa chỉ
            <input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} placeholder="Số nhà, đường, phường/xã, quận/huyện, tỉnh/thành" />
          </label>
          <label>
            Ghi chú
            <textarea rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Giờ giao, quà tặng kèm, yêu cầu của khách…" />
          </label>
        </fieldset>

        <fieldset className="form-group">
          <legend>Thanh toán</legend>
          <div className="form-row">
            <label>
              Hình thức
              <select value={f.paymentMethod} onChange={(e) => setF({ ...f, paymentMethod: e.target.value as PaymentMethod })}>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_LABEL[m]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Đã thanh toán / đặt cọc (đ)
              <div className="row gap">
                <input inputMode="numeric" value={moneyInput(f.paidVnd)} onChange={(e) => setF({ ...f, paidVnd: digits(e.target.value) })} />
                <button className="btn btn-sm" type="button" onClick={() => setF({ ...f, paidVnd: t.totalVnd })} title="Khách đã trả đủ">
                  Đủ
                </button>
              </div>
            </label>
          </div>
        </fieldset>

        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <span className="muted small">{order ? "" : "Xác nhận đơn sẽ trừ tồn kho (với sản phẩm có theo dõi tồn)."}</span>
          <button className="btn" onClick={onClose}>
            Huỷ
          </button>
          {order ? (
            <button className="btn btn-primary" disabled={busy} onClick={() => save(false)}>
              Lưu đơn
            </button>
          ) : (
            <>
              <button className="btn" disabled={busy} onClick={() => save(false)}>
                Lưu đơn mới
              </button>
              <button className="btn btn-primary" disabled={busy} onClick={() => save(true)}>
                Lưu & xác nhận
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

function OrderMoney({ o, paid }: { o: { subtotalVnd: number; discountVnd: number; shippingFeeVnd: number; totalVnd: number }; paid?: number }) {
  return (
    <dl className="order-money-dl">
      <dt>Tạm tính</dt>
      <dd>{fmtMoney(o.subtotalVnd)}</dd>
      {o.discountVnd > 0 && (
        <>
          <dt>Giảm giá</dt>
          <dd>-{fmtMoney(o.discountVnd)}</dd>
        </>
      )}
      {o.shippingFeeVnd > 0 && (
        <>
          <dt>Phí giao hàng</dt>
          <dd>{fmtMoney(o.shippingFeeVnd)}</dd>
        </>
      )}
      <dt className="order-total">Tổng cộng</dt>
      <dd className="order-total">{fmtMoney(o.totalVnd)}</dd>
      {paid !== undefined && paid > 0 && paid < o.totalVnd && (
        <>
          <dt>Đã cọc · còn thu</dt>
          <dd>
            {fmtMoney(paid)} · <b>{fmtMoney(o.totalVnd - paid)}</b>
          </dd>
        </>
      )}
    </dl>
  );
}

// ---------------------------------------------------------------- Chi tiết đơn

function eventText(e: OrderEvent) {
  const d = e.detail ?? {};
  if (e.action === "created") return `Lên đơn · ${fmtMoney(Number(d.totalVnd ?? 0))}`;
  if (e.action === "status") return `${ORDER_STATUS_LABEL[d.from as OrderStatus]} → ${ORDER_STATUS_LABEL[d.to as OrderStatus]}${d.reason ? ` · ${d.reason}` : ""}`;
  if (e.action === "payment") return `Thanh toán: ${PAYMENT_LABEL[d.paymentMethod as PaymentMethod]} · đã trả ${fmtMoney(Number(d.paidVnd ?? 0))}`;
  if (e.action === "updated") return `Sửa đơn · tổng ${fmtMoney(Number(d.totalVnd ?? 0))}`;
  if (e.action === "sent") return "Gửi tóm tắt đơn cho khách qua Zalo";
  return e.action;
}

export function OrderDetailModal({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged?: () => void }) {
  const toast = useToast();
  const [o, setO] = useState<OrderDetail | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const load = useCallback(() => {
    api<OrderDetail>("GET", `/orders/${id}`)
      .then(setO)
      .catch((e) => {
        toast(errText(e), "err");
        onClose();
      });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);
  useOrderUpdates((u) => u.id === id && !busy && load());

  const run = async (fn: () => Promise<OrderDetail>, ok: string) => {
    setBusy(true);
    try {
      setO(await fn());
      toast(ok);
      onChanged?.();
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setBusy(false);
    }
  };
  const move = (to: OrderStatus) => {
    if (to === "cancelled") return setCancelling(true);
    void run(() => api<OrderDetail>("POST", `/orders/${id}/status`, { status: to }), `Đơn: ${ORDER_STATUS_LABEL[to]}`);
  };
  const send = () =>
    run(async () => (await api<{ order: OrderDetail }>("POST", `/orders/${id}/send`)).order, "Đã gửi tóm tắt đơn cho khách");

  if (!o) return null;
  return (
    <Modal title={`Đơn ${o.code}`} onClose={onClose} width={640}>
      <div className="order-detail">
        <div className="row between wrap gap">
          <div className="row gap">
            <Avatar name={o.conversationName} src={o.conversationAvatar} size={36} />
            <div>
              <b>{o.conversationName}</b>
              <div className="muted small">qua {o.accountName}</div>
            </div>
          </div>
          <div className="row gap">
            <OrderStatusTag status={o.status} />
            <PayTag o={o} />
          </div>
        </div>

        <table className="table order-lines">
          <tbody>
            {o.items.map((i) => (
              <tr key={i.id}>
                <td>
                  {i.name}
                  <div className="muted small">
                    {i.quantity} × {fmtMoney(i.unitPriceVnd)}
                  </div>
                </td>
                <td className="num">{fmtMoney(i.unitPriceVnd * i.quantity)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <OrderMoney o={o} paid={o.paidVnd} />

        <dl className="voucher-dl order-dl">
          <dt>Người nhận</dt>
          <dd>
            {o.customerName}
            {o.phone ? ` · ${o.phone}` : ""}
          </dd>
          <dt>Địa chỉ</dt>
          <dd>{o.address || <span className="muted">Chưa có</span>}</dd>
          <dt>Thanh toán</dt>
          <dd>
            {PAYMENT_LABEL[o.paymentMethod]}
            {o.paidVnd > 0 && ` · đã trả ${fmtMoney(o.paidVnd)}`}
          </dd>
          {o.note && (
            <>
              <dt>Ghi chú</dt>
              <dd>{o.note}</dd>
            </>
          )}
          {o.cancelReason && (
            <>
              <dt>Lý do huỷ</dt>
              <dd>{o.cancelReason}</dd>
            </>
          )}
        </dl>

        {o.canEdit && o.next.length > 0 && !cancelling && (
          <div className="row gap wrap order-actions">
            {o.next.map((s) => (
              <button key={s} className={`btn ${s === "cancelled" ? "btn-danger-outline" : s === "new" ? "" : "btn-primary"}`} disabled={busy} onClick={() => move(s)}>
                {ACTION_LABEL[s]}
              </button>
            ))}
          </div>
        )}
        {cancelling && (
          <div className="care-form">
            <input placeholder="Lý do huỷ (khách đổi ý, hết hàng, trả hàng…)" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
            <div className="row gap">
              <button
                className="btn btn-danger-outline btn-sm"
                disabled={busy}
                onClick={async () => {
                  await run(() => api<OrderDetail>("POST", `/orders/${id}/status`, { status: "cancelled", reason }), "Đã huỷ đơn");
                  setCancelling(false);
                }}
              >
                Huỷ đơn
              </button>
              <button className="btn btn-sm" onClick={() => setCancelling(false)}>
                Không huỷ
              </button>
            </div>
            {o.status === "done" && <span className="muted small">Đơn đã hoàn thành: huỷ sẽ hoàn tồn kho và xoá lần mua đã ghi cho khách.</span>}
          </div>
        )}

        <div className="row gap wrap">
          {o.canMessage && (
            <button className="btn" disabled={busy} onClick={send} title="Gửi danh sách món, tổng tiền, thông tin giao hàng cho khách bằng số Zalo của hội thoại">
              💬 Gửi khách qua Zalo
            </button>
          )}
          <button className="btn" onClick={() => printOrder(o)}>
            🖨 In phiếu
          </button>
          {o.canEdit && o.status !== "cancelled" && o.status !== "done" && (
            <button className="btn" onClick={() => setEditing(true)}>
              ✎ Sửa đơn
            </button>
          )}
          {o.summarySentAt && <span className="muted small">Đã gửi khách lúc {fmtDateTime(o.summarySentAt)}</span>}
        </div>

        <h4>Lịch sử</h4>
        <ul className="log">
          {o.events.map((e, n) => (
            <li key={n}>
              <span className="small">{eventText(e)}</span>
              <div className="muted small">
                {e.actor ? `${e.actor} · ` : ""}
                {fmtDateTime(e.at)}
              </div>
            </li>
          ))}
        </ul>
      </div>
      {editing && (
        <OrderEditor
          order={o}
          onClose={() => setEditing(false)}
          onSaved={(n) => {
            setO(n);
            setEditing(false);
            onChanged?.();
          }}
        />
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- In phiếu

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Phiếu đơn khổ A5 (in từ trình duyệt; chọn khổ 80mm trong hộp thoại in nếu dùng máy in nhiệt). */
function printOrder(o: OrderDetail) {
  const w = window.open("", "_blank", "width=720,height=900");
  if (!w) return;
  const rows = o.items
    .map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.name)}</td><td class="r">${i.quantity}</td><td class="r">${fmtMoney(i.unitPriceVnd)}</td><td class="r">${fmtMoney(i.unitPriceVnd * i.quantity)}</td></tr>`)
    .join("");
  const line = (k: string, v: string, b = false) => `<tr${b ? ' class="b"' : ""}><td>${k}</td><td class="r">${v}</td></tr>`;
  const due = o.totalVnd - o.paidVnd;
  w.document.write(`<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${o.code}</title><style>
    @page { size: A5; margin: 10mm; }
    body { font-family: Montserrat, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #0d1b3d; font-size: 12px; margin: 0; }
    h1 { font-size: 18px; margin: 0; } .muted { color: #64748b; } .r { text-align: right; } .mono { font-family: "JetBrains Mono", ui-monospace, Menlo, monospace; }
    header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0d1b3d; padding-bottom: 6px; margin-bottom: 10px; }
    table { width: 100%; border-collapse: collapse; } th, td { padding: 4px 2px; vertical-align: top; }
    .items th { text-align: left; border-bottom: 1px solid #cbd5e1; font-size: 11px; color: #64748b; } .items td { border-bottom: 1px dashed #e2e8f0; }
    .sum { width: 60%; margin-left: auto; margin-top: 8px; } .sum .b td { font-weight: 700; font-size: 14px; border-top: 1px solid #0d1b3d; }
    .box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 10px; margin-top: 10px; line-height: 1.6; }
  </style></head><body>
  <header><div><h1>PHIẾU ĐƠN HÀNG</h1><div class="muted">${esc(o.accountName)}</div></div>
  <div class="r"><b class="mono">${o.code}</b><div class="muted">${fmtDateTime(o.createdAt)}</div></div></header>
  <div class="box"><b>Người nhận:</b> ${esc(o.customerName)}${o.phone ? ` · ${esc(o.phone)}` : ""}<br><b>Địa chỉ:</b> ${esc(o.address ?? "")}${
    o.note ? `<br><b>Ghi chú:</b> ${esc(o.note)}` : ""
  }</div>
  <table class="items" style="margin-top:10px"><thead><tr><th>#</th><th>Món</th><th class="r">SL</th><th class="r">Đơn giá</th><th class="r">Thành tiền</th></tr></thead><tbody>${rows}</tbody></table>
  <table class="sum">${line("Tạm tính", fmtMoney(o.subtotalVnd))}${o.discountVnd ? line("Giảm giá", `-${fmtMoney(o.discountVnd)}`) : ""}${
    o.shippingFeeVnd ? line("Phí giao hàng", fmtMoney(o.shippingFeeVnd)) : ""
  }${line("Tổng cộng", fmtMoney(o.totalVnd), true)}${o.paidVnd ? line("Đã thanh toán", fmtMoney(o.paidVnd)) : ""}${line(
    o.paymentMethod === "cod" ? "Thu hộ (COD)" : "Còn phải thu",
    fmtMoney(Math.max(due, 0)),
    true,
  )}</table>
  <p class="muted" style="margin-top:14px">Thanh toán: ${PAYMENT_LABEL[o.paymentMethod]} · Trạng thái: ${ORDER_STATUS_LABEL[o.status]}</p>
  <script>window.onload = () => { window.print(); };</script>
  </body></html>`);
  w.document.close();
}

// ---------------------------------------------------------------- Trang Đơn hàng

type Filter = { status: "" | OrderStatus; payment: "" | PaymentState; q: string; from: string; to: string; mine: boolean };

export function OrdersPage({ user }: { user: User }) {
  const [tab, setTab] = useState<"orders" | "stock">("orders");
  const manage = can(user, "ORDER_MANAGE");
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h2 className="page-title">
            <NavIcon name="orders" />
            Đơn hàng
          </h2>
          <p className="muted">
            Đơn nhân viên lên cho khách ngay trong khung chat (bảng thông tin bên phải → “Lên đơn”). Theo dõi đơn từ Mới → Đã xác nhận → Đang giao → Hoàn thành; xác nhận đơn trừ tồn kho, huỷ đơn hoàn lại; đơn hoàn thành được
            ghi thành lần mua của khách để chăm sóc tự động tính đúng.
          </p>
        </div>
      </header>
      {manage && (
        <div className="filters care-tabs">
          <button className={`chip ${tab === "orders" ? "on" : ""}`} onClick={() => setTab("orders")}>
            📋 Đơn hàng
          </button>
          <button className={`chip ${tab === "stock" ? "on" : ""}`} onClick={() => setTab("stock")}>
            📦 Tồn kho
          </button>
        </div>
      )}
      {tab === "orders" ? <OrderList /> : <StockTab />}
    </div>
  );
}

function OrderList() {
  const [f, setF] = useState<Filter>({ status: "", payment: "", q: "", from: "", to: "", mine: false });
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListResp | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const load = useCallback(() => {
    const p = new URLSearchParams();
    if (f.status) p.set("status", f.status);
    if (f.payment) p.set("payment", f.payment);
    if (f.q) p.set("q", f.q);
    if (f.from) p.set("from", f.from);
    if (f.to) p.set("to", f.to);
    if (f.mine) p.set("mine", "1");
    p.set("page", String(page));
    api<ListResp>("GET", `/orders?${p}`)
      .then(setData)
      .catch(() => {});
  }, [f, page]);
  useEffect(load, [load]);
  // Đơn đang hiện thay đổi: cập nhật tại chỗ; đơn mới: tải lại trang đầu
  useOrderUpdates((o) => {
    if (data?.items.some((x) => x.id === o.id)) setData((d) => d && { ...d, items: d.items.map((x) => (x.id === o.id ? o : x)) });
    else if (page === 1) load();
  });
  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      setF((x) => ({ ...x, q: q.trim() }));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const set = (patch: Partial<Filter>) => {
    setPage(1);
    setF({ ...f, ...patch });
  };
  const allCount = data ? Object.values(data.byStatus).reduce((s, x) => s + (x?.count ?? 0), 0) : 0;
  const pages = data ? Math.max(Math.ceil(data.total / data.pageSize), 1) : 1;

  return (
    <div className="card">
      <div className="filters">
        <button className={`chip ${f.status === "" ? "on" : ""}`} onClick={() => set({ status: "" })}>
          Tất cả {data && <span className="muted">{allCount}</span>}
        </button>
        {ORDER_STATUSES.map((s) => (
          <button key={s} className={`chip ${f.status === s ? "on" : ""}`} onClick={() => set({ status: s })}>
            {ORDER_STATUS_LABEL[s]} {data && <span className="muted">{data.byStatus[s]?.count ?? 0}</span>}
          </button>
        ))}
      </div>
      <div className="row gap wrap voucher-filters">
        <input className="order-search" placeholder="Tìm mã đơn (DH000123), tên khách, địa chỉ, SĐT" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={f.payment} onChange={(e) => set({ payment: e.target.value as Filter["payment"] })} style={{ width: "auto" }}>
          <option value="">Mọi thanh toán</option>
          {(["unpaid", "partial", "paid"] as const).map((s) => (
            <option key={s} value={s}>
              {PAYMENT_STATE_LABEL[s]}
            </option>
          ))}
        </select>
        <input type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} style={{ width: "auto" }} />
        <span className="muted">→</span>
        <input type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} style={{ width: "auto" }} />
        <label className="check">
          <input type="checkbox" checked={f.mine} onChange={(e) => set({ mine: e.target.checked })} /> Đơn tôi lên
        </label>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Mã đơn</th>
            <th>Khách</th>
            <th>Món</th>
            <th className="num">Tổng</th>
            <th>Thanh toán</th>
            <th>Trạng thái</th>
            <th>Ngày lên</th>
          </tr>
        </thead>
        <tbody>
          {data?.items.length === 0 && (
            <tr>
              <td colSpan={7} className="muted empty-state">
                Chưa có đơn nào{f.status || f.q || f.payment || f.from || f.to || f.mine ? " khớp bộ lọc" : ""}.
              </td>
            </tr>
          )}
          {data?.items.map((o) => (
            <tr key={o.id} className="order-tr" onClick={() => setOpen(o.id)}>
              <td className="mono">{o.code}</td>
              <td>
                <b>{o.customerName}</b>
                <div className="muted small">
                  {o.phone ?? ""}
                  {o.customerName !== o.conversationName ? ` · Zalo: ${o.conversationName}` : ""}
                </div>
              </td>
              <td className="small order-td-items">{o.items.map((i) => `${i.name} x${i.quantity}`).join(", ")}</td>
              <td className="num">
                <b>{fmtMoney(o.totalVnd)}</b>
              </td>
              <td>
                <PayTag o={o} />
                <div className="muted small">{PAYMENT_LABEL[o.paymentMethod]}</div>
              </td>
              <td>
                <OrderStatusTag status={o.status} />
              </td>
              <td className="small muted">
                {fmtDateTime(o.createdAt)}
                {o.createdBy && <div>{o.createdBy}</div>}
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
            Trang {page}/{pages} · {data?.total} đơn
          </span>
          <button className="btn btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Sau ›
          </button>
        </div>
      )}
      {open !== null && <OrderDetailModal id={open} onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  );
}

/** Tồn kho theo danh mục sản phẩm (đồng bộ từ Zalo ở trang Trợ lý AI). Để trống = không theo dõi tồn. */
function StockTab() {
  const toast = useToast();
  const [list, setList] = useState<OrderProduct[] | null>(null);
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState<Record<number, string>>({});
  useEffect(() => {
    api<OrderProduct[]>("GET", "/order-products")
      .then(setList)
      .catch((e) => toast(errText(e), "err"));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (p: OrderProduct) => {
    const v = (draft[p.id] ?? "").trim();
    try {
      const r = await api<{ stock: number | null }>("PUT", `/order-products/${p.id}/stock`, { stock: v === "" ? null : Number(v.replace(/\D/g, "")) });
      setList((l) => l && l.map((x) => (x.id === p.id ? { ...x, stock: r.stock } : x)));
      setDraft(({ [p.id]: _, ...rest }) => rest);
      toast("Đã lưu tồn kho");
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const shown = (list ?? []).filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="card">
      <p className="muted small">
        Sản phẩm lấy từ danh mục sản phẩm Zalo (đồng bộ ở trang Trợ lý AI → Sản phẩm). Nhập số tồn để hệ thống trừ khi xác nhận đơn và chặn lên đơn quá số còn; để trống = không theo dõi tồn. Đồng bộ lại danh mục vẫn giữ số tồn.
      </p>
      <input className="order-search" placeholder="Tìm sản phẩm" value={q} onChange={(e) => setQ(e.target.value)} style={{ margin: "10px 0" }} />
      <table className="table">
        <thead>
          <tr>
            <th>Sản phẩm</th>
            <th className="num">Giá</th>
            <th className="num">Tồn kho</th>
          </tr>
        </thead>
        <tbody>
          {list?.length === 0 && (
            <tr>
              <td colSpan={3} className="muted empty-state">
                Chưa có sản phẩm. Đồng bộ danh mục sản phẩm Zalo ở trang Trợ lý AI trước.
              </td>
            </tr>
          )}
          {shown.map((p) => {
            const d = draft[p.id];
            const dirty = d !== undefined && d.trim() !== (p.stock === null ? "" : String(p.stock));
            return (
              <tr key={p.id} className={p.enabled ? "" : "inactive"}>
                <td>
                  {p.name}
                  {p.catalogName && <div className="muted small">{p.catalogName}</div>}
                </td>
                <td className="num">{p.price ? fmtMoney(p.price) : <span className="muted">Liên hệ</span>}</td>
                <td className="num">
                  <div className="row gap order-stock">
                    <input
                      inputMode="numeric"
                      placeholder="Không theo dõi"
                      value={d ?? (p.stock === null ? "" : String(p.stock))}
                      onChange={(e) => setDraft({ ...draft, [p.id]: e.target.value.replace(/\D/g, "") })}
                      onKeyDown={(e) => e.key === "Enter" && dirty && save(p)}
                    />
                    <button className="btn btn-sm" disabled={!dirty} onClick={() => save(p)}>
                      Lưu
                    </button>
                  </div>
                  {p.stock === 0 && <div className="warn small">Hết hàng</div>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

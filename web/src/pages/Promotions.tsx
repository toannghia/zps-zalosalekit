import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, fmtDate, fmtDateTime, fmtVnd, getToken } from "../api.ts";
import { errText, Modal, useToast } from "../components/ui.tsx";

/** Chương trình khuyến mãi dùng MÃ CHUNG (VD TET2027): tạo, quản lý, thống kê; áp mã ở quầy. */
export type PromoState = "scheduled" | "running" | "paused" | "ended" | "expired" | "soldout";
export type Promotion = {
  id: number;
  name: string;
  code: string;
  kind: "percent" | "amount";
  value: number;
  maxDiscountVnd: number | null;
  minSpendVnd: number;
  offer: string;
  startsAt: number;
  endsAt: number;
  startDate: string;
  endDate: string;
  maxUses: number | null;
  perCustomer: number | null;
  status: "active" | "paused" | "ended";
  state: PromoState;
  stateLabel: string;
  note: string | null;
  createdAt: number;
  stats?: { uses: number; customers: number; billVnd: number; discountVnd: number };
  remaining?: number | null;
};
export type PromoUse = {
  id: number;
  promotionId: number;
  code: string;
  promotionName: string;
  conversationId: number | null;
  customerName: string | null;
  billVnd: number;
  discountVnd: number;
  note: string | null;
  source: "salekit" | "pos";
  externalRef: string | null;
  usedBy: string | null;
  usedAt: number;
  revertedAt: number | null;
  revertedBy: string | null;
  revertReason: string | null;
  purchaseRecorded: boolean;
};
type Report = {
  uses: number;
  customers: number;
  billVnd: number;
  discountVnd: number;
  anonymous: number;
  newCustomers: number;
  avgBillVnd: number;
  reverted: number;
  remaining: number | null;
  byDay: { day: string; uses: number; billVnd: number; discountVnd: number }[];
  byStaff: { name: string; uses: number; discountVnd: number }[];
};
type PromoDetail = Promotion & { report: Report; uses: PromoUse[] };

const STATE_CLASS: Record<PromoState, string> = { running: "tag-me", scheduled: "", paused: "tag-admin", ended: "tag-warn", expired: "tag-warn", soldout: "tag-warn" };
export const PromoStateTag = ({ p }: { p: Pick<Promotion, "state" | "stateLabel"> }) => <span className={`tag ${STATE_CLASS[p.state]}`}>{p.stateLabel}</span>;

const todayStr = () => new Date().toLocaleDateString("sv-SE");
const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toLocaleDateString("sv-SE");
const pct = (x: number) => `${Math.round(x * 100)}%`;
const limits = (p: Promotion) =>
  [p.maxUses ? `tối đa ${p.maxUses} lượt` : "không giới hạn lượt", p.perCustomer ? `${p.perCustomer} lượt/khách` : null].filter(Boolean).join(" · ");

// ---------------- Quản lý (admin) ----------------
export function PromotionsTab() {
  const toast = useToast();
  const [items, setItems] = useState<Promotion[] | null>(null);
  const [edit, setEdit] = useState<Promotion | "new" | null>(null);
  const [detail, setDetail] = useState<number | null>(null);
  const load = useCallback(
    () =>
      api<Promotion[]>("GET", "/promotions")
        .then(setItems)
        .catch((e) => toast(errText(e), "err")),
    [toast],
  );
  useEffect(() => void load(), [load]);

  const setStatus = async (p: Promotion, status: Promotion["status"], msg: string) => {
    try {
      await api("POST", `/promotions/${p.id}/status`, { status });
      toast(msg);
      void load();
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const remove = async (p: Promotion) => {
    if (!confirm(`Xoá chương trình “${p.name}” (${p.code})?`)) return;
    try {
      await api("DELETE", `/promotions/${p.id}`);
      toast("Đã xoá chương trình");
      void load();
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  const running = items?.filter((p) => p.state === "running") ?? [];
  const sum = (k: "uses" | "billVnd" | "discountVnd") => (items ?? []).reduce((s, p) => s + (p.stats?.[k] ?? 0), 0);

  return (
    <>
      {items && items.length > 0 && (
        <div className="care-kpis">
          <Kpi label="Đang chạy" value={String(running.length)} sub={`${items.length} chương trình`} />
          <Kpi label="Lượt dùng" value={String(sum("uses"))} />
          <Kpi label="Doanh thu hoá đơn có mã" value={fmtVnd(sum("billVnd"))} />
          <Kpi label="Tổng tiền đã giảm" value={fmtVnd(sum("discountVnd"))} />
        </div>
      )}
      <div className="card">
        <div className="row between wrap gap" style={{ marginBottom: 12 }}>
          <p className="muted small" style={{ margin: 0, maxWidth: 640 }}>
            Một <b>mã chung</b> (VD <code>TET2027</code>) cho mọi khách, chạy trong khoảng ngày bạn chọn, có thể giới hạn tổng số lượt và số lượt mỗi khách. Thu ngân nhập mã ở tab “Xác nhận mã” như mã ưu
            đãi thường.
          </p>
          <button className="btn btn-primary" onClick={() => setEdit("new")}>
            + Tạo chương trình
          </button>
        </div>
        {items && items.length === 0 ? (
          <div className="empty">
            <div className="empty-icon">🏷</div>
            <div className="muted">Chưa có chương trình khuyến mãi nào.</div>
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Chương trình</th>
                <th>Ưu đãi</th>
                <th>Thời gian</th>
                <th>Trạng thái</th>
                <th>Lượt dùng</th>
                <th>Đã giảm</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items?.map((p) => (
                <tr key={p.id}>
                  <td>
                    <b>{p.name}</b>
                    <div>
                      <code>{p.code}</code>
                    </div>
                  </td>
                  <td className="small">
                    {p.offer}
                    <div className="muted">{limits(p)}</div>
                  </td>
                  <td className="small muted">
                    {fmtDate(p.startsAt)} → {fmtDate(p.endsAt)}
                  </td>
                  <td>
                    <PromoStateTag p={p} />
                  </td>
                  <td>
                    <b>{p.stats?.uses ?? 0}</b>
                    {p.maxUses ? <span className="muted">/{p.maxUses}</span> : null}
                    <div className="muted small">{p.stats?.customers ?? 0} khách</div>
                  </td>
                  <td>{fmtVnd(p.stats?.discountVnd ?? 0)}</td>
                  <td className="actions">
                    <div className="row gap wrap" style={{ justifyContent: "flex-end" }}>
                      <button className="btn btn-sm" onClick={() => setDetail(p.id)}>
                        📊 Thống kê
                      </button>
                      <button className="btn btn-sm" onClick={() => setEdit(p)}>
                        Sửa
                      </button>
                      {p.status === "active" && p.state !== "expired" && (
                        <button className="btn btn-sm" onClick={() => setStatus(p, "paused", "Đã tạm dừng chương trình")}>
                          Tạm dừng
                        </button>
                      )}
                      {p.status !== "active" && p.state !== "expired" && (
                        <button className="btn btn-sm" onClick={() => setStatus(p, "active", p.status === "ended" ? "Đã mở lại chương trình" : "Đã cho chạy tiếp")}>
                          {p.status === "ended" ? "Mở lại" : "Chạy tiếp"}
                        </button>
                      )}
                      {p.status !== "ended" && (p.stats?.uses ?? 0) > 0 && (
                        <button className="btn btn-sm btn-danger" onClick={() => confirm(`Kết thúc chương trình “${p.name}”? Mã ${p.code} sẽ không dùng được nữa.`) && setStatus(p, "ended", "Đã kết thúc chương trình")}>
                          Kết thúc
                        </button>
                      )}
                      {(p.stats?.uses ?? 0) === 0 && (
                        <button className="btn btn-sm btn-danger" onClick={() => remove(p)}>
                          Xoá
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {edit && (
        <PromoForm
          initial={edit === "new" ? null : edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            void load();
          }}
        />
      )}
      {detail !== null && <PromoDetailModal id={detail} onClose={() => setDetail(null)} onChanged={load} />}
    </>
  );
}

type FormState = {
  name: string;
  code: string;
  kind: "percent" | "amount";
  value: string;
  maxDiscountVnd: string;
  minSpendVnd: string;
  startDate: string;
  endDate: string;
  maxUses: string;
  perCustomer: string;
  note: string;
};
const num = (s: string) => Number(s.replace(/\D/g, "")) || 0;

function PromoForm({ initial, onClose, onSaved }: { initial: Promotion | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState<FormState>(() =>
    initial
      ? {
          name: initial.name,
          code: initial.code,
          kind: initial.kind,
          value: String(initial.value),
          maxDiscountVnd: initial.maxDiscountVnd ? String(initial.maxDiscountVnd) : "",
          minSpendVnd: initial.minSpendVnd ? String(initial.minSpendVnd) : "",
          startDate: initial.startDate,
          endDate: initial.endDate,
          maxUses: initial.maxUses ? String(initial.maxUses) : "",
          perCustomer: initial.perCustomer ? String(initial.perCustomer) : "",
          note: initial.note ?? "",
        }
      : { name: "", code: "", kind: "percent", value: "10", maxDiscountVnd: "", minSpendVnd: "", startDate: todayStr(), endDate: plusDays(30), maxUses: "", perCustomer: "1", note: "" },
  );
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<FormState>) => setF((x) => ({ ...x, ...p }));
  const locked = !!initial && (initial.stats?.uses ?? 0) > 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const payload = {
      name: f.name,
      code: f.code,
      kind: f.kind,
      value: num(f.value),
      maxDiscountVnd: f.kind === "percent" && f.maxDiscountVnd ? num(f.maxDiscountVnd) : null,
      minSpendVnd: num(f.minSpendVnd),
      startDate: f.startDate,
      endDate: f.endDate,
      maxUses: f.maxUses ? num(f.maxUses) : null,
      perCustomer: f.perCustomer ? num(f.perCustomer) : null,
      note: f.note,
    };
    try {
      if (initial) await api("PATCH", `/promotions/${initial.id}`, payload);
      else await api("POST", "/promotions", payload);
      toast(initial ? "Đã lưu chương trình" : `Đã tạo chương trình, mã ${f.code.toUpperCase()}`);
      onSaved();
    } catch (err) {
      toast(errText(err), "err");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={initial ? `Sửa chương trình ${initial.code}` : "Tạo chương trình khuyến mãi"} onClose={onClose} width={560}>
      <form className="form" onSubmit={submit}>
        <label>
          Tên chương trình
          <input autoFocus required maxLength={120} value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="VD: Tết 2027 – giảm 20%" />
        </label>
        <label>
          Mã khuyến mãi (khách đọc cho thu ngân)
          <input
            className="voucher-input"
            required
            disabled={locked}
            maxLength={20}
            value={f.code}
            onChange={(e) => set({ code: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "") })}
            placeholder="TET2027"
          />
          {locked && <span className="muted small">Đã có lượt dùng nên không đổi được mã.</span>}
        </label>
        <div className="row gap wrap">
          <label style={{ flex: "1 1 140px" }}>
            Loại ưu đãi
            <select value={f.kind} onChange={(e) => set({ kind: e.target.value as FormState["kind"] })}>
              <option value="percent">Giảm theo %</option>
              <option value="amount">Giảm số tiền</option>
            </select>
          </label>
          <label style={{ flex: "1 1 120px" }}>
            {f.kind === "percent" ? "Phần trăm giảm" : "Số tiền giảm (₫)"}
            <input required inputMode="numeric" value={f.value} onChange={(e) => set({ value: e.target.value })} />
          </label>
          {f.kind === "percent" && (
            <label style={{ flex: "1 1 140px" }}>
              Giảm tối đa (₫, bỏ trống = không trần)
              <input inputMode="numeric" value={f.maxDiscountVnd} onChange={(e) => set({ maxDiscountVnd: e.target.value })} placeholder="VD 100000" />
            </label>
          )}
        </div>
        <label>
          Hoá đơn tối thiểu (₫)
          <input inputMode="numeric" value={f.minSpendVnd} onChange={(e) => set({ minSpendVnd: e.target.value })} placeholder="0 = không yêu cầu" />
        </label>
        <div className="row gap wrap">
          <label style={{ flex: 1 }}>
            Từ ngày
            <input type="date" required value={f.startDate} onChange={(e) => set({ startDate: e.target.value })} />
          </label>
          <label style={{ flex: 1 }}>
            Đến hết ngày
            <input type="date" required value={f.endDate} min={f.startDate} onChange={(e) => set({ endDate: e.target.value })} />
          </label>
        </div>
        <div className="row gap wrap">
          <label style={{ flex: 1 }}>
            Tổng số lượt (bỏ trống = không giới hạn)
            <input inputMode="numeric" value={f.maxUses} onChange={(e) => set({ maxUses: e.target.value })} placeholder="VD 200" />
          </label>
          <label style={{ flex: 1 }}>
            Số lượt mỗi khách (bỏ trống = không giới hạn)
            <input inputMode="numeric" value={f.perCustomer} onChange={(e) => set({ perCustomer: e.target.value })} />
          </label>
        </div>
        {f.perCustomer && <div className="muted small">Có giới hạn lượt mỗi khách thì thu ngân phải chọn khách khi áp mã (tính gộp theo số điện thoại).</div>}
        <label>
          Ghi chú nội bộ
          <input maxLength={500} value={f.note} onChange={(e) => set({ note: e.target.value })} placeholder="VD: áp dụng mọi dịch vụ, không cộng dồn" />
        </label>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Thôi
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {initial ? "Lưu" : "Tạo chương trình"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function PromoDetailModal({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<PromoDetail | null>(null);
  const load = useCallback(
    () =>
      api<PromoDetail>("GET", `/promotions/${id}`)
        .then(setD)
        .catch((e) => toast(errText(e), "err")),
    [id, toast],
  );
  useEffect(() => void load(), [load]);

  const revert = async (u: PromoUse) => {
    const reason = prompt(
      `Hoàn tác lượt dùng ${fmtVnd(u.discountVnd)} của ${u.customerName ?? "khách lẻ"}?\n${u.purchaseRecorded ? "Lần mua ghi lúc áp mã sẽ bị xoá. " : ""}Nhập lý do:`,
    );
    if (!reason?.trim()) return;
    try {
      await api("POST", `/promotion-uses/${u.id}/revert`, { reason: reason.trim() });
      toast("Đã hoàn tác lượt dùng");
      void load();
      onChanged();
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const exportCsv = async () => {
    try {
      const res = await fetch(`/api/promotions/${id}/uses.csv`, { headers: { authorization: `Bearer ${getToken()}` } });
      if (!res.ok) throw new Error(`Lỗi ${res.status}`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `khuyen-mai-${d?.code ?? id}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  const r = d?.report;
  const maxDay = Math.max(1, ...(r?.byDay.map((x) => x.uses) ?? [1]));
  return (
    <Modal title={d ? `${d.name} · ${d.code}` : "Thống kê"} onClose={onClose} width={860}>
      {d && r && (
        <div className="promo-detail">
          <div className="row gap wrap" style={{ alignItems: "center" }}>
            <PromoStateTag p={d} />
            <span className="small">{d.offer}</span>
            <span className="muted small">
              {fmtDate(d.startsAt)} → {fmtDate(d.endsAt)} · {limits(d)}
            </span>
            <button className="btn btn-sm" style={{ marginLeft: "auto" }} onClick={exportCsv}>
              ⬇ Xuất CSV
            </button>
          </div>
          {d.note && <div className="muted small">{d.note}</div>}
          <div className="care-kpis" style={{ marginTop: 12 }}>
            <Kpi label="Lượt dùng" value={String(r.uses)} sub={r.remaining !== null ? `còn ${r.remaining} lượt` : r.reverted ? `${r.reverted} lượt đã hoàn tác` : undefined} />
            <Kpi label="Khách" value={String(r.customers)} sub={[r.newCustomers ? `${r.newCustomers} khách mới` : null, r.anonymous ? `${r.anonymous} lượt khách lẻ` : null].filter(Boolean).join(" · ") || undefined} />
            <Kpi label="Doanh thu hoá đơn" value={fmtVnd(r.billVnd)} sub={r.uses ? `TB ${fmtVnd(r.avgBillVnd)}/hoá đơn` : undefined} />
            <Kpi label="Tiền đã giảm" value={fmtVnd(r.discountVnd)} sub={r.billVnd ? `${pct(r.discountVnd / r.billVnd)} doanh thu` : undefined} />
          </div>
          <div className="two-col promo-cols">
            <div>
              <h3>Theo ngày</h3>
              {r.byDay.length === 0 ? (
                <div className="muted small">Chưa có lượt dùng.</div>
              ) : (
                <table className="table">
                  <tbody>
                    {r.byDay.map((x) => (
                      <tr key={x.day}>
                        <td className="small">{x.day.split("-").reverse().join("/")}</td>
                        <td style={{ width: "50%" }}>
                          <div className="promo-bar" style={{ width: `${(x.uses / maxDay) * 100}%` }} />
                        </td>
                        <td className="small">
                          <b>{x.uses}</b> lượt
                        </td>
                        <td className="small muted">−{fmtVnd(x.discountVnd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div>
              <h3>Theo người xác nhận</h3>
              <table className="table">
                <tbody>
                  {r.byStaff.map((x) => (
                    <tr key={x.name}>
                      <td>{x.name}</td>
                      <td>{x.uses} lượt</td>
                      <td className="muted small">−{fmtVnd(x.discountVnd)}</td>
                    </tr>
                  ))}
                  {r.byStaff.length === 0 && (
                    <tr>
                      <td className="muted small">Chưa có.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <h3>Lượt dùng gần đây</h3>
          <table className="table">
            <thead>
              <tr>
                <th>Thời gian</th>
                <th>Khách</th>
                <th>Hoá đơn</th>
                <th>Giảm</th>
                <th>Người xác nhận</th>
                <th>Ghi chú</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {d.uses.map((u) => (
                <tr key={u.id} className={u.revertedAt ? "muted" : ""}>
                  <td className="small">{fmtDateTime(u.usedAt)}</td>
                  <td>{u.conversationId ? <a href={`#/chat?c=${u.conversationId}`}>{u.customerName}</a> : <span className="muted">Khách lẻ</span>}</td>
                  <td>{fmtVnd(u.billVnd)}</td>
                  <td>
                    <b>{fmtVnd(u.discountVnd)}</b>
                  </td>
                  <td className="small">{u.usedBy}</td>
                  <td className="small muted">
                    {u.revertedAt ? `↩️ Hoàn tác bởi ${u.revertedBy}: ${u.revertReason}` : u.note}
                  </td>
                  <td className="actions">
                    {!u.revertedAt && (
                      <button className="btn btn-sm btn-danger" onClick={() => revert(u)}>
                        Hoàn tác
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {d.uses.length === 0 && (
                <tr>
                  <td colSpan={7} className="muted small">
                    Chưa có lượt dùng nào.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

// ---------------- Quầy: áp mã khuyến mãi ----------------
type Customer = { id: number; name: string; account: string; phone: string | null };

function CustomerPicker({ value, onChange }: { value: Customer | null; onChange: (c: Customer | null) => void }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<Customer[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) return setList([]);
    const t = setTimeout(() => {
      api<Customer[]>("GET", `/promo-codes/customers?q=${encodeURIComponent(q.trim())}`)
        .then(setList)
        .catch(() => setList([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  if (value)
    return (
      <div className="row gap" style={{ alignItems: "center" }}>
        <span className="tag tag-me">
          {value.name}
          {value.phone ? ` · ${value.phone}` : ""}
        </span>
        <button type="button" className="btn btn-sm" onClick={() => onChange(null)}>
          Đổi khách
        </button>
      </div>
    );
  return (
    <div className="promo-picker">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm theo tên hoặc số điện thoại…" />
      {list.length > 0 && (
        <ul className="promo-picker-list">
          {list.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => {
                  onChange(c);
                  setQ("");
                  setList([]);
                }}
              >
                <b>{c.name}</b> <span className="muted small">{[c.phone, c.account].filter(Boolean).join(" · ")}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Thẻ mã khuyến mãi ở tab Xác nhận mã: thông tin chương trình + form áp mã. */
export function PromoRedeem({ p, onDone }: { p: Promotion; onDone: (u: PromoUse) => void }) {
  const toast = useToast();
  const [bill, setBill] = useState("");
  const [note, setNote] = useState("");
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [busy, setBusy] = useState(false);
  const billVnd = num(bill);
  const raw = p.kind === "amount" ? Math.min(p.value, billVnd) : Math.floor((billVnd * p.value) / 100);
  const discount = p.kind === "percent" && p.maxDiscountVnd ? Math.min(raw, p.maxDiscountVnd) : raw;
  const underMin = billVnd > 0 && billVnd < p.minSpendVnd;
  const needCustomer = p.perCustomer !== null && !customer;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const u = await api<PromoUse>("POST", `/promo-codes/${p.code}/redeem`, { billVnd, conversationId: customer?.id ?? null, note: note.trim() || undefined });
      toast(`Đã áp mã ${u.code}: giảm ${fmtVnd(u.discountVnd)}`);
      onDone(u);
    } catch (err) {
      toast(errText(err), "err");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="voucher-info">
      <div className="row between wrap gap">
        <div className="voucher-code">{p.code}</div>
        <PromoStateTag p={p} />
      </div>
      <dl className="voucher-dl">
        <dt>Loại mã</dt>
        <dd>
          🏷 Mã khuyến mãi chung · <b>{p.name}</b>
        </dd>
        <dt>Ưu đãi</dt>
        <dd>{p.offer}</dd>
        <dt>Thời gian</dt>
        <dd>
          {fmtDate(p.startsAt)} → {fmtDate(p.endsAt)}
        </dd>
        <dt>Giới hạn</dt>
        <dd>
          {limits(p)}
          {p.remaining != null ? ` · còn ${p.remaining} lượt` : ""}
        </dd>
      </dl>
      {p.state === "running" ? (
        <form className="care-form" onSubmit={submit}>
          <label>
            Khách {p.perCustomer ? "(bắt buộc – chương trình giới hạn lượt mỗi khách)" : "(không bắt buộc; chọn để ghi lần mua cho khách)"}
            <CustomerPicker value={customer} onChange={setCustomer} />
          </label>
          <label>
            Tổng hoá đơn (₫)
            <input inputMode="numeric" value={bill} onChange={(e) => setBill(e.target.value)} placeholder="VD: 500000" />
          </label>
          <label>
            Ghi chú (số hoá đơn, dịch vụ…)
            <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </label>
          {underMin && <div className="err-line small">Hoá đơn chưa đạt tối thiểu {fmtVnd(p.minSpendVnd)}</div>}
          {billVnd > 0 && !underMin && (
            <div className="voucher-total">
              Giảm <b>{fmtVnd(discount)}</b> · Khách trả <b>{fmtVnd(billVnd - discount)}</b>
            </div>
          )}
          <button className="btn btn-primary" disabled={busy || billVnd <= 0 || underMin || needCustomer}>
            {busy ? "Đang xác nhận…" : "Xác nhận áp mã"}
          </button>
        </form>
      ) : (
        <div className="banner banner-warn small">Chương trình {p.stateLabel.toLowerCase()}, chưa dùng được mã này.</div>
      )}
    </div>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card care-kpi">
      <span className="muted small">{label}</span>
      <b>{value}</b>
      {sub && <span className="muted small">{sub}</span>}
    </div>
  );
}

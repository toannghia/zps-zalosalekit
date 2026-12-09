import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { NavIcon } from "../components/icons.tsx";
import { api, ApiError, fmtDate, fmtDateTime, fmtVnd, getToken, type User, can, type AppPermission } from "../api.ts";
import { PromoRedeem, PromotionsTab, type Promotion, type PromoUse } from "./Promotions.tsx";
import { errText, Modal, useToast } from "../components/ui.tsx";
import { codeFromQr, QrScanner } from "../components/QrScanner.tsx";
import { RedeemModal, VOUCHER_STATUS, VoucherStatus, type Voucher, type VoucherDetail, type VoucherEvent } from "./admin/CareVouchers.tsx";

type Tab = "confirm" | "today" | "list" | "promos" | "report";
const TABS: { id: Tab; label: string; perm?: AppPermission }[] = [
  { id: "confirm", label: "✅ Xác nhận mã" },
  { id: "today", label: "🧾 Đã xác nhận" },
  { id: "list", label: "📋 Danh sách mã", perm: "VOUCHER_MANAGE" },
  { id: "promos", label: "🏷 Chương trình KM", perm: "PROMOTION_MANAGE" },
  { id: "report", label: "📊 Báo cáo", perm: "VOUCHER_MANAGE" },
];
const today = () => new Date().toLocaleDateString("sv-SE");
const monthStart = () => today().slice(0, 8) + "01";
const pct = (x: number) => `${Math.round(x * 100)}%`;

const EVENT_LABEL: Record<VoucherEvent["action"], string> = {
  issued: "🎁 Cấp mã",
  redeemed: "✅ Xác nhận dùng",
  unredeemed: "↩️ Hoàn tác",
  extended: "⏳ Gia hạn",
  void: "✕ Huỷ mã",
};
function eventText(e: VoucherEvent) {
  const d = e.detail ?? {};
  if (e.action === "issued") return [d.note, d.source === "care" ? "từ kịch bản chăm sóc" : null].filter(Boolean).join(" · ");
  if (e.action === "redeemed")
    return [d.source === "pos" ? `Máy POS, đơn ${d.ref}` : null, `HĐ ${fmtVnd(d.billVnd as number)}`, `giảm ${fmtVnd(d.discountVnd as number)}`, d.note].filter(Boolean).join(" · ");
  if (e.action === "unredeemed") return [`Lý do: ${d.reason}`, d.by ? `lần dùng bởi ${d.by}` : null, d.purchaseRemoved ? "đã xoá lần mua" : null].filter(Boolean).join(" · ");
  if (e.action === "extended") return `Hạn mới ${fmtDate(d.to as number)} (trước: ${fmtDate(d.from as number)})`;
  return d.reason ? `Lý do: ${d.reason}` : "";
}

export function VouchersPage({ user }: { user: User }) {
  const isAdmin = user.role === "admin";
  const [tab, setTab] = useState<Tab>("confirm");
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h2 className="page-title">
            <NavIcon name="vouchers" />
            Mã ưu đãi
          </h2>
          <p className="muted">
            Khách đưa mã riêng (VD <code>ZPS-7KQ2MD</code>) hoặc mã khuyến mãi chung (VD <code>TET2027</code>) khi thanh toán: nhập mã, nhập tổng hoá đơn, bấm xác nhận. Hệ thống kiểm tra mã đúng khách, còn hạn, chưa dùng, đủ hoá đơn tối thiểu rồi tính số tiền giảm. Mọi
            lần cấp, xác nhận, hoàn tác, gia hạn, huỷ đều được ghi lại.
          </p>
        </div>
      </header>
      <div className="filters care-tabs">
        {TABS.filter((t) => !t.perm || can(user, t.perm)).map((t) => (
          <button key={t.id} className={`chip ${tab === t.id ? "on" : ""}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "confirm" && <ConfirmTab isAdmin={isAdmin} />}
      {tab === "today" && <TodayTab isAdmin={isAdmin} />}
      {tab === "list" && can(user, "VOUCHER_MANAGE") && <ListTab />}
      {tab === "promos" && can(user, "PROMOTION_MANAGE") && <PromotionsTab />}
      {tab === "report" && can(user, "VOUCHER_MANAGE") && <ReportTab />}
    </div>
  );
}

/** Thông tin một mã + lịch sử. */
function VoucherInfo({ v }: { v: VoucherDetail }) {
  return (
    <div className="voucher-info">
      <div className="row between wrap gap">
        <div className="voucher-code">{v.code}</div>
        <VoucherStatus v={v} />
      </div>
      <dl className="voucher-dl">
        <dt>Khách</dt>
        <dd>
          <b>{v.customerName}</b>
          {v.chatId && (
            <>
              {" "}
              · <a href={`#/chat?c=${v.chatId}`}>mở hội thoại</a>
            </>
          )}
        </dd>
        <dt>Ưu đãi</dt>
        <dd>{v.offer}</dd>
        <dt>Hạn dùng</dt>
        <dd>{fmtDate(v.expiresAt)}</dd>
        <dt>Nguồn</dt>
        <dd>
          {v.origin} · cấp {fmtDateTime(v.issuedAt)}
          {v.issuedBy ? ` bởi ${v.issuedBy}` : ""}
        </dd>
        {v.status === "redeemed" && (
          <>
            <dt>Đã dùng</dt>
            <dd>
              {v.redeemedAt ? fmtDateTime(v.redeemedAt) : ""} · {v.redeemSource === "pos" ? "máy POS" : v.redeemedBy} · HĐ {fmtVnd(v.billVnd)}, giảm <b>{fmtVnd(v.discountVnd)}</b>
              {v.redeemNote ? ` · ${v.redeemNote}` : ""}
            </dd>
          </>
        )}
        {v.status === "void" && (
          <>
            <dt>Lý do huỷ</dt>
            <dd>{v.voidReason}</dd>
          </>
        )}
      </dl>
      <details>
        <summary className="small muted">Lịch sử mã ({v.events.length})</summary>
        <ul className="log voucher-events">
          {v.events.map((e, i) => (
            <li key={i} className="small">
              <b>{EVENT_LABEL[e.action]}</b> · {fmtDateTime(e.createdAt)}
              {e.actorName ? ` · ${e.actorName}` : ""}
              <div className="muted">{eventText(e)}</div>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

/** Màn hình quầy: nhập mã → kiểm tra → nhập hoá đơn → xác nhận. */
function ConfirmTab({ isAdmin }: { isAdmin: boolean }) {
  const toast = useToast();
  const [code, setCode] = useState(() => new URLSearchParams(location.hash.split("?")[1] ?? "").get("code") ?? "");
  const [v, setV] = useState<VoucherDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [bill, setBill] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<VoucherDetail | null>(null);
  const [promo, setPromo] = useState<Promotion | null>(null);
  const [promoDone, setPromoDone] = useState<PromoUse | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const lookup = useCallback(async (c: string) => {
    setErr(null);
    setV(null);
    setDone(null);
    setPromo(null);
    setPromoDone(null);
    if (!c.trim()) return;
    const code = encodeURIComponent(c.trim().toUpperCase());
    try {
      setV(await api<VoucherDetail>("GET", `/vouchers/${code}`));
      setBill("");
      setNote("");
    } catch (e) {
      // Không phải mã riêng của khách: thử mã khuyến mãi chung
      if (e instanceof ApiError && e.status === 404) {
        try {
          setPromo(await api<Promotion>("GET", `/promo-codes/${code}`));
          return;
        } catch {
          /* báo lỗi của mã riêng */
        }
      }
      setErr(errText(e));
    }
  }, []);
  useEffect(() => {
    if (code) void lookup(code);
    input.current?.focus();
    // chỉ chạy khi mở trang (mã truyền qua #/vouchers?code=…)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const billVnd = Number(bill.replace(/\D/g, "")) || 0;
  const discount = !v ? 0 : v.kind === "percent" ? Math.floor((billVnd * v.value) / 100) : Math.min(v.value, billVnd);
  const underMin = !!v && billVnd > 0 && billVnd < v.minSpendVnd;

  const confirm = async (e: FormEvent) => {
    e.preventDefault();
    if (!v) return;
    setBusy(true);
    try {
      const r = await api<VoucherDetail>("POST", `/vouchers/${v.code}/redeem`, { billVnd, note: note.trim() || undefined });
      setDone(r);
      setV(null);
      setCode("");
      toast(`Đã xác nhận mã ${r.code}: giảm ${fmtVnd(r.discountVnd)}`);
      input.current?.focus();
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="voucher-redeem">
      <div className="card">
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void lookup(code);
          }}
        >
          <label htmlFor="voucher-code-input">Mã ưu đãi khách đưa</label>
          <div className="voucher-entry">
            <input
              id="voucher-code-input"
              ref={input}
              className="voucher-input"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="ZPS-XXXXXX / TET2027"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
            />
            <button type="button" className="btn voucher-scan" onClick={() => setScanning(true)} title="Quét mã QR bằng camera">
              <QrIcon /> <span>Quét QR</span>
            </button>
            <button className="btn btn-primary" disabled={!code.trim()}>
              Kiểm tra
            </button>
          </div>
        </form>
        {scanning && (
          <QrScanner
            onClose={() => setScanning(false)}
            onResult={(text) => {
              setScanning(false);
              const c = codeFromQr(text);
              setCode(c);
              void lookup(c);
            }}
          />
        )}
        {err && <div className="banner banner-warn small">{err}</div>}
        {done && (
          <div className="banner banner-info">
            ✅ Đã xác nhận <b>{done.code}</b> cho {done.customerName}. Hoá đơn {fmtVnd(done.billVnd)}, giảm <b>{fmtVnd(done.discountVnd)}</b>, khách trả{" "}
            <b>{fmtVnd((done.billVnd ?? 0) - (done.discountVnd ?? 0))}</b>.
          </div>
        )}
        {promoDone && (
          <div className="banner banner-info">
            ✅ Đã áp mã <b>{promoDone.code}</b> ({promoDone.promotionName}){promoDone.customerName ? ` cho ${promoDone.customerName}` : ""}. Hoá đơn {fmtVnd(promoDone.billVnd)}, giảm{" "}
            <b>{fmtVnd(promoDone.discountVnd)}</b>, khách trả <b>{fmtVnd(promoDone.billVnd - promoDone.discountVnd)}</b>.
          </div>
        )}
        {!isAdmin && <div className="muted small">Không tìm thấy mã của khách không thuộc số Zalo bạn được cấp. Nhờ quản lý bật quyền “Xác nhận mã ưu đãi” nếu bạn làm thu ngân.</div>}
      </div>
      <div className="card voucher-result">
        {promo && (
          <PromoRedeem
            key={promo.id}
            p={promo}
            onDone={(u) => {
              setPromoDone(u);
              setPromo(null);
              setCode("");
              input.current?.focus();
            }}
          />
        )}
        {!v && !done && !promo && (
          <div className="empty">
            <div className="empty-icon">🎟</div>
            <div className="muted">Nhập mã hoặc bấm “Quét QR” để kiểm tra.</div>
          </div>
        )}
        {done && !v && <VoucherInfo v={done} />}
        {v && (
          <>
            <VoucherInfo v={v} />
            {v.status === "issued" && v.canRedeem && (
              <form className="care-form" onSubmit={confirm}>
                <label>
                  Tổng hoá đơn (₫)
                  <input autoFocus inputMode="numeric" value={bill} onChange={(e) => setBill(e.target.value)} placeholder="VD: 500000" />
                </label>
                <label>
                  Ghi chú (số hoá đơn, dịch vụ…)
                  <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
                </label>
                {underMin && <div className="err-line small">Hoá đơn chưa đạt tối thiểu {fmtVnd(v.minSpendVnd)}</div>}
                {billVnd > 0 && !underMin && (
                  <div className="voucher-total">
                    Giảm <b>{fmtVnd(discount)}</b> · Khách trả <b>{fmtVnd(billVnd - discount)}</b>
                  </div>
                )}
                <button className="btn btn-primary" disabled={busy || billVnd <= 0 || underMin}>
                  {busy ? "Đang xác nhận…" : "Xác nhận dùng mã"}
                </button>
                <span className="muted small">Hệ thống tự ghi một lần mua cho khách (để đo khách quay lại).</span>
              </form>
            )}
            {v.status === "issued" && !v.canRedeem && <div className="banner banner-warn small">Bạn chỉ được xem mã này. Cần quyền gửi tin cho khách hoặc quyền “Xác nhận mã ưu đãi”.</div>}
            {v.status !== "issued" && <div className="banner banner-warn small">Mã {VOUCHER_STATUS[v.status].toLowerCase()}, không dùng được.</div>}
          </>
        )}
      </div>
    </div>
  );
}

type Redemptions = { day: number; items: Voucher[]; promos: PromoUse[]; count: number; billVnd: number; discountVnd: number };

function TodayTab({ isAdmin }: { isAdmin: boolean }) {
  const toast = useToast();
  const [day, setDay] = useState(today());
  const [all, setAll] = useState(isAdmin);
  const [data, setData] = useState<Redemptions | null>(null);
  useEffect(() => {
    api<Redemptions>("GET", `/voucher-redemptions?day=${day}${all ? "&all=1" : ""}`)
      .then(setData)
      .catch((e) => toast(errText(e), "err"));
  }, [day, all, toast]);
  return (
    <div className="card">
      <div className="row gap wrap" style={{ marginBottom: 12 }}>
        <input type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value || today())} />
        {isAdmin && (
          <label className="check">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Tất cả nhân viên
          </label>
        )}
        {data && (
          <span className="small">
            <b>{data.count}</b> mã · hoá đơn <b>{fmtVnd(data.billVnd)}</b> · đã giảm <b>{fmtVnd(data.discountVnd)}</b>
          </span>
        )}
      </div>
      {data && data.items.length + data.promos.length === 0 ? (
        <div className="muted small">{isAdmin && all ? "Chưa có mã nào được xác nhận trong ngày này." : "Bạn chưa xác nhận mã nào trong ngày này."}</div>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Giờ</th>
              <th>Mã</th>
              <th>Khách</th>
              <th>Hoá đơn</th>
              <th>Giảm</th>
              <th>Người xác nhận</th>
              <th>Ghi chú</th>
            </tr>
          </thead>
          <tbody>
            {data?.items.map((v) => (
              <tr key={v.code}>
                <td className="small">{v.redeemedAt ? new Date(v.redeemedAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }) : ""}</td>
                <td>
                  <code>{v.code}</code>
                </td>
                <td>{v.customerName}</td>
                <td>{fmtVnd(v.billVnd)}</td>
                <td>
                  <b>{fmtVnd(v.discountVnd)}</b>
                </td>
                <td className="small">{v.redeemSource === "pos" ? "Máy POS" : v.redeemedBy}</td>
                <td className="small muted">{v.redeemNote}</td>
              </tr>
            ))}
            {data?.promos.map((u) => (
              <tr key={`p${u.id}`}>
                <td className="small">{new Date(u.usedAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}</td>
                <td>
                  <code>{u.code}</code> <span className="tag">🏷 KM</span>
                </td>
                <td>{u.customerName ?? <span className="muted">Khách lẻ</span>}</td>
                <td>{fmtVnd(u.billVnd)}</td>
                <td>
                  <b>{fmtVnd(u.discountVnd)}</b>
                </td>
                <td className="small">{u.usedBy}</td>
                <td className="small muted">{u.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

type Ask = { title: string; label: string; type: "text" | "number"; initial: string; danger?: boolean; hint?: string; run: (value: string) => Promise<unknown> };

function ListTab() {
  const toast = useToast();
  const [f, setF] = useState({ status: "", q: "", origin: "", from: "", to: "", dateField: "issued" });
  const [items, setItems] = useState<Voucher[]>([]);
  const [origins, setOrigins] = useState<string[]>([]);
  const [detail, setDetail] = useState<VoucherDetail | null>(null);
  const [redeem, setRedeem] = useState<Voucher | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);

  const query = useCallback(() => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v && !(k === "dateField" && !f.from && !f.to)) p.set(k, v);
    return p.toString();
  }, [f]);
  const load = useCallback(() => {
    api<Voucher[]>("GET", `/care/vouchers?${query()}`)
      .then((rows) => {
        setItems(rows);
        setOrigins((o) => [...new Set([...o, ...rows.map((r) => r.origin)])].sort());
      })
      .catch((e) => toast(errText(e), "err"));
  }, [query, toast]);
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const open = (code: string) =>
    api<VoucherDetail>("GET", `/vouchers/${code}`)
      .then(setDetail)
      .catch((e) => toast(errText(e), "err"));
  const after = (r: VoucherDetail, msg: string) => {
    toast(msg);
    setDetail(r);
    load();
  };

  const exportCsv = async () => {
    try {
      const res = await fetch(`/api/care/vouchers/export.csv?${query()}`, { headers: { authorization: `Bearer ${getToken()}` } });
      if (!res.ok) throw new Error(`Lỗi ${res.status}`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `ma-uu-dai-${today()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  return (
    <div className="card">
      <div className="row between wrap gap">
        <div className="filters">
          {["", "issued", "redeemed", "expired", "void"].map((s) => (
            <button key={s} className={`chip ${f.status === s ? "on" : ""}`} onClick={() => setF({ ...f, status: s })}>
              {s ? VOUCHER_STATUS[s as Voucher["status"]] : "Tất cả"}
            </button>
          ))}
        </div>
        <button className="btn btn-sm" onClick={exportCsv}>
          ⬇ Xuất Excel (CSV)
        </button>
      </div>
      <div className="row gap wrap voucher-filters">
        <input placeholder="Tìm mã hoặc tên khách…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <select value={f.origin} onChange={(e) => setF({ ...f, origin: e.target.value })}>
          <option value="">Mọi nguồn</option>
          {origins.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
        <select value={f.dateField} onChange={(e) => setF({ ...f, dateField: e.target.value })}>
          <option value="issued">Theo ngày cấp</option>
          <option value="redeemed">Theo ngày dùng</option>
        </select>
        <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} title="Từ ngày" />
        <span className="muted">→</span>
        <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} title="Đến ngày" />
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Mã</th>
            <th>Khách</th>
            <th>Ưu đãi</th>
            <th>Nguồn</th>
            <th>Hạn</th>
            <th>Trạng thái</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {items.map((v) => (
            <tr key={v.code}>
              <td>
                <code>{v.code}</code>
              </td>
              <td>{v.customerName}</td>
              <td className="small">{v.offer}</td>
              <td className="small muted">{v.origin}</td>
              <td className="small muted">{fmtDate(v.expiresAt)}</td>
              <td>
                <VoucherStatus v={v} />
                {v.status === "redeemed" && (
                  <div className="muted small">
                    HĐ {fmtVnd(v.billVnd)}, giảm {fmtVnd(v.discountVnd)} · {v.redeemSource === "pos" ? "POS" : v.redeemedBy}
                  </div>
                )}
              </td>
              <td className="actions">
                <button className="btn btn-sm" onClick={() => open(v.code)}>
                  Chi tiết
                </button>
              </td>
            </tr>
          ))}
          {items.length === 0 && (
            <tr>
              <td colSpan={7} className="muted small">
                Không có mã nào khớp bộ lọc.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {items.length >= 500 && <div className="muted small">Đang hiện 500 mã mới nhất. Lọc thêm hoặc xuất CSV để xem đủ.</div>}

      {detail && (
        <Modal title={`Mã ${detail.code}`} onClose={() => setDetail(null)} width={560}>
          <VoucherInfo v={detail} />
          <div className="row gap wrap" style={{ marginTop: 12 }}>
            {detail.status === "issued" && (
              <button className="btn btn-primary btn-sm" onClick={() => setRedeem(detail)}>
                Xác nhận dùng
              </button>
            )}
            {(detail.status === "issued" || detail.status === "expired") && (
              <>
                <button
                  className="btn btn-sm"
                  onClick={() =>
                    setAsk({
                      title: `Gia hạn mã ${detail.code}`,
                      label: "Dùng được thêm bao nhiêu ngày, tính từ hôm nay",
                      type: "number",
                      initial: "7",
                      run: async (x) => after(await api<VoucherDetail>("POST", `/vouchers/${detail.code}/extend`, { days: Number(x) }), "Đã gia hạn mã"),
                    })
                  }
                >
                  ⏳ Gia hạn
                </button>
                <button
                  className="btn btn-sm btn-danger"
                  onClick={() =>
                    setAsk({
                      title: `Huỷ mã ${detail.code}`,
                      label: "Lý do huỷ",
                      type: "text",
                      initial: "Cấp nhầm",
                      danger: true,
                      run: async (x) => after(await api<VoucherDetail>("POST", `/vouchers/${detail.code}/void`, { reason: x }), "Đã huỷ mã"),
                    })
                  }
                >
                  Huỷ mã
                </button>
              </>
            )}
            {detail.status === "redeemed" && (
              <button
                className="btn btn-sm btn-danger"
                onClick={() =>
                  setAsk({
                    title: `Hoàn tác lần dùng mã ${detail.code}`,
                    label: "Lý do hoàn tác (bắt buộc)",
                    type: "text",
                    initial: "",
                    danger: true,
                    hint:
                      detail.redeemSource === "pos"
                        ? "Mã được dùng qua máy POS: chỉ trả mã về chưa dùng, đơn hàng POS vẫn giữ nguyên."
                        : "Mã trở về chưa dùng (hoặc hết hạn nếu đã quá hạn) và lần mua ghi lúc xác nhận sẽ bị xoá. Quà cảm ơn người giới thiệu (nếu đã cấp) không tự thu hồi.",
                    run: async (x) => after(await api<VoucherDetail>("POST", `/vouchers/${detail.code}/unredeem`, { reason: x }), "Đã hoàn tác"),
                  })
                }
              >
                ↩️ Hoàn tác lần dùng
              </button>
            )}
          </div>
        </Modal>
      )}
      {redeem && (
        <RedeemModal
          v={redeem}
          onClose={() => setRedeem(null)}
          onDone={() => {
            setRedeem(null);
            void open(redeem.code);
            load();
          }}
        />
      )}
      {ask && <AskModal ask={ask} onClose={() => setAsk(null)} />}
    </div>
  );
}

function AskModal({ ask, onClose }: { ask: Ask; onClose: () => void }) {
  const toast = useToast();
  const [value, setValue] = useState(ask.initial);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await ask.run(value.trim());
      onClose();
    } catch (err) {
      toast(errText(err), "err");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={ask.title} onClose={onClose} width={420}>
      <form className="form" onSubmit={submit}>
        {ask.hint && <div className="banner banner-warn small">{ask.hint}</div>}
        <label>
          {ask.label}
          <input autoFocus type={ask.type} min={ask.type === "number" ? 1 : undefined} max={ask.type === "number" ? 365 : undefined} value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Thôi
          </button>
          <button className={`btn ${ask.danger ? "btn-danger" : "btn-primary"}`} disabled={busy || !value.trim()}>
            Đồng ý
          </button>
        </div>
      </form>
    </Modal>
  );
}

type Stats = {
  totals: { issued: number; active: number; redeemed: number; expired: number; void: number; billVnd: number; discountVnd: number; pos: number; redemptionRate: number };
  byOrigin: { origin: string; issued: number; redeemed: number; expired: number; void: number; billVnd: number; discountVnd: number }[];
  byStaff: { name: string; count: number; discountVnd: number }[];
};

function ReportTab() {
  const toast = useToast();
  const [range, setRange] = useState({ from: monthStart(), to: today() });
  const [s, setS] = useState<Stats | null>(null);
  useEffect(() => {
    api<Stats>("GET", `/care/vouchers/stats?from=${range.from}&to=${range.to}`)
      .then(setS)
      .catch((e) => toast(errText(e), "err"));
  }, [range, toast]);
  return (
    <>
      <div className="card">
        <div className="row gap wrap voucher-filters">
          <span className="small">Mã cấp từ</span>
          <input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
          <span className="muted">→</span>
          <input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
          <button className="btn btn-sm" onClick={() => setRange({ from: "2000-01-01", to: today() })}>
            Toàn bộ
          </button>
        </div>
      </div>
      {s && (
        <>
          <div className="care-kpis" style={{ marginTop: 16 }}>
            <Kpi label="Đã cấp" value={String(s.totals.issued)} />
            <Kpi label="Đã dùng" value={String(s.totals.redeemed)} sub={`tỉ lệ dùng ${pct(s.totals.redemptionRate)}${s.totals.pos ? ` · ${s.totals.pos} qua POS` : ""}`} />
            <Kpi label="Còn hiệu lực" value={String(s.totals.active)} sub={`${s.totals.expired} hết hạn · ${s.totals.void} đã huỷ`} />
            <Kpi label="Doanh thu hoá đơn có mã" value={fmtVnd(s.totals.billVnd)} />
            <Kpi label="Tổng tiền đã giảm" value={fmtVnd(s.totals.discountVnd)} />
          </div>
          <div className="card">
            <h3>Theo nguồn cấp mã</h3>
            <table className="table">
              <thead>
                <tr>
                  <th>Nguồn</th>
                  <th>Đã cấp</th>
                  <th>Đã dùng</th>
                  <th>Tỉ lệ</th>
                  <th>Hết hạn</th>
                  <th>Doanh thu</th>
                  <th>Đã giảm</th>
                </tr>
              </thead>
              <tbody>
                {s.byOrigin.map((o) => (
                  <tr key={o.origin}>
                    <td>{o.origin}</td>
                    <td>{o.issued}</td>
                    <td>{o.redeemed}</td>
                    <td>{o.issued ? pct(o.redeemed / o.issued) : "—"}</td>
                    <td className="muted">{o.expired}</td>
                    <td>{fmtVnd(o.billVnd)}</td>
                    <td>{fmtVnd(o.discountVnd)}</td>
                  </tr>
                ))}
                {s.byOrigin.length === 0 && (
                  <tr>
                    <td colSpan={7} className="muted small">
                      Chưa có mã nào trong khoảng này.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="card">
            <h3>Theo người xác nhận</h3>
            <table className="table">
              <thead>
                <tr>
                  <th>Người xác nhận</th>
                  <th>Số mã</th>
                  <th>Đã giảm</th>
                </tr>
              </thead>
              <tbody>
                {s.byStaff.map((x) => (
                  <tr key={x.name}>
                    <td>{x.name}</td>
                    <td>{x.count}</td>
                    <td>{fmtVnd(x.discountVnd)}</td>
                  </tr>
                ))}
                {s.byStaff.length === 0 && (
                  <tr>
                    <td colSpan={3} className="muted small">
                      Chưa có lần xác nhận nào.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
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

function QrIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" />
      <path d="M8.5 8.5h2.5v2.5H8.5zM13 8.5h2.5v2.5H13zM8.5 13h2.5v2.5H8.5zM13.5 13.5h2v2h-2z" />
    </svg>
  );
}

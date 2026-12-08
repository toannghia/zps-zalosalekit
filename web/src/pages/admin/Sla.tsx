import { useCallback, useEffect, useState } from "react";
import { NavIcon } from "../../components/icons.tsx";
import { api, fmtDateTime, type Assignee, type ZaloAccount } from "../../api.ts";
import { Avatar, errText, useToast } from "../../components/ui.tsx";
import { fmtWait } from "../../components/AlertBell.tsx";

type OpenWait = {
  waitId: number;
  conversationId: number;
  name: string;
  avatar: string | null;
  accountName: string;
  assignees: Assignee[];
  startedAt: number;
  lastInAt: number;
  messages: number;
  level: number;
  waitedMs: number;
  totalMs: number;
};
type StaffRow = {
  userId: number;
  name: string;
  role: string;
  active: boolean;
  answered: number;
  avgMs: number | null;
  medianMs: number | null;
  onTimeRate: number | null;
  customers: number;
  late: number;
  escalated: number;
  warnings: number;
  openNow: number;
  longestOpenMs: number | null;
};
type Stats = {
  settings: { warnAfterMin: number; escalateAfterMin: number };
  totals: {
    waits: number;
    answered: number;
    dismissed: number;
    open: number;
    openUnassigned: number;
    onTimeRate: number | null;
    avgMs: number | null;
    medianMs: number | null;
    late: number;
    escalated: number;
    viaPhone: number;
  };
  staff: StaffRow[];
  byDay: { day: number; waits: number; answered: number; onTime: number; avgMs: number | null }[];
};
type Settings = {
  enabled: boolean;
  includeGroups: boolean;
  warnAfterMin: number;
  escalateAfterMin: number;
  workStart: string;
  workEnd: string;
  workDays: number[];
  notifyAdmins: boolean;
};

type Tab = "open" | "stats" | "settings";
const TABS: { id: Tab; label: string }[] = [
  { id: "open", label: "⏰ Khách đang chờ" },
  { id: "stats", label: "📊 Thống kê nhân viên" },
  { id: "settings", label: "⚙ Cài đặt nhắc nhở" },
];
const vnDate = (t: number) => new Date(t + 7 * 3_600_000).toISOString().slice(0, 10);
const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);
const DAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];

export function SlaPage() {
  const [tab, setTab] = useState<Tab>("open");
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h2 className="page-title">
            <NavIcon name="sla" />
            Phản hồi khách
          </h2>
          <p className="muted">
            Theo dõi khách nhắn tới mà chưa được trả lời. Quá mốc thời gian, hệ thống <b>nhắc người phụ trách</b> (khách chưa có ai phụ trách thì nhắc người trực), quá lâu nữa thì <b>báo quản lý</b>. Thời gian
            chờ chỉ tính trong giờ làm việc.
          </p>
        </div>
      </header>
      <div className="filters care-tabs">
        {TABS.map((t) => (
          <button key={t.id} className={`chip ${tab === t.id ? "on" : ""}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "open" && <OpenTab />}
      {tab === "stats" && <StatsTab />}
      {tab === "settings" && <SettingsTab />}
    </div>
  );
}

function OpenTab() {
  const toast = useToast();
  const [rows, setRows] = useState<OpenWait[] | null>(null);
  const load = useCallback(() => {
    api<OpenWait[]>("GET", "/sla/open")
      .then(setRows)
      .catch((e) => toast(errText(e), "err"));
  }, [toast]);
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);
  if (!rows) return null;
  return (
    <div className="card">
      <div className="row between" style={{ marginBottom: 10 }}>
        <span className="small">
          <b>{rows.length}</b> khách đang chờ trả lời
        </span>
        <button className="btn btn-sm" onClick={load}>
          ↻ Tải lại
        </button>
      </div>
      {rows.length === 0 ? (
        <div className="empty">
          <div className="empty-icon">✅</div>
          <div>Không có khách nào đang chờ.</div>
        </div>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Khách</th>
              <th>Số Zalo</th>
              <th>Người phụ trách</th>
              <th>Chờ (giờ làm việc)</th>
              <th>Mức</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.waitId}>
                <td>
                  <div className="row gap">
                    <Avatar name={r.name} src={r.avatar} size={28} />
                    <div>
                      <b>{r.name}</b>
                      <div className="muted small">
                        {r.messages} tin · từ {fmtDateTime(r.startedAt)}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="small">{r.accountName}</td>
                <td className="small">{r.assignees.length ? r.assignees.map((a) => a.name).join(", ") : <span className="tag tag-none">Chưa phân công</span>}</td>
                <td>
                  <b>{fmtWait(r.waitedMs)}</b>
                  {r.totalMs - r.waitedMs > 60_000 && <div className="muted small">thực tế {fmtWait(r.totalMs)}</div>}
                </td>
                <td className="small">
                  {r.level === 2 ? (
                    <span className="tag wait-late">🚨 Đã báo quản lý</span>
                  ) : r.level === 1 ? (
                    <span className="tag tag-warn">⏰ Đã nhắc</span>
                  ) : r.level === 9 ? (
                    <span className="muted">Từ trước khi khởi động</span>
                  ) : (
                    <span className="muted">Chưa tới hạn</span>
                  )}
                </td>
                <td className="actions">
                  <a className="btn btn-sm" href={`#/chat?c=${r.conversationId}`}>
                    Mở chat
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function StatsTab() {
  const toast = useToast();
  const [range, setRange] = useState({ from: vnDate(Date.now() - 6 * 86_400_000), to: vnDate(Date.now()), accountId: "" });
  const [accounts, setAccounts] = useState<ZaloAccount[]>([]);
  const [s, setS] = useState<Stats | null>(null);
  useEffect(() => {
    api<ZaloAccount[]>("GET", "/zalo-accounts").then(setAccounts).catch(() => {});
  }, []);
  useEffect(() => {
    const p = new URLSearchParams({ from: range.from, to: range.to });
    if (range.accountId) p.set("accountId", range.accountId);
    api<Stats>("GET", `/sla/stats?${p}`)
      .then(setS)
      .catch((e) => toast(errText(e), "err"));
  }, [range, toast]);
  const maxDay = Math.max(1, ...(s?.byDay.map((d) => d.waits) ?? [1]));
  return (
    <>
      <div className="card">
        <div className="row gap wrap voucher-filters">
          <span className="small">Khách nhắn từ</span>
          <input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
          <span className="muted">→</span>
          <input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
          <select value={range.accountId} onChange={(e) => setRange({ ...range, accountId: e.target.value })}>
            <option value="">Tất cả số Zalo</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.displayName}
              </option>
            ))}
          </select>
        </div>
      </div>
      {s && (
        <>
          <div className="care-kpis" style={{ marginTop: 16 }}>
            <Kpi label="Lượt khách chờ" value={String(s.totals.waits)} sub={`${s.totals.answered} đã trả lời · ${s.totals.dismissed} không cần trả lời`} />
            <Kpi label={`Trả lời trong ${s.settings.warnAfterMin} phút`} value={pct(s.totals.onTimeRate)} />
            <Kpi label="Thời gian trả lời" value={fmtWait(s.totals.medianMs) || "—"} sub={`trung vị · trung bình ${fmtWait(s.totals.avgMs) || "—"}`} />
            <Kpi label="Bị nhắc / báo quản lý" value={`${s.totals.late} / ${s.totals.escalated}`} />
            <Kpi label="Đang chờ" value={String(s.totals.open)} sub={s.totals.openUnassigned ? `${s.totals.openUnassigned} chưa phân công` : undefined} />
          </div>
          <div className="card">
            <h3>Theo nhân viên</h3>
            <table className="table">
              <thead>
                <tr>
                  <th>Nhân viên</th>
                  <th title="Số lượt khách mà nhân viên này là người trả lời">Đã trả lời</th>
                  <th>Thời gian trả lời (trung vị)</th>
                  <th>Đúng hạn</th>
                  <th title="Khách nhân viên phụ trách">Khách phụ trách</th>
                  <th title="Khách phụ trách bị quá hạn / bị báo quản lý">Trễ / báo QL</th>
                  <th>Bị nhắc</th>
                  <th>Đang chờ</th>
                </tr>
              </thead>
              <tbody>
                {s.staff.map((r) => (
                  <tr key={r.userId} className={r.active ? "" : "inactive"}>
                    <td>
                      <b>{r.name}</b>
                      {r.role === "admin" && <span className="tag tag-admin">Quản trị</span>}
                    </td>
                    <td>{r.answered}</td>
                    <td>
                      {fmtWait(r.medianMs) || "—"}
                      {r.avgMs !== null && <div className="muted small">TB {fmtWait(r.avgMs)}</div>}
                    </td>
                    <td>
                      <span className={r.onTimeRate !== null && r.onTimeRate < 0.8 ? "warn" : ""}>{pct(r.onTimeRate)}</span>
                    </td>
                    <td>{r.customers}</td>
                    <td>
                      {r.late ? <span className="tag tag-warn">{r.late}</span> : "0"} / {r.escalated ? <span className="tag wait-late">{r.escalated}</span> : "0"}
                    </td>
                    <td>{r.warnings}</td>
                    <td>
                      {r.openNow ? (
                        <>
                          <b>{r.openNow}</b>
                          <div className="muted small">lâu nhất {fmtWait(r.longestOpenMs)}</div>
                        </>
                      ) : (
                        "0"
                      )}
                    </td>
                  </tr>
                ))}
                {s.staff.length === 0 && (
                  <tr>
                    <td colSpan={8} className="muted small">
                      Chưa có dữ liệu trong khoảng này.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {s.totals.viaPhone > 0 && (
              <div className="muted small" style={{ marginTop: 8 }}>
                {s.totals.viaPhone} lượt được trả lời từ app Zalo trên điện thoại (không biết nhân viên nào), chỉ tính vào số liệu chung.
              </div>
            )}
          </div>
          <div className="card">
            <h3>Theo ngày</h3>
            <div className="sla-days">
              {s.byDay.map((d) => (
                <div key={d.day} className="sla-day" title={`${d.waits} lượt · ${d.answered} đã trả lời · ${d.onTime} đúng hạn`}>
                  <span className="small muted">{new Date(d.day + 7 * 3_600_000).toISOString().slice(5, 10).split("-").reverse().join("/")}</span>
                  <div className="sla-bar">
                    <div className="sla-bar-all" style={{ width: `${(d.waits / maxDay) * 100}%` }}>
                      <div className="sla-bar-ok" style={{ width: `${d.waits ? (d.onTime / d.waits) * 100 : 0}%` }} />
                    </div>
                  </div>
                  <span className="small">
                    {d.onTime}/{d.waits} đúng hạn · TB {fmtWait(d.avgMs) || "—"}
                  </span>
                </div>
              ))}
              {s.byDay.length === 0 && <div className="muted small">Chưa có dữ liệu.</div>}
            </div>
          </div>
        </>
      )}
    </>
  );
}

function SettingsTab() {
  const toast = useToast();
  const [f, setF] = useState<Settings | null>(null);
  useEffect(() => {
    api<Settings>("GET", "/sla/settings")
      .then(setF)
      .catch((e) => toast(errText(e), "err"));
  }, [toast]);
  if (!f) return null;
  const save = async () => {
    try {
      setF(await api<Settings>("PUT", "/sla/settings", f));
      toast("Đã lưu cài đặt nhắc nhở");
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  return (
    <div className="card" style={{ maxWidth: 600 }}>
      <div className="form">
        <label className="check">
          <input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} />
          Bật nhắc nhở (tắt thì vẫn đo thời gian phản hồi để thống kê)
        </label>
        <label>
          Nhắc người phụ trách khi khách chờ quá (phút)
          <input type="number" min={1} value={f.warnAfterMin} onChange={(e) => setF({ ...f, warnAfterMin: Number(e.target.value) })} />
          <span className="muted small">Khách chưa có ai phụ trách: nhắc nhân viên trực (có quyền “Thấy khách chưa phân công” và gửi tin) của số Zalo đó.</span>
        </label>
        <label>
          Báo quản lý khi khách chờ quá (phút)
          <input type="number" min={2} value={f.escalateAfterMin} onChange={(e) => setF({ ...f, escalateAfterMin: Number(e.target.value) })} />
        </label>
        <label className="check">
          <input type="checkbox" checked={f.notifyAdmins} onChange={(e) => setF({ ...f, notifyAdmins: e.target.checked })} />
          Báo cho quản trị viên khi quá mốc trên
        </label>
        <b className="small">Giờ làm việc (chỉ tính thời gian chờ trong giờ này)</b>
        <div className="row gap wrap">
          <input type="time" value={f.workStart} onChange={(e) => setF({ ...f, workStart: e.target.value })} style={{ width: "auto" }} />
          <span className="muted">→</span>
          <input type="time" value={f.workEnd === "24:00" ? "23:59" : f.workEnd} onChange={(e) => setF({ ...f, workEnd: e.target.value })} style={{ width: "auto" }} />
        </div>
        <div className="row gap wrap">
          {DAYS.map((d, i) => (
            <button
              key={d}
              type="button"
              className={`chip ${f.workDays.includes(i) ? "on" : ""}`}
              onClick={() => setF({ ...f, workDays: f.workDays.includes(i) ? f.workDays.filter((x) => x !== i) : [...f.workDays, i].sort() })}
            >
              {d}
            </button>
          ))}
        </div>
        <label className="check">
          <input type="checkbox" checked={f.includeGroups} onChange={(e) => setF({ ...f, includeGroups: e.target.checked })} />
          Tính cả tin nhắn trong nhóm Zalo (mặc định chỉ chat 1-1)
        </label>
        <div className="muted small">
          Khách chỉ nhắn “ok, cảm ơn” thì nhân viên bấm <b>Không cần trả lời</b> ở đầu khung chat để đóng lượt chờ. Tin chăm sóc tự động không được tính là đã trả lời khách.
        </div>
        <div className="form-actions">
          <button className="btn btn-primary" onClick={save}>
            Lưu
          </button>
        </div>
      </div>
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

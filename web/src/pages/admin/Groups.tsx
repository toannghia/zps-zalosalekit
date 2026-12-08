import { useCallback, useEffect, useState } from "react";
import { NavIcon } from "../../components/icons.tsx";
import { api, fmtDateTime, fmtTime, type ZaloAccount } from "../../api.ts";
import { Avatar, errText, Modal, useToast } from "../../components/ui.tsx";
import { ActionLog, ROLE_LABEL, type GroupAction, type GroupRole } from "../GroupPanel.tsx";

type GroupRow = {
  conversationId: number;
  name: string;
  avatar: string | null;
  zaloAccountId: number;
  accountName: string;
  lastMessageAt: number | null;
  totalMember: number | null;
  myRole: GroupRole | null;
  pendingCount: number | null;
  fetchedAt: number | null;
};
type Limits = { addPerDay: number; maxAddPerCall: number; broadcastPerDay: number; minGapSec: number; maxGapSec: number };
type Kind = "text" | "poll" | "note";
type Broadcast = {
  id: number;
  title: string;
  kind: Kind;
  payload: { kind: Kind; text?: string; question?: string; options?: string[]; title?: string };
  scheduledAt: number;
  status: string;
  createdBy: string;
  createdAt: number;
  total: number;
  sent: number;
  failed: number;
  queued: number;
};
type Target = { conversationId: number; name: string; accountName: string; status: string; error: string | null; attempts: number; nextAt: number | null; sentAt: number | null };

const TABS = [
  { id: "list", label: "🫂 Danh sách nhóm" },
  { id: "broadcast", label: "📣 Gửi vào nhiều nhóm" },
  { id: "log", label: "📜 Nhật ký" },
  { id: "limits", label: "🛡 Giới hạn an toàn" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const KIND_LABEL: Record<Kind, string> = { text: "💬 Tin nhắn", poll: "📊 Bình chọn", note: "📌 Ghi chú" };
const B_STATUS: Record<string, string> = { scheduled: "⏳ Đã hẹn", sending: "🚀 Đang gửi", done: "✅ Xong", cancelled: "✕ Đã huỷ" };
const T_STATUS: Record<string, string> = { queued: "⏳ Chờ", sent: "✅ Đã gửi", failed: "⚠️ Lỗi", cancelled: "✕ Huỷ" };
const splitPeople = (s: string) => s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);

export function GroupsPage() {
  const [tab, setTab] = useState<Tab>("list");
  const [accounts, setAccounts] = useState<ZaloAccount[]>([]);
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const toast = useToast();

  const loadGroups = useCallback(() => {
    api<GroupRow[]>("GET", "/groups")
      .then(setGroups)
      .catch((e) => toast(errText(e), "err"));
  }, [toast]);
  useEffect(() => {
    api<ZaloAccount[]>("GET", "/zalo-accounts").then(setAccounts).catch(() => {});
    loadGroups();
  }, [loadGroups]);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <a className="back-link small" href="#/contacts">
            ← Danh bạ
          </a>
          <h2 className="page-title">
            <NavIcon name="groups" />
            Nhóm Zalo
          </h2>
          <p className="muted">
            Quản lý các nhóm mà số Zalo của shop đang tham gia: xem thành viên, thêm/duyệt/xoá người, cài đặt nhóm, gửi tin hoặc bình chọn vào nhiều nhóm cùng lúc. Phần lớn thao tác cần số Zalo là{" "}
            <b>trưởng hoặc phó nhóm</b>. Mọi thao tác đều được giãn nhịp và ghi nhật ký để giảm rủi ro bị Zalo khoá.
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
      {tab === "list" && <GroupList accounts={accounts} groups={groups} reload={loadGroups} />}
      {tab === "broadcast" && <Broadcasts groups={groups} />}
      {tab === "log" && <GlobalLog accounts={accounts} />}
      {tab === "limits" && <LimitsForm />}
    </div>
  );
}

function GroupList({ accounts, groups, reload }: { accounts: ZaloAccount[]; groups: GroupRow[]; reload: () => void }) {
  const toast = useToast();
  const [acc, setAcc] = useState<number | "">("");
  const [q, setQ] = useState("");
  const [syncing, setSyncing] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);

  const sync = async (id: number) => {
    setSyncing(id);
    try {
      const r = await api<{ total: number; added: number }>("POST", `/zalo-accounts/${id}/groups/sync`);
      toast(`Đã đồng bộ ${r.total} nhóm${r.added ? `, ${r.added} nhóm mới` : ""}`);
      reload();
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setSyncing(null);
    }
  };

  const rows = groups.filter((g) => (acc === "" || g.zaloAccountId === acc) && (!q || g.name.toLowerCase().includes(q.toLowerCase())));

  return (
    <>
      <div className="card">
        <div className="row between wrap gap">
          <div className="row gap wrap">
            <select value={acc} onChange={(e) => setAcc(e.target.value ? Number(e.target.value) : "")}>
              <option value="">Tất cả số Zalo</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.displayName}
                </option>
              ))}
            </select>
            <input placeholder="Tìm nhóm…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="row gap wrap">
            {accounts
              .filter((a) => acc === "" || a.id === acc)
              .map((a) => (
                <button key={a.id} className="btn btn-sm" disabled={a.status !== "connected" || syncing !== null} onClick={() => sync(a.id)} title="Lấy danh sách nhóm từ Zalo">
                  {syncing === a.id ? "Đang đồng bộ…" : `↻ Đồng bộ ${a.displayName}`}
                </button>
              ))}
            <button className="btn btn-sm btn-primary" onClick={() => setCreating(true)}>
              + Tạo nhóm
            </button>
          </div>
        </div>
      </div>
      <div className="card">
        {rows.length === 0 ? (
          <div className="empty">
            <div className="empty-icon">🫂</div>
            <div>Chưa có nhóm nào.</div>
            <div className="muted small">Bấm “Đồng bộ” để lấy các nhóm mà số Zalo đang tham gia.</div>
          </div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Nhóm</th>
                <th>Số Zalo</th>
                <th>Thành viên</th>
                <th>Vai trò của shop</th>
                <th>Chờ duyệt</th>
                <th>Tin gần nhất</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((g) => (
                <tr key={g.conversationId}>
                  <td>
                    <div className="row gap">
                      <Avatar name={g.name} src={g.avatar} size={28} />
                      <b>{g.name}</b>
                    </div>
                  </td>
                  <td className="small">{g.accountName}</td>
                  <td>{g.totalMember ?? "—"}</td>
                  <td className="small">{g.myRole ? ROLE_LABEL[g.myRole] : <span className="muted">chưa tải</span>}</td>
                  <td>{g.pendingCount ? <span className="tag tag-warn">{g.pendingCount}</span> : "—"}</td>
                  <td className="small muted">{fmtTime(g.lastMessageAt)}</td>
                  <td className="actions">
                    <a className="btn btn-sm" href={`#/chat?c=${g.conversationId}`}>
                      Mở nhóm
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {creating && (
        <CreateGroup
          accounts={accounts}
          onClose={() => setCreating(false)}
          onDone={() => {
            setCreating(false);
            reload();
          }}
        />
      )}
    </>
  );
}

function CreateGroup({ accounts, onClose, onDone }: { accounts: ZaloAccount[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ zaloAccountId: accounts.find((a) => a.status === "connected")?.id ?? accounts[0]?.id ?? 0, name: "", phones: "" });
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api<{ conversationId: number; failed: string[]; notFound: string[] }>("POST", "/groups", {
        zaloAccountId: form.zaloAccountId,
        name: form.name,
        phones: splitPeople(form.phones),
      });
      const extra = [r.failed.length ? `${r.failed.length} người chưa thêm được` : "", r.notFound.length ? `không tìm thấy: ${r.notFound.join(", ")}` : ""].filter(Boolean).join("; ");
      toast(`Đã tạo nhóm${extra ? ` (${extra})` : ""}`);
      onDone();
      location.hash = `#/chat?c=${r.conversationId}`;
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Tạo nhóm Zalo mới" onClose={onClose}>
      <div className="form">
        <label>
          Tạo bằng số Zalo
          <select value={form.zaloAccountId} onChange={(e) => setForm({ ...form, zaloAccountId: Number(e.target.value) })}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id} disabled={a.status !== "connected"}>
                {a.displayName}
                {a.status !== "connected" ? " (mất kết nối)" : ""}
              </option>
            ))}
          </select>
        </label>
        <label>
          Tên nhóm
          <input value={form.name} maxLength={100} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="VD: Khách VIP tháng 12" />
        </label>
        <label>
          SĐT thành viên ban đầu (ít nhất 1, mỗi dòng một số)
          <textarea rows={4} value={form.phones} onChange={(e) => setForm({ ...form, phones: e.target.value })} />
        </label>
        <div className="muted small">Zalo chỉ thêm được người cho phép người lạ thêm vào nhóm. Số người thêm được tính vào giới hạn mỗi ngày.</div>
        <div className="form-actions">
          <button className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-primary" disabled={busy || !form.name.trim() || !splitPeople(form.phones).length || !form.zaloAccountId} onClick={submit}>
            {busy ? "Đang tạo…" : "Tạo nhóm"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

const emptyForm = { title: "", kind: "text" as Kind, text: "", question: "", options: "", allowMultiChoices: false, expiresAt: "", noteTitle: "", pin: true, scheduledAt: "" };

function Broadcasts({ groups }: { groups: GroupRow[] }) {
  const toast = useToast();
  const [list, setList] = useState<Broadcast[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<(Broadcast & { targets: Target[] }) | null>(null);
  const [limits, setLimits] = useState<Limits | null>(null);

  const load = useCallback(() => {
    api<Broadcast[]>("GET", "/group-broadcasts")
      .then(setList)
      .catch((e) => toast(errText(e), "err"));
  }, [toast]);
  useEffect(() => {
    load();
    api<Limits>("GET", "/groups/limits").then(setLimits).catch(() => {});
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);

  const openDetail = (id: number) =>
    api<Broadcast & { targets: Target[] }>("GET", `/group-broadcasts/${id}`)
      .then(setDetail)
      .catch((e) => toast(errText(e), "err"));

  const sendable = groups.filter((g) => !q || g.name.toLowerCase().includes(q.toLowerCase()));
  const toggle = (id: number) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const submit = async () => {
    setBusy(true);
    try {
      const body: Record<string, unknown> = {
        title: form.title || (form.kind === "text" ? form.text.slice(0, 60) : form.kind === "poll" ? form.question.slice(0, 60) : form.noteTitle.slice(0, 60)),
        kind: form.kind,
        conversationIds: [...picked],
        scheduledAt: form.scheduledAt ? new Date(form.scheduledAt).getTime() : null,
      };
      if (form.kind === "text") body.text = form.text;
      if (form.kind === "poll") {
        body.question = form.question;
        body.options = form.options.split("\n");
        body.allowMultiChoices = form.allowMultiChoices;
        body.expiresAt = form.expiresAt ? new Date(form.expiresAt).getTime() : null;
      }
      if (form.kind === "note") {
        body.noteTitle = form.noteTitle;
        body.pin = form.pin;
      }
      await api("POST", "/group-broadcasts", body);
      toast(`Đã xếp lịch gửi vào ${picked.size} nhóm`);
      setForm(emptyForm);
      setPicked(new Set());
      load();
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (id: number) => {
    if (!confirm("Huỷ các nhóm chưa gửi của đợt này?")) return;
    try {
      await api("POST", `/group-broadcasts/${id}/cancel`);
      load();
      if (detail?.id === id) openDetail(id);
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  const contentOk =
    form.kind === "text" ? !!form.text.trim() : form.kind === "poll" ? !!form.question.trim() && form.options.split("\n").filter((x) => x.trim()).length >= 2 : !!form.noteTitle.trim();

  return (
    <div className="two-col">
      <div className="card">
        <h3>Đợt gửi mới</h3>
        <div className="row gap wrap">
          {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
            <button key={k} className={`chip ${form.kind === k ? "on" : ""}`} onClick={() => setForm({ ...form, kind: k })}>
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
        <div className="care-form">
          <label>
            Tên đợt (để quản lý)
            <input value={form.title} maxLength={200} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="VD: Khuyến mãi Noel" />
          </label>
          {form.kind === "text" && (
            <label>
              Nội dung
              <textarea rows={5} value={form.text} maxLength={2000} onChange={(e) => setForm({ ...form, text: e.target.value })} />
            </label>
          )}
          {form.kind === "poll" && (
            <>
              <label>
                Câu hỏi
                <input value={form.question} maxLength={200} onChange={(e) => setForm({ ...form, question: e.target.value })} />
              </label>
              <label>
                Phương án (mỗi dòng một phương án, 2–10)
                <textarea rows={4} value={form.options} onChange={(e) => setForm({ ...form, options: e.target.value })} />
              </label>
              <label className="check">
                <input type="checkbox" checked={form.allowMultiChoices} onChange={(e) => setForm({ ...form, allowMultiChoices: e.target.checked })} />
                Cho chọn nhiều phương án
              </label>
              <label>
                Hết hạn bình chọn (bỏ trống = không hết hạn)
                <input type="datetime-local" value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} />
              </label>
            </>
          )}
          {form.kind === "note" && (
            <>
              <label>
                Nội dung ghi chú
                <textarea rows={4} value={form.noteTitle} maxLength={1000} onChange={(e) => setForm({ ...form, noteTitle: e.target.value })} />
              </label>
              <label className="check">
                <input type="checkbox" checked={form.pin} onChange={(e) => setForm({ ...form, pin: e.target.checked })} />
                Ghim lên đầu nhóm
              </label>
            </>
          )}
          <label>
            Hẹn giờ bắt đầu (bỏ trống = gửi ngay)
            <input type="datetime-local" value={form.scheduledAt} onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} />
          </label>
        </div>
        <div className="row between">
          <b className="small">Chọn nhóm ({picked.size})</b>
          <span className="row gap">
            <button className="btn btn-sm" onClick={() => setPicked(new Set(sendable.map((g) => g.conversationId)))}>
              Chọn tất cả
            </button>
            <button className="btn btn-sm" onClick={() => setPicked(new Set())}>
              Bỏ chọn
            </button>
          </span>
        </div>
        <input placeholder="Tìm nhóm…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="group-pick">
          {sendable.length === 0 && <div className="muted small">Chưa có nhóm. Vào tab Danh sách nhóm để đồng bộ.</div>}
          {sendable.map((g) => (
            <label key={g.conversationId} className="check">
              <input type="checkbox" checked={picked.has(g.conversationId)} onChange={() => toggle(g.conversationId)} />
              <span>
                {g.name} <span className="muted small">· {g.accountName}</span>
                {g.myRole === "member" && form.kind !== "text" && <span className="tag tag-warn">shop chỉ là thành viên</span>}
              </span>
            </label>
          ))}
        </div>
        {limits && (
          <div className="muted small">
            Mỗi số Zalo gửi cách nhau ngẫu nhiên {limits.minGapSec}–{limits.maxGapSec} giây, tối đa {limits.broadcastPerDay} nhóm/ngày; quá giới hạn thì tự dời sang 9h sáng hôm sau.
          </div>
        )}
        <button className="btn btn-primary" disabled={busy || !picked.size || !contentOk} onClick={submit}>
          {busy ? "Đang tạo…" : form.scheduledAt ? `Hẹn gửi vào ${picked.size} nhóm` : `Gửi vào ${picked.size} nhóm`}
        </button>
      </div>
      <div className="card">
        <h3>Các đợt đã tạo</h3>
        {list.length === 0 ? (
          <div className="muted small">Chưa có đợt gửi nào.</div>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Đợt</th>
                <th>Bắt đầu</th>
                <th>Tiến độ</th>
                <th>Trạng thái</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((b) => (
                <tr key={b.id}>
                  <td>
                    <b>{b.title}</b>
                    <div className="muted small">
                      {KIND_LABEL[b.kind]} · {b.createdBy}
                    </div>
                  </td>
                  <td className="small">{fmtDateTime(b.scheduledAt)}</td>
                  <td className="small">
                    {b.sent}/{b.total} đã gửi
                    {b.failed ? <span className="tag tag-warn">{b.failed} lỗi</span> : null}
                  </td>
                  <td className="small">{B_STATUS[b.status] ?? b.status}</td>
                  <td className="actions">
                    <button className="btn btn-sm" onClick={() => openDetail(b.id)}>
                      Chi tiết
                    </button>
                    {(b.status === "scheduled" || b.status === "sending") && (
                      <button className="btn btn-sm btn-danger" onClick={() => cancel(b.id)}>
                        Huỷ
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {detail && (
        <Modal title={detail.title} onClose={() => setDetail(null)} width={640}>
          <div className="care-form small" style={{ whiteSpace: "pre-wrap" }}>
            {detail.payload.kind === "text" && detail.payload.text}
            {detail.payload.kind === "poll" && `📊 ${detail.payload.question}\n${(detail.payload.options ?? []).map((o) => `• ${o}`).join("\n")}`}
            {detail.payload.kind === "note" && `📌 ${detail.payload.title}`}
          </div>
          <table className="table">
            <thead>
              <tr>
                <th>Nhóm</th>
                <th>Trạng thái</th>
                <th>Thời gian</th>
              </tr>
            </thead>
            <tbody>
              {detail.targets.map((t) => (
                <tr key={t.conversationId}>
                  <td className="small">
                    <a href={`#/chat?c=${t.conversationId}`}>{t.name}</a>
                    <div className="muted">{t.accountName}</div>
                  </td>
                  <td className="small">
                    {T_STATUS[t.status] ?? t.status}
                    {t.error && <div className="muted">{t.error}</div>}
                  </td>
                  <td className="small">{t.sentAt ? fmtDateTime(t.sentAt) : t.status === "queued" && t.nextAt ? `dự kiến ${fmtDateTime(t.nextAt)}` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Modal>
      )}
    </div>
  );
}

function GlobalLog({ accounts }: { accounts: ZaloAccount[] }) {
  const toast = useToast();
  const [acc, setAcc] = useState<number | "">("");
  const [rows, setRows] = useState<GroupAction[]>([]);
  useEffect(() => {
    api<GroupAction[]>("GET", `/group-actions${acc ? `?accountId=${acc}` : ""}`)
      .then(setRows)
      .catch((e) => toast(errText(e), "err"));
  }, [acc, toast]);
  return (
    <div className="card">
      <div className="row gap" style={{ marginBottom: 10 }}>
        <select value={acc} onChange={(e) => setAcc(e.target.value ? Number(e.target.value) : "")}>
          <option value="">Tất cả số Zalo</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.displayName}
            </option>
          ))}
        </select>
        <span className="muted small">300 thao tác gần nhất</span>
      </div>
      <ActionLog rows={rows} showGroup />
    </div>
  );
}

const LIMIT_FIELDS: { key: keyof Limits; label: string; hint: string }[] = [
  { key: "addPerDay", label: "Thêm người vào nhóm / ngày / số Zalo", hint: "Gồm cả người thêm khi tạo nhóm. Khuyến nghị ≤ 50." },
  { key: "maxAddPerCall", label: "Tối đa mỗi lần thêm", hint: "Khuyến nghị ≤ 20." },
  { key: "broadcastPerDay", label: "Gửi vào nhóm / ngày / số Zalo", hint: "Áp dụng cho “Gửi vào nhiều nhóm”." },
  { key: "minGapSec", label: "Khoảng cách tối thiểu giữa 2 nhóm (giây)", hint: "" },
  { key: "maxGapSec", label: "Khoảng cách tối đa giữa 2 nhóm (giây)", hint: "Hệ thống chọn ngẫu nhiên trong khoảng này." },
];

function LimitsForm() {
  const toast = useToast();
  const [lim, setLim] = useState<Record<keyof Limits, string> | null>(null);
  useEffect(() => {
    api<Limits>("GET", "/groups/limits")
      .then((l) => setLim(Object.fromEntries(Object.entries(l).map(([k, v]) => [k, String(v)])) as Record<keyof Limits, string>))
      .catch((e) => toast(errText(e), "err"));
  }, [toast]);
  if (!lim) return null;
  const save = async () => {
    try {
      await api("PUT", "/groups/limits", Object.fromEntries(Object.entries(lim).map(([k, v]) => [k, Number(v)])));
      toast("Đã lưu giới hạn");
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  return (
    <div className="card" style={{ maxWidth: 560 }}>
      <div className="banner banner-warn small">
        Zalo không có API chính thức cho tài khoản cá nhân. Thêm người hoặc gửi vào nhiều nhóm quá nhanh có thể khiến số Zalo bị hạn chế hoặc khoá. Nên giữ mức mặc định.
      </div>
      <div className="form">
        {LIMIT_FIELDS.map((f) => (
          <label key={f.key}>
            {f.label}
            <input type="number" min={0} value={lim[f.key]} onChange={(e) => setLim({ ...lim, [f.key]: e.target.value })} />
            {f.hint && <span className="muted small">{f.hint}</span>}
          </label>
        ))}
        <div className="form-actions">
          <button className="btn btn-primary" onClick={save}>
            Lưu
          </button>
        </div>
      </div>
    </div>
  );
}

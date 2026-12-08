import { useCallback, useEffect, useState } from "react";
import { api, fmtDateTime } from "../api.ts";
import { Avatar, errText, Modal, useToast } from "../components/ui.tsx";

export type GroupRole = "owner" | "deputy" | "member";
type Member = { uid: string; name: string; avatar: string | null; role: GroupRole; isMe: boolean; conversationId: number | null };
type Settings = Record<SettingKey, boolean>;
type SettingKey = "blockName" | "signAdminMsg" | "enableMsgHistory" | "joinAppr" | "lockCreatePost" | "lockCreatePoll" | "lockSendMsg";
type GroupInfo = {
  groupId: string;
  name: string;
  desc: string;
  totalMember: number;
  members: Member[];
  settings: Settings;
  pendingCount: number;
  myRole: GroupRole;
  inviteLink: { link: string | null; expiresAt: number | null } | null;
  fetchedAt: number;
  stale: boolean;
  canAdmin: boolean;
  isOwner: boolean;
  canManage: boolean;
};
type Pending = { uid: string; name: string; avatar: string | null };
export type GroupAction = {
  id: number;
  action: string;
  detail: Record<string, unknown> | null;
  ok: boolean;
  error: string | null;
  createdAt: number;
  actorName: string | null;
  groupName: string | null;
  accountName: string;
};

export const ROLE_LABEL: Record<GroupRole, string> = { owner: "👑 Trưởng nhóm", deputy: "⭐ Phó nhóm", member: "Thành viên" };
const SETTING_LABEL: Record<SettingKey, string> = {
  joinAppr: "Duyệt thành viên mới trước khi vào nhóm",
  lockSendMsg: "Chỉ trưởng/phó nhóm được nhắn tin",
  blockName: "Không cho thành viên đổi tên, ảnh nhóm",
  lockCreatePost: "Không cho thành viên tạo ghi chú, ghim tin",
  lockCreatePoll: "Không cho thành viên tạo bình chọn",
  enableMsgHistory: "Thành viên mới xem được tin nhắn cũ",
  signAdminMsg: "Đánh dấu tin nhắn của trưởng/phó nhóm",
};
export const ACTION_LABEL: Record<string, string> = {
  add_members: "Thêm thành viên",
  remove_member: "Xoá thành viên",
  block_member: "Chặn thành viên",
  approve_members: "Duyệt vào nhóm",
  reject_members: "Từ chối vào nhóm",
  add_deputy: "Thêm phó nhóm",
  remove_deputy: "Bỏ phó nhóm",
  rename: "Đổi tên nhóm",
  update_settings: "Đổi cài đặt",
  enable_link: "Bật link mời",
  disable_link: "Tắt link mời",
  create_group: "Tạo nhóm",
  sync: "Đồng bộ nhóm",
};

/** Tóm tắt chi tiết một thao tác nhóm để hiện trong nhật ký. */
export function actionSummary(a: GroupAction) {
  const d = a.detail ?? {};
  const parts: string[] = [];
  if (Array.isArray(d.ok)) parts.push(`${d.ok.length} thành công`);
  if (Array.isArray(d.failed) && d.failed.length) parts.push(`${d.failed.length} lỗi`);
  if (typeof d.to === "string") parts.push(`→ “${d.to}”`);
  if (a.action === "update_settings")
    for (const [k, v] of Object.entries(d)) if (k in SETTING_LABEL) parts.push(`${SETTING_LABEL[k as SettingKey]}: ${v ? "bật" : "tắt"}`);
  return parts.join(" · ");
}

const stop = (s: string) => s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);

/** Quản lý nhóm Zalo trong khung chat: thành viên, duyệt yêu cầu, cài đặt, link mời, nhật ký. */
export function GroupPanel({ convId }: { convId: number }) {
  const toast = useToast();
  const [info, setInfo] = useState<GroupInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [adding, setAdding] = useState(false);
  const [phones, setPhones] = useState("");
  const [pending, setPending] = useState<Pending[] | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [log, setLog] = useState<GroupAction[]>([]);
  const [renaming, setRenaming] = useState<string | null>(null);

  const load = useCallback(
    (refresh = false) => {
      setLoading(true);
      api<GroupInfo>("GET", `/conversations/${convId}/group${refresh ? "?refresh=1" : ""}`)
        .then((i) => {
          setInfo(i);
          setError(null);
        })
        .catch((e) => setError(errText(e)))
        .finally(() => setLoading(false));
    },
    [convId],
  );
  useEffect(() => {
    setInfo(null);
    setPending(null);
    setShowAll(false);
    setQ("");
    load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    try {
      await fn();
      toast(okMsg);
      load(true);
      if (logOpen) openLog();
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  const openLog = () => {
    setLogOpen(true);
    api<GroupAction[]>("GET", `/conversations/${convId}/group/actions`)
      .then(setLog)
      .catch((e) => toast(errText(e), "err"));
  };

  const loadPending = () =>
    api<Pending[]>("GET", `/conversations/${convId}/group/pending`)
      .then(setPending)
      .catch((e) => toast(errText(e), "err"));

  const addMembers = async () => {
    try {
      const r = await api<{ ok: string[]; failed: string[]; notFound: string[] }>("POST", `/conversations/${convId}/group/members`, { phones: stop(phones) });
      const msg = [`Đã thêm ${r.ok.length} người`];
      if (r.failed.length) msg.push(`${r.failed.length} người không thêm được (có thể chặn người lạ thêm vào nhóm)`);
      if (r.notFound.length) msg.push(`không tìm thấy Zalo: ${r.notFound.join(", ")}`);
      toast(msg.join("; "), r.ok.length ? undefined : "err");
      setPhones("");
      setAdding(false);
      load(true);
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  if (error)
    return (
      <div className="care-panel">
        <h4>🫂 Nhóm Zalo</h4>
        <div className="muted small">{error}</div>
        <button className="btn btn-sm" onClick={() => load(true)}>
          Thử lại
        </button>
      </div>
    );
  if (!info) return <div className="care-panel muted small">Đang tải thông tin nhóm…</div>;

  const manage = info.canManage && info.canAdmin;
  const filtered = info.members.filter((m) => !q || m.name.toLowerCase().includes(q.toLowerCase()));
  const shown = showAll || q ? filtered : filtered.slice(0, 12);

  return (
    <div className="care-panel group-panel">
      <div className="row between">
        <h4>🫂 Nhóm Zalo</h4>
        <button className="icon-btn" title="Tải lại từ Zalo" onClick={() => load(true)} disabled={loading}>
          {loading ? "…" : "↻"}
        </button>
      </div>
      <div className="small">
        <b>{info.totalMember}</b> thành viên · số Zalo của shop là <b>{ROLE_LABEL[info.myRole]}</b>
        {info.stale && <span className="tag tag-warn" title="Số Zalo đang mất kết nối, hiển thị dữ liệu đã lưu">dữ liệu cũ</span>}
      </div>
      {info.canManage && !info.canAdmin && (
        <div className="banner banner-info small">Số Zalo này chỉ là thành viên nên không quản lý được nhóm. Nhờ trưởng nhóm thêm làm phó nhóm.</div>
      )}
      {!info.canManage && <div className="muted small">Bạn chỉ xem được. Cần quyền “Quản lý nhóm Zalo” để thao tác.</div>}

      {manage && (
        <div className="row gap wrap">
          <button className="btn btn-sm" onClick={() => setAdding((x) => !x)}>
            + Thêm người
          </button>
          {info.pendingCount > 0 || info.settings.joinAppr ? (
            <button className="btn btn-sm" onClick={loadPending}>
              Chờ duyệt{info.pendingCount ? ` (${info.pendingCount})` : ""}
            </button>
          ) : null}
          <button className="btn btn-sm" onClick={() => setSettingsOpen(true)}>
            ⚙ Cài đặt
          </button>
        </div>
      )}

      {adding && (
        <div className="care-form">
          <label>
            SĐT cần thêm (mỗi dòng hoặc cách nhau dấu phẩy)
            <textarea rows={3} value={phones} onChange={(e) => setPhones(e.target.value)} placeholder="0901234567&#10;0912345678" />
          </label>
          <div className="muted small">Thêm người liên tục dễ bị Zalo khoá. Mỗi ngày mỗi số Zalo chỉ thêm được số người theo giới hạn admin đặt.</div>
          <div className="row gap">
            <button className="btn btn-sm btn-primary" disabled={!stop(phones).length} onClick={addMembers}>
              Thêm
            </button>
            <button className="btn btn-sm" onClick={() => setAdding(false)}>
              Huỷ
            </button>
          </div>
        </div>
      )}

      {pending && (
        <div className="care-form">
          <div className="row between">
            <b className="small">Yêu cầu vào nhóm ({pending.length})</b>
            <button className="icon-btn" onClick={() => setPending(null)}>
              ✕
            </button>
          </div>
          {pending.length === 0 && <div className="muted small">Không có yêu cầu nào.</div>}
          {pending.map((p) => (
            <div key={p.uid} className="row between gap">
              <span className="row gap small">
                <Avatar name={p.name} src={p.avatar} size={24} /> {p.name}
              </span>
              <span className="row gap">
                <button
                  className="btn btn-sm btn-primary"
                  onClick={() => run(() => api("POST", `/conversations/${convId}/group/pending`, { uids: [p.uid], approve: true }).then(loadPending), `Đã duyệt ${p.name}`)}
                >
                  Duyệt
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => run(() => api("POST", `/conversations/${convId}/group/pending`, { uids: [p.uid], approve: false }).then(loadPending), `Đã từ chối ${p.name}`)}
                >
                  Từ chối
                </button>
              </span>
            </div>
          ))}
          {pending.length > 1 && (
            <button
              className="btn btn-sm"
              onClick={() => run(() => api("POST", `/conversations/${convId}/group/pending`, { uids: pending.map((p) => p.uid), approve: true }).then(loadPending), "Đã duyệt tất cả")}
            >
              Duyệt tất cả
            </button>
          )}
        </div>
      )}

      {info.members.length > 8 && <input placeholder="Tìm thành viên…" value={q} onChange={(e) => setQ(e.target.value)} />}
      <ul className="group-members">
        {shown.map((m) => (
          <li key={m.uid}>
            <Avatar name={m.name} src={m.avatar} size={28} />
            <div className="group-member-name">
              <div className="small bold">
                {m.name}
                {m.isMe && <span className="tag tag-me">shop</span>}
              </div>
              {m.role !== "member" && <div className="muted small">{ROLE_LABEL[m.role]}</div>}
            </div>
            <MemberMenu
              member={m}
              manage={manage}
              isOwner={info.isOwner}
              onDeputy={(on) => run(() => api("POST", `/conversations/${convId}/group/members/${m.uid}/deputy`, { on }), on ? `${m.name} là phó nhóm` : `Đã bỏ phó nhóm ${m.name}`)}
              onRemove={() => confirm(`Xoá ${m.name} khỏi nhóm?`) && run(() => api("DELETE", `/conversations/${convId}/group/members/${m.uid}`), `Đã xoá ${m.name}`)}
              onBlock={() =>
                confirm(`Chặn ${m.name}? Người này bị xoá khỏi nhóm và không vào lại được.`) &&
                run(() => api("POST", `/conversations/${convId}/group/members/${m.uid}/block`), `Đã chặn ${m.name}`)
              }
            />
          </li>
        ))}
      </ul>
      {!q && !showAll && filtered.length > shown.length && (
        <button className="btn btn-sm" onClick={() => setShowAll(true)}>
          Xem tất cả {filtered.length} thành viên
        </button>
      )}
      {info.members.length < info.totalMember && (
        <div className="muted small">Đang hiện {info.members.length}/{info.totalMember} thành viên (Zalo giới hạn số thành viên trả về).</div>
      )}
      <div className="row between">
        <button className="btn btn-sm" onClick={openLog}>
          📜 Nhật ký thao tác
        </button>
        <span className="muted small">Cập nhật {fmtDateTime(info.fetchedAt)}</span>
      </div>

      {settingsOpen && (
        <Modal title={`Cài đặt nhóm “${info.name}”`} onClose={() => setSettingsOpen(false)} width={520}>
          <div className="form">
            <label>
              Tên nhóm
              <div className="row gap">
                <input value={renaming ?? info.name} onChange={(e) => setRenaming(e.target.value)} maxLength={100} />
                {renaming !== null && renaming.trim() && renaming !== info.name && (
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() => run(() => api("PUT", `/conversations/${convId}/group/name`, { name: renaming.trim() }).then(() => setRenaming(null)), "Đã đổi tên nhóm")}
                  >
                    Lưu
                  </button>
                )}
              </div>
            </label>
            <b className="small">Quyền trong nhóm</b>
            {(Object.keys(SETTING_LABEL) as SettingKey[]).map((k) => (
              <label key={k} className="check">
                <input
                  type="checkbox"
                  checked={info.settings[k]}
                  onChange={(e) => run(() => api("PUT", `/conversations/${convId}/group/settings`, { [k]: e.target.checked }), "Đã lưu cài đặt")}
                />
                {SETTING_LABEL[k]}
              </label>
            ))}
            <b className="small">Link mời vào nhóm</b>
            {info.inviteLink?.link ? (
              <div className="care-form">
                <div className="care-token small">{info.inviteLink.link}</div>
                {info.inviteLink.expiresAt ? <div className="muted small">Hết hạn {fmtDateTime(info.inviteLink.expiresAt)}</div> : null}
                <div className="row gap">
                  <button className="btn btn-sm" onClick={() => navigator.clipboard.writeText(info.inviteLink!.link!).then(() => toast("Đã chép link"))}>
                    Chép link
                  </button>
                  <button className="btn btn-sm btn-danger" onClick={() => run(() => api("POST", `/conversations/${convId}/group/link`, { enable: false }), "Đã tắt link mời")}>
                    Tắt link
                  </button>
                </div>
              </div>
            ) : (
              <div className="row gap">
                <span className="muted small">Link mời đang tắt.</span>
                <button className="btn btn-sm" onClick={() => run(() => api("POST", `/conversations/${convId}/group/link`, { enable: true }), "Đã bật link mời")}>
                  Bật link mời
                </button>
              </div>
            )}
          </div>
        </Modal>
      )}

      {logOpen && (
        <Modal title="Nhật ký thao tác nhóm" onClose={() => setLogOpen(false)} width={560}>
          <ActionLog rows={log} showGroup={false} />
        </Modal>
      )}
    </div>
  );
}

function MemberMenu(props: { member: Member; manage: boolean; isOwner: boolean; onDeputy: (on: boolean) => void; onRemove: () => void; onBlock: () => void }) {
  const { member: m, manage, isOwner } = props;
  const [open, setOpen] = useState(false);
  const canTouch = manage && !m.isMe && m.role !== "owner" && (isOwner || m.role === "member");
  if (!m.conversationId && !canTouch) return null;
  return (
    <div className="dropdown">
      <button className="icon-btn" onClick={() => setOpen((x) => !x)} title="Thao tác">
        ⋯
      </button>
      {open && (
        <div className="dropdown-menu" onMouseLeave={() => setOpen(false)}>
          {m.conversationId && (
            <a className="btn btn-sm btn-block" href={`#/chat?c=${m.conversationId}`} onClick={() => setOpen(false)}>
              💬 Nhắn riêng
            </a>
          )}
          {canTouch && isOwner && (
            <button className="btn btn-sm btn-block" onClick={() => (setOpen(false), props.onDeputy(m.role !== "deputy"))}>
              {m.role === "deputy" ? "Bỏ phó nhóm" : "⭐ Làm phó nhóm"}
            </button>
          )}
          {canTouch && (
            <>
              <button className="btn btn-sm btn-block" onClick={() => (setOpen(false), props.onRemove())}>
                Xoá khỏi nhóm
              </button>
              <button className="btn btn-sm btn-block btn-danger" onClick={() => (setOpen(false), props.onBlock())}>
                Chặn
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function ActionLog({ rows, showGroup }: { rows: GroupAction[]; showGroup: boolean }) {
  if (!rows.length) return <div className="muted small">Chưa có thao tác nào.</div>;
  return (
    <table className="table">
      <thead>
        <tr>
          <th>Thời gian</th>
          {showGroup && <th>Nhóm</th>}
          <th>Thao tác</th>
          <th>Người làm</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((a) => (
          <tr key={a.id}>
            <td className="small">{fmtDateTime(a.createdAt)}</td>
            {showGroup && (
              <td className="small">
                {a.groupName ?? "—"}
                <div className="muted">{a.accountName}</div>
              </td>
            )}
            <td className="small">
              {a.ok ? "✅" : "⚠️"} {ACTION_LABEL[a.action] ?? a.action}
              <div className="muted">{a.ok ? actionSummary(a) : a.error}</div>
            </td>
            <td className="small">{a.actorName ?? "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

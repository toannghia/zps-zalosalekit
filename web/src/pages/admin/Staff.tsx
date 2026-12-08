import { useCallback, useEffect, useState, type FormEvent } from "react";
import { NavIcon } from "../../components/icons.tsx";
import { api, type AccountAccess, type Staff, type User, type ZaloAccount } from "../../api.ts";
import { Avatar, errText, Modal, useToast } from "../../components/ui.tsx";

const PERMS: { key: keyof AccountAccess; label: string; hint: string }[] = [
  { key: "canViewUnassigned", label: "Thấy khách chưa phân công", hint: "Bật cho lễ tân/CSKH trực để nhận khách mới. Tắt: chỉ thấy khách mình phụ trách." },
  { key: "canSend", label: "Gửi tin", hint: "Tắt: chỉ xem, không nhắn được." },
  { key: "canSeePhone", label: "Xem số điện thoại", hint: "Tắt: số điện thoại của khách bị che (cả trong nội dung tin nhắn)." },
  { key: "canAssign", label: "Nhận / giao khách", hint: "Tự nhận khách chưa phân công, giao hoặc gỡ người phụ trách." },
  {
    key: "canManageGroups",
    label: "Quản lý nhóm Zalo",
    hint: "Thêm/xoá/duyệt thành viên, phó nhóm, đổi tên, cài đặt và link mời của các nhóm mình thấy. Số Zalo phải là trưởng/phó nhóm.",
  },
  {
    key: "canRedeemVouchers",
    label: "Xác nhận mã ưu đãi",
    hint: "Dành cho thu ngân/lễ tân: tra và xác nhận mã của MỌI khách trên số Zalo này, kể cả khách không phụ trách. Người có quyền gửi tin vẫn xác nhận được mã của khách mình thấy.",
  },
];

const PRESETS: { label: string; value: AccountAccess }[] = [
  { label: "Sale / KTV (chỉ khách của mình)", value: { canViewUnassigned: false, canSend: true, canSeePhone: false, canAssign: false, canManageGroups: false, canRedeemVouchers: false } },
  { label: "Lễ tân / CSKH trực (nhận & chia khách)", value: { canViewUnassigned: true, canSend: true, canSeePhone: true, canAssign: true, canManageGroups: true, canRedeemVouchers: true } },
  { label: "Giám sát (chỉ xem)", value: { canViewUnassigned: true, canSend: false, canSeePhone: true, canAssign: false, canManageGroups: false, canRedeemVouchers: false } },
];

export function StaffPage({ me }: { me: User }) {
  const toast = useToast();
  const [staff, setStaff] = useState<Staff[]>([]);
  const [accounts, setAccounts] = useState<ZaloAccount[]>([]);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Staff | null>(null);
  const [handover, setHandover] = useState<Staff | null>(null);
  const [resetting, setResetting] = useState<Staff | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, a] = await Promise.all([api<Staff[]>("GET", "/staff"), api<ZaloAccount[]>("GET", "/zalo-accounts")]);
      setStaff(s);
      setAccounts(a);
    } catch (e) {
      toast(errText(e), "err");
    }
  }, [toast]);
  useEffect(() => {
    void load();
  }, [load]);

  const accName = (id: number) => accounts.find((a) => a.id === id)?.displayName ?? `#${id}`;

  const toggleActive = async (s: Staff) => {
    if (s.active && !window.confirm(`Khoá tài khoản “${s.displayName}”? Người này sẽ bị đăng xuất ngay. Nhớ bàn giao khách trước.`)) return;
    try {
      await api("PATCH", `/staff/${s.id}`, { active: !s.active });
      await load();
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h2 className="page-title">
            <NavIcon name="staff" />
            Nhân viên & phân quyền
          </h2>
          <p className="muted">
            Mỗi nhân viên được cấp từng số Zalo với quyền riêng. Nhân viên luôn thấy khách <b>mình phụ trách</b>; khách chưa phân công chỉ hiện với ai bật “Thấy khách
            chưa phân công”.
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>
          + Thêm nhân viên
        </button>
      </header>

      <table className="table card">
        <thead>
          <tr>
            <th>Nhân viên</th>
            <th>Số Zalo được dùng</th>
            <th>Đang phụ trách</th>
            <th>Trạng thái</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {staff.map((s) => (
            <tr key={s.id} className={s.active ? "" : "inactive"}>
              <td>
                <div className="row gap">
                  <Avatar name={s.displayName} />
                  <div>
                    <b>{s.displayName}</b> {s.role === "admin" && <span className="tag tag-admin">Quản trị</span>}
                    <div className="muted small">{s.username}</div>
                  </div>
                </div>
              </td>
              <td>
                {s.role === "admin" ? (
                  <span className="muted small">Toàn quyền mọi số</span>
                ) : s.access.length === 0 ? (
                  <span className="muted small">Chưa cấp số nào</span>
                ) : (
                  <div className="acc-perm-list">
                    {s.access.map((a) => (
                      <span key={a.zaloAccountId} className="tag tag-acc" title={PERMS.filter((p) => a[p.key]).map((p) => p.label).join(", ") || "Không có quyền thêm"}>
                        {accName(a.zaloAccountId)}
                        {a.canViewUnassigned && " · nhận khách mới"}
                        {!a.canSend && " · chỉ xem"}
                      </span>
                    ))}
                  </div>
                )}
              </td>
              <td>{s.assignedCount} khách</td>
              <td>{s.active ? <span className="ok">Hoạt động</span> : <span className="warn">Đã khoá</span>}</td>
              <td className="actions">
                {s.role !== "admin" && (
                  <button className="btn btn-sm" onClick={() => setEditing(s)}>
                    Phân quyền
                  </button>
                )}
                {s.assignedCount > 0 && (
                  <button className="btn btn-sm" onClick={() => setHandover(s)}>
                    Bàn giao khách
                  </button>
                )}
                <button className="btn btn-sm" onClick={() => setResetting(s)}>
                  Đổi mật khẩu
                </button>
                {s.id !== me.id && (
                  <button className={`btn btn-sm ${s.active ? "btn-danger" : ""}`} onClick={() => toggleActive(s)}>
                    {s.active ? "Khoá" : "Mở khoá"}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {creating && <CreateStaffDialog onClose={() => setCreating(false)} onDone={load} />}
      {editing && <AccessDialog staff={editing} accounts={accounts} onClose={() => setEditing(null)} onDone={load} />}
      {handover && <HandoverDialog from={handover} staff={staff} accounts={accounts} onClose={() => setHandover(null)} onDone={load} />}
      {resetting && <ResetPasswordDialog staff={resetting} onClose={() => setResetting(null)} />}
    </div>
  );
}

function CreateStaffDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ username: "", displayName: "", password: "", role: "staff" });
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("POST", "/staff", f);
      toast(`Đã tạo ${f.displayName}. Tiếp theo: bấm “Phân quyền” để cấp số Zalo.`);
      onDone();
      onClose();
    } catch (err) {
      setError(errText(err));
    }
  };
  return (
    <Modal title="Thêm nhân viên" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          Tên hiển thị
          <input value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} placeholder="VD: Lan – Sale chi nhánh 1" required autoFocus />
        </label>
        <label>
          Tên đăng nhập
          <input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} placeholder="lan.sale" pattern="[a-zA-Z0-9._\-]{3,64}" required />
        </label>
        <label>
          Mật khẩu ban đầu
          <input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} minLength={8} required autoComplete="new-password" />
        </label>
        <label>
          Vai trò
          <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
            <option value="staff">Nhân viên</option>
            <option value="admin">Quản trị viên (toàn quyền)</option>
          </select>
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-primary">Tạo</button>
        </div>
      </form>
    </Modal>
  );
}

function AccessDialog({ staff, accounts, onClose, onDone }: { staff: Staff; accounts: ZaloAccount[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<Record<number, AccountAccess | null>>(() =>
    Object.fromEntries(accounts.map((a) => [a.id, staff.access.find((x) => x.zaloAccountId === a.id) ?? null])),
  );
  const [saving, setSaving] = useState(false);

  const set = (id: number, v: AccountAccess | null) => setRows((r) => ({ ...r, [id]: v }));

  const save = async () => {
    setSaving(true);
    try {
      const list = Object.entries(rows)
        .filter(([, v]) => v)
        .map(([id, v]) => ({ zaloAccountId: Number(id), ...v! }));
      await api("PUT", `/staff/${staff.id}/access`, { accounts: list });
      toast("Đã lưu phân quyền");
      onDone();
      onClose();
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`Phân quyền – ${staff.displayName}`} onClose={onClose} width={760}>
      {accounts.length === 0 ? (
        <p className="muted">Chưa có số Zalo nào được liên kết.</p>
      ) : (
        <div className="access-grid">
          {accounts.map((a) => {
            const v = rows[a.id];
            return (
              <div key={a.id} className={`access-card ${v ? "on" : ""}`}>
                <label className="access-head">
                  <input type="checkbox" checked={!!v} onChange={(e) => set(a.id, e.target.checked ? PRESETS[0]!.value : null)} />
                  <Avatar name={a.displayName} src={a.avatar} size={28} />
                  <b>{a.displayName}</b>
                </label>
                {v && (
                  <>
                    <div className="presets">
                      {PRESETS.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          className={`chip ${PERMS.every((k) => p.value[k.key] === v[k.key]) ? "on" : ""}`}
                          onClick={() => set(a.id, p.value)}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                    {PERMS.map((p) => (
                      <label key={p.key} className="perm" title={p.hint}>
                        <input type="checkbox" checked={v[p.key]} onChange={(e) => set(a.id, { ...v, [p.key]: e.target.checked })} />
                        <span>
                          {p.label}
                          <small className="muted">{p.hint}</small>
                        </span>
                      </label>
                    ))}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
      <div className="form-actions">
        <span className="muted small">Lưu xong, nhân viên được tải lại danh sách theo quyền mới ngay.</span>
        <button className="btn" onClick={onClose}>
          Huỷ
        </button>
        <button className="btn btn-primary" onClick={save} disabled={saving}>
          Lưu
        </button>
      </div>
    </Modal>
  );
}

function HandoverDialog({
  from,
  staff,
  accounts,
  onClose,
  onDone,
}: {
  from: Staff;
  staff: Staff[];
  accounts: ZaloAccount[];
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const candidates = staff.filter((s) => s.id !== from.id && s.active);
  const [toId, setToId] = useState<number>(candidates[0]?.id ?? 0);
  const [accountId, setAccountId] = useState<number | "">("");
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    try {
      const r = await api<{ moved: number }>("POST", `/staff/${from.id}/handover`, { toUserId: toId, zaloAccountId: accountId === "" ? null : accountId });
      toast(`Đã chuyển ${r.moved} khách`);
      onDone();
      onClose();
    } catch (e) {
      setError(errText(e));
    }
  };

  return (
    <Modal title={`Bàn giao khách của ${from.displayName}`} onClose={onClose}>
      <div className="form">
        <p className="muted">
          Chuyển toàn bộ <b>{from.assignedCount}</b> khách {from.displayName} đang phụ trách sang người khác. Lịch sử phân công được ghi lại.
        </p>
        <label>
          Chuyển cho
          <select value={toId} onChange={(e) => setToId(Number(e.target.value))}>
            {candidates.map((s) => (
              <option key={s.id} value={s.id}>
                {s.displayName} {s.role === "admin" ? "(Quản trị)" : ""}
              </option>
            ))}
          </select>
        </label>
        <label>
          Chỉ khách trên số Zalo
          <select value={accountId} onChange={(e) => setAccountId(e.target.value === "" ? "" : Number(e.target.value))}>
            <option value="">Tất cả các số</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.displayName}
              </option>
            ))}
          </select>
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={!toId}>
            Bàn giao
          </button>
        </div>
      </div>
    </Modal>
  );
}

function ResetPasswordDialog({ staff, onClose }: { staff: Staff; onClose: () => void }) {
  const toast = useToast();
  const [pw, setPw] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("PATCH", `/staff/${staff.id}`, { password: pw });
      toast("Đã đổi mật khẩu. Người dùng sẽ phải đăng nhập lại.");
      onClose();
    } catch (err) {
      setError(errText(err));
    }
  };
  return (
    <Modal title={`Đổi mật khẩu – ${staff.displayName}`} onClose={onClose} width={420}>
      <form className="form" onSubmit={submit}>
        <label>
          Mật khẩu mới
          <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} minLength={8} required autoFocus autoComplete="new-password" />
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-primary">Lưu</button>
        </div>
      </form>
    </Modal>
  );
}

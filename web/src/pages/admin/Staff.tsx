import { useCallback, useEffect, useState, type FormEvent } from "react";
import { NavIcon } from "../../components/icons.tsx";
import { api, fmtDateTime, type AccountAccess, type Department, type Staff, type User, type ZaloAccount } from "../../api.ts";
import { Avatar, errText, Modal, useToast } from "../../components/ui.tsx";
import {
  ActivityDialog,
  AssignDepartmentsDialog,
  AssignPositionDialog,
  PermissionsTab,
  PositionsTab,
  RoleDialog,
  SecurityDialog,
  StaffDetail,
  StaffMenu,
  type PermissionDef,
  type Position,
  type StaffAction,
} from "./StaffManage.tsx";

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

type AccessList = (AccountAccess & { zaloAccountId: number })[];

/** Tóm tắt quyền trên một số Zalo (cho thẻ trong bảng). */
const accessSummary = (a: AccountAccess) => PERMS.filter((p) => a[p.key]).map((p) => p.label).join(", ") || "Không có quyền thêm";

export function StaffPage({ me }: { me: User }) {
  const toast = useToast();
  const [tab, setTab] = useState<"staff" | "departments" | "positions" | "permissions">("staff");
  const [positions, setPositions] = useState<Position[]>([]);
  const [catalog, setCatalog] = useState<PermissionDef[]>([]);
  const [posFilter, setPosFilter] = useState<number | "" | "none">("");
  /** Hộp thoại đang mở cho một nhân viên (id để luôn lấy dữ liệu mới nhất sau khi tải lại). */
  const [dlg, setDlg] = useState<{ kind: StaffAction; id: number } | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [accounts, setAccounts] = useState<ZaloAccount[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [deptFilter, setDeptFilter] = useState<number | "" | "none">("");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Staff | null>(null);
  const [editingInfo, setEditingInfo] = useState<Staff | null>(null);
  const [handover, setHandover] = useState<Staff | null>(null);
  const [transfer, setTransfer] = useState<Staff | null>(null);
  const [q, setQ] = useState("");
  const [resetting, setResetting] = useState<Staff | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, a, d, p, c] = await Promise.all([
        api<Staff[]>("GET", "/staff"),
        api<ZaloAccount[]>("GET", "/zalo-accounts"),
        api<Department[]>("GET", "/departments"),
        api<Position[]>("GET", "/positions"),
        api<PermissionDef[]>("GET", "/permissions"),
      ]);
      setCatalog(c);
      setStaff(s);
      setAccounts(a);
      setDepartments(d);
      setPositions(p);
    } catch (e) {
      toast(errText(e), "err");
    }
  }, [toast]);
  useEffect(() => {
    void load();
  }, [load]);

  const accName = (id: number) => accounts.find((a) => a.id === id)?.displayName ?? `#${id}`;
  const term = q.trim().toLowerCase();
  const shown = staff
    .filter(
      (s) =>
        !term ||
        s.displayName.toLowerCase().includes(term) ||
        s.username.toLowerCase().includes(term) ||
        (s.staffCode ?? "").toLowerCase().includes(term) ||
        (s.phone ?? "").includes(term),
    )
    .filter((s) =>
      deptFilter === "" ? true : deptFilter === "none" ? s.role !== "admin" && s.departments.length === 0 : s.departments.some((d) => d.id === deptFilter),
    )
    .filter((s) => (posFilter === "" ? true : posFilter === "none" ? !s.position : s.position?.id === posFilter));

  const toggleActive = async (s: Staff) => {
    if (s.active && !window.confirm(`Vô hiệu hoá tài khoản “${s.displayName}”? Người này bị đăng xuất ngay và không đăng nhập được nữa (vẫn giữ lịch sử). Nhớ bàn giao khách trước.`)) return;
    try {
      await api("PATCH", `/staff/${s.id}`, { active: !s.active });
      toast(s.active ? `Đã vô hiệu hoá ${s.displayName}` : `Đã kích hoạt lại ${s.displayName}`);
      await load();
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  const remove = async (s: Staff) => {
    if (!window.confirm(`Xoá hẳn nhân viên “${s.displayName}”? Chỉ xoá được người chưa có lịch sử làm việc; người đã làm việc thì hãy dùng Vô hiệu hoá.`)) return;
    try {
      await api("DELETE", `/staff/${s.id}`);
      toast(`Đã xoá ${s.displayName}`);
      await load();
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  const byId = (id: number) => staff.find((x) => x.id === id) ?? null;
  const act = (s: Staff, a: StaffAction) => {
    if (a === "view") return setDetailId(s.id);
    if (a === "edit") return setEditingInfo(s);
    if (a === "access") return setEditing(s);
    if (a === "handover") return setHandover(s);
    if (a === "transfer") return setTransfer(s);
    if (a === "password") return setResetting(s);
    if (a === "toggle") return void toggleActive(s);
    if (a === "delete") return void remove(s).then(() => setDetailId((d) => (d === s.id ? null : d)));
    setDlg({ kind: a, id: s.id });
  };
  const dlgStaff = dlg ? byId(dlg.id) : null;
  const detail = detailId !== null ? byId(detailId) : null;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h2 className="page-title">
            <NavIcon name="staff" />
            Nhân viên & phân quyền
          </h2>
          <p className="muted">
            <b>Chức vụ</b> quyết định được dùng trang quản lý nào. <b>Phòng ban</b> (và quyền cấp riêng) quyết định được dùng số Zalo nào, thấy khách nào. Nhân viên luôn
            thấy khách <b>mình phụ trách</b>; khách chưa phân công chỉ hiện với ai có “Thấy khách chưa phân công”.
          </p>
        </div>
        {tab === "staff" && (
          <button className="btn btn-primary" onClick={() => setCreating(true)}>
            + Thêm nhân viên
          </button>
        )}
      </header>

      <div className="page-tabs" role="tablist" aria-label="Quản lý nhân sự">
        {(
          [
            ["staff", "Nhân viên", staff.length],
            ["departments", "Phòng ban", departments.length],
            ["positions", "Chức vụ", positions.length],
            ["permissions", "Quyền truy cập", null],
          ] as const
        ).map(([id, label, count]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={`page-tab ${tab === id ? "on" : ""}`} onClick={() => setTab(id)}>
            {label}
            {count !== null && <span className="page-tab-count">{count}</span>}
          </button>
        ))}
      </div>

      {tab === "positions" && <PositionsTab positions={positions} catalog={catalog} staff={staff} me={me} onChanged={load} />}
      {tab === "permissions" && <PermissionsTab catalog={catalog} positions={positions} onManage={() => setTab("positions")} />}
      {tab === "departments" && <DepartmentsTab departments={departments} staff={staff} accounts={accounts} onChanged={load} />}

      {tab === "staff" && (
        <div className="dept-filter">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Tìm theo tên, mã nhân viên, tên đăng nhập, SĐT"
            aria-label="Tìm nhân viên"
          />
          {positions.length > 0 && (
            <label className="row gap">
              <span className="muted small">Chức vụ</span>
              <select value={posFilter} onChange={(e) => setPosFilter(e.target.value === "" || e.target.value === "none" ? e.target.value : Number(e.target.value))}>
                <option value="">Tất cả</option>
                {positions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                <option value="none">Chưa có chức vụ</option>
              </select>
            </label>
          )}
          {departments.length > 0 && (
          <label className="row gap">
            <span className="muted small">Phòng ban</span>
            <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value === "" || e.target.value === "none" ? e.target.value : Number(e.target.value))}>
              <option value="">Tất cả</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
              <option value="none">Chưa thuộc phòng ban nào</option>
            </select>
          </label>
          )}
          <span className="muted small">{shown.length} người</span>
        </div>
      )}

      {tab === "staff" && (
      <table className="table card">
        <thead>
          <tr>
            <th>Nhân viên</th>
            <th>Chức vụ</th>
            <th>Phòng ban</th>
            <th>Số Zalo được dùng</th>
            <th>Đang phụ trách</th>
            <th>Trạng thái</th>
            <th>Đăng nhập gần nhất</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shown.map((s) => (
            <tr key={s.id} className={s.active ? "" : "inactive"}>
              <td>
                <div className="row gap">
                  <Avatar name={s.displayName} />
                  <div>
                    <button type="button" className="staff-name" onClick={() => setDetailId(s.id)}>
                      {s.displayName}
                    </button>{" "}
                    {s.role === "admin" && <span className="tag tag-admin">Quản trị</span>}
                    <div className="muted small">
                      {s.staffCode && <><span className="staff-code">{s.staffCode}</span> · </>}
                      {s.username}
                      {s.phone && ` · ${s.phone}`}
                    </div>
                    {s.note && <div className="muted small staff-note">{s.note}</div>}
                  </div>
                </div>
              </td>
              <td>{s.position ? <span className="tag tag-pos">{s.position.name}</span> : <span className="muted small">—</span>}</td>
              <td>
                {s.departments.length ? (
                  <div className="acc-perm-list">
                    {s.departments.map((d) => (
                      <span key={d.id} className="tag tag-dept">
                        {d.name}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="muted small">—</span>
                )}
              </td>
              <td>
                {s.role === "admin" ? (
                  <span className="muted small">Toàn quyền mọi số</span>
                ) : s.access.length === 0 ? (
                  <span className="muted small">Chưa cấp số nào</span>
                ) : (
                  <div className="acc-perm-list">
                    {s.access.map((a) => (
                      <span key={a.zaloAccountId} className="tag tag-acc" title={accessSummary(a)}>
                        {accName(a.zaloAccountId)}
                        {a.canViewUnassigned && " · nhận khách mới"}
                        {!a.canSend && " · chỉ xem"}
                      </span>
                    ))}
                  </div>
                )}
              </td>
              <td>{s.assignedCount} khách</td>
              <td>{s.active ? <span className="ok">Hoạt động</span> : <span className="warn">Vô hiệu hoá</span>}</td>
              <td className="muted small">{s.lastLoginAt ? fmtDateTime(s.lastLoginAt) : "Chưa đăng nhập"}</td>
              <td className="actions">
                <StaffMenu staff={s} me={me} onAction={(a) => act(s, a)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      )}

      {creating && <StaffFormDialog staff={null} me={me} onClose={() => setCreating(false)} onDone={load} />}
      {editingInfo && <StaffFormDialog staff={editingInfo} me={me} onClose={() => setEditingInfo(null)} onDone={load} />}
      {editing && <AccessDialog staff={editing} accounts={accounts} departments={departments} onClose={() => setEditing(null)} onDone={load} />}
      {transfer && <TransferCustomersDialog from={transfer} staff={staff} onClose={() => setTransfer(null)} onDone={load} />}
      {handover && <HandoverDialog from={handover} staff={staff} accounts={accounts} onClose={() => setHandover(null)} onDone={load} />}
      {resetting && <ResetPasswordDialog staff={resetting} onClose={() => setResetting(null)} onDone={load} />}
      {detail && <StaffDetail staff={detail} me={me} accounts={accounts} positions={positions} onClose={() => setDetailId(null)} onAction={(a) => act(detail, a)} />}
      {dlg?.kind === "role" && dlgStaff && <RoleDialog staff={dlgStaff} onClose={() => setDlg(null)} onDone={load} />}
      {dlg?.kind === "position" && dlgStaff && (
        <AssignPositionDialog
          staff={dlgStaff}
          positions={positions}
          onClose={() => setDlg(null)}
          onDone={load}
          onManage={() => {
            setDlg(null);
            setDetailId(null);
            setTab("positions");
          }}
        />
      )}
      {dlg?.kind === "departments" && dlgStaff && <AssignDepartmentsDialog staff={dlgStaff} departments={departments} onClose={() => setDlg(null)} onDone={load} />}
      {dlg?.kind === "security" && dlgStaff && (
        <SecurityDialog
          staff={dlgStaff}
          me={me}
          onClose={() => setDlg(null)}
          onDone={load}
          onResetPassword={() => setResetting(dlgStaff)}
          onToggle={() => void toggleActive(dlgStaff)}
          onActivity={() => setDlg({ kind: "activity", id: dlgStaff.id })}
        />
      )}
      {dlg?.kind === "activity" && dlgStaff && <ActivityDialog staff={dlgStaff} onClose={() => setDlg(null)} />}
    </div>
  );
}

/** Thêm mới (staff = null) hoặc sửa thông tin một nhân viên. */
function StaffFormDialog({ staff, me, onClose, onDone }: { staff: Staff | null; me: User; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    username: staff?.username ?? "",
    displayName: staff?.displayName ?? "",
    password: "",
    role: staff?.role ?? "staff",
    phone: staff?.phone ?? "",
    email: staff?.email ?? "",
    note: staff?.note ?? "",
    positionId: staff?.position?.id ?? null,
    staffCode: staff?.staffCode ?? "",
  });
  const [positions, setPositions] = useState<Position[]>([]);
  useEffect(() => {
    api<Position[]>("GET", "/positions").then(setPositions, () => {});
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const isMe = staff?.id === me.id;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (staff) {
        const { password: _, ...rest } = f;
        await api("PATCH", `/staff/${staff.id}`, isMe ? { ...rest, role: undefined } : rest);
        toast(`Đã lưu thông tin ${f.displayName}`);
      } else {
        await api("POST", "/staff", f);
        toast(`Đã tạo ${f.displayName}. Tiếp theo: ở menu ⋯ chọn “Gán phòng ban” hoặc “Phân quyền số Zalo”.`);
      }
      onDone();
      onClose();
    } catch (err) {
      setError(errText(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={staff ? `Sửa thông tin – ${staff.displayName}` : "Thêm nhân viên"} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          Tên hiển thị
          <input value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} placeholder="VD: Lan – Sale chi nhánh 1" required autoFocus />
        </label>
        <label>
          Mã nhân viên <span className="muted small">(tuỳ chọn)</span>
          <input value={f.staffCode} onChange={(e) => setF({ ...f, staffCode: e.target.value })} placeholder="VD: NV001" pattern="[a-zA-Z0-9._\-]{1,32}" maxLength={32} />
          <span className="muted small">Không trùng trong đơn vị. Dùng để tìm nhanh và giữ nguyên khi chuyển cơ sở.</span>
        </label>
        <label>
          Tên đăng nhập
          <input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} placeholder="lan.sale" pattern="[a-zA-Z0-9._\-]{3,64}" required />
          {staff && <span className="muted small">Đổi tên đăng nhập thì lần sau người này đăng nhập bằng tên mới.</span>}
        </label>
        {!staff && (
          <label>
            Mật khẩu ban đầu
            <input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} minLength={8} required autoComplete="new-password" />
          </label>
        )}
        <label>
          Vai trò
          <select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Staff["role"] })} disabled={isMe}>
            <option value="staff">Nhân viên</option>
            <option value="admin">Quản trị viên (toàn quyền)</option>
          </select>
        </label>
        {positions.length > 0 && (
          <label>
            Chức vụ
            <select value={f.positionId ?? ""} onChange={(e) => setF({ ...f, positionId: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Chưa có chức vụ</option>
              {positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="form-row">
          <label>
            Số điện thoại
            <input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="0901234567" inputMode="tel" />
          </label>
          <label>
            Email
            <input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="lan@congty.vn" />
          </label>
        </div>
        <label>
          Ghi chú
          <textarea rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="VD: ca sáng, chi nhánh Quận 1" maxLength={500} />
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-primary" disabled={saving}>
            {staff ? "Lưu" : "Tạo"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

type AccessRows = Record<number, AccountAccess | null>;

const toRows = (accounts: ZaloAccount[], list: AccessList): AccessRows =>
  Object.fromEntries(
    accounts.map((a) => {
      const x = list.find((y) => y.zaloAccountId === a.id);
      if (!x) return [a.id, null];
      const { zaloAccountId: _, ...v } = x;
      return [a.id, v];
    }),
  );

const fromRows = (rows: AccessRows) =>
  Object.entries(rows)
    .filter(([, v]) => v)
    .map(([id, v]) => ({ zaloAccountId: Number(id), ...v! }));

/**
 * Chọn quyền theo từng số Zalo (dùng cho quyền riêng của nhân viên và quyền của phòng ban).
 * `inherited`: quyền đã có sẵn từ phòng ban (chỉ để hiển thị), theo số Zalo.
 */
function AccessEditor({
  accounts,
  rows,
  onChange,
  inherited,
}: {
  accounts: ZaloAccount[];
  rows: AccessRows;
  onChange: (id: number, v: AccountAccess | null) => void;
  inherited?: Record<number, { from: string[]; perms: AccountAccess }>;
}) {
  if (accounts.length === 0) return <p className="muted">Chưa có số Zalo nào được liên kết.</p>;
  return (
    <div className="access-grid">
      {accounts.map((a) => {
        const v = rows[a.id];
        const inh = inherited?.[a.id];
        return (
          <div key={a.id} className={`access-card ${v ? "on" : ""}`}>
            <label className="access-head">
              <input type="checkbox" checked={!!v} onChange={(e) => onChange(a.id, e.target.checked ? PRESETS[0]!.value : null)} />
              <Avatar name={a.displayName} src={a.avatar} size={28} />
              <b>{a.displayName}</b>
            </label>
            {inh && (
              <div className="access-inherited">
                Từ phòng ban <b>{inh.from.join(", ")}</b>: {accessSummary(inh.perms)}
              </div>
            )}
            {v && (
              <>
                <div className="presets">
                  {PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      className={`chip ${PERMS.every((k) => p.value[k.key] === v[k.key]) ? "on" : ""}`}
                      onClick={() => onChange(a.id, p.value)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                {PERMS.map((p) => (
                  <label key={p.key} className="perm" title={p.hint}>
                    <input type="checkbox" checked={v[p.key]} onChange={(e) => onChange(a.id, { ...v, [p.key]: e.target.checked })} />
                    <span>
                      {p.label}
                      {inh?.perms[p.key] && !v[p.key] && <em className="inherit-note"> · đã có từ phòng ban</em>}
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
  );
}

/** Gộp quyền của các phòng ban đã chọn, theo số Zalo. */
function inheritedFrom(departments: Department[], ids: number[]) {
  const out: Record<number, { from: string[]; perms: AccountAccess }> = {};
  for (const d of departments) {
    if (!ids.includes(d.id)) continue;
    for (const { zaloAccountId, ...p } of d.access) {
      const cur = out[zaloAccountId];
      if (!cur) out[zaloAccountId] = { from: [d.name], perms: { ...p } };
      else {
        cur.from.push(d.name);
        for (const k of PERMS) cur.perms[k.key] ||= p[k.key];
      }
    }
  }
  return out;
}

function AccessDialog({
  staff,
  accounts,
  departments,
  onClose,
  onDone,
}: {
  staff: Staff;
  accounts: ZaloAccount[];
  departments: Department[];
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [rows, setRows] = useState<AccessRows>(() => toRows(accounts, staff.directAccess));
  const [deptIds, setDeptIds] = useState<number[]>(() => staff.departments.map((d) => d.id));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const sameDepts = deptIds.length === staff.departments.length && staff.departments.every((d) => deptIds.includes(d.id));
      if (!sameDepts) await api("PUT", `/staff/${staff.id}/departments`, { departmentIds: deptIds });
      await api("PUT", `/staff/${staff.id}/access`, { accounts: fromRows(rows) });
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
      <fieldset className="form-group dept-pick">
        <legend>Phòng ban</legend>
        {departments.length === 0 ? (
          <p className="muted small">Chưa có phòng ban. Tạo ở tab “Phòng ban” để cấp quyền cho cả nhóm cùng lúc.</p>
        ) : (
          <div className="presets">
            {departments.map((d) => {
              const on = deptIds.includes(d.id);
              return (
                <button key={d.id} type="button" className={`chip ${on ? "on" : ""}`} onClick={() => setDeptIds((x) => (on ? x.filter((y) => y !== d.id) : [...x, d.id]))}>
                  {on ? "✓ " : ""}
                  {d.name}
                </button>
              );
            })}
          </div>
        )}
      </fieldset>
      <h4 className="access-section-title">Quyền riêng (cộng thêm với quyền phòng ban)</h4>
      <AccessEditor accounts={accounts} rows={rows} onChange={(id, v) => setRows((r) => ({ ...r, [id]: v }))} inherited={inheritedFrom(departments, deptIds)} />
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

// ---------------------------------------------------------------- Phòng ban

function DepartmentsTab({ departments, staff, accounts, onChanged }: { departments: Department[]; staff: Staff[]; accounts: ZaloAccount[]; onChanged: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState<Department | "new" | null>(null);
  const [access, setAccess] = useState<Department | null>(null);
  const [members, setMembers] = useState<Department | null>(null);
  const accName = (id: number) => accounts.find((a) => a.id === id)?.displayName ?? `#${id}`;
  const staffName = (id: number) => staff.find((s) => s.id === id)?.displayName ?? `#${id}`;

  const remove = async (d: Department) => {
    if (!window.confirm(`Xoá phòng ban “${d.name}”? ${d.memberIds.length} thành viên sẽ mất các quyền nhận từ phòng ban này (quyền riêng vẫn giữ).`)) return;
    try {
      await api("DELETE", `/departments/${d.id}`);
      toast("Đã xoá phòng ban");
      onChanged();
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  return (
    <>
      <div className="dept-head">
        <p className="muted small">
          Tạo phòng ban theo cách cửa hàng bạn tổ chức (VD Lễ tân, Sale chi nhánh 1, Kỹ thuật viên, Thu ngân). Cấp quyền theo số Zalo cho phòng ban một lần, mọi thành viên
          được hưởng ngay; thêm người mới chỉ cần đưa vào phòng ban.
        </p>
        <button className="btn btn-primary" onClick={() => setForm("new")}>
          + Thêm phòng ban
        </button>
      </div>
      {departments.length === 0 ? (
        <div className="card empty-state muted">Chưa có phòng ban nào.</div>
      ) : (
        <table className="table card">
          <thead>
            <tr>
              <th>Phòng ban</th>
              <th>Thành viên</th>
              <th>Quyền theo số Zalo</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {departments.map((d) => (
              <tr key={d.id}>
                <td>
                  <b>{d.name}</b>
                  {d.description && <div className="muted small">{d.description}</div>}
                </td>
                <td>
                  {d.memberIds.length === 0 ? (
                    <span className="muted small">Chưa có ai</span>
                  ) : (
                    <span className="small">
                      {d.memberIds.slice(0, 4).map(staffName).join(", ")}
                      {d.memberIds.length > 4 && <span className="muted"> +{d.memberIds.length - 4}</span>}
                    </span>
                  )}
                </td>
                <td>
                  {d.access.length === 0 ? (
                    <span className="muted small">Chưa cấp số nào</span>
                  ) : (
                    <div className="acc-perm-list">
                      {d.access.map((a) => (
                        <span key={a.zaloAccountId} className="tag tag-acc" title={accessSummary(a)}>
                          {accName(a.zaloAccountId)}
                          {a.canViewUnassigned && " · nhận khách mới"}
                          {!a.canSend && " · chỉ xem"}
                        </span>
                      ))}
                    </div>
                  )}
                </td>
                <td className="actions">
                  <button className="btn btn-sm" onClick={() => setMembers(d)}>
                    Thành viên
                  </button>
                  <button className="btn btn-sm" onClick={() => setAccess(d)}>
                    Phân quyền
                  </button>
                  <button className="btn btn-sm" onClick={() => setForm(d)}>
                    Sửa
                  </button>
                  <button className="btn btn-sm btn-danger" onClick={() => remove(d)}>
                    Xoá
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {form && <DepartmentFormDialog dept={form === "new" ? null : form} onClose={() => setForm(null)} onDone={onChanged} />}
      {access && <DepartmentAccessDialog dept={access} accounts={accounts} onClose={() => setAccess(null)} onDone={onChanged} />}
      {members && <DepartmentMembersDialog dept={members} staff={staff} onClose={() => setMembers(null)} onDone={onChanged} />}
    </>
  );
}

function DepartmentFormDialog({ dept, onClose, onDone }: { dept: Department | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: dept?.name ?? "", description: dept?.description ?? "" });
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      if (dept) await api("PATCH", `/departments/${dept.id}`, f);
      else await api("POST", "/departments", f);
      toast(dept ? "Đã lưu phòng ban" : `Đã tạo phòng ban ${f.name}. Tiếp theo: Phân quyền và thêm thành viên.`);
      onDone();
      onClose();
    } catch (err) {
      setError(errText(err));
    }
  };
  return (
    <Modal title={dept ? `Sửa phòng ban – ${dept.name}` : "Thêm phòng ban"} onClose={onClose} width={460}>
      <form className="form" onSubmit={submit}>
        <label>
          Tên phòng ban
          <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="VD: Lễ tân chi nhánh 1" maxLength={80} required autoFocus />
        </label>
        <label>
          Mô tả <small className="muted">(không bắt buộc)</small>
          <input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="VD: Nhận khách mới, chia khách cho KTV" maxLength={300} />
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-primary">{dept ? "Lưu" : "Tạo"}</button>
        </div>
      </form>
    </Modal>
  );
}

function DepartmentAccessDialog({ dept, accounts, onClose, onDone }: { dept: Department; accounts: ZaloAccount[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<AccessRows>(() => toRows(accounts, dept.access));
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await api("PUT", `/departments/${dept.id}/access`, { accounts: fromRows(rows) });
      toast(`Đã lưu quyền phòng ban (${dept.memberIds.length} thành viên được cập nhật)`);
      onDone();
      onClose();
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={`Phân quyền phòng ban – ${dept.name}`} onClose={onClose} width={760}>
      <p className="muted small">Mọi thành viên của phòng ban nhận các quyền này, cộng thêm quyền riêng của từng người.</p>
      <AccessEditor accounts={accounts} rows={rows} onChange={(id, v) => setRows((r) => ({ ...r, [id]: v }))} />
      <div className="form-actions">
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

function DepartmentMembersDialog({ dept, staff, onClose, onDone }: { dept: Department; staff: Staff[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [ids, setIds] = useState<number[]>(dept.memberIds);
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState(false);
  // Quản trị viên đã có toàn quyền nên không cần vào phòng ban
  const people = staff.filter((s) => s.role !== "admin" && (s.active || ids.includes(s.id)));
  const term = q.trim().toLowerCase();
  const list = term ? people.filter((s) => s.displayName.toLowerCase().includes(term) || s.username.toLowerCase().includes(term)) : people;
  const save = async () => {
    setSaving(true);
    try {
      await api("PUT", `/departments/${dept.id}/members`, { userIds: ids });
      toast("Đã lưu thành viên");
      onDone();
      onClose();
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={`Thành viên – ${dept.name}`} onClose={onClose} width={520}>
      <div className="form">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm theo tên hoặc tên đăng nhập" />
        <div className="member-list">
          {list.length === 0 && <p className="muted small">Không có nhân viên phù hợp.</p>}
          {list.map((s) => (
            <label key={s.id} className="member-row">
              <input type="checkbox" checked={ids.includes(s.id)} onChange={(e) => setIds((x) => (e.target.checked ? [...x, s.id] : x.filter((y) => y !== s.id)))} />
              <Avatar name={s.displayName} size={28} />
              <span>
                <b>{s.displayName}</b>
                <small className="muted"> {s.username}</small>
                {s.departments.some((d) => d.id !== dept.id) && (
                  <small className="muted"> · {s.departments.filter((d) => d.id !== dept.id).map((d) => d.name).join(", ")}</small>
                )}
              </span>
            </label>
          ))}
        </div>
        <div className="form-actions">
          <span className="muted small">Đã chọn {ids.length} người</span>
          <button className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>
            Lưu
          </button>
        </div>
      </div>
    </Modal>
  );
}

type HeldCustomer = {
  id: number;
  name: string;
  avatar: string | null;
  isGroup: boolean;
  lastMessageAt: number | null;
  assignedAt: number;
  zaloAccount: { id: number; name: string };
};

/** Chuyển MỘT HOẶC VÀI khách (chọn từng khách) từ nhân viên này sang người khác. */
function TransferCustomersDialog({ from, staff, onClose, onDone }: { from: Staff; staff: Staff[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [items, setItems] = useState<HeldCustomer[] | null>(null);
  const [ids, setIds] = useState<number[]>([]);
  const [q, setQ] = useState("");
  const [toId, setToId] = useState<number>(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<HeldCustomer[]>("GET", `/staff/${from.id}/customers`).then(setItems, (e) => setError(errText(e)));
  }, [from.id]);

  const candidates = staff.filter((s) => s.id !== from.id && s.active);
  const chosen = (items ?? []).filter((c) => ids.includes(c.id));
  /** Số Zalo của các khách đã chọn mà người nhận chưa được cấp quyền (quản trị viên luôn đủ quyền). */
  const missingFor = (s: Staff) => {
    if (s.role === "admin") return [];
    const have = new Set(s.access.map((a) => a.zaloAccountId));
    return [...new Map(chosen.filter((c) => !have.has(c.zaloAccount.id)).map((c) => [c.zaloAccount.id, c.zaloAccount.name])).values()];
  };
  const to = candidates.find((s) => s.id === toId);
  const missing = to ? missingFor(to) : [];
  const term = q.trim().toLowerCase();
  const list = (items ?? []).filter((c) => !term || c.name.toLowerCase().includes(term) || c.zaloAccount.name.toLowerCase().includes(term));
  const allShown = list.length > 0 && list.every((c) => ids.includes(c.id));

  const submit = async () => {
    setError(null);
    setSaving(true);
    try {
      const r = await api<{ moved: number }>("POST", `/staff/${from.id}/transfer`, { toUserId: toId, conversationIds: ids });
      toast(`Đã chuyển ${r.moved} khách cho ${to?.displayName ?? "người nhận"}`);
      onDone();
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`Chuyển khách của ${from.displayName}`} onClose={onClose} width={560}>
      <div className="form">
        <p className="muted">
          Chọn một hoặc vài khách {from.displayName} đang phụ trách để chuyển sang người khác. Khách không chọn vẫn ở lại. Lịch sử phân công ghi lý do “chuyển khách”.
        </p>
        <div className="row gap">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm theo tên khách hoặc số Zalo" style={{ flex: 1 }} />
          <label className="row gap small">
            <input
              type="checkbox"
              checked={allShown}
              disabled={!list.length}
              onChange={(e) => setIds((x) => (e.target.checked ? [...new Set([...x, ...list.map((c) => c.id)])] : x.filter((y) => !list.some((c) => c.id === y))))}
            />
            Chọn tất cả
          </label>
        </div>
        <div className="member-list">
          {items === null && !error && <p className="muted small">Đang tải…</p>}
          {items !== null && list.length === 0 && <p className="muted small">Không có khách phù hợp.</p>}
          {list.map((c) => (
            <label key={c.id} className="member-row">
              <input type="checkbox" checked={ids.includes(c.id)} onChange={(e) => setIds((x) => (e.target.checked ? [...x, c.id] : x.filter((y) => y !== c.id)))} />
              <Avatar name={c.name} src={c.avatar} size={28} />
              <span>
                <b>{c.name}</b>
                {c.isGroup && <small className="muted"> (nhóm)</small>}
                <small className="muted">
                  {" "}
                  · {c.zaloAccount.name}
                  {c.lastMessageAt ? ` · nhắn gần nhất ${fmtDateTime(c.lastMessageAt)}` : ""}
                </small>
              </span>
            </label>
          ))}
        </div>
        <label>
          Chuyển cho
          <select value={toId} onChange={(e) => setToId(Number(e.target.value))}>
            <option value={0}>— Chọn người nhận —</option>
            {candidates.map((s) => {
              const m = missingFor(s);
              return (
                <option key={s.id} value={s.id}>
                  {s.displayName}
                  {s.staffCode ? ` (${s.staffCode})` : ""}
                  {s.role === "admin" ? " · Quản trị" : ""}
                  {m.length ? " · chưa có quyền số Zalo" : ""}
                </option>
              );
            })}
          </select>
        </label>
        {missing.length > 0 && (
          <div className="form-error">
            {to?.displayName} chưa được cấp quyền vào số Zalo: {missing.join(", ")}. Cấp quyền (Phân quyền số Zalo hoặc phòng ban) trước khi chuyển.
          </div>
        )}
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <span className="muted small">Đã chọn {ids.length} khách</span>
          <button className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={saving || !toId || !ids.length || missing.length > 0}>
            Chuyển {ids.length || ""} khách
          </button>
        </div>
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

function ResetPasswordDialog({ staff, onClose, onDone }: { staff: Staff; onClose: () => void; onDone?: () => void }) {
  const toast = useToast();
  const [pw, setPw] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("PATCH", `/staff/${staff.id}`, { password: pw });
      toast("Đã đặt lại mật khẩu. Người dùng sẽ phải đăng nhập lại.");
      onDone?.();
      onClose();
    } catch (err) {
      setError(errText(err));
    }
  };
  return (
    <Modal title={`Đặt lại mật khẩu – ${staff.displayName}`} onClose={onClose} width={420}>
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

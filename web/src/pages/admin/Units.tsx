import { useCallback, useEffect, useState, type FormEvent } from "react";
import { NavIcon } from "../../components/icons.tsx";
import { api, fmtDate, type Unit, type UnitAdmin, type UnitZaloAccount } from "../../api.ts";
import { Avatar, errText, Modal, StatusDot, useToast } from "../../components/ui.tsx";

/** "Spa Hoa Mai – Q.3" → "spa-hoa-mai-q-3" (gợi ý mã đơn vị). */
function slugify(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "");
}

const CODE_PATTERN = "[a-z0-9][a-z0-9\\-]{1,31}";
const loginLink = (code: string) => `${location.origin}/?don-vi=${encodeURIComponent(code)}`;

export function UnitsPage() {
  const toast = useToast();
  const [units, setUnits] = useState<Unit[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setUnits(await api<Unit[]>("GET", "/admin/units"));
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setLoaded(true);
    }
  }, [toast]);
  useEffect(() => {
    void load();
  }, [load]);

  const toggleActive = async (u: Unit) => {
    if (
      u.active &&
      !window.confirm(`Khoá đơn vị “${u.name}”?\n\nMọi người dùng của đơn vị bị đăng xuất ngay, các số Zalo của đơn vị ngừng kết nối và chăm sóc tự động tạm dừng. Dữ liệu vẫn được giữ.`)
    )
      return;
    try {
      await api("PATCH", `/admin/units/${u.id}`, { active: !u.active });
      toast(u.active ? `Đã khoá ${u.name}` : `Đã mở khoá ${u.name}`);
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
            <NavIcon name="units" />
            Đơn vị
          </h2>
          <p className="muted">
            Mỗi đơn vị là một cửa hàng / chuỗi có nhiều chi nhánh (mỗi chi nhánh một số Zalo). Dữ liệu của các đơn vị <b>tách biệt hoàn toàn</b>: quản trị viên đơn vị chỉ
            thấy và quản lý nhân viên, số Zalo, khách hàng của đơn vị mình.
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>
          + Tạo đơn vị
        </button>
      </header>

      {loaded && units.length === 0 ? (
        <div className="card empty-state">
          <p>
            Chưa có đơn vị nào. Bấm <b>Tạo đơn vị</b> để thêm cửa hàng đầu tiên cùng tài khoản quản trị viên của cửa hàng đó.
          </p>
        </div>
      ) : (
        <table className="table card">
          <thead>
            <tr>
              <th>Đơn vị</th>
              <th>Mã đăng nhập</th>
              <th>Quản trị viên</th>
              <th>Người dùng</th>
              <th>Số Zalo</th>
              <th>Trạng thái</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {units.map((u) => (
              <tr key={u.id} className={u.active ? "" : "inactive"}>
                <td>
                  <b>{u.name}</b>
                  {u.note && <div className="muted small">{u.note}</div>}
                  <div className="muted small">Tạo {fmtDate(u.createdAt)}</div>
                </td>
                <td>
                  <code className="unit-code">{u.code}</code>
                </td>
                <td>{u.adminCount}</td>
                <td>{u.userCount}</td>
                <td>
                  {u.connectedCount}/{u.zaloAccountCount} <span className="muted small">đang kết nối</span>
                </td>
                <td>{u.active ? <span className="ok">Hoạt động</span> : <span className="warn">Đã khoá</span>}</td>
                <td className="actions">
                  <button className="btn btn-sm" onClick={() => setOpenId(u.id)}>
                    Chi tiết & quản trị viên
                  </button>
                  <button className={`btn btn-sm ${u.active ? "btn-danger" : ""}`} onClick={() => toggleActive(u)}>
                    {u.active ? "Khoá" : "Mở khoá"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {creating && <CreateUnitDialog onClose={() => setCreating(false)} onDone={load} />}
      {openId !== null && <UnitDialog id={openId} onClose={() => setOpenId(null)} onChanged={load} />}
    </div>
  );
}

function CreateUnitDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: "", code: "", note: "", adminDisplayName: "", adminUsername: "", adminPassword: "" });
  const [codeTouched, setCodeTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const u = await api<Unit>("POST", "/admin/units", f);
      toast(`Đã tạo ${u.name}. Gửi cho quản trị viên tên đăng nhập và mật khẩu (đăng nhập tự vào đúng đơn vị).`);
      onDone();
      onClose();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Tạo đơn vị" onClose={onClose} width={560}>
      <form className="form" onSubmit={submit}>
        <label>
          Tên đơn vị
          <input
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value, code: codeTouched ? f.code : slugify(e.target.value) })}
            placeholder="VD: Spa Hoa Mai"
            required
            autoFocus
          />
        </label>
        <label>
          Mã đơn vị
          <input
            value={f.code}
            onChange={(e) => {
              setCodeTouched(true);
              setF({ ...f, code: e.target.value.toLowerCase() });
            }}
            placeholder="spa-hoa-mai"
            pattern={CODE_PATTERN}
            title="Chữ thường không dấu, số và gạch ngang, 2–32 ký tự"
            required
          />
          <small className="muted">Chữ thường không dấu, số, gạch ngang. Nhân viên nhập mã này ở màn hình đăng nhập.</small>
        </label>
        <label>
          Ghi chú
          <input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="VD: 3 chi nhánh, liên hệ chị Mai 09xx" />
        </label>
        <fieldset className="form-group">
          <legend>Quản trị viên đầu tiên của đơn vị</legend>
          <label>
            Tên hiển thị
            <input value={f.adminDisplayName} onChange={(e) => setF({ ...f, adminDisplayName: e.target.value })} placeholder="VD: Chị Mai – Chủ shop" required />
          </label>
          <label>
            Tên đăng nhập
            <input
              value={f.adminUsername}
              onChange={(e) => setF({ ...f, adminUsername: e.target.value })}
              placeholder="mai.chu"
              pattern="[a-zA-Z0-9._\-]{3,64}"
              required
              autoComplete="off"
            />
          </label>
          <label>
            Mật khẩu ban đầu
            <input
              type="password"
              value={f.adminPassword}
              onChange={(e) => setF({ ...f, adminPassword: e.target.value })}
              minLength={8}
              required
              autoComplete="new-password"
            />
            <small className="muted">Tối thiểu 8 ký tự. Quản trị viên tự đổi sau khi đăng nhập.</small>
          </label>
        </fieldset>
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "Đang tạo…" : "Tạo đơn vị"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function UnitDialog({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [unit, setUnit] = useState<Unit | null>(null);
  const [f, setF] = useState({ name: "", code: "", note: "" });
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<UnitAdmin | null>(null);
  const [transferring, setTransferring] = useState<UnitZaloAccount | null>(null);
  const [users, setUsers] = useState<UnitUser[]>([]);
  const [userQ, setUserQ] = useState("");
  const [moving, setMoving] = useState<UnitUser | null>(null);

  const load = useCallback(async () => {
    try {
      const [u, us] = await Promise.all([api<Unit>("GET", `/admin/units/${id}`), api<UnitUser[]>("GET", `/admin/units/${id}/users`)]);
      setUnit(u);
      setUsers(us);
      setF({ name: u.name, code: u.code, note: u.note ?? "" });
    } catch (e) {
      toast(errText(e), "err");
    }
  }, [id, toast]);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!unit) return;
    setError(null);
    if (f.code !== unit.code && !window.confirm(`Đổi mã đơn vị thành “${f.code}”? Link đăng nhập có mã cũ sẽ không dùng được nữa.`)) return;
    try {
      await api("PATCH", `/admin/units/${id}`, f);
      toast("Đã lưu");
      await load();
      onChanged();
    } catch (err) {
      setError(errText(err));
    }
  };

  const setAdminActive = async (a: UnitAdmin) => {
    if (a.active && !window.confirm(`Khoá quản trị viên “${a.displayName}”? Người này bị đăng xuất ngay.`)) return;
    try {
      await api("PATCH", `/admin/units/${id}/admins/${a.id}`, { active: !a.active });
      await load();
      onChanged();
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  const copyLink = async () => {
    if (!unit) return;
    try {
      await navigator.clipboard.writeText(loginLink(unit.code));
      toast("Đã chép link đăng nhập");
    } catch {
      toast(loginLink(unit.code));
    }
  };

  return (
    <Modal title={unit ? unit.name : "Đơn vị"} onClose={onClose} width={640}>
      {!unit ? (
        <p className="muted">Đang tải…</p>
      ) : (
        <>
          <form className="form" onSubmit={save}>
            <label>
              Tên đơn vị
              <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
            </label>
            <label>
              Mã đơn vị
              <input
                value={f.code}
                onChange={(e) => setF({ ...f, code: e.target.value.toLowerCase() })}
                pattern={CODE_PATTERN}
                title="Chữ thường không dấu, số và gạch ngang, 2–32 ký tự"
                required
              />
            </label>
            <label>
              Ghi chú
              <input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
            </label>
            <div className="unit-link">
              <span className="muted small">Link đăng nhập điền sẵn mã đơn vị:</span>
              <code>{loginLink(unit.code)}</code>
              <button type="button" className="btn btn-sm" onClick={copyLink}>
                Chép link
              </button>
            </div>
            {error && <div className="form-error">{error}</div>}
            <div className="form-actions">
              <button className="btn btn-primary">Lưu thay đổi</button>
            </div>
          </form>

          <div className="section-head">
            <h4>Quản trị viên của đơn vị</h4>
            <button className="btn btn-sm" onClick={() => setAdding(true)}>
              + Thêm quản trị viên
            </button>
          </div>
          <p className="muted small">
            Quản trị viên đơn vị tự tạo nhân viên, liên kết số Zalo và cấu hình mọi thứ của đơn vị. Ở đây chỉ dùng khi cần thêm người hoặc khi họ quên mật khẩu.
          </p>
          <table className="table">
            <tbody>
              {(unit.admins ?? []).map((a) => (
                <tr key={a.id} className={a.active ? "" : "inactive"}>
                  <td>
                    <div className="row gap">
                      <Avatar name={a.displayName} size={30} />
                      <div>
                        <b>{a.displayName}</b>
                        <div className="muted small">{a.username}</div>
                      </div>
                    </div>
                  </td>
                  <td>{a.active ? <span className="ok">Hoạt động</span> : <span className="warn">Đã khoá</span>}</td>
                  <td className="actions">
                    <button className="btn btn-sm" onClick={() => setResetting(a)}>
                      Đặt lại mật khẩu
                    </button>
                    <button className={`btn btn-sm ${a.active ? "btn-danger" : ""}`} onClick={() => setAdminActive(a)}>
                      {a.active ? "Khoá" : "Mở khoá"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="section-head">
            <h4>Tài khoản của đơn vị ({users.length})</h4>
          </div>
          <p className="muted small">
            Chuyển một nhân viên sang cơ sở khác mà không phải tạo lại tài khoản: giữ tên đăng nhập, mật khẩu, tên và mã nhân viên. Phòng ban, quyền số Zalo và khách đang phụ
            trách ở cơ sở cũ được gỡ.
          </p>
          {users.length > 6 && (
            <input type="search" value={userQ} onChange={(e) => setUserQ(e.target.value)} placeholder="Tìm theo tên, mã nhân viên, tên đăng nhập" aria-label="Tìm tài khoản" />
          )}
          <table className="table">
            <tbody>
              {users
                .filter((u) => {
                  const t = userQ.trim().toLowerCase();
                  return !t || u.displayName.toLowerCase().includes(t) || u.username.toLowerCase().includes(t) || (u.staffCode ?? "").toLowerCase().includes(t);
                })
                .map((u) => (
                  <tr key={u.id} className={u.active ? "" : "inactive"}>
                    <td>
                      <div className="row gap">
                        <Avatar name={u.displayName} size={30} />
                        <div>
                          <b>{u.displayName}</b> {u.role === "admin" && <span className="tag tag-admin">Quản trị</span>}
                          <div className="muted small">
                            {u.staffCode && <><span className="staff-code">{u.staffCode}</span> · </>}
                            {u.username} · {u.assignedCount} khách đang phụ trách
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="actions">
                      <button className="btn btn-sm" onClick={() => setMoving(u)}>
                        Chuyển cơ sở
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>

          <div className="section-head">
            <h4>Số Zalo của đơn vị</h4>
          </div>
          <p className="muted small">
            Chuyển một số Zalo sang đơn vị khác khi liên kết nhầm hoặc chi nhánh đổi chủ: khách và lịch sử tin nhắn của số đi theo. Quản trị hệ thống không xem được nội dung tin nhắn.
          </p>
          {(unit.zaloAccounts ?? []).length === 0 ? (
            <p className="muted small">Đơn vị chưa liên kết số Zalo nào.</p>
          ) : (
            <table className="table">
              <tbody>
                {(unit.zaloAccounts ?? []).map((z) => (
                  <tr key={z.id}>
                    <td>
                      <div className="row gap">
                        <StatusDot status={z.status} />
                        <div>
                          <b>{z.displayName}</b>
                          <div className="muted small">
                            {z.phone ?? "Chưa rõ SĐT"} · {z.conversationCount} hội thoại{z.enabled ? "" : " · đang tạm ngắt"}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="actions">
                      <button className="btn btn-sm" onClick={() => setTransferring(z)}>
                        Chuyển sang đơn vị khác
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      {transferring && (
        <TransferAccountDialog
          fromUnitId={id}
          account={transferring}
          onClose={() => setTransferring(null)}
          onDone={() => {
            void load();
            onChanged();
          }}
        />
      )}
      {moving && (
        <MoveUserDialog
          fromUnitId={id}
          user={moving}
          onClose={() => setMoving(null)}
          onDone={() => {
            void load();
            onChanged();
          }}
        />
      )}
      {adding && (
        <AddAdminDialog
          unitId={id}
          onClose={() => setAdding(false)}
          onDone={() => {
            void load();
            onChanged();
          }}
        />
      )}
      {resetting && <ResetAdminPasswordDialog unitId={id} admin={resetting} onClose={() => setResetting(null)} />}
    </Modal>
  );
}

type UnitUser = {
  id: number;
  username: string;
  displayName: string;
  staffCode: string | null;
  role: "admin" | "staff";
  active: boolean;
  departmentCount: number;
  zaloAccessCount: number;
  assignedCount: number;
};

/** Chuyển một tài khoản (nhân viên / quản trị viên) sang đơn vị – cơ sở khác, giữ nguyên đăng nhập, tên, mã nhân viên. */
function MoveUserDialog({ fromUnitId, user, onClose, onDone }: { fromUnitId: number; user: UnitUser; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [units, setUnits] = useState<Unit[]>([]);
  const [toUnitId, setToUnitId] = useState<number | "">("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Unit[]>("GET", "/admin/units")
      .then((l) => setUnits(l.filter((u) => u.id !== fromUnitId)))
      .catch((e) => setError(errText(e)));
  }, [fromUnitId]);
  const target = units.find((u) => u.id === toUnitId);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await api("POST", `/admin/users/${user.id}/move`, { toUnitId: target.id });
      toast(`Đã chuyển ${user.displayName} sang ${target.name}`);
      onDone();
      onClose();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Chuyển cơ sở – ${user.displayName}`} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          Chuyển sang đơn vị / cơ sở
          <select value={toUnitId} onChange={(e) => setToUnitId(e.target.value ? Number(e.target.value) : "")} required>
            <option value="">— Chọn đơn vị —</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.code}){u.active ? "" : " – đang khoá"}
              </option>
            ))}
          </select>
        </label>
        <div className="inherit-note">
          <b>Giữ nguyên:</b> tên đăng nhập “{user.username}”, mật khẩu, tên hiển thị{user.staffCode ? `, mã nhân viên ${user.staffCode}` : ""}, loại tài khoản
          {user.role === "admin" ? " (quản trị viên)" : " (nhân viên)"}, lịch sử đăng nhập, tin nhắn nhanh riêng.
          <br />
          <b>Bị gỡ ở cơ sở cũ:</b> {user.departmentCount} phòng ban, quyền vào {user.zaloAccessCount} số Zalo, {user.assignedCount} khách đang phụ trách (thành “chưa ai phụ
          trách” – nên chuyển khách cho người khác trước), chức vụ, ghim và nhắc nhở.
          <br />
          Người này bị đăng xuất, đăng nhập lại bằng tài khoản cũ là vào cơ sở mới. Quản trị viên cơ sở mới gán phòng ban, chức vụ, quyền số Zalo. Tin đã gửi ở cơ sở cũ vẫn ở lại cơ sở cũ.
        </div>
        <label className="check">
          <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
          Tôi hiểu phòng ban, quyền số Zalo và khách phụ trách ở cơ sở cũ sẽ bị gỡ
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-danger" disabled={!target || !confirm || busy}>
            {busy ? "Đang chuyển…" : "Chuyển cơ sở"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Chuyển một số Zalo (kèm khách và lịch sử tin nhắn) sang đơn vị khác. */
function TransferAccountDialog({
  fromUnitId,
  account,
  onClose,
  onDone,
}: {
  fromUnitId: number;
  account: UnitZaloAccount;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [units, setUnits] = useState<Unit[]>([]);
  const [toUnitId, setToUnitId] = useState<number | "">("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Unit[]>("GET", "/admin/units")
      .then((l) => setUnits(l.filter((u) => u.id !== fromUnitId)))
      .catch((e) => setError(errText(e)));
  }, [fromUnitId]);
  const target = units.find((u) => u.id === toUnitId);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ conversations: number; messages: number }>("POST", `/admin/zalo-accounts/${account.id}/transfer`, { toUnitId: target.id });
      toast(`Đã chuyển “${account.displayName}” sang ${target.name} (${r.conversations} hội thoại, ${r.messages} tin nhắn)`);
      onDone();
      onClose();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Chuyển số Zalo – ${account.displayName}`} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          Chuyển sang đơn vị
          <select value={toUnitId} onChange={(e) => setToUnitId(e.target.value ? Number(e.target.value) : "")} required>
            <option value="">— Chọn đơn vị —</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.code}){u.active ? "" : " – đang khoá"}
              </option>
            ))}
          </select>
        </label>
        <div className="inherit-note">
          <b>Đi theo số Zalo:</b> {account.conversationCount} hội thoại và toàn bộ tin nhắn, lần mua, mã ưu đãi, kịch bản chăm sóc và từ khoá cấm riêng của số, danh bạ.
          <br />
          <b>Bị gỡ:</b> quyền của nhân viên và phòng ban đơn vị cũ trên số này, người phụ trách khách, ghim, nhắc nhở. Dịch vụ, chương trình ưu đãi và kịch bản dùng chung vẫn ở đơn vị cũ.
          <br />
          Số Zalo tự kết nối lại trong đơn vị mới. Quản trị viên đơn vị mới cần phân quyền cho nhân viên của mình.
        </div>
        <label className="check">
          <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
          Tôi hiểu đơn vị cũ sẽ không còn thấy khách và tin nhắn của số này
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-danger" disabled={!target || !confirm || busy}>
            {busy ? "Đang chuyển…" : "Chuyển số Zalo"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function AddAdminDialog({ unitId, onClose, onDone }: { unitId: number; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ displayName: "", username: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("POST", `/admin/units/${unitId}/admins`, f);
      toast(`Đã thêm quản trị viên ${f.displayName}`);
      onDone();
      onClose();
    } catch (err) {
      setError(errText(err));
    }
  };
  return (
    <Modal title="Thêm quản trị viên" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          Tên hiển thị
          <input value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} required autoFocus />
        </label>
        <label>
          Tên đăng nhập
          <input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} pattern="[a-zA-Z0-9._\-]{3,64}" required autoComplete="off" />
        </label>
        <label>
          Mật khẩu ban đầu
          <input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} minLength={8} required autoComplete="new-password" />
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-primary">Thêm</button>
        </div>
      </form>
    </Modal>
  );
}

function ResetAdminPasswordDialog({ unitId, admin, onClose }: { unitId: number; admin: UnitAdmin; onClose: () => void }) {
  const toast = useToast();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api("PATCH", `/admin/units/${unitId}/admins/${admin.id}`, { password });
      toast(`Đã đặt lại mật khẩu cho ${admin.displayName}. Các phiên đăng nhập cũ đã bị đăng xuất.`);
      onClose();
    } catch (err) {
      setError(errText(err));
    }
  };
  return (
    <Modal title={`Đặt lại mật khẩu – ${admin.displayName}`} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          Mật khẩu mới
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required autoFocus autoComplete="new-password" />
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-primary">Đặt lại</button>
        </div>
      </form>
    </Modal>
  );
}

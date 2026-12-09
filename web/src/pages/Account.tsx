import { useCallback, useEffect, useState, type FormEvent } from "react";
import { NavIcon } from "../components/icons.tsx";
import { api, fmtDate, setToken, type MyProfile, type User } from "../api.ts";
import { Avatar, errText, useToast } from "../components/ui.tsx";
import { desktopSupported, getNotifyPrefs, playDing, pushEnabled, pushSupported, setNotifyPrefs, syncPush, type NotifyPrefs } from "../components/Notifier.tsx";

const ROLE_LABEL: Record<User["role"], string> = { superadmin: "Quản trị hệ thống", admin: "Quản trị viên", staff: "Nhân viên" };

/** Tài khoản của tôi: thông tin, sửa hồ sơ, đổi mật khẩu; nút Đăng xuất ở cuối trang. */
export function AccountPage({
  user,
  onUserChange,
  onLogout,
  onShowUnit,
}: {
  user: User;
  onUserChange: (u: User) => void;
  onLogout: () => void;
  onShowUnit?: () => void;
}) {
  const toast = useToast();
  const [p, setP] = useState<MyProfile | null>(null);
  const [f, setF] = useState({ displayName: "", phone: "", email: "" });
  const [saving, setSaving] = useState(false);
  const [pw, setPw] = useState({ currentPassword: "", newPassword: "", confirm: "" });
  const [pwError, setPwError] = useState<string | null>(null);
  const [notify, setNotify] = useState<NotifyPrefs>(getNotifyPrefs);
  const [perm, setPerm] = useState(() => (desktopSupported() ? Notification.permission : "denied"));
  const [pushOn, setPushOn] = useState(pushEnabled);
  const [testing, setTesting] = useState(false);
  useEffect(() => {
    void syncPush().then(setPushOn);
  }, []);
  const askPermission = () =>
    void Notification.requestPermission().then((p) => {
      setPerm(p);
      void syncPush().then(setPushOn);
    });
  const testPush = async () => {
    setTesting(true);
    try {
      const r = await api<{ sent: number }>("POST", "/push/test");
      toast(r.sent ? "Đã gửi thông báo thử – nếu không thấy, xem phần lưu ý bên dưới" : "Trình duyệt này chưa đăng ký nhận thông báo");
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setTesting(false);
    }
  };
  const updateNotify = (p: NotifyPrefs) => {
    setNotify(p);
    setNotifyPrefs(p);
    void syncPush().then(setPushOn);
  };

  const load = useCallback(async () => {
    try {
      const r = await api<MyProfile>("GET", "/me/profile");
      setP(r);
      setF({ displayName: r.displayName, phone: r.phone ?? "", email: r.email ?? "" });
    } catch (e) {
      toast(errText(e), "err");
    }
  }, [toast]);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api("PATCH", "/me", f);
      onUserChange({ ...user, displayName: f.displayName.trim() });
      toast("Đã lưu thông tin");
      await load();
    } catch (err) {
      toast(errText(err), "err");
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPwError(null);
    if (pw.newPassword !== pw.confirm) return setPwError("Mật khẩu nhập lại không khớp");
    try {
      const r = await api<{ token: string }>("POST", "/me/password", { currentPassword: pw.currentPassword, newPassword: pw.newPassword });
      setToken(r.token);
      setPw({ currentPassword: "", newPassword: "", confirm: "" });
      toast("Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất.");
    } catch (err) {
      setPwError(errText(err));
    }
  };

  const logout = () => {
    if (window.confirm("Đăng xuất khỏi SaleKit trên thiết bị này?")) onLogout();
  };

  return (
    <div className="page account-page">
      <header className="page-head">
        <div>
          <h2 className="page-title">
            <NavIcon name="user" />
            Tài khoản của tôi
          </h2>
        </div>
      </header>

      <div className="card account-hero">
        <Avatar name={user.displayName} size={56} />
        <div>
          <div className="account-name">{user.displayName}</div>
          <div className="muted small">
            {user.username} · {ROLE_LABEL[user.role]}
          </div>
          {user.unit && (
            <div className="small">
              Đơn vị:{" "}
              <button type="button" className="link-btn" onClick={onShowUnit} title="Xem thông tin đơn vị">
                <b>{user.unit.name}</b>
              </button>{" "}
              <span className="muted">(mã {user.unit.code})</span>
            </div>
          )}
          {p && <div className="muted small">Tạo ngày {fmtDate(p.createdAt)}</div>}
        </div>
      </div>

      {p && p.role !== "superadmin" && (
        <div className="card">
          <h3 className="card-title">Phạm vi làm việc</h3>
          <div className="account-scope">
            <div>
              <div className="muted small">Phòng ban</div>
              {p.role === "admin" ? (
                <span className="small">Quản trị viên – không cần phòng ban</span>
              ) : p.departments.length ? (
                <div className="acc-perm-list">
                  {p.departments.map((d) => (
                    <span key={d} className="tag tag-dept">
                      {d}
                    </span>
                  ))}
                </div>
              ) : (
                <span className="muted small">Chưa thuộc phòng ban nào</span>
              )}
            </div>
            <div>
              <div className="muted small">Số Zalo được dùng</div>
              {p.zaloAccounts.length ? (
                <div className="acc-perm-list">
                  {p.zaloAccounts.map((z) => (
                    <span key={z.name} className="tag tag-acc">
                      {z.name}
                      {p.role !== "admin" && z.canViewUnassigned && " · nhận khách mới"}
                      {!z.canSend && " · chỉ xem"}
                    </span>
                  ))}
                </div>
              ) : (
                <span className="muted small">Chưa được cấp số nào – liên hệ quản trị viên</span>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="account-grid">
        <form className="card form" onSubmit={save}>
          <h3 className="card-title">Thông tin cá nhân</h3>
          <label>
            Tên hiển thị
            <input value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} required maxLength={100} />
          </label>
          <label>
            Số điện thoại
            <input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} inputMode="tel" placeholder="0901234567" />
          </label>
          <label>
            Email
            <input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="ten@congty.vn" />
          </label>
          <p className="muted small">Tên đăng nhập và vai trò do quản trị viên thay đổi.</p>
          <div className="form-actions">
            <button className="btn btn-primary" disabled={saving || !p}>
              Lưu thông tin
            </button>
          </div>
        </form>

        <form className="card form" onSubmit={changePassword}>
          <h3 className="card-title">Đổi mật khẩu</h3>
          <label>
            Mật khẩu hiện tại
            <input type="password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} required autoComplete="current-password" />
          </label>
          <label>
            Mật khẩu mới
            <input type="password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} minLength={8} required autoComplete="new-password" />
          </label>
          <label>
            Nhập lại mật khẩu mới
            <input type="password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} minLength={8} required autoComplete="new-password" />
          </label>
          {pwError && <div className="form-error">{pwError}</div>}
          <div className="form-actions">
            <button className="btn btn-primary">Đổi mật khẩu</button>
          </div>
        </form>
      </div>

      {user.role !== "superadmin" && (
        <div className="card account-notify">
          <h3 className="card-title">Thông báo tin nhắn mới</h3>
          <p className="muted small">Áp dụng cho trình duyệt này. Tin của hội thoại bạn đang mở trên màn hình thì không báo.</p>
          <label className="check">
            <input type="checkbox" checked={notify.sound} onChange={(e) => updateNotify({ ...notify, sound: e.target.checked })} />
            Phát tiếng “ting” khi khách nhắn
            <button type="button" className="btn btn-sm" onClick={playDing}>
              Nghe thử
            </button>
          </label>
          <label className="check">
            <input type="checkbox" checked={notify.desktop} onChange={(e) => updateNotify({ ...notify, desktop: e.target.checked })} />
            <span>Hiện thông báo trên màn hình khi không xem SaleKit (đang ở tab, ứng dụng khác hoặc đã đóng tab)</span>
          </label>
          {notify.desktop && perm === "granted" && (
            <div className="inherit-note">
              {pushOn ? (
                <>
                  <b>Đã bật thông báo đẩy</b> cho trình duyệt này: khách nhắn là báo ngay, kể cả khi đã đóng tab SaleKit (trình duyệt vẫn
                  mở).{" "}
                  <button type="button" className="btn btn-sm" disabled={testing} onClick={() => void testPush()}>
                    Gửi thử thông báo
                  </button>
                  <div className="muted small" style={{ marginTop: 6 }}>
                    Không thấy thông báo? Kiểm tra cài đặt máy: macOS → Cài đặt hệ thống → Thông báo → cho phép trình duyệt (Chrome/Safari…) và
                    tắt chế độ Tập trung / Không làm phiền; Windows → Cài đặt → Thông báo.
                  </div>
                </>
              ) : !pushSupported() ? (
                <>
                  {window.isSecureContext
                    ? "Trình duyệt này không hỗ trợ thông báo đẩy: chỉ báo được khi tab SaleKit còn mở."
                    : "Trang đang mở bằng http:// nên chỉ báo được khi tab SaleKit còn mở. Mở SaleKit bằng địa chỉ https:// để nhận thông báo cả khi đã đóng tab."}
                </>
              ) : (
                <>Đang bật thông báo đẩy…</>
              )}
            </div>
          )}
          {notify.desktop && perm !== "granted" && (
            <div className="inherit-note">
              {perm === "denied" ? (
                <>Trình duyệt đang chặn thông báo của trang này. Bấm biểu tượng ổ khoá cạnh địa chỉ trang → cho phép <b>Thông báo</b>.</>
              ) : (
                <>
                  Trình duyệt chưa cho phép thông báo.{" "}
                  <button type="button" className="btn btn-sm btn-primary" onClick={askPermission}>
                    Cho phép thông báo
                  </button>
                </>
              )}
            </div>
          )}
          <label className="check">
            <input type="checkbox" checked={notify.groups} onChange={(e) => updateNotify({ ...notify, groups: e.target.checked })} />
            <span>
              Báo cả tin nhắn trong <b>nhóm</b> Zalo (mặc định chỉ báo tin nhắn cá nhân)
            </span>
          </label>
        </div>
      )}

      <div className="account-logout">
        <button className="btn btn-danger" onClick={logout}>
          Đăng xuất
        </button>
      </div>
    </div>
  );
}

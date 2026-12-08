import { useRef, useState, type FormEvent } from "react";
import { api, setToken, type User } from "../api.ts";
import { errText } from "../components/ui.tsx";

const UNIT_KEY = "zps.unit-code";

/** Mã đơn vị: lấy từ link (?don-vi=ma-don-vi) nếu có, không thì lần đăng nhập trước trên máy này. */
function initialUnitCode(): string {
  const fromUrl = new URLSearchParams(location.search).get("don-vi");
  if (fromUrl) return fromUrl.trim().toLowerCase();
  try {
    return localStorage.getItem(UNIT_KEY) ?? "";
  } catch {
    return "";
  }
}

export function LoginPage({ onLogin }: { onLogin: (u: User) => void }) {
  const [unitCode, setUnitCode] = useState(initialUnitCode);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const unitRef = useRef<HTMLInputElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const code = unitCode.trim().toLowerCase();
      const r = await api<{ token: string; user: User }>("POST", "/auth/login", { username, password, ...(code ? { unitCode: code } : {}) });
      try {
        // Nhớ mã đơn vị cho lần sau (Quản trị hệ thống không thuộc đơn vị nào: giữ nguyên ô trống)
        if (r.user.unit) localStorage.setItem(UNIT_KEY, r.user.unit.code);
        else if (!code) localStorage.removeItem(UNIT_KEY);
      } catch {
        /* bỏ qua */
      }
      setToken(r.token);
      onLogin(r.user);
    } catch (err) {
      const msg = errText(err);
      setError(msg);
      if (/mã đơn vị/i.test(msg)) unitRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <img className="login-logo" src="/brand/zps-mark.png" alt="ZPS" />
        <span className="login-eyebrow">ZPS SaleKit</span>
        <h1>Đăng nhập</h1>
        <p className="muted">Chăm sóc khách hàng qua Zalo cho cả đội</p>
        <label>
          Mã đơn vị
          <input
            ref={unitRef}
            value={unitCode}
            onChange={(e) => setUnitCode(e.target.value)}
            placeholder="VD: spa-hoa-mai"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="organization"
          />
          <small className="muted">Quản trị viên cửa hàng cung cấp mã này. Bỏ trống nếu bạn là Quản trị hệ thống.</small>
        </label>
        <label>
          Tên đăng nhập
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required />
        </label>
        <label>
          Mật khẩu
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && <div className="form-error">{error}</div>}
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? "Đang đăng nhập…" : "Đăng nhập"}
        </button>
      </form>
    </div>
  );
}

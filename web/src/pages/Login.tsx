import { useRef, useState, type FormEvent } from "react";
import { api, ApiError, setToken, type User } from "../api.ts";
import { errText } from "../components/ui.tsx";

/** Mã đơn vị trong link đăng nhập (?don-vi=ma-don-vi), nếu có. */
const unitCodeFromUrl = () => (new URLSearchParams(location.search).get("don-vi") ?? "").trim().toLowerCase();

/**
 * Đăng nhập bằng tên đăng nhập + mật khẩu; máy chủ tự tìm đúng đơn vị (công ty) của tài khoản.
 * Ô "Mã đơn vị" chỉ hiện khi máy chủ cần (hai đơn vị trùng cả tên đăng nhập lẫn mật khẩu) hoặc mở từ link có sẵn mã.
 */
export function LoginPage({ onLogin }: { onLogin: (u: User) => void }) {
  const [unitCode, setUnitCode] = useState(unitCodeFromUrl);
  const [askUnit, setAskUnit] = useState(() => !!unitCodeFromUrl());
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
      const code = askUnit ? unitCode.trim().toLowerCase() : "";
      const r = await api<{ token: string; user: User }>("POST", "/auth/login", { username, password, ...(code ? { unitCode: code } : {}) });
      setToken(r.token);
      onLogin(r.user);
    } catch (err) {
      setError(errText(err));
      if (err instanceof ApiError && err.code === "NEED_UNIT") {
        setAskUnit(true);
        setTimeout(() => unitRef.current?.focus(), 0);
      }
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
          Tên đăng nhập
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required />
        </label>
        <label>
          Mật khẩu
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {askUnit && (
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
              required
            />
            <small className="muted">Quản trị viên cửa hàng cung cấp mã này.</small>
          </label>
        )}
        {error && <div className="form-error">{error}</div>}
        <button className="btn btn-primary btn-block" disabled={busy}>
          {busy ? "Đang đăng nhập…" : "Đăng nhập"}
        </button>
      </form>
    </div>
  );
}

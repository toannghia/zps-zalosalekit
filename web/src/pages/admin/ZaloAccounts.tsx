import { useCallback, useEffect, useRef, useState } from "react";
import { NavIcon } from "../../components/icons.tsx";
import { api, fmtDateTime, type LinkState, type ZaloAccount } from "../../api.ts";
import { Avatar, errText, Modal, StatusDot, useToast } from "../../components/ui.tsx";

export function ZaloAccountsPage() {
  const toast = useToast();
  const [accounts, setAccounts] = useState<ZaloAccount[]>([]);
  const [linking, setLinking] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(() => api<ZaloAccount[]>("GET", "/zalo-accounts").then(setAccounts).catch((e) => toast(errText(e), "err")), [toast]);
  useEffect(() => {
    void load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [load]);

  const syncMissed = async (id: number) => {
    setBusy(id);
    try {
      await api("POST", `/zalo-accounts/${id}/sync-missed`);
      toast("Đã xin Zalo gửi lại tin bị lỡ (48 giờ gần nhất). Tin còn thiếu sẽ hiện trong hội thoại sau vài giây.");
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setBusy(null);
    }
  };

  const act = async (id: number, action: "reconnect" | "disconnect" | "unlink", confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(id);
    try {
      await api("POST", `/zalo-accounts/${id}/${action}`);
      await load();
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h2 className="page-title">
            <NavIcon name="accounts" />
            Số Zalo đã liên kết
          </h2>
          <p className="muted">Liên kết tài khoản Zalo cá nhân một lần, nhân viên chat qua hệ thống mà không cần cầm điện thoại hay mật khẩu Zalo.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setLinking(true)}>
          + Liên kết số Zalo
        </button>
      </header>

      <div className="banner banner-info">
        ⚠️ Kết nối dùng thư viện không chính thức (giả lập Zalo Web). Zalo có thể hạn chế tài khoản nếu gửi tin hàng loạt hoặc quá nhanh. Nếu chủ tài khoản
        đăng nhập <b>Zalo Web / Zalo PC</b> ở nơi khác, phiên ở đây sẽ bị đá ra và cần liên kết lại. Khi kết nối lại hoặc quét QR liên kết lại, tin tới trong lúc
        ngắt (48 giờ gần nhất) tự được lấy về.
      </div>

      {accounts.length === 0 ? (
        <div className="empty card">
          <div className="empty-icon">📱</div>
          <b>Chưa có số Zalo nào</b>
          <span className="muted">Bấm “Liên kết số Zalo” rồi quét mã QR bằng app Zalo trên điện thoại.</span>
        </div>
      ) : (
        <table className="table card">
          <thead>
            <tr>
              <th>Tài khoản</th>
              <th>Trạng thái</th>
              <th>Nhân viên</th>
              <th>Hội thoại</th>
              <th>Cập nhật</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id}>
                <td>
                  <div className="row gap">
                    <Avatar name={a.displayName} src={a.avatar} />
                    <div>
                      <b>{a.displayName}</b>
                      <div className="muted small">{a.phone ?? a.zaloUid}</div>
                    </div>
                  </div>
                </td>
                <td>
                  <StatusDot status={a.status} />
                  {a.lastError && a.status !== "connected" && <div className="muted small err-line">{a.lastError}</div>}
                </td>
                <td>{a.staffCount}</td>
                <td>{a.conversationCount}</td>
                <td className="muted small">{a.updatedAt ? fmtDateTime(a.updatedAt) : ""}</td>
                <td className="actions">
                  {a.hasSession && a.status !== "connected" && (
                    <button className="btn btn-sm" disabled={busy === a.id} onClick={() => act(a.id, "reconnect")}>
                      Kết nối lại
                    </button>
                  )}
                  {!a.hasSession || a.status === "expired" ? (
                    <button className="btn btn-sm" onClick={() => setLinking(true)}>
                      Liên kết lại
                    </button>
                  ) : null}
                  {a.status === "connected" && (
                    <button
                      className="btn btn-sm"
                      disabled={busy === a.id}
                      title="Lấy về các tin tới trong lúc SaleKit bị ngắt hoặc bị đá ra (tối đa 48 giờ)"
                      onClick={() => void syncMissed(a.id)}
                    >
                      Đồng bộ tin bị lỡ
                    </button>
                  )}
                  {a.status === "connected" && (
                    <button className="btn btn-sm" disabled={busy === a.id} onClick={() => act(a.id, "disconnect", `Tạm ngắt kết nối “${a.displayName}”? Nhân viên sẽ không nhận/gửi được tin cho tới khi kết nối lại.`)}>
                      Tạm ngắt
                    </button>
                  )}
                  {a.hasSession && (
                    <button
                      className="btn btn-sm btn-danger"
                      disabled={busy === a.id}
                      onClick={() =>
                        act(a.id, "unlink", `Gỡ liên kết “${a.displayName}”? Phiên đăng nhập Zalo sẽ bị xoá khỏi máy chủ (lịch sử hội thoại vẫn được giữ). Muốn dùng lại phải quét QR.`)
                      }
                    >
                      Gỡ liên kết
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {linking && (
        <LinkDialog
          onClose={() => {
            setLinking(false);
            void load();
          }}
        />
      )}
    </div>
  );
}

function LinkDialog({ onClose }: { onClose: () => void }) {
  const [state, setState] = useState<LinkState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const idRef = useRef<string | null>(null);
  const done = state && ["success", "failed", "expired", "cancelled"].includes(state.status);

  const start = useCallback(async () => {
    setError(null);
    setState(null);
    try {
      const s = await api<LinkState>("POST", "/zalo-accounts/link");
      idRef.current = s.id;
      setState(s);
    } catch (e) {
      setError(errText(e));
    }
  }, []);

  useEffect(() => {
    void start();
    return () => {
      // Đóng hộp thoại khi chưa xong → huỷ phiên liên kết trên máy chủ.
      const id = idRef.current;
      if (id) void api("DELETE", `/zalo-accounts/link/${id}`).catch(() => {});
    };
  }, [start]);

  useEffect(() => {
    if (!state || done) return;
    const t = setTimeout(async () => {
      try {
        setState(await api<LinkState>("GET", `/zalo-accounts/link/${state.id}`));
      } catch (e) {
        setError(errText(e));
      }
    }, 1200);
    return () => clearTimeout(t);
  }, [state, done]);

  useEffect(() => {
    if (state?.status === "success") idRef.current = null;
  }, [state?.status]);

  return (
    <Modal title="Liên kết số Zalo" onClose={onClose} width={420}>
      <div className="link-box">
        {error && <div className="form-error">{error}</div>}
        {!state && !error && <div className="qr-placeholder muted">Đang tạo mã QR…</div>}
        {state?.status === "starting" && <div className="qr-placeholder muted">Đang tạo mã QR…</div>}
        {state?.qr && (state.status === "qr" || state.status === "scanned") && (
          <>
            <img className={`qr ${state.status === "scanned" ? "dim" : ""}`} src={state.qr} alt="Mã QR đăng nhập Zalo" />
            {state.status === "qr" ? (
              <ol className="steps">
                <li>Mở app <b>Zalo</b> trên điện thoại của số cần liên kết</li>
                <li>Bấm biểu tượng quét mã QR</li>
                <li>Quét mã này và bấm <b>Đăng nhập</b></li>
              </ol>
            ) : (
              <p className="ok">
                ✓ <b>{state.scannedName}</b> đã quét mã. Hãy bấm <b>Đăng nhập</b> trên điện thoại…
              </p>
            )}
          </>
        )}
        {state?.status === "success" && (
          <div className="result ok">
            <div className="big">✓</div>
            Liên kết thành công! Giờ hãy vào <b>Nhân viên & phân quyền</b> để cấp số này cho nhân viên.
          </div>
        )}
        {state && ["failed", "expired", "cancelled"].includes(state.status) && (
          <div className="result warn">
            {state.status === "expired" ? "Mã QR đã hết hạn." : state.status === "cancelled" ? "Đã huỷ." : state.error ?? "Liên kết thất bại."}
            <button className="btn btn-primary" onClick={start}>
              Tạo mã mới
            </button>
          </div>
        )}
        <p className="muted small">Mã QR chỉ dùng để liên kết số Zalo vào hệ thống của bạn. Không chụp hay gửi mã này cho người khác.</p>
      </div>
    </Modal>
  );
}

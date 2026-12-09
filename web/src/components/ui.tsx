import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

const COLORS = ["#0d1b3d", "#0d7c80", "#3a8a2b", "#475569", "#1d4ed8", "#b45309", "#7c3aed", "#be123c"];

export function Avatar({ name, src, size = 36 }: { name: string; src?: string | null; size?: number }) {
  const [broken, setBroken] = useState(false);
  const initials = name
    .replace(/\(.*?\)/g, " ") // bỏ phần trong ngoặc, VD "Chủ shop (demo)"
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean)
    .slice(-2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  const color = COLORS[[...name].reduce((s, c) => s + c.charCodeAt(0), 0) % COLORS.length];
  if (src && !broken)
    return <img className="avatar" src={src} alt="" width={size} height={size} onError={() => setBroken(true)} referrerPolicy="no-referrer" />;
  return (
    <span className="avatar" style={{ width: size, height: size, background: color, fontSize: size * 0.38 }}>
      {initials || "?"}
    </span>
  );
}

/** Trạng thái số Zalo: chỉ hiện chấm màu (xanh = đang kết nối), rê chuột để xem chữ. withLabel: kèm chữ (dùng trong câu). */
export const STATUS_LABEL: Record<string, string> = {
  connected: "Đang kết nối",
  connecting: "Đang kết nối lại…",
  disconnected: "Đã ngắt",
  expired: "Hết phiên – cần liên kết lại",
};

export function StatusDot({ status, withLabel = false }: { status: string; withLabel?: boolean }) {
  const label = STATUS_LABEL;
  return (
    <span className={`status status-${status} ${withLabel ? "" : "status-only"}`} title={label[status] ?? status} role="img" aria-label={label[status] ?? status}>
      <i />
      {withLabel && (label[status] ?? status)}
    </span>
  );
}

export function Modal({ title, onClose, children, width = 520 }: { title: string; onClose: () => void; children: ReactNode; width?: number }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ width }} role="dialog" aria-label={title}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Đóng">
            ✕
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

// ---------- Toast ----------
type Toast = { id: number; text: string; kind: "ok" | "err" };
const ToastCtx = createContext<(text: string, kind?: "ok" | "err") => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: "ok" | "err" = "ok") => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s, { id, text, kind }]);
    setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {items.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function errText(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

import { useCallback, useEffect, useRef, useState } from "react";
import { NavIcon } from "./icons.tsx";
import type { Socket } from "socket.io-client";
import { api, connectSocket, fmtTime } from "../api.ts";
import { errText, useToast } from "./ui.tsx";

export type StaffAlert = {
  id: number;
  kind: "warn" | "escalate";
  conversationId: number;
  conversationName: string;
  accountName: string;
  waitingSince: number | null;
  waitedMs: number | null;
  createdAt: number;
  readAt: number | null;
  resolvedAt: number | null;
};

export const fmtWait = (ms: number | null | undefined) => {
  if (ms === null || ms === undefined) return "";
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 60) return `${m} phút`;
  if (m >= 1440) return `${Math.floor(m / 1440)} ngày${Math.floor((m % 1440) / 60) ? ` ${Math.floor((m % 1440) / 60)} giờ` : ""}`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} giờ ${m % 60} phút` : `${h} giờ`;
};

const alertText = (a: StaffAlert) =>
  a.kind === "escalate" ? `🚨 ${a.conversationName} chờ ${fmtWait(a.waitedMs)} chưa ai trả lời` : `⏰ ${a.conversationName} đang chờ trả lời ${fmtWait(a.waitedMs)}`;

/** Tiếng "ting" ngắn, không cần tệp âm thanh. */
function beep() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.15, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.4);
    o.onended = () => void ctx.close();
  } catch {
    /* trình duyệt chặn âm thanh khi chưa có thao tác: bỏ qua */
  }
}

/** Chuông nhắc nhở trên thanh bên: khách chờ quá lâu chưa được trả lời. */
export function AlertBell() {
  const toast = useToast();
  const [items, setItems] = useState<StaffAlert[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [perm, setPerm] = useState(() => (typeof Notification === "undefined" ? "unsupported" : Notification.permission));
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    api<{ unread: number; items: StaffAlert[] }>("GET", "/alerts")
      .then((r) => {
        setItems(r.items);
        setUnread(r.unread);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
    const socket: Socket = connectSocket();
    socket.on("sla:alert", (a: StaffAlert) => {
      setItems((l) => [a, ...l.filter((x) => x.id !== a.id)].slice(0, 50));
      setUnread((n) => n + 1);
      toast(alertText(a), "err");
      beep();
      if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.visibilityState !== "visible") {
        const n = new Notification(a.kind === "escalate" ? "Khách chờ quá lâu" : "Khách đang chờ trả lời", { body: alertText(a), tag: `sla-${a.conversationId}` });
        n.onclick = () => {
          window.focus();
          location.hash = `#/chat?c=${a.conversationId}`;
        };
      }
    });
    socket.on("sla:resolved", load);
    const t = setInterval(load, 60_000);
    return () => {
      clearInterval(t);
      socket.disconnect();
    };
  }, [load, toast]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const go = async (a: StaffAlert) => {
    setOpen(false);
    location.hash = `#/chat?c=${a.conversationId}`;
    if (!a.readAt)
      try {
        const r = await api<{ unread: number }>("POST", `/alerts/${a.id}/read`);
        setUnread(r.unread);
        setItems((l) => l.map((x) => (x.id === a.id ? { ...x, readAt: Date.now() } : x)));
      } catch (e) {
        toast(errText(e), "err");
      }
  };

  const readAll = async () => {
    const r = await api<{ unread: number }>("POST", "/alerts/read-all");
    setUnread(r.unread);
    setItems((l) => l.map((x) => ({ ...x, readAt: x.readAt ?? Date.now() })));
  };

  const pending = items.filter((a) => !a.resolvedAt);
  return (
    <div className="bell" ref={box}>
      <button className={`rail-btn ${open ? "active" : ""}`} data-tip="Nhắc nhở: khách chờ trả lời" aria-label="Nhắc nhở" onClick={() => setOpen((o) => !o)}>
        <NavIcon name="bell" />
        <span className="rail-label">Nhắc nhở</span>
        {unread > 0 && <span className="badge bell-badge">{unread > 99 ? "99+" : unread}</span>}
      </button>
      {open && (
        <div className="bell-panel">
          <div className="row between">
            <b>Nhắc nhở</b>
            {unread > 0 && (
              <button className="btn btn-sm" onClick={readAll}>
                Đã xem hết
              </button>
            )}
          </div>
          {perm === "default" && (
            <button className="btn btn-sm btn-block" onClick={() => void Notification.requestPermission().then(setPerm)}>
              🔔 Bật thông báo trên máy tính
            </button>
          )}
          {items.length === 0 && <div className="muted small">Chưa có nhắc nhở nào. Hệ thống sẽ báo khi khách chờ trả lời quá lâu.</div>}
          {pending.length > 0 && <div className="small muted">Đang chờ ({pending.length})</div>}
          <ul className="bell-list">
            {items.map((a) => (
              <li key={a.id}>
                <button className={`bell-item ${a.readAt || a.resolvedAt ? "" : "unread"} ${a.resolvedAt ? "done" : ""}`} onClick={() => void go(a)}>
                  <span className="small">{alertText(a)}</span>
                  <span className="muted small">
                    {a.accountName} · {fmtTime(a.createdAt)}
                    {a.resolvedAt ? " · ✅ đã trả lời" : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

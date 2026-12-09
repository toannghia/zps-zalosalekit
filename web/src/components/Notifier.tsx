import { useEffect, useRef, useState } from "react";
import { activeChat, api, getToken, pageActive, subscribeRealtime, unreadStore, type Conversation, type Message } from "../api.ts";
import { useToast } from "./ui.tsx";

/** Cài đặt thông báo tin nhắn mới (lưu trên từng trình duyệt). */
export type NotifyPrefs = { sound: boolean; desktop: boolean; groups: boolean };
const PREFS_KEY = "zps.notify";
const DISMISS_KEY = "zps.notify-ask-dismissed";
const DEFAULT_PREFS: NotifyPrefs = { sound: true, desktop: true, groups: false };

export function getNotifyPrefs(): NotifyPrefs {
  try {
    return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<NotifyPrefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}
export function setNotifyPrefs(p: NotifyPrefs) {
  localStorage.setItem(PREFS_KEY, JSON.stringify(p));
}

export const desktopSupported = () => typeof window !== "undefined" && "Notification" in window;

/** Tiếng "ting" ngắn (tạo bằng Web Audio, không cần tệp âm thanh). */
let audioCtx: AudioContext | null = null;
export function playDing() {
  try {
    audioCtx ??= new AudioContext();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    const t = audioCtx.currentTime;
    for (const [freq, at] of [
      [880, 0],
      [1320, 0.12],
    ] as const) {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = "sine";
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t + at);
      g.gain.exponentialRampToValueAtTime(0.25, t + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.35);
      o.connect(g).connect(audioCtx.destination);
      o.start(t + at);
      o.stop(t + at + 0.4);
    }
  } catch {
    /* trình duyệt chưa cho phát âm thanh (chưa tương tác với trang) */
  }
}

// ---------- Thông báo đẩy (Web Push): báo cả khi tab đang ẩn, trình duyệt thu nhỏ hay tab đã đóng ----------

/** Trình duyệt hỗ trợ thông báo đẩy. Cần HTTPS (hoặc localhost). */
export const pushSupported = () =>
  typeof window !== "undefined" && window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && desktopSupported();

/** Trình duyệt này đã đăng ký nhận thông báo đẩy với máy chủ (thì trang không tự hiện thông báo màn hình nữa). */
let pushOn = false;
export const pushEnabled = () => pushOn;

function b64urlToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const sameBytes = (a: ArrayBuffer | null | undefined, b: Uint8Array) => {
  if (!a || a.byteLength !== b.length) return false;
  const x = new Uint8Array(a);
  return x.every((v, i) => v === b[i]);
};

let syncing: Promise<boolean> | null = null;
/**
 * Đồng bộ đăng ký thông báo đẩy với cài đặt: bật "Thông báo màn hình" + đã cho phép → đăng ký (hoặc cập nhật
 * "báo cả tin nhóm"); tắt → huỷ. Gọi khi vào trang, sau khi cho phép thông báo và khi đổi cài đặt.
 */
export function syncPush(): Promise<boolean> {
  const run = async () => {
    if (!pushSupported() || !getToken()) return (pushOn = false);
    const prefs = getNotifyPrefs();
    try {
      const reg = await navigator.serviceWorker.register("/sw.js");
      let sub = await reg.pushManager.getSubscription();
      if (!prefs.desktop || Notification.permission !== "granted") {
        if (sub) {
          await api("POST", "/push/unsubscribe", { endpoint: sub.endpoint }).catch(() => {});
          await sub.unsubscribe().catch(() => {});
        }
        return (pushOn = false);
      }
      const { publicKey } = await api<{ publicKey: string }>("GET", "/push/key");
      const key = b64urlToBytes(publicKey);
      if (sub && !sameBytes(sub.options.applicationServerKey, key)) {
        await sub.unsubscribe().catch(() => {});
        sub = null;
      }
      sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const r = await api<{ enabled: boolean }>("POST", "/push/subscribe", { subscription: sub.toJSON(), groups: prefs.groups });
      return (pushOn = r.enabled);
    } catch (e) {
      console.warn("[thông báo] không đăng ký được thông báo đẩy", e);
      return (pushOn = false);
    }
  };
  syncing = (syncing ?? Promise.resolve(false)).then(run, run);
  return syncing;
}

/** Đăng xuất: máy này thôi nhận thông báo của tài khoản (gọi TRƯỚC khi xoá token). */
export async function stopPushForLogout() {
  pushOn = false;
  if (!pushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/sw.js");
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await api("POST", "/push/unsubscribe", { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  } catch {
    /* bỏ qua */
  }
}

const openConversation = (id: number) => {
  window.focus();
  location.hash = `#/chat?c=${id}`;
};

/**
 * Báo tin nhắn mới của khách như Zalo: tiếng "ting", thông báo màn hình (khi đang ở tab/ứng dụng khác),
 * số tin chưa xem trên tiêu đề tab, và thông báo nhỏ trong trang khi không mở đúng hội thoại đó.
 */
export function Notifier() {
  const toast = useToast();
  const [ask, setAsk] = useState(() => desktopSupported() && Notification.permission === "default" && !localStorage.getItem(DISMISS_KEY));
  const unseen = useRef(0);
  const baseTitle = useRef(document.title);

  // Đăng ký thông báo đẩy; bấm thông báo (service worker gửi về) thì mở đúng hội thoại.
  useEffect(() => {
    void syncPush();
    if (!pushSupported()) return;
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { type?: string; url?: string } | null;
      if (d?.type === "open" && d.url) {
        const u = new URL(d.url, location.origin);
        if (u.origin === location.origin) location.hash = u.hash || "#/chat";
      }
    };
    navigator.serviceWorker.addEventListener("message", onMsg);
    return () => navigator.serviceWorker.removeEventListener("message", onMsg);
  }, []);

  // Số tin mới trên tiêu đề tab khi đang ở tab khác
  useEffect(() => {
    const onVis = () => {
      if (!document.hidden) {
        unseen.current = 0;
        document.title = baseTitle.current;
      }
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onVis);
      document.title = baseTitle.current;
    };
  }, []);

  useEffect(() => {
    const recent = new Set<number>();
    const { off } = subscribeRealtime({
      "conversation:updated": (c: Conversation) => unreadStore.set(c.id, c.unreadCount),
      "conversation:removed": ({ id }: { id: number }) => unreadStore.set(id, null),
      "message:new": ({ conversation, message, muted }: { conversation: Conversation; message: Message; muted?: boolean }) => {
      unreadStore.set(conversation.id, conversation.unreadCount);
      // Hội thoại đã tắt thông báo (menu ⋯): không kêu, không bật thông báo
      if (muted || message.direction !== "in" || recent.has(message.id)) return;
      recent.add(message.id);
      if (recent.size > 500) recent.clear();
      // Tin cũ được lấy lại sau khi mất kết nối: không báo ầm ĩ
      if (Date.now() - message.ts > 10 * 60_000) return;
      const prefs = getNotifyPrefs();
      const isGroup = conversation.threadType === "group";
      if (isGroup && !prefs.groups) return;

      const viewing = !document.hidden && location.hash.startsWith("#/chat") && activeChat.id === conversation.id;
      if (viewing) return;

      const who = conversation.nickname || conversation.name;
      const sender = isGroup && message.senderName ? `${message.senderName}: ` : "";
      const body = `${sender}${conversation.lastMessagePreview ?? message.text ?? "Tin nhắn mới"}`;

      const away = !pageActive();
      // Đang không xem trang + đã bật thông báo đẩy: máy chủ gửi thông báo của hệ điều hành (kèm âm báo),
      // trang không tự báo nữa để khỏi trùng.
      const viaPush = away && pushOn;
      if (prefs.sound && !viaPush) playDing();

      if (away) {
        unseen.current++;
        document.title = `(${unseen.current}) Tin nhắn mới – ${baseTitle.current}`;
      }
      if (viaPush) return;
      if (prefs.desktop && away && desktopSupported() && Notification.permission === "granted") {
        try {
          const n = new Notification(who, {
            body: `${body}\n${conversation.accountName}`,
            icon: conversation.avatar ?? "/brand/salekit-icon-white.png",
            tag: `conv-${conversation.id}`,
          });
          n.onclick = () => {
            openConversation(conversation.id);
            n.close();
          };
        } catch {
          /* một số trình duyệt di động chỉ cho thông báo qua service worker */
        }
      } else if (!away) {
        toast(`💬 ${who}: ${body.length > 80 ? `${body.slice(0, 80)}…` : body}`);
      }
    } });
    return off;
  }, [toast]);

  if (!ask) return null;
  return (
    <div className="notify-ask card" role="dialog" aria-label="Bật thông báo tin nhắn">
      <div>
        <b>Bật thông báo tin nhắn mới?</b>
        <div className="muted small">Biết ngay khi khách nhắn, kể cả khi bạn đang mở tab, ứng dụng khác hay đã đóng tab SaleKit.</div>
      </div>
      <div className="row gap">
        <button
          className="btn btn-sm"
          onClick={() => {
            localStorage.setItem(DISMISS_KEY, "1");
            setAsk(false);
          }}
        >
          Để sau
        </button>
        <button
          className="btn btn-sm btn-primary"
          onClick={() => {
            playDing();
            void Notification.requestPermission()
              .then(() => syncPush())
              .finally(() => setAsk(false));
          }}
        >
          Bật thông báo
        </button>
      </div>
    </div>
  );
}

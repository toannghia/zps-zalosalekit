import { useEffect, useRef, useState } from "react";
import { activeChat, subscribeRealtime, type Conversation, type Message } from "../api.ts";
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
    const { off } = subscribeRealtime({ "message:new": ({ conversation, message }: { conversation: Conversation; message: Message }) => {
      if (message.direction !== "in" || recent.has(message.id)) return;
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

      if (prefs.sound) playDing();

      const away = document.hidden || !document.hasFocus();
      if (away) {
        unseen.current++;
        document.title = `(${unseen.current}) Tin nhắn mới – ${baseTitle.current}`;
      }
      if (prefs.desktop && away && desktopSupported() && Notification.permission === "granted") {
        try {
          const n = new Notification(who, {
            body: `${body}\n${conversation.accountName}`,
            icon: conversation.avatar ?? "/brand/zps-icon-white.png",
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
        <div className="muted small">Biết ngay khi khách nhắn, kể cả khi bạn đang mở tab hoặc ứng dụng khác.</div>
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
            void Notification.requestPermission().finally(() => setAsk(false));
          }}
        >
          Bật thông báo
        </button>
      </div>
    </div>
  );
}

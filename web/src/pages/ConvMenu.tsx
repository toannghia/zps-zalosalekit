import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, type Assignee, type Conversation, type User } from "../api.ts";
import { CONV_LABELS, MUTE_FOREVER } from "../../../server/src/convLabels.ts";
import { Avatar, errText, Modal, useToast } from "../components/ui.tsx";

export const labelOf = (code: string | null | undefined) => CONV_LABELS.find((l) => l.code === code) ?? null;

/** Màu thẻ người phụ trách trên danh sách: mỗi người một màu cố định, dễ nhận ra ai đang giữ khách. */
const STAFF_COLORS = ["#2f8f9d", "#d9822b", "#7c5cc4", "#3d8b37", "#c2417a", "#3b6fd4", "#a0612b", "#5b7083"];
export const staffColor = (id: number) => STAFF_COLORS[id % STAFF_COLORS.length]!;

export function LabelTag({ code }: { code: string | null | undefined }) {
  const l = labelOf(code);
  if (!l) return null;
  return (
    <span className="tag tag-label" style={{ color: l.color }} title={`Phân loại: ${l.name}`}>
      <LabelShape color={l.color} />
      {l.name}
    </span>
  );
}

function LabelShape({ color }: { color: string }) {
  return (
    <svg width="14" height="10" viewBox="0 0 14 10" aria-hidden="true">
      <path d="M1 1.5A1.5 1.5 0 0 1 2.5 0h7.4a1.5 1.5 0 0 1 1.1.5L13.6 4a1.5 1.5 0 0 1 0 2L11 9.5a1.5 1.5 0 0 1-1.1.5H2.5A1.5 1.5 0 0 1 1 8.5z" fill={color} />
    </svg>
  );
}

export const isMuted = (until: number | null | undefined) => !!until && until > Date.now();
export function muteText(until: number) {
  if (until >= MUTE_FOREVER) return "Đã tắt thông báo cho đến khi được mở lại";
  const d = new Date(until);
  const sameDay = d.toDateString() === new Date().toDateString();
  const hm = d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
  return `Đã tắt thông báo đến ${hm}${sameDay ? "" : ` ngày ${d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" })}`}`;
}

/** 8 giờ sáng gần nhất sắp tới. */
function next8am() {
  const d = new Date();
  d.setHours(8, 0, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d.getTime();
}

const MUTE_OPTIONS: { label: string; until: () => number }[] = [
  { label: "Trong 1 giờ", until: () => Date.now() + 3_600_000 },
  { label: "Trong 4 giờ", until: () => Date.now() + 4 * 3_600_000 },
  { label: "Cho đến 8:00 sáng", until: next8am },
  { label: "Cho đến khi được mở lại", until: () => MUTE_FOREVER },
];

export type ConvMenuState = { conv: Conversation; x: number; y: number };

type Props = {
  state: ConvMenuState;
  user: User;
  pinned: boolean;
  mutedUntil: number | null;
  hidden: boolean;
  onClose: () => void;
  onTogglePin: () => void;
  onConvChange: (c: Conversation | { id: number; removed: true }) => void;
  onMuted: (until: number | null) => void;
  onHidden: (hidden: boolean) => void;
};

/** Menu ⋯ của một hội thoại trong danh sách (giống Zalo, thêm các thao tác bán hàng: gán thẻ, phân công, ghi chú). */
export function ConvMenu({ state, user, pinned, mutedUntil, hidden, onClose, onTogglePin, onConvChange, onMuted, onHidden }: Props) {
  const toast = useToast();
  const { conv } = state;
  const [view, setView] = useState<"main" | "label" | "mute">("main");
  const [dialog, setDialog] = useState<"assign" | "note" | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: state.x, top: state.y });

  // Giữ menu trong màn hình (mở lên trên / sang trái khi sát mép)
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(state.x, window.innerWidth - r.width - 8));
    const top = state.y + r.height + 8 > window.innerHeight ? Math.max(8, window.innerHeight - r.height - 8) : state.y;
    setPos({ left, top });
  }, [state.x, state.y, view, dialog]);

  useEffect(() => {
    if (dialog) return;
    const inside = (t: EventTarget | null) => !!ref.current && t instanceof Node && ref.current.contains(t);
    // Nút ⋯ tự bật/tắt menu trong onClick: nếu đóng ở đây (mousedown) thì click ngay sau sẽ mở lại → menu "không tắt được".
    const onDown = (e: Event) => {
      if (inside(e.target) || (e.target instanceof Element && e.target.closest(".conv-more"))) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const onScroll = (e: Event) => !inside(e.target) && onClose();
    const close = () => onClose();
    // capture: vẫn đóng khi phần tử bên dưới chặn lan truyền sự kiện
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [dialog, onClose]);

  const run = async (fn: () => Promise<void>) => {
    onClose();
    try {
      await fn();
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  const setLabel = (code: string | null) =>
    run(async () => {
      onConvChange(await api<Conversation>("PUT", `/conversations/${conv.id}/label`, { label: code }));
      toast(code ? `Đã phân loại: ${labelOf(code)?.name}` : "Đã bỏ phân loại");
    });
  const toggleRead = () =>
    run(async () => {
      if (conv.unreadCount > 0) {
        await api("POST", `/conversations/${conv.id}/read`);
        onConvChange({ ...conv, unreadCount: 0 });
      } else onConvChange(await api<Conversation>("POST", `/conversations/${conv.id}/unread`));
    });
  const mute = (until: number | null) =>
    run(async () => {
      await api("PUT", `/conversations/${conv.id}/mute`, { until });
      onMuted(until);
      toast(until ? muteText(until) : "Đã bật lại thông báo");
    });
  const hide = (on: boolean) =>
    run(async () => {
      await api(on ? "PUT" : "DELETE", `/conversations/${conv.id}/hidden`);
      onHidden(on);
      toast(on ? "Đã ẩn trò chuyện. Tìm theo tên để mở lại; khách nhắn mới sẽ tự hiện lại." : "Đã bỏ ẩn trò chuyện");
    });

  const muted = isMuted(mutedUntil);

  if (dialog === "assign") return <AssignDialog conv={conv} user={user} onClose={onClose} onConvChange={onConvChange} />;
  if (dialog === "note") return <NoteDialog conv={conv} onClose={onClose} onConvChange={onConvChange} />;

  return (
    <div ref={ref} className="conv-menu" style={{ left: pos.left, top: pos.top }} role="menu" onClick={(e) => e.stopPropagation()}>
      {view === "main" && (
        <>
          <button role="menuitem" onClick={() => run(async () => onTogglePin())}>
            {pinned ? "Bỏ ghim hội thoại" : "Ghim hội thoại"}
          </button>
          <hr />
          <button role="menuitem" onClick={() => setView("label")} disabled={!conv.perms.canSend} title={conv.perms.canSend ? undefined : "Bạn chỉ có quyền xem hội thoại này"}>
            <span>Phân loại (gán thẻ)</span>
            <span className="conv-menu-end">
              {labelOf(conv.label) && <LabelShape color={labelOf(conv.label)!.color} />}
              <Chevron />
            </span>
          </button>
          {conv.perms.canAssign && (
            <button role="menuitem" onClick={() => setDialog("assign")}>
              Phân công phụ trách…
            </button>
          )}
          <button role="menuitem" onClick={() => setDialog("note")}>
            {conv.perms.canSend ? "Biệt danh & ghi chú…" : "Xem ghi chú…"}
          </button>
          <hr />
          <button role="menuitem" onClick={toggleRead}>
            {conv.unreadCount > 0 ? "Đánh dấu đã đọc" : "Đánh dấu chưa đọc"}
          </button>
          {muted ? (
            <button role="menuitem" onClick={() => mute(null)} title={muteText(mutedUntil!)}>
              Bật lại thông báo
            </button>
          ) : (
            <button role="menuitem" onClick={() => setView("mute")}>
              <span>Tắt thông báo</span>
              <Chevron />
            </button>
          )}
          <button role="menuitem" onClick={() => hide(!hidden)}>
            {hidden ? "Bỏ ẩn trò chuyện" : "Ẩn trò chuyện"}
          </button>
        </>
      )}
      {view === "label" && (
        <>
          <button className="conv-menu-back" onClick={() => setView("main")}>
            <Chevron left /> Phân loại
          </button>
          {CONV_LABELS.map((l) => (
            <button key={l.code} role="menuitemradio" aria-checked={conv.label === l.code} onClick={() => setLabel(l.code)}>
              <span className="conv-menu-label">
                <LabelShape color={l.color} />
                {l.name}
              </span>
              {conv.label === l.code && <span className="conv-menu-check">✓</span>}
            </button>
          ))}
          {conv.label && (
            <>
              <hr />
              <button onClick={() => setLabel(null)}>Bỏ phân loại</button>
            </>
          )}
        </>
      )}
      {view === "mute" && (
        <>
          <button className="conv-menu-back" onClick={() => setView("main")}>
            <Chevron left /> Tắt thông báo
          </button>
          {MUTE_OPTIONS.map((o) => (
            <button key={o.label} onClick={() => mute(o.until())}>
              {o.label}
            </button>
          ))}
        </>
      )}
    </div>
  );
}

function Chevron({ left = false }: { left?: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={left ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
    </svg>
  );
}

function AssignDialog({ conv, user, onClose, onConvChange }: { conv: Conversation; user: User; onClose: () => void; onConvChange: Props["onConvChange"] }) {
  const toast = useToast();
  const [list, setList] = useState<(Assignee & { role: string })[] | null>(null);
  const [current, setCurrent] = useState(conv.assignees);
  const [busy, setBusy] = useState<number | null>(null);
  useEffect(() => {
    api<(Assignee & { role: string })[]>("GET", `/conversations/${conv.id}/assignable`)
      .then(setList)
      .catch((e) => {
        toast(errText(e), "err");
        setList([]);
      });
  }, [conv.id, toast]);

  const toggle = async (id: number) => {
    const on = !current.some((a) => a.id === id);
    setBusy(id);
    try {
      const r = await api<Conversation | { id: number; removed: true }>(on ? "PUT" : "DELETE", `/conversations/${conv.id}/assignees/${id}`);
      onConvChange(r);
      if ("removed" in r) return onClose();
      setCurrent(r.assignees);
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal title={`Phân công phụ trách · ${conv.nickname || conv.name}`} onClose={onClose} width={420}>
      <p className="muted small" style={{ marginTop: 0 }}>
        Chọn một hoặc nhiều người phụ trách khách này. Chỉ hiện người đã được cấp quyền vào số Zalo {conv.accountName}.
      </p>
      {list === null && <div className="muted">Đang tải…</div>}
      {list?.length === 0 && <div className="muted">Chưa có ai được cấp quyền vào số Zalo này.</div>}
      <div className="assign-pick">
        {list?.map((u) => {
          const on = current.some((a) => a.id === u.id);
          return (
            <label key={u.id} className={`assign-pick-row ${on ? "on" : ""}`}>
              <input type="checkbox" checked={on} disabled={busy !== null} onChange={() => toggle(u.id)} />
              <Avatar name={u.name} size={28} />
              <span>
                {u.name}
                {u.id === user.id && <span className="muted small"> (tôi)</span>}
                {u.role === "admin" && <span className="muted small"> · Quản trị</span>}
              </span>
            </label>
          );
        })}
      </div>
      <div className="form-actions">
        <button className="btn btn-primary" onClick={onClose}>
          Xong
        </button>
      </div>
    </Modal>
  );
}

function NoteDialog({ conv, onClose, onConvChange }: { conv: Conversation; onClose: () => void; onConvChange: Props["onConvChange"] }) {
  const toast = useToast();
  const [nickname, setNickname] = useState(conv.nickname ?? "");
  const [note, setNote] = useState(conv.note ?? "");
  const [saving, setSaving] = useState(false);
  const readOnly = !conv.perms.canSend;
  const save = async () => {
    setSaving(true);
    try {
      onConvChange(await api<Conversation>("PATCH", `/conversations/${conv.id}`, { nickname, note }));
      toast("Đã lưu ghi chú");
      onClose();
    } catch (e) {
      toast(errText(e), "err");
      setSaving(false);
    }
  };
  return (
    <Modal title={`Ghi chú · ${conv.name}`} onClose={onClose} width={440}>
      <div className="form">
        <label>
          <span>Biệt danh (chỉ đội mình thấy)</span>
          <input value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="VD: Anh An – niềng răng 25tr" disabled={readOnly} autoFocus={!readOnly} />
        </label>
        <label>
          <span>Ghi chú</span>
          <textarea rows={5} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Nhu cầu, lịch hẹn, lưu ý…" disabled={readOnly} />
        </label>
      </div>
      <div className="form-actions">
        <button className="btn" onClick={onClose}>
          {readOnly ? "Đóng" : "Huỷ"}
        </button>
        {!readOnly && (
          <button className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? "Đang lưu…" : "Lưu"}
          </button>
        )}
      </div>
    </Modal>
  );
}

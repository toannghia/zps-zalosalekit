import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, fmtDateTime, type Message } from "../api.ts";
import { ToolIcon } from "../components/chatIcons.tsx";
import { errText, Modal, useToast } from "../components/ui.tsx";

/** Các công cụ khung chat giống Zalo: biểu tượng cảm xúc, tin nhắn nhanh, tìm tin, ảnh/video & file. */

// ---------- Biểu tượng cảm xúc ----------
const EMOJI: { label: string; list: string[] }[] = [
  { label: "Hay dùng", list: ["👍", "❤️", "😂", "😍", "🥰", "😊", "🙏", "👏", "🎉", "🌸", "💯", "🔥"] },
  {
    label: "Cảm xúc",
    list: ["😀", "😁", "😆", "😅", "🤣", "😉", "😋", "😎", "🤩", "😘", "🤗", "🤔", "😐", "😏", "😌", "😴", "😢", "😭", "😤", "😡", "😱", "😳", "🥺", "😇"],
  },
  { label: "Cử chỉ", list: ["👌", "✌️", "🤝", "👋", "💪", "🙌", "👉", "👈", "☝️", "🤞", "✋", "🫶"] },
  { label: "Khác", list: ["💐", "🌹", "🎁", "🎂", "☕", "🍀", "⭐", "✨", "💖", "💬", "📅", "⏰", "📍", "✅", "❌", "⚠️"] },
];

export function EmojiPicker({ onPick, onClose }: { onPick: (e: string) => void; onClose: () => void }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <>
      <div className="popover-backdrop" onClick={onClose} />
      <div className="popover emoji-pop" role="dialog" aria-label="Biểu tượng cảm xúc">
        {EMOJI.map((g) => (
          <div key={g.label}>
            <div className="muted small">{g.label}</div>
            <div className="emoji-grid">
              {g.list.map((e) => (
                <button key={e} type="button" onClick={() => onPick(e)}>
                  {e}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

// ---------- Tin nhắn nhanh ----------
export type QuickReply = { id: number; shortcut: string; text: string; shared: boolean; updatedAt: number };

export function useQuickReplies() {
  const [list, setList] = useState<QuickReply[]>([]);
  const reload = useCallback(
    () =>
      api<QuickReply[]>("GET", "/quick-replies")
        .then(setList)
        .catch(() => {}),
    [],
  );
  useEffect(() => void reload(), [reload]);
  return { list, reload };
}

/** Danh sách gợi ý khi gõ "/" trong ô soạn tin. */
export function QuickReplyPopup({ items, active, onPick, onManage }: { items: QuickReply[]; active: number; onPick: (q: QuickReply) => void; onManage: () => void }) {
  return (
    <div className="popover qr-pop" role="listbox" aria-label="Tin nhắn nhanh">
      <div className="qr-head">
        <b>Tin nhắn nhanh</b>
        <button type="button" className="link-btn small" onMouseDown={(e) => (e.preventDefault(), onManage())}>
          Quản lý
        </button>
      </div>
      {items.length === 0 && <div className="muted small pad">Chưa có tin nhắn nhanh phù hợp. Bấm “Quản lý” để thêm.</div>}
      {items.map((q, i) => (
        <button
          key={q.id}
          type="button"
          role="option"
          aria-selected={i === active}
          className={`qr-item ${i === active ? "on" : ""}`}
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(q);
          }}
        >
          <b>/{q.shortcut}</b>
          {q.shared && <span className="tag">Dùng chung</span>}
          <span className="muted">{q.text}</span>
        </button>
      ))}
      <div className="muted small qr-hint">↑↓ chọn · Enter chèn · Esc đóng</div>
    </div>
  );
}

export function QuickReplyManager({ isAdmin, onClose, onChanged }: { isAdmin: boolean; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const { list, reload } = useQuickReplies();
  const [edit, setEdit] = useState<{ id: number | null; shortcut: string; text: string; shared: boolean } | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    try {
      if (edit.id) await api("PUT", `/quick-replies/${edit.id}`, edit);
      else await api("POST", "/quick-replies", edit);
      toast("Đã lưu tin nhắn nhanh");
      setEdit(null);
      void reload();
      onChanged();
    } catch (err) {
      toast(errText(err), "err");
    }
  };
  const remove = async (q: QuickReply) => {
    if (!confirm(`Xoá tin nhắn nhanh /${q.shortcut}?`)) return;
    try {
      await api("DELETE", `/quick-replies/${q.id}`);
      void reload();
      onChanged();
    } catch (err) {
      toast(errText(err), "err");
    }
  };
  return (
    <Modal title="Tin nhắn nhanh" onClose={onClose} width={620}>
      <p className="muted small" style={{ marginTop: 0 }}>
        Trong ô soạn tin, gõ <code>/</code> rồi phím tắt (VD <code>/bang-gia</code>) để chèn nhanh câu trả lời mẫu. Tin <b>dùng chung</b> do quản trị viên tạo, cả đội đều dùng được.
      </p>
      {edit ? (
        <form className="form" onSubmit={save}>
          <label>
            Phím tắt
            <input autoFocus required maxLength={30} value={edit.shortcut} onChange={(e) => setEdit({ ...edit, shortcut: e.target.value })} placeholder="VD: bang-gia" />
          </label>
          <label>
            Nội dung
            <textarea required rows={5} maxLength={4000} value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} />
          </label>
          {isAdmin && !edit.id && (
            <label className="check">
              <input type="checkbox" checked={edit.shared} onChange={(e) => setEdit({ ...edit, shared: e.target.checked })} /> Dùng chung cho cả đội
            </label>
          )}
          <div className="form-actions">
            <button type="button" className="btn" onClick={() => setEdit(null)}>
              Thôi
            </button>
            <button className="btn btn-primary">Lưu</button>
          </div>
        </form>
      ) : (
        <>
          <button className="btn btn-primary btn-sm" onClick={() => setEdit({ id: null, shortcut: "", text: "", shared: false })}>
            + Thêm tin nhắn nhanh
          </button>
          <table className="table" style={{ marginTop: 10 }}>
            <tbody>
              {list.map((q) => (
                <tr key={q.id}>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <b>/{q.shortcut}</b>
                    {q.shared && (
                      <div>
                        <span className="tag">Dùng chung</span>
                      </div>
                    )}
                  </td>
                  <td className="small" style={{ whiteSpace: "pre-wrap" }}>
                    {q.text}
                  </td>
                  <td className="actions">
                    {(!q.shared || isAdmin) && (
                      <div className="row gap">
                        <button className="btn btn-sm" onClick={() => setEdit({ id: q.id, shortcut: q.shortcut, text: q.text, shared: q.shared })}>
                          Sửa
                        </button>
                        <button className="btn btn-sm btn-danger" onClick={() => remove(q)}>
                          Xoá
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {list.length === 0 && (
                <tr>
                  <td className="muted small">Chưa có tin nhắn nhanh nào.</td>
                </tr>
              )}
            </tbody>
          </table>
        </>
      )}
    </Modal>
  );
}

// ---------- Tìm tin nhắn trong hội thoại ----------
export function SearchPanel({ convId, onJump, onClose }: { convId: number; onJump: (m: Message) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Message[] | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) return setRes(null);
    const t = setTimeout(() => {
      api<Message[]>("GET", `/conversations/${convId}/messages?q=${encodeURIComponent(q.trim())}`)
        .then(setRes)
        .catch(() => setRes([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q, convId]);
  const mark = (text: string) => {
    const i = text.toLowerCase().indexOf(q.trim().toLowerCase());
    if (i < 0) return text;
    const n = q.trim().length;
    return (
      <>
        {text.slice(Math.max(0, i - 40), i)}
        <mark>{text.slice(i, i + n)}</mark>
        {text.slice(i + n, i + n + 80)}
      </>
    );
  };
  return (
    <aside className="info-col side-search">
      <div className="side-head">
        <b>Tìm kiếm trong trò chuyện</b>
        <button className="icon-btn" onClick={onClose} title="Đóng" aria-label="Đóng tìm kiếm">
          <ToolIcon name="close" size={18} />
        </button>
      </div>
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nhập từ khoá để tìm tin nhắn" />
      {res === null && <div className="muted small">Gõ ít nhất 2 ký tự.</div>}
      {res?.length === 0 && <div className="muted small">Không tìm thấy tin nhắn phù hợp.</div>}
      <div className="search-res">
        {res?.map((m) => (
          <button key={m.id} className="search-hit" onClick={() => onJump(m)}>
            <span className="small">
              <b>{m.direction === "out" ? (m.sentBy?.name ?? "Shop") : (m.senderName ?? "Khách")}</b> <span className="muted">· {fmtDateTime(m.ts)}</span>
            </span>
            <span className="small">{mark(m.text ?? "")}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}

// ---------- Ảnh/Video & File ----------
export function MediaSections({ convId, refreshKey }: { convId: number; refreshKey: number }) {
  const [items, setItems] = useState<Message[]>([]);
  const [all, setAll] = useState({ media: false, files: false });
  useEffect(() => {
    api<Message[]>("GET", `/conversations/${convId}/media`)
      .then(setItems)
      .catch(() => {});
  }, [convId, refreshKey]);
  const media = items.filter((m) => m.msgType === "chat.photo" || m.msgType === "chat.gif" || m.msgType === "chat.video.msg");
  const files = items.filter((m) => m.msgType === "share.file");
  const size = (n: unknown) => (typeof n === "number" ? (n > 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`) : "");
  return (
    <>
      <details className="info-sec" open>
        <summary>Ảnh/Video</summary>
        {media.length === 0 ? (
          <div className="muted small">Chưa có ảnh/video nào.</div>
        ) : (
          <div className="media-grid">
            {(all.media ? media : media.slice(0, 8)).map((m) => {
              const src = m.attachment?.thumb || m.attachment?.href;
              return src ? (
                <a key={m.id} href={m.attachment?.href ?? src} target="_blank" rel="noreferrer" title={fmtDateTime(m.ts)}>
                  <img src={src} alt="" referrerPolicy="no-referrer" />
                </a>
              ) : (
                <span key={m.id} className="media-ph" title="Đang tải lên Zalo">
                  🖼
                </span>
              );
            })}
          </div>
        )}
        {media.length > 8 && (
          <button className="btn btn-sm btn-block" onClick={() => setAll({ ...all, media: !all.media })}>
            {all.media ? "Thu gọn" : "Xem tất cả"}
          </button>
        )}
      </details>
      <details className="info-sec" open>
        <summary>File</summary>
        {files.length === 0 && <div className="muted small">Chưa có file nào.</div>}
        {(all.files ? files : files.slice(0, 5)).map((m) => (
          <a key={m.id} className="file-row" href={m.attachment?.href ?? undefined} target="_blank" rel="noreferrer">
            <span className="file-ic">
              <ToolIcon name="file" size={20} />
            </span>
            <span className="file-meta">
              <b>{m.attachment?.title ?? m.text ?? "Tệp"}</b>
              <span className="muted small">
                {size((m.attachment as { size?: unknown } | null)?.size)} · {new Date(m.ts).toLocaleDateString("vi-VN")}
              </span>
            </span>
          </a>
        ))}
        {files.length > 5 && (
          <button className="btn btn-sm btn-block" onClick={() => setAll({ ...all, files: !all.files })}>
            {all.files ? "Thu gọn" : "Xem tất cả"}
          </button>
        )}
      </details>
    </>
  );
}

// ---------- Đọc tệp để gửi ----------
export async function readForUpload(f: File): Promise<{ filename: string; dataBase64: string; kind: "image" | "file"; width?: number; height?: number }> {
  const buf = new Uint8Array(await f.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  const isImage = /^image\/(jpeg|png|gif|webp)$/.test(f.type);
  let filename = f.name || `anh-${Date.now()}.${(f.type.split("/")[1] ?? "png").replace("jpeg", "jpg")}`;
  if (!/\.[A-Za-z0-9]{1,8}$/.test(filename)) filename += isImage ? `.${(f.type.split("/")[1] ?? "png").replace("jpeg", "jpg")}` : ".bin";
  let width: number | undefined;
  let height: number | undefined;
  if (isImage) {
    try {
      const bmp = await createImageBitmap(f);
      width = bmp.width;
      height = bmp.height;
      bmp.close();
    } catch {
      /* không đọc được kích thước: Zalo vẫn nhận */
    }
  }
  return { filename, dataBase64: btoa(bin), kind: isImage ? "image" : "file", width, height };
}

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Socket } from "socket.io-client";
import { api, connectSocket, fmtDateTime, fmtTime, type Assignee, type Conversation, type Message, type User, type ZaloAccount } from "../api.ts";
import { Avatar, errText, StatusDot, useToast } from "../components/ui.tsx";
import { CarePanel } from "./CarePanel.tsx";
import { GroupPanel } from "./GroupPanel.tsx";
import { fmtWait } from "../components/AlertBell.tsx";

type Filter = "all" | "unread" | "unreplied" | "mine" | "unassigned";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Tất cả" },
  { id: "unread", label: "Chưa đọc" },
  { id: "unreplied", label: "Chưa trả lời" },
  { id: "mine", label: "Của tôi" },
  { id: "unassigned", label: "Chưa phân công" },
];

const sortConvs = (list: Conversation[]) => [...list].sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0));

export function ChatPage({ user }: { user: User }) {
  const toast = useToast();
  const [accounts, setAccounts] = useState<ZaloAccount[]>([]);
  const [accountIds, setAccountIds] = useState<number[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const selectedRef = useRef<number | null>(null);
  selectedRef.current = selectedId;

  // Điều kiện để một hội thoại nhận qua realtime có hiện trong danh sách đang lọc hay không.
  const matches = useCallback(
    (c: Conversation) => {
      if (accountIds.length && !accountIds.includes(c.zaloAccountId)) return false;
      if (filter === "unread" && c.unreadCount === 0) return false;
      if (filter === "unreplied" && c.lastMessageDir !== "in") return false;
      if (filter === "mine" && !c.assignees.some((a) => a.id === user.id)) return false;
      if (filter === "unassigned" && c.assignees.length > 0) return false;
      if (search && !`${c.name} ${c.nickname ?? ""}`.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    },
    [accountIds, filter, search, user.id],
  );
  const matchesRef = useRef(matches);
  matchesRef.current = matches;

  const loadAccounts = useCallback(() => api<ZaloAccount[]>("GET", "/zalo-accounts").then(setAccounts).catch(() => {}), []);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts, reloadKey]);

  useEffect(() => {
    const p = new URLSearchParams({ filter });
    if (accountIds.length) p.set("accountIds", accountIds.join(","));
    if (search) p.set("q", search);
    setLoading(true);
    const t = setTimeout(() => {
      api<Conversation[]>("GET", `/conversations?${p}`)
        .then(setConvs)
        .catch((e) => toast(errText(e), "err"))
        .finally(() => setLoading(false));
    }, search ? 250 : 0);
    return () => clearTimeout(t);
  }, [filter, accountIds, search, reloadKey, toast]);

  // ---------- Realtime ----------
  useEffect(() => {
    const socket: Socket = connectSocket();
    const upsert = (c: Conversation) =>
      setConvs((list) => {
        const rest = list.filter((x) => x.id !== c.id);
        return matchesRef.current(c) ? sortConvs([c, ...rest]) : rest;
      });

    socket.on("message:new", ({ conversation, message }: { conversation: Conversation; message: Message }) => {
      upsert(conversation);
      if (selectedRef.current === conversation.id) {
        setMessages((ms) => (ms.some((m) => m.id === message.id) ? ms.map((m) => (m.id === message.id ? message : m)) : [...ms, message]));
        if (message.direction === "in") void api("POST", `/conversations/${conversation.id}/read`).catch(() => {});
      }
    });
    socket.on("conversation:updated", upsert);
    socket.on("conversation:removed", ({ id }: { id: number }) => {
      setConvs((list) => list.filter((x) => x.id !== id));
      if (selectedRef.current === id) {
        setSelectedId(null);
        toast("Hội thoại đã được giao cho người khác", "ok");
      }
    });
    socket.on("account:status", ({ id, status, error }: { id: number; status: ZaloAccount["status"]; error: string | null }) =>
      setAccounts((list) => list.map((a) => (a.id === id ? { ...a, status, lastError: error } : a))),
    );
    // Máy chủ chủ động ngắt khi quyền thay đổi / bị khoá → kiểm tra lại phiên rồi tải lại theo quyền mới.
    socket.on("disconnect", (reason) => {
      if (reason !== "io server disconnect") return;
      api("GET", "/me")
        .then(() => {
          setReloadKey((k) => k + 1);
        })
        .catch(() => {});
    });
    return () => {
      socket.disconnect();
    };
  }, [toast, reloadKey]);

  // Mở thẳng một hội thoại qua đường dẫn #/chat?c=<id> (VD từ danh sách nhóm, hoặc "nhắn riêng" thành viên nhóm)
  useEffect(() => {
    const open = () => {
      const id = Number(new URLSearchParams(location.hash.split("?")[1] ?? "").get("c"));
      if (!id) return;
      setSelectedId(id);
      api<Conversation>("GET", `/conversations/${id}`)
        .then((c) => setConvs((list) => (list.some((x) => x.id === c.id) ? list : sortConvs([c, ...list]))))
        .catch((e) => toast(errText(e), "err"));
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, [toast]);

  const selected = convs.find((c) => c.id === selectedId) ?? null;

  useEffect(() => {
    if (!selectedId) return;
    setMessages([]);
    api<Message[]>("GET", `/conversations/${selectedId}/messages?limit=100`)
      .then(setMessages)
      .catch((e) => toast(errText(e), "err"));
  }, [selectedId, toast]);

  useEffect(() => {
    if (selected && selected.unreadCount > 0) void api("POST", `/conversations/${selected.id}/read`).catch(() => {});
  }, [selected?.id, selected?.unreadCount]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleAccount = (id: number) => setAccountIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <div className="chat">
      <aside className="conv-col">
        <div className="conv-head">
          <div className="acc-chips">
            <button className={`chip ${accountIds.length === 0 ? "on" : ""}`} onClick={() => setAccountIds([])}>
              Tất cả số
            </button>
            {accounts.map((a) => (
              <button key={a.id} className={`chip ${accountIds.includes(a.id) ? "on" : ""}`} onClick={() => toggleAccount(a.id)} title={a.status}>
                <i className={`dot dot-${a.status}`} />
                {a.displayName}
              </button>
            ))}
          </div>
          <input className="search" placeholder="Tìm khách hàng…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="filters">
            {FILTERS.map((f) => (
              <button key={f.id} className={`filter ${filter === f.id ? "on" : ""}`} onClick={() => setFilter(f.id)}>
                {f.label}
              </button>
            ))}
          </div>
        </div>
        <div className="conv-list">
          {loading && convs.length === 0 && <div className="empty muted">Đang tải…</div>}
          {!loading && convs.length === 0 && (
            <div className="empty">
              <div className="empty-icon">💬</div>
              <b>Chưa có hội thoại</b>
              <span className="muted">
                {accounts.length === 0
                  ? user.role === "admin"
                    ? "Hãy liên kết số Zalo đầu tiên ở mục Số Zalo."
                    : "Bạn chưa được cấp quyền vào số Zalo nào. Hãy liên hệ quản trị viên."
                  : "Khi khách nhắn tới, hội thoại sẽ hiện ở đây."}
              </span>
            </div>
          )}
          {convs.map((c) => (
            <button key={c.id} className={`conv ${c.id === selectedId ? "sel" : ""}`} onClick={() => setSelectedId(c.id)}>
              <Avatar name={c.name} src={c.avatar} size={42} />
              <div className="conv-main">
                <div className="conv-top">
                  <b className={c.unreadCount ? "bold" : ""}>{c.nickname || c.name}</b>
                  <span className="muted small">{fmtTime(c.lastMessageAt)}</span>
                </div>
                <div className="conv-preview">
                  <span className={c.unreadCount ? "bold" : "muted"}>
                    {c.lastMessageDir === "out" && "Bạn: "}
                    {c.lastMessagePreview}
                  </span>
                  {c.unreadCount > 0 && <span className="badge">{c.unreadCount}</span>}
                </div>
                <div className="conv-tags">
                  {c.waitingSince && <WaitTag since={c.waitingSince} />}
                  {accounts.length > 1 && <span className="tag tag-acc">{c.accountName}</span>}
                  {c.assignees.length === 0 ? (
                    <span className="tag tag-none">Chưa phân công</span>
                  ) : (
                    c.assignees.map((a) => (
                      <span key={a.id} className={`tag ${a.id === user.id ? "tag-me" : ""}`}>
                        {a.name}
                      </span>
                    ))
                  )}
                </div>
              </div>
            </button>
          ))}
        </div>
      </aside>

      {selected ? (
        <ConversationPane
          key={selected.id}
          conv={selected}
          messages={messages}
          user={user}
          account={accounts.find((a) => a.id === selected.zaloAccountId)}
          onSent={(m) => setMessages((ms) => (ms.some((x) => x.id === m.id) ? ms : [...ms, m]))}
          onConvChange={(c) =>
            "removed" in c ? (setConvs((l) => l.filter((x) => x.id !== selected.id)), setSelectedId(null)) : setConvs((l) => l.map((x) => (x.id === c.id ? c : x)))
          }
        />
      ) : (
        <section className="pane empty-pane">
          <div className="empty">
            <div className="empty-icon">👈</div>
            <b>Chọn một hội thoại</b>
            <span className="muted">Tin nhắn của khách sẽ hiển thị ở đây.</span>
          </div>
        </section>
      )}
    </div>
  );
}

function ConversationPane({
  conv,
  messages,
  user,
  account,
  onSent,
  onConvChange,
}: {
  conv: Conversation;
  messages: Message[];
  user: User;
  account: ZaloAccount | undefined;
  onSent: (m: Message) => void;
  onConvChange: (c: Conversation | { id: number; removed: true }) => void;
}) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignable, setAssignable] = useState<(Assignee & { role: string })[]>([]);
  const dismissWait = async () => {
    try {
      await api("POST", `/conversations/${conv.id}/sla/dismiss`);
      onConvChange({ ...conv, waitingSince: null });
      toast("Đã đánh dấu không cần trả lời");
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const listRef = useRef<HTMLDivElement>(null);
  const offline = account && account.status !== "connected";

  useLayoutEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const send = async () => {
    const t = text.trim();
    if (!t || sending) return;
    setSending(true);
    try {
      const m = await api<Message>("POST", `/conversations/${conv.id}/messages`, { text: t });
      onSent(m);
      setText("");
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setSending(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const openAssign = async () => {
    setAssignOpen((o) => !o);
    if (!assignable.length) {
      try {
        setAssignable(await api("GET", `/conversations/${conv.id}/assignable`));
      } catch (e) {
        toast(errText(e), "err");
      }
    }
  };

  const setAssignee = async (userId: number, on: boolean) => {
    try {
      const r = await api<Conversation | { id: number; removed: true }>(on ? "PUT" : "DELETE", `/conversations/${conv.id}/assignees/${userId}`);
      onConvChange(r);
      setAssignOpen(false);
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  return (
    <>
      <section className="pane">
        <header className="pane-head">
          <Avatar name={conv.name} src={conv.avatar} size={40} />
          <div className="pane-title">
            <b>{conv.nickname || conv.name}</b>
            <span className="muted small">
              {conv.nickname && `${conv.name} · `}
              {conv.threadType === "group" ? "Nhóm" : conv.phone ?? "Chưa có SĐT"} · qua {conv.accountName}
            </span>
          </div>
          {conv.waitingSince && (
            <div className="wait-head">
              <WaitTag since={conv.waitingSince} long />
              {conv.perms.canSend && (
                <button className="btn btn-sm" onClick={dismissWait} title="Khách chỉ cảm ơn / chào: đóng lượt chờ, không nhắc nữa">
                  Không cần trả lời
                </button>
              )}
            </div>
          )}
          <button className={`icon-btn ${showInfo ? "on" : ""}`} onClick={() => setShowInfo((s) => !s)} title="Thông tin khách hàng">
            ⓘ
          </button>
        </header>

        {offline && (
          <div className="banner banner-warn">
            Số Zalo “{account.displayName}” đang <StatusDot status={account.status} />. Chưa gửi được tin cho tới khi kết nối lại.
          </div>
        )}

        <div className="messages" ref={listRef}>
          {messages.map((m, i) => {
            const prev = messages[i - 1];
            const next = messages[i + 1];
            const showDay = !prev || new Date(prev.ts).toDateString() !== new Date(m.ts).toDateString();
            // Gom như Zalo: tin liên tiếp cùng người gửi, cách nhau < 5 phút → một cụm
            const first = showDay || !sameBlock(prev!, m);
            const last = !next || !sameBlock(m, next) || new Date(next.ts).toDateString() !== new Date(m.ts).toDateString();
            const isGroup = conv.threadType === "group";
            const media = m.msgType === "chat.photo" && !!m.attachment?.href;
            return (
              <Fragment key={m.id}>
                {showDay && <div className="day-sep">{dayLabel(m.ts)}</div>}
                <div className={`msg-row ${m.direction} ${first ? "first" : ""}`}>
                  {m.direction === "in" && (
                    <div className="msg-avatar">{first && <Avatar name={isGroup ? (m.senderName ?? "?") : conv.name} src={isGroup ? null : conv.avatar} size={36} />}</div>
                  )}
                  <div className="msg">
                    {first && isGroup && m.direction === "in" && <div className="msg-sender">{m.senderName}</div>}
                    <div className={`bubble ${media ? "media" : ""}`} title={`${fmtDateTime(m.ts)}${m.direction === "out" ? ` · ${senderLabel(m)}` : ""}`}>
                      <MessageBody m={m} />
                      {last && (
                        <div className="bubble-time">
                          {m.direction === "out" && m.auto && <span>🤖 Tự động</span>}
                          {m.direction === "out" && !m.auto && m.sentBy?.name && <span>{m.sentBy.name}</span>}
                          <span>{new Date(m.ts).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </Fragment>
            );
          })}
        </div>

        <div className="assign-bar">
          <span className="muted small">Phụ trách:</span>
          {conv.assignees.length === 0 && <span className="tag tag-none">Chưa có ai</span>}
          {conv.assignees.map((a) => (
            <span key={a.id} className={`tag ${a.id === user.id ? "tag-me" : ""}`}>
              {a.name}
              {conv.perms.canAssign && (
                <button className="tag-x" onClick={() => setAssignee(a.id, false)} title="Gỡ người phụ trách">
                  ×
                </button>
              )}
            </span>
          ))}
          {conv.perms.canAssign && !conv.perms.isAssignee && (
            <button className="btn btn-sm" onClick={() => setAssignee(user.id, true)}>
              ✋ Nhận khách
            </button>
          )}
          {conv.perms.canAssign && (
            <div className="dropdown">
              <button className="btn btn-sm" onClick={openAssign}>
                + Giao cho…
              </button>
              {assignOpen && (
                <div className="dropdown-menu">
                  {assignable
                    .filter((u) => !conv.assignees.some((a) => a.id === u.id))
                    .map((u) => (
                      <button key={u.id} onClick={() => setAssignee(u.id, true)}>
                        <Avatar name={u.name} size={22} /> {u.name} {u.role === "admin" && <span className="muted small">(QT)</span>}
                      </button>
                    ))}
                  {assignable.length === 0 && <div className="muted small pad">Đang tải…</div>}
                </div>
              )}
            </div>
          )}
        </div>

        {conv.perms.canSend ? (
          <div className="composer">
            <textarea
              placeholder={`Nhập tin nhắn tới ${conv.nickname || conv.name}`}
              title="Enter để gửi, Shift+Enter để xuống dòng"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKey}
              rows={2}
              disabled={sending}
            />
            <button className="btn btn-primary" onClick={send} disabled={!text.trim() || sending}>
              Gửi
            </button>
          </div>
        ) : (
          <div className="composer readonly muted">🔒 Bạn chỉ có quyền xem hội thoại trên số Zalo này.</div>
        )}
      </section>
      {showInfo && <InfoPanel conv={conv} onChange={onConvChange} />}
    </>
  );
}

/** Người gửi của một tin (để gom cụm): khách, nhân viên, kịch bản tự động hoặc app Zalo trên điện thoại. */
const authorKey = (m: Message) => (m.direction === "in" ? `in:${m.senderName ?? ""}` : m.auto ? "auto" : m.sentBy ? `u${m.sentBy.id}` : "native");
const sameBlock = (a: Message, b: Message) => a.direction === b.direction && authorKey(a) === authorKey(b) && b.ts - a.ts < 5 * 60_000;
const senderLabel = (m: Message) => (m.auto ? "Tự động" : m.sentBy ? `Nhân viên ${m.sentBy.name ?? ""}` : "Gửi từ app Zalo trên điện thoại");
function dayLabel(ts: number) {
  const d = new Date(ts).toDateString();
  if (d === new Date().toDateString()) return "Hôm nay";
  if (d === new Date(Date.now() - 86_400_000).toDateString()) return "Hôm qua";
  return new Date(ts).toLocaleDateString("vi-VN", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
}

function MessageBody({ m }: { m: Message }) {
  const a = m.attachment;
  if (m.msgType === "chat.photo" && a?.href) {
    return (
      <a href={a.href} target="_blank" rel="noreferrer">
        <img className="msg-img" src={a.thumb || a.href} alt="Hình ảnh" referrerPolicy="no-referrer" />
      </a>
    );
  }
  if (a && (a.href || a.title)) {
    return (
      <div className="msg-attach">
        <b>{labelFor(m.msgType)}</b>
        {a.title && <div>{a.title}</div>}
        {a.href && (
          <a href={a.href} target="_blank" rel="noreferrer">
            Mở
          </a>
        )}
      </div>
    );
  }
  return <span className="msg-text">{m.text ?? labelFor(m.msgType)}</span>;
}

function labelFor(t: string) {
  const map: Record<string, string> = {
    "chat.sticker": "[Sticker]",
    "share.file": "📎 Tệp",
    "chat.video.msg": "🎬 Video",
    "chat.voice": "🎤 Ghi âm",
    "chat.recommended": "🔗 Liên kết",
    "chat.link": "🔗 Liên kết",
    "chat.gif": "GIF",
  };
  return map[t] ?? "[Tin nhắn chưa hỗ trợ hiển thị]";
}

function InfoPanel({ conv, onChange }: { conv: Conversation; onChange: (c: Conversation) => void }) {
  const toast = useToast();
  const [nickname, setNickname] = useState(conv.nickname ?? "");
  const [note, setNote] = useState(conv.note ?? "");
  const [log, setLog] = useState<{ id: number; action: string; reason: string | null; at: number; user_name: string; actor_name: string | null }[]>([]);
  const dirty = nickname !== (conv.nickname ?? "") || note !== (conv.note ?? "");

  useEffect(() => {
    api<typeof log>("GET", `/conversations/${conv.id}/assignment-log`)
      .then(setLog)
      .catch(() => {});
  }, [conv.id, conv.assignees.length]);

  const save = async () => {
    try {
      onChange(await api<Conversation>("PATCH", `/conversations/${conv.id}`, { nickname, note }));
      toast("Đã lưu");
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  const readOnly = !conv.perms.canSend;

  return (
    <aside className="info-col">
      <div className="info-card">
        <Avatar name={conv.name} src={conv.avatar} size={64} />
        <b>{conv.name}</b>
        <span className="muted small">{conv.phone ?? "Chưa có SĐT"}</span>
      </div>
      <label>
        Biệt danh nội bộ
        <input value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="VD: Anh An – niềng răng 25tr" disabled={readOnly} />
      </label>
      <label>
        Ghi chú
        <textarea rows={5} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Nhu cầu, lịch hẹn, lưu ý…" disabled={readOnly} />
      </label>
      {!readOnly && (
        <button className="btn btn-primary btn-block" disabled={!dirty} onClick={save}>
          Lưu
        </button>
      )}
      {conv.threadType === "user" && <CarePanel convId={conv.id} readOnly={readOnly} />}
      {conv.threadType === "group" && <GroupPanel convId={conv.id} />}
      <h4>Lịch sử phân công</h4>
      <ul className="log">
        {log.length === 0 && <li className="muted small">Chưa có</li>}
        {log.map((l) => (
          <li key={l.id}>
            <span className={l.action === "assign" ? "ok" : "warn"}>{l.action === "assign" ? "Giao cho" : "Gỡ"}</span> <b>{l.user_name}</b>
            {l.reason === "handover" && <span className="muted"> (bàn giao)</span>}
            <div className="muted small">
              {l.actor_name ? `bởi ${l.actor_name} · ` : ""}
              {fmtDateTime(l.at)}
            </div>
          </li>
        ))}
      </ul>
    </aside>
  );
}

/** Nhãn "chờ X phút", tự cập nhật mỗi 30 giây. */
function WaitTag({ since, long }: { since: number; long?: boolean }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const ms = now - since;
  const text = fmtWait(ms);
  const m = Math.max(0, Math.floor(ms / 60_000));
  return (
    <span className={`tag wait-tag ${m >= 15 ? "wait-late" : m >= 5 ? "tag-warn" : ""}`} title={`Khách chờ trả lời từ ${new Date(since).toLocaleString("vi-VN")}`}>
      ⏰ {long ? "Khách chờ " : "chờ "}
      {text}
    </span>
  );
}

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import { api, subscribeRealtime, activeChat, unreadStore, fmtDateTime, fmtTime, type AiStatus, type Assignee, type ContactHit, type Conversation, type Message, type MessageReaction, type User, type ZaloAccount } from "../api.ts";
import { zaloEmoji } from "../../../server/src/zalo/emoticons.ts";
import { Avatar, errText, STATUS_LABEL, StatusDot, useToast } from "../components/ui.tsx";
import { CarePanel } from "./CarePanel.tsx";
import { OrdersPanel } from "./Orders.tsx";
import { GroupPanel } from "./GroupPanel.tsx";
import { fmtWait } from "../components/AlertBell.tsx";
import { ToolIcon } from "../components/chatIcons.tsx";
import { isMobile } from "../mobile.ts";
import { ConvMenu, isMuted, LabelTag, muteText, staffColor, type ConvMenuState } from "./ConvMenu.tsx";
import { CONV_LABELS } from "../../../server/src/convLabels.ts";
import { MessageReactions } from "../components/MessageReactions.tsx";
import { EmojiPicker, MediaSections, QuickReplyManager, QuickReplyPopup, readForUpload, SearchPanel, useQuickReplies, type QuickReply } from "./ChatTools.tsx";

type Filter = "all" | "unread" | "unreplied" | "mine" | "unassigned";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "Tất cả" },
  { id: "unread", label: "Chưa đọc" },
  { id: "unreplied", label: "Chưa trả lời" },
  { id: "mine", label: "Của tôi" },
  { id: "unassigned", label: "Chưa phân công" },
];

const SIDE_KEY = "zps.chat-side";
const sortConvs = (list: Conversation[]) => [...list].sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0));

export function ChatPage({ user }: { user: User }) {
  const toast = useToast();
  const [accounts, setAccounts] = useState<ZaloAccount[]>([]);
  const [accountIds, setAccountIds] = useState<number[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  // Người trong danh bạ khớp ô tìm nhưng chưa có hội thoại → mở hội thoại mới với họ
  const [contactHits, setContactHits] = useState<ContactHit[]>([]);
  const [openingContact, setOpeningContact] = useState<string | null>(null);
  const [convs, setConvs] = useState<Conversation[]>([]);
  // Số tin chưa đọc cho tab "Tin nhắn" (bản điện thoại)
  useEffect(() => {
    for (const c of convs) unreadStore.set(c.id, c.unreadCount);
  }, [convs]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  // Tải lại dữ liệu (không tạo lại kết nối) sau khi realtime nối lại hoặc quay lại tab: bù các tin bị lỡ.
  const [syncKey, setSyncKey] = useState(0);
  // Hội thoại ghim lên đầu (riêng từng người, như Zalo)
  const [pins, setPins] = useState<Set<number>>(new Set());
  // Tắt thông báo / ẩn trò chuyện (riêng từng người, như Zalo) và thẻ phân loại đang lọc
  const [mutes, setMutes] = useState<Map<number, number>>(new Map());
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const [labelFilter, setLabelFilter] = useState("");
  const [menu, setMenu] = useState<ConvMenuState | null>(null);
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  useEffect(() => {
    api<AiStatus>("GET", "/ai/status")
      .then(setAiStatus)
      .catch(() => setAiStatus(null));
  }, [reloadKey]);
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
      if (labelFilter && c.label !== labelFilter) return false;
      if (search && !`${c.name} ${c.nickname ?? ""}`.toLowerCase().includes(search.toLowerCase())) return false;
      if (!search && hiddenRef.current.has(c.id)) return false;
      return true;
    },
    [accountIds, filter, search, labelFilter, user.id],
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
    if (labelFilter) p.set("label", labelFilter);
    setLoading(true);
    const t = setTimeout(() => {
      api<Conversation[]>("GET", `/conversations?${p}`)
        .then((list) => {
          setConvs(list);
          setPins(new Set(list.filter((c) => c.pinned).map((c) => c.id)));
          setMutes(new Map(list.filter((c) => isMuted(c.mutedUntil)).map((c) => [c.id, c.mutedUntil!])));
          setHidden((h) => {
            // Danh sách thường không trả trò chuyện đã ẩn: giữ những cái đã biết, cập nhật theo kết quả tìm
            const n = search ? new Set(h) : new Set<number>();
            for (const c of list) if (c.hidden) n.add(c.id);
            else if (search) n.delete(c.id);
            return n;
          });
        })
        .catch((e) => toast(errText(e), "err"))
        .finally(() => setLoading(false));
    }, search ? 250 : 0);
    return () => clearTimeout(t);
  }, [filter, accountIds, search, labelFilter, reloadKey, syncKey, toast]);

  useEffect(() => {
    const q = search.trim();
    if (q.length < 2) {
      setContactHits([]);
      return;
    }
    const t = setTimeout(() => {
      const p = new URLSearchParams({ q });
      if (accountIds.length) p.set("accountIds", accountIds.join(","));
      api<ContactHit[]>("GET", `/contacts/search?${p}`)
        .then(setContactHits)
        .catch(() => setContactHits([]));
    }, 350);
    return () => clearTimeout(t);
  }, [search, accountIds, syncKey]);

  const openContact = async (h: ContactHit) => {
    setOpeningContact(`${h.zaloAccountId}:${h.uid}`);
    try {
      const r = await api<{ conversationId: number }>("POST", "/contacts/chat", { accountId: h.zaloAccountId, uid: h.uid });
      setContactHits((l) => l.filter((x) => !(x.zaloAccountId === h.zaloAccountId && x.uid === h.uid)));
      location.hash = `#/chat?c=${r.conversationId}`;
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setOpeningContact(null);
    }
  };

  // ---------- Realtime ----------
  useEffect(() => {
    const upsert = (c: Conversation) =>
      setConvs((list) => {
        const rest = list.filter((x) => x.id !== c.id);
        return matchesRef.current(c) ? sortConvs([c, ...rest]) : rest;
      });
    let connectedOnce = false;
    const { socket, off } = subscribeRealtime({
      // Nối lại sau khi rớt mạng / máy chủ khởi động lại → tải lại để bù tin bị lỡ.
      connect: () => {
        if (connectedOnce) setSyncKey((k) => k + 1);
        connectedOnce = true;
      },
      "message:new": ({ conversation, message }: { conversation: Conversation; message: Message }) => {
        // Khách nhắn mới vào trò chuyện đã ẩn: máy chủ đã bỏ ẩn, hiện lại trong danh sách
        if (message.direction === "in" && hiddenRef.current.has(conversation.id)) {
          const n = new Set(hiddenRef.current);
          n.delete(conversation.id);
          hiddenRef.current = n;
          setHidden(n);
        }
        upsert(conversation);
        if (selectedRef.current === conversation.id) {
          setMessages((ms) => (ms.some((m) => m.id === message.id) ? ms.map((m) => (m.id === message.id ? message : m)) : [...ms, message]));
          if (message.direction === "in") void api("POST", `/conversations/${conversation.id}/read`).catch(() => {});
        }
      },
      // Cảm xúc mới thả vào tin (nhân viên khác, khách, hoặc từ app Zalo gốc)
      "message:reactions": ({ conversationId, messageId, reactions }: { conversationId: number; messageId: number; reactions: MessageReaction[] }) => {
        if (selectedRef.current === conversationId) setMessages((ms) => ms.map((m) => (m.id === messageId ? { ...m, reactions } : m)));
      },
      "conversation:updated": upsert,
      // Trợ lý AI tự trả quyền (khách mặc cả, khiếu nại, xin gặp người, AI không chắc…)
      "ai:handoff": ({ reason }: { conversationId: number; reason: string | null }) => toast(`🤖 AI đã chuyển một khách cho nhân viên${reason ? `: ${reason}` : ""}`),
      "conversation:removed": ({ id }: { id: number }) => {
        setConvs((list) => list.filter((x) => x.id !== id));
        if (selectedRef.current === id) {
          setSelectedId(null);
          toast("Hội thoại đã được giao cho người khác", "ok");
        }
      },
      "account:status": ({ id, status, error }: { id: number; status: ZaloAccount["status"]; error: string | null }) =>
        setAccounts((list) => list.map((a) => (a.id === id ? { ...a, status, lastError: error } : a))),
      // Máy chủ chủ động ngắt khi quyền thay đổi / bị khoá → kiểm tra lại phiên rồi tải lại theo quyền mới.
      disconnect: (reason: string) => {
        if (reason !== "io server disconnect") return;
        api("GET", "/me")
          .then(() => {
            setReloadKey((k) => k + 1);
          })
          .catch(() => {});
      },
    });
    connectedOnce = socket.connected;
    return off;
  }, [toast, reloadKey]);

  // Mở thẳng một hội thoại qua đường dẫn #/chat?c=<id> (VD từ danh sách nhóm, hoặc "nhắn riêng" thành viên nhóm)
  useEffect(() => {
    const open = () => {
      const id = Number(new URLSearchParams(location.hash.split("?")[1] ?? "").get("c"));
      // Điện thoại: nút quay lại của máy (về #/chat) thì đóng hội thoại, trở lại danh sách như Zalo
      if (!id) {
        if (isMobile()) setSelectedId(null);
        return;
      }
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

  // Điện thoại: mở hội thoại toàn màn hình và thêm một bước vào lịch sử, để nút quay lại của máy đưa về danh sách.
  const openConv = (id: number) => {
    if (isMobile() && id !== selectedId) history.pushState({ zpsChat: id }, "", `#/chat?c=${id}`);
    setSelectedId(id);
  };
  const closeConv = () => {
    if ((history.state as { zpsChat?: number } | null)?.zpsChat) history.back();
    else {
      history.replaceState(null, "", "#/chat");
      setSelectedId(null);
    }
  };

  useEffect(() => {
    if (!selectedId) return;
    setMessages([]);
    api<Message[]>("GET", `/conversations/${selectedId}/messages?limit=100`)
      .then(setMessages)
      .catch((e) => toast(errText(e), "err"));
  }, [selectedId, toast]);

  // Bù tin bị lỡ của hội thoại đang mở (không xoá màn hình đang xem).
  useEffect(() => {
    if (!syncKey || !selectedRef.current) return;
    const id = selectedRef.current;
    api<Message[]>("GET", `/conversations/${id}/messages?limit=100`)
      .then((list) => {
        if (selectedRef.current === id) setMessages(list);
      })
      .catch(() => {});
  }, [syncKey]);

  // Quay lại tab sau một lúc, hoặc mạng có lại: tải lại để chắc chắn không sót tin.
  useEffect(() => {
    let hiddenAt = document.hidden ? Date.now() : 0;
    const onVis = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 20_000) setSyncKey((k) => k + 1);
    };
    const onOnline = () => setSyncKey((k) => k + 1);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  useEffect(() => {
    activeChat.id = selectedId;
    return () => {
      activeChat.id = null;
    };
  }, [selectedId]);

  useEffect(() => {
    if (selected && selected.unreadCount > 0) void api("POST", `/conversations/${selected.id}/read`).catch(() => {});
  }, [selected?.id, selected?.unreadCount]); // eslint-disable-line react-hooks/exhaustive-deps

  const togglePin = async (id: number) => {
    const on = !pins.has(id);
    try {
      await api(on ? "PUT" : "DELETE", `/conversations/${id}/pin`);
      setPins((s) => {
        const n = new Set(s);
        if (on) n.add(id);
        else n.delete(id);
        return n;
      });
      toast(on ? "Đã ghim hội thoại lên đầu" : "Đã bỏ ghim hội thoại");
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const ordered = [...convs].sort((a, b) => Number(pins.has(b.id)) - Number(pins.has(a.id)));
  const updateConv = (c: Conversation | { id: number; removed: true }) =>
    "removed" in c
      ? (setConvs((l) => l.filter((x) => x.id !== c.id)), selectedId === c.id && setSelectedId(null))
      : setConvs((l) => l.map((x) => (x.id === c.id ? { ...x, ...c } : x)));
  const openMenu = (c: Conversation, x: number, y: number) => setMenu({ conv: c, x, y });

  const toggleAccount = (id: number) => setAccountIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <div className={`chat ${selected ? "has-sel" : ""}`}>
      <aside className="conv-col">
        <div className="conv-head">
          <div className="acc-chips">
            <button className={`chip ${accountIds.length === 0 ? "on" : ""}`} onClick={() => setAccountIds([])}>
              Tất cả số
            </button>
            {accounts.map((a) => (
              <button key={a.id} className={`chip ${accountIds.includes(a.id) ? "on" : ""}`} onClick={() => toggleAccount(a.id)} title={STATUS_LABEL[a.status] ?? a.status}>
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
            <select className={`filter filter-label ${labelFilter ? "on" : ""}`} value={labelFilter} onChange={(e) => setLabelFilter(e.target.value)} aria-label="Lọc theo phân loại">
              <option value="">Phân loại</option>
              {CONV_LABELS.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="conv-list">
          {loading && convs.length === 0 && <div className="empty muted">Đang tải…</div>}
          {!loading && convs.length === 0 && contactHits.length === 0 && (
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
          {ordered.map((c) => (
            <div
              key={c.id}
              role="button"
              tabIndex={0}
              className={`conv ${c.id === selectedId ? "sel" : ""} ${menu?.conv.id === c.id ? "menu-open" : ""}`}
              onClick={() => openConv(c.id)}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && (e.preventDefault(), openConv(c.id))}
              onContextMenu={(e) => {
                e.preventDefault();
                openMenu(c, e.clientX, e.clientY);
              }}
            >
              <span className="conv-avatar">
                <Avatar name={c.name} src={c.avatar} size={42} />
                {c.threadType === "group" && (
                  <span className="conv-group-badge" title="Nhóm">
                    <GroupIcon size={11} />
                  </span>
                )}
              </span>
              <div className="conv-main">
                <div className="conv-top">
                  <b className={c.unreadCount ? "bold" : ""}>
                    {c.threadType === "group" && (
                      <span className="conv-group-ico" title="Nhóm" aria-label="Nhóm">
                        <GroupIcon size={15} />
                      </span>
                    )}
                    {c.nickname || c.name}
                  </b>
                  <span className="muted small conv-time">
                    {mutes.has(c.id) && (
                      <span className="conv-pin" title={muteText(mutes.get(c.id)!)}>
                        <BellOff />
                      </span>
                    )}
                    {fmtTime(c.lastMessageAt)}
                    {pins.has(c.id) && (
                      <span className="conv-pin" title="Đã ghim">
                        <ToolIcon name="pin" size={13} />
                      </span>
                    )}
                  </span>
                </div>
                <div className="conv-preview">
                  <span className={c.unreadCount ? "bold" : "muted"}>
                    {c.lastMessageDir === "out" && "Bạn: "}
                    {c.lastMessagePreview}
                  </span>
                  {c.unreadCount > 0 && <span className="badge">{c.unreadCount}</span>}
                </div>
                <div className="conv-tags">
                  {hidden.has(c.id) && <span className="tag tag-none">Đã ẩn</span>}
                  <LabelTag code={c.label} />
                  {c.waitingSince && <WaitTag since={c.waitingSince} />}
                  {accounts.length > 1 && <span className="tag tag-acc">{c.accountName}</span>}
                  {c.assignees.length === 0 ? (
                    <span className="tag tag-none">Chưa phân công</span>
                  ) : (
                    c.assignees.map((a) => (
                      <span key={a.id} className="tag tag-staff" style={{ background: staffColor(a.id) }} title={a.id === user.id ? "Bạn đang phụ trách" : "Người phụ trách"}>
                        {a.id === user.id ? `${a.name} (tôi)` : a.name}
                      </span>
                    ))
                  )}
                </div>
              </div>
              <button
                className="conv-more"
                title="Thêm"
                aria-label={`Thao tác với ${c.nickname || c.name}`}
                aria-haspopup="menu"
                onClick={(e) => {
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  if (menu?.conv.id === c.id) setMenu(null);
                  else openMenu(c, r.right - 4, r.bottom + 4);
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <circle cx="5" cy="12" r="1.8" />
                  <circle cx="12" cy="12" r="1.8" />
                  <circle cx="19" cy="12" r="1.8" />
                </svg>
              </button>
            </div>
          ))}
          {contactHits.length > 0 && (
            <>
              <div className="conv-section muted small">Trong danh bạ – chưa nhắn</div>
              {contactHits.map((h) => (
                <button
                  key={`${h.zaloAccountId}:${h.uid}`}
                  className="conv conv-contact"
                  onClick={() => openContact(h)}
                  disabled={h.taken || openingContact === `${h.zaloAccountId}:${h.uid}`}
                  title={h.taken ? "Khách này đang do nhân viên khác phụ trách" : "Mở hội thoại mới với người này"}
                >
                  <Avatar name={h.name} src={h.avatar} size={42} />
                  <div className="conv-main">
                    <div className="conv-top">
                      <b>{h.name}</b>
                    </div>
                    <div className="conv-preview muted">{h.taken ? "Người khác đang phụ trách" : h.phone ? `${h.phone} · bấm để nhắn tin` : "Bấm để nhắn tin"}</div>
                    <div className="conv-tags">
                      <span className="tag tag-acc">{h.accountName}</span>
                      <span className="tag tag-group">Danh bạ</span>
                    </div>
                  </div>
                </button>
              ))}
            </>
          )}
        </div>
      </aside>

      {menu && (
        <ConvMenu
          key={menu.conv.id}
          state={{ ...menu, conv: convs.find((x) => x.id === menu.conv.id) ?? menu.conv }}
          user={user}
          pinned={pins.has(menu.conv.id)}
          mutedUntil={mutes.get(menu.conv.id) ?? null}
          hidden={hidden.has(menu.conv.id)}
          onClose={() => setMenu(null)}
          onTogglePin={() => togglePin(menu.conv.id)}
          onConvChange={updateConv}
          onMuted={(until) =>
            setMutes((m) => {
              const n = new Map(m);
              if (until) n.set(menu.conv.id, until);
              else n.delete(menu.conv.id);
              return n;
            })
          }
          onHidden={(on) => {
            const id = menu.conv.id;
            const n = new Set(hiddenRef.current);
            if (on) n.add(id);
            else n.delete(id);
            hiddenRef.current = n;
            setHidden(n);
            if (on) {
              setPins((s) => {
                const p = new Set(s);
                p.delete(id);
                return p;
              });
              if (!search) setConvs((l) => l.filter((x) => x.id !== id));
              if (selectedId === id) closeConv();
            }
          }}
        />
      )}

      {selected ? (
        <ConversationPane
          key={selected.id}
          conv={selected}
          messages={messages}
          user={user}
          account={accounts.find((a) => a.id === selected.zaloAccountId)}
          pinned={pins.has(selected.id)}
          onTogglePin={() => togglePin(selected.id)}
          aiStatus={aiStatus}
          onBack={closeConv}
          onSent={(m) => setMessages((ms) => (ms.some((x) => x.id === m.id) ? ms : [...ms, m]))}
          onReactions={(id, reactions) => setMessages((ms) => ms.map((m) => (m.id === id ? { ...m, reactions } : m)))}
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
  onReactions,
  onConvChange,
  pinned,
  onTogglePin,
  aiStatus,
  onBack,
}: {
  onBack: () => void;
  aiStatus: AiStatus | null;
  conv: Conversation;
  messages: Message[];
  user: User;
  account: ZaloAccount | undefined;
  pinned: boolean;
  onTogglePin: () => void;
  onSent: (m: Message) => void;
  onReactions: (messageId: number, reactions: MessageReaction[]) => void;
  onConvChange: (c: Conversation | { id: number; removed: true }) => void;
}) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  // Cột bên phải như Zalo: thông tin hội thoại hoặc tìm tin nhắn (nhớ lựa chọn theo trình duyệt)
  // Điện thoại: không tự mở (khung thông tin phủ cả màn hình)
  const [side, setSideState] = useState<"info" | "search" | null>(() => (!isMobile() && localStorage.getItem(SIDE_KEY) === "info" ? "info" : null));
  const setSide = (s: "info" | "search" | null) => {
    setSideState(s);
    if (s !== "search") localStorage.setItem(SIDE_KEY, s ?? "");
  };
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [qrManage, setQrManage] = useState(false);
  const [qrActive, setQrActive] = useState(0);
  const [uploading, setUploading] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [flash, setFlash] = useState<number | null>(null);
  const quick = useQuickReplies();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const imageRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const isAdmin = user.role === "admin";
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

  const send = async (override?: string) => {
    const t = (override ?? text).trim();
    if (!t || sending) return;
    setSending(true);
    try {
      const m = await api<Message>("POST", `/conversations/${conv.id}/messages`, { text: t });
      onSent(m);
      if (override === undefined) setText("");
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setSending(false);
    }
  };

  // Gửi ảnh / tệp (nút trên thanh công cụ, dán ảnh, kéo thả vào khung chat)
  const sendFiles = async (files: File[]) => {
    if (!conv.perms.canSend || !files.length) return;
    setUploading((n) => n + files.length);
    for (const f of files) {
      try {
        if (f.size > 25_000_000) throw new Error(`${f.name}: tệp quá lớn (tối đa 25 MB)`);
        const m = await api<Message>("POST", `/conversations/${conv.id}/attachments`, await readForUpload(f));
        onSent(m);
      } catch (e) {
        toast(errText(e), "err");
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...e.clipboardData.files];
    if (files.length) {
      e.preventDefault();
      void sendFiles(files);
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    void sendFiles([...e.dataTransfer.files]);
  };

  // Tin nhắn nhanh: gõ "/" (đầu dòng hoặc sau dấu cách) để mở danh sách, như Zalo
  const qrMatch = /(^|\s)\/([\p{L}\p{N}_-]*)$/u.exec(text);
  const qrQuery = qrMatch ? qrMatch[2]!.toLowerCase() : null;
  const qrItems: QuickReply[] =
    qrQuery === null ? [] : quick.list.filter((q) => q.shortcut.includes(qrQuery) || (qrQuery.length > 1 && q.text.toLowerCase().includes(qrQuery))).slice(0, 8);
  const pickQuick = (q: QuickReply) => {
    setText((t) => t.replace(/(^|\s)\/[\p{L}\p{N}_-]*$/u, (_m, pre: string) => `${pre}${q.text}`));
    setQrActive(0);
    inputRef.current?.focus();
  };
  const insertAtCaret = (s: string) => {
    const el = inputRef.current;
    if (!el) return setText((t) => t + s);
    const [a, b] = [el.selectionStart ?? text.length, el.selectionEnd ?? text.length];
    setText(text.slice(0, a) + s + text.slice(b));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + s.length, a + s.length);
    });
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (qrQuery !== null && qrItems.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setQrActive((i) => (i + (e.key === "ArrowDown" ? 1 : qrItems.length - 1)) % qrItems.length);
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
        e.preventDefault();
        pickQuick(qrItems[Math.min(qrActive, qrItems.length - 1)]!);
        return;
      }
    }
    if (e.key === "Escape" && qrQuery !== null) {
      setText((t) => t.replace(/\/[\p{L}\p{N}_-]*$/u, ""));
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  /** Nhảy tới một tin (từ kết quả tìm kiếm) và nháy sáng. */
  const jumpTo = (m: Message) => {
    const el = listRef.current?.querySelector(`[data-mid="${m.id}"]`);
    if (!el) {
      toast(`Tin lúc ${fmtDateTime(m.ts)} cũ hơn phần đang hiển thị`);
      return;
    }
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    setFlash(m.id);
    setTimeout(() => setFlash((f) => (f === m.id ? null : f)), 1800);
  };
  const react = async (m: Message, icon: string) => {
    try {
      const r = await api<{ reactions: MessageReaction[] }>("POST", `/conversations/${conv.id}/messages/${m.id}/reactions`, { icon });
      onReactions(m.id, r.reactions);
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const copy = (m: Message) =>
    void navigator.clipboard
      .writeText(m.text ?? m.attachment?.href ?? "")
      .then(() => toast("Đã sao chép"))
      .catch(() => toast("Không sao chép được", "err"));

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

  const [aiBusy, setAiBusy] = useState(false);
  const setAiMode = async (mode: "on" | "off") => {
    setAiBusy(true);
    try {
      onConvChange(await api<Conversation>("PUT", `/conversations/${conv.id}/ai`, { mode }));
      toast(mode === "on" ? `Đã giao cho ${aiStatus?.botName || "trợ lý AI"} trả lời khách` : "Đã lấy lại quyền trả lời từ AI");
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setAiBusy(false);
    }
  };
  const aiHolds = conv.ai.mode === "on";
  const showAi = conv.threadType === "user" && (aiHolds || !!aiStatus?.enabled);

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
          <button className="icon-btn m-only pane-back" onClick={onBack} aria-label="Quay lại danh sách">
            <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 5.5 8.5 12l6.5 6.5" />
            </svg>
          </button>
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
          <div className="head-tools">
            <button className={`icon-btn ${side === "search" ? "on" : ""}`} onClick={() => setSide(side === "search" ? null : "search")} title="Tìm tin nhắn" aria-label="Tìm tin nhắn">
              <ToolIcon name="search" />
            </button>
            <button className={`icon-btn ${side === "info" ? "on" : ""}`} onClick={() => setSide(side === "info" ? null : "info")} title="Thông tin hội thoại" aria-label="Thông tin hội thoại">
              <ToolIcon name="panel" />
            </button>
          </div>
        </header>

        {offline && (
          <div className="banner banner-warn">
            Số Zalo “{account.displayName}” đang <StatusDot status={account.status} withLabel />. Chưa gửi được tin cho tới khi kết nối lại.
          </div>
        )}

        <div
          className={`messages ${dragOver ? "drag-over" : ""}`}
          ref={listRef}
          onDragOver={(e) => {
            if (conv.perms.canSend && e.dataTransfer.types.includes("Files")) {
              e.preventDefault();
              setDragOver(true);
            }
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          // Ảnh tải xong làm khung cao thêm: nếu đang ở gần cuối thì giữ ở cuối như Zalo
          onLoadCapture={(e) => {
            const el = e.currentTarget;
            if (el.scrollHeight - el.scrollTop - el.clientHeight < 500) el.scrollTop = el.scrollHeight;
          }}
        >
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
                <div className={`msg-row ${m.direction} ${first ? "first" : ""} ${flash === m.id ? "flash" : ""}`} data-mid={m.id}>
                  {m.direction === "in" && (
                    <div className="msg-avatar">{first && <Avatar name={isGroup ? (m.senderName ?? "?") : conv.name} src={isGroup ? null : conv.avatar} size={36} />}</div>
                  )}
                  <div className="msg">
                    {first && isGroup && m.direction === "in" && <div className="msg-sender">{m.senderName}</div>}
                    <div
                      className={`bubble ${media ? "media" : ""} ${m.reactions?.length ? "reacted" : ""}`}
                      title={`${fmtDateTime(m.ts)}${m.direction === "out" ? ` · ${senderLabel(m)}` : ""}`}
                    >
                      <MessageBody m={m} />
                      {last && (
                        <div className="bubble-time">
                          {m.direction === "out" && m.auto && <span>🤖 Tự động</span>}
                          {m.direction === "out" && m.ai && <span className="ai-badge">✨ AI · {m.sentBy?.name ?? "Trợ lý"}</span>}
                          {m.direction === "out" && !m.auto && !m.ai && m.sentBy?.name && <span>{m.sentBy.name}</span>}
                          <span>{new Date(m.ts).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}</span>
                        </div>
                      )}
                      <MessageReactions reactions={m.reactions ?? []} canReact={conv.perms.canSend} onReact={(icon) => react(m, icon)} />
                    </div>
                    <div className="msg-actions">
                      <button onClick={() => copy(m)} title="Sao chép" aria-label="Sao chép tin nhắn">
                        <ToolIcon name="copy" size={16} />
                      </button>
                    </div>
                  </div>
                </div>
              </Fragment>
            );
          })}
        </div>

        {showAi && !aiHolds && conv.ai.handoffReason && (
          <div className="ai-handoff-note small">
            🤖 AI đã chuyển khách cho nhân viên: <b>{conv.ai.handoffReason}</b>
            {conv.ai.changedAt && <span className="muted"> · {fmtDateTime(conv.ai.changedAt)}</span>}
          </div>
        )}
        <div className="assign-bar">
          {showAi && (
            <div className={`ai-holder ${aiHolds ? "on" : ""}`} title={aiHolds ? "Trợ lý AI đang tự trả lời khách này" : "Nhân viên phụ trách đang trả lời khách này"}>
              <span className="ai-holder-label">{aiHolds ? `🤖 ${aiStatus?.botName || "AI"} đang trả lời` : "👤 Nhân viên đang giữ"}</span>
              {conv.perms.canSend && (
                <label className="switch" title={aiHolds ? "Tắt: nhân viên phụ trách lấy lại quyền trả lời" : "Bật: giao cho trợ lý AI tự trả lời"}>
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label="AI trả lời"
                    checked={aiHolds}
                    disabled={aiBusy || (!aiHolds && !aiStatus?.ready)}
                    onChange={(e) => void setAiMode(e.target.checked ? "on" : "off")}
                  />
                  <span className="switch-track" />
                  <span className="small">AI trả lời</span>
                </label>
              )}
            </div>
          )}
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
            {/* Thanh công cụ như Zalo PC: biểu tượng cảm xúc, gửi ảnh, đính kèm file, tin nhắn nhanh */}
            <div className="composer-tools">
              <button className={`tool-btn ${emojiOpen ? "on" : ""}`} onClick={() => setEmojiOpen((o) => !o)} title="Biểu tượng cảm xúc" aria-label="Biểu tượng cảm xúc">
                <ToolIcon name="emoji" />
              </button>
              <button className="tool-btn" onClick={() => imageRef.current?.click()} title="Gửi hình ảnh" aria-label="Gửi hình ảnh">
                <ToolIcon name="image" />
              </button>
              <button className="tool-btn" onClick={() => fileRef.current?.click()} title="Đính kèm file" aria-label="Đính kèm file">
                <ToolIcon name="attach" />
              </button>
              <button
                className="tool-btn"
                onClick={() => {
                  if (qrQuery === null) setText((t) => (t && !/\s$/.test(t) ? `${t} /` : `${t}/`));
                  inputRef.current?.focus();
                }}
                title="Tin nhắn nhanh (gõ /)"
                aria-label="Tin nhắn nhanh"
              >
                <ToolIcon name="bolt" />
              </button>
              {uploading > 0 && <span className="muted small">Đang gửi {uploading} tệp…</span>}
              <input ref={imageRef} type="file" accept="image/jpeg,image/png,image/gif,image/webp" multiple hidden onChange={(e) => (void sendFiles([...(e.target.files ?? [])]), (e.target.value = ""))} />
              <input ref={fileRef} type="file" multiple hidden onChange={(e) => (void sendFiles([...(e.target.files ?? [])]), (e.target.value = ""))} />
              {emojiOpen && (
                <EmojiPicker
                  onPick={(e) => {
                    insertAtCaret(e);
                    setEmojiOpen(false);
                  }}
                  onClose={() => setEmojiOpen(false)}
                />
              )}
            </div>
            <div className="composer-input">
              {qrQuery !== null && <QuickReplyPopup items={qrItems} active={Math.min(qrActive, Math.max(qrItems.length - 1, 0))} onPick={pickQuick} onManage={() => setQrManage(true)} />}
              <textarea
                ref={inputRef}
                placeholder={`Nhập @, tin nhắn tới ${conv.nickname || conv.name}`}
                title="Enter để gửi, Shift+Enter để xuống dòng, / để chèn tin nhắn nhanh"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setQrActive(0);
                }}
                onKeyDown={onKey}
                onPaste={onPaste}
                rows={1}
              />
              <button className="tool-btn" onClick={() => setEmojiOpen((o) => !o)} title="Biểu tượng cảm xúc" aria-label="Chèn biểu tượng cảm xúc">
                <ToolIcon name="emoji" />
              </button>
              {text.trim() ? (
                <button className="send-btn" onClick={() => void send()} disabled={sending} title="Gửi (Enter)" aria-label="Gửi">
                  <ToolIcon name="send" />
                </button>
              ) : (
                <button className="send-btn like" onClick={() => void send("👍")} disabled={sending} title="Gửi nhanh 👍" aria-label="Gửi biểu tượng thích">
                  👍
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="composer readonly muted">🔒 Bạn chỉ có quyền xem hội thoại trên số Zalo này.</div>
        )}
      </section>
      {side === "info" && <InfoPanel conv={conv} onChange={onConvChange} pinned={pinned} onTogglePin={onTogglePin} onSearch={() => setSide("search")} onClose={() => setSide(null)} mediaKey={messages.length} />}
      {side === "search" && <SearchPanel convId={conv.id} onJump={jumpTo} onClose={() => setSide(null)} />}
      {qrManage && <QuickReplyManager isAdmin={isAdmin} onClose={() => setQrManage(false)} onChanged={quick.reload} />}
    </>
  );
}

/** Người gửi của một tin (để gom cụm): khách, nhân viên, kịch bản tự động hoặc app Zalo trên điện thoại. */
const authorKey = (m: Message) => (m.direction === "in" ? `in:${m.senderName ?? ""}` : m.auto ? "auto" : m.ai ? "ai" : m.sentBy ? `u${m.sentBy.id || m.sentBy.name}` : "native");
const sameBlock = (a: Message, b: Message) => a.direction === b.direction && authorKey(a) === authorKey(b) && b.ts - a.ts < 5 * 60_000;
const senderLabel = (m: Message) => (m.auto ? "Tự động" : m.ai ? `Trợ lý AI ${m.sentBy?.name ?? ""}` : m.sentBy ? `Nhân viên ${m.sentBy.name ?? ""}` : "Gửi từ app Zalo trên điện thoại");
function dayLabel(ts: number) {
  const d = new Date(ts).toDateString();
  if (d === new Date().toDateString()) return "Hôm nay";
  if (d === new Date(Date.now() - 86_400_000).toDateString()) return "Hôm qua";
  return new Date(ts).toLocaleDateString("vi-VN", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
}

const ONLY_EMOJI = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\uFE0F|\u200D|\s)+$/u;

function MessageBody({ m }: { m: Message }) {
  const a = m.attachment;
  if (m.msgType === "chat.photo" && a?.href) {
    return (
      <a href={a.href} target="_blank" rel="noreferrer">
        <img className="msg-img" src={a.thumb || a.href} alt="Hình ảnh" referrerPolicy="no-referrer" />
      </a>
    );
  }
  if (m.msgType === "share.file") {
    const size = (a as { size?: unknown } | null)?.size;
    return (
      <a className="msg-file" href={a?.href ?? undefined} target="_blank" rel="noreferrer" title={a?.href ? "Mở / tải tệp" : "Đang tải lên Zalo"}>
        <span className="file-ic">
          <ToolIcon name="file" size={22} />
        </span>
        <span className="file-meta">
          <b>{a?.title ?? m.text ?? "Tệp"}</b>
          {typeof size === "number" && <span className="muted small">{size > 1_000_000 ? `${(size / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1000))} KB`}</span>}
        </span>
      </a>
    );
  }
  if (m.msgType === "chat.photo" && !a?.href) return <span className="muted">🖼 Đang gửi ảnh…</span>;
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
  const text = zaloEmoji(m.text);
  // Tin chỉ có 1–3 biểu tượng: hiện to như Zalo
  const onlyEmoji = !!text && text.length <= 24 && ONLY_EMOJI.test(text) && [...text.matchAll(/\p{Extended_Pictographic}/gu)].length <= 3;
  return <span className={`msg-text ${onlyEmoji ? "msg-emoji" : ""}`}>{text ?? labelFor(m.msgType)}</span>;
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

function InfoPanel({
  conv,
  onChange,
  pinned,
  onTogglePin,
  onSearch,
  onClose,
  mediaKey,
}: {
  conv: Conversation;
  onChange: (c: Conversation) => void;
  pinned: boolean;
  onTogglePin: () => void;
  onSearch: () => void;
  onClose: () => void;
  mediaKey: number;
}) {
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
      <div className="side-head center">
        <button className="icon-btn m-only side-close" onClick={onClose} aria-label="Đóng">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 5.5 8.5 12l6.5 6.5" />
          </svg>
        </button>
        <b>Thông tin hội thoại</b>
      </div>
      <div className="info-card">
        <Avatar name={conv.name} src={conv.avatar} size={64} />
        <b>{conv.nickname || conv.name}</b>
        <span className="muted small">{conv.threadType === "group" ? "Nhóm" : (conv.phone ?? "Chưa có SĐT")}</span>
      </div>
      <div className="info-actions">
        <button onClick={onTogglePin} className={pinned ? "on" : ""}>
          <span>
            <ToolIcon name="pin" size={20} />
          </span>
          {pinned ? "Bỏ ghim hội thoại" : "Ghim hội thoại"}
        </button>
        <button onClick={onSearch}>
          <span>
            <ToolIcon name="search" size={20} />
          </span>
          Tìm tin nhắn
        </button>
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
      {conv.threadType === "user" && <OrdersPanel conv={conv} readOnly={readOnly} />}
      {conv.threadType === "user" && <CarePanel convId={conv.id} readOnly={readOnly} />}
      {conv.threadType === "group" && <GroupPanel convId={conv.id} />}
      <MediaSections convId={conv.id} refreshKey={mediaKey} />
      <h4>Lịch sử phân công</h4>
      <ul className="log">
        {log.length === 0 && <li className="muted small">Chưa có</li>}
        {log.map((l) => (
          <li key={l.id}>
            <span className={l.action === "assign" ? "ok" : "warn"}>{l.action === "assign" ? "Giao cho" : "Gỡ"}</span> <b>{l.user_name}</b>
            {l.reason === "handover" && <span className="muted"> (bàn giao)</span>}
            {l.reason === "transfer" && <span className="muted"> (chuyển khách)</span>}
            {l.reason === "unit_move" && <span className="muted"> (chuyển sang cơ sở khác)</span>}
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

function BellOff() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8.7 3.9A6 6 0 0 1 18 9c0 3.5.8 5.6 1.6 6.9M17 17H4.5S6 15.5 6 9.5" />
      <path d="M10.3 20a2 2 0 0 0 3.4 0M3 3l18 18" />
    </svg>
  );
}

/** Biểu tượng nhóm (2–3 người) để phân biệt hội thoại nhóm với hội thoại cá nhân trong danh sách. */
function GroupIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="7.5" r="3" />
      <path d="M6.5 20a5.5 5.5 0 0 1 11 0" />
      <path d="M5.2 12.6a2.3 2.3 0 1 1 .3-4.5M18.8 12.6a2.3 2.3 0 1 0-.3-4.5M1.8 18.5a4 4 0 0 1 3.4-3.8M22.2 18.5a4 4 0 0 0-3.4-3.8" />
    </svg>
  );
}

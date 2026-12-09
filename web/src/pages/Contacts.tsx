import { useCallback, useEffect, useState } from "react";
import { NavIcon } from "../components/icons.tsx";
import { api, fmtDateTime, fmtTime, type ContactAccount, type ContactPage } from "../api.ts";
import { Avatar, errText, StatusDot, useToast } from "../components/ui.tsx";

type Filter = "all" | "chatted" | "never";
type Kind = "all" | "user" | "group";

/** Danh bạ (bạn bè Zalo) của từng số Zalo, đồng bộ từ Zalo về. */
export function ContactsPage({ canManageGroups }: { canManageGroups: boolean }) {
  const isAdmin = canManageGroups;
  const toast = useToast();
  const [accounts, setAccounts] = useState<ContactAccount[] | null>(null);
  const [accountId, setAccountId] = useState<number | null>(null);
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [kind, setKind] = useState<Kind>("all");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ContactPage | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);

  const loadAccounts = useCallback(async () => {
    try {
      const list = await api<ContactAccount[]>("GET", "/contacts/accounts");
      setAccounts(list);
      setAccountId((cur) => (cur && list.some((a) => a.id === cur) ? cur : (list[0]?.id ?? null)));
    } catch (e) {
      toast(errText(e), "err");
    }
  }, [toast]);
  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  // Gõ tìm: chờ người dùng ngừng gõ rồi mới tải
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    if (!accountId) return setData(null);
    try {
      const p = new URLSearchParams({ accountId: String(accountId), page: String(page), filter, kind });
      if (search) p.set("q", search);
      setData(await api<ContactPage>("GET", `/contacts?${p}`));
    } catch (e) {
      toast(errText(e), "err");
    }
  }, [accountId, page, filter, kind, search, toast]);
  useEffect(() => {
    void load();
  }, [load]);

  const acc = accounts?.find((a) => a.id === accountId) ?? null;

  const sync = async () => {
    if (!acc) return;
    setSyncing(true);
    try {
      const r = await api<{ count: number; groups: number | null }>("POST", "/contacts/sync", { accountId: acc.id });
      toast(`Đã đồng bộ ${r.count} người${r.groups !== null ? ` và ${r.groups} nhóm` : ""} của số Zalo “${acc.displayName}”`);
      await loadAccounts();
      await load();
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setSyncing(false);
    }
  };

  const openChat = async (uid: string, conversationId: number | null) => {
    if (conversationId) {
      location.hash = `#/chat?c=${conversationId}`;
      return;
    }
    if (!acc) return;
    setOpening(uid);
    try {
      const r = await api<{ conversationId: number }>("POST", "/contacts/chat", { accountId: acc.id, uid });
      location.hash = `#/chat?c=${r.conversationId}`;
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setOpening(null);
    }
  };

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h2 className="page-title">
            <NavIcon name="contacts" />
            Danh bạ
          </h2>
          <p className="muted">
            Bạn bè và nhóm Zalo của từng số Zalo, đồng bộ từ Zalo về. Bấm <b>Nhắn tin</b> để mở hội thoại ngay trong SaleKit.
          </p>
        </div>
        {isAdmin && (
          <a className="btn" href="#/groups">
            <NavIcon name="groups" /> Quản lý nhóm & gửi hàng loạt
          </a>
        )}
      </header>

      {accounts && accounts.length === 0 && (
        <div className="card empty">
          <div className="empty-icon">📇</div>
          <div className="muted">Bạn chưa được cấp quyền vào số Zalo nào.</div>
        </div>
      )}

      {accounts && accounts.length > 0 && (
        <>
          <div className="contact-accounts">
            {accounts.map((a) => (
              <button key={a.id} className={`contact-acc ${a.id === accountId ? "on" : ""}`} onClick={() => (setAccountId(a.id), setPage(1))}>
                <Avatar name={a.displayName} src={a.avatar} size={32} />
                <span className="contact-acc-text">
                  <b>
                    <StatusDot status={a.connected ? "connected" : a.status} /> {a.displayName}
                  </b>
                  <span className="muted small">
                    {a.syncedAt ? `${a.count} người` : "Chưa đồng bộ"}
                    {a.groupCount > 0 && ` · ${a.groupCount} nhóm`}
                    {a.syncedAt && ` · ${fmtTime(a.syncedAt)}`}
                  </span>
                </span>
              </button>
            ))}
          </div>

          {acc && (
            <div className="card contact-card">
              <div className="contact-toolbar">
                <input className="contact-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm theo tên hoặc số điện thoại…" />
                <div className="filters">
                  {(
                    [
                      ["all", "Tất cả"],
                      ["user", "Cá nhân"],
                      ["group", "Nhóm"],
                    ] as [Kind, string][]
                  ).map(([k, label]) => (
                    <button key={k} className={`chip ${kind === k ? "on" : ""}`} onClick={() => (setKind(k), setPage(1))}>
                      {label}
                    </button>
                  ))}
                </div>
                <div className="filters">
                  {(
                    [
                      ["all", "Mọi trạng thái"],
                      ["chatted", "Đã nhắn"],
                      ["never", "Chưa nhắn"],
                    ] as [Filter, string][]
                  ).map(([k, label]) => (
                    <button key={k} className={`chip ${filter === k ? "on" : ""}`} onClick={() => (setFilter(k), setPage(1))}>
                      {label}
                    </button>
                  ))}
                </div>
                <span className="grow" />
                <span className="muted small">{acc.syncedAt ? `Cập nhật ${fmtDateTime(acc.syncedAt)}` : ""}</span>
                <button className="btn btn-primary" onClick={sync} disabled={syncing || !acc.connected} title={acc.connected ? "" : "Số Zalo đang mất kết nối"}>
                  {syncing ? "Đang đồng bộ…" : "↻ Đồng bộ danh bạ"}
                </button>
              </div>

              {!acc.syncedAt && acc.groupCount === 0 ? (
                <div className="empty">
                  <div className="empty-icon">📇</div>
                  <div>Chưa có danh bạ của số này.</div>
                  <div className="muted small">Bấm “Đồng bộ danh bạ” để lấy danh sách bạn bè{isAdmin ? " và nhóm" : ""} từ Zalo về.</div>
                </div>
              ) : data && data.items.length === 0 ? (
                <div className="empty">
                  <div className="muted">Không có ai phù hợp.</div>
                </div>
              ) : (
                data && (
                  <>
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Tên</th>
                          <th>Số điện thoại / thành viên</th>
                          <th>Hội thoại</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {data.items.map((c) => (
                          <tr key={`${c.kind}-${c.uid}`}>
                            <td>
                              <div className="row gap">
                                <Avatar name={c.name} src={c.avatar} size={32} />
                                <div>
                                  <b>{c.name}</b> {c.kind === "group" && <span className="tag tag-group">Nhóm</span>}
                                  {c.zaloName && c.zaloName !== c.name && <div className="muted small">Tên Zalo: {c.zaloName}</div>}
                                </div>
                              </div>
                            </td>
                            <td>
                              {c.kind === "group" ? (
                                c.memberCount !== null ? (
                                  `${c.memberCount} thành viên`
                                ) : (
                                  <span className="muted small">—</span>
                                )
                              ) : (
                                (c.phone ?? <span className="muted small">—</span>)
                              )}
                            </td>
                            <td>
                              {c.kind === "group" ? (
                                c.lastMessageAt ? (
                                  <span className="ok small">Tin gần nhất {fmtTime(c.lastMessageAt)}</span>
                                ) : (
                                  <span className="muted small">Chưa có tin</span>
                                )
                              ) : c.conversationId ? (
                                <span className="ok small">Đã nhắn{c.lastMessageAt ? ` · ${fmtTime(c.lastMessageAt)}` : ""}</span>
                              ) : c.chatted ? (
                                <span className="muted small">Người khác phụ trách</span>
                              ) : (
                                <span className="muted small">Chưa nhắn</span>
                              )}
                            </td>
                            <td className="actions">
                              {(c.conversationId || !c.chatted) && (
                                <button className="btn btn-sm" onClick={() => openChat(c.uid, c.conversationId)} disabled={opening === c.uid}>
                                  {c.conversationId ? "Mở hội thoại" : "Nhắn tin"}
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="contact-pager">
                      <span className="muted small">{data.total} mục</span>
                      {pages > 1 && (
                        <span className="row gap">
                          <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                            ‹ Trước
                          </button>
                          <span className="small">
                            Trang {page}/{pages}
                          </span>
                          <button className="btn btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                            Sau ›
                          </button>
                        </span>
                      )}
                    </div>
                  </>
                )
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import { NavIcon } from "../../components/icons.tsx";
import { api, fmtDateTime, type ZaloAccount } from "../../api.ts";
import { errText, useToast } from "../../components/ui.tsx";

type Keyword = { id: number; pattern: string; zaloAccountId: number | null; accountName: string | null; createdAt: number };
type Violation = { id: number; keyword: string; text: string; at: number; user_name: string; conversation_name: string };

export function KeywordsPage() {
  const toast = useToast();
  const [items, setItems] = useState<Keyword[]>([]);
  const [violations, setViolations] = useState<Violation[]>([]);
  const [accounts, setAccounts] = useState<ZaloAccount[]>([]);
  const [patterns, setPatterns] = useState("");
  const [accountId, setAccountId] = useState<number | "">("");

  const load = useCallback(async () => {
    try {
      const [k, v, a] = await Promise.all([
        api<Keyword[]>("GET", "/keywords"),
        api<Violation[]>("GET", "/keywords/violations"),
        api<ZaloAccount[]>("GET", "/zalo-accounts"),
      ]);
      setItems(k);
      setViolations(v);
      setAccounts(a);
    } catch (e) {
      toast(errText(e), "err");
    }
  }, [toast]);
  useEffect(() => {
    void load();
  }, [load]);

  const add = async () => {
    try {
      const r = await api<{ added: number }>("POST", "/keywords", { patterns, zaloAccountId: accountId === "" ? null : accountId });
      toast(`Đã thêm ${r.added} từ khoá`);
      setPatterns("");
      await load();
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  const remove = async (id: number) => {
    try {
      await api("DELETE", `/keywords/${id}`);
      await load();
    } catch (e) {
      toast(errText(e), "err");
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h2 className="page-title">
            <NavIcon name="keywords" />
            Từ khoá cấm
          </h2>
          <p className="muted">
            Tin nhắn chứa từ khoá cấm sẽ <b>bị chặn, không gửi tới khách</b> và được ghi lại. So khớp không phân biệt hoa thường và dấu tiếng Việt (“chuyển khoản” chặn cả “CHUYEN
            KHOAN”).
          </p>
        </div>
      </header>

      <div className="two-col">
        <div className="card pad">
          <h4>Thêm từ khoá</h4>
          <textarea rows={6} value={patterns} onChange={(e) => setPatterns(e.target.value)} placeholder={"Mỗi dòng một từ khoá, ví dụ:\nchuyển khoản riêng\nzalo cá nhân\nsđt riêng"} />
          <label>
            Áp dụng cho
            <select value={accountId} onChange={(e) => setAccountId(e.target.value === "" ? "" : Number(e.target.value))}>
              <option value="">Mọi số Zalo</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.displayName}
                </option>
              ))}
            </select>
          </label>
          <button className="btn btn-primary" onClick={add} disabled={!patterns.trim()}>
            Thêm
          </button>
          <h4>Đang chặn ({items.length})</h4>
          <ul className="kw-list">
            {items.map((k) => (
              <li key={k.id}>
                <span>
                  <b>{k.pattern}</b> <span className="muted small">{k.accountName ?? "mọi số"}</span>
                </span>
                <button className="icon-btn" onClick={() => remove(k.id)} title="Xoá">
                  ✕
                </button>
              </li>
            ))}
            {items.length === 0 && <li className="muted small">Chưa có từ khoá nào</li>}
          </ul>
        </div>
        <div className="card pad">
          <h4>Tin nhắn đã bị chặn gần đây</h4>
          {violations.length === 0 ? (
            <p className="muted small">Chưa có vi phạm nào.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Nhân viên</th>
                  <th>Khách</th>
                  <th>Từ khoá</th>
                  <th>Nội dung</th>
                  <th>Lúc</th>
                </tr>
              </thead>
              <tbody>
                {violations.map((v) => (
                  <tr key={v.id}>
                    <td>{v.user_name}</td>
                    <td>{v.conversation_name}</td>
                    <td>
                      <span className="tag tag-warn">{v.keyword}</span>
                    </td>
                    <td className="small">{v.text}</td>
                    <td className="muted small">{fmtDateTime(v.at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

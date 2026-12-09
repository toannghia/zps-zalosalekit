import { useCallback, useEffect, useState } from "react";
import { NavIcon } from "../../components/icons.tsx";
import { api, fmtDateTime } from "../../api.ts";
import { errText, useToast } from "../../components/ui.tsx";

type HandoffKind = "negotiation" | "complaint" | "unsure" | "human_request";
type Settings = {
  enabled: boolean;
  provider: string;
  model: string;
  baseUrl: string;
  botName: string;
  tone: string;
  faq: string;
  useUnitInfo: boolean;
  useServices: boolean;
  useKnowledge: boolean;
  historyCount: number;
  handoff: Record<HandoffKind, boolean>;
  handoffMessage: string;
  replyDelaySec: number;
  maxRepliesPerHour: number;
  accountDailyCap: number;
  hasApiKey: boolean;
  apiKeyHint: string | null;
  ready: boolean;
};
type Provider = { id: string; label: string; needsKey: boolean; baseUrlEditable: boolean; models: { id: string; label: string }[] };
type SettingsResp = { settings: Settings; providers: Provider[]; handoffKinds: { id: HandoffKind; label: string }[] };
type Doc = { id: number; title: string; content: string; enabled: boolean; updatedAt: number; updatedBy: string | null };
type AiEvent = {
  id: number;
  conversationId: number;
  conversationName: string;
  kind: string;
  reason: string | null;
  detail: string | null;
  model: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
  actorName: string | null;
  at: number;
};

type Tab = "settings" | "knowledge" | "try" | "log";
const TABS: { id: Tab; label: string }[] = [
  { id: "settings", label: "⚙ Cài đặt" },
  { id: "knowledge", label: "📚 Kiến thức" },
  { id: "try", label: "💬 Thử hỏi AI" },
  { id: "log", label: "📋 Nhật ký" },
];
const KIND_LABEL: Record<string, string> = {
  reply: "✨ Đã trả lời",
  handoff: "👤 Chuyển nhân viên",
  blocked: "⛔ Bị chặn",
  error: "⚠ Lỗi",
  skipped: "Bỏ qua",
  on: "Bật AI",
  off: "Tắt AI",
};

export function AiPage() {
  const [tab, setTab] = useState<Tab>("settings");
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h2 className="page-title">
            <NavIcon name="ai" />
            Trợ lý AI
          </h2>
          <p className="muted">
            Nhân viên bật <b>AI trả lời</b> ở thanh Phụ trách của từng khách. AI trả lời dựa trên thông tin đơn vị, dịch vụ, câu hỏi thường gặp và kho kiến thức dưới đây; gặp khách{" "}
            <b>mặc cả, khiếu nại, xin gặp người</b> hoặc câu hỏi AI không chắc thì tự trả lại cho nhân viên phụ trách.
          </p>
        </div>
      </header>
      <div className="filters care-tabs">
        {TABS.map((t) => (
          <button key={t.id} className={`chip ${tab === t.id ? "on" : ""}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "settings" && <SettingsTab />}
      {tab === "knowledge" && <KnowledgeTab />}
      {tab === "try" && <TryTab />}
      {tab === "log" && <LogTab />}
    </div>
  );
}

function SettingsTab() {
  const toast = useToast();
  const [data, setData] = useState<SettingsResp | null>(null);
  const [f, setF] = useState<Settings | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    api<SettingsResp>("GET", "/ai/settings")
      .then((r) => {
        setData(r);
        setF(r.settings);
      })
      .catch((e) => toast(errText(e), "err"));
  }, [toast]);
  if (!data || !f) return null;
  const provider = data.providers.find((p) => p.id === f.provider) ?? data.providers[0]!;
  const save = async (extra: Record<string, unknown> = {}) => {
    setSaving(true);
    try {
      const { hasApiKey: _h, apiKeyHint: _k, ready: _r, ...rest } = f;
      const s = await api<Settings>("PUT", "/ai/settings", { ...rest, ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}), ...extra });
      setF(s);
      setApiKey("");
      toast("Đã lưu cài đặt trợ lý AI");
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setSaving(false);
    }
  };
  const num = (k: "historyCount" | "replyDelaySec" | "maxRepliesPerHour" | "accountDailyCap", label: string, hint?: string) => (
    <label>
      {label}
      <input type="number" min={0} value={f[k]} onChange={(e) => setF({ ...f, [k]: Number(e.target.value) })} />
      {hint && <span className="muted small">{hint}</span>}
    </label>
  );
  return (
    <div className="card" style={{ maxWidth: 720 }}>
      <div className="form">
        <label className="check">
          <input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} />
          <b>Cho phép dùng trợ lý AI trong đơn vị</b>
        </label>
        {!f.enabled && <span className="muted small">Tắt thì mọi khách AI đang trả lời sẽ được trả lại cho nhân viên.</span>}

        <b className="small">Hãng AI và khoá API</b>
        <label>
          Hãng AI
          <select
            value={f.provider}
            onChange={(e) => {
              const p = data.providers.find((x) => x.id === e.target.value)!;
              setF({ ...f, provider: p.id, model: p.models[0]?.id ?? "" });
            }}
          >
            {data.providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Mô hình
          <input list="ai-models" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} placeholder="Tên mô hình" />
          <datalist id="ai-models">
            {provider.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </datalist>
          <span className="muted small">Chọn trong danh sách hoặc gõ tên mô hình khác mà hãng hỗ trợ. Mô hình nhỏ (VD Claude Haiku) rẻ và nhanh hơn.</span>
        </label>
        {provider.baseUrlEditable && (
          <label>
            Địa chỉ máy chủ AI
            <input value={f.baseUrl} onChange={(e) => setF({ ...f, baseUrl: e.target.value })} placeholder="https://ai.cua-ban.vn/v1" />
          </label>
        )}
        <label>
          Khoá API {f.hasApiKey && <span className="tag tag-me">Đã lưu {f.apiKeyHint}</span>}
          <input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={f.hasApiKey ? "Nhập khoá mới để thay" : "Dán khoá API của hãng AI"} />
          <span className="muted small">Khoá được mã hoá khi lưu, không hiện lại đầy đủ. Mỗi đơn vị dùng khoá và chi phí của riêng mình.</span>
        </label>
        {f.hasApiKey && (
          <div>
            <button className="btn btn-sm" disabled={saving} onClick={() => void save({ clearApiKey: true, enabled: false })}>
              Xoá khoá API
            </button>
          </div>
        )}

        <b className="small">Cách trả lời</b>
        <label>
          Tên trợ lý (hiện trong khung chat)
          <input value={f.botName} onChange={(e) => setF({ ...f, botName: e.target.value })} maxLength={60} />
        </label>
        <label>
          Giọng điệu
          <input value={f.tone} onChange={(e) => setF({ ...f, tone: e.target.value })} placeholder='Mặc định: thân thiện, ngắn gọn; xưng "em", gọi khách "anh/chị"' />
        </label>

        <b className="small">AI được trả lời dựa trên</b>
        <label className="check">
          <input type="checkbox" checked={f.useUnitInfo} onChange={(e) => setF({ ...f, useUnitInfo: e.target.checked })} />
          Thông tin đơn vị (tên, địa chỉ, điện thoại, website, giới thiệu — sửa ở trang Thông tin đơn vị)
        </label>
        <label className="check">
          <input type="checkbox" checked={f.useServices} onChange={(e) => setF({ ...f, useServices: e.target.checked })} />
          Danh sách dịch vụ (trang Chăm sóc tự động → Dịch vụ)
        </label>
        <label className="check">
          <input type="checkbox" checked={f.useKnowledge} onChange={(e) => setF({ ...f, useKnowledge: e.target.checked })} />
          Kho kiến thức (tab Kiến thức: bảng giá, chính sách, hướng dẫn… — AI tự lấy đoạn liên quan tới câu hỏi)
        </label>
        <label>
          Câu hỏi thường gặp
          <textarea rows={7} value={f.faq} onChange={(e) => setF({ ...f, faq: e.target.value })} placeholder={"H: Có chỗ gửi xe không?\nĐ: Có, gửi xe miễn phí trước cửa.\n\nH: Có làm ngày Chủ nhật không?\nĐ: Có, từ 8h đến 18h."} />
        </label>
        {num("historyCount", "Số tin gần nhất gửi kèm làm ngữ cảnh", "0 = AI chỉ đọc tin khách vừa nhắn.")}

        <b className="small">Trả lại cho nhân viên phụ trách khi</b>
        {data.handoffKinds.map((k) => (
          <label key={k.id} className="check">
            <input type="checkbox" checked={f.handoff[k.id]} onChange={(e) => setF({ ...f, handoff: { ...f.handoff, [k.id]: e.target.checked } })} />
            {k.label}
          </label>
        ))}
        <span className="muted small">
          Luôn trả lại khi: khách gửi ảnh/tệp, khách xin dừng nhận tin, câu trả lời của AI chứa từ khoá cấm, lỗi gọi AI, số Zalo bị tạm dừng gửi tự động hoặc nhân viên tự nhắn vào hội thoại.
        </span>
        <label>
          Tin báo khách khi chuyển nhân viên
          <input value={f.handoffMessage} onChange={(e) => setF({ ...f, handoffMessage: e.target.value })} placeholder="Để trống = không gửi" />
        </label>

        <b className="small">Giới hạn an toàn</b>
        {num("replyDelaySec", "Chờ khách nhắn xong (giây) rồi mới trả lời", "Gom các tin khách gửi liên tiếp thành một câu hỏi.")}
        {num("maxRepliesPerHour", "Mỗi khách: tối đa tin AI trả lời trong 1 giờ", "Quá mức thì trả cho nhân viên (tránh AI nói chuyện vòng vo).")}
        {num("accountDailyCap", "Mỗi số Zalo: tối đa tin AI gửi trong 24 giờ")}

        <div className="form-actions">
          <button className="btn btn-primary" disabled={saving} onClick={() => void save()}>
            Lưu
          </button>
          {f.enabled && !f.ready && <span className="warn small">Chưa đủ cấu hình (thiếu khoá API hoặc mô hình)</span>}
        </div>
      </div>
    </div>
  );
}

function KnowledgeTab() {
  const toast = useToast();
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [edit, setEdit] = useState<{ id: number | null; title: string; content: string; enabled: boolean } | null>(null);
  const load = useCallback(() => {
    api<Doc[]>("GET", "/ai/knowledge")
      .then(setDocs)
      .catch((e) => toast(errText(e), "err"));
  }, [toast]);
  useEffect(load, [load]);
  const save = async () => {
    if (!edit) return;
    try {
      const b = { title: edit.title, content: edit.content, enabled: edit.enabled };
      if (edit.id) await api("PUT", `/ai/knowledge/${edit.id}`, b);
      else await api("POST", "/ai/knowledge", b);
      setEdit(null);
      load();
      toast("Đã lưu tài liệu");
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const remove = async (d: Doc) => {
    if (!confirm(`Xoá tài liệu "${d.title}"?`)) return;
    try {
      await api("DELETE", `/ai/knowledge/${d.id}`);
      load();
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  if (!docs) return null;
  return (
    <div className="card">
      <div className="row between" style={{ marginBottom: 10 }}>
        <span className="small muted">Bảng giá, chính sách đổi trả / bảo hành, hướng dẫn đặt lịch… Mỗi câu hỏi, AI chỉ đọc vài đoạn liên quan nhất.</span>
        <button className="btn btn-sm btn-primary" onClick={() => setEdit({ id: null, title: "", content: "", enabled: true })}>
          + Thêm tài liệu
        </button>
      </div>
      {edit && (
        <div className="form" style={{ marginBottom: 16 }}>
          <label>
            Tiêu đề
            <input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} maxLength={200} />
          </label>
          <label>
            Nội dung
            <textarea rows={10} value={edit.content} onChange={(e) => setEdit({ ...edit, content: e.target.value })} />
          </label>
          <label className="check">
            <input type="checkbox" checked={edit.enabled} onChange={(e) => setEdit({ ...edit, enabled: e.target.checked })} />
            Cho AI dùng tài liệu này
          </label>
          <div className="form-actions">
            <button className="btn btn-primary" onClick={() => void save()}>
              Lưu
            </button>
            <button className="btn" onClick={() => setEdit(null)}>
              Huỷ
            </button>
          </div>
        </div>
      )}
      {docs.length === 0 ? (
        <div className="empty">
          <div className="empty-icon">📚</div>
          <div>Chưa có tài liệu nào.</div>
        </div>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Tiêu đề</th>
              <th>Cập nhật</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.id} className={d.enabled ? "" : "inactive"}>
                <td>
                  <b>{d.title}</b>
                  {!d.enabled && <span className="tag tag-none">Đang tắt</span>}
                  <div className="muted small">{d.content.slice(0, 120)}</div>
                </td>
                <td className="small">
                  {fmtDateTime(d.updatedAt)}
                  {d.updatedBy && <div className="muted">{d.updatedBy}</div>}
                </td>
                <td className="actions">
                  <button className="btn btn-sm" onClick={() => setEdit({ id: d.id, title: d.title, content: d.content, enabled: d.enabled })}>
                    Sửa
                  </button>
                  <button className="btn btn-sm" onClick={() => void remove(d)}>
                    Xoá
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function TryTab() {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<{ reply: string; handoff: string | null; sources: string[]; model: string } | null>(null);
  const ask = async () => {
    if (!q.trim()) return;
    setBusy(true);
    setR(null);
    try {
      setR(await api("POST", "/ai/preview", { question: q }));
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card" style={{ maxWidth: 720 }}>
      <div className="form">
        <label>
          Câu khách hỏi (không gửi cho ai, chỉ để xem AI trả lời thế nào)
          <textarea rows={3} value={q} onChange={(e) => setQ(e.target.value)} placeholder="VD: Gội đầu dưỡng sinh giá bao nhiêu?" />
        </label>
        <div className="form-actions">
          <button className="btn btn-primary" disabled={busy || !q.trim()} onClick={() => void ask()}>
            {busy ? "Đang hỏi…" : "Hỏi thử"}
          </button>
        </div>
        {r && (
          <div className="card" style={{ background: "var(--panel-2)" }}>
            {r.handoff ? (
              <div>
                👤 AI sẽ <b>chuyển cho nhân viên</b>: {r.handoff}
              </div>
            ) : (
              <div style={{ whiteSpace: "pre-wrap" }}>{r.reply}</div>
            )}
            {r.reply && r.handoff && <div className="muted small" style={{ marginTop: 6 }}>Kèm lời nhắn: {r.reply}</div>}
            <div className="muted small" style={{ marginTop: 8 }}>
              {r.sources.length ? `Kiến thức đã dùng: ${r.sources.join(", ")}` : "Không dùng tài liệu kiến thức nào"}
              {r.model && ` · ${r.model}`}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function LogTab() {
  const toast = useToast();
  const [kind, setKind] = useState("");
  const [rows, setRows] = useState<AiEvent[] | null>(null);
  useEffect(() => {
    api<AiEvent[]>("GET", `/ai/events${kind ? `?kind=${kind}` : ""}`)
      .then(setRows)
      .catch((e) => toast(errText(e), "err"));
  }, [kind, toast]);
  return (
    <div className="card">
      <div className="row gap wrap" style={{ marginBottom: 10 }}>
        <select value={kind} onChange={(e) => setKind(e.target.value)} style={{ width: "auto" }}>
          <option value="">Tất cả</option>
          {Object.entries(KIND_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <span className="muted small">200 sự kiện gần nhất</span>
      </div>
      {rows && rows.length === 0 && <div className="muted small">Chưa có sự kiện nào.</div>}
      {rows && rows.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Lúc</th>
              <th>Khách</th>
              <th>Sự kiện</th>
              <th>Chi tiết</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="small">{fmtDateTime(r.at)}</td>
                <td>
                  <a href={`#/chat?c=${r.conversationId}`}>{r.conversationName}</a>
                </td>
                <td className="small">{KIND_LABEL[r.kind] ?? r.kind}</td>
                <td className="small">
                  {r.reason && <div>{r.reason}</div>}
                  {r.actorName && <div className="muted">bởi {r.actorName}</div>}
                  {r.detail && <div className="muted">{r.detail.slice(0, 200)}</div>}
                  {r.model && (
                    <div className="muted">
                      {r.model} · {r.tokensIn ?? 0}/{r.tokensOut ?? 0} token
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

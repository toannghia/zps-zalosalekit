import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import type { AiResponder, AiSettings } from "../ai/responder.ts";
import { HANDOFF_LABEL, type HandoffKind } from "../ai/knowledge.ts";
import { isProvider, PROVIDERS } from "../ai/providers.ts";
import { now } from "../db.ts";
import { bad, body, forbidden, HttpError, intParam, me, notFound, requirePerm, str } from "../http.ts";
import { loadConversationFor } from "../views.ts";

const HANDOFF_KINDS = Object.keys(HANDOFF_LABEL) as HandoffKind[];

/** Địa chỉ máy chủ AI tự vận hành: chỉ http(s); chặn mạng nội bộ trừ khi máy chủ cho phép (AI_ALLOW_PRIVATE_URL=1). */
function checkBaseUrl(v: string): string | null {
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return "Địa chỉ máy chủ AI không hợp lệ";
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "Địa chỉ máy chủ AI phải bắt đầu bằng http:// hoặc https://";
  const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const internal =
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".internal") ||
    h.endsWith(".local") ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    h === "::1" ||
    h.startsWith("fc") ||
    h.startsWith("fd") ||
    h.startsWith("fe80");
  if (internal && process.env.AI_ALLOW_PRIVATE_URL !== "1") return "Không dùng được địa chỉ mạng nội bộ cho máy chủ AI (quản trị máy chủ bật AI_ALLOW_PRIVATE_URL=1 nếu cần)";
  return null;
}

export async function aiRoutes(app: FastifyInstance, deps: AppDeps & { ai: AiResponder }) {
  const { db, ai, manager } = deps;

  const publicSettings = (s: AiSettings) => {
    const key = ai.apiKeyOf(s);
    const { apiKeyEnc: _drop, ...rest } = s;
    return { ...rest, hasApiKey: !!key, apiKeyHint: key ? `…${key.slice(-4)}` : null, ready: ai.ready(s) };
  };

  /** Mọi người trong đơn vị: đơn vị có bật trợ lý AI không (để hiện nút "AI trả lời" trong khung chat). */
  app.get("/ai/status", async (req) => {
    me(req);
    const s = await ai.settings();
    return { enabled: s.enabled, ready: s.enabled && ai.ready(s), botName: s.botName };
  });

  app.get("/ai/settings", async (req) => {
    requirePerm(req, "AI_MANAGE");
    return {
      settings: publicSettings(await ai.settings()),
      providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label, needsKey: p.needsKey, baseUrlEditable: p.baseUrlEditable, models: p.models })),
      handoffKinds: HANDOFF_KINDS.map((k) => ({ id: k, label: HANDOFF_LABEL[k] })),
    };
  });

  app.put("/ai/settings", async (req) => {
    requirePerm(req, "AI_MANAGE");
    const b = body(req);
    const cur = await ai.settings();
    const next: AiSettings = { ...cur, handoff: { ...cur.handoff } };
    const bool = (k: "enabled" | "useUnitInfo" | "useServices" | "useKnowledge") => {
      if (b[k] !== undefined) next[k] = b[k] === true;
    };
    bool("enabled");
    bool("useUnitInfo");
    bool("useServices");
    bool("useKnowledge");
    if (b.provider !== undefined) {
      if (!isProvider(b.provider)) throw bad("Hãng AI không hợp lệ");
      next.provider = b.provider;
    }
    if (b.model !== undefined) next.model = str(b, "model", { max: 100 }).trim();
    if (b.baseUrl !== undefined) next.baseUrl = str(b, "baseUrl", { optional: true, max: 300 }).trim();
    if (b.botName !== undefined) next.botName = str(b, "botName", { optional: true, max: 60 }).trim();
    if (b.tone !== undefined) next.tone = str(b, "tone", { optional: true, max: 500 }).trim();
    if (b.faq !== undefined) next.faq = str(b, "faq", { optional: true, max: 20_000 });
    if (b.handoffMessage !== undefined) next.handoffMessage = str(b, "handoffMessage", { optional: true, max: 500 }).trim();
    const num = (k: "historyCount" | "replyDelaySec" | "maxRepliesPerHour" | "accountDailyCap", min: number, max: number) => {
      if (b[k] === undefined) return;
      const v = Number(b[k]);
      if (!Number.isInteger(v) || v < min || v > max) throw bad(`Giá trị ${k} phải từ ${min} đến ${max}`);
      next[k] = v;
    };
    num("historyCount", 0, 40);
    num("replyDelaySec", 0, 120);
    num("maxRepliesPerHour", 1, 100);
    num("accountDailyCap", 1, 5000);
    if (b.handoff !== undefined) {
      if (typeof b.handoff !== "object" || b.handoff === null) throw bad("handoff không hợp lệ");
      const h = b.handoff as Record<string, unknown>;
      for (const k of HANDOFF_KINDS) if (h[k] !== undefined) next.handoff[k] = h[k] === true;
    }
    // Khoá API: chuỗi mới thì thay; clearApiKey = true thì xoá; không gửi thì giữ nguyên
    if (b.clearApiKey === true) next.apiKeyEnc = null;
    else if (typeof b.apiKey === "string" && b.apiKey.trim()) {
      const k = b.apiKey.trim();
      if (k.length > 500 || /\s/.test(k)) throw bad("Khoá API không hợp lệ");
      next.apiKeyEnc = ai.sealKey(k);
    }
    if (!next.model) throw bad("Chưa chọn mô hình AI");
    if (PROVIDERS[next.provider].baseUrlEditable) {
      if (!next.baseUrl) throw bad("Chưa nhập địa chỉ máy chủ AI");
      const err = checkBaseUrl(next.baseUrl);
      if (err) throw bad(err);
    }
    if (next.enabled && !ai.ready(next)) throw bad("Cần nhập khoá API (hoặc địa chỉ máy chủ AI) trước khi bật trợ lý AI");
    await ai.saveSettings(next);
    return publicSettings(await ai.settings());
  });

  /** Thử hỏi AI ngay trong trang cài đặt (không gửi cho khách). */
  app.post("/ai/preview", async (req) => {
    requirePerm(req, "AI_MANAGE");
    const q = str(body(req), "question", { min: 1, max: 2000 });
    try {
      return await ai.preview(q);
    } catch (e) {
      throw new HttpError(502, e instanceof Error ? e.message : "Lỗi gọi AI");
    }
  });

  // ----- Kho kiến thức -----

  app.get("/ai/knowledge", async (req) => {
    requirePerm(req, "AI_MANAGE");
    return (
      (await db
        .prepare(
          `SELECT k.id, k.title, k.content, k.enabled, k.updated_at, u.display_name AS updated_by_name
           FROM ai_knowledge k LEFT JOIN users u ON u.id = k.updated_by ORDER BY k.id`,
        )
        .all()) as { id: number; title: string; content: string; enabled: number; updated_at: number; updated_by_name: string | null }[]
    ).map((r) => ({ id: r.id, title: r.title, content: r.content, enabled: !!r.enabled, updatedAt: r.updated_at, updatedBy: r.updated_by_name }));
  });

  const docInput = (b: Record<string, unknown>) => ({
    title: str(b, "title", { min: 1, max: 200 }).trim(),
    content: str(b, "content", { min: 1, max: 50_000 }),
    enabled: b.enabled === undefined ? true : b.enabled === true,
  });

  app.post("/ai/knowledge", async (req) => {
    const u = requirePerm(req, "AI_MANAGE");
    const d = docInput(body(req));
    if (!d.title) throw bad("Chưa nhập tiêu đề");
    const r = (await db
      .prepare("INSERT INTO ai_knowledge (title, content, enabled, updated_by, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING id")
      .get(d.title, d.content, d.enabled ? 1 : 0, u.id, now())) as { id: number };
    return { id: r.id };
  });

  app.put("/ai/knowledge/:id", async (req) => {
    const u = requirePerm(req, "AI_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    const d = docInput(body(req));
    const r = await db
      .prepare("UPDATE ai_knowledge SET title = ?, content = ?, enabled = ?, updated_by = ?, updated_at = ? WHERE id = ?")
      .run(d.title, d.content, d.enabled ? 1 : 0, u.id, now(), id);
    if (!r.changes) throw notFound("Không có tài liệu này");
    return { ok: true };
  });

  app.delete("/ai/knowledge/:id", async (req) => {
    requirePerm(req, "AI_MANAGE");
    await db.prepare("DELETE FROM ai_knowledge WHERE id = ?").run(intParam((req.params as { id: string }).id));
    return { ok: true };
  });

  /** Nhật ký AI gần đây: trả lời, chuyển nhân viên, bị chặn, lỗi, bật/tắt. */
  app.get("/ai/events", async (req) => {
    requirePerm(req, "AI_MANAGE");
    const q = req.query as { kind?: string };
    const kind = typeof q.kind === "string" && /^[a-z]+$/.test(q.kind) ? q.kind : null;
    return (
      (await db
        .prepare(
          `SELECT e.id, e.conversation_id, e.kind, e.reason, e.detail, e.model, e.tokens_in, e.tokens_out, e.at,
                  c.name AS conversation_name, u.display_name AS actor_name
           FROM ai_events e JOIN conversations c ON c.id = e.conversation_id LEFT JOIN users u ON u.id = e.actor_id
           WHERE (?::text IS NULL OR e.kind = ?) ORDER BY e.at DESC, e.id DESC LIMIT 200`,
        )
        .all(kind, kind)) as {
        id: number;
        conversation_id: number;
        kind: string;
        reason: string | null;
        detail: string | null;
        model: string | null;
        tokens_in: number | null;
        tokens_out: number | null;
        at: number;
        conversation_name: string;
        actor_name: string | null;
      }[]
    ).map((r) => ({
      id: r.id,
      conversationId: r.conversation_id,
      conversationName: r.conversation_name,
      kind: r.kind,
      reason: r.reason,
      detail: r.detail,
      model: r.model,
      tokensIn: r.tokens_in,
      tokensOut: r.tokens_out,
      actorName: r.actor_name,
      at: r.at,
    }));
  });

  // ----- Bật / tắt AI trên một hội thoại -----

  app.put("/conversations/:id/ai", async (req) => {
    const u = me(req);
    const id = intParam((req.params as { id: string }).id);
    const loaded = await loadConversationFor(db, u, id);
    if (!loaded) throw notFound("Không tìm thấy hội thoại hoặc bạn không có quyền xem");
    if (!loaded.perms.canSend) throw forbidden("Bạn không có quyền trả lời khách này nên không đổi được người giữ hội thoại");
    const mode = body(req).mode;
    if (mode !== "on" && mode !== "off") throw bad("mode phải là on hoặc off");
    if (mode === "on") {
      if (loaded.view.threadType === "group") throw bad("Trợ lý AI chỉ trả lời chat 1-1, không dùng cho nhóm");
      const s = await ai.settings();
      if (!s.enabled) throw bad("Đơn vị chưa bật trợ lý AI (Quản lý → Trợ lý AI)");
      if (!ai.ready(s)) throw bad("Trợ lý AI chưa được cấu hình khoá API");
      if (!manager.isConnected(loaded.view.zaloAccountId)) throw bad("Số Zalo này đang mất kết nối");
    }
    await ai.setMode(id, mode, u.id, null);
    // Bật AI khi khách đang chờ: trả lời luôn tin khách chưa được trả lời
    if (mode === "on") await ai.onInbound(id);
    return (await loadConversationFor(db, u, id))!.view;
  });
}

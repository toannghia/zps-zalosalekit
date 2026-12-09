/**
 * Trợ lý AI tự trả lời khách trên từng hội thoại 1-1.
 *
 * Nhân viên bật "AI trả lời" ở thanh Phụ trách → hội thoại do AI giữ (ai_mode = 'on'). Khách nhắn tới thì
 * (sau vài giây gom tin) AI soạn câu trả lời từ thông tin đơn vị, dịch vụ, FAQ, kho kiến thức và lịch sử chat,
 * rồi gửi qua đúng đường gửi của hệ thống (lưu tin, realtime, đo phản hồi). AI trả quyền cho nhân viên phụ trách khi:
 * khách mặc cả / khiếu nại / xin gặp người / AI không chắc, khách gửi ảnh-tệp, câu trả lời chứa từ khoá cấm,
 * vượt giới hạn an toàn, lỗi gọi AI, khách xin dừng nhận tin, hoặc nhân viên tự nhắn vào hội thoại.
 */
import { currentUnitId, runInUnit, type DB } from "../db.ts";
import { DEFAULT_SETTINGS as CARE_DEFAULTS } from "../care/guard.ts";
import { isOptOutMessage } from "../care/render.ts";
import { findBannedKeyword } from "../routes/keywords.ts";
import type { StoredMessageEvent, ZaloManager } from "../zalo/manager.ts";
import { detectHandoff, HANDOFF_LABEL, parseAiReply, searchKnowledge, type HandoffKind, type KnowledgeDoc } from "./knowledge.ts";
import { productContext, type ProductRow } from "./catalog.ts";
import { buildSystemPrompt, type UnitFacts } from "./prompt.ts";
import { PROVIDERS, realAiClient, type AiClient, type ChatTurn, type ProviderId } from "./providers.ts";

type SecretBox = { seal(s: string): string; open(s: string): string };

export type AiSettings = {
  /** Đơn vị cho phép dùng trợ lý AI */
  enabled: boolean;
  provider: ProviderId;
  model: string;
  /** Chỉ dùng với hãng "custom" (Ollama, vLLM…) */
  baseUrl: string;
  /** Khoá API đã mã hoá */
  apiKeyEnc: string | null;
  botName: string;
  tone: string;
  /** Câu hỏi thường gặp do admin viết */
  faq: string;
  useUnitInfo: boolean;
  useServices: boolean;
  /** Dùng sản phẩm lấy từ danh mục sản phẩm Zalo */
  useProducts: boolean;
  useKnowledge: boolean;
  /** Số tin gần nhất gửi kèm làm ngữ cảnh (0 = không gửi lịch sử) */
  historyCount: number;
  handoff: Record<HandoffKind, boolean>;
  /** Tin gửi khách khi AI trả quyền cho nhân viên (để trống = không gửi) */
  handoffMessage: string;
  /** Chờ khách nhắn xong (gom các tin liên tiếp) rồi mới trả lời */
  replyDelaySec: number;
  /** Mỗi hội thoại: tối đa số tin AI trả lời trong 1 giờ, quá thì trả cho nhân viên (chống vòng lặp) */
  maxRepliesPerHour: number;
  /** Mỗi số Zalo: tối đa số tin AI gửi trong ngày */
  accountDailyCap: number;
};

export const DEFAULT_AI: AiSettings = {
  enabled: false,
  provider: "anthropic",
  model: "claude-opus-5-5",
  baseUrl: "",
  apiKeyEnc: null,
  botName: "Trợ lý",
  tone: "",
  faq: "",
  useUnitInfo: true,
  useServices: true,
  useProducts: true,
  useKnowledge: true,
  historyCount: 12,
  handoff: { negotiation: true, complaint: true, unsure: true, human_request: true },
  handoffMessage: "Dạ em chuyển anh/chị sang nhân viên tư vấn ngay ạ, anh/chị vui lòng chờ một chút nhé.",
  replyDelaySec: 4,
  maxRepliesPerHour: 10,
  accountDailyCap: 300,
};

/** Lý do trả quyền ngoài các loại HandoffKind. */
const REASON = {
  attachment: "Khách gửi ảnh / tệp, AI không đọc được",
  optOut: "Khách yêu cầu dừng nhận tin",
  banned: "Câu trả lời của AI chứa từ khoá cấm",
  rate: "AI đã trả lời nhiều tin liên tục, cần nhân viên xem",
  dailyCap: "Số Zalo đã đủ số tin AI được gửi hôm nay",
  noKey: "Chưa cấu hình khoá API cho trợ lý AI",
  aiError: "Lỗi gọi AI",
  sendError: "Lỗi gửi tin Zalo",
  empty: "AI không đưa ra được câu trả lời",
  disabled: "Đơn vị đã tắt trợ lý AI",
  paused: "Số Zalo đang bị tạm dừng gửi tự động",
} as const;

const MEDIA_TYPES = new Set(["chat.photo", "share.file", "chat.video.msg", "chat.voice", "chat.gif"]);

type ConvRow = { id: number; zalo_account_id: number; thread_type: number; ai_mode: "off" | "on"; care_opt_out_at: number | null };
type MsgRow = { id: number; direction: "in" | "out"; msg_type: string; text: string | null; sent_by_user_id: number | null; sent_by_ai: number; care_send_id: number | null };

export class AiResponder {
  private db: DB;
  private manager: ZaloManager;
  private box: SecretBox;
  private client: AiClient;
  private clock: () => number;
  private delayOverrideMs: number | null;
  /** Hẹn giờ trả lời theo hội thoại (gom tin khách nhắn liên tiếp). */
  private timers = new Map<number, NodeJS.Timeout>();
  /** Hội thoại đang được AI soạn trả lời; true = có tin mới trong lúc soạn, soạn lại sau. */
  private running = new Map<number, boolean>();
  private pending = new Set<Promise<void>>();

  constructor(db: DB, manager: ZaloManager, box: SecretBox, opts: { client?: AiClient; now?: () => number; delayMs?: number } = {}) {
    this.db = db;
    this.manager = manager;
    this.box = box;
    this.client = opts.client ?? realAiClient;
    this.clock = opts.now ?? Date.now;
    this.delayOverrideMs = opts.delayMs ?? null;
    manager.onInbound.push((id) => this.onInbound(id));
    manager.messageListeners.push((e) => this.onStored(e));
  }

  stop() {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  /** Chờ các lượt trả lời đang hẹn / đang chạy xong (dùng trong test). */
  async idle() {
    for (let i = 0; i < 50 && (this.timers.size || this.pending.size); i++) {
      if (this.pending.size) await Promise.allSettled([...this.pending]);
      else await new Promise((r) => setTimeout(r, 5));
    }
  }

  // ---------------- Cài đặt (theo đơn vị của phạm vi hiện tại) ----------------

  async settings(): Promise<AiSettings> {
    const row = (await this.db.prepare("SELECT value FROM settings WHERE key = 'ai'").get()) as { value: string } | undefined;
    let saved: Partial<AiSettings> = {};
    try {
      saved = row ? JSON.parse(row.value) : {};
    } catch {
      saved = {};
    }
    return { ...DEFAULT_AI, ...saved, handoff: { ...DEFAULT_AI.handoff, ...(saved.handoff ?? {}) } };
  }

  async saveSettings(s: AiSettings) {
    const before = await this.settings();
    await this.db
      .prepare("INSERT INTO settings (key, value) VALUES ('ai', ?) ON CONFLICT(unit_id, key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify(s));
    // Đơn vị tắt AI: trả mọi hội thoại AI đang giữ về cho nhân viên
    if (before.enabled && !s.enabled) {
      const ids = (await this.db.prepare("SELECT id FROM conversations WHERE ai_mode = 'on'").all()) as { id: number }[];
      for (const r of ids) await this.setMode(r.id, "off", null, REASON.disabled);
    }
  }

  sealKey(key: string) {
    return this.box.seal(key);
  }

  /** Khoá API đã giải mã ("" nếu chưa có / không giải mã được). */
  apiKeyOf(s: AiSettings): string {
    if (!s.apiKeyEnc) return "";
    try {
      return this.box.open(s.apiKeyEnc);
    } catch {
      return "";
    }
  }

  /** Đã đủ cấu hình để gọi AI chưa. */
  ready(s: AiSettings): boolean {
    const p = PROVIDERS[s.provider];
    if (!s.model) return false;
    return p.needsKey ? !!this.apiKeyOf(s) : !!s.baseUrl;
  }

  // ---------------- Chuyển quyền AI ↔ nhân viên ----------------

  /**
   * Đổi người giữ hội thoại. actorId = nhân viên bấm (NULL nếu hệ thống / AI tự trả quyền);
   * reason = lý do AI trả quyền (hiện cho nhân viên phụ trách).
   */
  async setMode(conversationId: number, mode: "off" | "on", actorId: number | null, reason: string | null = null) {
    const t = this.clock();
    const r = (await this.db
      .prepare(
        `UPDATE conversations SET ai_mode = ?, ai_changed_at = ?, ai_changed_by = ?, ai_handoff_reason = ?
         WHERE id = ? AND ai_mode <> ? RETURNING id`,
      )
      .get(mode, t, actorId, mode === "off" ? reason : null, conversationId, mode)) as { id: number } | undefined;
    if (!r) return false;
    if (mode === "off") this.cancel(conversationId);
    await this.log(conversationId, mode, { reason, actorId });
    await this.manager.broadcastConversation(conversationId);
    if (mode === "off" && actorId === null) {
      for (const uid of await this.manager.audience(conversationId)) this.manager.notify(uid, "ai:handoff", { conversationId, reason });
    }
    return true;
  }

  private cancel(conversationId: number) {
    const t = this.timers.get(conversationId);
    if (t) clearTimeout(t);
    this.timers.delete(conversationId);
  }

  private async log(
    conversationId: number,
    kind: "reply" | "handoff" | "blocked" | "error" | "skipped" | "on" | "off",
    o: { reason?: string | null; detail?: string | null; messageId?: number | null; actorId?: number | null; model?: string | null; tokensIn?: number; tokensOut?: number } = {},
  ) {
    await this.db
      .prepare(
        `INSERT INTO ai_events (conversation_id, kind, reason, detail, message_id, actor_id, model, tokens_in, tokens_out, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(conversationId, kind, o.reason ?? null, o.detail?.slice(0, 2000) ?? null, o.messageId ?? null, o.actorId ?? null, o.model ?? null, o.tokensIn ?? null, o.tokensOut ?? null, this.clock());
  }

  // ---------------- Tin đến ----------------

  /** Khách nhắn tới (trong hàng đợi tin của số Zalo): chỉ hẹn giờ, việc gọi AI chạy nền. */
  async onInbound(conversationId: number) {
    const c = (await this.db.prepare("SELECT ai_mode FROM conversations WHERE id = ?").get(conversationId)) as { ai_mode: string } | undefined;
    if (c?.ai_mode !== "on") return;
    const unitId = currentUnitId();
    if (unitId === null) return;
    const delay = this.delayOverrideMs ?? (await this.settings()).replyDelaySec * 1000;
    this.cancel(conversationId);
    const timer = setTimeout(() => {
      this.timers.delete(conversationId);
      this.track(runInUnit(unitId, () => this.run(conversationId)));
    }, delay);
    timer.unref();
    this.timers.set(conversationId, timer);
  }

  /** Nhân viên tự nhắn vào hội thoại AI đang giữ → nhân viên lấy lại quyền. */
  private async onStored(e: StoredMessageEvent) {
    if (e.direction !== "out" || e.ai || e.automated || e.userId === null || e.isGroup) return;
    const c = (await this.db.prepare("SELECT ai_mode FROM conversations WHERE id = ?").get(e.conversationId)) as { ai_mode: string } | undefined;
    if (c?.ai_mode === "on") await this.setMode(e.conversationId, "off", e.userId, null);
  }

  private track(p: Promise<void>) {
    const q = p.catch((err) => console.error("[ai] lỗi trả lời khách", err)).finally(() => this.pending.delete(q));
    this.pending.add(q);
  }

  /** Một lượt trả lời; chạy nối tiếp theo hội thoại, có tin mới lúc đang soạn thì soạn lại. */
  private async run(conversationId: number) {
    if (this.running.has(conversationId)) {
      this.running.set(conversationId, true);
      return;
    }
    this.running.set(conversationId, false);
    try {
      for (let i = 0; i < 3; i++) {
        await this.respond(conversationId);
        if (!this.running.get(conversationId)) break;
        this.running.set(conversationId, false);
      }
    } finally {
      this.running.delete(conversationId);
    }
  }

  private async handoff(conv: ConvRow, s: AiSettings, reason: string, kind: "handoff" | "blocked" | "error" = "handoff", detail?: string) {
    await this.log(conv.id, kind, { reason, detail });
    // Báo khách đang chuyển nhân viên (trừ khi không gửi được hoặc khách xin dừng)
    const canSend = this.manager.isConnected(conv.zalo_account_id) && reason !== REASON.optOut && reason !== REASON.dailyCap && reason !== REASON.paused;
    const msg = s.handoffMessage.trim();
    if (canSend && msg && !(await findBannedKeyword(this.db, conv.zalo_account_id, msg))) {
      try {
        await this.manager.sendAs(conv.id, msg, { ai: true, name: s.botName || DEFAULT_AI.botName, handoff: true });
      } catch {
        // không gửi được lời báo thì vẫn trả quyền
      }
    }
    await this.setMode(conv.id, "off", null, reason);
  }

  private async respond(conversationId: number) {
    const conv = (await this.db
      .prepare("SELECT id, zalo_account_id, thread_type, ai_mode, care_opt_out_at FROM conversations WHERE id = ?")
      .get(conversationId)) as ConvRow | undefined;
    if (!conv || conv.ai_mode !== "on" || conv.thread_type === 1) return;
    const s = await this.settings();
    if (!s.enabled) return this.setMode(conv.id, "off", null, REASON.disabled).then(() => {});

    // Tin khách chưa được trả lời: các tin "in" sau tin "out" gần nhất
    const recent = (await this.db
      .prepare(
        `SELECT id, direction, msg_type, text, sent_by_user_id, sent_by_ai, care_send_id FROM messages
         WHERE conversation_id = ? ORDER BY ts DESC, id DESC LIMIT ?`,
      )
      .all(conv.id, Math.max(s.historyCount, 1) + 20)) as MsgRow[];
    const pendingIn: MsgRow[] = [];
    for (const m of recent) {
      if (m.direction === "out") break;
      pendingIn.unshift(m);
    }
    if (!pendingIn.length) return; // đã có người trả lời
    const lastInId = pendingIn[pendingIn.length - 1]!.id;
    const question = pendingIn
      .map((m) => m.text?.trim())
      .filter(Boolean)
      .join("\n")
      .slice(0, 2000);

    if (pendingIn.some((m) => MEDIA_TYPES.has(m.msg_type))) return this.handoff(conv, s, REASON.attachment);
    if (!question) return; // chỉ có sticker / biểu tượng: không cần trả lời

    const care = (await this.db.prepare("SELECT value FROM settings WHERE key = 'care'").get()) as { value: string } | undefined;
    let optOutKeywords = CARE_DEFAULTS.optOutKeywords;
    try {
      if (care) optOutKeywords = JSON.parse(care.value).optOutKeywords ?? optOutKeywords;
    } catch {
      // giữ mặc định
    }
    if (conv.care_opt_out_at || pendingIn.some((m) => isOptOutMessage(m.text, optOutKeywords))) return this.handoff(conv, s, REASON.optOut);

    const kind = detectHandoff(question, s.handoff);
    if (kind) return this.handoff(conv, s, HANDOFF_LABEL[kind], "handoff", question);

    // Giới hạn an toàn (dùng chung tinh thần với gửi tự động an toàn)
    const paused = (await this.db.prepare("SELECT value FROM settings WHERE key = 'care_paused'").get()) as { value: string } | undefined;
    try {
      if (paused && JSON.parse(paused.value)[String(conv.zalo_account_id)]) return this.handoff(conv, s, REASON.paused);
    } catch {
      // bỏ qua dữ liệu hỏng
    }
    if (!this.manager.isConnected(conv.zalo_account_id)) {
      await this.log(conv.id, "skipped", { reason: "Số Zalo mất kết nối" });
      return this.setMode(conv.id, "off", null, "Số Zalo mất kết nối").then(() => {});
    }
    const t = this.clock();
    const lastHour = (await this.db
      .prepare("SELECT COUNT(*) AS n FROM ai_events WHERE conversation_id = ? AND kind = 'reply' AND at > ?")
      .get(conv.id, t - 3_600_000)) as { n: number };
    if (Number(lastHour.n) >= s.maxRepliesPerHour) return this.handoff(conv, s, REASON.rate);
    const today = (await this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM ai_events e JOIN conversations c ON c.id = e.conversation_id
         WHERE c.zalo_account_id = ? AND e.kind = 'reply' AND e.at > ?`,
      )
      .get(conv.zalo_account_id, t - 86_400_000)) as { n: number };
    if (Number(today.n) >= s.accountDailyCap) return this.handoff(conv, s, REASON.dailyCap);
    if (!this.ready(s)) return this.handoff(conv, s, REASON.noKey, "error");

    // Soạn câu trả lời
    const history: ChatTurn[] = [];
    const ctx = recent
      .slice(0, Math.max(s.historyCount, pendingIn.length))
      .reverse()
      .filter((m) => m.text?.trim());
    for (const m of ctx) {
      const role = m.direction === "in" ? "user" : "assistant";
      const content = m.direction === "out" && m.sent_by_user_id ? `[Nhân viên] ${m.text}` : m.text!;
      const last = history[history.length - 1];
      if (last && last.role === role) last.content += `\n${content}`;
      else history.push({ role, content });
    }
    while (history.length && history[0]!.role !== "user") history.shift();
    if (!history.length) history.push({ role: "user", content: question });

    const { system } = await this.prompt(s, question);

    let out;
    try {
      out = await this.client.complete({ provider: s.provider, model: s.model, apiKey: this.apiKeyOf(s), baseUrl: s.baseUrl, system, messages: history });
    } catch (e) {
      return this.handoff(conv, s, REASON.aiError, "error", e instanceof Error ? e.message : String(e));
    }
    const parsed = parseAiReply(out.text);
    if (parsed.handoff) return this.handoff(conv, s, HANDOFF_LABEL[parsed.handoff.kind], "handoff", parsed.handoff.note || question);
    if (!parsed.text) return this.handoff(conv, s, REASON.empty, "error");

    // Trong lúc AI soạn: nhân viên đã lấy lại quyền / đã trả lời, hoặc khách nhắn thêm (sẽ soạn lại) → bỏ bản này
    const now2 = (await this.db.prepare("SELECT c.ai_mode, (SELECT id FROM messages WHERE conversation_id = c.id ORDER BY ts DESC, id DESC LIMIT 1) AS last_id FROM conversations c WHERE c.id = ?").get(conv.id)) as
      | { ai_mode: string; last_id: number }
      | undefined;
    if (!now2 || now2.ai_mode !== "on" || Number(now2.last_id) !== Number(lastInId)) return;

    const banned = await findBannedKeyword(this.db, conv.zalo_account_id, parsed.text);
    if (banned) return this.handoff(conv, s, REASON.banned, "blocked", `Từ khoá "${banned}": ${parsed.text}`);

    let messageId: number;
    try {
      messageId = await this.manager.sendAs(conv.id, parsed.text, { ai: true, name: s.botName || DEFAULT_AI.botName });
    } catch (e) {
      await this.log(conv.id, "error", { reason: REASON.sendError, detail: e instanceof Error ? e.message : String(e) });
      return this.setMode(conv.id, "off", null, REASON.sendError).then(() => {});
    }
    await this.log(conv.id, "reply", { messageId, model: out.model, tokensIn: out.tokensIn, tokensOut: out.tokensOut });
  }

  private async unitFacts(): Promise<UnitFacts | null> {
    const unitId = currentUnitId();
    if (unitId === null) return null;
    return ((await this.db.prepare("SELECT name, phone, email, address, website, description FROM units WHERE id = ?").get(unitId)) as UnitFacts | undefined) ?? null;
  }

  /** Lời nhắc hệ thống từ các nguồn admin cho phép (dùng chung cho trả lời khách và thử hỏi AI). */
  private async prompt(s: AiSettings, question: string) {
    const knowledge = s.useKnowledge ? searchKnowledge(await this.knowledgeDocs(), question) : [];
    const products = s.useProducts
      ? productContext(
          (await this.db
            .prepare("SELECT id, name, price, description, url, catalog_name FROM ai_products WHERE enabled = 1 ORDER BY catalog_name NULLS LAST, name LIMIT 1000")
            .all()) as ProductRow[],
          question,
        )
      : { list: [], related: [] };
    const system = buildSystemPrompt({
      botName: s.botName,
      tone: s.tone,
      unit: s.useUnitInfo ? await this.unitFacts() : null,
      services: s.useServices
        ? ((await this.db.prepare("SELECT name FROM services WHERE active = 1 ORDER BY name LIMIT 100").all()) as { name: string }[]).map((r) => r.name)
        : [],
      products,
      faq: s.faq,
      knowledge,
      handoff: s.handoff,
    });
    return { system, knowledge, products: products.related };
  }

  private async knowledgeDocs(): Promise<KnowledgeDoc[]> {
    return (await this.db.prepare("SELECT id, title, content FROM ai_knowledge WHERE enabled = 1 ORDER BY id").all()) as KnowledgeDoc[];
  }

  /** Thử hỏi AI trong trang cài đặt (không gửi cho khách). */
  async preview(question: string): Promise<{ reply: string; handoff: string | null; sources: string[]; products: string[]; model: string }> {
    const s = await this.settings();
    if (!this.ready(s)) throw new Error(REASON.noKey);
    const pre = detectHandoff(question, s.handoff);
    if (pre) return { reply: "", handoff: HANDOFF_LABEL[pre], sources: [], products: [], model: "" };
    const { system, knowledge, products } = await this.prompt(s, question);
    const out = await this.client.complete({
      provider: s.provider,
      model: s.model,
      apiKey: this.apiKeyOf(s),
      baseUrl: s.baseUrl,
      system,
      messages: [{ role: "user", content: question }],
    });
    const p = parseAiReply(out.text);
    return { reply: p.text, handoff: p.handoff ? HANDOFF_LABEL[p.handoff.kind] : null, sources: [...new Set(knowledge.map((k) => k.title))], products: products.map((p) => p.name), model: out.model };
  }
}


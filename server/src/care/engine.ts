import { eachUnit, type DB } from "../db.ts";
import { findBannedKeyword } from "../routes/keywords.ts";
import type { ZaloManager } from "../zalo/manager.ts";
import { decide, DEFAULT_SETTINGS, type CareSettings } from "./guard.ts";
import { isOptOutMessage, pickVariant, renderText } from "./render.ts";
import { describeOffer, EXPIRY_TOKEN, expiryFor, fillVoucher, fmtVnDate, hasVoucherToken, logVoucherEvent, newVoucherCode, validateSpec, VOUCHER_TOKEN, type VoucherSpec } from "./voucher.ts";
import { buildSegments, DAY, journeyDue, SEGMENT_PRIORITY, SEGMENTS, vnDayStart, type SegConversation, type SegmentKey, type SegmentMember } from "./segments.ts";
import { groupIdsOf, inList, loadGroups } from "./customers.ts";

export type RuleRow = {
  id: number;
  name: string;
  kind: "auto" | "campaign";
  segment: SegmentKey;
  zalo_account_id: number | null;
  variants_json: string;
  enabled: number;
  last_run_at: number | null;
  created_at: number;
  voucher_json: string | null;
  steps_json: string | null;
  stop_on_reply: number;
};

/** Một bước của chuỗi tin: gửi vào ngày thứ `day` sau lần mua gần nhất. */
export type JourneyStep = { day: number; variants: string[]; voucher: VoucherSpec | null };

export const parseSteps = (json: string | null): JourneyStep[] => {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    if (!Array.isArray(v)) return [];
    return v.map((x) => ({
      day: Number(x?.day),
      variants: Array.isArray(x?.variants) ? x.variants.filter((t: unknown): t is string => typeof t === "string" && t.trim() !== "") : [],
      voucher: x?.voucher ? parseVoucher(JSON.stringify(x.voucher)) : null,
    }));
  } catch {
    return [];
  }
};

type DueRow = {
  id: number;
  rule_id: number;
  conversation_id: number;
  segment: SegmentKey;
  text: string;
  attempts: number;
  created_at: number;
  zalo_account_id: number;
  thread_type: number;
  care_opt_out_at: number | null;
  last_inbound_at: number | null;
  rule_kind: "auto" | "campaign";
  rule_enabled: number;
  voucher_json: string | null;
  steps_json: string | null;
  step: number | null;
};

/** Nhóm không bị chặn bởi "thời gian nghỉ giữa 2 kịch bản" (vẫn chịu giới hạn tần suất). */
const COOLDOWN_EXEMPT = new Set<SegmentKey>(["birthday_today", "after_purchase", "purchase_journey", "referral_thanks"]);

const ENQUEUE_EVERY_MS = 10 * 60_000;
const DRAIN_EVERY_MS = 15_000;
const MAX_SEND_ATTEMPTS = 3;
const PAUSE_AFTER_FAILS = 3;

export const parseVoucher = (json: string | null): VoucherSpec | null => {
  if (!json) return null;
  try {
    return validateSpec(JSON.parse(json));
  } catch {
    return null;
  }
};

/** Biến nội dung liên quan ưu đãi: mã & hạn dùng là ký hiệu giữ chỗ, chỉ điền khi gửi thật. */
export const voucherVars = (v: VoucherSpec | null): Record<string, string> =>
  v ? { voucher: VOUCHER_TOKEN, han_dung: EXPIRY_TOKEN, uu_dai: describeOffer(v) } : {};

export const parseVariants = (json: string): string[] => {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
  } catch {
    return [];
  }
};

/**
 * Chăm sóc khách tự động: định kỳ phân nhóm khách → xếp tin vào hàng đợi (chống trùng bằng khoá idempotency)
 * → gửi dần qua từng số Zalo theo nhịp an toàn. Khách nhắn lại thì huỷ tin đang chờ; khách nhắn "dừng" thì ngưng hẳn.
 */
export class CareEngine {
  private db: DB;
  private manager: ZaloManager;
  private clock: () => number;
  private random: () => number;
  private nextAllowed = new Map<number, number>();
  private failStreak = new Map<number, number>();
  private timers: NodeJS.Timeout[] = [];
  private drainTail: Promise<void> = Promise.resolve();
  private drainWaiting: Promise<{ sent: number }> | null = null;
  /** Lấy (hoặc tạo) mã giới thiệu của khách — do ReferralService gắn vào. */
  referralCodeOf: ((conversationId: number) => Promise<string>) | null = null;

  constructor(db: DB, manager: ZaloManager, opts: { now?: () => number; random?: () => number } = {}) {
    this.db = db;
    this.manager = manager;
    this.clock = opts.now ?? Date.now;
    this.random = opts.random ?? Math.random;
    manager.onInbound.push((id, text) => this.onInbound(id, text));
  }

  start() {
    const safe = (fn: () => unknown) => async () => {
      try {
        await fn();
      } catch (e) {
        console.error("[care]", e);
      }
    };
    const enqueue = safe(() => this.enqueueAll());
    const drain = safe(() => this.drain());
    this.timers.push(setInterval(enqueue, ENQUEUE_EVERY_MS), setInterval(drain, DRAIN_EVERY_MS));
    for (const t of this.timers) t.unref();
    setTimeout(enqueue, 5_000).unref();
  }

  stop() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  // ---------------- Cài đặt (theo đơn vị của phạm vi hiện tại) ----------------

  async settings(): Promise<CareSettings> {
    const row = (await this.db.prepare("SELECT value FROM settings WHERE key = 'care'").get()) as { value: string } | undefined;
    let saved: Partial<CareSettings> = {};
    try {
      saved = row ? JSON.parse(row.value) : {};
    } catch {
      saved = {};
    }
    return { ...DEFAULT_SETTINGS, ...saved };
  }

  async saveSettings(s: CareSettings) {
    await this.db
      .prepare("INSERT INTO settings (key, value) VALUES ('care', ?) ON CONFLICT(unit_id, key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify(s));
    // Tin đang hoãn theo luật vừa đổi thì xét lại ngay ở lượt gửi kế tiếp
    const t = this.clock();
    await this.db
      .prepare(
        `UPDATE care_sends SET scheduled_at = ?, updated_at = ? WHERE status = 'queued' AND scheduled_at > ?
         AND reason IN ('QUIET_HOURS','RECENT_CHAT','DISABLED','FREQUENCY_CAP','MIN_INTERVAL','ACCOUNT_DAILY_CAP','ACCOUNT_PACING')`,
      )
      .run(t, t, t);
  }

  async pausedAccounts(): Promise<Record<string, { reason: string; at: number }>> {
    const row = (await this.db.prepare("SELECT value FROM settings WHERE key = 'care_paused'").get()) as { value: string } | undefined;
    try {
      return row ? JSON.parse(row.value) : {};
    } catch {
      return {};
    }
  }

  private async savePaused(p: Record<string, { reason: string; at: number }>) {
    await this.db
      .prepare("INSERT INTO settings (key, value) VALUES ('care_paused', ?) ON CONFLICT(unit_id, key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify(p));
  }

  async pauseAccount(accountId: number, reason: string) {
    const p = await this.pausedAccounts();
    p[String(accountId)] = { reason, at: this.clock() };
    await this.savePaused(p);
    console.warn(`[care] tạm dừng gửi tự động trên số Zalo #${accountId}: ${reason}`);
  }

  async resumeAccount(accountId: number) {
    const p = await this.pausedAccounts();
    delete p[String(accountId)];
    await this.savePaused(p);
    this.failStreak.delete(accountId);
  }

  // ---------------- Phân nhóm ----------------

  /**
   * Dữ liệu khách đã gộp theo SĐT: mỗi khách là một SegConversation (id = hội thoại dùng để nhắn),
   * lần mua của mọi hội thoại cùng khách được tính chung. `accountId`: chỉ khách mà hội thoại chính thuộc số đó.
   */
  private async customerInput(accountId: number | null) {
    const now = this.clock();
    const rows = (await this.db
      .prepare(
        `SELECT id, zalo_account_id, COALESCE(NULLIF(nickname, ''), name) AS name, birth_date, care_opt_out_at, last_inbound_at, last_message_at, last_message_dir
         FROM conversations WHERE thread_type = 0`,
      )
      .all()) as {
      id: number;
      zalo_account_id: number;
      name: string;
      birth_date: string | null;
      care_opt_out_at: number | null;
      last_inbound_at: number | null;
      last_message_at: number | null;
      last_message_dir: "in" | "out" | null;
    }[];
    const groups = await loadGroups(this.db);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const conversations: SegConversation[] = [];
    for (const ids of groups.groups()) {
      const primary = byId.get(groups.primaryOf(ids[0]!));
      if (!primary || (accountId && primary.zalo_account_id !== accountId)) continue;
      const members = ids.map((i) => byId.get(i)!).filter(Boolean);
      const latest = [...members].sort((a, b) => (b.last_message_at ?? 0) - (a.last_message_at ?? 0))[0]!;
      conversations.push({
        id: primary.id,
        anchorId: ids[0]!,
        name: primary.name,
        birthDate: primary.birth_date ?? members.find((m) => m.birth_date)?.birth_date ?? null,
        optOut: members.some((m) => m.care_opt_out_at),
        lastInboundAt: Math.max(0, ...members.map((m) => m.last_inbound_at ?? 0)) || null,
        lastMessageAt: latest.last_message_at,
        lastMessageDir: latest.last_message_dir,
      });
    }
    const purchases = (
      (await this.db.prepare("SELECT id, conversation_id, service_id, performed_at FROM purchases").all()) as {
        id: number;
        conversation_id: number;
        service_id: number | null;
        performed_at: number;
      }[]
    ).map((p) => ({ id: p.id, conversationId: groups.primaryOf(p.conversation_id), serviceId: p.service_id, performedAt: p.performed_at }));
    const services = ((await this.db.prepare("SELECT id, name, recall_days FROM services").all()) as { id: number; name: string; recall_days: number | null }[]).map(
      (s) => ({
        id: s.id,
        name: s.name,
        recallDays: s.recall_days,
      }),
    );
    return { now, conversations, purchases, services };
  }

  async segments(accountId: number | null = null) {
    const input = await this.customerInput(accountId);
    return buildSegments(input);
  }

  /** Khách đang đến hạn một bước của chuỗi tin. */
  async journey(steps: { day: number }[], accountId: number | null = null) {
    const input = await this.customerInput(accountId);
    return journeyDue({ ...input, steps });
  }

  // ---------------- Xếp hàng ----------------

  async rule(id: number) {
    return (await this.db.prepare("SELECT * FROM care_rules WHERE id = ?").get(id)) as RuleRow | undefined;
  }

  static idempotencyKey(segment: SegmentKey, m: Pick<SegmentMember, "anchorId" | "cycleKey">, ruleId?: number) {
    // Chuỗi tin: mỗi kịch bản chuỗi có tiến trình riêng
    return segment === "purchase_journey" ? `${segment}#${ruleId}:c${m.anchorId}:${m.cycleKey}` : `${segment}:c${m.anchorId}:${m.cycleKey}`;
  }

  /** Xếp tin cho một kịch bản. `claimed`: khách (theo mốc anchor) đã có tin trong lượt này (mỗi khách tối đa 1 tin/lượt). */
  private async enqueueRule(rule: RuleRow, claimed: Set<number>) {
    const mode = SEGMENTS[rule.segment]?.mode;
    if (mode === "event") return 0; // gửi theo sự kiện, không quét
    const now = this.clock();
    const groups = await loadGroups(this.db);
    const cooldownSince = now - (await this.settings()).cooldownDays * DAY;
    const exists = this.db.prepare("SELECT 1 FROM care_sends WHERE idempotency_key = ?");
    let items: { member: SegmentMember; step: number | null; variants: string[]; voucher: VoucherSpec | null }[];
    if (mode === "journey") {
      const steps = parseSteps(rule.steps_json);
      if (!steps.length) return 0;
      items = (await this.journey(steps, rule.zalo_account_id)).map(({ member, step }) => ({
        member,
        step,
        variants: steps[step]!.variants,
        voucher: steps[step]!.voucher,
      }));
    } else {
      const variants = parseVariants(rule.variants_json);
      if (!variants.length) return 0;
      const voucher = parseVoucher(rule.voucher_json);
      items = (await this.segments(rule.zalo_account_id))[rule.segment].map((member) => ({ member, step: null, variants, voucher }));
    }
    let added = 0;
    for (const { member: m, step, variants, voucher } of items) {
      const ids = groups.groupOf(m.conversationId);
      if (claimed.has(m.anchorId) || (await this.hasQueued(ids))) continue;
      const key = CareEngine.idempotencyKey(rule.segment, m, rule.id);
      // Đã xử lý chu kỳ này, hoặc vừa nhận tin tự động khác: không xếp thêm (và nhóm ưu tiên thấp hơn cũng không được chen vào)
      if ((await exists.get(key)) || (!COOLDOWN_EXEMPT.has(rule.segment) && (await this.lastAutoSentAt(ids)) > cooldownSince)) {
        claimed.add(m.anchorId);
        continue;
      }
      // Chuỗi tin: khách đã trả lời sau bước trước → dừng các bước sau (nếu kịch bản chọn vậy)
      if (step && rule.stop_on_reply && (await this.repliedSinceStep(rule.id, ids, m.cycleKey.replace(/:s\d+$/, "")))) {
        if (await this.insertSend(rule.id, m.conversationId, key, rule.segment, "", now, "skipped", "JOURNEY_REPLIED", step)) claimed.add(m.anchorId);
        continue;
      }
      const r = await this.queueText(rule, m, key, variants, { ...m.vars, ...voucherVars(voucher) }, step);
      if (r) {
        claimed.add(m.anchorId);
        if (r === "queued") added++;
      }
    }
    await this.db.prepare("UPDATE care_rules SET last_run_at = ? WHERE id = ?").run(now, rule.id);
    return added;
  }

  /** Dựng nội dung (chọn biến thể, điền biến, kiểm từ khoá cấm) rồi đưa vào hàng đợi. Trả về trạng thái nếu đã thêm. */
  private async queueText(rule: RuleRow, m: SegmentMember, key: string, variants: string[], vars: Record<string, string>, step: number | null) {
    const now = this.clock();
    const variant = pickVariant(variants, this.random);
    const extra: Record<string, string> =
      variant.includes("{ma_gioi_thieu}") && this.referralCodeOf ? { ma_gioi_thieu: await this.referralCodeOf(m.conversationId) } : {};
    const text = renderText(variant, { ...vars, ...extra });
    let status: "queued" | "skipped" = "queued";
    let reason: string | null = null;
    if (text === null) [status, reason] = ["skipped", "MISSING_VAR"];
    else {
      const acc = ((await this.db.prepare("SELECT zalo_account_id FROM conversations WHERE id = ?").get(m.conversationId)) as { zalo_account_id: number })
        .zalo_account_id;
      if (await findBannedKeyword(this.db, acc, text)) [status, reason] = ["skipped", "BANNED_KEYWORD"];
    }
    // Giãn ngẫu nhiên vài phút để không gửi dồn cùng lúc
    const at = now + Math.floor(this.random() * 5 * 60_000);
    return (await this.insertSend(rule.id, m.conversationId, key, rule.segment, text ?? "", at, status, reason, step)) ? status : null;
  }

  private async insertSend(
    ruleId: number,
    convId: number,
    key: string,
    segment: SegmentKey,
    text: string,
    at: number,
    status: string,
    reason: string | null,
    step: number | null,
  ) {
    const now = this.clock();
    const r = await this.db
      .prepare(
        `INSERT OR IGNORE INTO care_sends (rule_id, conversation_id, idempotency_key, segment, text, scheduled_at, status, reason, step, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(ruleId, convId, key, segment, text, at, status, reason, step, now, now);
    return r.changes > 0;
  }

  private async hasQueued(ids: number[]) {
    return !!(await this.db.prepare(`SELECT 1 FROM care_sends WHERE conversation_id IN (${inList(ids)}) AND status = 'queued' LIMIT 1`).get(...ids));
  }

  /** Khách có nhắn tới sau khi nhận một bước trước đó của cùng chuỗi (cùng lần mua) không. */
  private async repliedSinceStep(ruleId: number, ids: number[], purchaseCycle: string) {
    const prev = (await this.db
      .prepare(`SELECT MAX(sent_at) AS t FROM care_sends WHERE rule_id = ? AND status = 'sent' AND conversation_id IN (${inList(ids)}) AND idempotency_key LIKE ?`)
      .get(ruleId, ...ids, `%:${purchaseCycle}:s%`)) as { t: number | null };
    if (!prev.t) return false;
    return !!(await this.db.prepare(`SELECT 1 FROM messages WHERE conversation_id IN (${inList(ids)}) AND direction = 'in' AND ts > ? LIMIT 1`).get(...ids, prev.t));
  }

  /**
   * Sự kiện: người được giới thiệu vừa mua lần đầu → nhắn cảm ơn người giới thiệu (nếu có kịch bản "Cảm ơn người giới thiệu" đang bật).
   * Mã quà đã được cấp lúc thưởng, nên nội dung điền mã thật luôn.
   */
  async enqueueReferralThanks(e: { referralId: number; referrerId: number; referredName: string; voucher: { code: string; expiresAt: number; spec: VoucherSpec } }) {
    const rule = (await this.db
      .prepare("SELECT * FROM care_rules WHERE segment = 'referral_thanks' AND kind = 'auto' AND enabled = 1 ORDER BY id LIMIT 1")
      .get()) as RuleRow | undefined;
    if (!rule) return null;
    const variants = parseVariants(rule.variants_json);
    if (!variants.length) return null;
    const groups = await loadGroups(this.db);
    const target = groups.primaryOf(e.referrerId);
    const row = (await this.db.prepare("SELECT COALESCE(NULLIF(nickname, ''), name) AS name, zalo_account_id FROM conversations WHERE id = ?").get(target)) as
      | { name: string; zalo_account_id: number }
      | undefined;
    if (!row || (rule.zalo_account_id && rule.zalo_account_id !== row.zalo_account_id)) return null;
    const m: SegmentMember = {
      conversationId: target,
      anchorId: groups.anchorOf(target),
      name: row.name,
      reason: `Bạn được giới thiệu (${e.referredName}) vừa mua lần đầu`,
      cycleKey: `r${e.referralId}`,
      vars: { ten: row.name.trim().split(/\s+/).pop() ?? row.name, ban: e.referredName },
    };
    const vars = { ...m.vars, voucher: e.voucher.code, han_dung: fmtVnDate(e.voucher.expiresAt), uu_dai: describeOffer(e.voucher.spec) };
    return this.queueText(rule, m, CareEngine.idempotencyKey(rule.segment, m), variants, vars, null);
  }

  /** Lượt quét định kỳ: mọi kịch bản tự động đang bật, theo thứ tự ưu tiên nhóm (lần lượt từng đơn vị). */
  async enqueueAll(): Promise<number> {
    const counts = await eachUnit(this.db, () => this.enqueueUnit());
    return counts.reduce((a, b) => a + b, 0);
  }

  private async enqueueUnit() {
    await this.expireVouchers();
    if (!(await this.settings()).enabled) return 0;
    const rules = ((await this.db.prepare("SELECT * FROM care_rules WHERE kind = 'auto' AND enabled = 1").all()) as RuleRow[]).sort(
      (a, b) => SEGMENT_PRIORITY.indexOf(a.segment) - SEGMENT_PRIORITY.indexOf(b.segment) || a.id - b.id,
    );
    const claimed = new Set<number>();
    let added = 0;
    for (const r of rules) added += await this.enqueueRule(r, claimed);
    return added;
  }

  private async lastAutoSentAt(ids: number[]): Promise<number> {
    const r = (await this.db.prepare(`SELECT MAX(sent_at) AS t FROM care_sends WHERE conversation_id IN (${inList(ids)}) AND status = 'sent'`).get(...ids)) as {
      t: number | null;
    };
    return r.t ?? 0;
  }

  /** Chạy ngay một kịch bản (chiến dịch, hoặc kịch bản tự động muốn chạy luôn). */
  async runRule(ruleId: number) {
    const rule = await this.rule(ruleId);
    if (!rule) return null;
    return this.enqueueRule(rule, new Set());
  }

  /** Xem trước: ai sẽ nhận, nội dung mẫu, ai sẽ bị loại và vì sao — không gửi gì. */
  async preview(spec: { segment: SegmentKey; zaloAccountId: number | null; variants: string[]; voucher?: VoucherSpec | null; steps?: JourneyStep[]; ruleId?: number }) {
    const mode = SEGMENTS[spec.segment]?.mode;
    if (mode === "event") return [];
    const items =
      mode === "journey"
        ? (await this.journey(spec.steps ?? [], spec.zaloAccountId)).map(({ member, step }) => ({
            member,
            step,
            variants: spec.steps![step]!.variants,
            voucher: spec.steps![step]!.voucher,
          }))
        : (await this.segments(spec.zaloAccountId))[spec.segment].map((member) => ({
            member,
            step: null as number | null,
            variants: spec.variants,
            voucher: spec.voucher ?? null,
          }));
    const groups = await loadGroups(this.db);
    const exists = this.db.prepare("SELECT status FROM care_sends WHERE idempotency_key = ?");
    const conv = this.db.prepare(
      `SELECT c.last_inbound_at, z.display_name AS account_name, c.zalo_account_id FROM conversations c JOIN zalo_accounts z ON z.id = c.zalo_account_id WHERE c.id = ?`,
    );
    const cooldownSince = this.clock() - (await this.settings()).cooldownDays * DAY;
    const rnd = (() => {
      let i = 0;
      return () => (i++ % 997) / 997;
    })();
    const out = [];
    for (const { member: m, step, variants, voucher } of items) {
      const c = (await conv.get(m.conversationId)) as { last_inbound_at: number | null; account_name: string; zalo_account_id: number };
      const ids = groups.groupOf(m.conversationId);
      const vv = voucher ? { ...voucherVars(voucher), voucher: "ZPS-XXXXXX", han_dung: fmtSample(voucher) } : {};
      const text = variants.length ? renderText(pickVariant(variants, rnd), { ...m.vars, ...vv, ma_gioi_thieu: "MAGT1234" }) : null;
      const prev = (await exists.get(CareEngine.idempotencyKey(spec.segment, m, spec.ruleId))) as { status: string } | undefined;
      let blocked: string | null = null;
      if (!c.last_inbound_at) blocked = "NO_PRIOR_CHAT";
      else if (prev) blocked = "ALREADY_IN_CYCLE";
      else if (!COOLDOWN_EXEMPT.has(spec.segment) && (await this.lastAutoSentAt(ids)) > cooldownSince) blocked = "COOLDOWN";
      else if (variants.length && text === null) blocked = "MISSING_VAR";
      else if (text && (await findBannedKeyword(this.db, c.zalo_account_id, text))) blocked = "BANNED_KEYWORD";
      out.push({ conversationId: m.conversationId, name: m.name, accountName: c.account_name, reason: m.reason, text, blocked, step, linked: ids.length });
    }
    return out;
  }

  // ---------------- Gửi ----------------

  /** Gửi các tin đến hạn (lần lượt từng đơn vị, mỗi đơn vị theo cài đặt riêng). */
  drain(): Promise<{ sent: number }> {
    // Các lượt gửi chạy nối tiếp: gọi khi đang có lượt chạy thì chờ lượt đó xong rồi chạy lượt mới
    // (nhiều lời gọi trong lúc chờ dùng chung một lượt).
    if (this.drainWaiting) return this.drainWaiting;
    const p = this.drainTail.then(async () => {
      this.drainWaiting = null;
      const sent = await eachUnit(this.db, () => this.drainUnit());
      return { sent: sent.reduce((a, b) => a + b, 0) };
    });
    this.drainWaiting = p;
    this.drainTail = p.then(
      () => {},
      () => {},
    );
    return p;
  }

  private async drainUnit() {
    let sent = 0;
    const now = this.clock();
    const settings = await this.settings();
    const paused = await this.pausedAccounts();
    const due = (await this.db
      .prepare(
        `SELECT s.id, s.rule_id, s.conversation_id, s.segment, s.text, s.attempts, s.created_at,
                c.zalo_account_id, c.thread_type, c.care_opt_out_at, c.last_inbound_at,
                r.kind AS rule_kind, r.enabled AS rule_enabled, r.voucher_json, r.steps_json, s.step
         FROM care_sends s JOIN conversations c ON c.id = s.conversation_id JOIN care_rules r ON r.id = s.rule_id
         WHERE s.status = 'queued' AND s.scheduled_at <= ? ORDER BY s.scheduled_at, s.id LIMIT 200`,
      )
      .all(now)) as DueRow[];

    const groups = await loadGroups(this.db);
    // Khách gộp theo SĐT: "vừa chat", tần suất, từ chối nhận tin xét trên mọi hội thoại của khách
    const lastHuman = async (ids: number[]) =>
      ((await this.db.prepare(`SELECT MAX(ts) AS t FROM messages WHERE conversation_id IN (${inList(ids)}) AND care_send_id IS NULL`).get(...ids)) as {
        t: number | null;
      }).t;
    const autoSent = async (ids: number[], since: number) =>
      (
        (await this.db
          .prepare(`SELECT sent_at FROM care_sends WHERE conversation_id IN (${inList(ids)}) AND status = 'sent' AND sent_at > ?`)
          .all(...ids, since)) as { sent_at: number }[]
      ).map((r) => r.sent_at);
    const optedOut = async (ids: number[]) =>
      !!(await this.db.prepare(`SELECT 1 FROM conversations WHERE id IN (${inList(ids)}) AND care_opt_out_at IS NOT NULL`).get(...ids));
    const accountToday = this.db.prepare(
      `SELECT COUNT(*) AS n FROM care_sends s JOIN conversations c ON c.id = s.conversation_id
       WHERE c.zalo_account_id = ? AND s.status = 'sent' AND s.sent_at >= ?`,
    );

    for (const d of due) {
      const t = this.clock();
      if (d.rule_kind === "auto" && !d.rule_enabled) {
        await this.finish(d.id, "cancelled", "RULE_DISABLED");
        continue;
      }
      // Lời chúc sinh nhật chỉ có ý nghĩa trong đúng ngày
      if (d.segment === "birthday_today" && vnDayStart(t) !== vnDayStart(d.created_at)) {
        await this.finish(d.id, "skipped", "EXPIRED");
        continue;
      }
      const ids = groups.groupOf(d.conversation_id);
      const decision = decide({
        now: t,
        settings,
        createdAt: d.created_at,
        optOut: !!d.care_opt_out_at || (await optedOut(ids)),
        isGroup: d.thread_type === 1,
        hasPriorInbound: !!d.last_inbound_at,
        lastHumanMessageAt: await lastHuman(ids),
        autoSentAt: await autoSent(ids, t - 7 * DAY),
        accountConnected: this.manager.isConnected(d.zalo_account_id),
        accountPaused: !!paused[String(d.zalo_account_id)],
        accountSentToday: ((await accountToday.get(d.zalo_account_id, vnDayStart(t))) as { n: number }).n,
        accountNextAllowedAt: this.nextAllowed.get(d.zalo_account_id) ?? 0,
      });
      if (decision.action === "skip") {
        await this.finish(d.id, "skipped", decision.reason);
        continue;
      }
      if (decision.action === "defer") {
        await this.db.prepare("UPDATE care_sends SET scheduled_at = ?, reason = ?, updated_at = ? WHERE id = ?").run(decision.until, decision.reason, t, d.id);
        continue;
      }
      if (await this.sendOne(d, settings)) sent++;
    }
    return sent;
  }

  private async sendOne(d: DueRow, settings: CareSettings) {
    const acc = d.zalo_account_id;
    const gap = (settings.minGapSec + this.random() * Math.max(settings.maxGapSec - settings.minGapSec, 0)) * 1000;
    this.nextAllowed.set(acc, this.clock() + gap);
    await this.db.prepare("UPDATE care_sends SET attempts = attempts + 1, updated_at = ? WHERE id = ?").run(this.clock(), d.id);
    // Tin có mã ưu đãi: phát mã ngay trước khi gửi; gửi lỗi thì huỷ mã (spec: chỉ phát khi tin thật sự được gửi)
    let text = d.text;
    let voucherCode: string | null = null;
    if (hasVoucherToken(text)) {
      const spec = d.step !== null ? (parseSteps(d.steps_json)[d.step]?.voucher ?? null) : parseVoucher(d.voucher_json);
      if (!spec) {
        await this.finish(d.id, "skipped", "VOUCHER_REMOVED");
        return false;
      }
      const v = await this.issueVoucher(d.conversation_id, spec, { source: "care", ruleId: d.rule_id, careSendId: d.id });
      voucherCode = v.code;
      text = fillVoucher(text, v.code, v.expiresAt);
    }
    try {
      const messageId = await this.manager.sendAs(d.conversation_id, text, { careSendId: d.id });
      const t = this.clock();
      await this.db
        .prepare("UPDATE care_sends SET status = 'sent', reason = NULL, message_id = ?, sent_at = ?, text = ?, voucher_code = ?, updated_at = ? WHERE id = ?")
        .run(messageId, t, text, voucherCode, t, d.id);
      this.failStreak.set(acc, 0);
      return true;
    } catch (e) {
      if (voucherCode) {
        const v = (await this.db.prepare("UPDATE vouchers SET status = 'void', void_reason = 'Gửi tin thất bại' WHERE code = ? RETURNING id").get(voucherCode)) as
          | { id: number }
          | undefined;
        if (v) await logVoucherEvent(this.db, v.id, "void", null, { reason: "Gửi tin thất bại" }, this.clock());
      }
      const streak = (this.failStreak.get(acc) ?? 0) + 1;
      this.failStreak.set(acc, streak);
      const msg = e instanceof Error ? e.message : String(e);
      if (streak >= PAUSE_AFTER_FAILS) await this.pauseAccount(acc, `${streak} lần gửi lỗi liên tiếp: ${msg}`);
      if (d.attempts + 1 >= MAX_SEND_ATTEMPTS) await this.finish(d.id, "failed", "SEND_ERROR");
      else {
        const t = this.clock();
        await this.db
          .prepare("UPDATE care_sends SET scheduled_at = ?, reason = 'SEND_ERROR', updated_at = ? WHERE id = ?")
          .run(t + 10 * 60_000 * (d.attempts + 1), t, d.id);
      }
      return false;
    }
  }

  // ---------------- Voucher ----------------

  /** Phát một mã ưu đãi (mã không trùng trong đơn vị). */
  async issueVoucher(
    conversationId: number,
    spec: VoucherSpec,
    o: { source: "care" | "manual"; ruleId?: number; careSendId?: number; issuedBy?: number; note?: string },
  ) {
    const t = this.clock();
    const expiresAt = expiryFor(t, spec.validDays);
    const ins = this.db.prepare(
      `INSERT OR IGNORE INTO vouchers (code, conversation_id, kind, value, min_spend_vnd, source, rule_id, care_send_id, note, issued_by, issued_at, expires_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'issued') RETURNING id`,
    );
    for (let i = 0; i < 10; i++) {
      const code = newVoucherCode();
      const r = await ins.run(
        code,
        conversationId,
        spec.kind,
        spec.value,
        spec.minSpendVnd,
        o.source,
        o.ruleId ?? null,
        o.careSendId ?? null,
        o.note ?? null,
        o.issuedBy ?? null,
        t,
        expiresAt,
      );
      if (r.changes) {
        await logVoucherEvent(this.db, r.lastInsertRowid, "issued", o.issuedBy ?? null, { source: o.source, ruleId: o.ruleId ?? null, note: o.note ?? null }, t);
        return { code, expiresAt };
      }
    }
    throw new Error("Không tạo được mã ưu đãi");
  }

  /** Chuyển mã quá hạn sang "hết hạn" (trong phạm vi hiện tại). */
  async expireVouchers() {
    return Number((await this.db.prepare("UPDATE vouchers SET status = 'expired' WHERE status = 'issued' AND expires_at < ?").run(this.clock())).changes);
  }

  private async finish(id: number, status: "skipped" | "failed" | "cancelled", reason: string) {
    await this.db.prepare("UPDATE care_sends SET status = ?, reason = ?, updated_at = ? WHERE id = ?").run(status, reason, this.clock(), id);
  }

  async cancel(id: number) {
    return (await this.db.prepare("UPDATE care_sends SET status = 'cancelled', reason = 'MANUAL', updated_at = ? WHERE id = ? AND status = 'queued'").run(this.clock(), id))
      .changes > 0;
  }

  // ---------------- Khách nhắn tới ----------------

  /** Khách nhắn tới (qua bất kỳ số Zalo nào): huỷ tin đang chờ của khách đó; nhắn "dừng" thì ngưng hẳn trên mọi hội thoại cùng SĐT. */
  async onInbound(conversationId: number, text: string | null) {
    const t = this.clock();
    const ids = await groupIdsOf(this.db, conversationId);
    await this.db
      .prepare(`UPDATE care_sends SET status = 'cancelled', reason = 'CUSTOMER_REPLIED', updated_at = ? WHERE conversation_id IN (${inList(ids)}) AND status = 'queued'`)
      .run(t, ...ids);
    if (isOptOutMessage(text, (await this.settings()).optOutKeywords)) {
      await this.db.prepare(`UPDATE conversations SET care_opt_out_at = ? WHERE id IN (${inList(ids)}) AND care_opt_out_at IS NULL`).run(t, ...ids);
    }
  }

  // ---------------- Hiệu quả ----------------

  async stats() {
    const rules = (await this.db.prepare("SELECT * FROM care_rules ORDER BY id").all()) as RuleRow[];
    const statusStmt = this.db.prepare("SELECT status, reason, COUNT(*) AS n FROM care_sends WHERE rule_id = ? GROUP BY status, reason");
    const voucherStmt = this.db.prepare(
      `SELECT COUNT(CASE WHEN status <> 'void' THEN 1 END) AS issued, COUNT(CASE WHEN status = 'redeemed' THEN 1 END) AS redeemed,
              SUM(CASE WHEN status = 'redeemed' THEN bill_vnd END) AS revenue, SUM(CASE WHEN status = 'redeemed' THEN discount_vnd END) AS discount
       FROM vouchers WHERE rule_id = ?`,
    );
    const stepStmt = this.db.prepare("SELECT step, status, COUNT(*) AS n FROM care_sends WHERE rule_id = ? AND step IS NOT NULL GROUP BY step, status");
    const replied = this.db.prepare(
      `SELECT COUNT(DISTINCT s.conversation_id) AS n FROM care_sends s WHERE s.rule_id = ? AND s.status = 'sent' AND EXISTS (
         SELECT 1 FROM messages m WHERE m.conversation_id = s.conversation_id AND m.direction = 'in' AND m.ts > s.sent_at AND m.ts <= s.sent_at + ?)`,
    );
    const purchased = this.db.prepare(
      `SELECT COUNT(DISTINCT s.conversation_id) AS n FROM care_sends s WHERE s.rule_id = ? AND s.status = 'sent' AND EXISTS (
         SELECT 1 FROM purchases p WHERE p.conversation_id = s.conversation_id AND p.performed_at > s.sent_at AND p.performed_at <= s.sent_at + ?)`,
    );
    const out = [];
    for (const r of rules) {
      const rows = (await statusStmt.all(r.id)) as { status: string; reason: string | null; n: number }[];
      const count = (st: string) => rows.filter((x) => x.status === st).reduce((a, x) => a + x.n, 0);
      const reasons: Record<string, number> = {};
      for (const x of rows) if (x.status !== "sent" && x.reason) reasons[x.reason] = (reasons[x.reason] ?? 0) + x.n;
      const sent = count("sent");
      const rep = ((await replied.get(r.id, 7 * DAY)) as { n: number }).n;
      const pur = ((await purchased.get(r.id, 90 * DAY)) as { n: number }).n;
      const steps = parseSteps(r.steps_json);
      const stepRows = steps.length ? ((await stepStmt.all(r.id)) as { step: number; status: string; n: number }[]) : [];
      const vc = (await voucherStmt.get(r.id)) as { issued: number; redeemed: number; revenue: number | null; discount: number | null };
      out.push({
        ruleId: r.id,
        steps: steps.map((st, i) => ({
          day: st.day,
          sent: stepRows.filter((x) => x.step === i && x.status === "sent").reduce((a, x) => a + x.n, 0),
          queued: stepRows.filter((x) => x.step === i && x.status === "queued").reduce((a, x) => a + x.n, 0),
        })),
        vouchersIssued: vc.issued,
        vouchersRedeemed: vc.redeemed,
        voucherRevenueVnd: vc.revenue ?? 0,
        voucherDiscountVnd: vc.discount ?? 0,
        name: r.name,
        segment: r.segment,
        queued: count("queued"),
        sent,
        skipped: count("skipped"),
        cancelled: count("cancelled"),
        failed: count("failed"),
        reasons,
        replied: rep,
        replyRatePct: sent ? Math.round((rep / sent) * 1000) / 10 : 0,
        returned: pur,
        returnRatePct: sent ? Math.round((pur / sent) * 1000) / 10 : 0,
      });
    }
    return out;
  }
}

function fmtSample(v: VoucherSpec) {
  const d = new Date(Date.now() + v.validDays * DAY + 7 * 3_600_000);
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
}

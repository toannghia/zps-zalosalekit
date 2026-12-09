import type { DB } from "../db.ts";
import { eachUnit, now as realNow } from "../db.ts";
import { conversationPerms, maskPhones, type Role, type Viewer } from "../permissions.ts";
import { loadConversationFor } from "../views.ts";
import type { StoredMessageEvent, ZaloManager } from "../zalo/manager.ts";

/**
 * Đo thời gian phản hồi khách và nhắc nhân viên.
 *
 * Một "lượt chờ" bắt đầu từ tin khách đầu tiên chưa được trả lời, kết thúc khi shop trả lời
 * (qua hệ thống hoặc từ app Zalo trên điện thoại). Tin chăm sóc tự động không tính là trả lời.
 * Thời gian chờ chỉ tính trong giờ làm việc.
 *  - Quá `warnAfterMin`: nhắc người phụ trách (chưa ai phụ trách → người trực nhận khách mới).
 *  - Quá `escalateAfterMin`: báo quản lý (admin).
 */
export type SlaSettings = {
  enabled: boolean;
  /** Tính cả nhóm Zalo (mặc định chỉ chat 1-1). */
  includeGroups: boolean;
  warnAfterMin: number;
  escalateAfterMin: number;
  /** Giờ làm việc theo giờ Việt Nam, "HH:MM". workEnd "24:00" = hết ngày. */
  workStart: string;
  workEnd: string;
  /** 0 = Chủ nhật … 6 = Thứ bảy */
  workDays: number[];
  /** Báo admin khi quá hạn lần 2. */
  notifyAdmins: boolean;
};

export const DEFAULT_SLA: SlaSettings = {
  enabled: true,
  includeGroups: false,
  warnAfterMin: 5,
  escalateAfterMin: 15,
  workStart: "08:00",
  workEnd: "21:00",
  workDays: [0, 1, 2, 3, 4, 5, 6],
  notifyAdmins: true,
};

export class SlaError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const VN = 7 * 3_600_000;
const DAY = 86_400_000;
const MIN = 60_000;
const ECHO_MS = 60_000;
/** Lượt chờ tạo lúc khởi động (không rõ đã nhắc chưa): không nhắc, không tính là trễ. */
const SILENT = 9;
const dayStart = (t: number) => Math.floor((t + VN) / DAY) * DAY - VN;
const hhmm = (s: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 24 || mi > 59 || (h === 24 && mi > 0)) return null;
  return h * 60 + mi;
};

/** Thời gian (ms) giữa a và b nằm trong giờ làm việc. */
export function businessMs(a: number, b: number, s: Pick<SlaSettings, "workStart" | "workEnd" | "workDays">): number {
  if (b <= a) return 0;
  const ws = (hhmm(s.workStart) ?? 0) * MIN;
  const we = (hhmm(s.workEnd) ?? 24 * 60) * MIN;
  if (we <= ws || !s.workDays.length) return 0;
  let total = 0;
  const last = dayStart(b);
  let d = dayStart(a);
  // Quá 60 ngày thì bỏ phần đầu (khách chờ lâu như vậy đã là quá hạn)
  if ((last - d) / DAY > 60) d = last - 60 * DAY;
  for (; d <= last; d += DAY) {
    if (!s.workDays.includes(new Date(d + VN).getUTCDay())) continue;
    total += Math.max(0, Math.min(b, d + we) - Math.max(a, d + ws));
  }
  return total;
}

type WaitRow = {
  id: number;
  conversation_id: number;
  zalo_account_id: number;
  started_at: number;
  last_in_at: number;
  in_count: number;
  status: "open" | "answered" | "dismissed";
  level: number;
  answered_at: number | null;
  answered_by: number | null;
  answered_via: string | null;
  business_ms: number | null;
  owner_ids: string | null;
};


const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
};
const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

/**
 * Mọi hàm chạy trong phạm vi MỘT đơn vị (yêu cầu của người dùng, hoặc sự kiện tin nhắn của số Zalo).
 * Việc nền (tick, backfill) gọi ngoài phạm vi đơn vị thì lặp qua từng đơn vị đang hoạt động.
 */
export class SlaService {
  private db: DB;
  private manager: ZaloManager;
  private clock: () => number;
  private timer: NodeJS.Timeout | null = null;

  constructor(db: DB, manager: ZaloManager, opts: { now?: () => number } = {}) {
    this.db = db;
    this.manager = manager;
    this.clock = opts.now ?? realNow;
    manager.messageListeners.push((e) => this.onMessage(e));
  }

  start(intervalMs = 30_000) {
    void this.backfill().catch((e) => console.error("[sla]", e));
    this.timer = setInterval(() => void this.tick().catch((e) => console.error("[sla]", e)), intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // ---------------- Cài đặt ----------------

  async settings(): Promise<SlaSettings> {
    const r = (await this.db.prepare("SELECT value FROM settings WHERE key = 'sla'").get()) as { value: string } | undefined;
    try {
      return { ...DEFAULT_SLA, ...(r ? JSON.parse(r.value) : {}) };
    } catch {
      return { ...DEFAULT_SLA };
    }
  }

  async saveSettings(b: Record<string, unknown>): Promise<SlaSettings> {
    const cur = await this.settings();
    const next: SlaSettings = { ...cur };
    if (b.enabled !== undefined) next.enabled = b.enabled === true;
    if (b.includeGroups !== undefined) next.includeGroups = b.includeGroups === true;
    if (b.notifyAdmins !== undefined) next.notifyAdmins = b.notifyAdmins === true;
    for (const k of ["warnAfterMin", "escalateAfterMin"] as const) {
      if (b[k] === undefined) continue;
      const v = Number(b[k]);
      if (!Number.isInteger(v) || v < 1 || v > 24 * 60) throw new SlaError(400, "Số phút phải từ 1 đến 1440");
      next[k] = v;
    }
    if (next.escalateAfterMin <= next.warnAfterMin) throw new SlaError(400, "Mốc báo quản lý phải lớn hơn mốc nhắc nhân viên");
    for (const k of ["workStart", "workEnd"] as const) {
      if (b[k] === undefined) continue;
      if (typeof b[k] !== "string" || hhmm(b[k] as string) === null) throw new SlaError(400, "Giờ phải có dạng HH:MM");
      next[k] = (b[k] as string).trim().padStart(5, "0");
    }
    if ((hhmm(next.workEnd) ?? 0) <= (hhmm(next.workStart) ?? 0)) throw new SlaError(400, "Giờ kết thúc phải sau giờ bắt đầu");
    if (b.workDays !== undefined) {
      if (!Array.isArray(b.workDays)) throw new SlaError(400, "Ngày làm việc không hợp lệ");
      const days = [...new Set(b.workDays.map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
      if (!days.length) throw new SlaError(400, "Chọn ít nhất một ngày làm việc");
      next.workDays = days;
    }
    await this.db
      .prepare("INSERT INTO settings (key, value) VALUES ('sla', ?) ON CONFLICT(unit_id, key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify(next));
    return next;
  }

  // ---------------- Theo dõi tin nhắn ----------------

  private async openWait(convId: number) {
    return (await this.db.prepare("SELECT * FROM reply_waits WHERE conversation_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1").get(convId)) as
      | WaitRow
      | undefined;
  }

  private async ownersOf(convId: number) {
    return ((await this.db.prepare("SELECT user_id FROM conversation_assignees WHERE conversation_id = ? ORDER BY assigned_at").all(convId)) as { user_id: number }[]).map(
      (r) => r.user_id,
    );
  }

  async onMessage(e: StoredMessageEvent) {
    if (e.isGroup && !(await this.settings()).includeGroups) return;
    if (e.direction === "in") {
      const w = await this.openWait(e.conversationId);
      if (w) {
        await this.db.prepare("UPDATE reply_waits SET last_in_at = GREATEST(last_in_at, ?), in_count = in_count + 1 WHERE id = ?").run(e.ts, w.id);
        return;
      }
      const acc = (await this.db.prepare("SELECT zalo_account_id FROM conversations WHERE id = ?").get(e.conversationId)) as
        | { zalo_account_id: number }
        | undefined;
      if (!acc) return;
      await this.db
        .prepare("INSERT INTO reply_waits (conversation_id, zalo_account_id, started_at, last_in_at, in_count, status) VALUES (?, ?, ?, ?, 1, 'open')")
        .run(e.conversationId, acc.zalo_account_id, e.ts, e.ts);
      await this.db.prepare("UPDATE conversations SET waiting_since = ? WHERE id = ?").run(e.ts, e.conversationId);
      return;
    }
    if (e.automated) return; // tin chăm sóc tự động không phải nhân viên trả lời
    const w = await this.openWait(e.conversationId);
    // Trợ lý AI đã trả lời: khách không còn chờ, không nhắc nhân viên
    if (e.ai) {
      if (w) await this.close(w, "answered", e.ts, null, "ai");
      return;
    }
    if (!w) {
      // "Tiếng vọng" của tin gửi qua hệ thống tới trước: đã đóng lượt chờ là "trả lời từ điện thoại", gắn lại người gửi.
      if (e.userId !== null)
        await this.db
          .prepare(
            `UPDATE reply_waits SET answered_by = ?, answered_via = 'app'
             WHERE id = (SELECT id FROM reply_waits WHERE conversation_id = ? AND status = 'answered' AND answered_by IS NULL AND answered_via = 'native' AND answered_at >= ? ORDER BY id DESC LIMIT 1)`,
          )
          .run(e.userId, e.conversationId, e.ts - ECHO_MS);
      return;
    }
    await this.close(w, "answered", e.ts, e.userId, e.userId !== null ? "app" : e.via);
  }

  private async close(w: WaitRow, status: "answered" | "dismissed", at: number, userId: number | null, via: string | null) {
    const ms = businessMs(w.started_at, at, await this.settings());
    const owners = (await this.ownersOf(w.conversation_id)).join(",") || null;
    if (status === "answered")
      await this.db
        .prepare("UPDATE reply_waits SET status = 'answered', answered_at = ?, answered_by = ?, answered_via = ?, business_ms = ?, owner_ids = ? WHERE id = ?")
        .run(at, userId, via, ms, owners, w.id);
    else
      await this.db
        .prepare("UPDATE reply_waits SET status = 'dismissed', answered_at = ?, dismissed_by = ?, business_ms = ?, owner_ids = ? WHERE id = ?")
        .run(at, userId, ms, owners, w.id);
    await this.db.prepare("UPDATE conversations SET waiting_since = NULL WHERE id = ?").run(w.conversation_id);
    const users = ((await this.db.prepare("SELECT DISTINCT user_id FROM staff_alerts WHERE wait_id = ? AND resolved_at IS NULL").all(w.id)) as { user_id: number }[]).map(
      (r) => r.user_id,
    );
    await this.db.prepare("UPDATE staff_alerts SET resolved_at = ? WHERE wait_id = ? AND resolved_at IS NULL").run(at, w.id);
    for (const uid of users) this.manager.notify(uid, "sla:resolved", { waitId: w.id, conversationId: w.conversation_id });
  }

  /** Đánh dấu khách không cần trả lời (VD khách nhắn "ok cảm ơn"). */
  async dismiss(convId: number, userId: number) {
    const w = await this.openWait(convId);
    if (!w) throw new SlaError(400, "Khách này không đang chờ trả lời");
    await this.close(w, "dismissed", this.clock(), userId, null);
    await this.manager.broadcastConversation(convId);
  }

  /** Khi khởi động: tạo lượt chờ cho các hội thoại đang có tin khách chưa trả lời (không nhắc, tránh dồn thông báo). */
  async backfill(): Promise<number> {
    const counts = await eachUnit(this.db, () => this.backfillUnit());
    return counts.reduce((a, b) => a + b, 0);
  }

  private async backfillUnit() {
    const groups = (await this.settings()).includeGroups;
    const rows = (await this.db
      .prepare(
        `SELECT c.id, c.zalo_account_id,
                (SELECT MIN(m.ts) FROM messages m WHERE m.conversation_id = c.id AND m.direction = 'in'
                   AND m.ts > COALESCE((SELECT MAX(o.ts) FROM messages o WHERE o.conversation_id = c.id AND o.direction = 'out' AND o.care_send_id IS NULL), 0)) AS started
         FROM conversations c
         WHERE c.last_message_dir = 'in' ${groups ? "" : "AND c.thread_type = 0"}
           AND NOT EXISTS (SELECT 1 FROM reply_waits w WHERE w.conversation_id = c.id AND w.status = 'open')`,
      )
      .all()) as { id: number; zalo_account_id: number; started: number | null }[];
    const ins = this.db.prepare(
      "INSERT INTO reply_waits (conversation_id, zalo_account_id, started_at, last_in_at, in_count, status, level) VALUES (?, ?, ?, ?, 1, 'open', ?)",
    );
    let n = 0;
    // Lượt chờ đã đóng sau tin khách đó (đã trả lời / "không cần trả lời") thì thôi
    const closed = this.db.prepare("SELECT 1 FROM reply_waits WHERE conversation_id = ? AND answered_at >= ? LIMIT 1");
    for (const r of rows) {
      if (!r.started || (await closed.get(r.id, r.started))) continue;
      await ins.run(r.id, r.zalo_account_id, r.started, r.started, SILENT);
      await this.db.prepare("UPDATE conversations SET waiting_since = ? WHERE id = ?").run(r.started, r.id);
      n++;
    }
    return n;
  }

  // ---------------- Nhắc nhở ----------------

  private async activeUser(id: number): Promise<Viewer | undefined> {
    const u = (await this.db.prepare("SELECT id, role, unit_id FROM users WHERE id = ? AND active = 1 AND unit_id IS NOT NULL").get(id)) as
      | { id: number; role: Role; unit_id: number }
      | undefined;
    return u ? { id: u.id, role: u.role, unitId: u.unit_id } : undefined;
  }

  /** Người cần nhắc ở mức 1: người phụ trách (gửi tin được); chưa ai phụ trách thì người trực nhận khách mới của số Zalo đó. */
  private async warnTargets(w: WaitRow): Promise<number[]> {
    const owners: number[] = [];
    for (const id of await this.ownersOf(w.conversation_id)) {
      const u = await this.activeUser(id);
      if (u && (await conversationPerms(this.db, u, w.conversation_id)).canSend) owners.push(id);
    }
    if (owners.length) return owners;
    const duty = (
      (await this.db
        .prepare(
          `SELECT s.user_id FROM staff_zalo_access s JOIN users u ON u.id = s.user_id
           WHERE s.zalo_account_id = ? AND s.can_view_unassigned = 1 AND s.can_send = 1 AND u.active = 1 AND u.role = 'staff'`,
        )
        .all(w.zalo_account_id)) as { user_id: number }[]
    ).map((r) => r.user_id);
    return duty.length ? duty : this.admins();
  }

  /** Admin của đơn vị hiện tại (RLS chỉ để lộ người dùng của đơn vị đang xử lý). */
  private async admins() {
    return ((await this.db.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all()) as { id: number }[]).map((r) => r.id);
  }

  /** Quét các lượt chờ đang mở; gửi nhắc khi quá hạn. Trả về số nhắc đã tạo. */
  async tick(): Promise<number> {
    const counts = await eachUnit(this.db, () => this.tickUnit());
    return counts.reduce((a, b) => a + b, 0);
  }

  private async tickUnit() {
    const s = await this.settings();
    if (!s.enabled) return 0;
    const t = this.clock();
    const open = (await this.db
      .prepare(
        `SELECT w.* FROM reply_waits w JOIN conversations c ON c.id = w.conversation_id
         WHERE w.status = 'open' AND w.level < 2 ${s.includeGroups ? "" : "AND c.thread_type = 0"}`,
      )
      .all()) as WaitRow[];
    let created = 0;
    for (const w of open) {
      const ms = businessMs(w.started_at, t, s);
      let level = w.level;
      if (level < 1 && ms >= s.warnAfterMin * MIN) {
        created += await this.alert(w, "warn", await this.warnTargets(w), t, ms);
        level = 1;
      }
      if (level < 2 && ms >= s.escalateAfterMin * MIN) {
        if (s.notifyAdmins) created += await this.alert(w, "escalate", await this.admins(), t, ms);
        level = 2;
      }
      if (level !== w.level) await this.db.prepare("UPDATE reply_waits SET level = ? WHERE id = ?").run(level, w.id);
    }
    return created;
  }

  private async alert(w: WaitRow, kind: "warn" | "escalate", users: number[], t: number, ms: number) {
    const ins = this.db.prepare("INSERT INTO staff_alerts (user_id, conversation_id, wait_id, kind, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id");
    for (const uid of [...new Set(users)]) {
      const { id } = (await ins.get(uid, w.conversation_id, w.id, kind, t)) as { id: number };
      const view = await this.alertView(uid, id);
      if (view) this.manager.notify(uid, "sla:alert", { ...view, waitedMs: ms });
    }
    return users.length;
  }

  // ---------------- Xem ----------------

  private async alertView(userId: number, alertId: number) {
    return (await this.alerts(userId, { id: alertId }))[0] ?? null;
  }

  /** Nhắc nhở của một người (mới nhất trước). */
  async alerts(userId: number, f: { id?: number; limit?: number } = {}) {
    const u = await this.activeUser(userId);
    if (!u) return [];
    const s = await this.settings();
    const t = this.clock();
    const rows = (await this.db
      .prepare(
        `SELECT a.id, a.kind, a.conversation_id, a.created_at, a.read_at, a.resolved_at, c.name, c.nickname, z.display_name AS account_name, w.started_at, w.business_ms, w.status AS wait_status
         FROM staff_alerts a JOIN conversations c ON c.id = a.conversation_id JOIN zalo_accounts z ON z.id = c.zalo_account_id LEFT JOIN reply_waits w ON w.id = a.wait_id
         WHERE a.user_id = ? ${f.id ? "AND a.id = ?" : ""} ORDER BY a.id DESC LIMIT ?`,
      )
      .all(...[userId, ...(f.id ? [f.id] : []), f.limit ?? 50])) as {
      id: number;
      kind: "warn" | "escalate";
      conversation_id: number;
      created_at: number;
      read_at: number | null;
      resolved_at: number | null;
      name: string;
      nickname: string | null;
      account_name: string;
      started_at: number | null;
      business_ms: number | null;
      wait_status: string | null;
    }[];
    const out = [];
    for (const r of rows) {
      const seePhone = (await conversationPerms(this.db, u, r.conversation_id)).canSeePhone;
      const name = r.nickname || r.name;
      out.push({
        id: r.id,
        kind: r.kind,
        conversationId: r.conversation_id,
        conversationName: seePhone ? name : maskPhones(name),
        accountName: r.account_name,
        waitingSince: r.started_at,
        waitedMs: r.wait_status === "open" && r.started_at ? businessMs(r.started_at, t, s) : r.business_ms,
        createdAt: r.created_at,
        readAt: r.read_at,
        resolvedAt: r.resolved_at,
      });
    }
    return out;
  }

  async unreadCount(userId: number) {
    return ((await this.db.prepare("SELECT COUNT(*) AS n FROM staff_alerts WHERE user_id = ? AND read_at IS NULL AND resolved_at IS NULL").get(userId)) as { n: number })
      .n;
  }

  async markRead(userId: number, alertId?: number) {
    const t = this.clock();
    if (alertId) await this.db.prepare("UPDATE staff_alerts SET read_at = COALESCE(read_at, ?) WHERE id = ? AND user_id = ?").run(t, alertId, userId);
    else await this.db.prepare("UPDATE staff_alerts SET read_at = ? WHERE user_id = ? AND read_at IS NULL").run(t, userId);
  }

  /** Khách đang chờ trả lời (admin: tất cả; nhân viên: hội thoại mình thấy). */
  async openList(viewer: Viewer) {
    const s = await this.settings();
    const t = this.clock();
    const rows = (await this.db
      .prepare(
        `SELECT w.id, w.conversation_id, w.started_at, w.last_in_at, w.in_count, w.level, z.display_name AS account_name
         FROM reply_waits w JOIN conversations c ON c.id = w.conversation_id JOIN zalo_accounts z ON z.id = c.zalo_account_id
         WHERE w.unit_id = ? AND w.status = 'open' ${s.includeGroups ? "" : "AND c.thread_type = 0"} ORDER BY w.started_at`,
      )
      .all(viewer.unitId)) as { id: number; conversation_id: number; started_at: number; last_in_at: number; in_count: number; level: number; account_name: string }[];
    const out = [];
    for (const r of rows) {
      const loaded = await loadConversationFor(this.db, viewer, r.conversation_id);
      if (!loaded) continue;
      const v = loaded.view;
      out.push({
        waitId: r.id,
        conversationId: r.conversation_id,
        name: v.nickname || v.name,
        avatar: v.avatar,
        accountName: r.account_name,
        assignees: v.assignees,
        startedAt: r.started_at,
        lastInAt: r.last_in_at,
        messages: r.in_count,
        level: r.level,
        waitedMs: businessMs(r.started_at, t, s),
        totalMs: t - r.started_at,
      });
    }
    return out;
  }

  /** Thống kê theo khoảng ngày (VN) của lúc khách bắt đầu chờ. */
  async stats(f: { unitId: number; from: number; to: number; accountId?: number }) {
    const s = await this.settings();
    const t = this.clock();
    const from = dayStart(f.from);
    const to = dayStart(f.to) + DAY;
    const acc = f.accountId ? "AND w.zalo_account_id = ?" : "";
    const accArg = f.accountId ? [f.accountId] : [];
    const waits = (await this.db
      .prepare(
        `SELECT w.* FROM reply_waits w JOIN conversations c ON c.id = w.conversation_id
         WHERE w.unit_id = ? AND w.started_at >= ? AND w.started_at < ? ${acc} ${s.includeGroups ? "" : "AND c.thread_type = 0"}`,
      )
      .all(f.unitId, from, to, ...accArg)) as WaitRow[];
    const warnMs = s.warnAfterMin * MIN;
    const answered = waits.filter((w) => w.status === "answered");
    const times = answered.map((w) => w.business_ms ?? 0);
    const openNow = waits.filter((w) => w.status === "open");

    const users = (await this.db.prepare("SELECT id, display_name, role, active FROM users WHERE unit_id = ? ORDER BY display_name").all(f.unitId)) as {
      id: number;
      display_name: string;
      role: Role;
      active: number;
    }[];
    const alertRows = (await this.db
      .prepare(
        `SELECT a.user_id, a.kind, COUNT(*) AS n FROM staff_alerts a JOIN reply_waits w ON w.id = a.wait_id
         WHERE a.unit_id = ? AND a.created_at >= ? AND a.created_at < ? ${acc} GROUP BY a.user_id, a.kind`,
      )
      .all(f.unitId, from, to, ...accArg)) as { user_id: number; kind: string; n: number }[];
    const currentOwners = new Map<number, number[]>();
    for (const w of openNow) currentOwners.set(w.id, await this.ownersOf(w.conversation_id));

    const staff = users
      .map((u) => {
        const mine = answered.filter((w) => w.answered_by === u.id);
        const ms = mine.map((w) => w.business_ms ?? 0);
        const ownedClosed = waits.filter((w) => w.status !== "open" && (w.owner_ids ?? "").split(",").includes(String(u.id)));
        const ownedOpen = openNow.filter((w) => currentOwners.get(w.id)!.includes(u.id));
        const owned = [...ownedClosed, ...ownedOpen];
        return {
          userId: u.id,
          name: u.display_name,
          role: u.role,
          active: !!u.active,
          answered: mine.length,
          avgMs: avg(ms),
          medianMs: median(ms),
          onTimeRate: mine.length ? mine.filter((w) => (w.business_ms ?? 0) <= warnMs).length / mine.length : null,
          customers: owned.length,
          late: owned.filter((w) => w.level >= 1 && w.level !== SILENT).length,
          escalated: owned.filter((w) => w.level === 2).length,
          warnings: alertRows.filter((a) => a.user_id === u.id && a.kind === "warn").reduce((n, a) => n + a.n, 0),
          openNow: ownedOpen.length,
          longestOpenMs: ownedOpen.length ? Math.max(...ownedOpen.map((w) => businessMs(w.started_at, t, s))) : null,
        };
      })
      .filter((x) => x.answered || x.customers || x.warnings);

    const days = new Map<number, { day: number; waits: number; answered: number; onTime: number; ms: number[] }>();
    for (const w of waits) {
      const d = dayStart(w.started_at);
      const g = days.get(d) ?? { day: d, waits: 0, answered: 0, onTime: 0, ms: [] };
      g.waits++;
      if (w.status === "answered") {
        g.answered++;
        g.ms.push(w.business_ms ?? 0);
        if ((w.business_ms ?? 0) <= warnMs) g.onTime++;
      }
      days.set(d, g);
    }

    return {
      settings: { warnAfterMin: s.warnAfterMin, escalateAfterMin: s.escalateAfterMin },
      totals: {
        waits: waits.length,
        answered: answered.length,
        dismissed: waits.filter((w) => w.status === "dismissed").length,
        open: openNow.length,
        openUnassigned: openNow.filter((w) => !currentOwners.get(w.id)!.length).length,
        onTimeRate: answered.length ? answered.filter((w) => (w.business_ms ?? 0) <= warnMs).length / answered.length : null,
        avgMs: avg(times),
        medianMs: median(times),
        late: waits.filter((w) => w.level >= 1 && w.level !== SILENT).length,
        escalated: waits.filter((w) => w.level === 2).length,
        viaPhone: answered.filter((w) => w.answered_via === "native" && w.answered_by === null).length,
      },
      staff,
      byDay: [...days.values()].sort((a, b) => a.day - b.day).map((g) => ({ day: g.day, waits: g.waits, answered: g.answered, onTime: g.onTime, avgMs: avg(g.ms) })),
    };
  }
}

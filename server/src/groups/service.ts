/**
 * Quản lý nhóm Zalo qua tài khoản cá nhân: xem thành viên, thêm/xoá/duyệt, phó nhóm, cài đặt, link mời,
 * tạo nhóm, và gửi một tin/bình chọn/ghi chú vào nhiều nhóm theo nhịp an toàn.
 *
 * Mọi thao tác đều ghi nhật ký (group_actions). Zalo chỉ cho trưởng/phó nhóm quản lý, nên lỗi
 * phân quyền từ Zalo được báo lại nguyên văn cho người dùng.
 */
import { eachUnit, tx, type DB } from "../db.ts";
import { findBannedKeyword } from "../routes/keywords.ts";
import type { ZaloManager } from "../zalo/manager.ts";
import { GROUP_SETTING_KEYS, type GroupDetails, type GroupSettings, type ZaloGroups } from "../zalo/types.ts";

export class GroupError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type GroupLimits = {
  /** Số người tối đa được thêm vào nhóm mỗi ngày, trên mỗi số Zalo (kéo người nhiều dễ bị khoá). */
  addPerDay: number;
  /** Số người tối đa mỗi lần thêm. */
  maxAddPerCall: number;
  /** Số nhóm tối đa nhận tin gửi hàng loạt mỗi ngày, trên mỗi số Zalo. */
  broadcastPerDay: number;
  /** Khoảng cách ngẫu nhiên giữa 2 nhóm khi gửi hàng loạt (giây). */
  minGapSec: number;
  maxGapSec: number;
};

export const DEFAULT_GROUP_LIMITS: GroupLimits = { addPerDay: 50, maxAddPerCall: 20, broadcastPerDay: 30, minGapSec: 60, maxGapSec: 180 };

const CACHE_TTL_MS = 10 * 60_000;
const DRAIN_EVERY_MS = 20_000;
const MAX_ATTEMPTS = 3;
const VN_OFFSET = 7 * 3_600_000;
const DAY = 86_400_000;
const vnDayStart = (t: number) => Math.floor((t + VN_OFFSET) / DAY) * DAY - VN_OFFSET;

type ConvRow = { id: number; zalo_account_id: number; thread_id: string; thread_type: number; name: string };

export type BroadcastPayload =
  | { kind: "text"; text: string }
  | { kind: "poll"; question: string; options: string[]; allowMultiChoices: boolean; expiresAt: number | null }
  | { kind: "note"; title: string; pin: boolean };

export class GroupService {
  private db: DB;
  private manager: ZaloManager;
  private clock: () => number;
  private random: () => number;
  private nextAllowed = new Map<number, number>();
  private timer: NodeJS.Timeout | null = null;
  private drainTail: Promise<void> = Promise.resolve();
  private drainWaiting: Promise<{ sent: number }> | null = null;

  constructor(db: DB, manager: ZaloManager, opts: { now?: () => number; random?: () => number } = {}) {
    this.db = db;
    this.manager = manager;
    this.clock = opts.now ?? Date.now;
    this.random = opts.random ?? Math.random;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.drain().catch((e) => console.error("[groups]", e)), DRAIN_EVERY_MS);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // ---------------- Giới hạn ----------------

  async limits(): Promise<GroupLimits> {
    const r = (await this.db.prepare("SELECT value FROM settings WHERE key = 'groups'").get()) as { value: string } | undefined;
    try {
      return { ...DEFAULT_GROUP_LIMITS, ...(r ? JSON.parse(r.value) : {}) };
    } catch {
      return DEFAULT_GROUP_LIMITS;
    }
  }

  async saveLimits(b: Record<string, unknown>): Promise<GroupLimits> {
    const next = { ...(await this.limits()) };
    const num = (k: keyof GroupLimits, min: number, max: number) => {
      if (b[k] === undefined) return;
      const n = Number(b[k]);
      if (!Number.isInteger(n) || n < min || n > max) throw new GroupError(400, `"${k}" phải là số nguyên ${min}–${max}`);
      next[k] = n;
    };
    num("addPerDay", 1, 500);
    num("maxAddPerCall", 1, 50);
    num("broadcastPerDay", 1, 500);
    num("minGapSec", 5, 3600);
    num("maxGapSec", 5, 3600);
    if (next.maxGapSec < next.minGapSec) throw new GroupError(400, "Khoảng cách tối đa phải ≥ tối thiểu");
    await this.db
      .prepare("INSERT INTO settings (key, value) VALUES ('groups', ?) ON CONFLICT(unit_id, key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify(next));
    return next;
  }

  // ---------------- Tiện ích ----------------

  private async conv(id: number): Promise<ConvRow> {
    const c = (await this.db.prepare("SELECT id, zalo_account_id, thread_id, thread_type, name FROM conversations WHERE id = ?").get(id)) as ConvRow | undefined;
    if (!c) throw new GroupError(404, "Không tìm thấy hội thoại");
    if (c.thread_type !== 1) throw new GroupError(400, "Hội thoại này không phải nhóm");
    return c;
  }

  private api(accountId: number): ZaloGroups {
    const s = this.manager.getSession(accountId);
    if (!s) throw new GroupError(409, "Số Zalo này đang mất kết nối, chưa thao tác nhóm được");
    if (!s.groups) throw new GroupError(501, "Kết nối Zalo hiện tại không hỗ trợ quản lý nhóm");
    return s.groups;
  }

  private async log(convId: number | null, accountId: number, actorId: number | null, action: string, detail: unknown, ok: boolean, error: string | null = null) {
    await this.db
      .prepare("INSERT INTO group_actions (conversation_id, zalo_account_id, actor_id, action, detail, ok, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(convId, accountId, actorId, action, detail === undefined ? null : JSON.stringify(detail), ok ? 1 : 0, error, this.clock());
  }

  /** Chạy một thao tác trên Zalo, ghi nhật ký, đổi lỗi Zalo thành lỗi dễ hiểu. Xong thì bỏ bản lưu tạm để lần xem sau lấy mới. */
  private async act<T>(c: ConvRow, actorId: number, action: string, detail: unknown, fn: (g: ZaloGroups) => Promise<T>, logResult?: (r: T) => unknown): Promise<T> {
    const g = this.api(c.zalo_account_id);
    try {
      const r = await fn(g);
      await this.log(c.id, c.zalo_account_id, actorId, action, logResult ? { ...(detail as object), ...(logResult(r) as object) } : detail, true);
      await this.db.prepare("DELETE FROM group_cache WHERE conversation_id = ?").run(c.id);
      return r;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await this.log(c.id, c.zalo_account_id, actorId, action, detail, false, msg);
      if (e instanceof GroupError) throw e;
      throw new GroupError(409, `Zalo từ chối: ${msg}`);
    }
  }

  // ---------------- Xem nhóm ----------------

  /** Thông tin nhóm + thành viên (lưu tạm 10 phút). Mất kết nối thì trả bản lưu cũ kèm `stale`. */
  async details(convId: number, refresh = false) {
    const c = await this.conv(convId);
    const cached = (await this.db.prepare("SELECT data_json, invite_link, fetched_at FROM group_cache WHERE conversation_id = ?").get(c.id)) as
      | { data_json: string; invite_link: string | null; fetched_at: number }
      | undefined;
    const fresh = cached && this.clock() - cached.fetched_at < CACHE_TTL_MS;
    let data: GroupDetails;
    let link: string | null = cached?.invite_link ?? null;
    let fetchedAt = cached?.fetched_at ?? 0;
    let stale = false;
    if (cached && fresh && !refresh) data = JSON.parse(cached.data_json);
    else {
      try {
        const g = this.api(c.zalo_account_id);
        data = await g.getGroup(c.thread_id);
        if (data.myRole !== "member") link = (await g.getInviteLink(c.thread_id).catch(() => ({ link }))).link;
        fetchedAt = this.clock();
        await this.db
          .prepare(
            `INSERT INTO group_cache (conversation_id, data_json, invite_link, fetched_at) VALUES (?, ?, ?, ?)
             ON CONFLICT(conversation_id) DO UPDATE SET data_json = excluded.data_json, invite_link = excluded.invite_link, fetched_at = excluded.fetched_at`,
          )
          .run(c.id, JSON.stringify(data), link, fetchedAt);
        if (data.name && data.name !== c.name) await this.manager.ensureGroupConversation(c.zalo_account_id, c.thread_id, data.name, data.avatar);
      } catch (e) {
        if (!cached) throw e instanceof GroupError ? e : new GroupError(409, `Không lấy được thông tin nhóm: ${e instanceof Error ? e.message : e}`);
        data = JSON.parse(cached.data_json);
        stale = true;
      }
    }
    // Gắn hội thoại riêng (1-1) với từng thành viên trên cùng số Zalo, để mở chat riêng
    const own = this.manager.getSession(c.zalo_account_id)?.profile.uid;
    const privateConv = this.db.prepare("SELECT id FROM conversations WHERE zalo_account_id = ? AND thread_type = 0 AND thread_id = ?");
    const members = [];
    for (const m of data.members) {
      members.push({
        ...m,
        isMe: m.uid === own,
        conversationId: ((await privateConv.get(c.zalo_account_id, m.uid)) as { id: number } | undefined)?.id ?? null,
      });
    }
    const order = { owner: 0, deputy: 1, member: 2 } as const;
    members.sort((a, b) => order[a.role] - order[b.role] || a.name.localeCompare(b.name, "vi"));
    return { ...data, members, inviteLink: link, fetchedAt, stale, canAdmin: data.myRole !== "member", isOwner: data.myRole === "owner" };
  }

  // ---------------- Thành viên ----------------

  private async addedToday(accountId: number) {
    const r = (await this.db
      .prepare(
        `SELECT COALESCE(SUM(jsonb_array_length(COALESCE(detail::jsonb -> 'ok', '[]'::jsonb))), 0) AS n FROM group_actions
         WHERE zalo_account_id = ? AND action IN ('add_members', 'create_group') AND ok = 1 AND created_at >= ?`,
      )
      .get(accountId, vnDayStart(this.clock()))) as { n: number };
    return r.n;
  }

  /**
   * Gom danh sách người cần thêm: uid trực tiếp, SĐT (tra trên Zalo), hoặc hội thoại 1-1 của số Zalo này.
   * Trả về cả những SĐT/hội thoại không tìm được để báo lại.
   */
  private async resolvePeople(accountId: number, input: { uids?: unknown; phones?: unknown; conversationIds?: unknown }) {
    const uids = new Set<string>();
    const notFound: string[] = [];
    if (Array.isArray(input.uids)) for (const u of input.uids) if (typeof u === "string" && u.trim()) uids.add(u.trim());
    if (Array.isArray(input.conversationIds)) {
      for (const raw of input.conversationIds) {
        const id = Number(raw);
        const r = (Number.isSafeInteger(id)
          ? await this.db.prepare("SELECT thread_id, name FROM conversations WHERE id = ? AND zalo_account_id = ? AND thread_type = 0").get(id, accountId)
          : undefined) as
          | { thread_id: string; name: string }
          | undefined;
        if (r) uids.add(r.thread_id);
        else notFound.push(`hội thoại #${raw}`);
      }
    }
    if (Array.isArray(input.phones)) {
      const g = this.api(accountId);
      for (const p of input.phones) {
        if (typeof p !== "string" || !p.replace(/\D/g, "")) continue;
        const u = await g.findUserByPhone(p.trim());
        if (u) uids.add(u.uid);
        else notFound.push(p.trim());
      }
    }
    return { uids: [...uids], notFound };
  }

  async addMembers(convId: number, actorId: number, input: { uids?: unknown; phones?: unknown; conversationIds?: unknown }) {
    const c = await this.conv(convId);
    const lim = await this.limits();
    const { uids, notFound } = await this.resolvePeople(c.zalo_account_id, input);
    if (!uids.length) throw new GroupError(400, notFound.length ? `Không tìm thấy tài khoản Zalo: ${notFound.join(", ")}` : "Chưa chọn ai để thêm");
    if (uids.length > lim.maxAddPerCall) throw new GroupError(400, `Mỗi lần thêm tối đa ${lim.maxAddPerCall} người`);
    const left = lim.addPerDay - (await this.addedToday(c.zalo_account_id));
    if (uids.length > left) throw new GroupError(429, `Số Zalo này đã thêm gần hết giới hạn hôm nay (còn ${Math.max(left, 0)} người). Thêm người liên tục dễ bị Zalo khoá.`);
    const r = await this.act(c, actorId, "add_members", { uids }, (g) => g.addMembers(c.thread_id, uids), (x) => ({ ok: x.ok, failed: x.failed }));
    return { ...r, notFound };
  }

  async removeMember(convId: number, actorId: number, uid: string) {
    const c = await this.conv(convId);
    const r = await this.act(c, actorId, "remove_member", { uid }, (g) => g.removeMembers(c.thread_id, [uid]));
    if (!r.ok.length) throw new GroupError(409, "Không xoá được thành viên này (có thể là trưởng nhóm hoặc đã rời nhóm)");
    return r;
  }

  async blockMember(convId: number, actorId: number, uid: string) {
    const c = await this.conv(convId);
    await this.act(c, actorId, "block_member", { uid }, (g) => g.blockMember(c.thread_id, uid));
  }

  async pending(convId: number) {
    const c = await this.conv(convId);
    try {
      return await this.api(c.zalo_account_id).pendingMembers(c.thread_id);
    } catch (e) {
      if (e instanceof GroupError) throw e;
      throw new GroupError(409, `Zalo từ chối: ${e instanceof Error ? e.message : e}`);
    }
  }

  async review(convId: number, actorId: number, uids: string[], approve: boolean) {
    const c = await this.conv(convId);
    if (!uids.length) throw new GroupError(400, "Chưa chọn yêu cầu nào");
    return this.act(c, actorId, approve ? "approve_members" : "reject_members", { uids }, (g) => g.reviewPending(c.thread_id, uids, approve), (x) => ({ ok: x.ok, failed: x.failed }));
  }

  async setDeputy(convId: number, actorId: number, uid: string, on: boolean) {
    const c = await this.conv(convId);
    await this.act(c, actorId, on ? "add_deputy" : "remove_deputy", { uid }, (g) => g.setDeputy(c.thread_id, uid, on));
  }

  // ---------------- Cài đặt nhóm ----------------

  async rename(convId: number, actorId: number, name: string) {
    const c = await this.conv(convId);
    await this.act(c, actorId, "rename", { from: c.name, to: name }, (g) => g.rename(c.thread_id, name));
    await this.manager.ensureGroupConversation(c.zalo_account_id, c.thread_id, name, null);
  }

  async updateSettings(convId: number, actorId: number, patch: Record<string, unknown>) {
    const c = await this.conv(convId);
    const cur = (await this.details(convId)).settings;
    const next = { ...cur } as GroupSettings;
    for (const k of GROUP_SETTING_KEYS) if (typeof patch[k] === "boolean") next[k] = patch[k] as boolean;
    const changed = GROUP_SETTING_KEYS.filter((k) => next[k] !== cur[k]);
    if (!changed.length) return next;
    await this.act(c, actorId, "update_settings", Object.fromEntries(changed.map((k) => [k, next[k]])), (g) => g.updateSettings(c.thread_id, next));
    return next;
  }

  async setInviteLink(convId: number, actorId: number, enable: boolean) {
    const c = await this.conv(convId);
    const r = await this.act(c, actorId, enable ? "enable_link" : "disable_link", {}, (g) => g.setInviteLink(c.thread_id, enable));
    return r;
  }

  // ---------------- Danh sách / tạo nhóm ----------------

  /** Lấy danh sách nhóm số Zalo đang tham gia và tạo hội thoại cho nhóm chưa có tin nhắn nào. */
  async sync(accountId: number, actorId: number) {
    const g = this.api(accountId);
    const ids = (await g.listGroupIds()).slice(0, 300);
    let added = 0;
    const before = new Set(
      ((await this.db.prepare("SELECT thread_id FROM conversations WHERE zalo_account_id = ? AND thread_type = 1").all(accountId)) as { thread_id: string }[]).map(
        (r) => r.thread_id,
      ),
    );
    for (const id of ids) {
      try {
        const d = await g.getGroup(id);
        const convId = await this.manager.ensureGroupConversation(accountId, id, d.name, d.avatar);
        await this.db
          .prepare(
            `INSERT INTO group_cache (conversation_id, data_json, fetched_at) VALUES (?, ?, ?)
             ON CONFLICT(conversation_id) DO UPDATE SET data_json = excluded.data_json, fetched_at = excluded.fetched_at`,
          )
          .run(convId, JSON.stringify(d), this.clock());
        if (!before.has(id)) added++;
      } catch (e) {
        console.warn("[groups] không đọc được nhóm", id, e);
      }
    }
    await this.log(null, accountId, actorId, "sync", { total: ids.length, added }, true);
    return { total: ids.length, added };
  }

  /** Danh sách nhóm (hội thoại nhóm) kèm số thành viên, vai trò của số Zalo từ bản lưu tạm. */
  async list(convIds: number[]) {
    if (!convIds.length) return [];
    const rows = (await this.db
      .prepare(
        `SELECT c.id, c.name, c.avatar, c.zalo_account_id, z.display_name AS account_name, c.last_message_at, g.data_json, g.fetched_at
         FROM conversations c JOIN zalo_accounts z ON z.id = c.zalo_account_id LEFT JOIN group_cache g ON g.conversation_id = c.id
         WHERE c.id IN (${convIds.map(() => "?").join(",")}) ORDER BY c.last_message_at DESC NULLS LAST, c.name`,
      )
      .all(...convIds)) as {
      id: number;
      name: string;
      avatar: string | null;
      zalo_account_id: number;
      account_name: string;
      last_message_at: number | null;
      data_json: string | null;
      fetched_at: number | null;
    }[];
    return rows.map((r) => {
      const d = r.data_json ? (JSON.parse(r.data_json) as GroupDetails) : null;
      return {
        conversationId: r.id,
        name: r.name,
        avatar: r.avatar,
        zaloAccountId: r.zalo_account_id,
        accountName: r.account_name,
        lastMessageAt: r.last_message_at,
        totalMember: d?.totalMember ?? null,
        myRole: d?.myRole ?? null,
        pendingCount: d?.pendingCount ?? null,
        fetchedAt: r.fetched_at,
      };
    });
  }

  async createGroup(accountId: number, actorId: number, name: string, input: { uids?: unknown; phones?: unknown; conversationIds?: unknown }) {
    const lim = await this.limits();
    const { uids, notFound } = await this.resolvePeople(accountId, input);
    if (!uids.length) throw new GroupError(400, "Nhóm mới cần ít nhất 1 thành viên khác");
    if (uids.length > lim.maxAddPerCall) throw new GroupError(400, `Mỗi lần thêm tối đa ${lim.maxAddPerCall} người`);
    const left = lim.addPerDay - (await this.addedToday(accountId));
    if (uids.length > left) throw new GroupError(429, `Số Zalo này đã thêm gần hết giới hạn hôm nay (còn ${Math.max(left, 0)} người)`);
    const g = this.api(accountId);
    try {
      const r = await g.createGroup(name, uids);
      const convId = await this.manager.ensureGroupConversation(accountId, r.groupId, name, null);
      await this.log(convId, accountId, actorId, "create_group", { name, ok: uids.filter((u) => !r.failed.includes(u)), failed: r.failed }, true);
      return { conversationId: convId, failed: r.failed, notFound };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await this.log(null, accountId, actorId, "create_group", { name, uids }, false, msg);
      throw new GroupError(409, `Zalo từ chối: ${msg}`);
    }
  }

  async actions(filter: { conversationId?: number; accountId?: number; limit?: number }) {
    const where: string[] = [];
    const params: number[] = [];
    if (filter.conversationId) {
      where.push("a.conversation_id = ?");
      params.push(filter.conversationId);
    }
    if (filter.accountId) {
      where.push("a.zalo_account_id = ?");
      params.push(filter.accountId);
    }
    return (
      (await this.db
        .prepare(
          `SELECT a.id, a.action, a.detail, a.ok, a.error, a.created_at AS createdAt, u.display_name AS actorName, c.name AS groupName, z.display_name AS accountName
           FROM group_actions a LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN conversations c ON c.id = a.conversation_id JOIN zalo_accounts z ON z.id = a.zalo_account_id
           ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY a.id DESC LIMIT ?`,
        )
        .all(...params, Math.min(filter.limit ?? 100, 500))) as { detail: string | null; ok: number }[]
    ).map((r) => ({ ...r, ok: !!r.ok, detail: r.detail ? JSON.parse(r.detail) : null }));
  }

  // ---------------- Gửi vào nhiều nhóm ----------------

  async createBroadcast(actorId: number, input: { title: string; payload: BroadcastPayload; conversationIds: number[]; scheduledAt: number | null }) {
    const ids = [...new Set(input.conversationIds)];
    if (!ids.length) throw new GroupError(400, "Chưa chọn nhóm nào");
    if (ids.length > 200) throw new GroupError(400, "Mỗi lần gửi tối đa 200 nhóm");
    const convs: ConvRow[] = [];
    for (const id of ids) convs.push(await this.conv(id));
    if (input.payload.kind === "text") {
      for (const c of convs) {
        const kw = await findBannedKeyword(this.db, c.zalo_account_id, input.payload.text);
        if (kw) throw new GroupError(400, `Nội dung chứa từ khoá cấm “${kw}” (nhóm ${c.name})`);
      }
    }
    const t = this.clock();
    const at = Math.max(input.scheduledAt ?? t, t);
    const id = await tx(this.db, async () => {
      const b = (await this.db
        .prepare(
          "INSERT INTO group_broadcasts (title, kind, payload_json, scheduled_at, status, created_by, created_at) VALUES (?, ?, ?, ?, 'scheduled', ?, ?) RETURNING id",
        )
        .get(input.title, input.payload.kind, JSON.stringify(input.payload), at, actorId, t)) as { id: number };
      const ins = this.db.prepare("INSERT INTO group_broadcast_targets (broadcast_id, conversation_id, status, next_at) VALUES (?, ?, 'queued', ?)");
      for (const c of convs) await ins.run(b.id, c.id, at);
      return b.id;
    });
    return (await this.broadcast(id))!;
  }

  async broadcasts() {
    return (
      (await this.db
        .prepare(
          `SELECT b.*, COALESCE(u.display_name, 'Người đã chuyển cơ sở') AS created_by_name,
                  (SELECT COUNT(*) FROM group_broadcast_targets t WHERE t.broadcast_id = b.id) AS total,
                  (SELECT COUNT(*) FROM group_broadcast_targets t WHERE t.broadcast_id = b.id AND t.status = 'sent') AS sent,
                  (SELECT COUNT(*) FROM group_broadcast_targets t WHERE t.broadcast_id = b.id AND t.status = 'failed') AS failed,
                  (SELECT COUNT(*) FROM group_broadcast_targets t WHERE t.broadcast_id = b.id AND t.status = 'queued') AS queued
           FROM group_broadcasts b LEFT JOIN users u ON u.id = b.created_by ORDER BY b.id DESC LIMIT 200`,
        )
        .all()) as Record<string, unknown>[]
    ).map(broadcastView);
  }

  async broadcast(id: number) {
    const b = (await this.broadcasts()).find((x) => x.id === id);
    if (!b) return null;
    const targets = await this.db
      .prepare(
        `SELECT t.conversation_id AS conversationId, c.name, z.display_name AS accountName, t.status, t.error, t.attempts, t.next_at AS nextAt, t.sent_at AS sentAt
         FROM group_broadcast_targets t JOIN conversations c ON c.id = t.conversation_id JOIN zalo_accounts z ON z.id = c.zalo_account_id
         WHERE t.broadcast_id = ? ORDER BY t.id`,
      )
      .all(id);
    return { ...b, targets };
  }

  async cancelBroadcast(id: number) {
    const r = await this.db.prepare("UPDATE group_broadcasts SET status = 'cancelled' WHERE id = ? AND status IN ('scheduled','sending')").run(id);
    if (!r.changes) throw new GroupError(400, "Đợt gửi này đã xong hoặc đã huỷ");
    await this.db.prepare("UPDATE group_broadcast_targets SET status = 'cancelled' WHERE broadcast_id = ? AND status = 'queued'").run(id);
    return this.broadcast(id);
  }

  /** Gửi các nhóm đến hạn: mỗi số Zalo cách nhau ngẫu nhiên minGap–maxGap giây, không quá broadcastPerDay nhóm/ngày. */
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
    {
      const now = this.clock();
      const lim = await this.limits();
      const due = (await this.db
        .prepare(
          `SELECT t.id, t.broadcast_id, t.conversation_id, t.attempts, b.kind, b.payload_json, b.created_by, c.zalo_account_id, c.thread_id
           FROM group_broadcast_targets t JOIN group_broadcasts b ON b.id = t.broadcast_id JOIN conversations c ON c.id = t.conversation_id
           WHERE t.status = 'queued' AND t.next_at <= ? AND b.status IN ('scheduled','sending') ORDER BY t.next_at, t.id LIMIT 100`,
        )
        .all(now)) as {
        id: number;
        broadcast_id: number;
        conversation_id: number;
        attempts: number;
        kind: string;
        payload_json: string;
        created_by: number;
        zalo_account_id: number;
        thread_id: string;
      }[];
      const sentToday = this.db.prepare(
        `SELECT COUNT(*) AS n FROM group_broadcast_targets t JOIN conversations c ON c.id = t.conversation_id
         WHERE c.zalo_account_id = ? AND t.status = 'sent' AND t.sent_at >= ?`,
      );
      for (const d of due) {
        const t = this.clock();
        const acc = d.zalo_account_id;
        const defer = (until: number, why: string) =>
          this.db.prepare("UPDATE group_broadcast_targets SET next_at = ?, error = ? WHERE id = ?").run(until, why, d.id);
        if (!this.manager.isConnected(acc)) {
          await defer(t + 10 * 60_000, "Số Zalo mất kết nối, sẽ thử lại");
          continue;
        }
        if (((await sentToday.get(acc, vnDayStart(t))) as { n: number }).n >= lim.broadcastPerDay) {
          await defer(vnDayStart(t) + DAY + 9 * 3_600_000, `Đã đủ ${lim.broadcastPerDay} nhóm hôm nay, gửi tiếp ngày mai`);
          continue;
        }
        const allowed = this.nextAllowed.get(acc) ?? 0;
        if (allowed > t) {
          await defer(allowed, "Đang giãn nhịp");
          continue;
        }
        this.nextAllowed.set(acc, t + (lim.minGapSec + this.random() * (lim.maxGapSec - lim.minGapSec)) * 1000);
        await this.db.prepare("UPDATE group_broadcasts SET status = 'sending' WHERE id = ? AND status = 'scheduled'").run(d.broadcast_id);
        const p = JSON.parse(d.payload_json) as BroadcastPayload;
        try {
          let messageId: number | null = null;
          if (p.kind === "text") messageId = await this.manager.sendAs(d.conversation_id, p.text, { userId: d.created_by });
          else if (p.kind === "poll") await this.api(acc).createPoll(d.thread_id, p);
          else await this.api(acc).createNote(d.thread_id, p.title, p.pin);
          await this.db
            .prepare("UPDATE group_broadcast_targets SET status = 'sent', sent_at = ?, message_id = ?, error = NULL, attempts = attempts + 1 WHERE id = ?")
            .run(this.clock(), messageId, d.id);
          sent++;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (d.attempts + 1 >= MAX_ATTEMPTS)
            await this.db.prepare("UPDATE group_broadcast_targets SET status = 'failed', error = ?, attempts = attempts + 1 WHERE id = ?").run(msg, d.id);
          else
            await this.db
              .prepare("UPDATE group_broadcast_targets SET next_at = ?, error = ?, attempts = attempts + 1 WHERE id = ?")
              .run(this.clock() + 10 * 60_000 * (d.attempts + 1), msg, d.id);
        }
      }
      // Đợt gửi không còn nhóm chờ → xong
      await this.db
        .prepare(
          `UPDATE group_broadcasts SET status = 'done' WHERE status IN ('scheduled','sending')
           AND NOT EXISTS (SELECT 1 FROM group_broadcast_targets t WHERE t.broadcast_id = group_broadcasts.id AND t.status = 'queued')`,
        )
        .run();
    }
    return sent;
  }

}

function broadcastView(b: Record<string, unknown>) {
  return {
    id: b.id as number,
    title: b.title as string,
    kind: b.kind as BroadcastPayload["kind"],
    payload: JSON.parse(b.payload_json as string) as BroadcastPayload,
    scheduledAt: b.scheduled_at as number,
    status: b.status as string,
    createdBy: b.created_by_name as string,
    createdAt: b.created_at as number,
    total: b.total as number,
    sent: b.sent as number,
    failed: b.failed as number,
    queued: b.queued as number,
  };
}

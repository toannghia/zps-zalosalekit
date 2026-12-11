import crypto from "node:crypto";
import { currentUnitId, now, runAsSystem, runInUnit, tx, type DB } from "../db.ts";
import { audienceFor, conversationPerms, type Viewer } from "../permissions.ts";
import { MESSAGE_SELECT, loadConversationFor, loadReactions, messageView, reactionsView, type MessageRow } from "../views.ts";
import { previewFor, type IncomingMessage, type IncomingReaction, type OutgoingFile, type ThreadKind, type ZaloDriver, type ZaloSession } from "./types.ts";

export type EmitTo = (userId: number, event: string, payload: unknown) => void;
/** Báo tin khách mới cho một người dùng (VD thông báo đẩy). view/message giống payload của sự kiện "message:new". */
export type IncomingNotifier = (userId: number, conversation: ConversationViewOf, message: ReturnType<typeof messageView>) => unknown;
type ConversationViewOf = NonNullable<Awaited<ReturnType<typeof loadConversationFor>>>["view"];
/** Tin khách cũ hơn mức này (VD lấy lại sau khi mất kết nối) thì không báo. */
const INCOMING_NOTIFY_MAX_AGE_MS = 10 * 60_000;
export type StoredMessageEvent = {
  conversationId: number;
  direction: "in" | "out";
  ts: number;
  /** Nhân viên gửi qua hệ thống; NULL nếu tin từ app Zalo gốc hoặc tự động. */
  userId: number | null;
  via: "app" | "native";
  /** Tin do chăm sóc tự động gửi (không tính là nhân viên đã trả lời). */
  automated: boolean;
  /** Tin do trợ lý AI trả lời khách (tính là khách đã được trả lời, không có nhân viên). */
  ai?: boolean;
  isGroup: boolean;
};

type SecretBox = { seal(s: string): string; open(s: string): string };

type LinkStatus = "starting" | "qr" | "scanned" | "success" | "failed" | "expired" | "cancelled";
type LinkState = {
  id: string;
  userId: number;
  status: LinkStatus;
  qr: string | null;
  scannedName: string | null;
  accountId: number | null;
  error: string | null;
  createdAt: number;
  ctrl: AbortController;
};

const LINK_TTL_MS = 5 * 60_000;
/** Cảm xúc shop vừa thả qua SaleKit: "tiếng vọng" từ Zalo trong khoảng này thì bỏ qua (đã lưu rồi). */
const REACTION_ECHO_MS = 60_000;
const PERSIST_EVERY_MS = 30 * 60_000;

export class ZaloManager {
  private db: DB;
  private driver: ZaloDriver;
  private box: SecretBox;
  private emitTo: EmitTo;
  /** Gọi khi có tin khách mới cho từng người xem được hội thoại (thông báo đẩy khi họ không mở trang). */
  private incomingNotifier: IncomingNotifier | null = null;
  private sessions = new Map<number, ZaloSession>();
  /** Số Zalo → đơn vị. Mọi việc của một số Zalo chạy trong phạm vi đơn vị của nó (RLS). */
  private units = new Map<number, number>();
  /** Hàng đợi xử lý tin đến theo từng số Zalo (giữ thứ tự, tránh tạo trùng hội thoại). */
  private queues = new Map<number, Promise<void>>();
  private links = new Map<string, LinkState>();
  private persistTimer: NodeJS.Timeout | null = null;
  /** "accountId|zaloMsgId|icon" → hạn chờ tiếng vọng của cảm xúc vừa thả qua SaleKit. */
  private pendingReactionEchoes = new Map<string, number[]>();
  /**
   * Gọi lần lượt khi khách (không phải shop) nhắn tới một hội thoại 1-1: chăm sóc tự động (huỷ tin chờ, "dừng"),
   * trợ lý AI (tự trả lời). Chạy trong hàng đợi tin đến của số Zalo nên việc lâu phải tự tách ra chạy nền.
   */
  readonly onInbound: ((conversationId: number, text: string | null) => void | Promise<void>)[] = [];
  /** Gọi sau khi lưu mỗi tin mới (cả vào và ra). Dùng để đo thời gian phản hồi khách. */
  readonly messageListeners: ((e: StoredMessageEvent) => void | Promise<void>)[] = [];

  constructor(db: DB, driver: ZaloDriver, box: SecretBox, emitTo: EmitTo) {
    this.db = db;
    this.driver = driver;
    this.box = box;
    this.emitTo = emitTo;
  }

  get driverName() {
    return this.driver.name;
  }

  /** Đơn vị sở hữu số Zalo (chỉ biết với số đã kết nối / thao tác trong lần chạy này). */
  unitOf(accountId: number): number | undefined {
    return this.units.get(accountId);
  }

  private inUnit<T>(accountId: number, fn: () => Promise<T>): Promise<T> {
    const unit = this.units.get(accountId);
    return unit === undefined ? fn() : runInUnit(unit, fn);
  }

  /** Khởi động: đăng nhập lại mọi tài khoản đã lưu phiên của các đơn vị đang hoạt động. */
  async boot() {
    const rows = (await runAsSystem(() =>
      this.db
        .prepare(
          `SELECT z.id, z.unit_id FROM zalo_accounts z JOIN units n ON n.id = z.unit_id
           WHERE z.enabled = 1 AND z.credentials_enc IS NOT NULL AND n.active = 1`,
        )
        .all(),
    )) as { id: number; unit_id: number }[];
    for (const r of rows) this.units.set(r.id, r.unit_id);
    await Promise.allSettled(rows.map((r) => this.reconnect(r.id)));
    this.persistTimer = setInterval(() => void this.persistAll(), PERSIST_EVERY_MS);
    this.persistTimer.unref();
  }

  /** Mở khoá đơn vị: kết nối lại các số Zalo đang bật của đơn vị. */
  async bootUnit(unitId: number) {
    const rows = (await runInUnit(unitId, () =>
      this.db.prepare("SELECT id FROM zalo_accounts WHERE unit_id = ? AND enabled = 1 AND credentials_enc IS NOT NULL").all(unitId),
    )) as { id: number }[];
    for (const r of rows) this.units.set(r.id, unitId);
    await Promise.allSettled(rows.map((r) => this.reconnect(r.id)));
  }

  /**
   * Quản trị hệ thống chuyển số Zalo (kèm lịch sử khách) sang đơn vị khác: dừng phiên, chuyển dữ liệu,
   * rồi kết nối lại trong đơn vị mới (nếu số đang bật và đơn vị mới đang hoạt động).
   */
  async transferAccount(accountId: number, toUnitId: number, move: () => Promise<unknown>) {
    const running = this.sessions.has(accountId);
    if (running) {
      await this.learnUnit(accountId);
      await this.persist(accountId);
      this.sessions.get(accountId)?.stop();
      this.sessions.delete(accountId);
      // Chờ xử lý xong các tin đang trong hàng đợi của đơn vị cũ
      await this.queues.get(accountId);
    }
    try {
      await move();
    } catch (e) {
      if (running) void this.reconnect(accountId).catch(() => {});
      throw e;
    }
    this.units.set(accountId, toUnitId);
    const row = (await runInUnit(toUnitId, () =>
      this.db
        .prepare(
          `SELECT z.enabled, z.credentials_enc IS NOT NULL AS has_creds, n.active FROM zalo_accounts z JOIN units n ON n.id = z.unit_id WHERE z.id = ?`,
        )
        .get(accountId),
    )) as { enabled: number; has_creds: boolean; active: number } | undefined;
    if (row && row.enabled === 1 && row.has_creds && row.active === 1) {
      await this.reconnect(accountId).catch((e) => console.warn("[zalo] kết nối lại sau khi chuyển đơn vị lỗi", accountId, e));
    } else {
      await this.inUnit(accountId, () => this.setStatus(accountId, "disconnected", row?.active === 1 ? null : "Đơn vị đang bị khoá"));
    }
  }

  /** Khoá đơn vị: lưu phiên rồi dừng mọi số Zalo của đơn vị (không đổi cờ enabled). */
  async stopUnit(unitId: number) {
    for (const [accountId, unit] of this.units) {
      if (unit !== unitId || !this.sessions.has(accountId)) continue;
      await this.persist(accountId);
      this.sessions.get(accountId)?.stop();
      this.sessions.delete(accountId);
      await this.inUnit(accountId, () => this.setStatus(accountId, "disconnected", "Đơn vị đang bị khoá"));
    }
  }

  async shutdown() {
    if (this.persistTimer) clearInterval(this.persistTimer);
    await this.persistAll();
    // Bỏ khỏi danh sách trước khi dừng: sự kiện "mất kết nối" lúc dừng không ghi vào database nữa
    const all = [...this.sessions.values()];
    this.sessions.clear();
    for (const s of all) s.stop();
    for (const l of this.links.values()) l.ctrl.abort();
    await this.idle();
  }

  /** Chờ xử lý xong các tin đến đang trong hàng đợi (dùng trong test). */
  async idle() {
    for (let i = 0; i < 100 && this.queues.size; i++) await Promise.allSettled([...this.queues.values()]);
  }

  isConnected(accountId: number) {
    return this.sessions.has(accountId);
  }

  /** Phiên đang chạy của một số Zalo (dùng trong test với driver mock). */
  getSession(accountId: number) {
    return this.sessions.get(accountId);
  }

  // ---------------- Liên kết bằng QR ----------------

  startLink(userId: number) {
    const unitId = currentUnitId();
    if (unitId === null) throw new Error("Chỉ liên kết số Zalo trong một đơn vị");
    this.gcLinks();
    const state: LinkState = {
      id: crypto.randomUUID(),
      userId,
      status: "starting",
      qr: null,
      scannedName: null,
      accountId: null,
      error: null,
      createdAt: now(),
      ctrl: new AbortController(),
    };
    this.links.set(state.id, state);

    const timeout = setTimeout(() => state.ctrl.abort(), LINK_TTL_MS);
    this.driver
      .loginQR((e) => {
        if (e.type === "qr") Object.assign(state, { status: "qr", qr: e.image });
        else if (e.type === "scanned") Object.assign(state, { status: "scanned", scannedName: e.name });
        else if (e.type === "expired") Object.assign(state, { status: "expired", qr: null });
        else if (e.type === "declined") Object.assign(state, { status: "failed", error: "Người dùng đã từ chối đăng nhập trên điện thoại" });
      }, state.ctrl.signal)
      .then(async ({ session, credentials }) => {
        const accountId = await runInUnit(unitId, () => this.saveLinkedAccount(unitId, session, credentials, userId));
        Object.assign(state, { status: "success", accountId, qr: null });
      })
      .catch((err: unknown) => {
        if (state.status === "success") return;
        if (state.ctrl.signal.aborted && state.status !== "expired") {
          Object.assign(state, { status: "cancelled", qr: null });
        } else if (state.status !== "expired" && state.status !== "failed") {
          Object.assign(state, { status: "failed", qr: null, error: err instanceof Error ? err.message : String(err) });
        }
      })
      .finally(() => clearTimeout(timeout));

    return this.linkView(state);
  }

  getLink(id: string, userId: number) {
    const s = this.links.get(id);
    return s && s.userId === userId ? this.linkView(s) : null;
  }

  cancelLink(id: string, userId: number) {
    const s = this.links.get(id);
    if (!s || s.userId !== userId) return false;
    s.ctrl.abort();
    return true;
  }

  private linkView(s: LinkState) {
    return { id: s.id, status: s.status, qr: s.qr, scannedName: s.scannedName, accountId: s.accountId, error: s.error };
  }

  private gcLinks() {
    for (const [id, s] of this.links) if (now() - s.createdAt > LINK_TTL_MS * 2) this.links.delete(id);
  }

  private async saveLinkedAccount(unitId: number, session: ZaloSession, credentials: string, userId: number): Promise<number> {
    const p = session.profile;
    // Một số Zalo chỉ thuộc một đơn vị: không cho đơn vị khác "chiếm" số đã liên kết.
    const owner = (await runAsSystem(() => this.db.prepare("SELECT unit_id FROM zalo_accounts WHERE zalo_uid = ?").get(p.uid))) as
      | { unit_id: number }
      | undefined;
    if (owner && owner.unit_id !== unitId) {
      session.stop();
      throw new Error("Số Zalo này đang được liên kết ở một đơn vị khác");
    }
    const t = now();
    const row = (await this.db
      .prepare(
        `INSERT INTO zalo_accounts (zalo_uid, display_name, avatar, phone, credentials_enc, status, enabled, last_error, linked_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'connecting', 1, NULL, ?, ?, ?)
         ON CONFLICT(zalo_uid) DO UPDATE SET display_name = excluded.display_name, avatar = excluded.avatar,
           phone = excluded.phone, credentials_enc = excluded.credentials_enc, status = 'connecting', enabled = 1,
           last_error = NULL, updated_at = excluded.updated_at
         RETURNING id`,
      )
      .get(p.uid, p.name, p.avatar, p.phone, this.box.seal(credentials), userId, t, t)) as { id: number };
    this.units.set(row.id, unitId);
    this.sessions.get(row.id)?.stop();
    this.attach(row.id, session);
    return row.id;
  }

  // ---------------- Vòng đời phiên ----------------

  private async learnUnit(accountId: number) {
    if (this.units.has(accountId)) return;
    const r = (await this.db.prepare("SELECT unit_id FROM zalo_accounts WHERE id = ?").get(accountId)) as { unit_id: number } | undefined;
    if (r) this.units.set(accountId, r.unit_id);
  }

  async reconnect(accountId: number) {
    await this.learnUnit(accountId);
    return this.inUnit(accountId, async () => {
      const row = (await this.db.prepare("SELECT credentials_enc FROM zalo_accounts WHERE id = ?").get(accountId)) as
        | { credentials_enc: string | null }
        | undefined;
      if (!row?.credentials_enc) throw new Error("Tài khoản chưa có phiên đăng nhập, cần liên kết lại bằng QR");
      this.sessions.get(accountId)?.stop();
      this.sessions.delete(accountId);
      await this.db.prepare("UPDATE zalo_accounts SET enabled = 1 WHERE id = ?").run(accountId);
      await this.setStatus(accountId, "connecting", null);
      try {
        const session = await this.driver.restore(this.box.open(row.credentials_enc));
        this.attach(accountId, session);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await this.setStatus(accountId, "expired", `Không đăng nhập lại được: ${msg}`);
        throw e;
      }
    });
  }

  /** Xin Zalo gửi lại tin bị lỡ của số này. false nếu số chưa kết nối hoặc driver không hỗ trợ. */
  syncMissed(accountId: number): boolean {
    const s = this.sessions.get(accountId);
    if (!s?.requestMissed) return false;
    s.requestMissed();
    return true;
  }

  /** Tạm ngắt: giữ phiên và dữ liệu, không tự kết nối lại khi khởi động. */
  async disconnect(accountId: number) {
    await this.learnUnit(accountId);
    await this.persist(accountId);
    this.sessions.get(accountId)?.stop();
    this.sessions.delete(accountId);
    await this.db.prepare("UPDATE zalo_accounts SET enabled = 0 WHERE id = ?").run(accountId);
    await this.setStatus(accountId, "disconnected", "Admin tạm ngắt kết nối");
  }

  /** Gỡ liên kết: xoá phiên đăng nhập khỏi hệ thống, GIỮ lịch sử hội thoại. */
  async unlink(accountId: number) {
    await this.learnUnit(accountId);
    this.sessions.get(accountId)?.stop();
    this.sessions.delete(accountId);
    await this.db.prepare("UPDATE zalo_accounts SET credentials_enc = NULL, enabled = 0 WHERE id = ?").run(accountId);
    await this.setStatus(accountId, "disconnected", "Đã gỡ liên kết");
  }

  private attach(accountId: number, session: ZaloSession) {
    this.sessions.set(accountId, session);
    const status = (st: string, reason: string | null) =>
      void this.inUnit(accountId, () => this.setStatus(accountId, st, reason)).catch((err) => console.error("[zalo] lỗi cập nhật trạng thái", err));
    session.on("status", (e) => {
      if (this.sessions.get(accountId) !== session) return;
      if (e.status === "connected") status("connected", null);
      else if (e.status === "disconnected") status("connecting", e.reason);
      else {
        session.stop();
        this.sessions.delete(accountId);
        status("expired", e.reason);
      }
    });
    session.on("message", (m) => this.enqueue(accountId, () => this.onIncoming(accountId, session, m)));
    session.on("reaction", (r) => this.enqueue(accountId, () => this.onReaction(accountId, session, r)));
    session.start();
  }

  private enqueue(accountId: number, job: () => Promise<void>) {
    const prev = this.queues.get(accountId) ?? Promise.resolve();
    const next = prev.then(() => this.inUnit(accountId, job)).catch((err) => console.error("[zalo] lỗi xử lý tin nhắn", err));
    this.queues.set(accountId, next);
    void next.then(() => {
      if (this.queues.get(accountId) === next) this.queues.delete(accountId);
    });
  }

  private async setStatus(accountId: number, status: string, error: string | null) {
    const r = (await this.db
      .prepare("UPDATE zalo_accounts SET status = ?, last_error = ?, updated_at = ? WHERE id = ? RETURNING unit_id")
      .get(status, error, now(), accountId)) as { unit_id: number } | undefined;
    if (!r) return;
    const audience = (await this.db
      .prepare(
        `SELECT id FROM users WHERE active = 1 AND unit_id = ? AND (role = 'admin' OR id IN (SELECT user_id FROM staff_zalo_access WHERE zalo_account_id = ?))`,
      )
      .all(r.unit_id, accountId)) as { id: number }[];
    for (const u of audience) this.emitTo(u.id, "account:status", { id: accountId, status, error });
  }

  private async persist(accountId: number) {
    const s = this.sessions.get(accountId);
    if (!s) return;
    try {
      await this.inUnit(accountId, () =>
        this.db.prepare("UPDATE zalo_accounts SET credentials_enc = ? WHERE id = ?").run(this.box.seal(s.exportCredentials()), accountId),
      );
    } catch (e) {
      console.warn("[zalo] không lưu được phiên", accountId, e);
    }
  }

  async persistAll() {
    for (const id of [...this.sessions.keys()]) await this.persist(id);
  }

  // ---------------- Tin nhắn ----------------

  /** Tạo (nếu chưa có) hội thoại nhóm khi đồng bộ danh sách nhóm hoặc vừa tạo nhóm mới. Trả về id hội thoại. */
  async ensureGroupConversation(accountId: number, groupId: string, name: string, avatar: string | null) {
    const c = await this.ensureConversation(accountId, groupId, 1, name);
    const changed = (await this.db
      .prepare(
        "UPDATE conversations SET name = ?, avatar = COALESCE(?, avatar) WHERE id = ? AND (name <> ? OR (?::text IS NOT NULL AND COALESCE(avatar, '') <> ?))",
      )
      .run(name, avatar, c.id, name, avatar, avatar ?? "")).changes;
    if (c.created || changed) await this.broadcastConversation(c.id);
    return c.id;
  }

  /**
   * Mở (tạo nếu chưa có) hội thoại 1-1 với một người trong danh bạ.
   * Hội thoại mới được điền sẵn tên, ảnh, SĐT từ danh bạ.
   */
  async ensureContactConversation(accountId: number, c: { uid: string; name: string; avatar: string | null; phone: string | null }) {
    const r = await this.ensureConversation(accountId, c.uid, 0, c.name);
    if (r.created) {
      await this.db.prepare("UPDATE conversations SET avatar = COALESCE(avatar, ?), phone = COALESCE(phone, ?) WHERE id = ?").run(c.avatar, c.phone, r.id);
    }
    return r;
  }

  private async ensureConversation(accountId: number, threadId: string, threadType: ThreadKind, fallbackName: string): Promise<{ id: number; created: boolean }> {
    const existing = (await this.db
      .prepare("SELECT id FROM conversations WHERE zalo_account_id = ? AND thread_id = ? AND thread_type = ?")
      .get(accountId, threadId, threadType)) as { id: number } | undefined;
    if (existing) return { id: existing.id, created: false };
    const row = (await this.db
      .prepare(
        `INSERT INTO conversations (zalo_account_id, thread_id, thread_type, name, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (zalo_account_id, thread_id, thread_type) DO NOTHING RETURNING id`,
      )
      .get(accountId, threadId, threadType, fallbackName || (threadType === 1 ? "Nhóm" : "Khách"), now())) as { id: number } | undefined;
    if (row) return { id: row.id, created: true };
    // Nơi khác (VD đồng bộ nhóm) vừa tạo cùng lúc → dùng hội thoại đó.
    return this.ensureConversation(accountId, threadId, threadType, fallbackName);
  }

  private async onIncoming(accountId: number, session: ZaloSession, m: IncomingMessage) {
    const isGroup = m.threadType === 1;
    const conv = await this.ensureConversation(accountId, m.threadId, m.threadType, isGroup ? "" : m.isSelf ? "" : m.senderName);
    const direction = m.isSelf ? "out" : "in";

    let updated: number | null = null;
    const inserted = await tx(this.db, async () => {
      const r = (await this.db
        .prepare(
          `INSERT OR IGNORE INTO messages (conversation_id, zalo_msg_id, zalo_cli_msg_id, direction, sender_uid, sender_name, sent_by_user_id, via, msg_type, text, attachment_json, ts)
           VALUES (?, ?, ?, ?, ?, ?, NULL, 'native', ?, ?, ?, ?) RETURNING id`,
        )
        .get(
          conv.id,
          m.msgId,
          m.cliMsgId ?? null,
          direction,
          m.senderUid,
          m.senderName,
          m.msgType,
          m.text,
          m.attachment ? JSON.stringify(m.attachment) : null,
          m.ts,
        )) as { id: number } | undefined;
      if (!r) {
        // Tin vừa gửi qua hệ thống: Zalo không trả mã phía máy khách lúc gửi, "tiếng vọng" mới có (cần để thả cảm xúc)
        if (m.cliMsgId) {
          await this.db
            .prepare("UPDATE messages SET zalo_cli_msg_id = ? WHERE conversation_id = ? AND zalo_msg_id = ? AND zalo_cli_msg_id IS NULL")
            .run(m.cliMsgId, conv.id, m.msgId);
        }
        // "Tiếng vọng" của ảnh/tệp vừa gửi qua hệ thống: lúc gửi chưa có đường dẫn, giờ Zalo trả về thì cập nhật
        if (m.attachment?.href) {
          const u = (await this.db
            .prepare(
              `UPDATE messages SET attachment_json = ? WHERE conversation_id = ? AND zalo_msg_id = ?
                 AND (attachment_json IS NULL OR (attachment_json::jsonb ->> 'href') IS NULL) RETURNING id`,
            )
            .get(JSON.stringify(m.attachment), conv.id, m.msgId)) as { id: number } | undefined;
          if (u) updated = u.id;
        }
        return null;
      }
      await this.db
        .prepare(
          `UPDATE conversations SET last_message_at = ?, last_message_preview = ?, last_message_dir = ?,
             unread_count = CASE WHEN ?::text = 'in' THEN unread_count + 1 ELSE 0 END
           WHERE id = ? AND (last_message_at IS NULL OR last_message_at <= ?)`,
        )
        .run(m.ts, previewFor(m.msgType, m.text), direction, direction, conv.id, m.ts);
      return r.id;
    });

    if (conv.created) void this.inUnit(accountId, () => this.refreshPeer(conv.id, session, m.threadId, m.threadType)).catch(() => {});
    if (updated !== null) await this.broadcastMessage(conv.id, updated);
    if (inserted !== null) {
      // Trò chuyện ai đó đã ẩn: khách nhắn mới thì hiện lại, để không sót khách
      if (direction === "in") await this.db.prepare("UPDATE conversation_prefs SET hidden_at = NULL WHERE conversation_id = ? AND hidden_at IS NOT NULL").run(conv.id);
      if (direction === "in" && !isGroup) {
        await this.db.prepare("UPDATE conversations SET last_inbound_at = GREATEST(COALESCE(last_inbound_at, 0), ?) WHERE id = ?").run(m.ts, conv.id);
        for (const fn of this.onInbound) {
          try {
            await fn(conv.id, m.text);
          } catch (err) {
            console.error("[inbound] lỗi xử lý tin khách", err);
          }
        }
      }
      await this.notifyStored({ conversationId: conv.id, direction, ts: m.ts, userId: null, via: "native", automated: false, isGroup });
      await this.broadcastMessage(conv.id, inserted);
    }
  }

  private async notifyStored(e: StoredMessageEvent) {
    for (const fn of this.messageListeners) {
      try {
        await fn(e);
      } catch (err) {
        console.error("[message listener]", err);
      }
    }
  }

  /** Gửi sự kiện realtime tới một người dùng. */
  notify(userId: number, event: string, payload: unknown) {
    this.emitTo(userId, event, payload);
  }

  private async refreshPeer(conversationId: number, session: ZaloSession, threadId: string, threadType: ThreadKind) {
    const info = await session.getPeerInfo(threadId, threadType);
    if (!info) return;
    await this.db
      .prepare("UPDATE conversations SET name = ?, avatar = COALESCE(?, avatar), phone = COALESCE(?, phone) WHERE id = ?")
      .run(info.name, info.avatar, info.phone, conversationId);
    await this.broadcastConversation(conversationId);
  }

  /** Gửi tin văn bản thay mặt nhân viên. Route đã kiểm tra quyền và từ khoá cấm. */
  async sendText(conversationId: number, userId: number, text: string) {
    return this.sendAs(conversationId, text, { userId });
  }

  /** Gửi ảnh/tệp thay mặt nhân viên. Đường dẫn xem ảnh có khi Zalo "dội" tin về (selfListen). */
  async sendFile(conversationId: number, userId: number, file: OutgoingFile) {
    const conv = (await this.db
      .prepare("SELECT zalo_account_id, thread_id, thread_type FROM conversations WHERE id = ?")
      .get(conversationId)) as { zalo_account_id: number; thread_id: string; thread_type: ThreadKind } | undefined;
    if (!conv) throw new Error("Không tìm thấy hội thoại");
    const session = this.sessions.get(conv.zalo_account_id);
    if (!session) throw new Error("Số Zalo này đang mất kết nối, chưa gửi được tin");
    const { msgId } = await session.sendFile(conv.thread_id, conv.thread_type, file);
    const t = now();
    const senderName = ((await this.db.prepare("SELECT display_name FROM users WHERE id = ?").get(userId)) as { display_name: string }).display_name;
    const msgType = file.kind === "image" ? "chat.photo" : "share.file";
    const text = file.kind === "image" ? null : file.filename;
    const row = await tx(this.db, async () => {
      const r = (await this.db
        .prepare(
          `INSERT INTO messages (conversation_id, zalo_msg_id, direction, sender_uid, sender_name, sent_by_user_id, via, msg_type, text, attachment_json, ts)
           VALUES (?, ?, 'out', ?, ?, ?, 'app', ?, ?, ?, ?)
           ON CONFLICT(conversation_id, zalo_msg_id) DO UPDATE SET sent_by_user_id = excluded.sent_by_user_id, via = 'app', sender_name = excluded.sender_name
           RETURNING id`,
        )
        .get(conversationId, msgId, session.profile.uid, senderName, userId, msgType, text, JSON.stringify({ title: file.filename, size: file.data.length }), t)) as { id: number };
      await this.db
        .prepare("UPDATE conversations SET last_message_at = ?, last_message_preview = ?, last_message_dir = 'out', unread_count = 0 WHERE id = ?")
        .run(t, previewFor(msgType, text), conversationId);
      return r;
    });
    await this.notifyStored({ conversationId, direction: "out", ts: t, userId, via: "app", automated: false, isGroup: conv.thread_type === 1 });
    await this.broadcastMessage(conversationId, row.id);
    return row.id;
  }

  /**
   * Gửi tin và lưu lại. `userId` = nhân viên gửi; `careSendId` = tin do chăm sóc tự động gửi (không có nhân viên);
   * `ai` = trợ lý AI trả lời khách (`name`: tên trợ lý hiện trong khung chat; `handoff`: chỉ là lời báo đang chuyển
   * nhân viên, không tính là khách đã được trả lời).
   */
  async sendAs(conversationId: number, text: string, by: { userId: number } | { careSendId: number } | { ai: true; name: string; handoff?: boolean }) {
    const conv = (await this.db
      .prepare("SELECT zalo_account_id, thread_id, thread_type FROM conversations WHERE id = ?")
      .get(conversationId)) as { zalo_account_id: number; thread_id: string; thread_type: ThreadKind } | undefined;
    if (!conv) throw new Error("Không tìm thấy hội thoại");
    const session = this.sessions.get(conv.zalo_account_id);
    if (!session) throw new Error("Số Zalo này đang mất kết nối, chưa gửi được tin");

    const { msgId } = await session.sendText(conv.thread_id, conv.thread_type, text);
    const t = now();
    const userId = "userId" in by ? by.userId : null;
    const careSendId = "careSendId" in by ? by.careSendId : null;
    const ai = "ai" in by;
    const aiHandoff = "ai" in by && !!by.handoff;
    const senderName = userId
      ? ((await this.db.prepare("SELECT display_name FROM users WHERE id = ?").get(userId)) as { display_name: string }).display_name
      : ai
        ? by.name
        : "Chăm sóc tự động";
    // Nếu "tiếng vọng" từ Zalo đã tới trước thì cập nhật nó, gắn người/kịch bản đã gửi (audit trail).
    const row = await tx(this.db, async () => {
      const r = (await this.db
        .prepare(
          `INSERT INTO messages (conversation_id, zalo_msg_id, direction, sender_uid, sender_name, sent_by_user_id, via, msg_type, text, ts, care_send_id, sent_by_ai)
           VALUES (?, ?, 'out', ?, ?, ?, 'app', 'webchat', ?, ?, ?, ?)
           ON CONFLICT(conversation_id, zalo_msg_id) DO UPDATE SET sent_by_user_id = excluded.sent_by_user_id, via = 'app',
             care_send_id = excluded.care_send_id, sender_name = excluded.sender_name, sent_by_ai = excluded.sent_by_ai
           RETURNING id`,
        )
        .get(conversationId, msgId, session.profile.uid, senderName, userId, text, t, careSendId, ai ? 1 : 0)) as { id: number };
      await this.db
        .prepare(
          `UPDATE conversations SET last_message_at = ?, last_message_preview = ?, last_message_dir = 'out',
             unread_count = CASE WHEN ?::bigint IS NULL AND NOT ?::boolean THEN 0 ELSE unread_count END WHERE id = ?`,
        )
        .run(t, text, careSendId, ai, conversationId);
      return r;
    });
    await this.notifyStored({ conversationId, direction: "out", ts: t, userId, via: "app", automated: careSendId !== null || aiHandoff, ai: ai && !aiHandoff, isGroup: conv.thread_type === 1 });
    await this.broadcastMessage(conversationId, row.id);
    return row.id;
  }

  // ---------------- Cảm xúc ----------------

  /**
   * Nhân viên thả cảm xúc vào tin (icon = mã Zalo, VD "/-heart"; rỗng = gỡ hết cảm xúc của shop khỏi tin).
   * Gửi thật sang Zalo rồi lưu và đẩy realtime. Route đã kiểm tra quyền.
   */
  async react(conversationId: number, messageId: number, userId: number, icon: string) {
    const msg = (await this.db
      .prepare(
        `SELECT m.zalo_msg_id, m.zalo_cli_msg_id, c.zalo_account_id, c.thread_id, c.thread_type
         FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = ? AND m.conversation_id = ?`,
      )
      .get(messageId, conversationId)) as
      | { zalo_msg_id: string | null; zalo_cli_msg_id: string | null; zalo_account_id: number; thread_id: string; thread_type: ThreadKind }
      | undefined;
    if (!msg) throw new Error("Không tìm thấy tin nhắn");
    if (!msg.zalo_msg_id) throw new Error("Tin này chưa có trên Zalo nên không thả cảm xúc được");
    const session = this.sessions.get(msg.zalo_account_id);
    if (!session) throw new Error("Số Zalo này đang mất kết nối, chưa thả cảm xúc được");
    if (!session.addReaction) throw new Error("Số Zalo này chưa hỗ trợ thả cảm xúc");
    const key = `${msg.zalo_account_id}|${msg.zalo_msg_id}|${icon}`;
    const exp = [...(this.pendingReactionEchoes.get(key) ?? []).filter((t) => t > Date.now()), Date.now() + REACTION_ECHO_MS];
    this.pendingReactionEchoes.set(key, exp);
    try {
      // Zalo cần cả mã phía máy khách; tin cũ chưa có thì dùng mã tin (Zalo vẫn nhận theo mã tin).
      await session.addReaction(msg.thread_id, msg.thread_type, { msgId: msg.zalo_msg_id, cliMsgId: msg.zalo_cli_msg_id ?? msg.zalo_msg_id }, icon);
    } catch (e) {
      exp.pop();
      throw e;
    }
    await this.applyReaction(messageId, { reactorUid: session.profile.uid, reactorName: session.profile.name, isSelf: true, icon, userId, ts: now() });
    await this.broadcastReactions(conversationId, messageId);
  }

  private async onReaction(accountId: number, session: ZaloSession, r: IncomingReaction) {
    const conv = (await this.db
      .prepare("SELECT id FROM conversations WHERE zalo_account_id = ? AND thread_id = ? AND thread_type = ?")
      .get(accountId, r.threadId, r.threadType)) as { id: number } | undefined;
    if (!conv) return; // tin chưa từng lưu trong SaleKit
    for (const zaloMsgId of r.msgIds) {
      const m = (await this.db.prepare("SELECT id FROM messages WHERE conversation_id = ? AND zalo_msg_id = ?").get(conv.id, zaloMsgId)) as
        | { id: number }
        | undefined;
      if (!m) continue;
      if (r.isSelf) {
        // "Tiếng vọng" của cảm xúc vừa thả qua SaleKit: đã lưu rồi
        const key = `${accountId}|${zaloMsgId}|${r.icon}`;
        const pend = (this.pendingReactionEchoes.get(key) ?? []).filter((t) => t > Date.now());
        if (pend.length) {
          pend.shift();
          if (pend.length) this.pendingReactionEchoes.set(key, pend);
          else this.pendingReactionEchoes.delete(key);
          continue;
        }
      }
      await this.applyReaction(m.id, {
        reactorUid: r.isSelf ? session.profile.uid : r.reactorUid,
        reactorName: r.isSelf ? session.profile.name : r.reactorName,
        isSelf: r.isSelf,
        icon: r.icon,
        userId: null,
        ts: r.ts,
      });
      await this.broadcastReactions(conv.id, m.id);
    }
  }

  /** Lưu một lần thả cảm xúc (cộng dồn số lần), hoặc gỡ hết cảm xúc của người đó khi icon rỗng. */
  private async applyReaction(messageId: number, r: { reactorUid: string; reactorName: string; isSelf: boolean; icon: string; userId: number | null; ts: number }) {
    if (!r.icon) {
      await this.db.prepare("DELETE FROM message_reactions WHERE message_id = ? AND reactor_uid = ?").run(messageId, r.reactorUid);
      return;
    }
    await this.db
      .prepare(
        `INSERT INTO message_reactions (message_id, reactor_uid, reactor_name, is_self, icon, count, by_user_id, ts) VALUES (?, ?, ?, ?, ?, 1, ?, ?)
         ON CONFLICT (message_id, reactor_uid, icon) DO UPDATE SET count = message_reactions.count + 1, ts = excluded.ts,
           reactor_name = COALESCE(NULLIF(excluded.reactor_name, ''), message_reactions.reactor_name),
           by_user_id = COALESCE(excluded.by_user_id, message_reactions.by_user_id)`,
      )
      .run(messageId, r.reactorUid, r.reactorName || null, r.isSelf ? 1 : 0, r.icon, r.userId, r.ts);
  }

  /** Đẩy cảm xúc mới của một tin tới những người đang xem được hội thoại. */
  async broadcastReactions(conversationId: number, messageId: number) {
    const rows = await loadReactions(this.db, messageId);
    for (const uid of await audienceFor(this.db, conversationId)) {
      const viewer = await this.viewer(uid);
      if (!viewer) continue;
      const perms = await conversationPerms(this.db, viewer, conversationId);
      this.emitTo(uid, "message:reactions", { conversationId, messageId, reactions: reactionsView(rows, perms.canSeePhone) });
    }
  }

  // ---------------- Realtime ----------------

  setIncomingNotifier(fn: IncomingNotifier | null) {
    this.incomingNotifier = fn;
  }

  async broadcastMessage(conversationId: number, messageId: number) {
    const msg = (await this.db.prepare(`${MESSAGE_SELECT} WHERE m.id = ?`).get(messageId)) as MessageRow;
    // Tin cũ được lấy lại sau khi mất kết nối thì không báo.
    const notify = this.incomingNotifier && msg.direction === "in" && now() - msg.ts < INCOMING_NOTIFY_MAX_AGE_MS ? this.incomingNotifier : null;
    // Người đã tắt thông báo hội thoại này: vẫn nhận tin realtime nhưng không kêu, không thông báo đẩy
    const muted = new Set(
      ((await this.db.prepare("SELECT user_id FROM conversation_prefs WHERE conversation_id = ? AND muted_until > ?").all(conversationId, now())) as { user_id: number }[]).map((r) =>
        Number(r.user_id),
      ),
    );
    for (const uid of await audienceFor(this.db, conversationId)) {
      const viewer = await this.viewer(uid);
      const loaded = viewer && (await loadConversationFor(this.db, viewer, conversationId));
      if (!loaded) continue;
      const message = messageView(msg, loaded.perms.canSeePhone);
      const isMuted = muted.has(Number(uid));
      this.emitTo(uid, "message:new", { conversation: loaded.view, message, ...(isMuted ? { muted: true } : {}) });
      if (notify && !isMuted) void Promise.resolve(notify(uid, loaded.view, message)).catch((e) => console.warn("[push] lỗi", (e as Error).message));
    }
  }

  /** Gửi trạng thái hội thoại mới cho người còn thấy nó, và báo "ẩn" cho người vừa mất quyền xem. */
  async broadcastConversation(conversationId: number, previouslyVisibleTo: number[] = []) {
    const audience = new Set(await audienceFor(this.db, conversationId));
    for (const uid of audience) {
      const viewer = await this.viewer(uid);
      const loaded = viewer && (await loadConversationFor(this.db, viewer, conversationId));
      if (loaded) this.emitTo(uid, "conversation:updated", loaded.view);
    }
    for (const uid of previouslyVisibleTo) if (!audience.has(uid)) this.emitTo(uid, "conversation:removed", { id: conversationId });
  }

  audience(conversationId: number) {
    return audienceFor(this.db, conversationId);
  }

  private async viewer(uid: number): Promise<Viewer | null> {
    const u = (await this.db.prepare("SELECT id, role, unit_id FROM users WHERE id = ? AND active = 1 AND unit_id IS NOT NULL").get(uid)) as
      | { id: number; role: Viewer["role"]; unit_id: number }
      | undefined;
    return u ? { id: u.id, role: u.role, unitId: u.unit_id } : null;
  }

  async canSeePhone(viewer: Viewer, conversationId: number) {
    return (await conversationPerms(this.db, viewer, conversationId)).canSeePhone;
  }
}

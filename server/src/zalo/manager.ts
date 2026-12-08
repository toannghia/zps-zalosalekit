import crypto from "node:crypto";
import { now, tx, type DB } from "../db.ts";
import { audienceFor, conversationPerms, type Role } from "../permissions.ts";
import { MESSAGE_SELECT, loadConversationFor, messageView, type MessageRow } from "../views.ts";
import { previewFor, type IncomingMessage, type OutgoingFile, type ThreadKind, type ZaloDriver, type ZaloSession } from "./types.ts";

export type EmitTo = (userId: number, event: string, payload: unknown) => void;
export type StoredMessageEvent = {
  conversationId: number;
  direction: "in" | "out";
  ts: number;
  /** Nhân viên gửi qua hệ thống; NULL nếu tin từ app Zalo gốc hoặc tự động. */
  userId: number | null;
  via: "app" | "native";
  /** Tin do chăm sóc tự động gửi (không tính là nhân viên đã trả lời). */
  automated: boolean;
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
const PERSIST_EVERY_MS = 30 * 60_000;

export class ZaloManager {
  private db: DB;
  private driver: ZaloDriver;
  private box: SecretBox;
  private emitTo: EmitTo;
  private sessions = new Map<number, ZaloSession>();
  private links = new Map<string, LinkState>();
  private persistTimer: NodeJS.Timeout | null = null;
  /** Gọi khi khách (không phải shop) nhắn tới một hội thoại 1-1. Dùng cho chăm sóc tự động. */
  onInbound: ((conversationId: number, text: string | null) => void) | null = null;
  /** Gọi sau khi lưu mỗi tin mới (cả vào và ra). Dùng để đo thời gian phản hồi khách. */
  readonly messageListeners: ((e: StoredMessageEvent) => void)[] = [];

  constructor(db: DB, driver: ZaloDriver, box: SecretBox, emitTo: EmitTo) {
    this.db = db;
    this.driver = driver;
    this.box = box;
    this.emitTo = emitTo;
  }

  get driverName() {
    return this.driver.name;
  }

  /** Khởi động: đăng nhập lại mọi tài khoản đã lưu phiên. */
  async boot() {
    const rows = this.db
      .prepare("SELECT id FROM zalo_accounts WHERE enabled = 1 AND credentials_enc IS NOT NULL")
      .all() as { id: number }[];
    await Promise.allSettled(rows.map((r) => this.reconnect(r.id)));
    this.persistTimer = setInterval(() => this.persistAll(), PERSIST_EVERY_MS);
    this.persistTimer.unref();
  }

  shutdown() {
    if (this.persistTimer) clearInterval(this.persistTimer);
    this.persistAll();
    for (const s of this.sessions.values()) s.stop();
    this.sessions.clear();
    for (const l of this.links.values()) l.ctrl.abort();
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
      .then(({ session, credentials }) => {
        const accountId = this.saveLinkedAccount(session, credentials, userId);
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

  private saveLinkedAccount(session: ZaloSession, credentials: string, userId: number): number {
    const p = session.profile;
    const t = now();
    const row = this.db
      .prepare(
        `INSERT INTO zalo_accounts (zalo_uid, display_name, avatar, phone, credentials_enc, status, enabled, last_error, linked_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'connecting', 1, NULL, ?, ?, ?)
         ON CONFLICT(zalo_uid) DO UPDATE SET display_name = excluded.display_name, avatar = excluded.avatar,
           phone = excluded.phone, credentials_enc = excluded.credentials_enc, status = 'connecting', enabled = 1,
           last_error = NULL, updated_at = excluded.updated_at
         RETURNING id`,
      )
      .get(p.uid, p.name, p.avatar, p.phone, this.box.seal(credentials), userId, t, t) as { id: number };
    this.sessions.get(row.id)?.stop();
    this.attach(row.id, session);
    return row.id;
  }

  // ---------------- Vòng đời phiên ----------------

  async reconnect(accountId: number) {
    const row = this.db.prepare("SELECT credentials_enc FROM zalo_accounts WHERE id = ?").get(accountId) as
      | { credentials_enc: string | null }
      | undefined;
    if (!row?.credentials_enc) throw new Error("Tài khoản chưa có phiên đăng nhập, cần liên kết lại bằng QR");
    this.sessions.get(accountId)?.stop();
    this.sessions.delete(accountId);
    this.db.prepare("UPDATE zalo_accounts SET enabled = 1 WHERE id = ?").run(accountId);
    this.setStatus(accountId, "connecting", null);
    try {
      const session = await this.driver.restore(this.box.open(row.credentials_enc));
      this.attach(accountId, session);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.setStatus(accountId, "expired", `Không đăng nhập lại được: ${msg}`);
      throw e;
    }
  }

  /** Tạm ngắt: giữ phiên và dữ liệu, không tự kết nối lại khi khởi động. */
  disconnect(accountId: number) {
    this.persist(accountId);
    this.sessions.get(accountId)?.stop();
    this.sessions.delete(accountId);
    this.db.prepare("UPDATE zalo_accounts SET enabled = 0 WHERE id = ?").run(accountId);
    this.setStatus(accountId, "disconnected", "Admin tạm ngắt kết nối");
  }

  /** Gỡ liên kết: xoá phiên đăng nhập khỏi hệ thống, GIỮ lịch sử hội thoại. */
  unlink(accountId: number) {
    this.sessions.get(accountId)?.stop();
    this.sessions.delete(accountId);
    this.db.prepare("UPDATE zalo_accounts SET credentials_enc = NULL, enabled = 0 WHERE id = ?").run(accountId);
    this.setStatus(accountId, "disconnected", "Đã gỡ liên kết");
  }

  private attach(accountId: number, session: ZaloSession) {
    this.sessions.set(accountId, session);
    session.on("status", (e) => {
      if (this.sessions.get(accountId) !== session) return;
      if (e.status === "connected") this.setStatus(accountId, "connected", null);
      else if (e.status === "disconnected") this.setStatus(accountId, "connecting", e.reason);
      else {
        this.setStatus(accountId, "expired", e.reason);
        session.stop();
        this.sessions.delete(accountId);
      }
    });
    session.on("message", (m) => {
      try {
        this.onIncoming(accountId, session, m);
      } catch (err) {
        console.error("[zalo] lỗi xử lý tin nhắn", err);
      }
    });
    session.start();
  }

  private setStatus(accountId: number, status: string, error: string | null) {
    this.db
      .prepare("UPDATE zalo_accounts SET status = ?, last_error = ?, updated_at = ? WHERE id = ?")
      .run(status, error, now(), accountId);
    const audience = this.db
      .prepare(
        `SELECT id FROM users WHERE active = 1 AND (role = 'admin' OR id IN (SELECT user_id FROM staff_zalo_access WHERE zalo_account_id = ?))`,
      )
      .all(accountId) as { id: number }[];
    for (const u of audience) this.emitTo(u.id, "account:status", { id: accountId, status, error });
  }

  private persist(accountId: number) {
    const s = this.sessions.get(accountId);
    if (!s) return;
    try {
      this.db.prepare("UPDATE zalo_accounts SET credentials_enc = ? WHERE id = ?").run(this.box.seal(s.exportCredentials()), accountId);
    } catch (e) {
      console.warn("[zalo] không lưu được phiên", accountId, e);
    }
  }

  persistAll() {
    for (const id of this.sessions.keys()) this.persist(id);
  }

  // ---------------- Tin nhắn ----------------

  /** Tạo (nếu chưa có) hội thoại nhóm khi đồng bộ danh sách nhóm hoặc vừa tạo nhóm mới. Trả về id hội thoại. */
  ensureGroupConversation(accountId: number, groupId: string, name: string, avatar: string | null) {
    const c = this.ensureConversation(accountId, groupId, 1, name);
    const changed = this.db
      .prepare("UPDATE conversations SET name = ?, avatar = COALESCE(?, avatar) WHERE id = ? AND (name <> ? OR (? IS NOT NULL AND COALESCE(avatar, '') <> ?))")
      .run(name, avatar, c.id, name, avatar, avatar ?? "").changes;
    if (c.created || changed) this.broadcastConversation(c.id);
    return c.id;
  }

  private ensureConversation(accountId: number, threadId: string, threadType: ThreadKind, fallbackName: string) {
    const existing = this.db
      .prepare("SELECT id FROM conversations WHERE zalo_account_id = ? AND thread_id = ? AND thread_type = ?")
      .get(accountId, threadId, threadType) as { id: number } | undefined;
    if (existing) return { id: existing.id, created: false };
    const row = this.db
      .prepare(
        `INSERT INTO conversations (zalo_account_id, thread_id, thread_type, name, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id`,
      )
      .get(accountId, threadId, threadType, fallbackName || (threadType === 1 ? "Nhóm" : "Khách"), now()) as { id: number };
    return { id: row.id, created: true };
  }

  private onIncoming(accountId: number, session: ZaloSession, m: IncomingMessage) {
    const isGroup = m.threadType === 1;
    const conv = this.ensureConversation(accountId, m.threadId, m.threadType, isGroup ? "" : m.isSelf ? "" : m.senderName);
    const direction = m.isSelf ? "out" : "in";

    let updated: number | null = null;
    const inserted = tx(this.db, () => {
      const r = this.db
        .prepare(
          `INSERT OR IGNORE INTO messages (conversation_id, zalo_msg_id, direction, sender_uid, sender_name, sent_by_user_id, via, msg_type, text, attachment_json, ts)
           VALUES (?, ?, ?, ?, ?, NULL, 'native', ?, ?, ?, ?) RETURNING id`,
        )
        .get(
          conv.id,
          m.msgId,
          direction,
          m.senderUid,
          m.senderName,
          m.msgType,
          m.text,
          m.attachment ? JSON.stringify(m.attachment) : null,
          m.ts,
        ) as { id: number } | undefined;
      if (!r) {
        // "Tiếng vọng" của ảnh/tệp vừa gửi qua hệ thống: lúc gửi chưa có đường dẫn, giờ Zalo trả về thì cập nhật
        if (m.attachment?.href) {
          const u = this.db
            .prepare(
              `UPDATE messages SET attachment_json = ? WHERE conversation_id = ? AND zalo_msg_id = ?
                 AND (attachment_json IS NULL OR json_extract(attachment_json, '$.href') IS NULL) RETURNING id`,
            )
            .get(JSON.stringify(m.attachment), conv.id, m.msgId) as { id: number } | undefined;
          if (u) updated = u.id;
        }
        return null;
      }
      this.db
        .prepare(
          `UPDATE conversations SET last_message_at = ?, last_message_preview = ?, last_message_dir = ?,
             unread_count = CASE WHEN ? = 'in' THEN unread_count + 1 ELSE 0 END
           WHERE id = ? AND (last_message_at IS NULL OR last_message_at <= ?)`,
        )
        .run(m.ts, previewFor(m.msgType, m.text), direction, direction, conv.id, m.ts);
      return r.id;
    });

    if (conv.created) void this.refreshPeer(conv.id, session, m.threadId, m.threadType);
    if (updated !== null) this.broadcastMessage(conv.id, updated);
    if (inserted !== null) {
      if (direction === "in" && !isGroup) {
        this.db.prepare("UPDATE conversations SET last_inbound_at = MAX(COALESCE(last_inbound_at, 0), ?) WHERE id = ?").run(m.ts, conv.id);
        try {
          this.onInbound?.(conv.id, m.text);
        } catch (err) {
          console.error("[care] lỗi xử lý tin khách", err);
        }
      }
      this.notifyStored({ conversationId: conv.id, direction, ts: m.ts, userId: null, via: "native", automated: false, isGroup });
      this.broadcastMessage(conv.id, inserted);
    }
  }

  private notifyStored(e: StoredMessageEvent) {
    for (const fn of this.messageListeners) {
      try {
        fn(e);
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
    this.db
      .prepare("UPDATE conversations SET name = ?, avatar = COALESCE(?, avatar), phone = COALESCE(?, phone) WHERE id = ?")
      .run(info.name, info.avatar, info.phone, conversationId);
    this.broadcastConversation(conversationId);
  }

  /** Gửi tin văn bản thay mặt nhân viên. Route đã kiểm tra quyền và từ khoá cấm. */
  async sendText(conversationId: number, userId: number, text: string) {
    return this.sendAs(conversationId, text, { userId });
  }

  /** Gửi ảnh/tệp thay mặt nhân viên. Đường dẫn xem ảnh có khi Zalo "dội" tin về (selfListen). */
  async sendFile(conversationId: number, userId: number, file: OutgoingFile) {
    const conv = this.db
      .prepare("SELECT zalo_account_id, thread_id, thread_type FROM conversations WHERE id = ?")
      .get(conversationId) as { zalo_account_id: number; thread_id: string; thread_type: ThreadKind };
    const session = this.sessions.get(conv.zalo_account_id);
    if (!session) throw new Error("Số Zalo này đang mất kết nối, chưa gửi được tin");
    const { msgId } = await session.sendFile(conv.thread_id, conv.thread_type, file);
    const t = now();
    const senderName = (this.db.prepare("SELECT display_name FROM users WHERE id = ?").get(userId) as { display_name: string }).display_name;
    const msgType = file.kind === "image" ? "chat.photo" : "share.file";
    const text = file.kind === "image" ? null : file.filename;
    const row = tx(this.db, () => {
      const r = this.db
        .prepare(
          `INSERT INTO messages (conversation_id, zalo_msg_id, direction, sender_uid, sender_name, sent_by_user_id, via, msg_type, text, attachment_json, ts)
           VALUES (?, ?, 'out', ?, ?, ?, 'app', ?, ?, ?, ?)
           ON CONFLICT(conversation_id, zalo_msg_id) DO UPDATE SET sent_by_user_id = excluded.sent_by_user_id, via = 'app', sender_name = excluded.sender_name
           RETURNING id`,
        )
        .get(conversationId, msgId, session.profile.uid, senderName, userId, msgType, text, JSON.stringify({ title: file.filename, size: file.data.length }), t) as { id: number };
      this.db
        .prepare("UPDATE conversations SET last_message_at = ?, last_message_preview = ?, last_message_dir = 'out', unread_count = 0 WHERE id = ?")
        .run(t, previewFor(msgType, text), conversationId);
      return r;
    });
    this.notifyStored({ conversationId, direction: "out", ts: t, userId, via: "app", automated: false, isGroup: conv.thread_type === 1 });
    this.broadcastMessage(conversationId, row.id);
    return row.id;
  }

  /**
   * Gửi tin và lưu lại. `userId` = nhân viên gửi; `careSendId` = tin do chăm sóc tự động gửi (không có nhân viên).
   */
  async sendAs(conversationId: number, text: string, by: { userId: number } | { careSendId: number }) {
    const conv = this.db
      .prepare("SELECT zalo_account_id, thread_id, thread_type FROM conversations WHERE id = ?")
      .get(conversationId) as { zalo_account_id: number; thread_id: string; thread_type: ThreadKind };
    const session = this.sessions.get(conv.zalo_account_id);
    if (!session) throw new Error("Số Zalo này đang mất kết nối, chưa gửi được tin");

    const { msgId } = await session.sendText(conv.thread_id, conv.thread_type, text);
    const t = now();
    const userId = "userId" in by ? by.userId : null;
    const careSendId = "careSendId" in by ? by.careSendId : null;
    const senderName = userId
      ? (this.db.prepare("SELECT display_name FROM users WHERE id = ?").get(userId) as { display_name: string }).display_name
      : "Chăm sóc tự động";
    // Nếu "tiếng vọng" từ Zalo đã tới trước thì cập nhật nó, gắn người/kịch bản đã gửi (audit trail).
    const row = tx(this.db, () => {
      const r = this.db
        .prepare(
          `INSERT INTO messages (conversation_id, zalo_msg_id, direction, sender_uid, sender_name, sent_by_user_id, via, msg_type, text, ts, care_send_id)
           VALUES (?, ?, 'out', ?, ?, ?, 'app', 'webchat', ?, ?, ?)
           ON CONFLICT(conversation_id, zalo_msg_id) DO UPDATE SET sent_by_user_id = excluded.sent_by_user_id, via = 'app',
             care_send_id = excluded.care_send_id, sender_name = excluded.sender_name
           RETURNING id`,
        )
        .get(conversationId, msgId, session.profile.uid, senderName, userId, text, t, careSendId) as { id: number };
      this.db
        .prepare(
          `UPDATE conversations SET last_message_at = ?, last_message_preview = ?, last_message_dir = 'out',
             unread_count = CASE WHEN ? IS NULL THEN 0 ELSE unread_count END WHERE id = ?`,
        )
        .run(t, text, careSendId, conversationId);
      return r;
    });
    this.notifyStored({ conversationId, direction: "out", ts: t, userId, via: "app", automated: careSendId !== null, isGroup: conv.thread_type === 1 });
    this.broadcastMessage(conversationId, row.id);
    return row.id;
  }

  // ---------------- Realtime ----------------

  broadcastMessage(conversationId: number, messageId: number) {
    const msg = this.db.prepare(`${MESSAGE_SELECT} WHERE m.id = ?`).get(messageId) as MessageRow;
    for (const uid of audienceFor(this.db, conversationId)) {
      const viewer = this.viewer(uid);
      const loaded = viewer && loadConversationFor(this.db, viewer, conversationId);
      if (!loaded) continue;
      this.emitTo(uid, "message:new", { conversation: loaded.view, message: messageView(msg, loaded.perms.canSeePhone) });
    }
  }

  /** Gửi trạng thái hội thoại mới cho người còn thấy nó, và báo "ẩn" cho người vừa mất quyền xem. */
  broadcastConversation(conversationId: number, previouslyVisibleTo: number[] = []) {
    const audience = new Set(audienceFor(this.db, conversationId));
    for (const uid of audience) {
      const viewer = this.viewer(uid);
      const loaded = viewer && loadConversationFor(this.db, viewer, conversationId);
      if (loaded) this.emitTo(uid, "conversation:updated", loaded.view);
    }
    for (const uid of previouslyVisibleTo) if (!audience.has(uid)) this.emitTo(uid, "conversation:removed", { id: conversationId });
  }

  audience(conversationId: number) {
    return audienceFor(this.db, conversationId);
  }

  private viewer(uid: number) {
    const u = this.db.prepare("SELECT id, role FROM users WHERE id = ? AND active = 1").get(uid) as
      | { id: number; role: Role }
      | undefined;
    return u ?? null;
  }

  canSeePhone(viewer: { id: number; role: Role }, conversationId: number) {
    return conversationPerms(this.db, viewer, conversationId).canSeePhone;
  }
}

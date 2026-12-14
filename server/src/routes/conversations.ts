import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { now, tx } from "../db.ts";
import { HttpError, bad, body, forbidden, intParam, me, notFound, str } from "../http.ts";
import { canChangeAssignee, conversationPerms, visibilitySql } from "../permissions.ts";
import { MESSAGE_SELECT, conversationView, loadConversationFor, loadReactions, messageView, reactionsView, type ConversationRow, type MessageRow } from "../views.ts";
import { findBannedKeyword } from "./keywords.ts";
import { MUTE_FOREVER, isConvLabel } from "../convLabels.ts";
import { isReactionCode } from "../zalo/reactions.ts";

const FILTERS = ["all", "unread", "unreplied", "mine", "unassigned"] as const;
type Filter = (typeof FILTERS)[number];

export async function conversationRoutes(app: FastifyInstance, deps: AppDeps) {
  const { db, manager } = deps;

  const mustSee = async (req: Parameters<typeof me>[0], id: number) => {
    const u = me(req);
    const loaded = await loadConversationFor(db, u, id);
    if (!loaded) throw notFound("Không tìm thấy hội thoại hoặc bạn không có quyền xem");
    return { u, ...loaded };
  };

  app.get("/conversations", async (req) => {
    const u = me(req);
    const q = req.query as Record<string, string | undefined>;
    const filter = (q.filter ?? "all") as Filter;
    if (!FILTERS.includes(filter)) throw bad("Bộ lọc không hợp lệ");
    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);

    const where: string[] = ["c.unit_id = :unit", visibilitySql(u)];
    const params: Record<string, string | number> = { uid: u.id, unit: u.unitId };

    if (q.accountIds) {
      const ids = q.accountIds.split(",").map((s) => intParam(s, "accountIds"));
      where.push(`c.zalo_account_id IN (${ids.map((_, i) => `:acc${i}`).join(",")})`);
      ids.forEach((id, i) => (params[`acc${i}`] = id));
    }
    if (filter === "unread") where.push("c.unread_count > 0");
    if (filter === "unreplied") where.push("c.last_message_dir = 'in'");
    if (filter === "mine") where.push("EXISTS (SELECT 1 FROM conversation_assignees a WHERE a.conversation_id = c.id AND a.user_id = :uid)");
    if (filter === "unassigned") where.push("NOT EXISTS (SELECT 1 FROM conversation_assignees a WHERE a.conversation_id = c.id)");
    if (q.label) {
      if (!isConvLabel(q.label)) throw bad("Thẻ phân loại không hợp lệ");
      where.push("c.label = :label");
      params.label = q.label;
    }
    if (q.q) {
      where.push("(c.name LIKE :q OR c.nickname LIKE :q" + (u.role === "admin" ? " OR c.phone LIKE :q" : "") + ")");
      params.q = `%${q.q.replace(/[%_]/g, "")}%`;
    } else {
      // Trò chuyện đã ẩn chỉ hiện lại khi tìm theo tên (như Zalo) hoặc khi khách nhắn tin mới
      where.push("NOT EXISTS (SELECT 1 FROM conversation_prefs p WHERE p.conversation_id = c.id AND p.user_id = :uid AND p.hidden_at IS NOT NULL)");
    }
    if (q.before) {
      where.push("COALESCE(c.last_message_at, c.created_at) < :before");
      params.before = Number(q.before);
    }

    const rows = (await db
      .prepare(
        `SELECT c.*, z.display_name AS account_name FROM conversations c JOIN zalo_accounts z ON z.id = c.zalo_account_id
         WHERE ${where.join(" AND ")} ORDER BY COALESCE(c.last_message_at, c.created_at) DESC LIMIT ${limit}`,
      )
      .all(params)) as ConversationRow[];

    // Hội thoại đã ghim (như Zalo) luôn có ở trang đầu, dù tin cuối đã cũ
    const pinned = new Set(((await db.prepare("SELECT conversation_id AS id FROM conversation_pins WHERE user_id = ?").all(u.id)) as { id: number }[]).map((p) => p.id));
    if (!q.before && pinned.size) {
      const have = new Set(rows.map((r) => r.id));
      const missing = [...pinned].filter((id) => !have.has(id));
      if (missing.length) {
        const ps = db.prepare(
          `SELECT c.*, z.display_name AS account_name FROM conversations c JOIN zalo_accounts z ON z.id = c.zalo_account_id
           WHERE ${where.join(" AND ")} AND c.id IN (${missing.map((_, i) => `:pin${i}`).join(",")})`,
        );
        rows.push(...((await ps.all({ ...params, ...Object.fromEntries(missing.map((id, i) => [`pin${i}`, id])) })) as ConversationRow[]));
      }
    }
    const prefs = await prefsOf(u.id);
    return Promise.all(
      rows.map(async (r) => ({
        ...(await conversationView(db, r, await conversationPerms(db, u, r.id))),
        pinned: pinned.has(r.id),
        mutedUntil: prefs.get(r.id)?.mutedUntil ?? null,
        hidden: prefs.get(r.id)?.hidden ?? false,
      })),
    );
  });

  /** Tắt thông báo / ẩn trò chuyện của một người (chỉ lấy dòng còn hiệu lực). */
  const prefsOf = async (userId: number) => {
    const rows = (await db
      .prepare("SELECT conversation_id AS id, muted_until, hidden_at FROM conversation_prefs WHERE user_id = ? AND (muted_until > ? OR hidden_at IS NOT NULL)")
      .all(userId, now())) as { id: number; muted_until: number | null; hidden_at: number | null }[];
    return new Map(rows.map((r) => [Number(r.id), { mutedUntil: r.muted_until && r.muted_until > now() ? Number(r.muted_until) : null, hidden: r.hidden_at !== null }]));
  };
  const setPref = async (userId: number, id: number, col: "muted_until" | "hidden_at", value: number | null) => {
    await db
      .prepare(`INSERT INTO conversation_prefs (user_id, conversation_id, ${col}) VALUES (?, ?, ?) ON CONFLICT (user_id, conversation_id) DO UPDATE SET ${col} = EXCLUDED.${col}`)
      .run(userId, id, value);
  };

  app.get("/conversations/:id", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    return (await mustSee(req, id)).view;
  });

  /** Sửa biệt danh, ghi chú (CRM nhẹ). */
  app.patch("/conversations/:id", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { perms } = await mustSee(req, id);
    if (!perms.canSend) throw forbidden("Bạn chỉ có quyền xem hội thoại này");
    const b = body(req);
    if (b.nickname !== undefined) await db.prepare("UPDATE conversations SET nickname = ? WHERE id = ?").run(str(b, "nickname", { optional: true, max: 200 }) || null, id);
    if (b.note !== undefined) await db.prepare("UPDATE conversations SET note = ? WHERE id = ?").run(str(b, "note", { optional: true, max: 5000 }) || null, id);
    await manager.broadcastConversation(id);
    return (await mustSee(req, id)).view;
  });

  /** Ghim / bỏ ghim hội thoại lên đầu danh sách (riêng từng người, như Zalo). */
  app.put("/conversations/:id/pin", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { u } = await mustSee(req, id);
    await db.prepare("INSERT OR IGNORE INTO conversation_pins (user_id, conversation_id, pinned_at) VALUES (?, ?, ?)").run(u.id, id, now());
    return { pinned: true };
  });
  app.delete("/conversations/:id/pin", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { u } = await mustSee(req, id);
    await db.prepare("DELETE FROM conversation_pins WHERE user_id = ? AND conversation_id = ?").run(u.id, id);
    return { pinned: false };
  });

  /** Gán / bỏ thẻ phân loại (dùng chung cả đội, cần quyền nhắn trên hội thoại). */
  app.put("/conversations/:id/label", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { perms } = await mustSee(req, id);
    if (!perms.canSend) throw forbidden("Bạn chỉ có quyền xem hội thoại này");
    const label = body(req).label ?? null;
    if (label !== null && !isConvLabel(label)) throw bad("Thẻ phân loại không hợp lệ");
    await db.prepare("UPDATE conversations SET label = ? WHERE id = ?").run(label, id);
    await manager.broadcastConversation(id);
    return (await mustSee(req, id)).view;
  });

  /** Đánh dấu chưa đọc (như Zalo): hội thoại hiện lại số tin chưa đọc. */
  app.post("/conversations/:id/unread", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    await mustSee(req, id);
    await db.prepare("UPDATE conversations SET unread_count = GREATEST(unread_count, 1) WHERE id = ?").run(id);
    await manager.broadcastConversation(id);
    return (await mustSee(req, id)).view;
  });

  /** Tắt thông báo tới một thời điểm (riêng người bấm). until = null để bật lại. */
  app.put("/conversations/:id/mute", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { u } = await mustSee(req, id);
    const raw = body(req).until;
    const until = raw === null || raw === undefined ? null : Number(raw);
    if (until !== null && (!Number.isSafeInteger(until) || until <= now() || until > MUTE_FOREVER)) throw bad("Thời gian tắt thông báo không hợp lệ");
    await setPref(u.id, id, "muted_until", until);
    return { mutedUntil: until };
  });

  /** Ẩn trò chuyện khỏi danh sách (riêng người bấm); tự hiện lại khi khách nhắn tin mới. */
  app.put("/conversations/:id/hidden", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { u } = await mustSee(req, id);
    await setPref(u.id, id, "hidden_at", now());
    await db.prepare("DELETE FROM conversation_pins WHERE user_id = ? AND conversation_id = ?").run(u.id, id);
    return { hidden: true };
  });
  app.delete("/conversations/:id/hidden", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { u } = await mustSee(req, id);
    await setPref(u.id, id, "hidden_at", null);
    return { hidden: false };
  });

  /** Ảnh, video, tệp đã gửi/nhận trong hội thoại (mục Ảnh/Video, File của bảng thông tin). */
  app.get("/conversations/:id/media", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { perms } = await mustSee(req, id);
    const rows = (await db
      .prepare(`${MESSAGE_SELECT} WHERE m.conversation_id = ? AND m.msg_type IN ('chat.photo','chat.video.msg','share.file','chat.gif') ORDER BY m.ts DESC LIMIT 120`)
      .all(id)) as MessageRow[];
    return rows.map((r) => messageView(r, perms.canSeePhone));
  });

  /** Gửi ảnh hoặc tệp. Nội dung gửi dạng base64 (tối đa 25 MB, ảnh 10 MB). */
  app.post("/conversations/:id/attachments", { bodyLimit: 36_000_000 }, async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { u, perms } = await mustSee(req, id);
    if (!perms.canSend) throw forbidden("Bạn không có quyền gửi tin trên số Zalo này");
    const b = body(req);
    const kind = b.kind === "image" ? "image" : "file";
    const filename = str(b, "filename", { max: 200 }).replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");
    if (!/\.[A-Za-z0-9]{1,8}$/.test(filename)) throw bad("Tên tệp cần có phần mở rộng (VD .jpg, .pdf)");
    if (kind === "image" && !/\.(jpe?g|png|gif|webp)$/i.test(filename)) throw bad("Ảnh phải là JPG, PNG, GIF hoặc WEBP");
    const data = Buffer.from(String(b.dataBase64 ?? ""), "base64");
    if (!data.length) throw bad("Tệp rỗng");
    const max = kind === "image" ? 10_000_000 : 25_000_000;
    if (data.length > max) throw bad(`Tệp quá lớn (tối đa ${max / 1_000_000} MB)`);
    const dim = (k: string) => (Number.isInteger(Number(b[k])) && Number(b[k]) > 0 ? Number(b[k]) : undefined);
    try {
      const messageId = await manager.sendFile(id, u.id, { data, filename, kind, width: dim("width"), height: dim("height") });
      const msg = (await db.prepare(`${MESSAGE_SELECT} WHERE m.id = ?`).get(messageId)) as MessageRow;
      return messageView(msg, perms.canSeePhone);
    } catch (e) {
      throw new HttpError(502, e instanceof Error ? e.message : "Gửi tệp thất bại");
    }
  });

  app.get("/conversations/:id/messages", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { perms } = await mustSee(req, id);
    const q = req.query as Record<string, string | undefined>;
    // Tìm tin nhắn trong hội thoại (nút kính lúp như Zalo)
    if (q.q !== undefined) {
      const term = q.q.trim().replace(/[%_]/g, "");
      if (term.length < 2) return [];
      const found = (await db
        .prepare(`${MESSAGE_SELECT} WHERE m.conversation_id = ? AND m.text LIKE ? ORDER BY m.ts DESC LIMIT 50`)
        .all(id, `%${term}%`)) as MessageRow[];
      return found.map((r) => messageView(r, perms.canSeePhone));
    }
    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
    const before = q.before ? intParam(q.before, "before") : null;
    const rows = (await db
      .prepare(`${MESSAGE_SELECT} WHERE m.conversation_id = ? ${before ? "AND m.id < ?" : ""} ORDER BY m.ts DESC, m.id DESC LIMIT ${limit}`)
      .all(...(before ? [id, before] : [id]))) as MessageRow[];
    return rows.reverse().map((r) => messageView(r, perms.canSeePhone));
  });

  app.post("/conversations/:id/read", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    await mustSee(req, id);
    await db.prepare("UPDATE conversations SET unread_count = 0 WHERE id = ?").run(id);
    await manager.broadcastConversation(id);
    return { ok: true };
  });

  app.post("/conversations/:id/messages", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { u, perms, row } = await mustSee(req, id);
    if (!perms.canSend) throw forbidden("Bạn không có quyền gửi tin trên số Zalo này");
    const text = str(body(req), "text", { max: 4000 });

    const banned = await findBannedKeyword(db, row.zalo_account_id, text);
    if (banned) {
      await db.prepare("INSERT INTO blocked_send_log (conversation_id, user_id, keyword, text, at) VALUES (?, ?, ?, ?, ?)").run(id, u.id, banned, text, now());
      throw new HttpError(422, `Tin nhắn chứa từ khoá bị cấm: "${banned}"`);
    }

    try {
      const messageId = await manager.sendText(id, u.id, text);
      const msg = (await db.prepare(`${MESSAGE_SELECT} WHERE m.id = ?`).get(messageId)) as MessageRow;
      return messageView(msg, perms.canSeePhone);
    } catch (e) {
      throw new HttpError(502, e instanceof Error ? e.message : "Gửi tin thất bại");
    }
  });

  /**
   * Thả cảm xúc vào một tin (như Zalo), gửi bằng chính số Zalo của hội thoại. `icon`: mã cảm xúc Zalo (VD "/-heart");
   * rỗng = gỡ hết cảm xúc shop đã thả vào tin. Trả về danh sách cảm xúc mới của tin.
   */
  app.post("/conversations/:id/messages/:messageId/reactions", async (req) => {
    const p = req.params as { id: string; messageId: string };
    const id = intParam(p.id);
    const messageId = intParam(p.messageId, "messageId");
    const { u, perms } = await mustSee(req, id);
    if (!perms.canSend) throw forbidden("Bạn không có quyền thả cảm xúc trên số Zalo này");
    const icon = body(req).icon ?? "";
    if (icon !== "" && !isReactionCode(icon)) throw bad("Cảm xúc không hợp lệ");
    const exists = await db.prepare("SELECT 1 FROM messages WHERE id = ? AND conversation_id = ?").get(messageId, id);
    if (!exists) throw notFound("Không tìm thấy tin nhắn");
    try {
      await manager.react(id, messageId, u.id, icon as string);
    } catch (e) {
      throw new HttpError(502, e instanceof Error ? e.message : "Thả cảm xúc thất bại");
    }
    return { reactions: reactionsView(await loadReactions(db, messageId), perms.canSeePhone) };
  });

  // ----- Người phụ trách -----

  /** Những người có thể được giao hội thoại này (admin + nhân viên có quyền vào số Zalo đó). */
  app.get("/conversations/:id/assignable", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { u, perms, row } = await mustSee(req, id);
    if (!perms.canAssign) throw forbidden();
    return await db
      .prepare(
        `SELECT id, display_name AS name, role FROM users WHERE active = 1 AND unit_id = ? AND (
           role = 'admin' OR id IN (SELECT user_id FROM staff_zalo_access WHERE zalo_account_id = ?)
         ) ORDER BY display_name`,
      )
      .all(u.unitId, row.zalo_account_id);
  });

  const changeAssignee = async (req: Parameters<typeof me>[0], action: "assign" | "unassign") => {
    const p = req.params as { id: string; userId: string };
    const id = intParam(p.id);
    const targetId = intParam(p.userId, "userId");
    const { u } = await mustSee(req, id); // không thấy thì trả 404, không để lộ hội thoại có tồn tại
    const check = await canChangeAssignee(db, u, id, targetId);
    if (!check.ok) throw forbidden(check.reason);

    const before = await manager.audience(id);
    await tx(db, async () => {
      const changed =
        action === "assign"
          ? (await db
              .prepare("INSERT OR IGNORE INTO conversation_assignees (conversation_id, user_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)")
              .run(id, targetId, u.id, now())).changes
          : (await db.prepare("DELETE FROM conversation_assignees WHERE conversation_id = ? AND user_id = ?").run(id, targetId)).changes;
      if (changed) {
        await db.prepare("INSERT INTO assignment_log (conversation_id, user_id, action, actor_id, at) VALUES (?, ?, ?, ?, ?)").run(
          id,
          targetId,
          action,
          u.id,
          now(),
        );
      }
    });
    await manager.broadcastConversation(id, before);
    // Sau khi tự gỡ mình, nhân viên có thể không còn thấy hội thoại nữa.
    const after = await loadConversationFor(db, u, id);
    return after ? after.view : { id, removed: true };
  };

  app.put("/conversations/:id/assignees/:userId", async (req) => changeAssignee(req, "assign"));
  app.delete("/conversations/:id/assignees/:userId", async (req) => changeAssignee(req, "unassign"));

  app.get("/conversations/:id/assignment-log", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    await mustSee(req, id);
    return await db

      .prepare(
        `SELECT l.id, l.action, l.reason, l.at, COALESCE(u.display_name, 'Người đã chuyển cơ sở') AS user_name, a.display_name AS actor_name
         FROM assignment_log l LEFT JOIN users u ON u.id = l.user_id LEFT JOIN users a ON a.id = l.actor_id
         WHERE l.conversation_id = ? ORDER BY l.at DESC LIMIT 100`,
      )
      .all(id);
  });
}

import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { now, tx } from "../db.ts";
import { HttpError, bad, body, forbidden, intParam, me, notFound, str } from "../http.ts";
import { canChangeAssignee, conversationPerms, visibilitySql } from "../permissions.ts";
import { MESSAGE_SELECT, conversationView, loadConversationFor, messageView, type ConversationRow, type MessageRow } from "../views.ts";
import { findBannedKeyword } from "./keywords.ts";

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
    if (q.q) {
      where.push("(c.name LIKE :q OR c.nickname LIKE :q" + (u.role === "admin" ? " OR c.phone LIKE :q" : "") + ")");
      params.q = `%${q.q.replace(/[%_]/g, "")}%`;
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

    return Promise.all(rows.map(async (r) => conversationView(db, r, await conversationPerms(db, u, r.id))));
  });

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

  app.get("/conversations/:id/messages", async (req) => {
    const id = intParam((req.params as { id: string }).id);
    const { perms } = await mustSee(req, id);
    const q = req.query as Record<string, string | undefined>;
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
        `SELECT l.id, l.action, l.reason, l.at, u.display_name AS user_name, a.display_name AS actor_name
         FROM assignment_log l JOIN users u ON u.id = l.user_id LEFT JOIN users a ON a.id = l.actor_id
         WHERE l.conversation_id = ? ORDER BY l.at DESC LIMIT 100`,
      )
      .all(id);
  });
}

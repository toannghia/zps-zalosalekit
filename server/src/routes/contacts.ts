import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { now, tx } from "../db.ts";
import { bad, forbidden, HttpError, intParam, me, notFound, type AuthedUser } from "../http.ts";
import { conversationPerms, getAccess, maskPhone, maskPhones, visibilitySql } from "../permissions.ts";

/** Không cho đồng bộ cùng một số Zalo dồn dập (Zalo có thể chặn). */
const SYNC_COOLDOWN_MS = 60_000;
const PAGE_SIZE = 100;

type ContactRow = {
  zalo_account_id: number;
  uid: string;
  name: string;
  zalo_name: string | null;
  avatar: string | null;
  phone: string | null;
  gender: number | null;
  synced_at: number;
  conversation_id: number | null;
  last_message_at: number | null;
};

/**
 * Danh bạ: bạn bè Zalo của từng số Zalo, đồng bộ từ Zalo về (theo từng số).
 * Ai được vào số Zalo nào thì xem được danh bạ của số đó; SĐT bị che nếu không có quyền "Xem số điện thoại".
 */
export async function contactRoutes(app: FastifyInstance, deps: AppDeps) {
  const { db, manager } = deps;
  const groups = deps.groups!;

  /** Quyền của người dùng trên một số Zalo (null = không được vào). */
  const accountAccess = async (u: AuthedUser, accountId: number) => {
    const acc = (await db.prepare("SELECT id, display_name, contacts_synced_at FROM zalo_accounts WHERE id = ? AND unit_id = ?").get(accountId, u.unitId)) as
      | { id: number; display_name: string; contacts_synced_at: number | null }
      | undefined;
    if (!acc) throw notFound("Không tìm thấy số Zalo");
    if (u.role === "admin") return { acc, seePhone: true, canSend: true };
    const a = await getAccess(db, u.id, accountId);
    if (!a) throw forbidden("Bạn chưa được cấp quyền vào số Zalo này");
    return { acc, seePhone: a.can_see_phone === 1, canSend: a.can_send === 1 };
  };

  /** Các số Zalo người dùng xem được danh bạ, kèm số người và lần đồng bộ gần nhất. */
  app.get("/contacts/accounts", async (req) => {
    const u = me(req);
    const rows = (await db
      .prepare(
        `SELECT z.id, z.display_name, z.avatar, z.status, z.contacts_synced_at,
                (SELECT COUNT(*) FROM zalo_contacts k WHERE k.zalo_account_id = z.id) AS n,
                (SELECT COUNT(*) FROM conversations c WHERE c.zalo_account_id = z.id AND c.thread_type = 1 AND ${visibilitySql(u)}) AS g
         FROM zalo_accounts z
         WHERE z.unit_id = ? ${u.role === "admin" ? "" : "AND EXISTS (SELECT 1 FROM staff_zalo_access s WHERE s.user_id = ? AND s.zalo_account_id = z.id)"}
         ORDER BY z.display_name`.replaceAll(":uid", String(Number(u.id))),
      )
      .all(...(u.role === "admin" ? [u.unitId] : [u.unitId, u.id]))) as {
      id: number;
      display_name: string;
      avatar: string | null;
      status: string;
      contacts_synced_at: number | null;
      n: number;
      g: number;
    }[];
    return rows.map((r) => ({
      id: r.id,
      displayName: r.display_name,
      avatar: r.avatar,
      connected: manager.isConnected(r.id),
      status: r.status,
      syncedAt: r.contacts_synced_at,
      count: Number(r.n),
      groupCount: Number(r.g),
    }));
  });

  /**
   * Danh bạ của một số Zalo: bạn bè (cá nhân) và các nhóm số đó tham gia.
   * Lọc theo loại (all | user | group), tìm theo tên hoặc SĐT, lọc đã/chưa từng nhắn.
   * Nhóm chỉ gồm các nhóm người xem thấy được (như ở Tin nhắn).
   */
  app.get("/contacts", async (req) => {
    const u = me(req);
    const q = req.query as Record<string, string | undefined>;
    const accountId = intParam(q.accountId, "accountId");
    const { seePhone } = await accountAccess(u, accountId);
    const page = Math.max(1, Number(q.page) || 1);
    const kind = q.kind === "user" || q.kind === "group" ? q.kind : "all";
    const search = (q.q ?? "").trim();
    const params: Record<string, unknown> = { acc: accountId, uid: u.id };

    let userSearch = "";
    let groupSearch = "";
    if (search) {
      params.q = `%${search.replace(/[%_]/g, "")}%`;
      const digits = search.replace(/\D/g, "");
      // Người không được xem SĐT thì không được dò theo SĐT.
      if (seePhone && digits.length >= 3) {
        // So khớp cả dạng 84xxx và 0xxx
        params.d = `%${digits.replace(/^84/, "0")}%`;
        userSearch = "AND (k.name LIKE :q OR k.zalo_name LIKE :q OR regexp_replace(regexp_replace(COALESCE(k.phone, ''), '\\D', '', 'g'), '^84', '0') LIKE :d)";
      } else {
        userSearch = "AND (k.name LIKE :q OR k.zalo_name LIKE :q)";
      }
      groupSearch = "AND c.name LIKE :q";
    }
    const userPart = `SELECT 'user' AS kind, k.uid, k.name, k.zalo_name, k.avatar, k.phone, CAST(NULL AS integer) AS member_count,
        c.id AS conversation_id, c.last_message_at, (c.id IS NOT NULL) AS chatted
      FROM zalo_contacts k
      LEFT JOIN conversations c ON c.zalo_account_id = k.zalo_account_id AND c.thread_id = k.uid AND c.thread_type = 0
      WHERE k.zalo_account_id = :acc ${userSearch}`;
    const groupPart = `SELECT 'group' AS kind, c.thread_id AS uid, c.name, NULL AS zalo_name, c.avatar, NULL AS phone,
        CAST(CAST(g.data_json AS jsonb)->>'totalMember' AS integer) AS member_count,
        c.id AS conversation_id, c.last_message_at, (c.last_message_at IS NOT NULL) AS chatted
      FROM conversations c LEFT JOIN group_cache g ON g.conversation_id = c.id
      WHERE c.zalo_account_id = :acc AND c.thread_type = 1 AND ${visibilitySql(u)} ${groupSearch}`;
    const union = kind === "user" ? userPart : kind === "group" ? groupPart : `${userPart} UNION ALL ${groupPart}`;
    const filter = q.filter === "chatted" ? "WHERE x.chatted" : q.filter === "never" ? "WHERE NOT x.chatted" : "";
    const base = `FROM (${union}) x ${filter}`;

    const total = Number(((await db.prepare(`SELECT COUNT(*) AS n ${base}`).get(params)) as { n: number }).n);
    const rows = (await db
      .prepare(`SELECT x.* ${base} ORDER BY lower(x.name), x.kind, x.uid LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`)
      .all(params)) as (ContactRow & { kind: "user" | "group"; member_count: number | null; chatted: boolean })[];

    const items = [];
    for (const r of rows) {
      // Chỉ cho mở hội thoại người dùng thấy được (nhóm đã lọc theo quyền ở trên).
      let conversationId = r.conversation_id;
      if (r.kind === "user" && conversationId && u.role !== "admin" && !(await conversationPerms(db, u, conversationId)).visible) conversationId = null;
      items.push({
        kind: r.kind,
        uid: r.uid,
        name: seePhone ? r.name : maskPhones(r.name),
        zaloName: r.zalo_name && (seePhone ? r.zalo_name : maskPhones(r.zalo_name)),
        avatar: r.avatar,
        phone: seePhone ? r.phone : maskPhone(r.phone),
        memberCount: r.member_count,
        chatted: r.kind === "user" ? r.conversation_id !== null : !!r.chatted,
        conversationId,
        lastMessageAt: conversationId ? r.last_message_at : null,
      });
    }
    return { items, total, page, pageSize: PAGE_SIZE };
  });

  /**
   * Tìm trong danh bạ của mọi số Zalo người dùng được vào (dùng ở ô tìm khách của Tin nhắn):
   * chỉ trả người CHƯA có hội thoại mà người dùng thấy được, để mở hội thoại mới với họ.
   */
  app.get("/contacts/search", async (req) => {
    const u = me(req);
    const q = req.query as Record<string, string | undefined>;
    const search = (q.q ?? "").trim();
    if (search.length < 2) return [];
    const only = (q.accountIds ?? "")
      .split(",")
      .map((x) => Number(x))
      .filter((x) => Number.isInteger(x) && x > 0);
    const accounts = (await db
      .prepare(
        u.role === "admin"
          ? "SELECT id, display_name, 1 AS can_see_phone FROM zalo_accounts WHERE unit_id = ?"
          : "SELECT z.id, z.display_name, s.can_see_phone FROM staff_zalo_access s JOIN zalo_accounts z ON z.id = s.zalo_account_id WHERE s.user_id = ?",
      )
      .all(u.role === "admin" ? u.unitId : u.id)) as { id: number; display_name: string; can_see_phone: number }[];
    const out = [];
    for (const a of accounts.filter((x) => !only.length || only.includes(x.id))) {
      const seePhone = a.can_see_phone === 1;
      const digits = search.replace(/\D/g, "");
      const params: Record<string, unknown> = { acc: a.id, q: `%${search.replace(/[%_]/g, "")}%` };
      let cond = "(k.name LIKE :q OR k.zalo_name LIKE :q)";
      if (seePhone && digits.length >= 3) {
        params.d = `%${digits.replace(/^84/, "0")}%`;
        cond = "(k.name LIKE :q OR k.zalo_name LIKE :q OR regexp_replace(regexp_replace(COALESCE(k.phone, ''), '\\D', '', 'g'), '^84', '0') LIKE :d)";
      }
      const rows = (await db
        .prepare(
          `SELECT k.uid, k.name, k.avatar, k.phone, c.id AS conversation_id FROM zalo_contacts k
           LEFT JOIN conversations c ON c.zalo_account_id = k.zalo_account_id AND c.thread_id = k.uid AND c.thread_type = 0
           WHERE k.zalo_account_id = :acc AND ${cond} ORDER BY lower(k.name) LIMIT 10`,
        )
        .all(params)) as { uid: string; name: string; avatar: string | null; phone: string | null; conversation_id: number | null }[];
      for (const r of rows) {
        // Đã có hội thoại mà người dùng thấy → đã hiện ở danh sách Tin nhắn, không lặp lại
        if (r.conversation_id && (u.role === "admin" || (await conversationPerms(db, u, r.conversation_id)).visible)) continue;
        out.push({
          zaloAccountId: a.id,
          accountName: a.display_name,
          uid: r.uid,
          name: seePhone ? r.name : maskPhones(r.name),
          avatar: r.avatar,
          phone: seePhone ? r.phone : maskPhone(r.phone),
          /** Đã có hội thoại do người khác phụ trách */
          taken: r.conversation_id !== null,
        });
      }
    }
    return out.slice(0, 20);
  });

  /** Đồng bộ danh bạ của một số Zalo từ Zalo về (thay toàn bộ). */
  app.post("/contacts/sync", async (req) => {
    const u = me(req);
    const accountId = intParam((req.body as { accountId?: unknown } | undefined)?.accountId, "accountId");
    const { acc } = await accountAccess(u, accountId);
    const session = manager.getSession(accountId);
    if (!session || !manager.isConnected(accountId)) throw bad("Số Zalo này đang mất kết nối. Kết nối lại rồi đồng bộ.");
    if (!session.listContacts) throw bad("Không lấy được danh bạ với kiểu kết nối Zalo hiện tại");
    if (acc.contacts_synced_at && now() - acc.contacts_synced_at < SYNC_COOLDOWN_MS) {
      throw new HttpError(429, "Vừa đồng bộ xong, thử lại sau 1 phút", "SYNC_COOLDOWN");
    }
    let list;
    try {
      list = await session.listContacts();
    } catch (e) {
      console.warn("[contacts] lỗi lấy danh bạ", accountId, e);
      throw bad("Zalo không trả danh bạ, thử lại sau ít phút");
    }
    const t = now();
    await tx(db, async () => {
      await db.prepare("DELETE FROM zalo_contacts WHERE zalo_account_id = ?").run(accountId);
      const ins = db.prepare(
        "INSERT INTO zalo_contacts (zalo_account_id, uid, name, zalo_name, avatar, phone, gender, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
      );
      for (const c of list) await ins.run(accountId, c.uid, c.name.slice(0, 200), c.zaloName, c.avatar, c.phone, c.gender, t);
      await db.prepare("UPDATE zalo_accounts SET contacts_synced_at = ? WHERE id = ?").run(t, accountId);
    });
    // Quản trị viên: đồng bộ luôn danh sách nhóm của số này.
    let groupsTotal: number | null = null;
    if (u.role === "admin" && session.groups) {
      try {
        groupsTotal = (await groups.sync(accountId, u.id)).total;
      } catch (e) {
        console.warn("[contacts] lỗi đồng bộ nhóm", accountId, e);
      }
    }
    return { count: list.length, groups: groupsTotal, syncedAt: t };
  });

  /**
   * Mở hội thoại với một người trong danh bạ (tạo mới nếu chưa từng nhắn).
   * Nhân viên: cần quyền gửi tin; hội thoại mới tạo được giao cho chính người mở.
   */
  app.post("/contacts/chat", async (req) => {
    const u = me(req);
    const b = (req.body ?? {}) as { accountId?: unknown; uid?: unknown };
    const accountId = intParam(b.accountId, "accountId");
    if (typeof b.uid !== "string" || !b.uid) throw bad('Thiếu "uid"');
    const { canSend } = await accountAccess(u, accountId);
    const c = (await db.prepare("SELECT * FROM zalo_contacts WHERE zalo_account_id = ? AND uid = ?").get(accountId, b.uid)) as ContactRow | undefined;
    if (!c) throw notFound("Không có người này trong danh bạ");

    const existing = (await db.prepare("SELECT id FROM conversations WHERE zalo_account_id = ? AND thread_id = ? AND thread_type = 0").get(accountId, c.uid)) as
      | { id: number }
      | undefined;
    if (existing) {
      if ((await conversationPerms(db, u, existing.id)).visible) return { conversationId: existing.id };
      if (u.role !== "admin") {
        const others = (await db.prepare("SELECT COUNT(*) AS n FROM conversation_assignees WHERE conversation_id = ?").get(existing.id)) as { n: number };
        if (Number(others.n) > 0) throw forbidden("Khách này đang do nhân viên khác phụ trách");
      }
    }
    if (!canSend) throw forbidden("Bạn chỉ có quyền xem trên số Zalo này, không nhắn tin được");

    const r = existing ? { id: existing.id, created: false } : await manager.ensureContactConversation(accountId, c);
    // Nhân viên chủ động nhắn khách chưa có ai phụ trách → nhận khách luôn để thấy hội thoại.
    if (u.role !== "admin" && !(await conversationPerms(db, u, r.id)).visible) {
      const t = now();
      await tx(db, async () => {
        await db.prepare("INSERT OR IGNORE INTO conversation_assignees (conversation_id, user_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)").run(r.id, u.id, u.id, t);
        await db.prepare("INSERT INTO assignment_log (conversation_id, user_id, action, actor_id, reason, at) VALUES (?, ?, 'assign', ?, 'contact', ?)").run(r.id, u.id, u.id, t);
      });
    }
    await manager.broadcastConversation(r.id);
    return { conversationId: r.id };
  });
}

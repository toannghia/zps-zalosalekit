import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { hashPassword } from "../crypto.ts";
import { now, tx } from "../db.ts";
import { bad, body, bool, intParam, notFound, requireAdmin, str } from "../http.ts";

type AccessInput = {
  zaloAccountId: number;
  canViewUnassigned: boolean;
  canSend: boolean;
  canSeePhone: boolean;
  canAssign: boolean;
  canManageGroups: boolean;
  canRedeemVouchers: boolean;
};

export async function staffRoutes(app: FastifyInstance, deps: AppDeps) {
  const { db, manager } = deps;

  const listAccess = (userId: number) =>
    (
      db.prepare("SELECT * FROM staff_zalo_access WHERE user_id = ? ORDER BY zalo_account_id").all(userId) as {
        zalo_account_id: number;
        can_view_unassigned: number;
        can_send: number;
        can_see_phone: number;
        can_assign: number;
        can_manage_groups: number;
        can_redeem_vouchers: number;
      }[]
    ).map((a) => ({
      zaloAccountId: a.zalo_account_id,
      canViewUnassigned: !!a.can_view_unassigned,
      canSend: !!a.can_send,
      canSeePhone: !!a.can_see_phone,
      canAssign: !!a.can_assign,
      canManageGroups: !!a.can_manage_groups,
      canRedeemVouchers: !!a.can_redeem_vouchers,
    }));

  const staffView = (u: { id: number; username: string; display_name: string; role: string; active: number; created_at: number }) => ({
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    role: u.role,
    active: !!u.active,
    createdAt: u.created_at,
    access: listAccess(u.id),
    assignedCount: (
      db.prepare("SELECT COUNT(*) AS n FROM conversation_assignees WHERE user_id = ?").get(u.id) as { n: number }
    ).n,
  });

  const getUser = (id: number) => {
    const u = db.prepare("SELECT id, username, display_name, role, active, created_at FROM users WHERE id = ?").get(id) as
      | { id: number; username: string; display_name: string; role: "admin" | "staff"; active: number; created_at: number }
      | undefined;
    if (!u) throw notFound("Không tìm thấy nhân viên");
    return u;
  };

  /** Danh sách người dùng rút gọn (cho admin chọn người nhận bàn giao). */
  app.get("/users", async (req) => {
    requireAdmin(req);
    return (db.prepare("SELECT id, display_name, role, active FROM users ORDER BY display_name").all() as {
      id: number;
      display_name: string;
      role: string;
      active: number;
    }[]).map((u) => ({ id: u.id, name: u.display_name, role: u.role, active: !!u.active }));
  });

  app.get("/staff", async (req) => {
    requireAdmin(req);
    const rows = db.prepare("SELECT id, username, display_name, role, active, created_at FROM users ORDER BY role, display_name").all() as Parameters<
      typeof staffView
    >[0][];
    return rows.map(staffView);
  });

  app.post("/staff", async (req) => {
    requireAdmin(req);
    const b = body(req);
    const username = str(b, "username", { min: 3, max: 64 });
    if (!/^[a-zA-Z0-9._-]+$/.test(username)) throw bad("Tên đăng nhập chỉ gồm chữ, số, dấu chấm, gạch dưới, gạch ngang");
    const displayName = str(b, "displayName", { min: 1, max: 100 });
    const password = str(b, "password", { min: 8, max: 200 });
    const role = (str(b, "role", { optional: true }) || "staff") as "admin" | "staff";
    if (role !== "admin" && role !== "staff") throw bad("Vai trò không hợp lệ");
    const exists = db.prepare("SELECT 1 FROM users WHERE username = ?").get(username);
    if (exists) throw bad("Tên đăng nhập đã tồn tại");
    const r = db
      .prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id")
      .get(username, displayName, hashPassword(password), role, now()) as { id: number };
    return staffView(getUser(r.id));
  });

  app.patch("/staff/:id", async (req) => {
    const admin = requireAdmin(req);
    const id = intParam((req.params as { id: string }).id);
    const u = getUser(id);
    const b = body(req);
    let revoke = false;

    if (b.displayName !== undefined) {
      db.prepare("UPDATE users SET display_name = ? WHERE id = ?").run(str(b, "displayName", { min: 1, max: 100 }), id);
    }
    if (b.active !== undefined) {
      const active = bool(b, "active");
      if (!active && id === admin.id) throw bad("Không thể tự khoá tài khoản của chính mình");
      db.prepare("UPDATE users SET active = ?, token_version = token_version + ? WHERE id = ?").run(active ? 1 : 0, active ? 0 : 1, id);
      revoke ||= !active;
    }
    if (b.role !== undefined) {
      const role = str(b, "role");
      if (role !== "admin" && role !== "staff") throw bad("Vai trò không hợp lệ");
      if (id === admin.id && role !== "admin") throw bad("Không thể tự hạ quyền của chính mình");
      db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, id);
      revoke ||= role !== u.role;
    }
    if (b.password !== undefined) {
      db.prepare("UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?").run(
        hashPassword(str(b, "password", { min: 8, max: 200 })),
        id,
      );
      revoke = true;
    }
    if (revoke) deps.revokeRealtime(id);
    return staffView(getUser(id));
  });

  /** Thay toàn bộ quyền theo số Zalo của một nhân viên. */
  app.put("/staff/:id/access", async (req) => {
    requireAdmin(req);
    const id = intParam((req.params as { id: string }).id);
    getUser(id);
    const list = body(req).accounts;
    if (!Array.isArray(list)) throw bad('"accounts" phải là mảng');
    const items: AccessInput[] = list.map((raw) => {
      const a = (raw ?? {}) as Record<string, unknown>;
      return {
        zaloAccountId: intParam(a.zaloAccountId, "zaloAccountId"),
        canViewUnassigned: bool(a, "canViewUnassigned"),
        canSend: bool(a, "canSend", true),
        canSeePhone: bool(a, "canSeePhone"),
        canAssign: bool(a, "canAssign"),
        canManageGroups: bool(a, "canManageGroups"),
        canRedeemVouchers: bool(a, "canRedeemVouchers"),
      };
    });
    for (const it of items) {
      if (!db.prepare("SELECT 1 FROM zalo_accounts WHERE id = ?").get(it.zaloAccountId)) throw bad(`Không có số Zalo #${it.zaloAccountId}`);
    }

    tx(db, () => {
      db.prepare("DELETE FROM staff_zalo_access WHERE user_id = ?").run(id);
      const ins = db.prepare(
        "INSERT INTO staff_zalo_access (user_id, zalo_account_id, can_view_unassigned, can_send, can_see_phone, can_assign, can_manage_groups, can_redeem_vouchers) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      );
      for (const it of items) ins.run(id, it.zaloAccountId, +it.canViewUnassigned, +it.canSend, +it.canSeePhone, +it.canAssign, +it.canManageGroups, +it.canRedeemVouchers);
    });
    // Quyền thay đổi → ngắt realtime để client kết nối lại và tải lại danh sách theo quyền mới.
    deps.revokeRealtime(id);
    return staffView(getUser(id));
  });

  /** Bàn giao: chuyển mọi khách đang phụ trách của nhân viên này sang người khác. */
  app.post("/staff/:id/handover", async (req) => {
    const admin = requireAdmin(req);
    const fromId = intParam((req.params as { id: string }).id);
    getUser(fromId);
    const b = body(req);
    const toId = intParam(b.toUserId, "toUserId");
    if (toId === fromId) throw bad("Người nhận phải khác người bàn giao");
    const to = getUser(toId);
    if (!to.active) throw bad("Người nhận đang bị khoá");
    const accountFilter = b.zaloAccountId === undefined || b.zaloAccountId === null ? null : intParam(b.zaloAccountId, "zaloAccountId");

    const convs = db
      .prepare(
        `SELECT c.id, c.zalo_account_id FROM conversation_assignees a JOIN conversations c ON c.id = a.conversation_id
         WHERE a.user_id = ? ${accountFilter ? "AND c.zalo_account_id = ?" : ""}`,
      )
      .all(...(accountFilter ? [fromId, accountFilter] : [fromId])) as { id: number; zalo_account_id: number }[];

    // Người nhận (nếu là nhân viên) phải có quyền vào các số Zalo liên quan.
    if (to.role === "staff") {
      const missing = [...new Set(convs.map((c) => c.zalo_account_id))].filter(
        (acc) => !db.prepare("SELECT 1 FROM staff_zalo_access WHERE user_id = ? AND zalo_account_id = ?").get(toId, acc),
      );
      if (missing.length) {
        const names = missing.map(
          (acc) => (db.prepare("SELECT display_name FROM zalo_accounts WHERE id = ?").get(acc) as { display_name: string }).display_name,
        );
        throw bad(`Người nhận chưa được cấp quyền vào số Zalo: ${names.join(", ")}`);
      }
    }

    const before = new Map(convs.map((c) => [c.id, manager.audience(c.id)]));
    const t = now();
    tx(db, () => {
      for (const c of convs) {
        db.prepare("DELETE FROM conversation_assignees WHERE conversation_id = ? AND user_id = ?").run(c.id, fromId);
        db.prepare(
          "INSERT OR IGNORE INTO conversation_assignees (conversation_id, user_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)",
        ).run(c.id, toId, admin.id, t);
        db.prepare("INSERT INTO assignment_log (conversation_id, user_id, action, actor_id, reason, at) VALUES (?, ?, 'unassign', ?, 'handover', ?)").run(
          c.id,
          fromId,
          admin.id,
          t,
        );
        db.prepare("INSERT INTO assignment_log (conversation_id, user_id, action, actor_id, reason, at) VALUES (?, ?, 'assign', ?, 'handover', ?)").run(
          c.id,
          toId,
          admin.id,
          t,
        );
      }
    });
    for (const c of convs) manager.broadcastConversation(c.id, before.get(c.id));
    return { moved: convs.length };
  });
}

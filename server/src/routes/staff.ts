import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { hashPassword } from "../crypto.ts";
import { now, tx } from "../db.ts";
import { accessValues, accessView, syncAccess, type AccessRowDb } from "../access.ts";
import { bad, body, bool, intParam, notFound, requireAdmin, str } from "../http.ts";
import { parseAccessList } from "./departments.ts";

type UserRow = {
  id: number;
  username: string;
  display_name: string;
  role: "admin" | "staff";
  active: number;
  created_at: number;
  phone: string | null;
  email: string | null;
  note: string | null;
};

/** Trường thông tin liên hệ (tuỳ chọn): chuỗi rỗng = xoá. */
export function contactFields(b: Record<string, unknown>) {
  const out: { phone?: string | null; email?: string | null; note?: string | null } = {};
  if (b.phone !== undefined && b.phone !== null) {
    const v = str(b, "phone", { max: 20, optional: true }).replace(/[\s.-]/g, "");
    if (v && !/^\+?[0-9]{8,15}$/.test(v)) throw bad("Số điện thoại không hợp lệ");
    out.phone = v || null;
  } else if (b.phone === null) out.phone = null;
  if (b.email !== undefined && b.email !== null) {
    const v = str(b, "email", { max: 200, optional: true });
    if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw bad("Email không hợp lệ");
    out.email = v || null;
  } else if (b.email === null) out.email = null;
  if (b.note !== undefined && b.note !== null) out.note = str(b, "note", { max: 500, optional: true }) || null;
  else if (b.note === null) out.note = null;
  return out;
}

function checkUsername(username: string) {
  if (!/^[a-zA-Z0-9._-]+$/.test(username)) throw bad("Tên đăng nhập chỉ gồm chữ, số, dấu chấm, gạch dưới, gạch ngang");
}

export async function staffRoutes(app: FastifyInstance, deps: AppDeps) {
  const { db, manager } = deps;

  const listAccess = async (table: "staff_zalo_access" | "staff_direct_access", userId: number) =>
    ((await db.prepare(`SELECT * FROM ${table} WHERE user_id = ? ORDER BY zalo_account_id`).all(userId)) as AccessRowDb[]).map(accessView);

  const staffView = async (u: UserRow) => ({
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    role: u.role,
    active: !!u.active,
    createdAt: u.created_at,
    phone: u.phone,
    email: u.email,
    note: u.note,
    /** Quyền có hiệu lực (riêng + phòng ban). */
    access: await listAccess("staff_zalo_access", u.id),
    /** Quyền cấp riêng cho người này. */
    directAccess: await listAccess("staff_direct_access", u.id),
    departments: (await db
      .prepare("SELECT d.id, d.name FROM department_members m JOIN departments d ON d.id = m.department_id WHERE m.user_id = ? ORDER BY d.name")
      .all(u.id)) as { id: number; name: string }[],
    assignedCount: (
      (await db.prepare("SELECT COUNT(*) AS n FROM conversation_assignees WHERE user_id = ?").get(u.id)) as { n: number }
    ).n,
  });

  // Mọi truy vấn lọc theo đơn vị của admin đang thao tác (ngoài RLS).
  const getUser = async (unitId: number, id: number) => {
    const u = (await db.prepare("SELECT id, username, display_name, role, active, created_at, phone, email, note FROM users WHERE id = ? AND unit_id = ?").get(id, unitId)) as
      | UserRow
      | undefined;
    if (!u) throw notFound("Không tìm thấy nhân viên");
    return u;
  };

  /** Danh sách người dùng rút gọn (cho admin chọn người nhận bàn giao). */
  app.get("/users", async (req) => {
    const admin = requireAdmin(req);
    return ((await db.prepare("SELECT id, display_name, role, active FROM users WHERE unit_id = ? ORDER BY display_name").all(admin.unitId)) as {
      id: number;
      display_name: string;
      role: string;
      active: number;
    }[]).map((u) => ({ id: u.id, name: u.display_name, role: u.role, active: !!u.active }));
  });

  app.get("/staff", async (req) => {
    const admin = requireAdmin(req);
    const rows = (await db
      .prepare("SELECT id, username, display_name, role, active, created_at, phone, email, note FROM users WHERE unit_id = ? ORDER BY role, display_name")
      .all(admin.unitId)) as Parameters<typeof staffView>[0][];
    return Promise.all(rows.map(staffView));
  });

  app.post("/staff", async (req) => {
    const admin = requireAdmin(req);
    const b = body(req);
    const username = str(b, "username", { min: 3, max: 64 });
    checkUsername(username);
    const info = contactFields(b);
    const displayName = str(b, "displayName", { min: 1, max: 100 });
    const password = str(b, "password", { min: 8, max: 200 });
    const role = (str(b, "role", { optional: true }) || "staff") as "admin" | "staff";
    if (role !== "admin" && role !== "staff") throw bad("Vai trò không hợp lệ");
    // Tên đăng nhập duy nhất trong đơn vị (không phân biệt hoa thường)
    const exists = await db.prepare("SELECT 1 FROM users WHERE unit_id = ? AND lower(username) = lower(?)").get(admin.unitId, username);
    if (exists) throw bad("Tên đăng nhập đã tồn tại");
    const r = (await db
      .prepare("INSERT INTO users (unit_id, username, display_name, password_hash, role, created_at, phone, email, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id")
      .get(admin.unitId, username, displayName, hashPassword(password), role, now(), info.phone ?? null, info.email ?? null, info.note ?? null)) as { id: number };
    return staffView(await getUser(admin.unitId, r.id));
  });

  app.patch("/staff/:id", async (req) => {
    const admin = requireAdmin(req);
    const id = intParam((req.params as { id: string }).id);
    const u = await getUser(admin.unitId, id);
    const b = body(req);
    let revoke = false;

    if (b.displayName !== undefined) {
      await db.prepare("UPDATE users SET display_name = ? WHERE id = ?").run(str(b, "displayName", { min: 1, max: 100 }), id);
    }
    if (b.username !== undefined) {
      const username = str(b, "username", { min: 3, max: 64 });
      checkUsername(username);
      if (username.toLowerCase() !== u.username.toLowerCase()) {
        const exists = await db.prepare("SELECT 1 FROM users WHERE unit_id = ? AND lower(username) = lower(?) AND id <> ?").get(admin.unitId, username, id);
        if (exists) throw bad("Tên đăng nhập đã tồn tại");
      }
      await db.prepare("UPDATE users SET username = ? WHERE id = ?").run(username, id);
    }
    for (const [col, v] of Object.entries(contactFields(b))) {
      await db.prepare(`UPDATE users SET ${col} = ? WHERE id = ?`).run(v, id);
    }
    if (b.active !== undefined) {
      const active = bool(b, "active");
      if (!active && id === admin.id) throw bad("Không thể tự khoá tài khoản của chính mình");
      await db.prepare("UPDATE users SET active = ?, token_version = token_version + ? WHERE id = ?").run(active ? 1 : 0, active ? 0 : 1, id);
      revoke ||= !active;
    }
    if (b.role !== undefined) {
      const role = str(b, "role");
      if (role !== "admin" && role !== "staff") throw bad("Vai trò không hợp lệ");
      if (id === admin.id && role !== "admin") throw bad("Không thể tự hạ quyền của chính mình");
      await db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, id);
      revoke ||= role !== u.role;
    }
    if (b.password !== undefined) {
      await db.prepare("UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?").run(
        hashPassword(str(b, "password", { min: 8, max: 200 })),
        id,
      );
      revoke = true;
    }
    if (revoke) deps.revokeRealtime(id);
    return staffView(await getUser(admin.unitId, id));
  });

  /**
   * Xoá hẳn nhân viên. Chỉ được khi người này chưa có lịch sử làm việc (chưa nhắn tin, phân công, tạo dữ liệu...);
   * còn lịch sử thì phải KHOÁ để giữ lại dấu vết. Khách đang phụ trách phải bàn giao trước.
   */
  app.delete("/staff/:id", async (req) => {
    const admin = requireAdmin(req);
    const id = intParam((req.params as { id: string }).id);
    await getUser(admin.unitId, id);
    if (id === admin.id) throw bad("Không thể tự xoá tài khoản của chính mình");
    const assigned = (await db.prepare("SELECT COUNT(*) AS n FROM conversation_assignees WHERE user_id = ?").get(id)) as { n: number };
    if (Number(assigned.n) > 0) throw bad("Nhân viên còn đang phụ trách khách. Bàn giao khách trước khi xoá.");
    try {
      await tx(db, async () => {
        await db.prepare("DELETE FROM users WHERE id = ?").run(id);
      });
    } catch (e) {
      if ((e as { code?: string }).code === "23503") {
        throw bad("Nhân viên đã có lịch sử làm việc (tin đã gửi, thao tác, dữ liệu đã tạo...) nên không xoá được. Hãy dùng Khoá để chặn đăng nhập mà vẫn giữ lịch sử.");
      }
      throw e;
    }
    deps.revokeRealtime(id);
    return { ok: true };
  });

  /** Thay toàn bộ quyền RIÊNG theo số Zalo của một nhân viên (quyền phòng ban vẫn cộng thêm). */
  app.put("/staff/:id/access", async (req) => {
    const admin = requireAdmin(req);
    const id = intParam((req.params as { id: string }).id);
    await getUser(admin.unitId, id);
    const list = body(req).accounts;
    if (!Array.isArray(list)) throw bad('"accounts" phải là mảng');
    const items = await parseAccessList(db, admin.unitId, list);
    await tx(db, async () => {
      await db.prepare("DELETE FROM staff_direct_access WHERE user_id = ?").run(id);
      const ins = db.prepare(
        "INSERT INTO staff_direct_access (user_id, zalo_account_id, can_view_unassigned, can_send, can_see_phone, can_assign, can_manage_groups, can_redeem_vouchers) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      );
      for (const it of items) await ins.run(id, ...accessValues(it));
      await syncAccess(db, [id]);
    });
    // Quyền thay đổi → ngắt realtime để client kết nối lại và tải lại danh sách theo quyền mới.
    deps.revokeRealtime(id);
    return staffView(await getUser(admin.unitId, id));
  });

  /** Đặt danh sách phòng ban của một nhân viên. */
  app.put("/staff/:id/departments", async (req) => {
    const admin = requireAdmin(req);
    const id = intParam((req.params as { id: string }).id);
    await getUser(admin.unitId, id);
    const list = body(req).departmentIds;
    if (!Array.isArray(list)) throw bad('"departmentIds" phải là mảng');
    const ids = [...new Set(list.map((x) => intParam(x, "departmentIds")))];
    for (const d of ids) {
      if (!(await db.prepare("SELECT 1 FROM departments WHERE id = ? AND unit_id = ?").get(d, admin.unitId))) throw bad(`Không có phòng ban #${d}`);
    }
    await tx(db, async () => {
      await db.prepare("DELETE FROM department_members WHERE user_id = ?").run(id);
      for (const d of ids) await db.prepare("INSERT INTO department_members (department_id, user_id) VALUES (?, ?)").run(d, id);
      await syncAccess(db, [id]);
    });
    deps.revokeRealtime(id);
    return staffView(await getUser(admin.unitId, id));
  });

  /** Bàn giao: chuyển mọi khách đang phụ trách của nhân viên này sang người khác. */
  app.post("/staff/:id/handover", async (req) => {
    const admin = requireAdmin(req);
    const fromId = intParam((req.params as { id: string }).id);
    await getUser(admin.unitId, fromId);
    const b = body(req);
    const toId = intParam(b.toUserId, "toUserId");
    if (toId === fromId) throw bad("Người nhận phải khác người bàn giao");
    const to = await getUser(admin.unitId, toId);
    if (!to.active) throw bad("Người nhận đang bị khoá");
    const accountFilter = b.zaloAccountId === undefined || b.zaloAccountId === null ? null : intParam(b.zaloAccountId, "zaloAccountId");

    const convs = (await db
      .prepare(
        `SELECT c.id, c.zalo_account_id FROM conversation_assignees a JOIN conversations c ON c.id = a.conversation_id
         WHERE a.user_id = ? ${accountFilter ? "AND c.zalo_account_id = ?" : ""}`,
      )
      .all(...(accountFilter ? [fromId, accountFilter] : [fromId]))) as { id: number; zalo_account_id: number }[];

    // Người nhận (nếu là nhân viên) phải có quyền vào các số Zalo liên quan.
    if (to.role === "staff") {
      const missing: number[] = [];
      for (const acc of new Set(convs.map((c) => c.zalo_account_id))) {
        if (!(await db.prepare("SELECT 1 FROM staff_zalo_access WHERE user_id = ? AND zalo_account_id = ?").get(toId, acc))) missing.push(acc);
      }
      if (missing.length) {
        const names: string[] = [];
        for (const acc of missing)
          names.push(((await db.prepare("SELECT display_name FROM zalo_accounts WHERE id = ?").get(acc)) as { display_name: string }).display_name);
        throw bad(`Người nhận chưa được cấp quyền vào số Zalo: ${names.join(", ")}`);
      }
    }

    const before = new Map<number, number[]>();
    for (const c of convs) before.set(c.id, await manager.audience(c.id));
    const t = now();
    await tx(db, async () => {
      for (const c of convs) {
        await db.prepare("DELETE FROM conversation_assignees WHERE conversation_id = ? AND user_id = ?").run(c.id, fromId);
        await db.prepare(
          "INSERT OR IGNORE INTO conversation_assignees (conversation_id, user_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)",
        ).run(c.id, toId, admin.id, t);
        await db.prepare("INSERT INTO assignment_log (conversation_id, user_id, action, actor_id, reason, at) VALUES (?, ?, 'unassign', ?, 'handover', ?)").run(
          c.id,
          fromId,
          admin.id,
          t,
        );
        await db.prepare("INSERT INTO assignment_log (conversation_id, user_id, action, actor_id, reason, at) VALUES (?, ?, 'assign', ?, 'handover', ?)").run(
          c.id,
          toId,
          admin.id,
          t,
        );
      }
    });
    for (const c of convs) await manager.broadcastConversation(c.id, before.get(c.id));

    return { moved: convs.length };
  });
}

import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { hashPassword } from "../crypto.ts";
import { now, tx } from "../db.ts";
import { accessValues, accessView, syncAccess, type AccessRowDb } from "../access.ts";
import { bad, body, bool, forbidden, hasPerm, intParam, me, notFound, requirePerm, str, type AuthedUser } from "../http.ts";
import { cleanPermissions } from "../appPermissions.ts";
import { parseAccessList } from "./departments.ts";
import { recordLoginEvent } from "../loginEvents.ts";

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
  position_id: number | null;
  last_login_at: number | null;
  staff_code: string | null;
};

const USER_COLS = "id, username, display_name, role, active, created_at, phone, email, note, position_id, last_login_at, staff_code";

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

/**
 * Mã nhân viên trong body: chuỗi = đặt, rỗng/null = bỏ mã, không có = giữ nguyên.
 * Chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới, gạch ngang (tối đa 32 ký tự); lưu nguyên dạng nhập.
 */
export function staffCodeInput(b: Record<string, unknown>): string | null | undefined {
  if (b.staffCode === undefined) return undefined;
  if (b.staffCode === null) return null;
  const v = str(b, "staffCode", { max: 32, optional: true });
  if (!v) return null;
  if (!/^[a-zA-Z0-9._-]+$/.test(v)) throw bad("Mã nhân viên chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới, gạch ngang");
  return v;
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
    staffCode: u.staff_code,
    displayName: u.display_name,
    role: u.role,
    active: !!u.active,
    createdAt: u.created_at,
    phone: u.phone,
    email: u.email,
    note: u.note,
    position: u.position_id
      ? (((await db.prepare("SELECT id, name FROM positions WHERE id = ?").get(u.position_id)) as { id: number; name: string } | undefined) ?? null)
      : null,
    lastLoginAt: u.last_login_at,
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
    const u = (await db.prepare(`SELECT ${USER_COLS} FROM users WHERE id = ? AND unit_id = ?`).get(id, unitId)) as
      | UserRow
      | undefined;
    if (!u) throw notFound("Không tìm thấy nhân viên");
    return u;
  };

  /**
   * Chốt chặn cho người quản lý nhân viên KHÔNG phải quản trị viên (có quyền STAFF_MANAGE qua chức vụ):
   * không thao tác lên tài khoản quản trị viên, không tự đổi chức vụ / phòng ban / quyền của chính mình,
   * chỉ gán được chức vụ có quyền nằm trong quyền mình đang có. Quản trị viên không bị giới hạn.
   */
  const guardTarget = (actor: AuthedUser, target: { id: number; role: string }, opts: { notSelf?: boolean } = {}) => {
    if (actor.role === "admin") return;
    if (target.role === "admin") throw forbidden("Chỉ quản trị viên mới thao tác được với tài khoản quản trị viên");
    if (opts.notSelf && target.id === actor.id) throw forbidden("Bạn không thể tự thay đổi quyền, chức vụ hoặc phòng ban của chính mình");
  };
  const guardPosition = async (actor: AuthedUser, positionId: number | null | undefined) => {
    if (actor.role === "admin" || !positionId) return;
    const row = (await db.prepare("SELECT permissions FROM positions WHERE id = ?").get(positionId)) as { permissions: string[] } | undefined;
    const extra = cleanPermissions(row?.permissions).filter((p) => !actor.perms.includes(p));
    if (extra.length) throw forbidden("Chức vụ này có quyền mà bạn không có, chỉ quản trị viên mới gán được");
  };

  /** positionId trong body: số = gán, null/"" = bỏ chức vụ, không có = giữ nguyên. */
  const positionInput = async (unitId: number, b: Record<string, unknown>): Promise<number | null | undefined> => {
    if (b.positionId === undefined) return undefined;
    if (b.positionId === null || b.positionId === "") return null;
    const pid = intParam(b.positionId, "positionId");
    if (!(await db.prepare("SELECT 1 FROM positions WHERE id = ? AND unit_id = ?").get(pid, unitId))) throw bad("Không có chức vụ này");
    return pid;
  };

  /** Mã nhân viên không trùng trong đơn vị (không phân biệt hoa thường). */
  const checkStaffCode = async (unitId: number, code: string | null | undefined, exceptId = 0) => {
    if (!code) return;
    if (await db.prepare("SELECT 1 FROM users WHERE unit_id = ? AND lower(staff_code) = lower(?) AND id <> ?").get(unitId, code, exceptId)) {
      throw bad(`Mã nhân viên “${code}” đã được dùng cho người khác`);
    }
  };

  /** Danh sách người dùng rút gọn (cho admin chọn người nhận bàn giao). */
  app.get("/users", async (req) => {
    const admin = requirePerm(req, "STAFF_MANAGE");
    return ((await db.prepare("SELECT id, display_name, role, active, staff_code FROM users WHERE unit_id = ? ORDER BY display_name").all(admin.unitId)) as {
      id: number;
      display_name: string;
      role: string;
      active: number;
      staff_code: string | null;
    }[]).map((u) => ({ id: u.id, name: u.display_name, role: u.role, active: !!u.active, staffCode: u.staff_code }));
  });

  app.get("/staff", async (req) => {
    const admin = requirePerm(req, "STAFF_MANAGE");
    const rows = (await db
      .prepare(`SELECT ${USER_COLS} FROM users WHERE unit_id = ? ORDER BY role, display_name`)
      .all(admin.unitId)) as Parameters<typeof staffView>[0][];
    return Promise.all(rows.map(staffView));
  });

  app.post("/staff", async (req) => {
    const admin = requirePerm(req, "STAFF_MANAGE");
    const b = body(req);
    const username = str(b, "username", { min: 3, max: 64 });
    checkUsername(username);
    const info = contactFields(b);
    const displayName = str(b, "displayName", { min: 1, max: 100 });
    const password = str(b, "password", { min: 8, max: 200 });
    const role = (str(b, "role", { optional: true }) || "staff") as "admin" | "staff";
    if (role !== "admin" && role !== "staff") throw bad("Vai trò không hợp lệ");
    if (role === "admin" && admin.role !== "admin") throw forbidden("Chỉ quản trị viên mới tạo được tài khoản quản trị viên");
    // Tên đăng nhập duy nhất trong đơn vị (không phân biệt hoa thường)
    const exists = await db.prepare("SELECT 1 FROM users WHERE unit_id = ? AND lower(username) = lower(?)").get(admin.unitId, username);
    if (exists) throw bad("Tên đăng nhập đã tồn tại");
    const positionId = (await positionInput(admin.unitId, b)) ?? null;
    await guardPosition(admin, positionId);
    const staffCode = staffCodeInput(b) ?? null;
    await checkStaffCode(admin.unitId, staffCode);
    const r = (await db
      .prepare(
        "INSERT INTO users (unit_id, username, display_name, password_hash, role, created_at, phone, email, note, position_id, staff_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
      )
      .get(admin.unitId, username, displayName, hashPassword(password), role, now(), info.phone ?? null, info.email ?? null, info.note ?? null, positionId, staffCode)) as { id: number };
    return staffView(await getUser(admin.unitId, r.id));
  });

  app.patch("/staff/:id", async (req) => {
    const admin = requirePerm(req, "STAFF_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    const u = await getUser(admin.unitId, id);
    const b = body(req);
    let revoke = false;
    guardTarget(admin, u);
    if (b.role !== undefined && admin.role !== "admin" && b.role !== u.role) throw forbidden("Chỉ quản trị viên mới đổi được loại tài khoản");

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
    const staffCode = staffCodeInput(b);
    if (staffCode !== undefined) {
      await checkStaffCode(admin.unitId, staffCode, id);
      await db.prepare("UPDATE users SET staff_code = ? WHERE id = ?").run(staffCode, id);
    }
    for (const [col, v] of Object.entries(contactFields(b))) {
      await db.prepare(`UPDATE users SET ${col} = ? WHERE id = ?`).run(v, id);
    }
    const positionId = await positionInput(admin.unitId, b);
    if (positionId !== undefined && positionId !== u.position_id) {
      guardTarget(admin, u, { notSelf: true });
      await guardPosition(admin, positionId);
      await guardPosition(admin, u.position_id);
      revoke = true;
    }
    if (positionId !== undefined) await db.prepare("UPDATE users SET position_id = ? WHERE id = ?").run(positionId, id);
    if (b.active !== undefined) {
      const active = bool(b, "active");
      if (!active && id === admin.id) throw bad("Không thể tự khoá tài khoản của chính mình");
      await db.prepare("UPDATE users SET active = ?, token_version = token_version + ? WHERE id = ?").run(active ? 1 : 0, active ? 0 : 1, id);
      if (active !== !!u.active) await recordLoginEvent(db, id, active ? "unlocked" : "locked", { req, actorId: admin.id });
      revoke ||= !active;
    }
    if (b.role !== undefined) {
      const role = str(b, "role");
      if (role !== "admin" && role !== "staff") throw bad("Vai trò không hợp lệ");
      if (id === admin.id && role !== "admin") throw bad("Không thể tự hạ quyền của chính mình");
      await db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, id);
      if (role !== u.role) await recordLoginEvent(db, id, "role_changed", { req, actorId: admin.id, detail: role });
      revoke ||= role !== u.role;
    }
    if (b.password !== undefined) {
      await db.prepare("UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?").run(
        hashPassword(str(b, "password", { min: 8, max: 200 })),
        id,
      );
      await recordLoginEvent(db, id, "password_reset", { req, actorId: admin.id });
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
    const admin = requirePerm(req, "STAFF_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    guardTarget(admin, await getUser(admin.unitId, id));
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
    const admin = requirePerm(req, "STAFF_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    guardTarget(admin, await getUser(admin.unitId, id), { notSelf: true });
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
    const admin = requirePerm(req, "STAFF_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    guardTarget(admin, await getUser(admin.unitId, id), { notSelf: true });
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

  /** Bảo mật: đăng xuất tài khoản khỏi mọi thiết bị (mọi phiên cũ hết hiệu lực, phải đăng nhập lại). */
  app.post("/staff/:id/logout-all", async (req) => {
    const admin = requirePerm(req, "STAFF_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    guardTarget(admin, await getUser(admin.unitId, id));
    if (id === admin.id) throw bad("Đây là tài khoản của bạn: dùng Đổi mật khẩu ở trang Tài khoản để đăng xuất các thiết bị khác");
    await db.prepare("UPDATE users SET token_version = token_version + 1 WHERE id = ?").run(id);
    await recordLoginEvent(db, id, "logout_all", { req, actorId: admin.id });
    deps.revokeRealtime(id);
    return { ok: true };
  });

  /** Thiết bị và lịch sử: các lần đăng nhập, đăng nhập sai và thao tác bảo mật gần đây (tối đa 100). */
  app.get("/staff/:id/activity", async (req) => {
    const admin = requirePerm(req, "STAFF_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    const u = await getUser(admin.unitId, id);
    const rows = (await db
      .prepare(
        `SELECT e.id, e.kind, e.ip, e.user_agent, e.detail, e.created_at, a.display_name AS actor
           FROM login_events e LEFT JOIN users a ON a.id = e.actor_id
          WHERE e.user_id = ? ORDER BY e.created_at DESC, e.id DESC LIMIT 100`,
      )
      .all(id)) as { id: number; kind: string; ip: string | null; user_agent: string | null; detail: string | null; created_at: number; actor: string | null }[];
    const failed24h = rows.filter((r) => r.kind === "login_failed" && r.created_at > now() - 86_400_000).length;
    return {
      lastLoginAt: u.last_login_at,
      failedLast24h: failed24h,
      events: rows.map((r) => ({ id: r.id, kind: r.kind, ip: r.ip, userAgent: r.user_agent, detail: r.detail, at: r.created_at, actor: r.actor })),
    };
  });

  /**
   * Chuyển các hội thoại từ người A sang người B trong một giao dịch: gỡ A, giao B (nếu B chưa phụ trách),
   * ghi assignment_log (gỡ A + giao B, cùng `reason`), rồi báo realtime cho cả người mất lẫn người được thấy khách.
   */
  const moveCustomers = async (convs: { id: number }[], fromId: number, toId: number, actorId: number, reason: string) => {
    const before = new Map<number, number[]>();
    for (const c of convs) before.set(c.id, await manager.audience(c.id));
    const t = now();
    await tx(db, async () => {
      const log = db.prepare("INSERT INTO assignment_log (conversation_id, user_id, action, actor_id, reason, at) VALUES (?, ?, ?, ?, ?, ?)");
      for (const c of convs) {
        await db.prepare("DELETE FROM conversation_assignees WHERE conversation_id = ? AND user_id = ?").run(c.id, fromId);
        await db.prepare(
          "INSERT OR IGNORE INTO conversation_assignees (conversation_id, user_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)",
        ).run(c.id, toId, actorId, t);
        await log.run(c.id, fromId, "unassign", actorId, reason, t);
        await log.run(c.id, toId, "assign", actorId, reason, t);
      }
    });
    for (const c of convs) await manager.broadcastConversation(c.id, before.get(c.id));
  };

  /** Tên các số Zalo mà nhân viên `userId` chưa được cấp quyền (rỗng = đủ quyền; quản trị viên luôn đủ). */
  const missingAccess = async (user: { id: number; role: string }, accountIds: Iterable<number>) => {
    if (user.role !== "staff") return [];
    const names: string[] = [];
    for (const acc of new Set(accountIds)) {
      if (await db.prepare("SELECT 1 FROM staff_zalo_access WHERE user_id = ? AND zalo_account_id = ?").get(user.id, acc)) continue;
      names.push(((await db.prepare("SELECT display_name FROM zalo_accounts WHERE id = ?").get(acc)) as { display_name: string }).display_name);
    }
    return names;
  };

  /**
   * Ai được chuyển khách của nhân viên `from`:
   *  - quản trị viên / người có quyền Quản lý nhân viên (không đụng tài khoản quản trị viên nếu mình không phải quản trị viên): mọi số Zalo;
   *  - người khác: chỉ khách thuộc các số Zalo mình được quyền "giao khách" (can_assign), và không chuyển khách của quản trị viên.
   * Trả về danh sách số Zalo được phép (null = mọi số).
   */
  const transferScope = async (actor: AuthedUser, from: { id: number; role: string }): Promise<number[] | null> => {
    if (hasPerm(actor, "STAFF_MANAGE")) {
      guardTarget(actor, from);
      return null;
    }
    if (from.role === "admin") throw forbidden("Chỉ quản trị viên mới thao tác được với tài khoản quản trị viên");
    const rows = (await db.prepare("SELECT zalo_account_id FROM staff_zalo_access WHERE user_id = ? AND can_assign = 1").all(actor.id)) as {
      zalo_account_id: number;
    }[];
    if (!rows.length) throw forbidden("Bạn không có quyền giao/nhận khách");
    return rows.map((r) => Number(r.zalo_account_id));
  };

  /** Khách nhân viên đang phụ trách (để chọn chuyển một vài khách). Người không quản lý nhân viên chỉ thấy khách ở số mình được giao khách. */
  app.get("/staff/:id/customers", async (req) => {
    const actor = me(req);
    const fromId = intParam((req.params as { id: string }).id);
    const from = await getUser(actor.unitId, fromId);
    const scope = await transferScope(actor, from);
    const rows = (await db
      .prepare(
        `SELECT c.id, c.name, c.nickname, c.avatar, c.thread_type, c.last_message_at, c.zalo_account_id, z.display_name AS account_name, a.assigned_at
           FROM conversation_assignees a
           JOIN conversations c ON c.id = a.conversation_id
           JOIN zalo_accounts z ON z.id = c.zalo_account_id
          WHERE a.user_id = ? AND c.unit_id = ? ${scope ? "AND c.zalo_account_id = ANY(?::bigint[])" : ""}
          ORDER BY c.last_message_at DESC NULLS LAST, c.id DESC`,
      )
      .all(...(scope ? [fromId, actor.unitId, scope] : [fromId, actor.unitId]))) as {
      id: number;
      name: string;
      nickname: string | null;
      avatar: string | null;
      thread_type: number;
      last_message_at: number | null;
      zalo_account_id: number;
      account_name: string;
      assigned_at: number;
    }[];
    return rows.map((r) => ({
      id: r.id,
      name: r.nickname || r.name,
      avatar: r.avatar,
      isGroup: r.thread_type === 1,
      lastMessageAt: r.last_message_at,
      assignedAt: r.assigned_at,
      zaloAccount: { id: Number(r.zalo_account_id), name: r.account_name },
    }));
  });

  /**
   * Chuyển MỘT HOẶC VÀI khách đang phụ trách từ nhân viên này sang người khác (khác Bàn giao: chọn từng khách).
   * Người nhận phải có quyền vào số Zalo của từng khách. Nhật ký giao khách ghi lý do 'transfer'.
   */
  app.post("/staff/:id/transfer", async (req) => {
    const actor = me(req);
    const fromId = intParam((req.params as { id: string }).id);
    const from = await getUser(actor.unitId, fromId);
    const scope = await transferScope(actor, from);
    const b = body(req);
    const toId = intParam(b.toUserId, "toUserId");
    if (toId === fromId) throw bad("Người nhận phải khác người đang phụ trách");
    const to = await getUser(actor.unitId, toId);
    if (!to.active) throw bad("Người nhận đang bị khoá");
    if (actor.role !== "admin" && toId === actor.id) throw forbidden("Bạn không thể tự chuyển khách cho chính mình");
    if (!Array.isArray(b.conversationIds) || !b.conversationIds.length) throw bad("Chọn ít nhất một khách để chuyển");
    if (b.conversationIds.length > 1000) throw bad("Mỗi lần chuyển tối đa 1000 khách");
    const ids = [...new Set(b.conversationIds.map((x) => intParam(x, "conversationIds")))];

    const convs = (await db
      .prepare(
        `SELECT c.id, c.zalo_account_id FROM conversation_assignees a JOIN conversations c ON c.id = a.conversation_id
          WHERE a.user_id = ? AND c.unit_id = ? AND c.id = ANY(?::bigint[])`,
      )
      .all(fromId, actor.unitId, ids)) as { id: number; zalo_account_id: number }[];
    if (convs.length !== ids.length) throw bad("Có khách không còn do nhân viên này phụ trách. Tải lại danh sách rồi thử lại.");
    if (scope && convs.some((c) => !scope.includes(Number(c.zalo_account_id)))) {
      throw forbidden("Bạn không có quyền giao khách trên số Zalo của một số khách đã chọn");
    }
    const missing = await missingAccess(to, convs.map((c) => Number(c.zalo_account_id)));
    if (missing.length) throw bad(`Người nhận chưa được cấp quyền vào số Zalo: ${missing.join(", ")}`);

    await moveCustomers(convs, fromId, toId, actor.id, "transfer");
    return { moved: convs.length };
  });

  /** Bàn giao: chuyển mọi khách đang phụ trách của nhân viên này sang người khác. */
  app.post("/staff/:id/handover", async (req) => {
    const admin = requirePerm(req, "STAFF_MANAGE");
    const fromId = intParam((req.params as { id: string }).id);
    guardTarget(admin, await getUser(admin.unitId, fromId));
    const b = body(req);
    const toId = intParam(b.toUserId, "toUserId");
    if (toId === fromId) throw bad("Người nhận phải khác người bàn giao");
    const to = await getUser(admin.unitId, toId);
    if (admin.role !== "admin" && toId === admin.id) throw forbidden("Bạn không thể tự bàn giao khách cho chính mình");
    if (!to.active) throw bad("Người nhận đang bị khoá");
    const accountFilter = b.zaloAccountId === undefined || b.zaloAccountId === null ? null : intParam(b.zaloAccountId, "zaloAccountId");

    const convs = (await db
      .prepare(
        `SELECT c.id, c.zalo_account_id FROM conversation_assignees a JOIN conversations c ON c.id = a.conversation_id
         WHERE a.user_id = ? ${accountFilter ? "AND c.zalo_account_id = ?" : ""}`,
      )
      .all(...(accountFilter ? [fromId, accountFilter] : [fromId]))) as { id: number; zalo_account_id: number }[];

    // Người nhận (nếu là nhân viên) phải có quyền vào các số Zalo liên quan.
    const missing = await missingAccess(to, convs.map((c) => Number(c.zalo_account_id)));
    if (missing.length) throw bad(`Người nhận chưa được cấp quyền vào số Zalo: ${missing.join(", ")}`);

    await moveCustomers(convs, fromId, toId, admin.id, "handover");
    return { moved: convs.length };
  });
}

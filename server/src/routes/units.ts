import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { hashPassword } from "../crypto.ts";
import { now, tx } from "../db.ts";
import { bad, body, bool, intParam, notFound, requireSuperAdmin, str } from "../http.ts";
import { transferZaloAccount } from "../transferAccount.ts";
import { moveUserToUnit } from "../moveUser.ts";

/**
 * Quản trị hệ thống (vai trò superadmin của ZPS): tạo / sửa / khoá đơn vị và tài khoản admin của đơn vị.
 * Chạy ở phạm vi hệ thống (thấy mọi đơn vị). Quản trị hệ thống KHÔNG xem được tin nhắn, khách… của đơn vị:
 * các API nghiệp vụ đều từ chối vai trò này.
 */

type UnitRow = { id: number; code: string; name: string; active: number; note: string | null; created_at: number };

const CODE_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
const USERNAME_RE = /^[a-zA-Z0-9._-]+$/;

export async function unitRoutes(app: FastifyInstance, deps: AppDeps) {
  const { db, manager } = deps;

  const getUnit = async (id: number) => {
    const u = (await db.prepare("SELECT * FROM units WHERE id = ?").get(id)) as UnitRow | undefined;
    if (!u) throw notFound("Không tìm thấy đơn vị");
    return u;
  };

  const unitView = async (u: UnitRow) => {
    const c = (await db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM users WHERE unit_id = :id) AS users,
                (SELECT COUNT(*) FROM users WHERE unit_id = :id AND role = 'admin' AND active = 1) AS admins,
                (SELECT COUNT(*) FROM zalo_accounts WHERE unit_id = :id) AS accounts,
                (SELECT COUNT(*) FROM zalo_accounts WHERE unit_id = :id AND status = 'connected') AS connected`,
      )
      .get({ id: u.id })) as { users: number; admins: number; accounts: number; connected: number };
    return {
      id: u.id,
      code: u.code,
      name: u.name,
      active: !!u.active,
      note: u.note,
      createdAt: u.created_at,
      userCount: c.users,
      adminCount: c.admins,
      zaloAccountCount: c.accounts,
      connectedCount: c.connected,
    };
  };

  const adminInput = (b: Record<string, unknown>, prefix = "") => {
    const k = (n: string) => (prefix ? `${prefix}${n[0]!.toUpperCase()}${n.slice(1)}` : n);
    const username = str(b, k("username"), { min: 3, max: 64 });
    if (!USERNAME_RE.test(username)) throw bad("Tên đăng nhập chỉ gồm chữ, số, dấu chấm, gạch dưới, gạch ngang");
    return {
      username,
      displayName: str(b, k("displayName"), { min: 1, max: 100 }),
      password: str(b, k("password"), { min: 8, max: 200 }),
    };
  };

  const createAdmin = async (unitId: number, a: { username: string; displayName: string; password: string }) => {
    if (await db.prepare("SELECT 1 FROM users WHERE unit_id = ? AND lower(username) = lower(?)").get(unitId, a.username)) {
      throw bad("Tên đăng nhập đã tồn tại trong đơn vị này");
    }
    const r = (await db
      .prepare("INSERT INTO users (unit_id, username, display_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'admin', ?) RETURNING id")
      .get(unitId, a.username, a.displayName, hashPassword(a.password), now())) as { id: number };
    return r.id;
  };

  const adminsOf = async (unitId: number) =>
    (
      (await db
        .prepare("SELECT id, username, display_name, active, created_at FROM users WHERE unit_id = ? AND role = 'admin' ORDER BY id")
        .all(unitId)) as { id: number; username: string; display_name: string; active: number; created_at: number }[]
    ).map((u) => ({ id: u.id, username: u.username, displayName: u.display_name, active: !!u.active, createdAt: u.created_at }));

  app.get("/admin/units", async (req) => {
    requireSuperAdmin(req);
    const rows = (await db.prepare("SELECT * FROM units ORDER BY id").all()) as UnitRow[];
    return Promise.all(rows.map(unitView));
  });

  /** Tạo đơn vị kèm tài khoản admin đầu tiên. */
  app.post("/admin/units", async (req) => {
    requireSuperAdmin(req);
    const b = body(req);
    const code = str(b, "code", { min: 2, max: 32 }).toLowerCase();
    if (!CODE_RE.test(code)) throw bad("Mã đơn vị chỉ gồm chữ thường không dấu, số và gạch ngang (2–32 ký tự)");
    const name = str(b, "name", { min: 1, max: 200 });
    const note = str(b, "note", { optional: true, max: 1000 }) || null;
    const admin = adminInput(b, "admin");
    if (await db.prepare("SELECT 1 FROM units WHERE lower(code) = ?").get(code)) throw bad("Mã đơn vị đã tồn tại");
    const id = await tx(db, async () => {
      const u = (await db.prepare("INSERT INTO units (code, name, note, created_at) VALUES (?, ?, ?, ?) RETURNING id").get(code, name, note, now())) as {
        id: number;
      };
      await createAdmin(u.id, admin);
      return u.id;
    });
    return { ...(await unitView(await getUnit(id))), admins: await adminsOf(id) };
  });

  /** Số Zalo của một đơn vị (chỉ thông tin số, không xem được tin nhắn). */
  const accountsOf = async (unitId: number) =>
    (
      (await db
        .prepare(
          `SELECT z.id, z.display_name, z.phone, z.status, z.enabled,
                  (SELECT COUNT(*) FROM conversations c WHERE c.zalo_account_id = z.id) AS convs
           FROM zalo_accounts z WHERE z.unit_id = ? ORDER BY z.display_name`,
        )
        .all(unitId)) as { id: number; display_name: string; phone: string | null; status: string; enabled: number; convs: number }[]
    ).map((z) => ({
      id: z.id,
      displayName: z.display_name,
      phone: z.phone,
      status: z.status,
      enabled: !!z.enabled,
      conversationCount: Number(z.convs),
    }));

  app.get("/admin/units/:id", async (req) => {
    requireSuperAdmin(req);
    const id = intParam((req.params as { id: string }).id);
    return { ...(await unitView(await getUnit(id))), admins: await adminsOf(id), zaloAccounts: await accountsOf(id) };
  });

  /**
   * Chuyển một số Zalo (kèm lịch sử khách) sang đơn vị khác. Quyền nhân viên/phòng ban, người phụ trách trên số này
   * bị gỡ; quản trị viên đơn vị mới cấp lại quyền. Người dùng của cả hai đơn vị được tải lại dữ liệu ngay.
   */
  app.post("/admin/zalo-accounts/:id/transfer", async (req) => {
    requireSuperAdmin(req);
    const accountId = intParam((req.params as { id: string }).id);
    const toUnitId = intParam(body(req).toUnitId, "toUnitId");
    const acc = (await db.prepare("SELECT id, unit_id, display_name FROM zalo_accounts WHERE id = ?").get(accountId)) as
      | { id: number; unit_id: number; display_name: string }
      | undefined;
    if (!acc) throw notFound("Không tìm thấy số Zalo");
    await getUnit(toUnitId);
    if (acc.unit_id === toUnitId) throw bad("Số Zalo đã thuộc đơn vị này");
    let summary: Awaited<ReturnType<typeof transferZaloAccount>> | null = null;
    await manager.transferAccount(accountId, toUnitId, async () => {
      summary = await transferZaloAccount(db, accountId, toUnitId);
    });
    const users = (await db.prepare("SELECT id FROM users WHERE unit_id IN (?, ?)").all(acc.unit_id, toUnitId)) as { id: number }[];
    for (const u of users) deps.revokeRealtime(u.id);
    console.log(`[units] chuyển số Zalo #${accountId} (${acc.display_name}) từ đơn vị #${acc.unit_id} sang #${toUnitId}`);
    return { ok: true, fromUnitId: acc.unit_id, toUnitId, ...summary! };
  });

  /** Mọi tài khoản của một đơn vị (để chọn chuyển sang cơ sở khác). Chỉ thông tin tài khoản, không xem dữ liệu khách. */
  app.get("/admin/units/:id/users", async (req) => {
    requireSuperAdmin(req);
    const id = intParam((req.params as { id: string }).id);
    await getUnit(id);
    const rows = (await db
      .prepare(
        `SELECT u.id, u.username, u.display_name, u.staff_code, u.role, u.active,
                (SELECT COUNT(*) FROM department_members m WHERE m.user_id = u.id) AS departments,
                (SELECT COUNT(*) FROM staff_zalo_access s WHERE s.user_id = u.id) AS access,
                (SELECT COUNT(*) FROM conversation_assignees a WHERE a.user_id = u.id) AS assigned
           FROM users u WHERE u.unit_id = ? ORDER BY u.role, u.display_name`,
      )
      .all(id)) as {
      id: number;
      username: string;
      display_name: string;
      staff_code: string | null;
      role: string;
      active: number;
      departments: number;
      access: number;
      assigned: number;
    }[];
    return rows.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.display_name,
      staffCode: u.staff_code,
      role: u.role,
      active: !!u.active,
      departmentCount: Number(u.departments),
      zaloAccessCount: Number(u.access),
      assignedCount: Number(u.assigned),
    }));
  });

  /**
   * Chuyển một tài khoản (nhân viên hoặc quản trị viên) sang đơn vị / cơ sở khác, giữ nguyên đăng nhập, tên, mã nhân viên.
   * Gỡ phòng ban, quyền số Zalo, khách đang phụ trách, chức vụ của cơ sở cũ (xem moveUser.ts). Người đó phải đăng nhập lại.
   */
  app.post("/admin/users/:id/move", async (req) => {
    requireSuperAdmin(req);
    const userId = intParam((req.params as { id: string }).id);
    const toUnitId = intParam(body(req).toUnitId, "toUnitId");
    const before = new Map<number, number[]>();
    for (const r of (await db.prepare("SELECT conversation_id FROM conversation_assignees WHERE user_id = ?").all(userId)) as { conversation_id: number }[]) {
      before.set(Number(r.conversation_id), await manager.audience(Number(r.conversation_id)));
    }
    const { conversations, ...summary } = await moveUserToUnit(db, userId, toUnitId);
    deps.revokeRealtime(userId);
    for (const c of conversations) await manager.broadcastConversation(c, before.get(c));
    console.log(`[units] chuyển tài khoản #${userId} từ đơn vị #${summary.fromUnitId} sang #${toUnitId}`);
    return { ok: true, ...summary };
  });

  /** Sửa tên / ghi chú, khoá hoặc mở khoá đơn vị. */
  app.patch("/admin/units/:id", async (req) => {
    requireSuperAdmin(req);
    const id = intParam((req.params as { id: string }).id);
    const unit = await getUnit(id);
    const b = body(req);
    if (b.name !== undefined) await db.prepare("UPDATE units SET name = ? WHERE id = ?").run(str(b, "name", { min: 1, max: 200 }), id);
    if (b.note !== undefined) await db.prepare("UPDATE units SET note = ? WHERE id = ?").run(str(b, "note", { optional: true, max: 1000 }) || null, id);
    if (b.code !== undefined) {
      const code = str(b, "code", { min: 2, max: 32 }).toLowerCase();
      if (!CODE_RE.test(code)) throw bad("Mã đơn vị chỉ gồm chữ thường không dấu, số và gạch ngang (2–32 ký tự)");
      if (await db.prepare("SELECT 1 FROM units WHERE lower(code) = ? AND id <> ?").get(code, id)) throw bad("Mã đơn vị đã tồn tại");
      await db.prepare("UPDATE units SET code = ? WHERE id = ?").run(code, id);
    }
    if (b.active !== undefined) {
      const active = bool(b, "active");
      if (active !== !!unit.active) {
        await db.prepare("UPDATE units SET active = ? WHERE id = ?").run(active ? 1 : 0, id);
        if (active) void manager.bootUnit(id).catch((e) => console.error("[zalo] mở khoá đơn vị", id, e));
        else {
          // Khoá: đăng xuất mọi người trong đơn vị và ngắt các số Zalo (giữ phiên để mở khoá là chạy lại).
          const users = (await db.prepare("SELECT id FROM users WHERE unit_id = ?").all(id)) as { id: number }[];
          for (const u of users) deps.revokeRealtime(u.id);
          await manager.stopUnit(id);
        }
      }
    }
    return { ...(await unitView(await getUnit(id))), admins: await adminsOf(id) };
  });

  /** Thêm một tài khoản admin cho đơn vị. */
  app.post("/admin/units/:id/admins", async (req) => {
    requireSuperAdmin(req);
    const id = intParam((req.params as { id: string }).id);
    await getUnit(id);
    await createAdmin(id, adminInput(body(req)));
    return adminsOf(id);
  });

  /** Đặt lại mật khẩu / khoá / mở khoá một admin của đơn vị (khi admin đơn vị quên mật khẩu). */
  app.patch("/admin/units/:id/admins/:userId", async (req) => {
    requireSuperAdmin(req);
    const p = req.params as { id: string; userId: string };
    const id = intParam(p.id);
    const userId = intParam(p.userId, "userId");
    const u = await db.prepare("SELECT id FROM users WHERE id = ? AND unit_id = ? AND role = 'admin'").get(userId, id);
    if (!u) throw notFound("Không tìm thấy admin của đơn vị");
    const b = body(req);
    if (b.password !== undefined) {
      await db
        .prepare("UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?")
        .run(hashPassword(str(b, "password", { min: 8, max: 200 })), userId);
      deps.revokeRealtime(userId);
    }
    if (b.active !== undefined) {
      const active = bool(b, "active");
      await db.prepare("UPDATE users SET active = ?, token_version = token_version + ? WHERE id = ?").run(active ? 1 : 0, active ? 0 : 1, userId);
      if (!active) deps.revokeRealtime(userId);
    }
    return adminsOf(id);
  });
}

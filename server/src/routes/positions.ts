import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { now } from "../db.ts";
import { bad, body, forbidden, intParam, me, notFound, requirePerm, str, type AuthedUser } from "../http.ts";
import { APP_PERMISSIONS, cleanPermissions } from "../appPermissions.ts";

/**
 * Chức vụ trong đơn vị (VD Trưởng ca, Lễ tân, Kế toán…) mang QUYỀN CHỨC NĂNG (appPermissions.ts):
 * được dùng trang quản lý nào. Phạm vi dữ liệu (số Zalo, khách) vẫn theo phòng ban + quyền cấp riêng.
 * Mỗi nhân viên có tối đa một chức vụ. Quản trị viên luôn có mọi quyền.
 */
type PositionRow = { id: number; name: string; description: string | null; sort_order: number; permissions: string[]; created_at: number; members: number };

export async function positionRoutes(app: FastifyInstance, deps: AppDeps) {
  const { db } = deps;

  const list = async (unitId: number) =>
    (
      (await db
        .prepare(
          `SELECT p.id, p.name, p.description, p.sort_order, p.permissions, p.created_at,
                  (SELECT COUNT(*) FROM users u WHERE u.position_id = p.id) AS members
             FROM positions p WHERE p.unit_id = ? ORDER BY p.sort_order, lower(p.name)`,
        )
        .all(unitId)) as PositionRow[]
    ).map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      sortOrder: p.sort_order,
      permissions: cleanPermissions(p.permissions),
      createdAt: p.created_at,
      memberCount: Number(p.members),
    }));

  /** Người không phải quản trị viên chỉ tạo / sửa / xoá chức vụ có quyền nằm trong quyền của mình. */
  const guardPerms = (actor: AuthedUser, perms: readonly string[]) => {
    if (actor.role === "admin") return;
    if (perms.some((p) => !actor.perms.includes(p as never))) throw forbidden("Chức vụ này có quyền mà bạn không có, chỉ quản trị viên mới thay đổi được");
  };
  const permsOf = async (id: number) =>
    cleanPermissions(((await db.prepare("SELECT permissions FROM positions WHERE id = ?").get(id)) as { permissions: string[] }).permissions);
  /** Nhân viên giữ chức vụ: đổi quyền chức vụ thì đăng xuất realtime để tải lại menu. */
  const holders = async (id: number) => ((await db.prepare("SELECT id FROM users WHERE position_id = ?").all(id)) as { id: number }[]).map((r) => r.id);

  const input = (b: Record<string, unknown>, partial: boolean) => {
    const out: { name?: string; description?: string | null; sortOrder?: number; permissions?: string[] } = {};
    if (b.permissions !== undefined) {
      if (!Array.isArray(b.permissions)) throw bad('"permissions" phải là mảng');
      out.permissions = cleanPermissions(b.permissions);
    }
    if (!partial || b.name !== undefined) {
      out.name = str(b, "name", { min: 1, max: 80 }).trim();
      if (!out.name) throw bad("Tên chức vụ không được để trống");
    }
    if (b.description !== undefined) out.description = str(b, "description", { optional: true, max: 300 }).trim() || null;
    if (b.sortOrder !== undefined) {
      const n = Number(b.sortOrder);
      if (!Number.isInteger(n) || n < 0 || n > 9999) throw bad("Thứ tự không hợp lệ");
      out.sortOrder = n;
    }
    return out;
  };
  const ensureUnique = async (unitId: number, name: string, exceptId = 0) => {
    if (await db.prepare("SELECT 1 FROM positions WHERE unit_id = ? AND lower(name) = lower(?) AND id <> ?").get(unitId, name, exceptId)) {
      throw bad("Đã có chức vụ trùng tên");
    }
  };

  app.get("/positions", async (req) => list(me(req).unitId));

  /** Danh mục quyền chức năng (chỉ để tra cứu và chọn khi sửa chức vụ). */
  app.get("/permissions", async (req) => {
    me(req);
    return APP_PERMISSIONS;
  });

  app.post("/positions", async (req) => {
    const admin = requirePerm(req, "STAFF_MANAGE");
    const v = input(body(req), false);
    guardPerms(admin, v.permissions ?? []);
    await ensureUnique(admin.unitId, v.name!);
    const sort =
      v.sortOrder ??
      Number(((await db.prepare("SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM positions WHERE unit_id = ?").get(admin.unitId)) as { n: number }).n);
    await db
      .prepare("INSERT INTO positions (unit_id, name, description, sort_order, permissions, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(admin.unitId, v.name, v.description ?? null, sort, v.permissions ?? [], now());
    return list(admin.unitId);
  });

  app.patch("/positions/:id", async (req) => {
    const admin = requirePerm(req, "STAFF_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    if (!(await db.prepare("SELECT 1 FROM positions WHERE id = ? AND unit_id = ?").get(id, admin.unitId))) throw notFound("Không tìm thấy chức vụ");
    const v = input(body(req), true);
    guardPerms(admin, await permsOf(id));
    if (v.permissions !== undefined) {
      guardPerms(admin, v.permissions);
      if (admin.role !== "admin" && (await holders(id)).includes(admin.id)) throw forbidden("Bạn không thể tự sửa quyền của chức vụ mình đang giữ");
      await db.prepare("UPDATE positions SET permissions = ? WHERE id = ?").run(v.permissions, id);
      for (const uid of await holders(id)) deps.revokeRealtime(uid);
    }
    if (v.name !== undefined) {
      await ensureUnique(admin.unitId, v.name, id);
      await db.prepare("UPDATE positions SET name = ? WHERE id = ?").run(v.name, id);
    }
    if (v.description !== undefined) await db.prepare("UPDATE positions SET description = ? WHERE id = ?").run(v.description, id);
    if (v.sortOrder !== undefined) await db.prepare("UPDATE positions SET sort_order = ? WHERE id = ?").run(v.sortOrder, id);
    return list(admin.unitId);
  });

  /** Xoá chức vụ: nhân viên đang giữ chức vụ này trở thành "chưa có chức vụ". */
  app.delete("/positions/:id", async (req) => {
    const admin = requirePerm(req, "STAFF_MANAGE");
    const id = intParam((req.params as { id: string }).id);
    if (!(await db.prepare("SELECT 1 FROM positions WHERE id = ? AND unit_id = ?").get(id, admin.unitId))) throw notFound("Không tìm thấy chức vụ");
    guardPerms(admin, await permsOf(id));
    const affected = await holders(id);
    await db.prepare("DELETE FROM positions WHERE id = ?").run(id);
    for (const uid of affected) deps.revokeRealtime(uid);
    return list(admin.unitId);
  });
}

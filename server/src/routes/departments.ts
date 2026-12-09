import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { accessValues, accessView, departmentMemberIds, syncAccess, type AccessInput, type AccessRowDb } from "../access.ts";
import { now, tx, type DB } from "../db.ts";
import { bad, body, bool, intParam, notFound, forbidden, requirePerm, str } from "../http.ts";

/**
 * Phòng ban do từng đơn vị tự cấu hình (chỉ quản trị viên đơn vị).
 * Mỗi phòng ban có bộ quyền theo từng số Zalo; nhân viên thuộc phòng ban được cộng thêm các quyền đó.
 */

/** Đọc và kiểm tra danh sách quyền theo số Zalo (dùng chung cho quyền riêng và quyền phòng ban). */
export async function parseAccessList(db: DB, unitId: number, list: unknown): Promise<AccessInput[]> {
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
  if (new Set(items.map((i) => i.zaloAccountId)).size !== items.length) throw bad("Một số Zalo bị lặp trong danh sách");
  for (const it of items) {
    if (!(await db.prepare("SELECT 1 FROM zalo_accounts WHERE id = ? AND unit_id = ?").get(it.zaloAccountId, unitId))) throw bad(`Không có số Zalo #${it.zaloAccountId}`);
  }
  return items;
}

type DeptRow = { id: number; name: string; description: string | null; created_at: number; updated_at: number };

export async function departmentRoutes(app: FastifyInstance, deps: AppDeps) {
  const { db } = deps;

  const view = async (d: DeptRow) => ({
    id: d.id,
    name: d.name,
    description: d.description,
    createdAt: d.created_at,
    memberIds: await departmentMemberIds(db, d.id),
    access: ((await db.prepare("SELECT * FROM department_zalo_access WHERE department_id = ? ORDER BY zalo_account_id").all(d.id)) as AccessRowDb[]).map(accessView),
  });

  const getDept = async (unitId: number, id: number) => {
    const d = (await db.prepare("SELECT * FROM departments WHERE id = ? AND unit_id = ?").get(id, unitId)) as DeptRow | undefined;
    if (!d) throw notFound("Không tìm thấy phòng ban");
    return d;
  };

  const input = async (unitId: number, b: Record<string, unknown>, exceptId: number | null) => {
    const name = str(b, "name", { min: 1, max: 80 }).trim();
    if (!name) throw bad("Tên phòng ban không được trống");
    const description = str(b, "description", { optional: true, max: 300 }).trim() || null;
    const dup = await db
      .prepare("SELECT 1 FROM departments WHERE unit_id = ? AND lower(name) = lower(?) AND id IS DISTINCT FROM ?::bigint")
      .get(unitId, name, exceptId);
    if (dup) throw bad(`Đã có phòng ban “${name}”`);
    return { name, description };
  };

  app.get("/departments", async (req) => {
    const admin = requirePerm(req, "STAFF_MANAGE");
    const rows = (await db.prepare("SELECT * FROM departments WHERE unit_id = ? ORDER BY lower(name)").all(admin.unitId)) as DeptRow[];
    return Promise.all(rows.map(view));
  });

  app.post("/departments", async (req) => {
    const admin = requirePerm(req, "STAFF_MANAGE");
    const { name, description } = await input(admin.unitId, body(req), null);
    const t = now();
    const d = (await db
      .prepare("INSERT INTO departments (unit_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?) RETURNING *")
      .get(admin.unitId, name, description, t, t)) as DeptRow;
    return view(d);
  });

  app.patch("/departments/:id", async (req) => {
    const admin = requirePerm(req, "STAFF_MANAGE");
    const d = await getDept(admin.unitId, intParam((req.params as { id: string }).id));
    const { name, description } = await input(admin.unitId, body(req), d.id);
    const row = (await db
      .prepare("UPDATE departments SET name = ?, description = ?, updated_at = ? WHERE id = ? RETURNING *")
      .get(name, description, now(), d.id)) as DeptRow;
    return view(row);
  });

  app.delete("/departments/:id", async (req) => {
    const admin = requirePerm(req, "STAFF_MANAGE");
    const d = await getDept(admin.unitId, intParam((req.params as { id: string }).id));
    const members = await departmentMemberIds(db, d.id);
    await tx(db, async () => {
      await db.prepare("DELETE FROM departments WHERE id = ?").run(d.id);
      await syncAccess(db, members);
    });
    for (const id of members) deps.revokeRealtime(id);
    return { ok: true };
  });

  /** Thay toàn bộ quyền theo số Zalo của phòng ban. */
  app.put("/departments/:id/access", async (req) => {
    const admin = requirePerm(req, "STAFF_MANAGE");
    const d = await getDept(admin.unitId, intParam((req.params as { id: string }).id));
    const items = await parseAccessList(db, admin.unitId, body(req).accounts);
    const members = await departmentMemberIds(db, d.id);
    if (admin.role !== "admin" && members.includes(admin.id)) throw forbidden("Bạn không thể tự sửa quyền số Zalo của phòng ban mình đang thuộc");
    await tx(db, async () => {
      await db.prepare("DELETE FROM department_zalo_access WHERE department_id = ?").run(d.id);
      const ins = db.prepare(
        "INSERT INTO department_zalo_access (department_id, zalo_account_id, can_view_unassigned, can_send, can_see_phone, can_assign, can_manage_groups, can_redeem_vouchers) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      );
      for (const it of items) await ins.run(d.id, ...accessValues(it));
      await db.prepare("UPDATE departments SET updated_at = ? WHERE id = ?").run(now(), d.id);
      await syncAccess(db, members);
    });
    for (const id of members) deps.revokeRealtime(id);
    return view(await getDept(admin.unitId, d.id));
  });

  /** Thay toàn bộ thành viên của phòng ban. */
  app.put("/departments/:id/members", async (req) => {
    const admin = requirePerm(req, "STAFF_MANAGE");
    const d = await getDept(admin.unitId, intParam((req.params as { id: string }).id));
    const list = body(req).userIds;
    if (!Array.isArray(list)) throw bad('"userIds" phải là mảng');
    const ids = [...new Set(list.map((x) => intParam(x, "userIds")))];
    for (const id of ids) {
      if (!(await db.prepare("SELECT 1 FROM users WHERE id = ? AND unit_id = ?").get(id, admin.unitId))) throw bad(`Không có nhân viên #${id}`);
    }
    const before = await departmentMemberIds(db, d.id);
    if (admin.role !== "admin" && before.includes(admin.id) !== ids.includes(admin.id)) throw forbidden("Bạn không thể tự thêm hoặc bỏ mình khỏi phòng ban");
    await tx(db, async () => {
      await db.prepare("DELETE FROM department_members WHERE department_id = ?").run(d.id);
      for (const id of ids) await db.prepare("INSERT INTO department_members (department_id, user_id) VALUES (?, ?)").run(d.id, id);
      await syncAccess(db, [...before, ...ids]);
    });
    const changed = [...before.filter((x) => !ids.includes(x)), ...ids.filter((x) => !before.includes(x))];
    for (const id of changed) deps.revokeRealtime(id);
    return view(await getDept(admin.unitId, d.id));
  });

}

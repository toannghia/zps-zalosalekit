import { tx, type DB } from "./db.ts";

/**
 * Quyền theo số Zalo của nhân viên đến từ hai nguồn:
 *  - quyền riêng của người đó (staff_direct_access),
 *  - quyền của từng phòng ban họ thuộc (department_zalo_access qua department_members).
 * Quyền có hiệu lực = gộp (OR) mọi nguồn, theo từng số Zalo, và được ghi sẵn vào staff_zalo_access.
 * Mọi nơi kiểm tra quyền (permissions.ts, SLA, nhóm, khuyến mãi…) chỉ đọc staff_zalo_access.
 * Gọi syncAccess sau MỌI thay đổi quyền riêng, quyền phòng ban hoặc thành viên phòng ban.
 */
export const PERM_COLS = ["can_view_unassigned", "can_send", "can_see_phone", "can_assign", "can_manage_groups", "can_redeem_vouchers"] as const;

export type AccessInput = {
  zaloAccountId: number;
  canViewUnassigned: boolean;
  canSend: boolean;
  canSeePhone: boolean;
  canAssign: boolean;
  canManageGroups: boolean;
  canRedeemVouchers: boolean;
};

export type AccessRowDb = { zalo_account_id: number } & Record<(typeof PERM_COLS)[number], number>;

export const accessView = (a: AccessRowDb) => ({
  zaloAccountId: a.zalo_account_id,
  canViewUnassigned: !!a.can_view_unassigned,
  canSend: !!a.can_send,
  canSeePhone: !!a.can_see_phone,
  canAssign: !!a.can_assign,
  canManageGroups: !!a.can_manage_groups,
  canRedeemVouchers: !!a.can_redeem_vouchers,
});

export const accessValues = (it: AccessInput) => [
  it.zaloAccountId,
  +it.canViewUnassigned,
  +it.canSend,
  +it.canSeePhone,
  +it.canAssign,
  +it.canManageGroups,
  +it.canRedeemVouchers,
];

/** Tính lại quyền có hiệu lực cho các người dùng. */
export async function syncAccess(db: DB, userIds: number[]): Promise<void> {
  const ids = [...new Set(userIds)];
  if (!ids.length) return;
  const list = ids.map(() => "?").join(", ");
  const cols = PERM_COLS.join(", ");
  const maxCols = PERM_COLS.map((c) => `MAX(${c}) AS ${c}`).join(", ");
  await tx(db, async () => {
    await db.prepare(`DELETE FROM staff_zalo_access WHERE user_id IN (${list})`).run(...ids);
    await db
      .prepare(
        `INSERT INTO staff_zalo_access (user_id, zalo_account_id, ${cols})
         SELECT user_id, zalo_account_id, ${maxCols} FROM (
           SELECT user_id, zalo_account_id, ${cols} FROM staff_direct_access WHERE user_id IN (${list})
           UNION ALL
           SELECT m.user_id, d.zalo_account_id, ${PERM_COLS.map((c) => `d.${c}`).join(", ")}
             FROM department_members m JOIN department_zalo_access d ON d.department_id = m.department_id
            WHERE m.user_id IN (${list})
         ) src GROUP BY user_id, zalo_account_id`,
      )
      .all(...ids, ...ids);
  });
}

/** Thành viên của một phòng ban. */
export async function departmentMemberIds(db: DB, departmentId: number): Promise<number[]> {
  return ((await db.prepare("SELECT user_id FROM department_members WHERE department_id = ?").all(departmentId)) as { user_id: number }[]).map((r) => r.user_id);
}

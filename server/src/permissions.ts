import type { DB } from "./db.ts";

/**
 * Mô hình phân quyền 3 lớp (xem docs/phan-tich-salework-zalo-phan-quyen.md):
 *  1. Số Zalo:   nhân viên chỉ chạm được các số Zalo có trong staff_zalo_access.
 *  2. Hội thoại: trong số đó, chỉ thấy hội thoại mình phụ trách,
 *                hoặc hội thoại CHƯA có ai phụ trách nếu được bật can_view_unassigned.
 *  3. Hành động: can_send, can_see_phone, can_assign theo từng số Zalo.
 * Admin thấy và làm được mọi thứ.
 */

export type Role = "superadmin" | "admin" | "staff";
/** Người xem: luôn thuộc một đơn vị (quản trị hệ thống không dùng các API nghiệp vụ). */
export type Viewer = { id: number; role: Role; unitId: number };

export type AccessRow = {
  zalo_account_id: number;
  can_view_unassigned: number;
  can_send: number;
  can_see_phone: number;
  can_assign: number;
  can_manage_groups: number;
  can_redeem_vouchers: number;
};

export type ConversationPerms = {
  visible: boolean;
  canSend: boolean;
  canSeePhone: boolean;
  canAssign: boolean;
  /** Quản lý nhóm Zalo (thêm/xoá thành viên, cài đặt nhóm). Chỉ có nghĩa với hội thoại nhóm. */
  canManageGroup: boolean;
  /** Xác nhận (dùng) mã ưu đãi của khách. */
  canRedeemVoucher: boolean;
  isAssignee: boolean;
};

const NONE: ConversationPerms = { visible: false, canSend: false, canSeePhone: false, canAssign: false, canManageGroup: false, canRedeemVoucher: false, isAssignee: false };
const ALL: ConversationPerms = { visible: true, canSend: true, canSeePhone: true, canAssign: true, canManageGroup: true, canRedeemVoucher: true, isAssignee: false };

/** Điều kiện SQL lọc bảng `conversations c` theo quyền xem. Dùng tham số :uid. */
export function visibilitySql(viewer: Viewer): string {
  if (viewer.role === "admin") return "1 = 1";
  return `EXISTS (
      SELECT 1 FROM staff_zalo_access s
      WHERE s.user_id = :uid AND s.zalo_account_id = c.zalo_account_id
        AND (
          EXISTS (SELECT 1 FROM conversation_assignees a WHERE a.conversation_id = c.id AND a.user_id = :uid)
          OR (s.can_view_unassigned = 1
              AND NOT EXISTS (SELECT 1 FROM conversation_assignees a2 WHERE a2.conversation_id = c.id))
        )
    )`;
}

export async function getAccess(db: DB, userId: number, zaloAccountId: number): Promise<AccessRow | undefined> {
  return (await db
    .prepare("SELECT * FROM staff_zalo_access WHERE user_id = ? AND zalo_account_id = ?")
    .get(userId, zaloAccountId)) as AccessRow | undefined;
}

export async function conversationPerms(db: DB, viewer: Viewer, conversationId: number): Promise<ConversationPerms> {
  // Lọc theo đơn vị của người xem (ngoài RLS): hội thoại của đơn vị khác coi như không tồn tại.
  const conv = (await db.prepare("SELECT id, zalo_account_id FROM conversations WHERE id = ? AND unit_id = ?").get(conversationId, viewer.unitId)) as
    | { id: number; zalo_account_id: number }
    | undefined;
  if (!conv) return NONE;

  const assignees = (await db
    .prepare("SELECT user_id FROM conversation_assignees WHERE conversation_id = ?")
    .all(conversationId)) as { user_id: number }[];
  const isAssignee = assignees.some((a) => a.user_id === viewer.id);

  if (viewer.role === "admin") return { ...ALL, isAssignee };

  const access = await getAccess(db, viewer.id, conv.zalo_account_id);
  if (!access) return NONE;

  const visible = isAssignee || (assignees.length === 0 && access.can_view_unassigned === 1);
  if (!visible) return NONE;

  return {
    visible: true,
    canSend: access.can_send === 1,
    canSeePhone: access.can_see_phone === 1,
    canAssign: access.can_assign === 1,
    canManageGroup: access.can_manage_groups === 1,
    // Gửi tin được thì vẫn dùng mã được như trước; quyền riêng dành cho thu ngân/lễ tân
    canRedeemVoucher: access.can_send === 1 || access.can_redeem_vouchers === 1,
    isAssignee,
  };
}

/** Những người dùng (đang hoạt động) được nhận sự kiện realtime của một hội thoại. */
export async function audienceFor(db: DB, conversationId: number): Promise<number[]> {
  const rows = (await db
    .prepare(
      `SELECT u.id FROM users u WHERE u.active = 1 AND u.unit_id = (SELECT unit_id FROM conversations WHERE id = :cid) AND (
         u.role = 'admin' OR EXISTS (
           SELECT 1 FROM conversations c
           WHERE c.id = :cid AND ${visibilitySql({ id: -1, role: "staff", unitId: 0 }).replaceAll(":uid", "u.id")}
         )
       )`,
    )
    .all({ cid: conversationId })) as { id: number }[];
  return rows.map((r) => r.id);
}

/**
 * Có được giao/gỡ người phụ trách `targetUserId` cho hội thoại không.
 *  - Admin: luôn được (người được giao phải có quyền vào số Zalo đó, nếu là nhân viên).
 *  - Nhân viên: cần can_assign và đang thấy hội thoại.
 */
export async function canChangeAssignee(
  db: DB,
  viewer: Viewer,
  conversationId: number,
  targetUserId: number,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const perms = await conversationPerms(db, viewer, conversationId);
  if (!perms.visible) return { ok: false, reason: "Không có quyền với hội thoại này" };
  if (!perms.canAssign) return { ok: false, reason: "Bạn không có quyền giao/nhận khách" };

  const target = (await db.prepare("SELECT id, role, active FROM users WHERE id = ? AND unit_id = ?").get(targetUserId, viewer.unitId)) as
    | { id: number; role: Role; active: number }
    | undefined;
  if (!target || !target.active) return { ok: false, reason: "Nhân viên không tồn tại hoặc đã bị khoá" };

  if (target.role === "staff") {
    const conv = (await db.prepare("SELECT zalo_account_id FROM conversations WHERE id = ?").get(conversationId)) as {
      zalo_account_id: number;
    };
    if (!(await getAccess(db, target.id, conv.zalo_account_id))) {
      return { ok: false, reason: "Nhân viên này chưa được cấp quyền vào số Zalo của hội thoại" };
    }
  }
  return { ok: true };
}

// ---------- Che số điện thoại ----------

// Số di động/cố định Việt Nam: 0xxxxxxxxx, +84xxxxxxxxx, 84xxxxxxxxx; cho phép dấu cách, chấm, gạch giữa các số.
const PHONE_RE = /(?<![\d])(?:\+?84|0)(?:[\s.-]?\d){8,10}(?![\d])/g;

export function maskPhones(text: string): string {
  return text.replace(PHONE_RE, (m) => {
    const digits = m.replace(/\D/g, "");
    return `${"•".repeat(Math.max(digits.length - 3, 0))}${digits.slice(-3)}`;
  });
}

export function maskPhone(phone: string | null): string | null {
  if (!phone) return phone;
  const digits = phone.replace(/\D/g, "");
  return digits.length <= 3 ? "•••" : `${"•".repeat(digits.length - 3)}${digits.slice(-3)}`;
}

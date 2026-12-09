import { bad, notFound } from "./http.ts";
import { now, tx, type DB } from "./db.ts";

/**
 * Chuyển một tài khoản nhân viên / quản trị viên sang đơn vị (cơ sở) khác mà KHÔNG tạo lại tài khoản.
 * Chạy ở phạm vi hệ thống (Quản trị hệ thống), trong MỘT giao dịch: lỗi ở bất kỳ bước nào thì không có gì thay đổi.
 *
 * Giữ nguyên: tên đăng nhập, mật khẩu, tên hiển thị, mã nhân viên, liên hệ, loại tài khoản (admin/nhân viên),
 * lịch sử đăng nhập (đi theo người), tin nhắn nhanh riêng của người đó.
 *
 * Xoá / gỡ (vì gắn với dữ liệu của cơ sở cũ):
 *  - thành viên các phòng ban của cơ sở cũ;
 *  - quyền vào các số Zalo của cơ sở cũ (quyền riêng và quyền gộp);
 *  - khách đang phụ trách: gỡ người phụ trách, ghi nhật ký giao khách lý do 'unit_move' (khách thành "chưa ai phụ trách");
 *  - chức vụ (chức vụ thuộc từng đơn vị); ghim / tắt thông báo / ẩn hội thoại; nhắc nhở chưa phản hồi; đăng ký thông báo đẩy;
 *  - mọi phiên đăng nhập (phải đăng nhập lại; đăng nhập vẫn tự nhận ra đơn vị mới).
 *
 * Lịch sử ở cơ sở cũ (tin đã gửi, nhật ký giao khách, mã ưu đãi đã phát...) vẫn ở lại cơ sở cũ;
 * tin đã gửi giữ tên người gửi dạng chữ để cơ sở cũ vẫn đọc được.
 */
export async function moveUserToUnit(db: DB, userId: number, toUnitId: number) {
  const P = { u: userId, to: toUnitId };
  return tx(db, async () => {
    const user = (await db.prepare("SELECT id, unit_id, username, display_name, role, active, staff_code FROM users WHERE id = ?").get(userId)) as
      | { id: number; unit_id: number | null; username: string; display_name: string; role: string; active: number; staff_code: string | null }
      | undefined;
    if (!user || user.unit_id === null || user.role === "superadmin") throw notFound("Không tìm thấy tài khoản của đơn vị");
    const fromUnitId = Number(user.unit_id);
    const target = (await db.prepare("SELECT id, active FROM units WHERE id = ?").get(toUnitId)) as { id: number; active: number } | undefined;
    if (!target) throw notFound("Không tìm thấy đơn vị đích");
    if (fromUnitId === toUnitId) throw bad("Tài khoản đã thuộc đơn vị này");

    if (await db.prepare("SELECT 1 FROM users WHERE unit_id = ? AND lower(username) = lower(?)").get(toUnitId, user.username)) {
      throw bad(`Đơn vị đích đã có tên đăng nhập “${user.username}”. Đổi tên đăng nhập của một trong hai người trước.`);
    }
    if (user.staff_code && (await db.prepare("SELECT 1 FROM users WHERE unit_id = ? AND lower(staff_code) = lower(?)").get(toUnitId, user.staff_code))) {
      throw bad(`Đơn vị đích đã có mã nhân viên “${user.staff_code}”. Đổi mã của một trong hai người trước.`);
    }
    if (user.role === "admin" && user.active) {
      const others = (await db
        .prepare("SELECT COUNT(*) AS n FROM users WHERE unit_id = ? AND role = 'admin' AND active = 1 AND id <> ?")
        .get(fromUnitId, userId)) as { n: number };
      if (Number(others.n) === 0) throw bad("Đây là quản trị viên duy nhất của đơn vị cũ. Thêm quản trị viên khác cho đơn vị đó trước.");
    }

    const run = (sql: string) => db.prepare(sql).run(P);
    const count = async (sql: string) => Number(((await db.prepare(sql).get(P)) as { n: number }).n);
    /** Khách đang phụ trách: trả về để báo realtime cho cơ sở cũ sau giao dịch. */
    const conversations = ((await db.prepare("SELECT conversation_id FROM conversation_assignees WHERE user_id = :u").all(P)) as { conversation_id: number }[]).map(
      (r) => Number(r.conversation_id),
    );
    const summary = {
      fromUnitId,
      toUnitId,
      departments: await count("SELECT COUNT(*) AS n FROM department_members WHERE user_id = :u"),
      zaloAccess: await count("SELECT COUNT(*) AS n FROM staff_zalo_access WHERE user_id = :u"),
      assignments: conversations.length,
    };

    // 1. Gỡ những gì gắn với cơ sở cũ (khi người dùng còn ở đơn vị cũ để trigger kiểm tra đơn vị đúng)
    const t = now();
    await db
      .prepare(
        `INSERT INTO assignment_log (conversation_id, user_id, action, actor_id, reason, at)
         SELECT conversation_id, user_id, 'unassign', NULL, 'unit_move', ? FROM conversation_assignees WHERE user_id = ?`,
      )
      .run(t, userId);
    for (const table of [
      "conversation_assignees",
      "department_members",
      "staff_direct_access",
      "staff_zalo_access",
      "conversation_pins",
      "conversation_prefs",
      "staff_alerts",
      "push_subscriptions",
    ]) {
      await run(`DELETE FROM ${table} WHERE user_id = :u`);
    }
    // Tin đã gửi ở cơ sở cũ: giữ tên người gửi dạng chữ (cơ sở cũ không còn thấy tài khoản này)
    await run("UPDATE messages SET sender_name = COALESCE(sender_name, (SELECT display_name FROM users WHERE id = :u)) WHERE sent_by_user_id = :u");
    // Tin nhắn nhanh riêng đi theo người; bỏ liên kết người tạo nếu do người khác (của cơ sở cũ) tạo
    await run("UPDATE quick_replies SET created_by = NULL WHERE owner_id = :u AND created_by IS DISTINCT FROM :u");

    // 2. Đổi đơn vị; chức vụ của cơ sở cũ bỏ; mọi phiên đăng nhập hết hiệu lực
    await run("UPDATE users SET unit_id = :to, position_id = NULL, token_version = token_version + 1 WHERE id = :u");
    await run("UPDATE login_events SET unit_id = :to WHERE user_id = :u");
    await run("UPDATE quick_replies SET unit_id = :to WHERE owner_id = :u");
    return { ...summary, conversations };
  });
}

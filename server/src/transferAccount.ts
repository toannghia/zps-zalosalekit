import { now, tx, type DB } from "./db.ts";

/**
 * Chuyển một số Zalo (cùng toàn bộ lịch sử khách của số đó) sang đơn vị khác. Chạy ở phạm vi hệ thống, trong MỘT giao dịch:
 * lỗi ở bất kỳ bước nào thì không có gì thay đổi.
 *
 * Đi theo số Zalo: hội thoại, tin nhắn, lần mua, mã ưu đãi, kịch bản chăm sóc RIÊNG của số, từ khoá cấm riêng,
 * nhật ký nhóm, danh bạ, khách chờ trả lời.
 * Ở lại đơn vị cũ / gỡ bỏ (vì gắn với người, cấu hình của đơn vị cũ):
 *  - quyền của nhân viên và phòng ban trên số này; người phụ trách, lịch sử giao khách, ghim, nhắc nhở;
 *  - liên kết tới dịch vụ, chương trình ưu đãi, kịch bản dùng chung, gửi hàng loạt của đơn vị cũ;
 *  - tên người thao tác trên các bản ghi (tin đã gửi vẫn giữ tên người gửi dạng chữ).
 */
export async function transferZaloAccount(db: DB, accountId: number, toUnitId: number) {
  const P = { acc: accountId, to: toUnitId };
  /** Hội thoại của số này */
  const C = "(SELECT id FROM conversations WHERE zalo_account_id = :acc)";
  /** Kịch bản chăm sóc riêng của số này (kịch bản dùng chung của đơn vị cũ không đi theo) */
  const R = "(SELECT id FROM care_rules WHERE zalo_account_id = :acc)";

  /** Các dòng đi theo số Zalo, theo thứ tự cha trước con (để trigger kiểm tra đơn vị theo bảng cha mới). */
  const MOVED: [string, string][] = [
    ["zalo_accounts", "id = :acc"],
    ["conversations", "zalo_account_id = :acc"],
    ["banned_keywords", "zalo_account_id = :acc"],
    ["care_rules", "zalo_account_id = :acc"],
    ["group_actions", "zalo_account_id = :acc"],
    ["zalo_contacts", "zalo_account_id = :acc"],
    ["messages", `conversation_id IN ${C}`],
    ["purchases", `conversation_id IN ${C}`],
    ["care_sends", `conversation_id IN ${C}`],
    ["vouchers", `conversation_id IN ${C}`],
    ["referrals", `referrer_conversation_id IN ${C}`],
    ["group_cache", `conversation_id IN ${C}`],
    ["reply_waits", `conversation_id IN ${C}`],
    ["voucher_events", `voucher_id IN (SELECT id FROM vouchers WHERE conversation_id IN ${C})`],
    ["orders", `conversation_id IN ${C}`],
    ["order_items", `order_id IN (SELECT id FROM orders WHERE conversation_id IN ${C})`],
    ["order_events", `order_id IN (SELECT id FROM orders WHERE conversation_id IN ${C})`],
    ["invoices", `order_id IN (SELECT id FROM orders WHERE conversation_id IN ${C})`],
    ["order_payments", `order_id IN (SELECT id FROM orders WHERE conversation_id IN ${C})`],
  ];

  return tx(db, async () => {
    const run = (sql: string) => db.prepare(sql).run(P);
    const count = async (sql: string) => Number(((await db.prepare(sql).get(P)) as { n: number }).n);
    const summary = {
      conversations: await count(`SELECT COUNT(*) AS n FROM conversations WHERE zalo_account_id = :acc`),
      messages: await count(`SELECT COUNT(*) AS n FROM messages WHERE conversation_id IN ${C}`),
      vouchers: await count(`SELECT COUNT(*) AS n FROM vouchers WHERE conversation_id IN ${C}`),
    };

    // 1. Gỡ những gì gắn với người / cấu hình của đơn vị cũ
    await run("DELETE FROM staff_direct_access WHERE zalo_account_id = :acc");
    await run("DELETE FROM department_zalo_access WHERE zalo_account_id = :acc");
    await run("DELETE FROM staff_zalo_access WHERE zalo_account_id = :acc");
    for (const t of ["conversation_assignees", "assignment_log", "conversation_pins", "staff_alerts", "blocked_send_log", "group_broadcast_targets"]) {
      await run(`DELETE FROM ${t} WHERE conversation_id IN ${C}`);
    }
    // Giới thiệu chéo với khách của số khác (ở lại đơn vị cũ) không giữ được
    await run(`DELETE FROM referrals WHERE (referrer_conversation_id IN ${C}) <> (referred_conversation_id IN ${C})`);
    // Kịch bản dùng chung của đơn vị cũ: bỏ lịch sử gửi cho khách của số này
    await run(`DELETE FROM care_sends WHERE conversation_id IN ${C} AND rule_id NOT IN ${R}`);
    await run(`UPDATE vouchers SET rule_id = NULL WHERE conversation_id IN ${C} AND rule_id IS NOT NULL AND rule_id NOT IN ${R}`);
    // Lượt dùng chương trình ưu đãi ở lại đơn vị cũ (giữ số liệu), chỉ bỏ liên kết tới khách đã chuyển đi
    await run(`UPDATE promotion_uses SET purchase_id = NULL WHERE purchase_id IN (SELECT id FROM purchases WHERE conversation_id IN ${C})`);
    await run(`UPDATE promotion_uses SET conversation_id = NULL WHERE conversation_id IN ${C}`);
    await run(`UPDATE purchases SET service_id = NULL WHERE conversation_id IN ${C}`);
    // Đơn hàng đi theo khách; món trỏ tới danh mục sản phẩm của đơn vị cũ thì chỉ giữ tên & giá đã chép
    await run(`UPDATE order_items SET product_id = NULL WHERE order_id IN (SELECT id FROM orders WHERE conversation_id IN ${C})`);
    // Phiếu kho theo đơn thuộc kho của đơn vị cũ (ở lại, giữ số liệu nhập xuất tồn), chỉ bỏ liên kết tới đơn đã chuyển đi
    await run(`UPDATE stock_docs SET order_id = NULL WHERE order_id IN (SELECT id FROM orders WHERE conversation_id IN ${C})`);
    // Tin đã gửi: giữ tên người gửi dạng chữ rồi bỏ liên kết tới tài khoản của đơn vị cũ
    await run(`UPDATE messages m SET sender_name = COALESCE(m.sender_name, u.display_name)
               FROM users u WHERE u.id = m.sent_by_user_id AND m.conversation_id IN ${C}`);

    // Mọi cột trỏ tới người dùng (người tạo, người thao tác...) trên các dòng đi theo số: bỏ liên kết
    const userCols = (await db
      .prepare(
        `SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
         FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
         WHERE c.contype = 'f' AND c.confrelid = 'users'::regclass AND NOT a.attnotnull`,
      )
      .all()) as { tbl: string; col: string }[];
    for (const [table, where] of MOVED) {
      for (const { col } of userCols.filter((x) => x.tbl === table)) {
        await run(`UPDATE ${table} SET ${col} = NULL WHERE (${where}) AND ${col} IS NOT NULL`);
      }
    }

    // 2. Đổi đơn vị, cha trước con
    for (const [table, where] of MOVED) await run(`UPDATE ${table} SET unit_id = :to WHERE ${where}`);
    await db.prepare("UPDATE zalo_accounts SET updated_at = ? WHERE id = ?").run(now(), accountId);
    return summary;
  });
}

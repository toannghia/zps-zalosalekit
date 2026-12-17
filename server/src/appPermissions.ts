/**
 * Quyền chức năng (gắn với CHỨC VỤ): được dùng trang / thao tác quản lý nào trong đơn vị.
 *
 * Phân quyền SaleKit có hai lớp:
 *  - Chức vụ → quyền chức năng (danh mục dưới đây). Quản trị viên luôn có mọi quyền.
 *  - Phòng ban + quyền cấp riêng → phạm vi dữ liệu: được dùng số Zalo nào, thấy khách nào, gửi tin, xem số điện thoại…
 * Nhân viên chưa có chức vụ vẫn làm việc bình thường (Tin nhắn, Danh bạ, xác nhận mã ưu đãi theo quyền trên số Zalo);
 * quyền chức năng chỉ mở thêm các trang quản lý.
 */
export const APP_PERMISSIONS = [
  { code: "VOUCHER_MANAGE", short: "Quản lý mã ưu đãi", group: "Ưu đãi", label: "Quản lý mã ưu đãi: danh sách mã, phát mã, huỷ / gia hạn / hoàn tác, báo cáo" },
  { code: "PROMOTION_MANAGE", short: "Chương trình khuyến mãi", group: "Ưu đãi", label: "Tạo và quản lý chương trình khuyến mãi" },
  { code: "ORDER_MANAGE", short: "Quản lý đơn hàng", group: "Bán hàng", label: "Đơn hàng: xem và xử lý mọi đơn của đơn vị (kể cả khách mình không phụ trách), hoá đơn, đối soát tiền chuyển khoản, sửa nhanh số tồn" },
  { code: "STOCK_MANAGE", short: "Kho hàng", group: "Bán hàng", label: "Kho hàng: tạo hàng hoá, phiếu nhập / xuất / kiểm kê, huỷ phiếu, báo cáo nhập – xuất – tồn" },
  { code: "CARE_MANAGE", short: "Chăm sóc tự động", group: "Chăm sóc khách", label: "Chăm sóc tự động: kịch bản, dịch vụ, lịch gửi, giới thiệu bạn bè" },
  { code: "AI_MANAGE", short: "Trợ lý AI", group: "Chăm sóc khách", label: "Trợ lý AI tự trả lời: bật AI cho đơn vị, khoá API, kiến thức & câu hỏi thường gặp, nhật ký" },
  { code: "INTEGRATION_MANAGE", short: "Kết nối máy bán hàng", group: "Chăm sóc khách", label: "Kết nối máy bán hàng (POS) và nhập lần mua" },
  { code: "ZALO_ACCOUNT_MANAGE", short: "Quản lý số Zalo", group: "Zalo", label: "Liên kết, kết nối lại, ngắt và gỡ số Zalo" },
  { code: "GROUP_MANAGE", short: "Nhóm Zalo & gửi hàng loạt", group: "Zalo", label: "Nhóm Zalo: đồng bộ, tạo nhóm, gửi tin hàng loạt" },
  { code: "KEYWORD_MANAGE", short: "Từ khoá cấm", group: "Kiểm soát", label: "Từ khoá cấm và danh sách vi phạm" },
  { code: "SLA_MANAGE", short: "Phản hồi khách", group: "Kiểm soát", label: "Phản hồi khách: thống kê nhân viên, cài đặt nhắc nhở" },
  { code: "STAFF_MANAGE", short: "Nhân viên & chức vụ", group: "Tổ chức", label: "Thêm, sửa nhân viên; phòng ban; chức vụ" },
  { code: "UNIT_MANAGE", short: "Thông tin đơn vị", group: "Tổ chức", label: "Sửa thông tin, logo đơn vị và cài đặt thanh toán (tài khoản nhận tiền, tự gửi hoá đơn, webhook ngân hàng)" },
] as const;

export type AppPermission = (typeof APP_PERMISSIONS)[number]["code"];
export const ALL_PERMISSIONS: AppPermission[] = APP_PERMISSIONS.map((p) => p.code);
const KNOWN = new Set<string>(ALL_PERMISSIONS);

/** Lọc danh sách quyền từ dữ liệu vào / cơ sở dữ liệu: chỉ giữ mã hợp lệ, bỏ trùng, theo thứ tự danh mục. */
export function cleanPermissions(list: unknown): AppPermission[] {
  if (!Array.isArray(list)) return [];
  const set = new Set(list.filter((x): x is string => typeof x === "string" && KNOWN.has(x)));
  return ALL_PERMISSIONS.filter((p) => set.has(p));
}

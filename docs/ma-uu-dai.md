# Mã ưu đãi: quản lý và xác nhận

Mã ưu đãi có dạng `ZPS-XXXXXX` và gắn với **một khách**. Khách gộp theo SĐT thì dùng chung mã trên mọi số Zalo.

Mã được cấp theo 3 cách:

- **Kịch bản chăm sóc** có bật "Kèm mã ưu đãi". Mã chỉ được tạo khi tin thật sự gửi đi; gửi lỗi thì mã tự huỷ.
- **Giới thiệu bạn bè**: quà chào mừng cho người được giới thiệu và quà cảm ơn cho người giới thiệu.
- **Cấp tay**: admin cấp trong khung chat của khách.

Mọi việc với mã nằm ở trang **🎟 Mã ưu đãi** trên thanh bên trái. Nhân viên và admin đều mở được trang này.

## 1. Xác nhận mã tại quầy

1. Khách đọc hoặc đưa mã. Nhập vào ô **Mã ưu đãi khách đưa**, bấm **Kiểm tra**. Chữ thường hay hoa đều được.
2. Màn hình hiện khách, ưu đãi, hạn dùng, nguồn mã và trạng thái.
3. Nhập **tổng hoá đơn** (trước giảm). Có thể ghi thêm số hoá đơn hoặc dịch vụ.
   - Hệ thống tính ngay số tiền giảm và số khách phải trả.
   - Nếu hoá đơn chưa đủ mức tối thiểu, nút xác nhận bị khoá.
4. Bấm **Xác nhận dùng mã**.
   - Mã chuyển sang "Đã dùng".
   - Hệ thống tự ghi một **lần mua** cho khách. Lần mua này dùng để nhắc khách quay lại và tính tỉ lệ quay lại.
   - Nếu đây là lần mua đầu của khách được giới thiệu, người giới thiệu được thưởng quà.

Hệ thống từ chối các trường hợp: mã không tồn tại, mã đã dùng, mã hết hạn, mã đã huỷ, hoá đơn chưa đủ tối thiểu. Hai người bấm xác nhận cùng một mã cùng lúc thì chỉ một lần được tính.

Cách khác để dùng mã:

- Bấm **Dùng** ngay trong panel *Chăm sóc khách* của khung chat.
- Để máy POS tự xác nhận khi gửi đơn có `voucherCode` (xem [tich-hop-pos.md](tich-hop-pos.md)).
- Mở thẳng một mã bằng đường dẫn `#/vouchers?code=ZPS-XXXXXX`.

### Ai được xác nhận

| Người | Tra & xác nhận được mã của |
|---|---|
| Admin | Mọi khách |
| Nhân viên có quyền **Gửi tin** | Khách mình thấy trong hộp thư (như trước) |
| Nhân viên có quyền **Xác nhận mã ưu đãi** trên một số Zalo | **Mọi khách** của số Zalo đó, kể cả khách không phụ trách. Dành cho thu ngân/lễ tân. Người này vẫn không mở được hội thoại nếu không có quyền xem. |
| Nhân viên chỉ xem | Xem được mã, không xác nhận được |

Không có quyền với khách thì hệ thống báo "Không tìm thấy mã", để không lộ là mã có tồn tại.

Bật quyền ở **Nhân viên & phân quyền → Phân quyền → Xác nhận mã ưu đãi**. Preset *Lễ tân / CSKH trực* bật sẵn quyền này.

## 2. Đã xác nhận (đối soát cuối ca)

Tab **🧾 Đã xác nhận** liệt kê các mã đã xác nhận trong một ngày: giờ, mã, khách, hoá đơn, tiền giảm, người xác nhận, ghi chú. Dòng tổng cho biết số mã, tổng hoá đơn và tổng tiền đã giảm.

- Nhân viên chỉ thấy các mã **mình** đã xác nhận.
- Admin bật "Tất cả nhân viên" để xem toàn bộ, gồm cả mã máy POS xác nhận.

## 3. Danh sách mã (admin)

Lọc theo trạng thái, nguồn, ngày cấp hoặc ngày dùng. Tìm theo mã hoặc tên khách. **⬇ Xuất Excel (CSV)** xuất đúng theo bộ lọc đang chọn.

Bấm **Chi tiết** để xem toàn bộ **lịch sử mã** (cấp → xác nhận → hoàn tác → gia hạn → huỷ: ai làm, lúc nào, bao nhiêu tiền) và thao tác:

| Thao tác | Khi nào | Kết quả |
|---|---|---|
| Xác nhận dùng | Mã còn hiệu lực | Như mục 1 |
| ⏳ Gia hạn | Mã còn hiệu lực hoặc **đã hết hạn** | Hạn mới = N ngày tính từ hôm nay (1–365). Mã hết hạn được dùng lại. |
| Huỷ mã | Mã chưa dùng | Cần lý do. Mã đã huỷ không dùng và không gia hạn được nữa. |
| ↩️ Hoàn tác lần dùng | Mã đã dùng | Cần lý do. Mã trở lại "Còn hiệu lực" (hoặc "Hết hạn" nếu đã quá hạn) và lần mua ghi lúc xác nhận bị xoá. Mã do máy POS xác nhận chỉ được trả về chưa dùng; **đơn POS giữ nguyên**. Quà cảm ơn người giới thiệu, nếu đã cấp, **không** tự thu hồi. Admin tự huỷ mã đó nếu cần. |

## 4. Báo cáo (admin)

Chọn khoảng **ngày cấp mã** (mặc định từ đầu tháng). Báo cáo gồm:

- **Số liệu tổng**: đã cấp (không tính mã đã huỷ), đã dùng, tỉ lệ dùng, số mã dùng qua POS, còn hiệu lực, hết hạn, huỷ, doanh thu hoá đơn có mã, tổng tiền đã giảm.
- **Theo nguồn cấp mã**: từng kịch bản, quà giới thiệu, cấp tay. Dùng để biết kịch bản nào kéo khách quay lại tốt.
- **Theo người xác nhận**: dùng để đối soát thu ngân.

## 5. API

| Phương thức | Đường dẫn | Quyền |
|---|---|---|
| GET | `/api/vouchers/:code` | Theo bảng mục 1. Trả về mã, `events` (lịch sử), `canRedeem`, `chatId` |
| POST | `/api/vouchers/:code/redeem` | `{ billVnd, note?, serviceId?, recordPurchase? }` |
| GET | `/api/voucher-redemptions?day=YYYY-MM-DD&all=1` | Nhân viên: của mình. Admin: `all=1` là tất cả |
| GET | `/api/care/vouchers?status=&q=&origin=&dateField=issued\|redeemed&from=&to=` | Admin, tối đa 500 dòng |
| GET | `/api/care/vouchers/stats?from=&to=` | Admin |
| GET | `/api/care/vouchers/export.csv?…` | Admin, cùng bộ lọc với danh sách |
| POST | `/api/vouchers/:code/extend` | Admin, `{ days }` |
| POST | `/api/vouchers/:code/void` | Admin, `{ reason? }` |
| POST | `/api/vouchers/:code/unredeem` | Admin, `{ reason }` (bắt buộc) |

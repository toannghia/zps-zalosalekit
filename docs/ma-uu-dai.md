# Mã ưu đãi: quản lý và xác nhận

Mã ưu đãi có dạng `ZPS-XXXXXX` và gắn với **một khách**. Khách gộp theo SĐT thì dùng chung mã trên mọi số Zalo.

Mã được cấp theo 3 cách:

- **Kịch bản chăm sóc** có bật "Kèm mã ưu đãi". Mã chỉ được tạo khi tin thật sự gửi đi; gửi lỗi thì mã tự huỷ.
- **Giới thiệu bạn bè**: quà chào mừng cho người được giới thiệu và quà cảm ơn cho người giới thiệu.
- **Cấp tay**: admin cấp trong khung chat của khách.

Ngoài ra admin có thể tạo **chương trình khuyến mãi** với một **mã chung** cho mọi khách (VD `TET2027`), xem mục 5.

Mọi việc với mã nằm ở trang **🎟 Mã ưu đãi** trên thanh bên trái. Nhân viên và admin đều mở được trang này.

## 1. Xác nhận mã tại quầy

1. Khách đọc hoặc đưa mã. Nhập vào ô **Mã ưu đãi khách đưa**, bấm **Kiểm tra**. Chữ thường hay hoa đều được. Nếu đó là mã khuyến mãi chung, màn hình chuyển sang cách áp mã ở mục 5.2.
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

## 5. Chương trình khuyến mãi – mã chung (admin tạo, mọi thu ngân áp mã)

Mã ưu đãi ở các mục trên là **mã riêng**: một mã cho một khách. Chương trình khuyến mãi dùng **một mã chung** (VD `TET2027`, `KHAITRUONG`) để in lên poster, đăng fanpage, gửi vào nhóm Zalo. Khách nào đọc mã cũng được giảm, trong giới hạn bạn đặt.

### 5.1 Tạo và quản lý

Tab **🏷 Chương trình KM** → **+ Tạo chương trình**:

| Ô | Ghi chú |
|---|---|
| Tên chương trình | VD "Tết 2027 – giảm 20%" |
| Mã khuyến mãi | 3–20 ký tự, chữ không dấu, số, dấu gạch ngang. Không trùng mã khác trong cùng đơn vị (đơn vị khác có thể dùng cùng mã). Đã có lượt dùng thì không đổi được mã. |
| Loại ưu đãi | Giảm theo % (1–100%, có thể đặt **giảm tối đa**) hoặc giảm số tiền |
| Hoá đơn tối thiểu | Để 0 nếu không yêu cầu |
| Từ ngày → Đến hết ngày | Tính theo giờ Việt Nam. Trước ngày bắt đầu mã báo "chưa bắt đầu". |
| Tổng số lượt | Bỏ trống = không giới hạn. Đủ lượt thì chương trình tự "Hết lượt". |
| Số lượt mỗi khách | Bỏ trống = không giới hạn. Có giới hạn thì **bắt buộc chọn khách** khi áp mã. Tính gộp theo SĐT (khách nhắn nhiều số Zalo vẫn là một khách). |

Trạng thái: **Sắp diễn ra**, **Đang chạy**, **Tạm dừng**, **Hết lượt**, **Hết hạn**, **Đã kết thúc**. Thao tác trên danh sách:

- **Tạm dừng / Chạy tiếp**: tạm ngưng nhận mã mà không mất số liệu.
- **Kết thúc**: dừng hẳn (có thể **Mở lại**).
- **Sửa**: đổi tên, ưu đãi, thời gian, giới hạn. Gia hạn chương trình bằng cách sửa "Đến hết ngày".
- **Xoá**: chỉ khi chưa có lượt dùng nào. Đã có lượt dùng thì bấm Kết thúc.

### 5.2 Áp mã tại quầy

1. Nhập mã vào ô **Mã ưu đãi khách đưa** như mã thường, bấm **Kiểm tra**.
2. Màn hình hiện chương trình, ưu đãi, thời gian và số lượt còn lại.
3. **Chọn khách**: gõ tên hoặc số điện thoại (từ 6 số). Bắt buộc nếu chương trình giới hạn lượt mỗi khách. Không bắt buộc thì có thể để trống (khách lẻ). Chọn khách thì hệ thống ghi một **lần mua** cho khách, giống mã riêng.
4. Nhập tổng hoá đơn: hệ thống tính số tiền giảm (đã áp mức giảm tối đa) và số khách trả. Bấm **Xác nhận áp mã**.

Ai được áp mã: admin và nhân viên có quyền **Gửi tin** hoặc **Xác nhận mã ưu đãi** trên ít nhất một số Zalo. Nhân viên chỉ tìm được khách mình thấy hoặc khách của số Zalo mình có quyền xác nhận mã. SĐT hiện ra đã che bớt.

Lượt dùng mã khuyến mãi hiện trong tab **🧾 Đã xác nhận** (nhãn 🏷 KM) và được cộng vào dòng tổng. Máy POS gửi đơn có `voucherCode` là mã chung thì hệ thống cũng ghi một lượt dùng cho khách theo SĐT.

### 5.3 Thống kê

Bấm **📊 Thống kê** ở một chương trình:

- **Số liệu tổng**: lượt dùng (còn bao nhiêu lượt), số khách, **khách mới** (lần đầu nhắn tin từ khi chương trình bắt đầu), lượt khách lẻ, doanh thu hoá đơn, trung bình mỗi hoá đơn, tổng tiền đã giảm và tỉ lệ trên doanh thu.
- **Theo ngày** và **theo người xác nhận** (gồm máy POS).
- **Lượt dùng gần đây**, mỗi dòng có nút **Hoàn tác** (cần lý do): trả lại lượt và xoá lần mua đã ghi. Đơn POS giữ nguyên.
- **⬇ Xuất CSV** toàn bộ lượt dùng, kể cả lượt đã hoàn tác.

Đầu tab **🏷 Chương trình KM** có số liệu gộp mọi chương trình: số chương trình đang chạy, tổng lượt dùng, doanh thu, tiền đã giảm.

## 6. API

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
| GET, POST | `/api/promotions` | Admin. Tạo: `{ name, code, kind, value, maxDiscountVnd?, minSpendVnd, startDate, endDate, maxUses?, perCustomer?, note? }` (ngày dạng `YYYY-MM-DD`) |
| GET, PATCH, DELETE | `/api/promotions/:id` | Admin. GET trả thêm `report` (thống kê) và `uses` (500 lượt gần nhất). DELETE chỉ khi chưa có lượt dùng |
| POST | `/api/promotions/:id/status` | Admin, `{ status: "active" \| "paused" \| "ended" }` |
| GET | `/api/promotions/:id/uses.csv` | Admin |
| POST | `/api/promotion-uses/:id/revert` | Admin, `{ reason }` |
| GET | `/api/promo-codes/:code` | Admin hoặc nhân viên có quyền gửi tin / xác nhận mã |
| GET | `/api/promo-codes/customers?q=` | Như trên. Tìm khách theo tên hoặc SĐT |
| POST | `/api/promo-codes/:code/redeem` | Như trên, `{ billVnd, conversationId?, note? }` |

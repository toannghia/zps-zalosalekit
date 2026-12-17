# Hoá đơn, mã QR thanh toán và tự ghi nhận tiền về

## Luồng tự động

1. Nhân viên lên đơn trong khung chat → bấm **Xác nhận đơn**.
2. SaleKit trừ kho (ghi phiếu kho "Theo đơn hàng"), xuất hoá đơn `HD000123` và — nếu bật **Tự gửi hoá đơn khi xác nhận đơn** — nhắn cho khách qua Zalo:
   - tin hoá đơn (món, tiền, còn phải trả, tài khoản nhận tiền, nội dung CK),
   - ảnh **mã VietQR** đúng số tiền còn phải trả, nội dung chuyển khoản = mã hoá đơn.
3. Khách quét mã bằng app ngân hàng bất kỳ và chuyển.
4. Ngân hàng báo tiền về qua webhook (SePay / Casso) → SaleKit khớp mã `HD…` (hoặc `DH…`) trong nội dung CK, cộng vào "đã thanh toán" của đơn, và (nếu bật) nhắn khách "Shop đã nhận …".
5. Khoản tiền không có mã nằm ở **Bán hàng → Hoá đơn → Tiền về chưa khớp đơn** để gán tay.

Đơn đổi tiền hoặc bị huỷ thì hoá đơn cũ tự huỷ; gửi lại sẽ xuất hoá đơn mới (mã mới, QR mới).

Mã QR được tạo ngay trên máy chủ SaleKit (chuẩn EMVCo/NAPAS 247), không gọi dịch vụ ngoài.

## Cài đặt (Bán hàng → Cài đặt thanh toán)

Cần quyền **Thông tin đơn vị**.

- Ngân hàng, số tài khoản, tên chủ tài khoản. Quét thử mã QR mẫu để chắc chắn đúng tài khoản.
- Tự gửi hoá đơn khi xác nhận đơn / tự nhắn khách khi nhận tiền.
- **Tạo khoá webhook** (chỉ hiện một lần).

## Khai báo webhook

Địa chỉ: `https://<tên miền SaleKit>/api/integrations/payments` (phương thức `POST`, JSON).

| Dịch vụ | Cách xác thực |
|---|---|
| SePay | Kiểu chứng thực "API Key", dán khoá → SePay gửi `Authorization: Apikey <khoá>` |
| Casso | Header `x-api-key: <khoá>` (hoặc `Authorization: Bearer <khoá>`) |
| Hệ thống khác | Header `x-api-key`, thân `{ "ref": "mã giao dịch", "amount": 485000, "content": "HD000001" }` |

Dữ liệu nhận được:

- SePay: `{ id, transferType: "in", transferAmount, content }` (giao dịch tiền ra bị bỏ qua)
- Casso: `{ data: [{ id, amount, description }] }`

Mỗi giao dịch chỉ ghi một lần (theo mã giao dịch), nên dịch vụ gửi lại cũng không cộng trùng. Trả về `{ "success": true, "results": [...] }`.

## Kho hàng (Bán hàng → Kho hàng)

Cần quyền **Kho hàng** (người có quyền "Quản lý đơn hàng" được xem).

- Hàng hoá: hàng từ danh mục sản phẩm Zalo và hàng tự thêm (mã hàng, đơn vị tính, giá bán, giá vốn).
- Phiếu: nhập (giá vốn bình quân gia quyền), xuất, kiểm kê (nhập số đếm thực tế), huỷ phiếu (lập phiếu đảo, giữ lịch sử).
- Báo cáo nhập – xuất – tồn theo kỳ, tải về CSV mở bằng Excel.

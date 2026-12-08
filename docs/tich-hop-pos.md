# Tích hợp phần mềm bán hàng (POS, VD ZENPOS) → SaleKit

Mỗi khi khách thanh toán, POS gửi đơn hàng sang SaleKit. SaleKit dùng đơn đó để:

1. **Ghi lần mua** cho khách: khớp khách theo SĐT với hội thoại Zalo 1-1. Lần mua này dùng để nhắc khách quay lại theo chu kỳ dịch vụ, hỏi thăm sau khi mua, và tính tỉ lệ quay lại.
2. **Đánh dấu mã ưu đãi đã dùng**, nếu đơn có dùng mã `ZPS-XXXXXX` mà SaleKit đã cấp.
3. **Ghi nhận giới thiệu bạn bè**: lần mua đầu của khách được giới thiệu sẽ tự cấp quà cảm ơn cho người giới thiệu.

## 1. Lấy khoá

Admin vào **🤖 Chăm sóc tự động → Giới thiệu bạn & POS → Tạo khoá**.

- Khoá có dạng `zps_…` và **chỉ hiện một lần**. Hãy lưu ngay vào cấu hình của POS.
- SaleKit chỉ lưu bản băm (sha256) của khoá. Nếu làm mất khoá, bấm **Tạo khoá mới**: khoá cũ hết hiệu lực ngay.
- Bấm **Thu hồi** để ngắt tích hợp.
- Mỗi đơn vị (cửa hàng) có khoá riêng. Đơn gửi bằng khoá của đơn vị nào chỉ ghi vào khách, mã ưu đãi và mã khuyến mãi của đơn vị đó.

## 2. Gửi đơn

```
POST {SALEKIT_URL}/api/integrations/purchases
Content-Type: application/json
x-api-key: zps_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

```json
{
  "orders": [
    {
      "ref": "HD-000123",
      "phone": "0901234567",
      "service": "Uốn tóc",
      "amountVnd": 450000,
      "date": "2026-12-02T14:30:00+07:00",
      "voucherCode": "ZPS-7KQ2MD",
      "billVnd": 500000
    }
  ]
}
```

| Trường | Bắt buộc | Ý nghĩa |
|---|---|---|
| `ref` | ✔ | Mã đơn duy nhất phía POS (tối đa 100 ký tự). Gửi lại cùng `ref` sẽ **không** ghi trùng. |
| `phone` | ✔ | SĐT khách. Chấp nhận `0901…`, `+84901…`, `84901…`, có dấu cách hoặc dấu chấm. |
| `date` hoặc `performedAt` | ✔ | Thời điểm mua. `date` nhận `YYYY-MM-DD`, `DD/MM/YYYY` (hiểu là 12:00 giờ VN) hoặc ISO đầy đủ. `performedAt` là mili-giây epoch. |
| `service` | | Tên dịch vụ/sản phẩm chính. Nếu chưa có trong danh mục, SaleKit tự tạo (chưa có chu kỳ nhắc; admin đặt sau ở tab **Dịch vụ & lần mua**). |
| `amountVnd` | | Số tiền khách trả (sau giảm giá). |
| `voucherCode` | | Mã ưu đãi SaleKit khách đã dùng cho đơn này: mã riêng của khách, hoặc mã chung của một chương trình khuyến mãi (ghi một lượt dùng cho khách theo SĐT, kiểm tra thời gian và giới hạn lượt). |
| `billVnd` | | Giá trị hoá đơn **trước** giảm, dùng để kiểm điều kiện "hoá đơn tối thiểu" của mã. Nếu không gửi, SaleKit dùng `amountVnd`. |

Mỗi lần gửi được tối đa **500 đơn**. Nên gửi ngay khi thanh toán xong, hoặc gửi theo lô vài phút một lần.

## 3. Kết quả

```json
{
  "received": 1,
  "created": 1,
  "results": [{ "ref": "HD-000123", "status": "created", "voucher": "redeemed" }]
}
```

| `status` | Ý nghĩa | POS nên làm gì |
|---|---|---|
| `created` | Đã ghi lần mua | — |
| `duplicate` | `ref` này đã ghi trước đó | Coi như thành công |
| `no_customer` | Không có khách Zalo nào có SĐT này | Bỏ qua. Khách chưa nhắn Zalo với shop, hoặc nhân viên chưa lưu SĐT vào hội thoại. |
| `invalid` | Thiếu `ref` hoặc `phone`, ngày sai, hoặc tiền âm | Sửa dữ liệu rồi gửi lại |

Trường `voucher` chỉ có khi đơn có `voucherCode`:

- `redeemed`: mã đã được đánh dấu là đã dùng.
- `rejected: <lý do>`: SaleKit không đánh dấu mã. Lý do có thể là mã không thuộc khách này, mã đã dùng, đã hết hạn, đã huỷ, hoặc hoá đơn chưa đủ mức tối thiểu.

Mã bị từ chối **không** làm hỏng đơn: lần mua vẫn được ghi.

Mã lỗi HTTP:

- `401`: thiếu hoặc sai khoá.
- `400`: body không có `orders` hoặc có quá 500 đơn.

## 4. Lưu ý

- **Khớp khách theo SĐT**: chỉ xét hội thoại 1-1 đã có SĐT. Nếu cùng một SĐT có nhiều hội thoại (khách nhắn với nhiều số Zalo của shop), SaleKit coi đó là **một khách** và ghi **một** lần mua vào hội thoại khách nhắn gần nhất. Lần mua, mã ưu đãi hiển thị chung ở mọi hội thoại của khách.
- **Kiểm tra mã khi bán**: POS có thể tra trước với `GET /api/vouchers/{code}`. API này cần phiên đăng nhập SaleKit của nhân viên, nên phù hợp với màn hình SaleKit hơn là gọi từ POS. Cách đơn giản nhất là thu ngân nhập mã vào POS, rồi POS gửi kèm `voucherCode` trong đơn.
- **Bảo mật**:
  - chỉ gọi qua HTTPS;
  - không nhúng khoá vào ứng dụng chạy trên máy khách hoặc trình duyệt; khoá chỉ nằm ở máy chủ POS;
  - thu hồi khoá khi đổi nhà cung cấp POS.

## 5. Thử nhanh

```bash
curl -s -X POST http://localhost:4000/api/integrations/purchases \
  -H 'content-type: application/json' -H "x-api-key: $ZPS_KEY" \
  -d '{"orders":[{"ref":"TEST-1","phone":"0901234567","service":"Gội đầu","amountVnd":100000,"date":"2026-12-02"}]}'
```

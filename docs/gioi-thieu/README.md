# ZPS SaleKit

**Một số Zalo, cả đội cùng chăm sóc khách. Khách cũ tự quay lại.**

*Một sản phẩm của ZPS – Zero Point Systems · From Zero To Possibilities.*

> 🎬 Video giới thiệu: [gioi-thieu-zps-salekit.mp4](../video/gioi-thieu-zps-salekit.mp4) · 📘 Hướng dẫn sử dụng chi tiết: [huong-dan-su-dung](../huong-dan-su-dung/README.md)

---

## 1. Vấn đề của các cửa hàng bán qua Zalo cá nhân

Spa, salon, phòng khám, cửa hàng thời trang… phần lớn chăm sóc khách qua **Zalo cá nhân**, vì khách quen dùng Zalo hơn mọi kênh khác. Nhưng khi đội ngũ lớn dần:

| Khó khăn | Hậu quả |
|---|---|
| 📱 Chuyền tay điện thoại, đưa mật khẩu Zalo cho nhân viên | Không kiểm soát được ai đang dùng số Zalo của shop |
| ❓ Không biết ai đã trả lời khách nào | Khách bị trả lời trùng, hoặc bị bỏ sót |
| 🔓 Nhân viên nghỉ việc | Mang theo danh sách khách, số điện thoại khách |
| 💤 Khách mua xong là thôi | Không ai nhớ nhắc khách quay lại, chúc sinh nhật, tặng ưu đãi |
| 🎟 Phát mã giảm giá bằng tay | Không biết mã nào đã dùng, ai xác nhận, chương trình nào hiệu quả |

## 2. Giải pháp

ZPS SaleKit gom **mọi số Zalo của shop** về một màn hình trên trình duyệt. Mỗi nhân viên đăng nhập bằng **tài khoản riêng**, không cần biết mật khẩu Zalo, và chỉ thấy đúng phần việc của mình. Trên nền đó, hệ thống **tự động chăm sóc khách cũ** một cách an toàn.

![Hộp thư chung](../huong-dan-su-dung/images/07-hop-thu.png)

## 3. Tính năng chính

### 3.1 Chat Zalo cho cả đội

- **Liên kết số Zalo bằng mã QR**, giống đăng nhập Zalo trên máy tính. Không lưu mật khẩu Zalo.
- **Hộp thư chung theo thời gian thực** cho nhiều số Zalo; lọc khách chưa đọc, chưa trả lời, chưa phân công.
- **Ghi rõ ai gửi tin** dưới mỗi tin nhắn.
- **Một khách, nhiều số Zalo**: cùng số điện thoại nhắn tới nhiều số của shop vẫn được nhận ra là một khách.

### 3.2 Phân quyền và bảo vệ dữ liệu khách

- **6 quyền trên từng số Zalo**: thấy khách chưa phân công, gửi tin, xem số điện thoại, nhận/giao khách, quản lý nhóm Zalo, xác nhận mã ưu đãi. Có sẵn mẫu quyền **Lễ tân**, **Sale / KTV**, **Chỉ xem**.
- **Che số điện thoại** của khách, kể cả khi khách gõ số trong tin nhắn.
- **Chặn từ khoá cấm** (VD "chuyển khoản riêng") trước khi tin tới khách; ghi lại để quản lý xem.
- **Bàn giao khách một thao tác** khi nhân viên nghỉ việc; khoá tài khoản là đăng xuất ngay.

![Phân quyền nhân viên](../huong-dan-su-dung/images/06-phan-quyen.png)

### 3.3 Chăm sóc khách tự động

- Tự chia khách theo nhóm: **sinh nhật hôm nay**, **vừa mua**, **đến hạn quay lại** theo chu kỳ dịch vụ, **hỏi nhưng chưa chốt**, **lâu chưa quay lại**, **ngủ đông**.
- **Kịch bản** nhiều biến thể nội dung, cá nhân hoá bằng tên khách, dịch vụ, số ngày.
- **Chuỗi nhiều bước sau mua** (D+1 hỏi cảm nhận, D+7 hỏi thăm, D+30 tặng mã mời quay lại), tự dừng khi khách đã trả lời.
- **Gửi qua chính số Zalo đang chăm khách**, giãn nhịp an toàn: giờ yên lặng, giới hạn mỗi số mỗi ngày, mỗi khách mỗi tuần, không chen vào cuộc trò chuyện đang diễn ra, khách xin dừng là dừng.
- **Đo hiệu quả**: tỉ lệ khách phản hồi, quay lại mua, dùng mã, theo từng kịch bản.

![Chuỗi chăm sóc sau mua](../huong-dan-su-dung/images/17-chuoi-sau-mua.png)

### 3.4 Mã ưu đãi và giới thiệu bạn bè

- **Mã ưu đãi riêng cho từng khách** (giảm % hoặc số tiền, hạn dùng, hoá đơn tối thiểu), tự kèm trong tin chăm sóc hoặc cấp tay.
- **Thu ngân xác nhận mã tại quầy**: kiểm tra đúng khách, còn hạn, đủ hoá đơn; tự tính tiền giảm và ghi lần mua.
- **Quản lý mã**: lịch sử từng mã, gia hạn, huỷ, hoàn tác khi xác nhận nhầm; **báo cáo** theo nguồn cấp và theo người xác nhận; xuất Excel.
- **Giới thiệu bạn bè**: bạn mới nhận quà chào mừng, người giới thiệu nhận quà cảm ơn khi bạn mua lần đầu.
- **Kết nối máy bán hàng (POS)**: đơn hàng tự đổ về, mã ưu đãi tự đánh dấu đã dùng.

![Xác nhận mã tại quầy](../huong-dan-su-dung/images/23-xac-nhan-ma.png)

### 3.5 Quản lý nhóm Zalo

- Xem thành viên, **duyệt người xin vào nhóm**, thêm/xoá thành viên, đổi cài đặt nhóm ngay trong khung chat.
- **Gửi tin, bình chọn, ghi chú vào nhiều nhóm** cùng lúc, hẹn giờ, giãn nhịp an toàn.
- **Nhật ký** mọi thao tác trên nhóm.

![Gửi bình chọn vào nhiều nhóm](../huong-dan-su-dung/images/29-gui-nhieu-nhom.png)

## 4. Lợi ích theo vai trò

| Vai trò | Được gì |
|---|---|
| **Chủ shop / quản lý** | Nắm toàn bộ khách và tin nhắn; giữ dữ liệu khách khi nhân viên nghỉ; khách cũ được nhắc quay lại đều đặn; biết chương trình ưu đãi nào hiệu quả |
| **Lễ tân / CSKH trực** | Một màn hình cho mọi số Zalo; nhận khách mới và giao cho đúng người; xác nhận mã tại quầy trong vài giây |
| **Sale / kỹ thuật viên** | Chỉ thấy khách của mình, không bị rối; có ghi chú, lịch sử mua, mã ưu đãi của khách ngay cạnh khung chat |
| **Khách hàng** | Được trả lời nhanh, không bị bỏ sót; nhận lời chúc, lời nhắc và ưu đãi đúng lúc, không bị spam |

## 5. Một ngày làm việc với ZPS SaleKit

1. **8:30** Khách mới nhắn vào số hotline. Lễ tân chào khách, giao cho Lan bên sale.
2. **9:00** Lan tư vấn, chốt lịch. Số điện thoại khách được che, Lan không chép ra ngoài được.
3. **10:00** Hệ thống tự gửi lời chúc sinh nhật kèm mã giảm 15% cho khách sinh hôm nay, và nhắc chị Hà đã 21 ngày chưa gội đầu dưỡng sinh.
4. **15:00** Chị Hà đến shop, đưa mã. Thu ngân nhập mã, nhập hoá đơn, bấm xác nhận. Lần mua được ghi lại; 21 ngày sau hệ thống lại nhắc.
5. **Cuối tháng** Chủ shop xem báo cáo: bao nhiêu khách quay lại nhờ tin nhắc, mã nào được dùng nhiều, ai xác nhận bao nhiêu mã.

## 6. An toàn

- **Không lưu mật khẩu Zalo**; phiên đăng nhập Zalo được mã hoá trên máy chủ của shop.
- **Dữ liệu nằm trên máy chủ của shop**, không gửi cho bên thứ ba.
- Mật khẩu nhân viên được băm; đổi mật khẩu hay khoá tài khoản thì mọi phiên cũ hết hiệu lực ngay.
- Tin tự động và gửi vào nhóm có **giới hạn tốc độ mặc định** để giảm rủi ro số Zalo bị hạn chế; có **công tắc dừng khẩn**.

> **Lưu ý:** Zalo cá nhân không có kênh chính thức cho phần mềm. ZPS SaleKit kết nối như một thiết bị đăng nhập Zalo trên máy tính. Shop nên giữ các giới hạn an toàn, chỉ nhắn tự động cho khách đã từng nhắn với shop, và tôn trọng khách xin dừng nhận tin.

## 7. Triển khai

| Hạng mục | Yêu cầu |
|---|---|
| Máy chủ | Một máy tính hoặc máy chủ nhỏ chạy liên tục (Windows, macOS hoặc Linux) |
| Nhân viên | Chỉ cần trình duyệt (Chrome, Edge, Safari) trên máy tính hoặc máy tính bảng |
| Số Zalo | Điện thoại có app Zalo để quét mã QR liên kết |
| Thời gian thiết lập | Khoảng 30 phút: liên kết số Zalo, tạo tài khoản nhân viên, phân quyền, bật kịch bản chăm sóc mẫu |

## 8. Câu hỏi thường gặp

**Nhân viên có biết mật khẩu Zalo của shop không?**
Không. Chủ shop quét mã QR một lần; nhân viên dùng tài khoản SaleKit riêng.

**Điện thoại của shop có còn dùng Zalo bình thường không?**
Có. Tin nhắn gửi từ SaleKit vẫn hiện trên điện thoại và ngược lại.

**Có gửi tin hàng loạt cho người lạ được không?**
Không. SaleKit được thiết kế để chăm sóc khách **đã nhắn với shop**, có giới hạn tốc độ, không phải công cụ spam.

**Có cần phần mềm bán hàng không?**
Không bắt buộc. Lần mua có thể nhập từ file CSV, ghi tay trong khung chat, hoặc tự ghi khi xác nhận mã. Có POS thì kết nối để tự động hơn.

---

*Tài liệu chi tiết: [Hướng dẫn sử dụng](../huong-dan-su-dung/README.md) · [Mã ưu đãi](../ma-uu-dai.md) · [Quản lý nhóm Zalo](../quan-ly-nhom-zalo.md) · [Tích hợp POS](../tich-hop-pos.md) · [Phương án chăm sóc tự động](../phuong-an-cham-soc-tu-dong.md)*

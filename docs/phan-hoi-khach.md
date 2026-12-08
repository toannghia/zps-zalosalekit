# Phản hồi khách: nhắc nhở và thống kê nhân viên

SaleKit đo thời gian từ lúc khách nhắn tới đến lúc shop trả lời. Khi khách chờ quá lâu, SaleKit nhắc nhân viên. Quản lý xem được ai trả lời nhanh, ai hay để khách chờ.

## 1. Cách tính

- **Lượt chờ** bắt đầu từ tin khách đầu tiên chưa được trả lời. Khách nhắn thêm vẫn tính là cùng một lượt.
- Lượt chờ kết thúc khi shop trả lời. Shop có thể trả lời qua SaleKit (SaleKit biết nhân viên nào trả lời) hoặc từ app Zalo trên điện thoại (SaleKit chỉ biết là "trả lời từ điện thoại").
- **Tin chăm sóc tự động không tính** là đã trả lời khách.
- **Chỉ tính trong giờ làm việc.** Ví dụ giờ làm 08:00–21:00: khách nhắn 20:55, sáng hôm sau 08:05 nhân viên trả lời, thì tính là chờ 10 phút.
- Khách chỉ nhắn "ok, cảm ơn shop" thì nhân viên bấm **Không cần trả lời** ở đầu khung chat. Lượt chờ được đóng và không bị nhắc nữa. Cần quyền gửi tin cho khách đó.
- Mặc định chỉ tính chat 1-1. Có thể bật thêm nhóm Zalo trong cài đặt.

## 2. Nhắc nhở

| Mốc (mặc định) | Ai nhận |
|---|---|
| Khách chờ quá **5 phút** | **Người phụ trách** khách. Khách chưa có ai phụ trách thì nhắc **nhân viên trực** của số Zalo đó (người có quyền "Thấy khách chưa phân công" và "Gửi tin"). Không có ai trực thì nhắc admin. |
| Khách chờ quá **15 phút** | **Quản trị viên** (báo quản lý). |

Nhân viên nhận nhắc nhở theo 4 cách:

- **Chuông 🔔** trên thanh bên trái, có số nhắc chưa xem. Bấm vào một nhắc để mở thẳng khung chat của khách.
- Thông báo nổi trong trang, kèm tiếng "ting".
- **Thông báo của máy tính**, khi đang làm việc ở cửa sổ khác. Bấm "Bật thông báo trên máy tính" trong chuông một lần để cho phép.
- Danh sách chat có nhãn **⏰ chờ X phút**: màu cam từ 5 phút, màu đỏ từ 15 phút. Đầu khung chat cũng có nhãn này.

Khi khách đã được trả lời, nhắc tự chuyển thành "✅ đã trả lời" và không còn tính là chưa xem.

Mỗi lượt chờ chỉ nhắc mỗi mốc **một lần**, không nhắc lặp lại.

Khi máy chủ khởi động lại, các khách đang chờ từ trước được ghi nhận để hiện trong danh sách. SaleKit **không** nhắc dồn những khách này và không tính họ là trễ trong thống kê.

## 3. Trang ⏱ Phản hồi khách (admin)

| Tab | Có gì |
|---|---|
| **Khách đang chờ** | Mọi khách chưa được trả lời: số Zalo, người phụ trách, thời gian chờ (tính trong giờ làm, kèm thời gian thực tế), đã nhắc hay đã báo quản lý. Bấm "Mở chat" để vào trả lời. Tự tải lại mỗi 30 giây. |
| **Thống kê nhân viên** | Lọc theo khoảng ngày và số Zalo. Xem bảng ở mục 4. |
| **Cài đặt nhắc nhở** | Bật/tắt nhắc, hai mốc phút, giờ làm việc, ngày làm việc, có báo admin không, có tính nhóm Zalo không. Tắt nhắc thì SaleKit vẫn đo thời gian để thống kê. |

## 4. Thống kê nhân viên

Số liệu tổng:

- số lượt khách chờ;
- tỉ lệ trả lời trong mốc nhắc (đúng hạn);
- thời gian trả lời (trung vị và trung bình);
- số lượt bị nhắc và số lượt bị báo quản lý;
- số khách đang chờ, trong đó bao nhiêu khách chưa phân công.

Bảng theo nhân viên:

| Cột | Ý nghĩa |
|---|---|
| Đã trả lời | Số lượt mà nhân viên này là người trả lời |
| Thời gian trả lời | Trung vị (và trung bình) của những lượt đó |
| Đúng hạn | Tỉ lệ trả lời trong mốc nhắc. Dưới 80% thì tô màu cảnh báo. |
| Khách phụ trách | Số lượt chờ của khách mà nhân viên phụ trách |
| Trễ / báo QL | Bao nhiêu lượt trong số đó quá mốc nhắc / quá mốc báo quản lý |
| Bị nhắc | Số lần nhân viên nhận nhắc nhở |
| Đang chờ | Khách của nhân viên đang chờ ngay lúc này, và lâu nhất bao lâu |

Biểu đồ **theo ngày** cho thấy số lượt chờ và phần đúng hạn của mỗi ngày.

Lượt trả lời từ app Zalo trên điện thoại không biết là nhân viên nào, nên chỉ tính vào số liệu tổng. Muốn thống kê đúng từng người, nhân viên nên trả lời qua SaleKit.

## 5. API

| Phương thức | Đường dẫn | Quyền |
|---|---|---|
| GET | `/api/alerts` | Nhắc của mình (50 mới nhất) và số chưa xem |
| POST | `/api/alerts/:id/read`, `/api/alerts/read-all` | Đánh dấu đã xem |
| GET | `/api/sla/open` | Admin: tất cả. Nhân viên: khách mình thấy |
| GET | `/api/sla/stats?from=YYYY-MM-DD&to=YYYY-MM-DD&accountId=` | Admin |
| GET / PUT | `/api/sla/settings` | Admin |
| POST | `/api/conversations/:id/sla/dismiss` | Người gửi được tin cho khách đó |

Sự kiện realtime (Socket.IO):

- `sla:alert`: có nhắc mới;
- `sla:resolved`: khách của một nhắc đã được trả lời.

Hội thoại có thêm trường `waitingSince`: khách đang chờ từ lúc nào, `null` nếu không chờ.

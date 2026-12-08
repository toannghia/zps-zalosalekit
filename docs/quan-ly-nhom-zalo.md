# Quản lý nhóm Zalo

SaleKit quản lý các nhóm Zalo mà số Zalo của shop đang tham gia. Việc này đi qua chính tài khoản Zalo cá nhân đã liên kết, dùng thư viện không chính thức `zca-js`. Vì vậy:

- Phần lớn thao tác cần số Zalo đó là **trưởng nhóm hoặc phó nhóm**. Nếu chỉ là thành viên, SaleKit chỉ xem được thành viên và nhắn tin vào nhóm (khi nhóm cho phép).
- Thao tác dồn dập (thêm nhiều người, gửi vào nhiều nhóm liên tục) có thể làm Zalo hạn chế hoặc khoá số. SaleKit có sẵn giới hạn an toàn. Nên giữ mức mặc định.

## 1. Ba phần

### Trong khung chat nhóm (panel bên phải)

- **Danh sách thành viên** và vai trò: 👑 trưởng nhóm, ⭐ phó nhóm. Tìm theo tên. Nhóm đông sẽ hiện 12 người trước, bấm để xem tất cả.
- **💬 Nhắn riêng**: mở hội thoại 1-1 với thành viên, nếu khách đã từng nhắn với số Zalo này.
- **+ Thêm người** theo SĐT. Zalo chỉ thêm được người cho phép người lạ thêm vào nhóm; người không thêm được sẽ được báo lại.
- **Chờ duyệt**: duyệt hoặc từ chối yêu cầu vào nhóm, từng người hoặc tất cả.
- Menu **⋯** cạnh mỗi thành viên:
  - Xoá khỏi nhóm.
  - Chặn: xoá khỏi nhóm và không cho vào lại.
  - Làm phó nhóm / bỏ phó nhóm: chỉ trưởng nhóm làm được.
  - Phó nhóm chỉ thao tác được với thành viên thường, không đụng được trưởng/phó nhóm khác.
- **⚙ Cài đặt**:
  - đổi tên nhóm;
  - duyệt thành viên mới;
  - chỉ trưởng/phó được nhắn;
  - khoá đổi tên/ảnh, tạo ghi chú, tạo bình chọn;
  - cho thành viên mới xem tin cũ;
  - đánh dấu tin của trưởng/phó;
  - bật, chép hoặc tắt **link mời**.
- **📜 Nhật ký thao tác** của nhóm.

Thông tin nhóm được lưu tạm 10 phút. Bấm ↻ để tải lại từ Zalo. Khi số Zalo mất kết nối, SaleKit hiện dữ liệu đã lưu kèm nhãn "dữ liệu cũ".

### Trang 🫂 Nhóm Zalo (chỉ admin)

| Tab | Có gì |
|---|---|
| Danh sách nhóm | Lọc theo số Zalo. **Đồng bộ** lấy toàn bộ nhóm mà số Zalo đang tham gia, nhóm nào chưa có hội thoại thì tạo mới. **Tạo nhóm** từ danh sách SĐT. Bảng hiện số thành viên, vai trò của shop và số yêu cầu chờ duyệt. |
| Gửi vào nhiều nhóm | Soạn 💬 tin nhắn, 📊 bình chọn (2–10 phương án, chọn nhiều, hạn chót) hoặc 📌 ghi chú (có thể ghim). Chọn nhóm, gửi ngay hoặc hẹn giờ. Theo dõi tiến độ từng nhóm, huỷ phần chưa gửi. |
| Nhật ký | 300 thao tác gần nhất trên mọi nhóm: ai làm, lúc nào, thành công hay lỗi. |
| Giới hạn an toàn | Chỉnh các giới hạn ở mục 3. |

### Phân quyền nhân viên

Ở **Nhân viên & phân quyền**, mỗi số Zalo có thêm ô **Quản lý nhóm Zalo**. Preset *Lễ tân / CSKH trực* bật sẵn ô này.

Nhân viên có quyền này thao tác được trên các nhóm **mình thấy** (theo luật hiển thị hội thoại như cũ). Nhân viên không có quyền chỉ xem được danh sách thành viên.

Chỉ admin làm được:

- đồng bộ nhóm;
- tạo nhóm;
- gửi vào nhiều nhóm;
- đổi giới hạn;
- xem nhật ký toàn bộ.

## 2. Gửi vào nhiều nhóm hoạt động thế nào

- Mỗi nhóm là một lượt gửi, đi qua đúng số Zalo đang ở trong nhóm đó.
- Trên **cùng một số Zalo**, hai nhóm liên tiếp cách nhau ngẫu nhiên 60–180 giây. Các số Zalo khác nhau gửi song song.
- Mỗi số Zalo gửi tối đa **30 nhóm/ngày**. Phần vượt tự dời sang 9:00 sáng hôm sau (giờ VN).
- Lỗi thì thử lại tối đa 3 lần, rồi đánh dấu ⚠️ kèm lý do.
- Tin nhắn có **từ khoá cấm** bị chặn ngay khi tạo đợt.
- Tin nhắn ghi tên admin đã tạo đợt là người gửi, giống như gửi tay.
- Bình chọn và ghi chú thường cần số Zalo là trưởng/phó nhóm, hoặc nhóm không khoá các quyền đó. SaleKit gắn nhãn cảnh báo "shop chỉ là thành viên" khi chọn nhóm.

## 3. Giới hạn mặc định

| Giới hạn | Mặc định |
|---|---|
| Thêm người vào nhóm / ngày / số Zalo (kể cả khi tạo nhóm) | 50 |
| Tối đa mỗi lần thêm | 20 |
| Gửi vào nhóm / ngày / số Zalo | 30 |
| Khoảng cách giữa 2 nhóm trên cùng số | 60–180 giây (ngẫu nhiên) |

## 4. API (cho tích hợp nội bộ)

| Phương thức | Đường dẫn | Ghi chú |
|---|---|---|
| GET | `/api/conversations/:id/group?refresh=1` | Thông tin nhóm, thành viên, `canManage`, `canAdmin` |
| POST | `/api/conversations/:id/group/members` | `{ phones?, uids?, conversationIds? }` |
| DELETE | `/api/conversations/:id/group/members/:uid` | Xoá thành viên |
| POST | `/api/conversations/:id/group/members/:uid/block` | Chặn thành viên |
| POST | `/api/conversations/:id/group/members/:uid/deputy` | `{ on: boolean }` |
| GET / POST | `/api/conversations/:id/group/pending` | Xem / duyệt: `{ uids, approve }` |
| PUT | `/api/conversations/:id/group/name` · `/settings` | Đổi tên / cài đặt |
| POST | `/api/conversations/:id/group/link` | `{ enable: boolean }` |
| GET | `/api/conversations/:id/group/actions` | Nhật ký của nhóm |
| GET | `/api/groups?accountId=` | Danh sách nhóm người xem thấy |
| POST | `/api/zalo-accounts/:id/groups/sync` | Admin |
| POST | `/api/groups` | Tạo nhóm (admin): `{ zaloAccountId, name, phones }` |
| GET / PUT | `/api/groups/limits` | Admin |
| GET | `/api/group-actions?accountId=` | Admin |
| GET / POST | `/api/group-broadcasts` | Admin. `kind`: `text {text}` · `poll {question, options, allowMultiChoices, expiresAt}` · `note {noteTitle, pin}`; kèm `conversationIds`, `scheduledAt` |
| GET | `/api/group-broadcasts/:id` | Chi tiết từng nhóm |
| POST | `/api/group-broadcasts/:id/cancel` | Huỷ phần chưa gửi |

## 5. Chưa kiểm thử trên Zalo thật

Phần này mới chạy với driver giả lập (`ZALO_DRIVER=mock`) và bộ test tự động. Trước khi dùng thật, nên thử bằng một số Zalo phụ và một nhóm thử:

- **Hạn bình chọn**: hiện SaleKit gửi `expiredTime` của `zca-js` dạng mốc thời gian tuyệt đối. Cần kiểm tra Zalo hiểu đúng không.
- **Nhóm đông (hàng trăm, hàng nghìn người)**: Zalo có thể không trả đủ thành viên. Panel ghi rõ "đang hiện X/Y".
- Thông báo lỗi khi Zalo từ chối (không phải trưởng/phó, người dùng chặn thêm vào nhóm…) đang hiện nguyên văn từ Zalo.
- Nhóm mới do người khác thêm số Zalo vào sẽ tự xuất hiện khi có tin nhắn đầu tiên. Nếu nhóm im lặng, bấm **Đồng bộ**.

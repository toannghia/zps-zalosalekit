# Phân tích sâu: Salework Zalo, quản lý Zalo cá nhân và phân quyền nhân viên chat với khách

> Khảo sát ngày 21/11/2026 trên `zalo.salework.net/v2`, bằng tài khoản ROOT, đối chiếu với tài liệu chính thức `docs.salework.net/salework-tai-lieu/salework-zalo`.
> Chỉ xem: không gửi tin, không lưu thay đổi, không quét QR. Báo cáo **không** ghi tên khách hàng, số điện thoại hay tên nhân viên thật; mọi ví dụ đều là tên giả.

---

## 1. Bài toán sản phẩm giải quyết

Ở Việt Nam, nhiều doanh nghiệp (spa, thẩm mỹ, nha khoa, shop online) chăm sóc khách qua **Zalo cá nhân**, không phải Zalo OA, vì:
- khách đã kết bạn sẵn, nhắn tin miễn phí, không giới hạn 48h như OA;
- có thể gọi thoại, xem nhật ký, gửi đơn thuốc hay hướng dẫn dạng ảnh.

Vấn đề: **một số điện thoại Zalo nhưng nhiều nhân viên cần dùng**. Cách làm thủ công (đưa điện thoại, đăng nhập Zalo PC ở nhiều máy) dẫn đến:
1. Không biết ai đã trả lời khách nào.
2. Nhân viên thấy toàn bộ khách, có thể sao chép danh bạ hay lấy khách khi nghỉ việc.
3. Khách bị bỏ sót, không biết ai phụ trách.
4. Zalo giới hạn số thiết bị đăng nhập đồng thời.

**Salework Zalo giải quyết bằng cách:** chủ shop liên kết các tài khoản Zalo cá nhân **một lần** vào hệ thống. Nhân viên đăng nhập bằng **tài khoản Salework của mình**, không bao giờ cầm mật khẩu hay điện thoại Zalo, và chỉ thấy những hội thoại được giao.

---

## 2. Mô hình tổng thể

```
                 ┌─────────────────────────── Chủ shop (ROOT / Admin) ───────────────────────────┐
                 │                                                                               │
  Zalo cá nhân A ─┤  Liên kết (QR web / QR PC / số điện thoại / link từ xa)                        │
  Zalo cá nhân B ─┤──────────► [ Salework Zalo backend: giữ phiên, đồng bộ tin nhắn, danh bạ, tag ] │
  Zalo cá nhân C ─┘                          │                                                    │
                                             ▼                                                    │
                     Hộp thư hợp nhất (tất cả tài khoản Zalo, lọc theo tài khoản)                 │
                                             │                                                    │
                  ┌──────────────────────────┼──────────────────────────┐                         │
                  ▼                          ▼                          ▼                         │
         Nhân viên 1 (sale)          Nhân viên 2 (KTV)          Nhân viên 3 (lễ tân)              │
         • Zalo: A, B                • Zalo: B                  • Zalo: A, B, C                   │
         • Tag chỉ định:             • Tag chỉ định:            • Tag chỉ định: tất cả            │
           "Sale – Lan"                "KTV – Mai"              • Thấy cả hội thoại chưa gắn tag  │
         → chỉ thấy khách gắn        → chỉ thấy khách gắn                                         │
           tag của mình                tag của mình                                               │
```

### Ba lớp phân quyền
| Lớp | Câu hỏi | Cơ chế |
|---|---|---|
| **1. Tài khoản Zalo** | Nhân viên được dùng **số Zalo nào**? | Tick chọn từng tài khoản Zalo đã liên kết |
| **2. Hội thoại** | Trong số Zalo đó, nhân viên thấy **khách nào**? | **Tag chỉ định** + tuỳ chọn "Hiển thị hội thoại chưa gắn tag chỉ định" |
| **3. Hành động / dữ liệu** | Nhân viên được **làm gì** và **xem gì**? | 6 cờ quyền (gắn tag, xem số điện thoại, xem danh sách bạn bè, quản lý tag, quản lý tài khoản) |

Thêm lớp ngoài cùng ở Salework Space: chức vụ có các quyền `ZALO_ACCESS`, `ZALO_CONTACT` và `ZALO_MANAGE` quyết định nhân viên có vào được app Zalo hay không.

---

## 3. Liên kết tài khoản Zalo cá nhân

### 3.1 Bốn cách liên kết
| Cách | Mô tả | Ghi chú |
|---|---|---|
| **Liên kết web** | Quét QR bằng app Zalo trên điện thoại, tương tự đăng nhập Zalo Web | Biểu tượng 🌐. **Bị hết hạn nếu chủ tài khoản đăng nhập Zalo Web ở nơi khác** (Zalo chỉ cho 1 phiên web) |
| **Liên kết PC** | Quét QR dạng phiên Zalo PC | Biểu tượng 🖥. Tính năng mới, được quảng cáo là "kết nối ổn định, giao tiếp liền mạch", **hỗ trợ gọi thoại** (Zalo Call) trên web |
| **Số điện thoại** | Nhập số điện thoại, xác thực bằng hình ảnh trên điện thoại | Theo tài liệu |
| **Liên kết từ xa** | Tạo link; người cầm điện thoại mở link và quét QR | Để chủ shop **không cần ngồi cạnh** người giữ điện thoại. Bấm nút này sẽ **tự sao chép link vào clipboard** |

👉 *Nhận định kỹ thuật:* Zalo không có API chính thức cho tài khoản cá nhân. Hệ thống này gần như chắc chắn **mô phỏng một client Zalo Web/PC** (giữ cookie, imei và khoá phiên ở server, nhận tin qua websocket của Zalo), giống các thư viện cộng đồng kiểu `zca-js`. Việc thêm "Liên kết PC" cho thấy họ dùng phiên PC để tránh xung đột với Zalo Web và để có thêm tính năng gọi điện.

### 3.2 Màn hình "Liên kết tài khoản"
- Bảng: STT · Tên đăng nhập (avatar, tên Zalo, biểu tượng loại liên kết, nút sửa biệt danh, số điện thoại, **thời điểm cập nhật**) · **Số bạn bè** · **Trạng thái** (✓ xanh = đang kết nối) · Hành động (Xoá, Ngắt kết nối).
- Lọc theo trạng thái, tìm kiếm, **Xuất Excel**.
- Tài liệu có nhắc **"Duy trì kết nối"**: công tắc để server cố giữ phiên, giảm việc bị đăng xuất.
- **Xoá** thì gỡ hẳn tài khoản khỏi hệ thống (Zalo gốc không bị ảnh hưởng). **Ngắt kết nối** thì tạm ngừng nhưng giữ dữ liệu.
- Trong bộ chọn tài khoản ở màn hình chat, mỗi tài khoản có **chấm xanh "Đang hoạt động"** và biểu tượng PC hoặc web.

### 3.3 Đồng bộ dữ liệu
Thiết lập › Đồng bộ dữ liệu, theo từng tài khoản Zalo:
- **Danh sách bạn bè**, **Danh sách nhóm**, **Đồng bộ tag** (kéo nhãn đã gắn trong app Zalo gốc về), **Thông tin tài khoản**.
- **Salework Cloud**: lưu ảnh, file của hội thoại lên Cloud.
- **Salework Contact**: đẩy liên hệ sang CRM.
- **Ghi âm cuộc gọi**: bật theo từng tài khoản. Mọi cuộc gọi được ghi âm, đính kèm vào tin nhắn cuộc gọi và tính vào dung lượng Cloud.
- Mỗi dòng có "Lần cập nhật cuối", "Đồng bộ tiếp theo" và nút **Đồng bộ** thủ công.

---

## 4. Trái tim của phân quyền: **Tag chỉ định**

### 4.1 Hai loại tag
| | **Tag thường** | **Tag chỉ định** |
|---|---|---|
| Mục đích | Phân loại khách (đã mua, khách quen, cần xử lý…) | **Phân công người phụ trách** |
| Ai thấy hội thoại | Không ảnh hưởng quyền xem | **Chỉ nhân viên được cấp tag đó** (và admin) |
| Ký hiệu | Tên tag bình thường | Có tiền tố `*` (ví dụ `* Sale – Lan`) |
| Khi tạo | Chọn tên, màu | Chọn tên, màu **và danh sách "Tài khoản chỉ định"** (nhân viên được cấp) |

Câu mô tả trong form tạo tag: *"Chỉ nhân viên được chỉ định mới nhìn thấy liên hệ, hội thoại được gắn tag mà bạn đã phân quyền."*

**Quy tắc quan trọng (theo tài liệu):**
- Tag chỉ định **không cấp cho ai** thì **chỉ admin thấy** các hội thoại gắn tag đó. Đây là "kho khách giữ lại".
- Một hội thoại có thể gắn **nhiều tag chỉ định**: ví dụ `* KTV – Mai` và `* Sale – Lan` để cả KTV lẫn sale cùng chăm một khách. Thực tế dữ liệu khảo sát cho thấy hầu hết hội thoại gắn 1–3 tag chỉ định (KTV + sale + quản lý).
- Nhân viên có quyền "gắn tag chỉ định" thì có thể **tự nhận khách**: gắn tag của mình vào hội thoại để kéo khách về.

### 4.2 Quy ước đặt tên trong thực tế
Doanh nghiệp được khảo sát đặt **mỗi nhân viên × mỗi chi nhánh = 1 tag chỉ định**, ví dụ `* <Tên> KTV <Chi nhánh>`, `* <Tên> Sale <Chi nhánh>`. Kết quả: 27 tag chỉ định, 0 tag thường, 4.695 hội thoại đã gắn tag. Tức là **tag đang được dùng như "người phụ trách" (assignee)**, không còn là nhãn phân loại.

### 4.3 Quản lý thẻ (Thiết lập › Quản lý thẻ)
- Cột: Tên thẻ · **Số hội thoại đã gắn** · Ngày · Màu · Phân loại · Sửa/Xoá.
- Chân bảng: Tổng · Thẻ chỉ định · Thẻ thường · Số hội thoại đã gắn thẻ.
- **Sắp xếp** bằng kéo thả, quyết định thứ tự hiện trên thanh tag trong khung chat.
- **"Chuyển thẻ"** (bàn giao khách): chọn *Thẻ chính* (đích) và tối đa **10 thẻ nguồn** mỗi lần. Hệ thống tự gắn thẻ đích vào mọi liên hệ đang có thẻ nguồn (chạy nền, mất vài phút). Có tuỳ chọn **"Chuyển và xoá thẻ cần chuyển"**. 👉 Dùng khi **nhân viên nghỉ việc hoặc đổi ca**: chuyển toàn bộ khách của người cũ sang người mới trong một thao tác.
- Khi xoá tag, hệ thống gợi ý chuyển thẻ trước để không mất phân công.

---

## 5. Phân quyền chi tiết cho từng nhân viên

### 5.1 Danh sách nhân viên (Thiết lập › Quản lý nhân viên)
| Cột | Ý nghĩa |
|---|---|
| Tên đăng nhập | Tài khoản Salework của nhân viên, dạng `<SĐT chủ>/<username>` (sub-account của chủ) |
| Tài khoản Zalo | Các số Zalo nhân viên được dùng |
| Tag chỉ định | Các tag phụ trách (badge màu) |
| Phân quyền | Nút mở hộp thoại phân quyền |
| Hành động | **Công tắc kích hoạt**: tắt thì nhân viên không đăng nhập được |

Phía trên có **"Đăng nhập tài khoản nhân viên"** (admin vào xem dưới góc nhìn nhân viên để kiểm tra phân quyền) và **"+ Thêm nhân viên"**.

### 5.2 Hộp thoại "Phân quyền tài khoản <chủ>/<username>"
Bố cục **3 cột + 6 cờ quyền**:

```
┌ Danh sách tài khoản Zalo ┬ Danh sách tag chỉ định ┬ Tag hiển thị trên khung chat ┐
│ ☑ Chọn tất cả            │ ☐ Chọn tất cả          │ ◉ Tất cả tag                  │
│ [Tìm tài khoản]          │ ☐ * Sale – Lan         │ ○ Tuỳ chọn → chọn danh sách   │
│ ☑ Zalo A                 │ ☑ * KTV – Mai          │                               │
│ ☑ Zalo B                 │ ☑ * Lễ tân – Hoa       │                               │
│ ☐ Zalo C                 │ …                      │                               │
├──────────────────────────┴────────────────────────┴───────────────────────────────┤
│ ☑ Cho phép hiển thị hội thoại chưa được gắn tag chỉ định                           │
│ ☐ Cho phép hiển thị số điện thoại trong danh bạ                                    │
│ ☐ Cho phép quản lý tag                                                             │
│ ☑ Cho phép gắn tag chỉ định                                                        │
│ ☐ Cho phép hiển thị danh sách bạn bè                                               │
│ ☐ Cho phép quản lý danh sách tài khoản                                [Huỷ] [Lưu]  │
└────────────────────────────────────────────────────────────────────────────────────┘
```

| Quyền | Tác dụng |
|---|---|
| **Danh sách tài khoản Zalo** | Số Zalo nào nhân viên được chat |
| **Danh sách tag chỉ định** | Nhân viên thấy những hội thoại gắn các tag này |
| **Tag hiển thị trên khung chat** | *Tất cả*: mọi tag đều hiện trên thanh tag. *Tuỳ chọn*: chỉ hiện các tag được chọn, giúp gọn giao diện và tránh gắn nhầm tag của người khác |
| **Hiển thị hội thoại chưa gắn tag chỉ định** | Bật: thấy mọi hội thoại "chưa có chủ" cùng hội thoại của mình (hợp với lễ tân, trực page). Tắt: **chỉ thấy khách của mình** (hợp với KTV, sale) |
| **Gắn tag chỉ định** | Cho phép tự nhận hoặc giao khách |
| **Hiển thị số điện thoại trong danh bạ** | Tắt thì **ẩn SĐT khách**, chống sao chép data khách |
| **Hiển thị danh sách bạn bè** | Tắt thì không xem được toàn bộ danh bạ Zalo |
| **Quản lý tag** | Tạo, sửa, xoá tag |
| **Quản lý danh sách tài khoản** | Liên kết hoặc gỡ tài khoản Zalo (quyền gần admin) |

### 5.3 Thuật toán hiển thị (suy ra từ UI và tài liệu)
```ts
function canSeeConversation(staff, conv): boolean {
  if (staff.isAdmin) return true;
  if (!staff.zaloAccountIds.includes(conv.zaloAccountId)) return false;      // Lớp 1

  const assignTags = conv.tags.filter(t => t.type === 'ASSIGN');
  if (assignTags.length === 0) return staff.canSeeUnassigned;                 // Lớp 2a
  return assignTags.some(t => staff.assignTagIds.includes(t.id));             // Lớp 2b
}
// Lưu ý: tag chỉ định không cấp cho nhân viên nào thì chỉ admin thấy (vì không ai có tagId đó).
```

### 5.4 Bốn kiểu cấu hình điển hình (từ dữ liệu thật)
| Vai trò | Tài khoản Zalo | Tag chỉ định | Thấy hội thoại chưa gắn tag | Ý nghĩa |
|---|---|---|---|---|
| Kế toán / quản lý | Tất cả | Tất cả | ✔ | Giám sát toàn bộ |
| Lễ tân / CSKH trực | Tất cả | Gần hết | ✔ | Nhận khách mới, chia khách |
| Sale | 2–4 số | 1–2 tag của mình (theo chi nhánh) | ✘ | Chỉ khách mình |
| KTV / bác sĩ | 1–2 số | Đúng 1 tag | ✘ | Chỉ khách đang điều trị |

---

## 6. Trải nghiệm chat của nhân viên

### 6.1 Danh sách hội thoại
- Bộ chọn **Tài khoản** nhiều lựa chọn (tick nhiều số Zalo, xem hộp thư gộp), có chấm trạng thái và loại liên kết.
- Hai tab: **Liên hệ** (hội thoại) và **Tin nhắn** (tìm theo nội dung).
- Bộ lọc nhanh: **Chưa đọc · Chưa trả lời · Cá nhân · Nhóm · Lọc theo thẻ · Lọc theo ngày** · Xoá bộ lọc.
- Nút **Thêm liên hệ** (kết bạn bằng SĐT), **Tham gia nhóm**.
- Mỗi dòng hội thoại: avatar, tên hoặc **biệt danh**, thời gian, preview, badge chưa đọc, **badge tag chỉ định màu** (nhìn là biết ai phụ trách).
- Thực tế: doanh nghiệp đặt **biệt danh = Tên + 5 số cuối SĐT + dịch vụ + giá trị**. Biệt danh được dùng như một mini-CRM ngay trong Zalo.

### 6.2 Khung chat
- Header: tên, biểu tượng giới tính, nút **sửa biệt danh**, "Truy cập X phút trước"; các nút tìm trong hội thoại, gửi mail, mở panel thông tin, đóng.
- **Mỗi tin gửi đi đều hiện username của nhân viên đã gửi** (ví dụ `lan.sale`). Đây là **audit trail**: biết chính xác ai nói gì với khách, dù cùng một số Zalo. Khách thì vẫn chỉ thấy tin từ số Zalo của shop.
- Hover tin nhắn: Trả lời · Chuyển tiếp · Bày tỏ cảm xúc. Có nhãn thời gian đầy đủ.
- **Thanh tag ngay trên ô soạn tin**: tag đã gắn được tô đặc, tag chưa gắn ở dạng viền. Một chạm để gắn hoặc bỏ, có nút ＋ (Thêm tag) và nút ^ (mở rộng).
- Thanh công cụ soạn tin: Sticker · Hình ảnh · Đính kèm tệp · **Thư viện hình ảnh** (ảnh dùng chung của shop) · **Danh thiếp** · **Nhắc hẹn** · Tin nhắn mẫu/định dạng · ⚡ trả lời nhanh · Gửi.
- Ô nhập hỗ trợ **@nhắc**.

### 6.3 Panel thông tin bên phải (3 tab)
- **Thông tin**: avatar, tên, Tắt thông báo, Ghim hội thoại, Tạo nhóm trò chuyện; Ảnh/Video, Tài liệu, Liên kết đã chia sẻ; **Lịch sử cuộc gọi**; Nhóm chung; Ẩn trò chuyện, Chặn người.
- **Đơn hàng**: wizard 3 bước **Lên đơn hàng** (tên, SĐT, địa chỉ theo địa danh cũ/mới, ghi chú) và **Lịch sử lên đơn**. Liên thông với Salework Kho Vận.
- **Ghi chú**: các trường SĐT, Gmail, Địa chỉ, Yêu cầu khách hàng, Ghi chú (có nút Thiết lập để tuỳ biến trường). Đây là CRM nhẹ gắn với hội thoại.

---

## 7. Kiểm soát & giám sát

| Tính năng | Mô tả |
|---|---|
| **Lọc từ khoá cấm** | Nhập danh sách từ khoá (mỗi dòng một từ, nhập được từ Excel) theo từng tài khoản Zalo. Có **"Báo cáo từ khoá cấm"** trong thống kê để chặn hoặc phát hiện nhân viên gửi SĐT riêng, chào giá sai, nói tục… |
| **Tin nhắn mẫu** | Mã tắt `/mã` → nội dung (kèm ảnh, emoji), theo từng tài khoản hoặc tất cả; nhập/xuất Excel, CSV |
| **Thư viện hình ảnh** | Kho ảnh dùng chung (bảng giá, hướng dẫn chăm sóc sau điều trị…) |
| **Báo cáo thống kê** | Tab Tổng quan (tin nhắn đến, tin gửi đi, **tin gửi qua Salework** so với gửi từ app Zalo gốc), Tin nhắn, **Nhân viên** (tỷ lệ theo hội thoại, theo tin nhắn, báo cáo theo tài khoản, báo cáo từ khoá cấm; biểu đồ donut theo từng nhân viên), Tag. Lọc theo tài khoản Zalo, nhân viên, tag, loại liên hệ (Cá nhân/Nhóm/Zalo OA), khoảng ngày |
| **Ghi âm cuộc gọi** | Bật theo tài khoản, lưu trên Cloud |
| **Kích hoạt / khoá nhân viên** | Công tắc trên từng dòng; nghỉ việc thì tắt và dùng "Chuyển thẻ" để bàn giao khách |
| **Đăng nhập tài khoản nhân viên** | Admin kiểm tra đúng góc nhìn của nhân viên |

## 8. Danh bạ & Remarketing
- **Danh bạ** theo từng tài khoản Zalo: Tất cả liên hệ · Danh sách bạn bè · **Danh bạ Salework** (liên hệ đã lưu trên hệ thống) · **Lời mời kết bạn** · **Nhật ký liên hệ**. Lọc Cá nhân, Nhóm, **Liên hệ ẩn**, Zalo OA, theo thẻ. Mỗi liên hệ hiện biệt danh và tag chỉ định. SĐT chỉ hiện khi có quyền.
- **Chiến dịch Remarketing** (gửi hàng loạt) gồm 3 bước: chọn tệp (lọc theo **thẻ** hoặc từ khoá) → soạn nội dung → theo dõi kết quả gửi và phản hồi. Tag chỉ định nhờ đó vừa dùng để phân quyền vừa dùng để **chọn tệp khách theo người phụ trách**.

---

## 9. Đánh giá

### Điểm mạnh
1. **Tách danh tính nhân viên khỏi tài khoản Zalo**: nhân viên không cầm điện thoại hay mật khẩu Zalo, nghỉ việc thì tắt công tắc là xong.
2. **Tag = assignee**: một khái niệm quen thuộc dùng được cho cả phân loại, phân quyền, lọc, báo cáo và remarketing. Rất dễ dạy cho người dùng không rành công nghệ.
3. **Audit trail theo từng tin nhắn** và báo cáo theo nhân viên.
4. **Bảo vệ data khách**: ẩn SĐT, ẩn danh sách bạn bè, từ khoá cấm.
5. **Bàn giao hàng loạt** bằng "Chuyển thẻ".
6. **Hộp thư gộp nhiều số Zalo** + panel đơn hàng, ghi chú liên thông Kho Vận, Contact, Cloud.

### Điểm yếu, rủi ro
1. **Phụ thuộc client không chính thức của Zalo**: có rủi ro bị Zalo khoá hoặc hạn chế tài khoản, phiên rớt khi chủ đăng nhập Zalo Web ở chỗ khác, Zalo đổi giao thức là hỏng. Cần thông báo rõ rủi ro với khách.
2. **Phân quyền gắn vào tag nên dễ sai**: nhân viên có quyền "gắn tag chỉ định" có thể gắn tag của mình vào khách của người khác để "cướp khách". UI không thấy lịch sử ai gắn hoặc gỡ tag lúc nào.
3. **Mô hình "1 nhân viên × 1 chi nhánh = 1 tag"** làm số tag tăng theo cấp số nhân. Đã có 27 tag cho khoảng 25 người, hộp thoại phân quyền dài và khó dùng.
4. Không có **phân quyền theo hành động chat** (chỉ xem, không được gửi; không được gửi file; không được gọi). Chỉ có "thấy" hoặc "không thấy".
5. Không thấy **round-robin / tự chia khách mới**: khách mới vào vùng "chưa gắn tag" và phải có người gắn tay.
6. Không thấy **SLA, thời gian phản hồi theo nhân viên** (chỉ có bộ lọc "Chưa trả lời").
7. UX: popup "Có gì mới" hiện lại mỗi lần chuyển trang. Bấm "Liên kết từ xa" thì **ghi đè clipboard** mà không báo rõ. Mô hình tài khoản `<SĐT chủ>/<username>` lộ ra trong báo cáo.

---

## 10. Gợi ý thiết kế cho ZPS-SALEKIT

### 10.1 Mô hình dữ liệu đề xuất
```sql
zalo_account(id, tenant_id, zalo_uid, display_name, phone, link_type ENUM('web','pc'),
             session_blob_encrypted, status, keep_alive, last_sync_at, friend_count)

conversation(id, zalo_account_id, peer_uid, peer_type ENUM('user','group'),
             nickname, last_message_at, unread_count, last_replied_by)

-- Tách "người phụ trách" khỏi "nhãn" (cải tiến so với Salework):
conversation_assignee(conversation_id, staff_id, role ENUM('owner','support'),
                      assigned_by, assigned_at)           -- có lịch sử
label(id, tenant_id, name, color, sort_order)              -- nhãn phân loại thuần
conversation_label(conversation_id, label_id)

staff_zalo_access(staff_id, zalo_account_id,
                  can_view_unassigned BOOL, can_send BOOL, can_send_file BOOL,
                  can_call BOOL, can_see_phone BOOL, can_see_friends BOOL,
                  can_assign_self BOOL, can_assign_others BOOL)   -- quyền theo từng số Zalo

team(id, name) / team_member(team_id, staff_id)            -- giao cho nhóm, không chỉ cá nhân

message(id, conversation_id, direction, sent_by_staff_id NULL, sent_via ENUM('salework','native'),
        content, attachments, created_at)                  -- audit trail

assignment_log(conversation_id, from_staff, to_staff, actor, at, reason)
banned_keyword(tenant_id, zalo_account_id NULL, pattern, action ENUM('block','warn','log'))
```

### 10.2 Những cải tiến nên có
- **Assignee riêng, tag riêng**: tránh bùng nổ số tag, cho phép giao theo **nhóm hoặc chi nhánh**.
- **Quyền theo từng số Zalo** (một nhân viên có thể được gửi ở số A nhưng chỉ xem ở số B).
- **Tự động chia khách mới**: round-robin, theo ca, theo tải; "nhận khách" có khoá để tránh hai người cùng nhận.
- **Lịch sử phân công** và cảnh báo khi một nhân viên gỡ tag của người khác.
- **SLA**: thời gian phản hồi đầu tiên, cảnh báo khách chờ quá X phút, báo cáo theo nhân viên.
- **Che SĐT trong nội dung tin nhắn** (không chỉ trong danh bạ) với nhân viên không có quyền.
- **Giám sát sức khoẻ phiên**: cảnh báo ngay khi một số Zalo rớt kết nối, kèm nút liên kết lại từ xa.
- **Công bố rõ rủi ro** khi dùng tài khoản cá nhân; ưu tiên phiên kiểu PC; giới hạn tốc độ gửi hàng loạt để giảm nguy cơ bị khoá.

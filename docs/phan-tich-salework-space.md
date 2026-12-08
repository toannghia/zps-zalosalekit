# Phân tích tính năng & thiết kế: Salework Space

> Khảo sát ngày 21/11/2026 trên `space.salework.net`, bằng tài khoản ROOT. Chỉ xem, không thay đổi dữ liệu.
> Tài khoản này chưa có nhiều dữ liệu (Mail, Cloud, Wiki, Base trống), nên phần lớn màn hình được xem ở **trạng thái rỗng (empty state)**.

---

## 1. Định vị sản phẩm

Salework Space là **"phiên bản tiếp theo"** của Salework: đi từ một bộ công cụ bán hàng đa kênh (Kho vận, Tài chính, Chat, Zalo, eTax…) sang một **nền tảng làm việc chung cho doanh nghiệp** (super-app kiểu Lark/Feishu, Zoho One, Base.vn), có AI ở mọi màn hình.

Chiến lược chuyển đổi khá rõ:
- **Giữ app cũ, không ép chuyển:** các app Salework cũ (stock., finance., chat., etax., zalo., cloud., contact., web.salework.net) vẫn chạy riêng và được mở ở tab mới từ khối "Ứng dụng khác". Luôn có nút **"Quay về giao diện cũ"**.
- **Đồng bộ danh bạ từ Salework cũ** theo lịch cron `*/15 * * * *`, có nút "Đồng bộ ngay", nên khách cũ vào là đã có sẵn nhân viên, chức vụ.
- **Lớp nền tảng mới** (Chat, Mail, Base, Cloud, Wiki, Workplace) + **Kho ứng dụng nghiệp vụ** cài một chạm.

---

## 2. Kiến trúc thông tin

### 2.1 Bố cục 3 tầng
```
┌──┬──────────────┬──────────────────────────────┬─────────────┐
│ R│  Sidebar     │  Nội dung chính              │  AI panel   │
│ a│  theo module │  (header: tiêu đề + mô tả    │  (tuỳ chọn, │
│ i│  (nhóm mục)  │   ngắn + nút hành động chính)│   có thể    │
│ l│              │                              │   "Tự mở")  │
└──┴──────────────┴──────────────────────────────┴─────────────┘
```
- **Icon rail** (cột icon dọc bên trái) cố định cho mọi module: Trang chủ · Space AI · Đồng nghiệp AI · Chat · Mail · Base · Cloud · Wiki · Workplace · Quản trị · Kho ứng dụng. Phía dưới có Trợ giúp, Thông báo và Avatar.
- **Sidebar riêng từng module**, chia nhóm mục bằng nhãn chữ hoa nhỏ (TỔ CHỨC, QUYỀN VÀ CHỨC VỤ, GÓI DỊCH VỤ, HỆ THỐNG, CÁ NHÂN). Có badge số đếm (Nhân viên 28, Chức vụ 10).
- **AI panel bên phải** xuất hiện theo ngữ cảnh (trong Base, Space AI tự gắn chip ngữ cảnh "Khách hàng"). Có công tắc **"Tự mở"** để mỗi người tự chọn.
- **Nút chat nổi** (góc phải dưới) mở Space Assistant từ bất cứ đâu.
- **Responsive:** ở khổ hẹp, rail + sidebar gộp thành nút ☰, header đổi thành dropdown chọn module ("Quản trị ▾").

### 2.2 Danh sách module

| Module | URL | Chức năng chính |
|---|---|---|
| Trang chủ | `/home` | Lời chào, checklist onboarding, tình trạng đồng bộ tổ chức, lối tắt app, giới thiệu app nghiệp vụ |
| Salework Space AI | `/ai` | Chat với dữ liệu công ty: hỏi số liệu, dựng query, vẽ dashboard |
| Đồng nghiệp AI | `/agents` | "Tuyển" agent AI theo vai trò, giao việc, lập dự án nhóm cho nhiều agent |
| Chat | `/chat` | Nhắn tin, nhóm, kênh phòng ban, gọi thoại/video |
| Mail | `/mail` | Hộp thư doanh nghiệp theo tên miền riêng |
| Base | `/base` | CSDL dạng bảng (no-code): lưới/kanban/lịch/dashboard, công thức, form, tự động hoá, API/Webhook |
| Cloud | `/cloud` | Lưu trữ, chia sẻ file; hiển thị hạn mức dung lượng |
| Wiki | `/wiki` | Kho tri thức chia theo "Không gian", tìm ⌘K, hỏi AI trong từng không gian |
| Workplace | `/workplace/feed` | Mạng xã hội nội bộ: bảng tin, thông báo, ghi nhận, khảo sát, sự kiện, nhóm, danh bạ |
| Quản trị | `/admin/*` | Nhân viên, phòng ban, chức vụ, quyền, gói dịch vụ/hoá đơn/ví, bảo mật, cài đặt, quyền AI |
| Kho ứng dụng | `/apps` | Cài/tạm tắt/gỡ các app nghiệp vụ |

---

## 3. Phân tích từng module

### 3.1 Trang chủ: trung tâm onboarding
- **Lời chào theo buổi** ("Chào buổi sáng/trưa…") kèm vai trò ("Bạn là quản trị viên…") và trạng thái "Đã liên kết với Salework".
- **Checklist "Thiết lập ban đầu 0/4"** gồm: gán chức vụ → cài app nghiệp vụ đầu tiên → gửi tin nhắn Chat đầu tiên → tải app mobile. Mỗi bước có CTA riêng, có thể "Ẩn hướng dẫn".
- **Thẻ "Tổ chức":** số liệu Nhân viên/Phòng ban/Chức vụ/Quyền, kèm **cảnh báo hành động được**: "1 nhân viên mới chưa được gán chức vụ, chưa có chức vụ thì không nhận được quyền" → nút "Gán chức vụ".
- **Trợ lý hỗ trợ** có câu hỏi mẫu và cam kết rõ: "Dựa trên hướng dẫn chính thức · Không đọc dữ liệu công ty". Tách bạch trợ lý *hỗ trợ sử dụng* với AI *dữ liệu*.
- **Khu giới thiệu app nghiệp vụ:** thẻ có nhãn danh mục, 3–4 bullet tính năng, dòng "Cài trong vài giây, không cần thiết lập" và nút Cài đặt.

👉 *Điểm hay:* Trang chủ không phải dashboard số liệu chung chung mà là **danh sách việc cần làm để kích hoạt sản phẩm**. Đây là tư duy product-led growth.

### 3.2 Salework Space AI
- Giao diện chat tối giản kiểu ChatGPT, lịch sử hội thoại ở sidebar.
- **Chọn model theo tầng thương hiệu riêng:** SA-lite / SA-smart / SA-ultra (ẩn tên nhà cung cấp; trang Quản trị AI cho thấy dùng Anthropic cho tìm kiếm Internet).
- **Thẻ prompt mẫu theo nghiệp vụ:** Vẽ biểu đồ · Tóm tắt dữ liệu · Dựng query · So sánh tăng trưởng.
- Nút "Ngữ cảnh" để gắn nguồn dữ liệu (base/bảng) và đính kèm file.
- Có dòng miễn trừ "AI có thể sai — kiểm tra lại thông tin quan trọng".

### 3.3 Đồng nghiệp AI: tính năng khác biệt nhất
- Mô hình **"tuyển nhân viên AI"**: mỗi agent có tên người Việt + vai trò (Minh Data, Lan Marketing, Hà CSKH, Thảo Nhân sự, Tuấn Kế toán, Vy Thư ký, Khoa Chiến lược, Bảo Phản biện, Ngọc Biên tập, Kỹ sư trực), gắn sẵn tầng model.
- **Gói khởi đầu** "Tuyển cả đội" (Data + Chiến lược + Phản biện) để chạy ngay dự án nhóm.
- **"Lập dự án nhóm":** nhiều agent thảo luận, phản biện và đề xuất phương án (multi-agent debate).
- Agent được @nhắc trong Chat, có **bộ nhớ dài hạn** ("Điều đã học") và **việc định kỳ**.
- KPI đầu trang: số đồng nghiệp AI, việc giao tuần này, dự án chạy/xong, điều đã học, token AI tháng này.
- Sidebar: Đội ngũ · Dự án nhóm · Việc đã giao · Chờ duyệt · Phòng ban AI · Thư viện · Kết nối. Có **human-in-the-loop** qua mục "Chờ duyệt".

### 3.4 Chat
- Bố cục 2 cột kiểu Slack/Zalo PC: danh sách hội thoại + khung tin nhắn.
- Space Assistant chào và đưa **lựa chọn nhanh dạng nút** (Kết nối shop, Đưa dữ liệu từ Excel, Theo dõi đơn hàng, Dựng báo cáo, Tìm hiểu sản phẩm…). Chat được dùng làm kênh onboarding.
- Kênh phòng ban được **tạo sẵn tự động** theo cơ cấu tổ chức.

### 3.5 Mail
- Bố cục 3 cột chuẩn (thư mục, danh sách thư, nội dung thư).
- Thư mục: Hộp thư đến, Đã gắn sao, Đã gửi, Bản nháp, Lưu trữ, Thư rác, Thùng rác. Có thư mục tuỳ chỉnh, Tag, Chữ ký, Mẫu email, Cài đặt tên miền.
- Banner cảnh báo "Chờ cấu hình mail domain": tính năng được khoá cho đến khi admin cấu hình xong.

### 3.6 Base: lõi dữ liệu của nền tảng
- Tương tự Airtable/Lark Base. Base gồm nhiều bảng, mỗi bảng có nhiều view.
- **Base hệ thống "Dữ liệu chung"** do App Platform sinh ra, có sẵn 4 bảng: Nhân viên, Khách hàng, Lịch làm việc, Ngày nghỉ lễ. Đây là **mô hình dữ liệu dùng chung** cho các app nghiệp vụ.
- Thanh công cụ bảng: Lọc · Sắp xếp · Nhóm · Tô màu · Tuỳ chỉnh trường · Chiều cao dòng · Xuất · Hoạt động · Dòng đã xoá · Chia sẻ. Mỗi cột có dòng tổng hợp "＋ chọn hàm".
- **Tự động hoá** (ở chân sidebar), **Tích hợp/Data Connect**: Khoá API, Nguồn vào, Webhook ra, Nhật ký, kèm dashboard "Sức khoẻ giao webhook" (đã giao/chờ/thất bại/dừng).
- **Ask AI gắn ngữ cảnh bảng**, gợi ý: tạo cột công thức, tạo view Kanban/Lịch, liên kết bảng, nhập Excel, tìm bản ghi trùng, "Ai đang có quyền với bảng này?".
- Phân vùng: Của tôi · Đã ghim · Được chia sẻ · Thùng rác · Base của công ty (admin).

### 3.7 Cloud
- Trình quản lý file: Tất cả · Tài liệu của tôi · Được chia sẻ · Gần đây · Thùng rác · Quản lý dung lượng.
- Breadcrumb, tìm kiếm, sắp xếp, chuyển lưới/danh sách, kéo-thả để tải lên. Thanh dung lượng ở chân sidebar (0 B / 10 GB).

### 3.8 Wiki
- Header lớn "Kho tri thức của…", tìm toàn cục **⌘K**.
- Tổ chức theo **Không gian** (ví dụ "Sổ tay nhân viên", "Quy trình phòng Kinh doanh"), có thể mời đồng nghiệp cùng soạn.
- **RAG theo không gian:** "Hỏi Space AI" trong mỗi không gian, câu trả lời có **liên kết nguồn**.

### 3.9 Workplace
- Bảng tin kiểu Facebook Workplace. Ô soạn bài có 5 loại: Ảnh & tệp · Khảo sát · Sự kiện · Ghi nhận · Thông báo. Có tab lọc theo loại.
- Cột phải: Thẻ hồ sơ của tôi (bài đăng/ghi nhận/nhóm), Nhóm, Sự kiện sắp tới, Người mới gia nhập, Sinh nhật hôm nay, Hashtag nổi bật.
- Sidebar: Bảng tin, Thông báo, Ghi nhận, Sự kiện, Nhóm, Danh bạ, Hồ sơ.

### 3.10 Quản trị
| Trang | Điểm thiết kế đáng chú ý |
|---|---|
| Tổng quan | Lối tắt app + Space Assistant |
| Nhân viên | 4 thẻ KPI (Tổng/Hoạt động/Quản trị viên/Phòng ban); bảng có lọc vai trò + trạng thái; cột "Vai trò trên ứng dụng"; nút **"Đồng bộ từ Salework"** cạnh "Thêm nhân viên" |
| Phòng ban | Theo cơ cấu Salework |
| Chức vụ | **Mô hình RBAC:** gom quyền ứng dụng thành chức vụ rồi gán cho nhân viên. Thẻ chức vụ hiển thị các quyền tiêu biểu kèm "+16" và số người. Có `Default_Empty_Role` (mặc định) và chức vụ "Quyền lẻ" (`ROLE:<user>`) được sinh tự động để tương thích hệ thống cũ |
| Quyền truy cập | **Danh mục quyền chỉ để tra cứu** (23 quyền, nhóm theo app, kèm mã như `INVENTORY_ORDER_MANAGE`, `FINANCE_RECONCILE`). Ghi rõ: "Quyền được cấp qua chức vụ, không cấp lẻ ở đây" |
| Gói dịch vụ | Gói đang dùng (trạng thái Đã thanh toán/Hết hạn, hạn mức shop/tài khoản, ngày hết hạn, Gia hạn/Nâng cấp) + gói khả dụng (giá "Chỉ từ … ₫/tháng", Kích hoạt) + **Ví** dùng chung cho mọi công ty mình sở hữu |
| Hoá đơn, Ví | Tách trang riêng |
| Bảo mật | 2FA; ứng dụng mobile đang giữ phiên; danh sách thiết bị (trình duyệt/HĐH, thời gian, vị trí GeoIP, IP, trạng thái, "Thiết bị này"), Đăng xuất từng thiết bị hoặc tất cả; lịch sử đăng nhập; cảnh báo IP lạ |
| Cài đặt | Logo, thông tin công ty. **Mã công ty** (`swXXXXXX`) để nhân viên đăng nhập dạng `mã/tên_đăng_nhập` hoặc qua trang riêng `/login/<mã>` (multi-tenant) |
| Salework Space AI | Bật/tắt AI toàn công ty; model mặc định; danh sách model cho phép chọn (bộ chọn chỉ hiện khi bật từ 2 model); cấp quyền AI từng người (ROOT luôn có, ADMIN vẫn cần cấp); mở Đồng nghiệp AI cho toàn công ty; **Internet cho AI** có hạn mức lượt/ngày, **chặn PII** (SĐT, email, CCCD, STK) trước khi gửi ra ngoài, danh sách tên miền cho phép/chặn, trần lượt theo công ty/người; xem mức dùng token |

### 3.11 Kho ứng dụng
- Lọc theo danh mục (Bán hàng, Quy trình, Công việc, Nhân sự, Giao tiếp) và trạng thái (Chưa cài).
- 13 app: Đề xuất & Phê duyệt, Chấm công, Announcement, Nhân sự, Tính lương, Tuyển dụng, CRM, Công việc, Mục tiêu (OKR), Thu chi, Mua sắm, Tài sản, Meeting.
- **App liên thông với nhau:** Mua sắm tự chuyển sang Thu chi, Tuyển dụng đẩy offer sang hồ sơ Nhân sự, Tài sản cấp phát qua luồng duyệt. Các app này chạy trên Base ("Base do ứng dụng trong App Platform tạo ra").

---

## 4. Hệ thống thiết kế (Design System)

| Thành phần | Quan sát |
|---|---|
| Phong cách | Tối giản kiểu shadcn/ui: nền trắng, viền xám mảnh, bo góc ~8–12px, đổ bóng rất nhẹ |
| Màu | Trung tính (đen/xám) cho nút chính (nút "Tạo…", "Soạn thư" màu đen). **Tím** là màu nhấn của AI (Đồng nghiệp AI, Wiki, "Tuyển đồng nghiệp"). Xanh lá cho trạng thái "Hoạt động", cam/đỏ cho "Hết hạn" |
| Typography | Sans-serif hiện đại; tiêu đề trang đậm + dòng mô tả xám nhỏ ngay dưới (mọi trang đều có mẫu này) |
| Icon | Bộ icon nét mảnh (Lucide). Icon app nghiệp vụ đặt trong ô vuông màu pastel |
| Thẻ KPI | Icon tròn màu + số lớn + nhãn nhỏ (dùng chung ở Nhân viên, Đồng nghiệp AI) |
| Empty state | Thống nhất: icon trong khung tròn → tiêu đề → 1 câu hướng dẫn cụ thể → CTA chính. Câu chữ thân thiện, có ví dụ ("ví dụ 'Sổ tay nhân viên'…") |
| Badge/Chip | Nhãn danh mục bo tròn; badge vai trò (Quản trị, ADMIN/MEMBER/ROOT); tag tầng model (SA-lite/smart) |
| Microcopy | Tiếng Việt tự nhiên, giải thích *hệ quả* của thiết lập ("Tắt = không ai dùng được AI, kể cả ROOT"; "Chưa có chức vụ thì không nhận được quyền") |
| Phím tắt | ⌘K cho tìm kiếm; Enter gửi / Shift+Enter xuống dòng |

---

## 5. Các quyết định thiết kế đáng học

1. **AI hiện diện khắp nơi nhưng gắn ngữ cảnh**, không chỉ là một module: panel bên phải tự gắn bảng/không gian hiện tại, gợi ý câu hỏi đúng ngữ cảnh.
2. **Tách 3 lớp AI:** Assistant hỗ trợ sử dụng (không đọc dữ liệu), Space AI (hỏi dữ liệu) và Đồng nghiệp AI (agent làm việc có bộ nhớ, giao việc, cần duyệt).
3. **Quản trị AI chi tiết cho doanh nghiệp:** cấp quyền từng người, giới hạn model, hạn mức token/lượt, chặn PII, whitelist/blacklist tên miền. Đây là điểm bán hàng với khách B2B.
4. **RBAC rõ ràng:** quyền theo mã có cấu trúc, chỉ cấp qua chức vụ; trang quyền chỉ để tra cứu nhằm tránh cấp quyền rời rạc.
5. **Base làm lõi dữ liệu chung**, các app nghiệp vụ dựng trên đó, có API/Webhook. Kiến trúc nền tảng (App Platform) chứ không phải các app rời.
6. **Chuyển đổi khách cũ mượt:** đồng bộ danh bạ tự động, giữ app cũ, nút quay về giao diện cũ, checklist kích hoạt.
7. **Onboarding bằng empty state + checklist + chat gợi ý dạng nút.**
8. **Multi-tenant bằng mã công ty** cho đăng nhập nhân viên; ví gắn với người dùng, dùng chung cho nhiều công ty.

## 6. Điểm còn hạn chế (quan sát được)

- **Copy bị lặp:** mô tả "Salework Chat" trùng với "Salework Tài Chính" ("Theo dõi, phân tích báo cáo tài chính…"). Mô tả eTax lại nói về "thu chi, biến động số dư ngân hàng" (giống Banking).
- Chữ hoa thường không nhất quán: "Salework kho Vận", "Announcement" và "Meeting" để tiếng Anh giữa các tên tiếng Việt.
- Khối "Chào mừng / Ứng dụng khác" lặp lại ở cả Trang chủ và Quản trị › Tổng quan.
- Hiển thị tên người dùng là **số điện thoại** ("Chào buổi sáng, 0915738888") khi chưa đặt tên hiển thị.
- Chức vụ kỹ thuật lộ ra giao diện (`Default_Empty_Role`, `ROLE:<username>`), khó hiểu với admin không chuyên.
- Trang Bảo mật hiển thị nhiều phiên "Đang hoạt động" từ nhiều tháng trước. Nên tự hết hạn phiên hoặc nhắc dọn.
- Mô tả trên trang Phòng ban ghi 0, trong khi trang Nhân viên ghi "Phòng ban 0" nhưng "Theo cơ cấu Salework", dễ gây nhầm.

## 7. Gợi ý nếu dùng làm tham chiếu cho ZPS-SALEKIT

- Áp dụng **layout rail + sidebar module + AI panel ngữ cảnh**.
- Dùng **mẫu header thống nhất** (tiêu đề + mô tả + CTA phải) và **mẫu empty state** cho mọi màn hình.
- Xây **RBAC dạng mã quyền theo app → chức vụ → nhân viên** ngay từ đầu.
- Có **checklist kích hoạt trên trang chủ** thay cho dashboard trống.
- Nếu có AI: tách quyền AI, hạn mức token, chặn PII ở trang quản trị riêng.

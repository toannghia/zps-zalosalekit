# ZPS SaleKit – Chat Zalo cá nhân cho cả đội, có phân quyền

Liên kết các **tài khoản Zalo cá nhân** của shop vào hệ thống **một lần** (quét QR). Sau đó nhân viên đăng nhập bằng tài khoản riêng và chat với khách **mà không cần cầm điện thoại hay mật khẩu Zalo**. Mỗi người chỉ thấy đúng những khách được phân quyền.

> ⚠️ Kết nối Zalo dùng thư viện mã nguồn mở [`zca-js`](https://github.com/RFS-ADRENO/zca-js). Thư viện này giả lập Zalo Web và **không phải API chính thức** của Zalo. Zalo có thể hạn chế hoặc khoá tài khoản (nhất là khi gửi hàng loạt hay gửi quá nhanh), hoặc đổi giao thức khiến hệ thống tạm ngừng hoạt động. Hãy dùng thử với số phụ trước.

Thiết kế dựa trên phân tích Salework Zalo: [docs/phan-tich-salework-zalo-phan-quyen.md](docs/phan-tich-salework-zalo-phan-quyen.md).

## Tài liệu

- 📘 **Hướng dẫn sử dụng** cho quản trị viên và nhân viên: [Markdown](docs/huong-dan-su-dung/README.md) · [PDF để gửi/in](docs/huong-dan-su-dung/huong-dan-su-dung.pdf)
- 📄 **Tài liệu giới thiệu giải pháp** (gửi khách hàng/đối tác): [Markdown](docs/gioi-thieu/README.md) · [PDF](docs/gioi-thieu/gioi-thieu-zps-salekit.pdf)
- 🎬 **Video giới thiệu** (~2,5 phút, lồng tiếng Việt bằng giọng AI ZPS Voice TTS): [gioi-thieu-zps-salekit.mp4](docs/video/gioi-thieu-zps-salekit.mp4) · phụ đề [.srt](docs/video/gioi-thieu-zps-salekit.srt) · [ảnh bìa](docs/video/anh-bia.png)
- 🐳 **Triển khai lên VPS bằng Docker**: [docs/trien-khai-vps.md](docs/trien-khai-vps.md)
- 🛠 Dựng lại ảnh, PDF, video khi giao diện thay đổi: [docs/_media](docs/_media/README.md)

## Tính năng

| Nhóm | Có gì |
|---|---|
| Liên kết Zalo | Quét QR, phiên lưu **mã hoá AES-256-GCM**, tự đăng nhập lại khi khởi động, theo dõi trạng thái (kết nối / mất kết nối / hết phiên), tạm ngắt, gỡ liên kết (giữ lịch sử) |
| Hộp thư chung | Gộp nhiều số Zalo, lọc theo số; lọc *Chưa đọc · Chưa trả lời · Của tôi · Chưa phân công*; tìm kiếm; realtime qua WebSocket |
| Phân quyền 3 lớp | ① số Zalo nào ② khách nào (người phụ trách + "thấy khách chưa phân công") ③ được làm gì: gửi tin, xem SĐT, nhận/giao khách, quản lý nhóm Zalo, xác nhận mã ưu đãi |
| Người phụ trách | Nhận khách, giao cho người khác, nhiều người cùng phụ trách, **lịch sử phân công**, **bàn giao hàng loạt** khi nhân viên nghỉ |
| Kiểm soát | Mỗi tin gửi đi **ghi tên nhân viên đã gửi**; tin gửi từ app Zalo trên điện thoại vẫn được lưu (📱); **che số điện thoại** (cả trong nội dung tin) với người không có quyền; **từ khoá cấm** chặn tin trước khi gửi và ghi lại vi phạm |
| CRM nhẹ | Biệt danh nội bộ, ghi chú, ngày sinh, lịch sử mua/dịch vụ (nhập tay hoặc import CSV) |
| 🤖 Chăm sóc tự động | Tự chia nhóm khách (sinh nhật, đến hạn quay lại theo chu kỳ dịch vụ, đã hỏi chưa chốt, mới mua 1 lần, lâu chưa quay lại) → nhắn qua đúng số Zalo đang chăm khách, **giãn nhịp an toàn** (giờ yên lặng, giới hạn/số/ngày, giới hạn/khách/tuần), tự **huỷ khi khách nhắn lại**, ngưng khi khách nhắn “dừng”, tự tạm dừng số Zalo khi lỗi liên tiếp; xem trước người nhận; đo tỉ lệ phản hồi/quay lại mua. Có thêm nhóm **hỏi thăm sau khi mua**, **mã ưu đãi** (chỉ cấp khi tin gửi thành công, nhân viên bấm "Dùng" ngay trong khung chat), **giới thiệu bạn bè** (quà cho cả hai bên, tự nhắn cảm ơn người giới thiệu), **chuỗi tin nhiều bước sau mua** (D+1, D+7, D+30…), **gộp khách theo SĐT** giữa nhiều số Zalo và **cổng nhận đơn từ POS/ZENPOS**. Chi tiết: [docs/phuong-an-cham-soc-tu-dong.md](docs/phuong-an-cham-soc-tu-dong.md), tích hợp POS: [docs/tich-hop-pos.md](docs/tich-hop-pos.md) |
| 🎟 Mã ưu đãi | Màn hình quầy: nhập mã khách đưa → kiểm tra đúng khách, còn hạn, chưa dùng, đủ hoá đơn tối thiểu → xác nhận, tự tính tiền giảm và ghi lần mua. Quyền **"Xác nhận mã ưu đãi"** cho thu ngân (không cần phụ trách khách). Lịch sử xác nhận theo ngày; admin lọc/tìm mã, **gia hạn, huỷ, hoàn tác lần dùng nhầm**, lịch sử từng mã, **báo cáo** theo nguồn/người xác nhận, **xuất CSV**. Chi tiết: [docs/ma-uu-dai.md](docs/ma-uu-dai.md) |
| 🫂 Nhóm Zalo | Xem thành viên và vai trò ngay trong khung chat nhóm; **thêm người theo SĐT**, duyệt/từ chối yêu cầu vào nhóm, xoá, chặn, đặt phó nhóm; đổi tên, cài đặt quyền nhóm, bật/tắt **link mời**; **tạo nhóm**; **gửi tin, bình chọn, ghi chú vào nhiều nhóm** có hẹn giờ và giãn nhịp; nhật ký mọi thao tác; giới hạn an toàn/ngày. Chi tiết: [docs/quan-ly-nhom-zalo.md](docs/quan-ly-nhom-zalo.md) |
| ⏱ Phản hồi khách | Đo thời gian khách chờ trả lời (chỉ tính giờ làm việc); quá mốc thì **nhắc người phụ trách** (chưa ai phụ trách → người trực), quá lâu nữa **báo quản lý**; chuông 🔔 + thông báo máy tính, nhãn "⏰ chờ X phút" trong danh sách chat, nút "Không cần trả lời"; admin xem **khách đang chờ** và **thống kê theo nhân viên** (đúng hạn, thời gian trả lời, số lần bị nhắc). Chi tiết: [docs/phan-hoi-khach.md](docs/phan-hoi-khach.md) |

## Cài đặt

Yêu cầu: **Node.js ≥ 24** (chạy thẳng TypeScript có sẵn trong Node, không cần build backend), **pnpm**, **PostgreSQL ≥ 15** (dùng luôn container `postgres` trong `docker-compose.yml`: `docker compose up -d postgres`).

```bash
pnpm install
pnpm build
```

```bash
cp .env.example .env
```

`.env` là **file cấu hình duy nhất** cho mọi cách chạy (production, Docker, chạy thử, dựng tài liệu); các mục được chia nhóm và giải thích ngay trong [.env.example](.env.example). Muốn chỉnh gì, chỉ sửa file này rồi khởi động lại.

Mở `.env`, điền `APP_SECRET` (chuỗi ngẫu nhiên ≥ 32 ký tự), `POSTGRES_PASSWORD` và `DATABASE_URL` (xem chú thích trong `.env.example`):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Bảng trong database được tạo tự động khi ứng dụng khởi động. Tạo tài khoản **Quản trị hệ thống** đầu tiên (mật khẩu sẽ được hỏi khi chạy) — tài khoản này tạo các **đơn vị** và quản trị viên của từng đơn vị trên trang *Quản trị hệ thống*:

```bash
pnpm create-admin root "Quản trị hệ thống"
```

Không có tài khoản mặc định; quên mật khẩu thì chạy lại lệnh này với cùng tên đăng nhập (thêm `--unit <mã đơn vị>` để đặt lại cho quản trị viên của một đơn vị). Chi tiết: [Tài khoản quản trị](docs/huong-dan-su-dung/README.md#31-tài-khoản-quản-trị-viên).

Đang dùng bản cũ (SQLite)? Chuyển dữ liệu sang PostgreSQL thành "Đơn vị #1": `pnpm migrate-sqlite data/salekit.db` — xem [docs/trien-khai-vps.md](docs/trien-khai-vps.md#chuyển-dữ-liệu-từ-bản-sqlite-cũ).

Chạy:

```bash
pnpm start
```

Mở http://127.0.0.1:4000 rồi làm theo thứ tự:

1. **Số Zalo** › *Liên kết số Zalo* › quét QR bằng app Zalo trên điện thoại của số đó.
2. **Nhân viên & phân quyền** › *Thêm nhân viên* › *Phân quyền*: tick số Zalo, chọn mẫu quyền (Sale/KTV, Lễ tân/CSKH, Giám sát) rồi chỉnh thêm nếu cần.
3. Nhân viên đăng nhập và vào **Tin nhắn**.

### Chạy thử không cần Zalo thật

Dùng Zalo giả lập (QR giả tự "được quét" sau vài giây, khách giả tự nhắn tin), dữ liệu để riêng ở database `DEMO_DATABASE_URL`, không đụng dữ liệu thật. Điền `DEMO_DATABASE_URL`, `DEMO_ADMIN_PASSWORD`, `DEMO_STAFF_PASSWORD` trong `.env`, rồi:

```bash
pnpm demo:admin
```

```bash
pnpm demo
```

Đăng nhập bằng `admin` và `DEMO_ADMIN_PASSWORD`, mở http://127.0.0.1:4000 (đổi bằng `DEMO_PORT`).

### Phát triển

```bash
pnpm dev:server
```

```bash
pnpm dev:web
```

Mở http://localhost:5173 (Vite tự chuyển `/api` và `/socket.io` sang server ở cổng 4000).

```bash
pnpm test
```

```bash
pnpm typecheck
```

## Kiến trúc

```
server/src
  index.ts            khởi động Fastify + Socket.IO, phục vụ web/dist
  app.ts              ghép route, xác thực Bearer token
  db.ts               PostgreSQL (pg): phạm vi đơn vị (AsyncLocalStorage → RLS), dịch SQL, giao dịch, migration
  schema.ts           lược đồ: unit_id mọi bảng, trigger chống tham chiếu khác đơn vị, Row-Level Security

  crypto.ts           scrypt (mật khẩu), HMAC token, AES-GCM (phiên Zalo)
  permissions.ts      ★ toàn bộ luật phân quyền: visibilitySql, conversationPerms, audienceFor, che SĐT
  views.ts            dữ liệu trả về theo từng người xem (đã che SĐT nếu cần)
  zalo/types.ts       giao diện ZaloDriver / ZaloSession
  zalo/zcaDriver.ts   driver thật (zca-js)
  zalo/mockDriver.ts  driver giả lập cho dev/test
  zalo/manager.ts     giữ phiên từng số, luồng QR, nhận/lưu tin, chống trùng tin, đẩy realtime đúng người
  routes/*            auth, units (Quản trị hệ thống), staff (phân quyền, bàn giao), zaloAccounts, conversations, keywords, care, integration
  care/segments.ts    phân nhóm khách quay lại (hàm thuần, port từ zalo-cskh-spec)
  care/guard.ts       luật trước khi gửi: giờ yên lặng, tần suất, điều tốc theo số Zalo, từ chối nhận tin
  care/engine.ts      xếp hàng (chống trùng), gửi giãn nhịp, huỷ khi khách nhắn lại, thống kê
  care/customers.ts   gộp khách theo SĐT giữa nhiều số Zalo (hội thoại chính, mốc chống trùng)
  care/voucher.ts     mã ưu đãi: tạo mã, điều kiện dùng, hạn dùng
  care/referral.ts    giới thiệu bạn bè: mã khách, quà chào mừng / cảm ơn
  routes/integration.ts  cổng POS: POST /api/integrations/purchases (x-api-key)
  routes/vouchers.ts  mã ưu đãi: tra & xác nhận tại quầy, hoàn tác, gia hạn, huỷ, báo cáo, xuất CSV, lịch sử từng mã
  groups/service.ts   quản lý nhóm Zalo: thành viên, cài đặt, tạo nhóm, gửi vào nhiều nhóm (giãn nhịp), nhật ký
  routes/groups.ts    API nhóm + kiểm quyền "quản lý nhóm"
web/src               React + Vite: Chat (kèm panel chăm sóc / panel nhóm), Số Zalo, Nhân viên & phân quyền, Từ khoá cấm, Chăm sóc tự động, Nhóm Zalo, Mã ưu đãi
```

**Luật hiển thị hội thoại** (`server/src/permissions.ts`):

```
admin                         → thấy tất cả
nhân viên, số Zalo không được cấp → không thấy
nhân viên là người phụ trách   → thấy
hội thoại chưa có ai phụ trách → thấy nếu bật "Thấy khách chưa phân công"
còn lại                        → không thấy (API trả 404, không lộ là có tồn tại)
```

Sự kiện realtime chỉ gửi tới đúng những người được thấy. Khi bị đổi quyền, nhân viên bị ngắt kết nối realtime và tự tải lại theo quyền mới. Khi bị khoá hay đổi mật khẩu, token cũ hết hiệu lực ngay.

## Lưu ý vận hành

- **Bảo mật `APP_SECRET` và thư mục `data/`.** Có hai thứ này là điều khiển được các tài khoản Zalo đã liên kết. Đổi `APP_SECRET` thì mọi phiên Zalo cũ không giải mã được nữa và phải quét QR lại.
- Chạy sau reverse proxy có **HTTPS** nếu cho nhân viên truy cập từ xa (`HOST=0.0.0.0`).
- Nếu chủ tài khoản đăng nhập **Zalo Web** ở trình duyệt khác, phiên trên hệ thống sẽ bị Zalo đá ra: trạng thái chuyển "Hết phiên" và cần liên kết lại.
- Hệ thống chỉ lưu tin **từ lúc liên kết trở đi**, chưa kéo lịch sử cũ.

## Chưa làm (bước tiếp theo)

- Gửi ảnh, tệp, sticker; trả lời trích dẫn; tin nhắn mẫu.
- Kéo lịch sử tin cũ khi mới liên kết; đồng bộ danh bạ, nhãn từ Zalo.
- Tự chia khách mới (round-robin theo ca), cảnh báo khách chờ quá lâu (SLA), báo cáo theo nhân viên.
- Nhiều công ty trên một máy chủ (multi-tenant).

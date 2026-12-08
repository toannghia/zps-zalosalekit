# Phương án: Chăm sóc khách tự động (tích hợp module "Khách quay lại")

> Nguồn tham chiếu: `zps-cskh-thammy/zalo-cskh-spec`, gồm `SPEC.md` mục 1b và 7 (JA3, JD9, JX3, JX4), `packages/core/src/retention.ts`, `apps/api/src/retention.ts`, `packages/core/src/resolveSend.ts`.
> Đích: ZPS-SALEKIT (Zalo cá nhân qua `zca-js`, Fastify + SQLite `node:sqlite`, React/Vite).

## 0. Trạng thái triển khai (12/2026)

| Phần | Trạng thái | Ghi chú |
|---|---|---|
| Giai đoạn 1–3 (dữ liệu, nhóm khách, hàng đợi, tự động) | ✅ Xong | `server/src/care/{segments,guard,render,engine}.ts`, `routes/care.ts`. Có thêm **cooldown 30 ngày** giữa các kịch bản khác nhau cho cùng một khách (trừ sinh nhật và hỏi thăm sau mua) |
| Nhóm "Hỏi thăm sau khi mua" (`after_purchase`) | ✅ Xong | 1–3 ngày sau lần mua gần nhất, mỗi lần mua chỉ một tin |
| Giai đoạn 4: voucher | ✅ Xong | `care/voucher.ts`. Mã `ZPS-XXXXXX` **chỉ tạo khi tin thật sự gửi đi**, gửi lỗi thì huỷ mã. Nhân viên bấm "Dùng" trong khung chat để ghi lần mua đã giảm. Admin cấp/huỷ mã tay. Quản lý và xác nhận mã ở trang riêng **🎟 Mã ưu đãi**: [docs/ma-uu-dai.md](ma-uu-dai.md) |
| Giới thiệu bạn bè | ✅ Xong (mặc định tắt) | `care/referral.ts`. Mỗi khách có mã (biến `{ma_gioi_thieu}`). Khách mới báo mã thì nhận quà chào mừng; lần mua đầu của khách mới thì người giới thiệu nhận quà cảm ơn. Giới hạn số lượt mỗi tháng |
| Tự nhắn cảm ơn người giới thiệu | ✅ Xong | Kịch bản nhóm “Cảm ơn người giới thiệu” (gửi theo sự kiện, không quét). Khi thưởng người giới thiệu, hệ thống xếp tin kèm mã quà thật (`{voucher}`, `{uu_dai}`, `{han_dung}`) và tên bạn (`{ban}`), vẫn qua đủ luật an toàn. Bật nhanh ở tab “Giới thiệu bạn & POS”. Tắt kịch bản thì vẫn thưởng mã, chỉ không nhắn |
| Nối POS / ZENPOS | ✅ Xong | `routes/integration.ts`, tài liệu: [tich-hop-pos.md](tich-hop-pos.md). Khớp theo SĐT, chống trùng theo `ref`, đánh dấu mã đã dùng |
| Gộp khách theo SĐT giữa nhiều số Zalo | ✅ Xong | `care/customers.ts`. Các hội thoại 1-1 cùng SĐT (sau chuẩn hoá `+84`/`84`/`0`) là **một khách**: lần mua, ngày sinh, từ chối nhận tin, mã ưu đãi, mã giới thiệu dùng chung. Tin tự động chỉ gửi **một lần**, qua hội thoại khách nhắn gần nhất; tần suất, cooldown, "khách vừa chat" và huỷ khi khách nhắn lại xét trên mọi số. POS/CSV ghi một lần mua cho khách. Nhân viên thấy một hội thoại của khách là dùng được mã của khách. Gộp tự động theo SĐT, chưa có gộp/tách tay |
| Chuỗi nhiều bước (D+1, D+7, D+30…) | ✅ Xong | Nhóm “Chuỗi chăm sóc sau mua”: 1–6 bước theo mốc ngày sau lần mua gần nhất, mỗi bước có biến thể và ưu đãi riêng. Lỡ lượt quét vẫn gửi trong 3 ngày ân hạn. Khách mua lại thì chuỗi bắt đầu lại. Tuỳ chọn dừng chuỗi khi khách đã trả lời. Thống kê số tin đã gửi theo từng bước |
| Thử trên Zalo thật | ⏸ Chưa làm | Mới kiểm thử bằng mock driver (52 test) và demo |

## 1. Tóm tắt

Đưa phần **phân nhóm khách quay lại + chiến dịch + sinh nhật tự động + gửi lại tin bị hoãn** từ bản spec sang SaleKit. Mục tiêu là hệ thống tự nhắn khách cũ đúng lúc qua chính số Zalo cá nhân đang chăm khách đó, và dừng ngay khi khách trả lời để nhân viên tiếp.

Hai khác biệt lớn quyết định cách làm:

| | Bản spec (CSKH thẩm mỹ) | SaleKit |
|---|---|---|
| Kênh gửi | Zalo OA / ZBS: mẫu tin được Zalo duyệt, có tag 1/2/3 | Zalo **cá nhân** (`zca-js`, không chính thức): gửi text tự do, nhưng **dễ bị khoá nếu gửi hàng loạt** |
| Dữ liệu khách | Có hồ sơ khách, lịch hẹn, ca điều trị (`cases`), dịch vụ có `recall_days`, bảo hành | Chỉ có **hội thoại + tin nhắn**. Chưa có lần mua/làm dịch vụ, ngày sinh, đồng ý nhận tin |

Vì vậy, **không chép nguyên** module mà làm như sau:
- **Giữ logic**: phân nhóm (`buildSegments`), các luật chặn trước khi gửi (giờ yên lặng, giới hạn tần suất, từ chối nhận tin), chống gửi trùng, gửi lại tin bị hoãn, đo khách quay lại, voucher (giai đoạn sau).
- **Bỏ**: tag/mẫu ZBS, token OA, chi nhánh, consent y khoa, red-flag, bệnh án.
- **Bổ sung**: lớp dữ liệu "lần mua / dịch vụ" (chưa có), và **bộ điều tốc gửi tin theo từng số Zalo** để không bị khoá.

## 2. Phần tái sử dụng và phần phải viết mới

| Thành phần ở spec | Cách đưa vào SaleKit |
|---|---|
| `SEGMENTS`, `buildSegments()` (core/retention.ts) | **Port gần nguyên** sang `server/src/care/segments.ts`. Hàm thuần nên dễ test. `customers` → `conversations` (thread_type=0), `visits` → bảng `purchases` mới. Bỏ `warranty_expiring` ở v1, thêm `no_reply_since` (khách đã hỏi nhưng chưa chốt) |
| `resolveSend()` (đồng ý / giờ yên lặng / tần suất) | **Viết rút gọn** thành `care/guard.ts`: chỉ còn OPT_OUT, QUIET_HOURS, FREQUENCY_CAP, ACCOUNT_OFFLINE, ACCOUNT_DAILY_CAP, BANNED_KEYWORD, RECENT_HUMAN_CHAT. Không còn nhánh ZBS/tag |
| `sendOne()`: chỉ phát voucher khi tin thật sự đi | Giữ nguyên nguyên tắc trong `care/worker.ts` |
| `runCampaign()` / `campaignView()` (tỉ lệ quay lại) | Port. Định nghĩa "quay lại" phải đổi, xem mục 7 |
| `retryDeferred()` + `runDaily()` (idempotent theo ngày) | Thay bằng **hàng đợi có `scheduled_at`** + khoá idempotency UNIQUE. Tin bị hoãn chỉ dời giờ, không cần job "gửi lại" riêng |
| Voucher (`issueVoucher`, `redeemVoucher`, mã không dễ nhầm) | Port ở **giai đoạn 4** |
| Giới thiệu bạn bè (`validateReferral`…) | **Giai đoạn 5**, chỉ làm nếu shop cần |
| Trang `khach-quay-lai/page.tsx` (Next.js) | Viết lại bằng React/Vite theo style `web/src/pages/admin/*` |

## 3. Dữ liệu (migration mới, nối vào cuối `MIGRATIONS` trong `server/src/db.ts`)

```sql
-- Danh mục dịch vụ/sản phẩm và chu kỳ nhắc quay lại
CREATE TABLE services (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, recall_days INTEGER, -- NULL = không nhắc theo chu kỳ
  active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
);

-- Lần mua / làm dịch vụ: nhập tay trong khung chat, import CSV, hoặc đồng bộ từ ZENPOS (giai đoạn sau)
CREATE TABLE purchases (
  id INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  service_id INTEGER REFERENCES services(id),
  amount_vnd INTEGER, performed_at INTEGER NOT NULL, note TEXT,
  source TEXT NOT NULL CHECK (source IN ('manual','import','pos')), external_ref TEXT,
  created_by INTEGER REFERENCES users(id), created_at INTEGER NOT NULL,
  UNIQUE (source, external_ref)
);
CREATE INDEX idx_purchase_conv ON purchases(conversation_id, performed_at DESC);

-- Thông tin chăm sóc gắn vào hội thoại
ALTER TABLE conversations ADD COLUMN birth_date TEXT;           -- 'YYYY-MM-DD' hoặc '--MM-DD'
ALTER TABLE conversations ADD COLUMN care_opt_out_at INTEGER;   -- khách nhắn "dừng"/"huỷ" hoặc NV tắt tay
ALTER TABLE conversations ADD COLUMN last_inbound_at INTEGER;   -- tin cuối KHÁCH gửi (để dừng kịch bản)

-- Kịch bản chăm sóc (tự động theo nhóm hoặc chiến dịch chạy 1 lần)
CREATE TABLE care_rules (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('auto','campaign')),
  segment TEXT NOT NULL,                 -- dormant_90 | dormant_180 | recall_due | birthday_today | never_returned | no_reply_since
  zalo_account_id INTEGER REFERENCES zalo_accounts(id) ON DELETE CASCADE, -- NULL = mọi số
  variants_json TEXT NOT NULL,           -- nhiều biến thể nội dung, có biến {ten} {dich_vu} {so_ngay} {voucher}
  voucher_json TEXT,                     -- giai đoạn 4
  enabled INTEGER NOT NULL DEFAULT 0, created_by INTEGER REFERENCES users(id), created_at INTEGER NOT NULL
);

-- Hàng đợi + nhật ký: mỗi dòng là một tin dự kiến gửi cho một khách
CREATE TABLE care_sends (
  id INTEGER PRIMARY KEY,
  rule_id INTEGER NOT NULL REFERENCES care_rules(id) ON DELETE CASCADE,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL UNIQUE,  -- vd "r12:c345:2026-12" (sinh nhật theo năm, ngủ đông theo chu kỳ)
  text TEXT NOT NULL, scheduled_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','sent','skipped','failed','cancelled')),
  reason TEXT, message_id INTEGER REFERENCES messages(id), attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX idx_care_due ON care_sends(status, scheduled_at);

ALTER TABLE messages ADD COLUMN care_send_id INTEGER REFERENCES care_sends(id); -- tin do máy gửi → UI hiện 🤖

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
```

Ghi chú:
- `messages.via` đang có `CHECK (via IN ('app','native'))`. Trong SQLite, muốn sửa CHECK thì phải dựng lại bảng. Vì thế tin tự động vẫn để `via='app'`, `sent_by_user_id = NULL`, và nhận diện bằng cột `care_send_id`.
- **Khách = hội thoại 1-1** (thread_type=0) ở v1. Cùng một người nhắn với 2 số Zalo sẽ thành 2 hội thoại. Gộp theo SĐT để sau, khi có bảng `customers`.

## 4. Kiến trúc server

```
server/src/care/
  segments.ts    port buildSegments(): hàm thuần (now, conversations, purchases, services) → nhóm
  guard.ts       decide(conv, account, settings, now) → SEND | DEFER(until) | SKIP(reason)
  render.ts      chọn ngẫu nhiên 1 biến thể + điền biến; kiểm tra từ khoá cấm (findBannedKeyword)
  scheduler.ts   mỗi 15 phút: với rule đang bật → buildSegments → INSERT OR IGNORE care_sends (idempotency)
  worker.ts      mỗi 20–30 giây: lấy tin đến hạn, xếp theo số Zalo, gửi theo nhịp điều tốc
  routes.ts      /api/care/* (segments, rules, preview/dry-run, sends, stats, purchases, services)
```

Các điểm móc vào code hiện có:
- `ZaloManager.sendText()` được tách phần lõi thành `sendAs(conversationId, {userId|null, careSendId})`, để tin tự động cũng được lưu, phát realtime và hiện trong hộp thư như tin thường.
- **Khi khách nhắn tới** (chỗ manager lưu tin `direction='in'`): cập nhật `last_inbound_at`, **huỷ mọi `care_sends` đang `queued`** của hội thoại đó (reason `CUSTOMER_REPLIED`), và nếu nội dung khớp từ khoá từ chối (`dừng`, `huỷ`, `stop`, `không nhận`…) thì đặt `care_opt_out_at`.
- `index.ts` khởi động `scheduler` và `worker` cạnh `ZaloManager`, và dừng chúng khi tắt server.
- `ZALO_DRIVER=mock` dùng được ngay để test end-to-end.

## 5. Luật an toàn khi gửi (quan trọng nhất với Zalo cá nhân)

`guard.ts` kiểm tra theo thứ tự. Mặc định để thận trọng, admin chỉnh được trong `settings`.

| Luật | Mặc định | Kết quả |
|---|---|---|
| Khách đã từ chối nhận tin | — | SKIP `OPT_OUT` |
| Chỉ gửi vào hội thoại 1-1 **đã từng có tin hai chiều** (không nhắn người lạ) | bật | SKIP `NO_PRIOR_CHAT` |
| Nhân viên/khách vừa trao đổi trong 48 giờ (tránh chen ngang) | 48 giờ | SKIP `RECENT_HUMAN_CHAT` |
| Giờ yên lặng (giờ VN) | 20:00–08:30 | DEFER tới đầu khung cho phép + jitter |
| Tần suất mỗi khách | tối đa 2 tin tự động / 7 ngày, 1 tin / ngày | DEFER / SKIP `FREQUENCY_CAP` |
| Giới hạn mỗi số Zalo | 40 tin tự động / ngày, cách nhau 45–120 giây (ngẫu nhiên) | DEFER sang lượt/ngày sau |
| Số Zalo mất kết nối / hết phiên | — | DEFER, quá 24 giờ thì `failed` |
| Từ khoá cấm trong nội dung | — | SKIP `BANNED_KEYWORD` + ghi `blocked_send_log` |
| Lỗi từ Zalo khi gửi | — | thử lại tối đa 2 lần (backoff). **Nếu 3 lỗi liên tiếp trên cùng một số thì tự tạm dừng chăm sóc tự động của số đó và báo admin** |

Thêm các biện pháp chống tin rập khuôn: mỗi kịch bản bắt buộc **≥ 3 biến thể nội dung**, có cá nhân hoá `{ten}`, và nhịp gửi ngẫu nhiên. README đã cảnh báo rủi ro khoá tài khoản. Màn hình kịch bản cần nhắc lại cảnh báo này và khuyên chạy thử với số phụ.

## 6. Nhóm khách (port từ `SEGMENTS`)

| Nhóm | Điều kiện (khách không có lần mua trong 3 ngày tới / chưa opt-out) | Kiểu gửi gợi ý |
|---|---|---|
| `birthday_today` | `birth_date` trùng ngày hôm nay (giờ VN) | Tự động hằng ngày, khoá idempotency theo năm |
| `recall_due` | Lần mua cuối có `recall_days` và `số ngày ≥ recall_days − 3` và `< 180` | Tự động, khoá theo lần mua (`r:c:purchaseId`) |
| `dormant_90` | 90–179 ngày kể từ lần mua cuối | Tự động / chiến dịch, khoá theo quý |
| `dormant_180` | ≥ 180 ngày | Chiến dịch (nên có ưu đãi) |
| `never_returned` | Chỉ mua 1 lần, 30–179 ngày trước | Tự động, gửi 1 lần duy nhất |
| `no_reply_since` *(mới)* | Khách nhắn hỏi nhưng chưa có lần mua; tin cuối là của shop; im lặng 3–14 ngày | Tự động, gửi 1 lần duy nhất (follow-up chốt đơn) |

Mỗi hội thoại chỉ nhận **tối đa 1 tin trong 1 lượt quét**. Nếu khách thuộc nhiều nhóm thì lấy theo thứ tự ưu tiên `birthday > recall_due > no_reply_since > never_returned > dormant`.

## 7. Đo hiệu quả

Spec định nghĩa "quay lại = đặt lịch sau chiến dịch". SaleKit chưa có lịch hẹn, nên v1 đo bằng hai chỉ số:
- **Tỉ lệ phản hồi**: khách nhắn lại trong 7 ngày sau tin tự động. Đo được ngay từ bảng `messages`.
- **Tỉ lệ quay lại**: có `purchases` mới trong 90 ngày sau tin. Chỉ chính xác khi lần mua được nhập đủ, hoặc khi đã nối với ZENPOS.
- Thêm: số tin đã gửi / bị hoãn / bị bỏ qua theo lý do (giống `blockedReasons` ở spec), số khách từ chối nhận tin, và voucher đã phát/đã dùng (giai đoạn 4).

## 8. Giao diện

- **Trang mới "🤖 Chăm sóc tự động"** (admin, thêm vào `NAV` trong `web/src/App.tsx`), gồm 4 tab:
  1. *Nhóm khách*: số lượng mỗi nhóm, bấm vào xem danh sách (che SĐT theo quyền như `views.ts`).
  2. *Kịch bản*: tạo/sửa rule (nhóm, số Zalo, các biến thể nội dung, xem trước). Nút **"Chạy thử"** liệt kê ai sẽ nhận, nội dung cụ thể, và ai bị loại vì lý do gì, nhưng không gửi. Có công tắc Bật/Tắt.
  3. *Hàng đợi & lịch sử*: lọc theo trạng thái và lý do; huỷ từng tin hoặc huỷ cả lượt.
  4. *Hiệu quả*: các chỉ số ở mục 7.
  5. *Cài đặt*: giờ yên lặng, các giới hạn, từ khoá từ chối, nút dừng khẩn toàn hệ thống.
- **Trong khung Chat**, panel thông tin khách có thêm: ngày sinh, danh sách lần mua (nút "+ Ghi nhận mua"), công tắc "Không nhận tin tự động", và các tin tự động sắp gửi cho khách này (huỷ được). Tin tự động hiện nhãn 🤖 thay cho tên nhân viên.
- **Danh mục dịch vụ** (admin): tên + chu kỳ nhắc. Import CSV lần mua: `sđt/zalo_uid, dịch vụ, ngày, số tiền`, khớp hội thoại theo `phone`.
- **Phân quyền**: v1 chỉ admin tạo kịch bản. Nhân viên có quyền gửi tin trên số đó được ghi lần mua, đặt ngày sinh, bật/tắt opt-out. Sau có thể thêm quyền `can_manage_care` vào `staff_zalo_access`.

## 9. Lộ trình

| Giai đoạn | Nội dung | Ước lượng |
|---|---|---|
| **1. Nền dữ liệu** | Migration, CRUD `services`/`purchases`, ngày sinh, opt-out, panel khách trong Chat, import CSV | 3–4 ngày |
| **2. Nhóm khách + chiến dịch tay** | `segments.ts` (port + test), `guard.ts`, `render.ts`, `worker.ts` có điều tốc, `sendAs` trong manager, huỷ khi khách trả lời, chạy thử, tab Nhóm/Hàng đợi | 4–5 ngày |
| **3. Tự động** | `scheduler.ts`, rule `auto` (sinh nhật, đến hạn nhắc, chưa quay lại, follow-up chốt đơn), tự dừng số khi lỗi liên tiếp, tab Hiệu quả | 3 ngày |
| **4. Voucher** | Port `issueVoucher`/`redeemVoucher`, biến `{voucher}`, chỉ phát khi tin gửi thành công, huỷ voucher khi gửi lỗi, màn tra/dùng mã | 2–3 ngày |
| **5. Mở rộng** | Đồng bộ lần mua từ ZENPOS (webhook/API → `source='pos'`), giới thiệu bạn bè, gộp khách theo SĐT, chuỗi nhiều bước (D+1, D+7…) | tuỳ |

## 10. Kiểm thử

- Unit (`node --test`, giống `server/test`): `segments` với các mốc biên (89/90/179/180 ngày, sinh nhật 29/2, múi giờ VN), `guard` cho từng mã lý do, `render` (biến thiếu → không gửi).
- API dùng mock driver: rule bật → gửi đúng người và đúng nhịp; chạy scheduler 2 lần không gửi trùng; khách trả lời → hàng đợi bị huỷ; khách nhắn "dừng" → opt-out; số mất kết nối → hoãn; 3 lỗi liên tiếp → số bị tạm dừng.
- Kiểm tra thủ công trên `salekit-demo` (`.claude/launch.json`).

## 11. Cần chủ dự án quyết

1. **Nguồn dữ liệu lần mua**: nhân viên ghi tay / import CSV (làm được ngay), hay nối ZENPOS POS? Nếu nối thì cần tài liệu API hoặc webhook của ZENPOS.
2. **Mức điều tốc mặc định** (40 tin/số/ngày, cách 45–120 giây) có phù hợp với số lượng khách thực tế của shop không?
3. Có cần **voucher** và **giới thiệu bạn bè** ngay không, hay chỉ cần nhắn chăm sóc trước?
4. Tin tự động gửi **dưới danh nghĩa** ai: hiển thị "🤖 Tự động", hay gắn tên người phụ trách khách?

# Công cụ dựng tài liệu & video

Dùng để **chụp lại ảnh màn hình, xuất PDF hướng dẫn và dựng lại video giới thiệu** khi giao diện thay đổi. Không thuộc ứng dụng; không cần khi triển khai.

Yêu cầu: Google Chrome, `ffmpeg`, và **ZPS Voice TTS** đang chạy (mặc định `http://127.0.0.1:8001`) để lồng tiếng video.

Biến môi trường cho `video.mjs` (tuỳ chọn): `TTS_URL`, `TTS_VOICE` (mặc định "Ngọc Huyền", xem `GET /voices`), `TTS_SPEED` (mặc định 1.0), `TTS_API_KEY` (khi gọi TTS ở máy khác). Audio TTS được lưu cache ở `docs/_media/tts-cache/` theo (giọng, tốc độ, lời đọc); sửa lời trong `SCENES` thì chỉ cảnh đó đọc lại. Cách đọc tên riêng (VD "ZPS SaleKit") đặt trong bảng `SAY`; phụ đề vẫn hiện chữ gốc, mốc thời gian lấy từ TTS theo từng câu.

> **Giọng đọc là giọng AI.** Video tự ghi nhãn "Giọng đọc được tạo bằng AI (ZPS Voice TTS)" trên thẻ mở đầu, thẻ kết và trong metadata MP4 (`comment`, `AI-generated=true`). Khi đăng video, ghi thêm dòng này vào phần mô tả.

```bash
cd docs/_media && npm install
```

1. Tạo `docs/_media/media.env` (file này **không** đưa lên git) với nội dung:

   ```
   APP_SECRET=<chuỗi ngẫu nhiên ≥ 32 ký tự>
   PORT=4100
   HOST=127.0.0.1
   DATA_DIR=<đường dẫn tuyệt đối tới một thư mục trống, vd /tmp/zps-media-data>
   ZALO_DRIVER=mock
   MOCK_TRAFFIC=0
   ADMIN_PASSWORD=<mật khẩu admin demo>
   STAFF_PASSWORD=<mật khẩu chung cho nhân viên demo>
   ```

2. Tạo admin, chạy server demo (driver mock, dữ liệu trống):

   ```bash
   cd server && ADMIN_PASSWORD=... node --env-file=../docs/_media/media.env src/cli/createAdmin.ts admin "Chủ shop"
   node --env-file=../docs/_media/media.env src/index.ts
   ```

   Trong Claude Code desktop có sẵn cấu hình `salekit-media` trong `.claude/launch.json` để chạy server này.

3. Ở cửa sổ khác, trong `docs/_media`:

   | Lệnh | Kết quả |
   |---|---|
   | `node seed.mjs > seed.out.json` | Nạp dữ liệu mẫu (nhân viên, 2 số Zalo, khách hàng) |
   | `node shots.mjs` | Ảnh vào `docs/huong-dan-su-dung/images/` |
   | `node build-pdf.mjs` | `docs/huong-dan-su-dung/huong-dan-su-dung.pdf` và `docs/gioi-thieu/gioi-thieu-zps-salekit.pdf` (`node build-pdf.mjs gioi-thieu` để chỉ dựng một file) |
   | `node video.mjs` | `docs/video/gioi-thieu-zps-salekit.mp4` + `.srt` |

   `shots.mjs` và `video.mjs` làm thay đổi dữ liệu demo (liên kết thêm số, giao khách…). Trước mỗi lần chạy `video.mjs`, hãy **xoá thư mục DATA_DIR, tạo lại admin và chạy lại `seed.mjs`**.

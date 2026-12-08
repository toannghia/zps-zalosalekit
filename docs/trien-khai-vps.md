# Triển khai ZPS SaleKit lên VPS bằng Docker

## 1. Yêu cầu

- VPS Linux (Ubuntu 22.04/24.04…), tối thiểu 1 vCPU, 1 GB RAM, 10 GB ổ đĩa.
- Đã cài Docker và Docker Compose: `curl -fsSL https://get.docker.com | sh`
- Một tên miền (VD `salekit.tencuahang.vn`) trỏ bản ghi A về IP của VPS, để có HTTPS.

## 2. Lấy mã nguồn và cấu hình

```bash
git clone https://github.com/toannghia/zps-zalosalekit.git salekit
cd salekit
cp .env.example .env
```

Sửa `.env`:

| Biến | Giá trị |
|---|---|
| `APP_SECRET` | Chuỗi ngẫu nhiên ≥ 32 ký tự: `openssl rand -base64 32`. **Không đổi sau khi đã liên kết Zalo** (phiên Zalo được mã hoá bằng khoá này) |
| `ZALO_DRIVER` | `zca` (Zalo thật) |
| `DOMAIN` | Tên miền đã trỏ về VPS (chỉ cần khi dùng Caddy) |

`HOST`, `PORT`, `DATA_DIR` đã được `docker-compose.yml` đặt sẵn cho container, không cần sửa.

## 3. Chạy

**Cách A – VPS trống, để Caddy tự cấp HTTPS** (mở cổng 80, 443 trên tường lửa):

```bash
docker compose --profile https up -d --build
```

**Cách B – VPS đã có nginx:** chạy riêng ứng dụng (lắng nghe `127.0.0.1:4000`), rồi dùng mẫu [deploy/nginx-salekit.conf](../deploy/nginx-salekit.conf) (có cấu hình WebSocket cho tin nhắn thời gian thực) và `certbot --nginx` để bật HTTPS.

```bash
docker compose up -d --build
```

Tạo tài khoản quản trị (hỏi mật khẩu khi chạy):

```bash
docker compose exec app node server/src/cli/createAdmin.ts admin "Chủ shop"
```

Mở `https://<DOMAIN>`, đăng nhập, rồi liên kết số Zalo bằng mã QR.

## 4. Vận hành

| Việc | Lệnh |
|---|---|
| Xem log | `docker compose logs -f app` |
| Trạng thái (có kiểm tra sức khoẻ) | `docker compose ps` |
| Cập nhật phiên bản mới | `git pull && docker compose --profile https up -d --build` |
| Khởi động lại | `docker compose restart app` |

**Dữ liệu** (database SQLite gồm khách, tin nhắn, phiên Zalo đã mã hoá) nằm trong volume `salekit-data`. Sao lưu:

```bash
docker compose exec app node -e "const{DatabaseSync}=require('node:sqlite');new DatabaseSync('/data/salekit.db').exec(\"VACUUM INTO '/data/backup.db'\")"
docker compose cp app:/data/backup.db ./salekit-$(date +%F).db
```

Giữ bản sao lưu **cùng với `APP_SECRET`**: thiếu khoá thì phiên Zalo trong bản sao lưu không dùng được (phải quét QR lại).

## 5. Lưu ý an toàn

- Luôn chạy sau HTTPS; không mở cổng 4000 ra Internet (compose chỉ mở trên `127.0.0.1`).
- Chỉ chạy **một** container ứng dụng cho mỗi database: mỗi số Zalo chỉ nên đăng nhập ở một nơi.
- Container chạy bằng người dùng `node` (không phải root), tự khởi động lại khi VPS khởi động lại.

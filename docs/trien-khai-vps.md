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

**Cách B – VPS đã có nginx chạy trong Docker, mạng `global_web_network`:** ứng dụng tự nối vào mạng này (đổi tên mạng bằng `WEB_NETWORK` trong `.env`) và có tên `zps-salekit` trong mạng.

```bash
docker compose up -d --build
```

Thêm site vào nginx theo mẫu [deploy/nginx-salekit.conf](../deploy/nginx-salekit.conf) (gọi `http://zps-salekit:4000`, có cấu hình WebSocket cho tin nhắn thời gian thực), cấp HTTPS như các site khác trên nginx đó, rồi nạp lại cấu hình:

```bash
docker exec <container-nginx> nginx -t && docker exec <container-nginx> nginx -s reload
```

Mạng phải có sẵn trước khi chạy; nếu chưa có: `docker network create global_web_network`. nginx cài thẳng trên VPS (không Docker) thì đổi `zps-salekit:4000` trong mẫu thành `127.0.0.1:4000`.

## 4. Tài khoản quản trị viên

Không có tài khoản mặc định. Tạo quản trị viên đầu tiên (`admin` là tên đăng nhập, `"Chủ shop"` là tên hiển thị; **mật khẩu được hỏi khi chạy**, tối thiểu 8 ký tự):

```bash
docker compose exec app node server/src/cli/createAdmin.ts admin "Chủ shop"
```

Mở `https://<DOMAIN>`, đăng nhập bằng `admin` và mật khẩu vừa đặt, rồi liên kết số Zalo bằng mã QR. Giao tên đăng nhập và mật khẩu cho chủ shop qua kênh riêng (không gửi kèm trong tài liệu hay nhóm chat chung), và nhắc đổi mật khẩu ở **Nhân viên & phân quyền → Đổi mật khẩu**.

**Quên mật khẩu quản trị:** chạy lại đúng lệnh trên với **cùng tên đăng nhập**. Hệ thống đặt mật khẩu mới, mở khoá tài khoản nếu đang bị khoá và đăng xuất mọi phiên cũ. Dữ liệu không bị ảnh hưởng.

Thêm quản trị viên khác: trong giao diện, **Nhân viên & phân quyền → + Thêm nhân viên**, chọn vai trò **Quản trị viên**.

## 5. Vận hành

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

## 6. Lưu ý an toàn

- Luôn chạy sau HTTPS; không mở cổng 4000 ra Internet (compose chỉ mở trên `127.0.0.1`).
- Chỉ chạy **một** container ứng dụng cho mỗi database: mỗi số Zalo chỉ nên đăng nhập ở một nơi.
- Container chạy bằng người dùng `node` (không phải root), tự khởi động lại khi VPS khởi động lại.

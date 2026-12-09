# Triển khai ZPS SaleKit lên VPS bằng Docker

## 1. Yêu cầu

- VPS Linux (Ubuntu 22.04/24.04…), tối thiểu 1 vCPU, 2 GB RAM, 20 GB ổ đĩa (ứng dụng + PostgreSQL).
- Đã cài Docker và Docker Compose: `curl -fsSL https://get.docker.com | sh`
- Một tên miền (VD `salekit.tencuahang.vn`) trỏ bản ghi A về IP của VPS, để có HTTPS.

`docker-compose.yml` chạy hai container: **app** (ứng dụng) và **postgres** (PostgreSQL 17, dữ liệu trong volume `salekit-pg`). PostgreSQL chỉ nằm trong mạng riêng của compose và mở thêm cổng `127.0.0.1:54320` trên VPS để sao lưu; không mở ra Internet.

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
| `POSTGRES_PASSWORD` | Mật khẩu database, chỉ gồm chữ và số: `openssl rand -hex 24`. Chỉ có hiệu lực **lần đầu** tạo volume `salekit-pg` |
| `POSTGRES_USER`, `POSTGRES_DB` | Để mặc định `salekit` |
| `PG_PORT` | Cổng PostgreSQL mở trên `127.0.0.1` của VPS, mặc định `54320`. App không dùng cổng này (nối qua mạng nội bộ Docker). Nếu `docker compose up` báo `port is already allocated` thì đổi sang cổng trống khác |
| `ZALO_DRIVER` | `zca` (Zalo thật) |
| `DOMAIN` | Tên miền đã trỏ về VPS (chỉ cần khi dùng Caddy) |
| `AI_ALLOW_PRIVATE_URL` | Để `0`. Đặt `1` nếu muốn đơn vị dùng máy chủ AI riêng ở mạng nội bộ (VD Ollama cùng máy). Khoá API của hãng AI do từng đơn vị nhập trong trang **Trợ lý AI**, không đặt trong `.env` |

`HOST`, `PORT` và `DATABASE_URL` của container app được `docker-compose.yml` đặt sẵn (nối tới container `postgres`), không cần sửa. Biến `DATABASE_URL` trong `.env` chỉ dùng khi chạy lệnh ngoài Docker (VD `pnpm start` trên máy).

## 3. Chạy

**Cách A – VPS trống, để Caddy tự cấp HTTPS** (mở cổng 80, 443 trên tường lửa):

```bash
docker compose --profile https up -d --build
```

**Cách B – VPS đã có nginx chạy trong Docker, mạng `global_web_network`:** ứng dụng tự nối vào mạng này (đổi tên mạng bằng `WEB_NETWORK` trong `.env`) và có tên `zps-salekit` trong mạng. Container postgres **không** nối vào mạng nginx.

```bash
docker compose up -d --build
```

Thêm site vào nginx theo mẫu [deploy/nginx-salekit.conf](../deploy/nginx-salekit.conf) (gọi `http://zps-salekit:4000`, có cấu hình WebSocket cho tin nhắn thời gian thực), cấp HTTPS như các site khác trên nginx đó, rồi nạp lại cấu hình:

```bash
docker exec <container-nginx> nginx -t && docker exec <container-nginx> nginx -s reload
```

Mạng phải có sẵn trước khi chạy; nếu chưa có: `docker network create global_web_network`. nginx cài thẳng trên VPS (không Docker) thì đổi `zps-salekit:4000` trong mẫu thành `127.0.0.1:4000`.

Bảng trong database được tạo tự động lần đầu ứng dụng khởi động (và cập nhật khi có phiên bản mới).

## 4. Tài khoản quản trị

Hệ thống có **nhiều đơn vị** (mỗi đơn vị là một cửa hàng / chuỗi, có nhiều chi nhánh – mỗi chi nhánh một số Zalo). Dữ liệu các đơn vị tách biệt hoàn toàn. Có hai cấp quản trị:

| Vai trò | Làm gì | Tạo bằng |
|---|---|---|
| **Quản trị hệ thống** | Tạo / sửa / khoá đơn vị, tạo quản trị viên đầu tiên của mỗi đơn vị, đặt lại mật khẩu cho họ. **Không** xem khách hay tin nhắn của đơn vị nào | Lệnh trên máy chủ (dưới đây) |
| **Quản trị viên đơn vị** | Quản lý mọi thứ của đơn vị mình: nhân viên, số Zalo, khách, chăm sóc tự động, mã ưu đãi, nhóm, POS… | Quản trị hệ thống tạo trên trang **Đơn vị** |

Không có tài khoản mặc định. Tạo tài khoản **Quản trị hệ thống** đầu tiên (`root` là tên đăng nhập, `"Quản trị hệ thống"` là tên hiển thị; **mật khẩu được hỏi khi chạy**, tối thiểu 8 ký tự):

```bash
docker compose exec app node server/src/cli/createAdmin.ts root "Quản trị hệ thống"
```

Mở `https://<DOMAIN>`, đăng nhập bằng `root`. Vào trang **Đơn vị → + Tạo đơn vị**: nhập tên, mã đơn vị (VD `spa-hoa-mai`) và tài khoản quản trị viên đầu tiên của đơn vị. Giao cho chủ cửa hàng **tên đăng nhập và mật khẩu** qua kênh riêng (không gửi trong tài liệu hay nhóm chat chung). Khi đăng nhập, hệ thống tự tìm đúng đơn vị theo tên đăng nhập + mật khẩu; chỉ khi hai đơn vị trùng cả hai thì mới hỏi thêm **mã đơn vị** (link `https://<DOMAIN>/?don-vi=spa-hoa-mai`, nút **Chép link** trong chi tiết đơn vị, điền sẵn mã).

**Quên mật khẩu:**

- Quản trị viên đơn vị: Quản trị hệ thống mở **Đơn vị → Chi tiết & quản trị viên → Đặt lại mật khẩu**. Hoặc trên máy chủ: thêm `--unit <mã đơn vị>` vào lệnh, VD `docker compose exec app node server/src/cli/createAdmin.ts mai.chu "Chị Mai" --unit spa-hoa-mai`.
- Quản trị hệ thống: chạy lại lệnh tạo ở trên với **cùng tên đăng nhập**.

Lệnh đặt mật khẩu mới, mở khoá tài khoản nếu đang bị khoá và đăng xuất mọi phiên cũ. Dữ liệu không bị ảnh hưởng.

**Khoá đơn vị** (hết hợp đồng, tạm ngưng): **Đơn vị → Khoá**. Mọi người của đơn vị bị đăng xuất, số Zalo ngắt kết nối, chăm sóc tự động dừng; dữ liệu vẫn giữ nguyên và dùng lại được khi **Mở khoá**.

## 5. Vận hành

| Việc | Lệnh |
|---|---|
| Xem log | `docker compose logs -f app` |
| Trạng thái (có kiểm tra sức khoẻ) | `docker compose ps` |
| Cập nhật phiên bản mới | `git pull && docker compose --profile https up -d --build` |
| Khởi động lại | `docker compose restart app` |
| Mở psql | `docker compose exec postgres psql -U salekit salekit` |

### Sao lưu và khôi phục (pg_dump)

**Dữ liệu** (đơn vị, khách, tin nhắn, phiên Zalo đã mã hoá) nằm trong PostgreSQL, volume `salekit-pg`. Sao lưu hằng ngày bằng `pg_dump` (định dạng nén, khôi phục từng phần được):

```bash
docker compose exec -T postgres pg_dump -U salekit -Fc salekit > salekit-$(date +%F).dump
```

Ví dụ chạy tự động lúc 2 giờ sáng, giữ 14 bản (`crontab -e` trên VPS, sửa đường dẫn thư mục):

```cron
0 2 * * * cd /root/salekit && docker compose exec -T postgres pg_dump -U salekit -Fc salekit > backups/salekit-$(date +\%F).dump && ls -1t backups/*.dump | tail -n +15 | xargs -r rm
```

Khôi phục vào database (ghi đè dữ liệu hiện có — dừng ứng dụng trước):

```bash
docker compose stop app
docker compose exec -T postgres pg_restore -U salekit -d salekit --clean --if-exists --no-owner < salekit-2026-12-08.dump
docker compose start app
```

Giữ bản sao lưu **cùng với `APP_SECRET`**: thiếu khoá thì phiên Zalo trong bản sao lưu không dùng được (phải quét QR lại). Bản sao lưu chứa dữ liệu của **mọi đơn vị**; cất giữ như dữ liệu nhạy cảm.

### Chuyển dữ liệu từ bản SQLite cũ

Bản trước dùng SQLite (`/data/salekit.db` trong volume `salekit-data`, hoặc `data/salekit.db` khi chạy trực tiếp). Công cụ `migrate-sqlite` chuyển toàn bộ dữ liệu cũ thành **một đơn vị** trong PostgreSQL:

- Giữ nguyên mọi id, tin nhắn, khách, mã ưu đãi, kịch bản, phiên Zalo (cần **cùng `APP_SECRET`** như bản cũ).
- Quản trị viên cũ thành quản trị viên của đơn vị; nhân viên và phân quyền giữ nguyên (thành **quyền riêng** của từng người; phòng ban tạo sau trên trang Nhân viên), đăng nhập bằng mật khẩu cũ.
- Chỉ chạy vào database **mới, chưa có đơn vị nào**; chạy trong một giao dịch: lỗi giữa chừng thì không ghi gì. File SQLite chỉ được đọc.

Các bước trên VPS:

```bash
docker compose stop app                                     # dừng bản cũ: SQLite ghi hết dữ liệu đang đệm vào file
docker compose cp app:/data/salekit.db ~/salekit-truoc-chuyen.db   # giữ một bản sao file cũ
git pull                                                    # lấy bản mới, rồi điền POSTGRES_PASSWORD trong .env
docker compose up -d --build                                # tạo PostgreSQL, ứng dụng tạo bảng trống
docker compose exec app node server/src/cli/migrateSqlite.ts /data/salekit.db --code don-vi-1 --name "Đơn vị #1"
docker compose restart app                        # kết nối lại các số Zalo của đơn vị
docker compose exec app node server/src/cli/createAdmin.ts root "Quản trị hệ thống"
```

Lệnh in số dòng đã chuyển của từng bảng và tên quản trị viên đơn vị. Mọi người đăng nhập như cũ bằng tên đăng nhập + mật khẩu, không cần nhập mã đơn vị (mã `don-vi-1` chỉ dùng khi trùng cả tên đăng nhập lẫn mật khẩu với đơn vị khác; đổi được trên trang **Đơn vị**).

Chạy trực tiếp không qua Docker: `pnpm migrate-sqlite data/salekit.db --code don-vi-1 --name "Đơn vị #1"` (đọc `DATABASE_URL` trong `.env`).

## 6. Lưu ý an toàn

- Luôn chạy sau HTTPS; không mở cổng 4000 hay 54320 ra Internet (compose chỉ mở trên `127.0.0.1`).
- Chỉ chạy **một** container ứng dụng cho mỗi database: mỗi số Zalo chỉ nên đăng nhập ở một nơi. Một số Zalo chỉ liên kết được vào một đơn vị.
- Tách dữ liệu giữa các đơn vị có hai lớp: mọi truy vấn lọc theo đơn vị của người dùng, và PostgreSQL **Row-Level Security** chặn ở tầng database (kể cả khi kết nối bằng tài khoản quản trị của image postgres, ứng dụng tự chuyển sang vai trò `salekit_rls` bị RLS kiểm soát).
- Container ứng dụng chạy bằng người dùng `node` (không phải root), tự khởi động lại khi VPS khởi động lại.

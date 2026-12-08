import pg from "pg";

// XOÁ SẠCH database trong DATABASE_URL (DROP SCHEMA public CASCADE) — chỉ dùng cho database chạy thử/dựng tài liệu.
// Gọi qua `pnpm media:reset`. Từ chối nếu trùng database được bảo vệ (PROTECTED_DATABASE_URLS, cách nhau bởi dấu phẩy).
// Lược đồ được tạo lại khi ứng dụng / create-admin kết nối lần sau.

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("Thiếu DATABASE_URL");
  process.exit(1);
}
const key = (u: string) => {
  const x = new URL(u);
  return `${x.hostname}:${x.port || "5432"}/${decodeURIComponent(x.pathname.slice(1))}`;
};
const protectedKeys = (process.env.PROTECTED_DATABASE_URLS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)
  .map(key);
if (protectedKeys.includes(key(url))) {
  console.error(`Từ chối xoá: ${key(url)} trùng database được bảo vệ (DATABASE_URL / DEMO_DATABASE_URL). Dùng database riêng cho MEDIA_DATABASE_URL.`);
  process.exit(1);
}
const c = new pg.Client({ connectionString: url });
await c.connect();
try {
  await c.query("DROP SCHEMA IF EXISTS public CASCADE");
  await c.query("CREATE SCHEMA public");
  console.log(`Đã xoá sạch database ${key(url)}`);
} finally {
  await c.end();
}

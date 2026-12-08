import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(here, "../..");

function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v !== undefined && v !== "") return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`Thiếu biến môi trường ${name} (xem .env.example)`);
}

export type ZaloDriverName = "zca" | "mock";

export const config = {
  port: Number(env("PORT", "4000")),
  host: env("HOST", "127.0.0.1"),
  dataDir: path.resolve(ROOT_DIR, env("DATA_DIR", "data")),
  /** Chuỗi kết nối PostgreSQL, VD postgres://salekit:<mật khẩu>@127.0.0.1:54320/salekit */
  databaseUrl: env("DATABASE_URL", process.env.NODE_ENV === "test" ? "postgres://localhost/salekit_test" : undefined),
  /** Dùng để ký token đăng nhập và mã hoá phiên Zalo. Tối thiểu 32 ký tự. */
  appSecret: env("APP_SECRET", process.env.NODE_ENV === "test" ? "test-secret-test-secret-test-secret!!" : undefined),
  zaloDriver: env("ZALO_DRIVER", "zca") as ZaloDriverName,
  /** Chỉ cho driver mock: tự sinh tin nhắn khách hàng giả để thử giao diện. */
  mockTraffic: env("MOCK_TRAFFIC", "0") === "1",
  webDist: path.resolve(ROOT_DIR, "web/dist"),
  tokenTtlHours: Number(env("TOKEN_TTL_HOURS", "72")),
};

if (config.appSecret.length < 32) {
  throw new Error("APP_SECRET phải dài ít nhất 32 ký tự");
}
if (config.zaloDriver !== "zca" && config.zaloDriver !== "mock") {
  throw new Error("ZALO_DRIVER chỉ nhận 'zca' hoặc 'mock'");
}

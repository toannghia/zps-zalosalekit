// Đọc file cấu hình DUY NHẤT (.env ở gốc dự án) và chạy lệnh theo "hồ sơ":
//   prod  – dùng nguyên giá trị trong .env
//   demo  – Zalo giả lập, cổng DEMO_PORT, dữ liệu DEMO_DATA_DIR
//   media – Zalo giả lập, cổng MEDIA_PORT, dữ liệu MEDIA_DATA_DIR (dùng cho docs/_media)
//
// Dùng:
//   node scripts/env.mjs demo  node server/src/index.ts
//   node scripts/env.mjs media node server/src/index.ts
//   node scripts/env.mjs media:reset            # xoá MEDIA_DATA_DIR, tạo lại admin demo
//   node scripts/env.mjs demo:admin             # tạo/đặt lại admin demo trong DEMO_DATA_DIR
// Biến đã có sẵn trong môi trường (VD TTS_VOICE=... node ...) được ưu tiên hơn .env.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENV_FILE = path.join(ROOT, ".env");

export function readEnvFile() {
  if (!fs.existsSync(ENV_FILE)) throw new Error(`Chưa có ${ENV_FILE}. Sao chép .env.example thành .env rồi điền giá trị.`);
  const out = {};
  for (const raw of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const i = line.indexOf("=");
    let v = line.slice(i + 1).trim();
    if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1);
    out[line.slice(0, i).trim()] = v;
  }
  return out;
}

/** Biến môi trường đầy đủ cho một hồ sơ (prod | demo | media). */
export function profileEnv(profile) {
  const f = { ...readEnvFile(), ...pick(process.env) };
  const need = (k) => {
    if (!f[k]) throw new Error(`Thiếu ${k} trong .env (xem .env.example)`);
    return f[k];
  };
  if (profile === "prod") return f;
  const common = { ...f, HOST: "127.0.0.1", ZALO_DRIVER: "mock", ADMIN_PASSWORD: need("DEMO_ADMIN_PASSWORD"), STAFF_PASSWORD: need("DEMO_STAFF_PASSWORD") };
  if (profile === "demo") return { ...common, PORT: f.DEMO_PORT || "4000", DATA_DIR: f.DEMO_DATA_DIR || "data-demo", MOCK_TRAFFIC: f.DEMO_MOCK_TRAFFIC ?? "1" };
  if (profile === "media") return { ...common, PORT: f.MEDIA_PORT || "4100", DATA_DIR: need("MEDIA_DATA_DIR"), MOCK_TRAFFIC: "0" };
  throw new Error(`Hồ sơ không hợp lệ: ${profile} (prod | demo | media)`);
}

// Chỉ giữ các biến người dùng đặt riêng cho lần chạy này (không ghi đè bằng PATH, HOME…)
function pick(env) {
  const keys = fs.readFileSync(path.join(ROOT, ".env.example"), "utf8").match(/^[A-Z_]+(?==)/gm) ?? [];
  return Object.fromEntries(keys.filter((k) => env[k] !== undefined && env[k] !== "").map((k) => [k, env[k]]));
}

function run(env, cmd, args) {
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit", env: { ...process.env, ...env } });
  if (r.error) throw r.error;
  return r.status ?? 1;
}

const createAdmin = (env) => run(env, process.execPath, ["server/src/cli/createAdmin.ts", "admin", "Chủ shop"]);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [what, ...cmd] = process.argv.slice(2);
  if (what === "media:reset") {
    const env = profileEnv("media");
    const dir = path.resolve(ROOT, env.DATA_DIR);
    if (dir === ROOT || dir === path.parse(dir).root || dir === path.resolve(ROOT, "data")) throw new Error(`MEDIA_DATA_DIR không an toàn để xoá: ${dir}`);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    process.exit(createAdmin(env));
  } else if (what === "demo:admin") {
    process.exit(createAdmin(profileEnv("demo")));
  } else if (what && cmd.length) {
    process.exit(run(profileEnv(what), cmd[0], cmd.slice(1)));
  } else {
    console.error("Dùng: node scripts/env.mjs <prod|demo|media> <lệnh…>  |  media:reset  |  demo:admin");
    process.exit(1);
  }
}

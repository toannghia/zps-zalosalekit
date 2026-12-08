import { stdin, stdout } from "node:process";
import readline from "node:readline/promises";
import { config } from "../config.ts";
import { hashPassword } from "../crypto.ts";
import { now, openDb, runAsSystem } from "../db.ts";

// Dùng:
//   pnpm create-admin <tên_đăng_nhập> "<Tên hiển thị>"                 → Quản trị hệ thống (tạo đơn vị)
//   pnpm create-admin <tên_đăng_nhập> "<Tên hiển thị>" --unit <mã>     → quản trị viên của một đơn vị
//   … --unit <mã> --create-unit "<Tên đơn vị>"                          → tạo đơn vị nếu chưa có (dùng cho bản chạy thử)
// Mật khẩu được hỏi khi chạy (không nhận qua tham số để không lưu vào lịch sử shell).

const args = process.argv.slice(2);
let unitCode: string | null = null;
let createUnitName: string | null = null;
const rest: string[] = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--unit") unitCode = (args[++i] ?? "").trim().toLowerCase() || null;
  else if (args[i] === "--create-unit") createUnitName = (args[++i] ?? "").trim() || null;
  else rest.push(args[i]!);
}
const [username, displayName] = rest;
if (!username || (args.includes("--unit") && !unitCode)) {
  console.error('Dùng: pnpm create-admin <tên_đăng_nhập> "<Tên hiển thị>" [--unit <mã đơn vị>]');
  process.exit(1);
}

async function askPassword(): Promise<string> {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  const rl = readline.createInterface({ input: stdin, output: stdout, terminal: true });
  const p = await rl.question("Mật khẩu (tối thiểu 8 ký tự): ");
  rl.close();
  return p;
}

const db = await openDb(config.databaseUrl);
try {
  await runAsSystem(async () => {
    let unitId: number | null = null;
    if (unitCode) {
      let unit = (await db.prepare("SELECT id, name FROM units WHERE lower(code) = ?").get(unitCode)) as { id: number; name: string } | undefined;
      if (!unit && createUnitName) {
        if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(unitCode)) {
          console.error("Mã đơn vị chỉ gồm chữ thường không dấu, số và gạch ngang (2–32 ký tự)");
          process.exitCode = 1;
          return;
        }
        unit = (await db.prepare("INSERT INTO units (code, name, created_at) VALUES (?, ?, ?) RETURNING id, name").get(unitCode, createUnitName, now())) as {
          id: number;
          name: string;
        };
        console.log(`Đã tạo đơn vị "${createUnitName}" (mã ${unitCode}).`);
      }

      if (!unit) {
        console.error(`Không có đơn vị mã "${unitCode}". Quản trị hệ thống tạo đơn vị trên trang Quản trị hệ thống.`);
        process.exitCode = 1;
        return;
      }
      unitId = unit.id;
    }
    const password = await askPassword();
    if (password.length < 8) {
      console.error("Mật khẩu phải có ít nhất 8 ký tự");
      process.exitCode = 1;
      return;
    }
    const role = unitId === null ? "superadmin" : "admin";
    const label = unitId === null ? "Quản trị hệ thống" : `quản trị viên đơn vị "${unitCode}"`;
    const exists = (await db
      .prepare("SELECT id FROM users WHERE COALESCE(unit_id, 0) = ? AND lower(username) = lower(?)")
      .get(unitId ?? 0, username)) as { id: number } | undefined;
    if (exists) {
      await db
        .prepare("UPDATE users SET role = ?, active = 1, password_hash = ?, token_version = token_version + 1 WHERE id = ?")
        .run(role, hashPassword(password), exists.id);
      console.log(`Đã cập nhật "${username}" thành ${label} và đặt lại mật khẩu.`);
    } else {
      await db
        .prepare("INSERT INTO users (unit_id, username, display_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(unitId, username, displayName || username, hashPassword(password), role, now());
      console.log(`Đã tạo ${label} "${username}".`);
    }
  });
} finally {
  await db.close();
}

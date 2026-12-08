import path from "node:path";
import { stdin, stdout } from "node:process";
import readline from "node:readline/promises";
import { config } from "../config.ts";
import { hashPassword } from "../crypto.ts";
import { now, openDb } from "../db.ts";

// Dùng: pnpm create-admin <tên_đăng_nhập> "<Tên hiển thị>"
// Mật khẩu được hỏi khi chạy (không nhận qua tham số để không lưu vào lịch sử shell).

const [username, displayName] = process.argv.slice(2);
if (!username) {
  console.error('Dùng: pnpm create-admin <tên_đăng_nhập> "<Tên hiển thị>"');
  process.exit(1);
}

async function askPassword(): Promise<string> {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  const rl = readline.createInterface({ input: stdin, output: stdout, terminal: true });
  const p = await rl.question("Mật khẩu (tối thiểu 8 ký tự): ");
  rl.close();
  return p;
}

const password = await askPassword();
if (password.length < 8) {
  console.error("Mật khẩu phải có ít nhất 8 ký tự");
  process.exit(1);
}

const db = openDb(path.join(config.dataDir, "salekit.db"));
const exists = db.prepare("SELECT id FROM users WHERE username = ?").get(username);
if (exists) {
  db.prepare("UPDATE users SET role = 'admin', active = 1, password_hash = ?, token_version = token_version + 1 WHERE username = ?").run(
    hashPassword(password),
    username,
  );
  console.log(`Đã cập nhật "${username}" thành quản trị viên và đặt lại mật khẩu.`);
} else {
  db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES (?, ?, ?, 'admin', ?)").run(
    username,
    displayName || username,
    hashPassword(password),
    now(),
  );
  console.log(`Đã tạo quản trị viên "${username}".`);
}
db.close();

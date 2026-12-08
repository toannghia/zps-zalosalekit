import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { hashPassword, verifyPassword } from "../crypto.ts";
import { HttpError, body, me, str } from "../http.ts";

// Chống dò mật khẩu: tối đa 10 lần sai / 15 phút cho mỗi (tên đăng nhập, IP).
const WINDOW_MS = 15 * 60_000;
const MAX_FAILS = 10;
const fails = new Map<string, { n: number; since: number }>();

function tooMany(key: string) {
  const f = fails.get(key);
  if (!f) return false;
  if (Date.now() - f.since > WINDOW_MS) {
    fails.delete(key);
    return false;
  }
  return f.n >= MAX_FAILS;
}
function recordFail(key: string) {
  const f = fails.get(key);
  if (!f || Date.now() - f.since > WINDOW_MS) fails.set(key, { n: 1, since: Date.now() });
  else f.n++;
}

export async function authRoutes(app: FastifyInstance, deps: AppDeps) {
  const { db, tokens } = deps;

  app.post("/auth/login", async (req) => {
    const b = body(req);
    const username = str(b, "username", { max: 64 });
    const password = str(b, "password", { max: 200 });
    const key = `${username.toLowerCase()}|${req.ip}`;
    if (tooMany(key)) throw new HttpError(429, "Sai quá nhiều lần, thử lại sau 15 phút");

    const u = db
      .prepare("SELECT id, username, display_name, role, active, password_hash, token_version FROM users WHERE username = ?")
      .get(username) as
      | { id: number; username: string; display_name: string; role: "admin" | "staff"; active: number; password_hash: string; token_version: number }
      | undefined;
    if (!u || !verifyPassword(password, u.password_hash)) {
      recordFail(key);
      throw new HttpError(401, "Sai tên đăng nhập hoặc mật khẩu");
    }
    if (!u.active) throw new HttpError(403, "Tài khoản đã bị khoá");
    fails.delete(key);
    const token = tokens.issue({ uid: u.id, ver: u.token_version, exp: Date.now() + deps.tokenTtlHours * 3600_000 });
    return { token, user: { id: u.id, username: u.username, displayName: u.display_name, role: u.role } };
  });

  app.get("/me", async (req) => {
    const u = me(req);
    return { id: u.id, username: u.username, displayName: u.displayName, role: u.role };
  });

  app.post("/me/password", async (req) => {
    const u = me(req);
    const b = body(req);
    const current = str(b, "currentPassword");
    const next = str(b, "newPassword", { min: 8, max: 200 });
    const row = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(u.id) as { password_hash: string };
    if (!verifyPassword(current, row.password_hash)) throw new HttpError(400, "Mật khẩu hiện tại không đúng");
    db.prepare("UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?").run(hashPassword(next), u.id);
    deps.revokeRealtime(u.id);
    return { ok: true };
  });
}

import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { hashPassword, verifyPassword } from "../crypto.ts";
import { runAsSystem } from "../db.ts";
import { HttpError, body, session, str } from "../http.ts";
import type { Role } from "../permissions.ts";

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

  /**
   * Đăng nhập. Tên đăng nhập là duy nhất TRONG một đơn vị, nên người dùng đơn vị nhập kèm mã đơn vị.
   *  - Có mã đơn vị: tìm người dùng trong đơn vị đó.
   *  - Không có mã đơn vị: tìm tài khoản quản trị hệ thống; nếu không có và hệ thống chỉ có MỘT đơn vị
   *    thì tìm trong đơn vị đó (bản cài một doanh nghiệp đăng nhập như trước, không cần mã).
   */
  app.post("/auth/login", async (req) => {
    const b = body(req);
    const username = str(b, "username", { max: 64 });
    const password = str(b, "password", { max: 200 });
    const unitCode = str(b, "unitCode", { optional: true, max: 64 }).toLowerCase();
    const key = `${unitCode}|${username.toLowerCase()}|${req.ip}`;
    if (tooMany(key)) throw new HttpError(429, "Sai quá nhiều lần, thử lại sau 15 phút");

    const u = await runAsSystem(async () => {
      const cols = `u.id, u.unit_id, u.username, u.display_name, u.role, u.active, u.password_hash, u.token_version,
                    n.active AS unit_active, n.name AS unit_name, n.code AS unit_code`;
      const from = "FROM users u LEFT JOIN units n ON n.id = u.unit_id";
      if (unitCode) {
        return (await db.prepare(`SELECT ${cols} ${from} WHERE lower(n.code) = ? AND lower(u.username) = lower(?)`).get(unitCode, username)) as
          | LoginRow
          | undefined;
      }
      const sys = (await db.prepare(`SELECT ${cols} ${from} WHERE u.unit_id IS NULL AND lower(u.username) = lower(?)`).get(username)) as LoginRow | undefined;
      if (sys) return sys;
      const units = (await db.prepare("SELECT id FROM units LIMIT 2").all()) as { id: number }[];
      if (units.length > 1) return "NEED_UNIT" as const;
      if (units.length !== 1) return undefined;
      return (await db.prepare(`SELECT ${cols} ${from} WHERE u.unit_id = ? AND lower(u.username) = lower(?)`).get(units[0]!.id, username)) as
        | LoginRow
        | undefined;
    });
    if (u === "NEED_UNIT") {
      recordFail(key);
      throw new HttpError(401, "Nhập mã đơn vị của bạn (hỏi quản trị viên cửa hàng) rồi đăng nhập lại");
    }
    if (!u || !verifyPassword(password, u.password_hash)) {

      recordFail(key);
      throw new HttpError(401, unitCode ? "Sai mã đơn vị, tên đăng nhập hoặc mật khẩu" : "Sai tên đăng nhập hoặc mật khẩu");
    }
    if (!u.active) throw new HttpError(403, "Tài khoản đã bị khoá");
    if (u.unit_id !== null && u.unit_active !== 1) throw new HttpError(403, "Đơn vị của bạn đang bị khoá, liên hệ quản trị hệ thống");
    fails.delete(key);
    const token = tokens.issue({ uid: u.id, ver: u.token_version, exp: Date.now() + deps.tokenTtlHours * 3600_000 });
    return { token, user: userView(u) };
  });

  app.get("/me", async (req) => {
    const u = session(req);
    return {
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      unit: u.unitId === null ? null : { id: u.unitId, name: u.unitName, code: u.unitCode },
    };
  });

  app.post("/me/password", async (req) => {
    const u = session(req);
    const b = body(req);
    const current = str(b, "currentPassword");
    const next = str(b, "newPassword", { min: 8, max: 200 });
    const row = (await db.prepare("SELECT password_hash FROM users WHERE id = ?").get(u.id)) as { password_hash: string };
    if (!verifyPassword(current, row.password_hash)) throw new HttpError(400, "Mật khẩu hiện tại không đúng");
    await db.prepare("UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?").run(hashPassword(next), u.id);
    deps.revokeRealtime(u.id);
    return { ok: true };
  });
}

type LoginRow = {
  id: number;
  unit_id: number | null;
  username: string;
  display_name: string;
  role: Role;
  active: number;
  password_hash: string;
  token_version: number;
  unit_active: number | null;
  unit_name: string | null;
  unit_code: string | null;
};

const userView = (u: LoginRow) => ({
  id: u.id,
  username: u.username,
  displayName: u.display_name,
  role: u.role,
  unit: u.unit_id === null ? null : { id: u.unit_id, name: u.unit_name, code: u.unit_code },
});

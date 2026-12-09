import { ALL_PERMISSIONS, cleanPermissions } from "../appPermissions.ts";
import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { hashPassword, verifyPassword } from "../crypto.ts";
import { now, runAsSystem } from "../db.ts";
import { recordLoginEvent } from "../loginEvents.ts";
import { HttpError, body, session, str } from "../http.ts";
import { contactFields } from "./staff.ts";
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
   * Đăng nhập. Tên đăng nhập là duy nhất TRONG một đơn vị.
   *  - Có mã đơn vị (link ?don-vi=…): tìm người dùng trong đơn vị đó.
   *  - Không có mã: tìm mọi tài khoản trùng tên đăng nhập (quản trị hệ thống + mọi đơn vị) và chọn tài khoản
   *    có mật khẩu đúng, nên người dùng tự vào đúng đơn vị của mình mà không phải nhập mã.
   *    Chỉ khi hai đơn vị có cùng tên đăng nhập VÀ cùng mật khẩu mới phải nhập mã đơn vị (trả code NEED_UNIT).
   */
  app.post("/auth/login", async (req) => {
    const b = body(req);
    const username = str(b, "username", { max: 64 });
    const password = str(b, "password", { max: 200 });
    const unitCode = str(b, "unitCode", { optional: true, max: 64 }).toLowerCase();
    const key = `${unitCode}|${username.toLowerCase()}|${req.ip}`;
    if (tooMany(key)) throw new HttpError(429, "Sai quá nhiều lần, thử lại sau 15 phút");

    const candidates = await runAsSystem(async () => {
      const cols = `u.id, u.unit_id, u.username, u.display_name, u.role, u.active, u.password_hash, u.token_version,
                    n.active AS unit_active, n.name AS unit_name, n.code AS unit_code, n.logo AS unit_logo, p.permissions AS position_perms`;
      const from = "FROM users u LEFT JOIN units n ON n.id = u.unit_id LEFT JOIN positions p ON p.id = u.position_id";
      if (unitCode) {
        return (await db.prepare(`SELECT ${cols} ${from} WHERE lower(n.code) = ? AND lower(u.username) = lower(?)`).all(unitCode, username)) as LoginRow[];
      }
      return (await db.prepare(`SELECT ${cols} ${from} WHERE lower(u.username) = lower(?) ORDER BY u.id`).all(username)) as LoginRow[];
    });
    const matches = candidates.filter((c) => verifyPassword(password, c.password_hash));
    if (matches.length > 1) {
      throw new HttpError(409, "Tên đăng nhập này có ở nhiều đơn vị. Nhập mã đơn vị (hỏi quản trị viên cửa hàng) rồi đăng nhập lại", "NEED_UNIT");
    }
    const u = matches[0];
    if (!u) {
      // Ghi "đăng nhập sai" vào lịch sử của tài khoản trùng tên (chỉ tài khoản thuộc đơn vị).
      for (const c of candidates.slice(0, 3)) if (c.unit_id !== null) await runAsSystem(() => recordLoginEvent(db, c.id, "login_failed", { req }));
      recordFail(key);
      throw new HttpError(401, unitCode ? "Sai mã đơn vị, tên đăng nhập hoặc mật khẩu" : "Sai tên đăng nhập hoặc mật khẩu");
    }
    if (!u.active) throw new HttpError(403, "Tài khoản đã bị khoá");
    if (u.unit_id !== null && u.unit_active !== 1) throw new HttpError(403, "Đơn vị của bạn đang bị khoá, liên hệ quản trị hệ thống");
    fails.delete(key);
    if (u.unit_id !== null) {
      await runAsSystem(async () => {
        await db.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(now(), u.id);
        await recordLoginEvent(db, u.id, "login", { req });
      });
    }
    const token = tokens.issue({ uid: u.id, ver: u.token_version, exp: Date.now() + deps.tokenTtlHours * 3600_000 });
    return { token, user: userView(u) };
  });

  app.get("/me", async (req) => {
    const u = session(req);
    const logo =
      u.unitId === null ? null : (((await deps.db.prepare("SELECT logo FROM units WHERE id = ?").get(u.unitId)) as { logo: string | null } | undefined)?.logo ?? null);
    return {
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      unit: u.unitId === null ? null : { id: u.unitId, name: u.unitName, code: u.unitCode, logo },
      /** Quyền chức năng (theo chức vụ; quản trị viên: tất cả) */
      permissions: u.role === "superadmin" ? [] : u.perms,
    };
  });

  app.post("/me/password", async (req) => {
    const u = session(req);
    const b = body(req);
    const current = str(b, "currentPassword");
    const next = str(b, "newPassword", { min: 8, max: 200 });
    const row = (await db.prepare("SELECT password_hash FROM users WHERE id = ?").get(u.id)) as { password_hash: string };
    if (!verifyPassword(current, row.password_hash)) throw new HttpError(400, "Mật khẩu hiện tại không đúng");
    const r = (await db
      .prepare("UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ? RETURNING token_version")
      .get(hashPassword(next), u.id)) as { token_version: number };
    if (u.unitId !== null) await recordLoginEvent(db, u.id, "password_changed", { req, actorId: u.id });
    // Các phiên khác bị đăng xuất; phiên đang dùng nhận token mới để không phải đăng nhập lại.
    deps.revokeRealtime(u.id);
    return { ok: true, token: tokens.issue({ uid: u.id, ver: r.token_version, exp: Date.now() + deps.tokenTtlHours * 3600_000 }) };
  });

  /** Hồ sơ của chính mình: thông tin, phòng ban, các số Zalo được dùng. */
  app.get("/me/profile", async (req) => {
    const u = session(req);
    const row = (await db.prepare("SELECT username, display_name, role, phone, email, created_at FROM users WHERE id = ?").get(u.id)) as {
      username: string;
      display_name: string;
      role: Role;
      phone: string | null;
      email: string | null;
      created_at: number;
    };
    const departments =
      u.unitId === null
        ? []
        : ((await db
            .prepare("SELECT d.name FROM department_members m JOIN departments d ON d.id = m.department_id WHERE m.user_id = ? ORDER BY d.name")
            .all(u.id)) as { name: string }[]).map((d) => d.name);
    const zaloAccounts =
      u.unitId === null
        ? []
        : ((await db
            .prepare(
              u.role === "admin"
                ? "SELECT display_name, 1 AS can_send, 1 AS can_view_unassigned FROM zalo_accounts WHERE unit_id = ? ORDER BY display_name"
                : "SELECT z.display_name, s.can_send, s.can_view_unassigned FROM staff_zalo_access s JOIN zalo_accounts z ON z.id = s.zalo_account_id WHERE s.user_id = ? ORDER BY z.display_name",
            )
            .all(u.role === "admin" ? u.unitId : u.id)) as { display_name: string; can_send: number; can_view_unassigned: number }[]).map((z) => ({
            name: z.display_name,
            canSend: z.can_send === 1,
            canViewUnassigned: z.can_view_unassigned === 1,
          }));
    return {
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      phone: row.phone,
      email: row.email,
      createdAt: row.created_at,
      unit: u.unitId === null ? null : { name: u.unitName, code: u.unitCode },
      departments,
      zaloAccounts,
    };
  });

  /** Tự sửa tên hiển thị, SĐT, email (tên đăng nhập và vai trò do quản trị viên đổi). */
  app.patch("/me", async (req) => {
    const u = session(req);
    const b = body(req);
    if (b.displayName !== undefined) {
      await db.prepare("UPDATE users SET display_name = ? WHERE id = ?").run(str(b, "displayName", { min: 1, max: 100 }), u.id);
    }
    const { note: _, ...info } = contactFields(b);
    for (const [col, v] of Object.entries(info)) await db.prepare(`UPDATE users SET ${col} = ? WHERE id = ?`).run(v, u.id);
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
  unit_logo: string | null;
  position_perms: string[] | null;
};

const userView = (u: LoginRow) => ({
  id: u.id,
  username: u.username,
  displayName: u.display_name,
  role: u.role,
  unit: u.unit_id === null ? null : { id: u.unit_id, name: u.unit_name, code: u.unit_code, logo: u.unit_logo },
  permissions: u.role === "admin" ? ALL_PERMISSIONS : u.role === "superadmin" ? [] : cleanPermissions(u.position_perms),
});

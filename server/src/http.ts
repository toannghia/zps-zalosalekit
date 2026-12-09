import { APP_PERMISSIONS, type AppPermission } from "./appPermissions.ts";
import type { FastifyReply, FastifyRequest } from "fastify";
import { runAsSystem, type DB } from "./db.ts";
import type { Role, Viewer } from "./permissions.ts";

export class HttpError extends Error {
  status: number;
  /** Mã lỗi cho client xử lý (VD "NEED_UNIT"), gửi kèm trong trường `code`. */
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const bad = (msg: string) => new HttpError(400, msg);
export const forbidden = (msg = "Bạn không có quyền thực hiện thao tác này") => new HttpError(403, msg);
export const notFound = (msg = "Không tìm thấy") => new HttpError(404, msg);

type Body = Record<string, unknown>;

export function body(req: FastifyRequest): Body {
  const b = req.body;
  if (b && typeof b === "object" && !Array.isArray(b)) return b as Body;
  return {};
}

export function str(b: Body, key: string, opts: { min?: number; max?: number; optional?: boolean } = {}): string {
  const v = b[key];
  if (v === undefined || v === null || v === "") {
    if (opts.optional) return "";
    throw bad(`Thiếu trường "${key}"`);
  }
  if (typeof v !== "string") throw bad(`"${key}" phải là chuỗi`);
  const s = v.trim();
  if (opts.min !== undefined && s.length < opts.min) throw bad(`"${key}" phải có ít nhất ${opts.min} ký tự`);
  if (opts.max !== undefined && s.length > opts.max) throw bad(`"${key}" tối đa ${opts.max} ký tự`);
  return s;
}

export function bool(b: Body, key: string, fallback = false): boolean {
  const v = b[key];
  if (v === undefined || v === null) return fallback;
  if (typeof v !== "boolean") throw bad(`"${key}" phải là true/false`);
  return v;
}

export function intParam(v: unknown, name = "id"): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw bad(`${name} không hợp lệ`);
  return n;
}

export type AuthedUser = Viewer & { username: string; displayName: string; /** Quyền chức năng từ chức vụ (quản trị viên: mọi quyền) */ perms: AppPermission[] };
/** Người dùng đã đăng nhập, kể cả quản trị hệ thống (unitId = null). */
export type SessionUser = Omit<AuthedUser, "unitId"> & { unitId: number | null; unitName: string | null; unitCode: string | null };

declare module "fastify" {
  interface FastifyRequest {
    user?: SessionUser;
  }
}

export function session(req: FastifyRequest): SessionUser {
  if (!req.user) throw new HttpError(401, "Chưa đăng nhập");
  return req.user;
}

/** Người dùng của một đơn vị (admin hoặc nhân viên). Quản trị hệ thống không dùng các API nghiệp vụ của đơn vị. */
export function me(req: FastifyRequest): AuthedUser {
  const u = session(req);
  if (u.unitId === null || u.role === "superadmin") throw forbidden("Tài khoản quản trị hệ thống không dùng chức năng này của đơn vị");
  return { id: u.id, role: u.role, unitId: u.unitId, username: u.username, displayName: u.displayName, perms: u.perms };
}

/** Có quyền chức năng này không (quản trị viên luôn có). */
export const hasPerm = (u: { role: string; perms: readonly string[] }, code: AppPermission) => u.role === "admin" || u.perms.includes(code);

/**
 * Người dùng của đơn vị có quyền chức năng `code` (qua chức vụ) hoặc là quản trị viên.
 * Dùng cho các trang quản lý; phạm vi dữ liệu (số Zalo, khách) vẫn theo phòng ban / quyền riêng.
 */
export function requirePerm(req: FastifyRequest, code: AppPermission): AuthedUser {
  const u = me(req);
  if (!hasPerm(u, code)) {
    const label = APP_PERMISSIONS.find((p) => p.code === code)?.label ?? code;
    throw forbidden(`Bạn chưa có quyền “${label}”. Nhờ quản trị viên gán chức vụ có quyền này.`);
  }
  return u;
}

/** Admin của đơn vị. */
export function requireAdmin(req: FastifyRequest): AuthedUser {
  const u = me(req);
  if (u.role !== "admin") throw forbidden("Chỉ quản trị viên mới làm được thao tác này");
  return u;
}

export function requireSuperAdmin(req: FastifyRequest): SessionUser {
  const u = session(req);
  if (u.role !== "superadmin") throw forbidden("Chỉ quản trị hệ thống mới làm được thao tác này");
  return u;
}

export function sendError(reply: FastifyReply, err: unknown) {
  if (err instanceof HttpError) return reply.code(err.status).send(err.code ? { error: err.message, code: err.code } : { error: err.message });
  const e = err as { statusCode?: number; message?: string; code?: string };
  // Lỗi ràng buộc của PostgreSQL: dữ liệu tham chiếu không hợp lệ / khác đơn vị, hoặc trùng
  if (e?.code === "23503" || e?.code === "23514") return reply.code(400).send({ error: "Dữ liệu tham chiếu không hợp lệ hoặc không thuộc đơn vị của bạn" });
  if (e?.code === "23505") return reply.code(409).send({ error: "Dữ liệu bị trùng" });
  if (e?.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.message ?? "Yêu cầu không hợp lệ" });
  console.error(err);
  return reply.code(500).send({ error: "Lỗi máy chủ" });
}

export type LoadedUser = {
  id: number;
  unit_id: number | null;
  username: string;
  display_name: string;
  role: Role;
  active: number;
  token_version: number;
  unit_active: number | null;
  unit_name: string | null;
  unit_code: string | null;
  position_perms: string[] | null;
};

/** Đọc người dùng kèm đơn vị (phạm vi hệ thống: chạy trước khi biết người dùng thuộc đơn vị nào). */
export function loadUser(db: DB, id: number): Promise<LoadedUser | undefined> {
  return runAsSystem(
    async () =>
      (await db
        .prepare(
          `SELECT u.id, u.unit_id, u.username, u.display_name, u.role, u.active, u.token_version,
                  n.active AS unit_active, n.name AS unit_name, n.code AS unit_code, p.permissions AS position_perms
           FROM users u LEFT JOIN units n ON n.id = u.unit_id LEFT JOIN positions p ON p.id = u.position_id WHERE u.id = ?`,
        )
        .get(id)) as LoadedUser | undefined,
  );
}

/** Tài khoản còn dùng được: đang hoạt động và (nếu thuộc đơn vị) đơn vị chưa bị khoá. */
export const usable = (u: LoadedUser | undefined): u is LoadedUser => !!u && !!u.active && (u.unit_id === null || u.unit_active === 1);

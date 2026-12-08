import type { FastifyReply, FastifyRequest } from "fastify";
import type { DB } from "./db.ts";
import type { Role, Viewer } from "./permissions.ts";

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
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

export type AuthedUser = Viewer & { username: string; displayName: string };

declare module "fastify" {
  interface FastifyRequest {
    user?: AuthedUser;
  }
}

export function me(req: FastifyRequest): AuthedUser {
  if (!req.user) throw new HttpError(401, "Chưa đăng nhập");
  return req.user;
}

export function requireAdmin(req: FastifyRequest): AuthedUser {
  const u = me(req);
  if (u.role !== "admin") throw forbidden("Chỉ quản trị viên mới làm được thao tác này");
  return u;
}

export function sendError(reply: FastifyReply, err: unknown) {
  if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message });
  const e = err as { statusCode?: number; message?: string };
  if (e?.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.message ?? "Yêu cầu không hợp lệ" });
  console.error(err);
  return reply.code(500).send({ error: "Lỗi máy chủ" });
}

export function loadUser(db: DB, id: number) {
  return db.prepare("SELECT id, username, display_name, role, active, token_version FROM users WHERE id = ?").get(id) as
    | { id: number; username: string; display_name: string; role: Role; active: number; token_version: number }
    | undefined;
}

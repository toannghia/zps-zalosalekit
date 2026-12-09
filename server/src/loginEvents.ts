import type { FastifyRequest } from "fastify";
import { now, type DB } from "./db.ts";

export type LoginEventKind = "login" | "login_failed" | "logout_all" | "password_reset" | "password_changed" | "locked" | "unlocked" | "role_changed";

/**
 * Ghi một sự kiện đăng nhập / bảo mật cho tài khoản (xem ở "Thiết bị và lịch sử" của nhân viên).
 * Không bao giờ làm hỏng thao tác chính: lỗi ghi nhật ký chỉ in ra log.
 */
export async function recordLoginEvent(
  db: DB,
  userId: number,
  kind: LoginEventKind,
  opts: { req?: FastifyRequest; actorId?: number | null; detail?: string | null } = {},
) {
  const ua = opts.req?.headers["user-agent"];
  try {
    await db
      .prepare("INSERT INTO login_events (user_id, kind, ip, user_agent, actor_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(userId, kind, opts.req?.ip ?? null, typeof ua === "string" ? ua.slice(0, 400) : null, opts.actorId ?? null, opts.detail ?? null, now());
  } catch (e) {
    console.error("[login_events]", e);
  }
}

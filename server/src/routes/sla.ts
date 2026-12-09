import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { parseDate } from "./care.ts";
import { SlaError, type SlaService } from "../sla/service.ts";
import { HttpError, bad, body, forbidden, intParam, me, notFound, requirePerm } from "../http.ts";
import { loadConversationFor } from "../views.ts";

/**
 * Thời gian phản hồi khách & nhắc nhở nhân viên.
 *  - Nhắc nhở của mình, khách đang chờ (trong phạm vi mình thấy): mọi người.
 *  - Thống kê toàn bộ, cài đặt: admin.
 */
export async function slaRoutes(app: FastifyInstance, deps: AppDeps & { sla: SlaService }) {
  const { db, sla } = deps;
  const wrap = async <T>(fn: () => Promise<T> | T): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof SlaError) throw new HttpError(e.status, e.message);
      throw e;
    }
  };

  app.get("/alerts", async (req) => {
    const u = me(req);
    return { unread: await sla.unreadCount(u.id), items: await sla.alerts(u.id, { limit: 50 }) };
  });

  app.post("/alerts/read-all", async (req) => {
    const u = me(req);
    await sla.markRead(u.id);
    return { unread: await sla.unreadCount(u.id) };
  });

  app.post("/alerts/:id/read", async (req) => {
    const u = me(req);
    await sla.markRead(u.id, intParam((req.params as { id: string }).id));
    return { unread: await sla.unreadCount(u.id) };
  });

  app.get("/sla/open", async (req) => sla.openList(me(req)));

  app.get("/sla/stats", async (req) => {
    const u = requirePerm(req, "SLA_MANAGE");
    const q = req.query as { from?: string; to?: string; accountId?: string };
    const to = q.to ? parseDate(q.to) : Date.now();
    const from = q.from ? parseDate(q.from) : (to ?? Date.now()) - 6 * 86_400_000;
    if (from === null || to === null) throw bad("Ngày không hợp lệ (YYYY-MM-DD)");
    if (to < from) throw bad("Ngày kết thúc phải sau ngày bắt đầu");
    return await sla.stats({ unitId: u.unitId, from, to, accountId: q.accountId ? intParam(q.accountId, "accountId") : undefined });
  });

  app.get("/sla/settings", async (req) => {
    requirePerm(req, "SLA_MANAGE");
    return await sla.settings();
  });

  app.put("/sla/settings", async (req) => {
    requirePerm(req, "SLA_MANAGE");
    return wrap(() => sla.saveSettings(body(req)));
  });

  /** Khách không cần trả lời (VD "ok cảm ơn shop"): đóng lượt chờ, huỷ nhắc. */
  app.post("/conversations/:id/sla/dismiss", async (req) => {
    const u = me(req);
    const id = intParam((req.params as { id: string }).id);
    const loaded = await loadConversationFor(db, u, id);
    if (!loaded) throw notFound("Không tìm thấy hội thoại hoặc bạn không có quyền xem");
    if (!loaded.perms.canSend) throw forbidden("Bạn chỉ có quyền xem hội thoại này");
    await wrap(() => sla.dismiss(id, u.id));
    return { ok: true };
  });
}

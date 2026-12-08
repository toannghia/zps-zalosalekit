import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { parseDate } from "./care.ts";
import { SlaError, type SlaService } from "../sla/service.ts";
import { HttpError, bad, body, forbidden, intParam, me, notFound, requireAdmin } from "../http.ts";
import { loadConversationFor } from "../views.ts";

/**
 * Thời gian phản hồi khách & nhắc nhở nhân viên.
 *  - Nhắc nhở của mình, khách đang chờ (trong phạm vi mình thấy): mọi người.
 *  - Thống kê toàn bộ, cài đặt: admin.
 */
export async function slaRoutes(app: FastifyInstance, deps: AppDeps & { sla: SlaService }) {
  const { db, sla } = deps;
  const wrap = <T>(fn: () => T): T => {
    try {
      return fn();
    } catch (e) {
      if (e instanceof SlaError) throw new HttpError(e.status, e.message);
      throw e;
    }
  };

  app.get("/alerts", async (req) => {
    const u = me(req);
    return { unread: sla.unreadCount(u.id), items: sla.alerts(u.id, { limit: 50 }) };
  });

  app.post("/alerts/read-all", async (req) => {
    const u = me(req);
    sla.markRead(u.id);
    return { unread: sla.unreadCount(u.id) };
  });

  app.post("/alerts/:id/read", async (req) => {
    const u = me(req);
    sla.markRead(u.id, intParam((req.params as { id: string }).id));
    return { unread: sla.unreadCount(u.id) };
  });

  app.get("/sla/open", async (req) => sla.openList(me(req)));

  app.get("/sla/stats", async (req) => {
    requireAdmin(req);
    const q = req.query as { from?: string; to?: string; accountId?: string };
    const to = q.to ? parseDate(q.to) : Date.now();
    const from = q.from ? parseDate(q.from) : (to ?? Date.now()) - 6 * 86_400_000;
    if (from === null || to === null) throw bad("Ngày không hợp lệ (YYYY-MM-DD)");
    if (to < from) throw bad("Ngày kết thúc phải sau ngày bắt đầu");
    return sla.stats({ from, to, accountId: q.accountId ? intParam(q.accountId, "accountId") : undefined });
  });

  app.get("/sla/settings", async (req) => {
    requireAdmin(req);
    return sla.settings();
  });

  app.put("/sla/settings", async (req) => {
    requireAdmin(req);
    return wrap(() => sla.saveSettings(body(req)));
  });

  /** Khách không cần trả lời (VD "ok cảm ơn shop"): đóng lượt chờ, huỷ nhắc. */
  app.post("/conversations/:id/sla/dismiss", async (req) => {
    const u = me(req);
    const id = intParam((req.params as { id: string }).id);
    const loaded = loadConversationFor(db, u, id);
    if (!loaded) throw notFound("Không tìm thấy hội thoại hoặc bạn không có quyền xem");
    if (!loaded.perms.canSend) throw forbidden("Bạn chỉ có quyền xem hội thoại này");
    wrap(() => sla.dismiss(id, u.id));
    return { ok: true };
  });
}

import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import type { PushService } from "../push.ts";
import { bad, body, HttpError, me, str } from "../http.ts";

/** Trình duyệt đăng ký / huỷ nhận thông báo đẩy (Web Push) của người đang đăng nhập. */
export async function pushRoutes(app: FastifyInstance, deps: AppDeps & { push: PushService }) {
  const { push } = deps;

  app.get("/push/key", async (req) => {
    me(req);
    return { publicKey: await push.publicKey() };
  });

  app.post("/push/subscribe", async (req) => {
    const u = me(req);
    // Quản trị hệ thống không thuộc đơn vị nào, không nhận tin khách.
    if (u.unitId === null) return { ok: true, enabled: false };
    const b = body(req);
    const sub = (b.subscription ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
    const endpoint = typeof sub.endpoint === "string" ? sub.endpoint : "";
    const p256dh = typeof sub.keys?.p256dh === "string" ? sub.keys.p256dh : "";
    const auth = typeof sub.keys?.auth === "string" ? sub.keys.auth : "";
    if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || p256dh.length > 200 || !auth || auth.length > 100) {
      throw bad("Thông tin đăng ký thông báo không hợp lệ");
    }
    const origin = typeof req.headers.origin === "string" ? req.headers.origin.slice(0, 200) : null;
    const ua = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"].slice(0, 300) : null;
    await push.subscribe(u.id, { endpoint, keys: { p256dh, auth } }, b.groups === true, origin, ua);
    return { ok: true, enabled: true };
  });

  /** Gửi thử một thông báo tới các trình duyệt đã đăng ký của chính mình (kiểm tra cài đặt máy). */
  const lastTest = new Map<number, number>();
  app.post("/push/test", async (req) => {
    const u = me(req);
    const t = Date.now();
    if (t - (lastTest.get(u.id) ?? 0) < 5_000) throw new HttpError(429, "Vừa gửi thử, đợi vài giây rồi thử lại");
    lastTest.set(u.id, t);
    const sent = await push.send(
      u.id,
      { title: "ZPS SaleKit", body: "Thông báo thử: khách nhắn tin là bạn sẽ thấy thông báo như thế này.", tag: "test", url: "/#/account" },
      false,
    );
    return { sent };
  });

  app.post("/push/unsubscribe", async (req) => {
    const u = me(req);
    await push.unsubscribe(u.id, str(body(req), "endpoint", { max: 1000 }));
    return { ok: true };
  });
}

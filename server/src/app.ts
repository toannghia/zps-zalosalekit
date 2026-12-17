import { ALL_PERMISSIONS, cleanPermissions } from "./appPermissions.ts";
import crypto from "node:crypto";
import fs from "node:fs";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { createSecretBox, createTokenService } from "./crypto.ts";
import { isCurrentStore, requestScope, setRequestScope, type DB } from "./db.ts";
import { bad, body, intParam, loadUser, requireAdmin, sendError, str, usable } from "./http.ts";
import type { MockSession } from "./zalo/mockDriver.ts";
import type { ZaloManager } from "./zalo/manager.ts";
import { authRoutes } from "./routes/auth.ts";
import { staffRoutes } from "./routes/staff.ts";
import { contactRoutes } from "./routes/contacts.ts";
import { departmentRoutes } from "./routes/departments.ts";
import { positionRoutes } from "./routes/positions.ts";
import { zaloAccountRoutes } from "./routes/zaloAccounts.ts";
import { conversationRoutes } from "./routes/conversations.ts";
import { keywordRoutes } from "./routes/keywords.ts";
import { careRoutes } from "./routes/care.ts";
import { CareEngine } from "./care/engine.ts";
import { ReferralService } from "./care/referral.ts";
import { integrationRoutes } from "./routes/integration.ts";
import { voucherRoutes } from "./routes/vouchers.ts";
import { promotionRoutes } from "./routes/promotions.ts";
import { quickReplyRoutes } from "./routes/quickReplies.ts";
import { groupRoutes } from "./routes/groups.ts";
import { GroupService } from "./groups/service.ts";
import { SlaService } from "./sla/service.ts";
import { slaRoutes } from "./routes/sla.ts";
import { unitRoutes } from "./routes/units.ts";
import { pushRoutes } from "./routes/push.ts";
import { unitSettingsRoutes } from "./routes/unitSettings.ts";
import { PushService } from "./push.ts";
import { AiResponder } from "./ai/responder.ts";
import { aiRoutes } from "./routes/ai.ts";
import { orderRoutes } from "./routes/orders.ts";
import { stockRoutes } from "./routes/stock.ts";
import { invoiceRoutes } from "./routes/invoices.ts";

declare module "fastify" {
  interface FastifyRequest {
    scope?: ReturnType<typeof requestScope>;
  }
}

export type AppDeps = {
  db: DB;
  manager: ZaloManager;
  tokens: ReturnType<typeof createTokenService>;
  tokenTtlHours: number;
  /** Ngắt kết nối realtime của một người dùng (khi bị khoá, đổi mật khẩu, đổi quyền). */
  revokeRealtime: (userId: number) => void;
  /** Chăm sóc khách tự động. Không truyền thì tạo mới (không chạy lịch định kỳ). */
  care?: CareEngine;
  referral?: ReferralService;
  /** Quản lý nhóm Zalo. Không truyền thì tạo mới (không chạy hàng đợi gửi định kỳ). */
  groups?: GroupService;
  /** Thời gian phản hồi khách & nhắc nhở. Không truyền thì tạo mới (không chạy quét định kỳ). */
  sla?: SlaService;
  /** Thông báo đẩy tới trình duyệt. Không truyền thì tạo mới với khoá VAPID tạm trong bộ nhớ. */
  push?: PushService;
  /** Trợ lý AI tự trả lời khách. Không truyền thì tạo mới (khoá API mã hoá bằng khoá tạm, chỉ dùng cho test). */
  ai?: AiResponder;
  webDist?: string;
  logger?: boolean;
};

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const care = deps.care ?? new CareEngine(deps.db, deps.manager);
  const referral = deps.referral ?? new ReferralService(deps.db, care);
  const groups = deps.groups ?? new GroupService(deps.db, deps.manager);
  const sla = deps.sla ?? new SlaService(deps.db, deps.manager);
  const push = deps.push ?? new PushService(deps.db, null);
  const ai = deps.ai ?? new AiResponder(deps.db, deps.manager, createSecretBox(crypto.randomBytes(32).toString("hex")));
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: 1_000_000, trustProxy: true });

  app.setErrorHandler((err, _req, reply) => sendError(reply, err));

  // Phạm vi dữ liệu của yêu cầu (AsyncLocalStorage): mặc định "không thấy gì", xác thực xong thì
  // chuyển sang đơn vị của người dùng (hoặc phạm vi hệ thống với quản trị hệ thống). RLS dựa vào phạm vi này.
  app.addHook("onRequest", (req, _reply, done) => {
    req.scope = requestScope();
    req.scope.enter(done);
  });
  // Phần thân yêu cầu được đọc ở ngữ cảnh bất đồng bộ khác: vào lại phạm vi trước khi chạy route.
  app.addHook("preValidation", (req, _reply, done) => {
    req.scope!.enter(done);
  });

  // Xác thực Bearer token cho mọi route /api (trừ đăng nhập).
  app.addHook("onRequest", async (req) => {
    if (!req.url.startsWith("/api/")) return;
    const h = req.headers.authorization;
    if (!h?.startsWith("Bearer ")) return;
    const payload = deps.tokens.verify(h.slice(7));
    if (!payload) return;
    const u = await loadUser(deps.db, payload.uid);
    if (!usable(u) || u.token_version !== payload.ver) return;
    req.user = {
      id: u.id,
      role: u.role,
      unitId: u.unit_id,
      unitName: u.unit_name,
      unitCode: u.unit_code,
      username: u.username,
      displayName: u.display_name,
      perms: u.role === "admin" ? ALL_PERMISSIONS : cleanPermissions(u.position_perms),
    };
    setRequestScope(req.scope!.store, u.unit_id === null ? { kind: "system" } : { kind: "unit", unitId: u.unit_id });
  });

  // Lớp an toàn: nếu vì lý do nào đó route chạy ngoài phạm vi của yêu cầu thì từ chối thay vì chạy với quyền hệ thống.
  app.addHook("preHandler", async (req) => {
    if (req.scope && !isCurrentStore(req.scope.store)) throw new Error("Mất phạm vi dữ liệu của yêu cầu");
  });

  await app.register(
    async (api) => {
      await authRoutes(api, deps);
      await staffRoutes(api, deps);
      await departmentRoutes(api, deps);
      await positionRoutes(api, deps);
      await contactRoutes(api, { ...deps, groups });
      await zaloAccountRoutes(api, deps);
      await conversationRoutes(api, deps);
      await keywordRoutes(api, deps);
      await careRoutes(api, { ...deps, care, referral });
      await integrationRoutes(api, { ...deps, care, referral });
      await voucherRoutes(api, { ...deps, care, referral });
      await promotionRoutes(api, { ...deps, referral });
      await quickReplyRoutes(api, deps);
      await groupRoutes(api, { ...deps, groups });
      await slaRoutes(api, { ...deps, sla });
      await unitRoutes(api, deps);
      await unitSettingsRoutes(api, deps);
      await pushRoutes(api, { ...deps, push });
      await aiRoutes(api, { ...deps, ai });
      const orders = await orderRoutes(api, { ...deps, referral });
      await stockRoutes(api, deps);
      await invoiceRoutes(api, { ...deps, orders });
      api.get("/health", async () => ({ ok: true, driver: deps.manager.driverName }));

      // Chỉ với Zalo giả lập (ZALO_DRIVER=mock): cho admin dàn cảnh "khách nhắn tới" khi demo / quay video.
      if (deps.manager.driverName === "mock") {
        api.post("/dev/mock-incoming", async (req) => {
          const u = requireAdmin(req);
          const b = body(req);
          const accountId = intParam(b.zaloAccountId, "zaloAccountId");
          const session = deps.manager.getSession(accountId) as MockSession | undefined;
          if (!session || deps.manager.unitOf(accountId) !== u.unitId) throw bad("Số Zalo chưa kết nối");
          const phone = str(b, "phone", { optional: true }) || null;
          session.simulateIncoming(str(b, "threadId", { max: 64 }), str(b, "text", { max: 2000 }), str(b, "name", { max: 100 }), 0, phone);
          return { ok: true };
        });
      }
    },
    { prefix: "/api" },
  );

  if (deps.webDist && fs.existsSync(deps.webDist)) {
    // wildcard (mặc định): phục vụ file theo đường dẫn lúc yêu cầu, nên build lại web không cần khởi động lại server.
    await app.register(fastifyStatic, { root: deps.webDist });
    app.setNotFoundHandler((req, reply) => {
      const p = req.url.split("?")[0]!;
      // API, socket và file tài nguyên (có đuôi .js/.css/...) không tồn tại → 404 thật, không trả HTML.
      if (p.startsWith("/api/") || p.startsWith("/socket.io/") || /\.[a-z0-9]+$/i.test(p)) return reply.code(404).send({ error: "Không tìm thấy" });
      return reply.sendFile("index.html");
    });
  }

  return app;
}

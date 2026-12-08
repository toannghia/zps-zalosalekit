import fs from "node:fs";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { createTokenService } from "./crypto.ts";
import type { DB } from "./db.ts";
import { bad, body, intParam, loadUser, requireAdmin, sendError, str } from "./http.ts";
import type { MockSession } from "./zalo/mockDriver.ts";
import type { ZaloManager } from "./zalo/manager.ts";
import { authRoutes } from "./routes/auth.ts";
import { staffRoutes } from "./routes/staff.ts";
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
  webDist?: string;
  logger?: boolean;
};

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const care = deps.care ?? new CareEngine(deps.db, deps.manager);
  const referral = deps.referral ?? new ReferralService(deps.db, care);
  const groups = deps.groups ?? new GroupService(deps.db, deps.manager);
  const sla = deps.sla ?? new SlaService(deps.db, deps.manager);
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: 1_000_000, trustProxy: true });

  app.setErrorHandler((err, _req, reply) => sendError(reply, err));

  // Xác thực Bearer token cho mọi route /api (trừ đăng nhập).
  app.addHook("onRequest", async (req) => {
    if (!req.url.startsWith("/api/")) return;
    const h = req.headers.authorization;
    if (!h?.startsWith("Bearer ")) return;
    const payload = deps.tokens.verify(h.slice(7));
    if (!payload) return;
    const u = loadUser(deps.db, payload.uid);
    if (!u || !u.active || u.token_version !== payload.ver) return;
    req.user = { id: u.id, role: u.role, username: u.username, displayName: u.display_name };
  });

  await app.register(
    async (api) => {
      await authRoutes(api, deps);
      await staffRoutes(api, deps);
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
      api.get("/health", async () => ({ ok: true, driver: deps.manager.driverName }));

      // Chỉ với Zalo giả lập (ZALO_DRIVER=mock): cho admin dàn cảnh "khách nhắn tới" khi demo / quay video.
      if (deps.manager.driverName === "mock") {
        api.post("/dev/mock-incoming", async (req) => {
          requireAdmin(req);
          const b = body(req);
          const accountId = intParam(b.zaloAccountId, "zaloAccountId");
          const session = deps.manager.getSession(accountId) as MockSession | undefined;
          if (!session) throw bad("Số Zalo chưa kết nối");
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

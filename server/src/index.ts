import { Server as SocketServer } from "socket.io";
import { buildApp } from "./app.ts";
import { config } from "./config.ts";
import { createSecretBox, createTokenService } from "./crypto.ts";
import { openDb, runAsSystem } from "./db.ts";
import { loadUser, usable } from "./http.ts";
import { ZaloManager } from "./zalo/manager.ts";
import { CareEngine } from "./care/engine.ts";
import { ReferralService } from "./care/referral.ts";
import { GroupService } from "./groups/service.ts";
import { SlaService } from "./sla/service.ts";
import { createMockDriver } from "./zalo/mockDriver.ts";
import { incomingPushNotifier, PushService } from "./push.ts";
import { AiResponder } from "./ai/responder.ts";
import type { ZaloDriver } from "./zalo/types.ts";

const db = await openDb(config.databaseUrl);
const tokens = createTokenService(config.appSecret);
const box = createSecretBox(config.appSecret);

let io: SocketServer | null = null;
const room = (userId: number) => `u:${userId}`;

async function loadDriver(): Promise<ZaloDriver> {
  if (config.zaloDriver === "mock") {
    const usedNames = async () => ((await db.prepare("SELECT display_name FROM zalo_accounts").all()) as { display_name: string }[]).map((r) => r.display_name);
    return createMockDriver({ traffic: config.mockTraffic, usedNames });
  }
  return (await import("./zalo/zcaDriver.ts")).zcaDriver;
}

const manager = new ZaloManager(db, await loadDriver(), box, (userId, event, payload) => io?.to(room(userId)).emit(event, payload));

const care = new CareEngine(db, manager);
const referral = new ReferralService(db, care);
const groups = new GroupService(db, manager);
const sla = new SlaService(db, manager);
const push = new PushService(db, box);
const ai = new AiResponder(db, manager, box);

manager.setIncomingNotifier(
  incomingPushNotifier(push, async (userId) => ((await io?.in(room(userId)).fetchSockets()) ?? []).some((s) => s.data.active === true)),
);

const app = await buildApp({
  db,
  manager,
  care,
  referral,
  groups,
  sla,
  push,
  ai,
  tokens,
  tokenTtlHours: config.tokenTtlHours,
  revokeRealtime: (userId) => io?.in(room(userId)).disconnectSockets(true),
  webDist: config.webDist,
  logger: true,
});

io = new SocketServer(app.server, { serveClient: false });
io.use((socket, next) => {
  const token = (socket.handshake.auth as { token?: string } | undefined)?.token;
  const payload = token ? tokens.verify(token) : null;
  if (!payload) return next(new Error("unauthorized"));
  loadUser(db, payload.uid).then(
    (u) => {
      if (!u || !usable(u) || u.token_version !== payload.ver) return next(new Error("unauthorized"));
      socket.data.userId = u.id;
      next();
    },
    () => next(new Error("unauthorized")),
  );
});
io.on("connection", (socket) => {
  void socket.join(room(socket.data.userId as number));
  // Tab đang được xem (hiện trên màn hình và đang dùng) hay không: quyết định có gửi thông báo đẩy.
  socket.data.active = (socket.handshake.auth as { active?: unknown } | undefined)?.active === true;
  socket.on("presence", (active: unknown) => {
    socket.data.active = active === true;
  });
});

await app.listen({ port: config.port, host: config.host });
console.log(`\nZPS SaleKit đang chạy tại http://${config.host}:${config.port} (driver Zalo: ${manager.driverName})\n`);

const supers = ((await runAsSystem(() => db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'superadmin'").get())) as { n: number }).n;
if (!supers) console.log("Chưa có tài khoản Quản trị hệ thống. Tạo bằng lệnh:  pnpm create-admin <tên_đăng_nhập> \"<Tên hiển thị>\"\n");

void manager.boot().catch((e) => console.error("[zalo] boot lỗi", e));
care.start();
groups.start();
sla.start();

let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  care.stop();
  groups.stop();
  sla.stop();
  ai.stop();
  await manager.shutdown();
  await app.close();
  await db.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

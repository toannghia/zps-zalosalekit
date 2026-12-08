import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now, runAsSystem, runInUnit } from "../src/db.ts";
import { incomingPushNotifier, PushService } from "../src/push.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver, MockSession } from "../src/zalo/mockDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();
const SECRET = "test-secret-test-secret-test-secret!!";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Sent = { endpoint: string; payload: { title: string; body: string; tag: string; url: string }; subject: string; topic?: string };

describe("Thông báo đẩy (Web Push) khi nhân viên không xem trang", () => {
  const db = tdb.db;
  const box = createSecretBox(SECRET);
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), box, () => {});
  const sent: Sent[] = [];
  const gone = new Set<string>();
  const push = new PushService(db, box, {
    sender: async (sub, payload, options) => {
      if (gone.has(sub.endpoint)) throw Object.assign(new Error("Gone"), { statusCode: 410 });
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload), subject: options.vapidDetails!.subject, topic: options.topic });
    },
  });
  const viewing = new Set<number>();
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  const ids: Record<string, number> = {};
  let acc = 0;

  const call = async (who: string | null, method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.inject({
      method: method as "GET",
      url,
      payload: payload as object,
      headers: { ...(who ? { authorization: `Bearer ${tok[who]}` } : {}), ...headers },
    });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const sub = (name: string) => ({ endpoint: `https://push.example.test/${name}`, keys: { p256dh: `p256-${name}`, auth: `auth-${name}` } });
  const waitSent = async (n: number) => {
    for (let i = 0; i < 100 && sent.length < n; i++) await sleep(10);
  };

  before(async () => {
    app = await buildApp({ db, manager, push, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    manager.setIncomingNotifier(incomingPushNotifier(push, async (uid) => viewing.has(uid)));
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json.token;
    ids.boss = (await call("boss", "GET", "/api/me")).json.id;
    for (const u of ["lan", "mai"]) {
      ids[u] = (await call("boss", "POST", "/api/staff", { username: u, displayName: u, password: "password123" })).json.id;
      tok[u] = (await call(null, "POST", "/api/auth/login", { username: u, password: "password123" })).json.token;
    }
    const start = await call("boss", "POST", "/api/zalo-accounts/link");
    let st = start.json;
    for (let i = 0; i < 50 && st.status !== "success"; i++) {
      await sleep(10);
      st = (await call("boss", "GET", `/api/zalo-accounts/link/${start.json.id}`)).json;
    }
    acc = st.accountId;
    await sleep(30);
    // lan được xem cả hội thoại chưa giao; mai không có quyền vào số Zalo này
    await call("boss", "PUT", `/api/staff/${ids.lan}/access`, {
      accounts: [
        { zaloAccountId: acc, canViewUnassigned: true, canSend: true, canSeePhone: false, canAssign: false, canManageGroups: false, canRedeemVouchers: false },
      ],
    });
  });
  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("khoá VAPID tự tạo một lần, lưu mã hoá, chỉ phạm vi hệ thống đọc được", async () => {
    const k1 = (await call("lan", "GET", "/api/push/key")).json.publicKey as string;
    assert.match(k1, /^[A-Za-z0-9_-]{80,}$/);
    // Máy chủ khác dùng chung database → cùng khoá
    const k2 = await new PushService(db, box).publicKey();
    assert.equal(k2, k1);
    const row = (await runAsSystem(() => db.prepare("SELECT value FROM system_keys WHERE name = 'vapid'").get())) as { value: string };
    assert.ok(row.value.includes('"privateKey":"v1.'), "khoá bí mật phải được mã hoá");
    // Ngoài phạm vi hệ thống (VD đơn vị) không thấy bảng khoá
    const unitId = ((await runAsSystem(() => db.prepare("SELECT unit_id FROM users WHERE username = 'lan'").get())) as { unit_id: number }).unit_id;
    assert.equal(await runInUnit(unitId, () => db.prepare("SELECT value FROM system_keys").get()), undefined);
    assert.equal((await call(null, "GET", "/api/push/key")).status, 401);
  });

  it("đăng ký: kiểm tra dữ liệu; một trình duyệt đổi tài khoản thì chuyển sang người mới", async () => {
    assert.equal((await call("lan", "POST", "/api/push/subscribe", { subscription: { endpoint: "http://x", keys: { p256dh: "a", auth: "b" } } })).status, 400);
    assert.equal((await call("lan", "POST", "/api/push/subscribe", { subscription: { endpoint: "https://x" } })).status, 400);
    const r = await call("mai", "POST", "/api/push/subscribe", { subscription: sub("may-1") }, { origin: "https://salekit.example.test" });
    assert.equal(r.json.enabled, true);
    await call("lan", "POST", "/api/push/subscribe", { subscription: sub("may-1"), groups: false }, { origin: "https://salekit.example.test" });
    const rows = (await runAsSystem(() => db.prepare("SELECT user_id FROM push_subscriptions").all())) as { user_id: number }[];
    assert.deepEqual(
      rows.map((x) => Number(x.user_id)),
      [ids.lan],
    );
  });

  it("tin khách mới: đẩy tới người xem được hội thoại; đang xem trang thì không đẩy", async () => {
    await call("boss", "POST", "/api/push/subscribe", { subscription: sub("boss-pc") }, { origin: "https://salekit.example.test" });
    await call("mai", "POST", "/api/push/subscribe", { subscription: sub("mai-pc") });
    viewing.add(ids.boss!); // chủ shop đang mở SaleKit → trang tự báo
    sent.length = 0;
    (manager.getSession(acc) as MockSession).simulateIncoming("cus-push-1", "Shop ơi còn hàng không?", "Chị Hoa", 0, "0906111222");
    await waitSent(1);
    await sleep(50);
    assert.equal(sent.length, 1, JSON.stringify(sent));
    const s = sent[0]!;
    assert.equal(s.endpoint, "https://push.example.test/may-1");
    assert.equal(s.payload.title, "Chị Hoa");
    assert.match(s.payload.body, /Shop ơi còn hàng không\?/);
    assert.match(s.payload.tag, /^conv-\d+$/);
    assert.match(s.payload.url, /^\/#\/chat\?c=\d+$/);
    assert.equal(s.subject, "https://salekit.example.test");
    assert.equal(s.topic, s.payload.tag);

    // Rời trang → nhận thông báo
    viewing.delete(ids.boss!);
    sent.length = 0;
    (manager.getSession(acc) as MockSession).simulateIncoming("cus-push-1", "Gửi giúp em giá nhé", "Chị Hoa");
    await waitSent(2);
    assert.deepEqual(sent.map((x) => x.endpoint).sort(), ["https://push.example.test/boss-pc", "https://push.example.test/may-1"]);
  });

  it("tin nhóm chỉ đẩy cho ai bật “báo cả tin nhóm”; tin cũ lấy lại sau mất kết nối không đẩy", async () => {
    await call("lan", "POST", "/api/push/subscribe", { subscription: sub("may-1"), groups: true });
    sent.length = 0;
    (manager.getSession(acc) as MockSession).simulateIncoming("grp-push-1", "Chào cả nhóm", "Anh Tú", 1);
    await waitSent(1);
    await sleep(50);
    assert.deepEqual(
      sent.map((x) => x.endpoint),
      ["https://push.example.test/may-1"],
    );
    assert.match(sent[0]!.payload.body, /^Anh Tú: Chào cả nhóm/);

    // Tin cũ hơn 10 phút (VD lấy lại sau khi mất kết nối): không báo
    sent.length = 0;
    const old = Date.now() - 30 * 60_000;
    const conv = (await runAsSystem(() => db.prepare("SELECT id, unit_id FROM conversations WHERE thread_id = 'cus-push-1'").get())) as { id: number; unit_id: number };
    const m = (await runAsSystem(() =>
      db
        .prepare(
          `INSERT INTO messages (conversation_id, zalo_msg_id, direction, sender_uid, sender_name, via, msg_type, text, ts)
           VALUES (?, 'old-1', 'in', 'cus-push-1', 'Chị Hoa', 'native', 'webchat', 'tin cũ', ?) RETURNING id`,
        )
        .get(conv.id, old),
    )) as { id: number };
    await runInUnit(conv.unit_id, () => manager.broadcastMessage(conv.id, m.id));
    await sleep(50);
    assert.equal(sent.length, 0);
  });

  it("endpoint hết hạn (410) thì xoá; huỷ đăng ký; gửi thử", async () => {
    gone.add("https://push.example.test/boss-pc");
    const r1 = await call("boss", "POST", "/api/push/test");
    assert.equal(r1.json.sent, 0);
    const left = (await runAsSystem(() => db.prepare("SELECT endpoint FROM push_subscriptions WHERE user_id = ?").all(ids.boss))) as unknown[];
    assert.equal(left.length, 0);
    assert.equal((await call("boss", "POST", "/api/push/test")).status, 429);

    sent.length = 0;
    assert.equal((await call("lan", "POST", "/api/push/test")).json.sent, 1);
    assert.equal(sent[0]!.payload.tag, "test");
    await call("lan", "POST", "/api/push/unsubscribe", { endpoint: "https://push.example.test/may-1" });
    const mine = (await runAsSystem(() => db.prepare("SELECT endpoint FROM push_subscriptions WHERE user_id = ?").all(ids.lan))) as unknown[];
    assert.equal(mine.length, 0);
  });
});

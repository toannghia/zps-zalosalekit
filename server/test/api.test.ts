import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now } from "../src/db.ts";
import { maskPhones } from "../src/permissions.ts";
import { normalize } from "../src/routes/keywords.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver, MockSession } from "../src/zalo/mockDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();

const SECRET = "test-secret-test-secret-test-secret!!";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Phân quyền chat Zalo", () => {
  const db = tdb.db;
  const events: { userId: number; event: string; payload: unknown }[] = [];
  const revoked: number[] = [];
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), (userId, event, payload) =>
    events.push({ userId, event, payload }),
  );
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  const ids: Record<string, number> = {};
  let accountId = 0;
  let session: MockSession;

  const call = async (who: string | null, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({
      method: method as "GET",
      url,
      payload: payload as object,
      headers: who ? { authorization: `Bearer ${tok[who]}` } : {},
    });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const convsOf = async (who: string, filter = "all") => (await call(who, "GET", `/api/conversations?filter=${filter}`)).json as { id: number; name: string; phone: string | null; lastMessagePreview: string }[];

  before(async () => {
    app = await buildApp({ db, manager, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: (id) => revoked.push(id) });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(
      hashPassword("boss-password"),
      now(),
    );
    const login = await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" });
    assert.equal(login.status, 200);
    tok.boss = login.json.token;

    for (const [u, name] of [["sale", "Lan Sale"], ["ktv", "Mai KTV"], ["letan", "Hoa Lễ tân"]] as const) {
      const r = await call("boss", "POST", "/api/staff", { username: u, displayName: name, password: "password123" });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      ids[u] = r.json.id;
      tok[u] = (await call(null, "POST", "/api/auth/login", { username: u, password: "password123" })).json.token;
    }
  });

  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("đăng nhập sai bị từ chối, chưa đăng nhập thì 401", async () => {
    assert.equal((await call(null, "POST", "/api/auth/login", { username: "boss", password: "sai" })).status, 401);
    assert.equal((await call(null, "GET", "/api/conversations")).status, 401);
  });

  it("nhân viên không gọi được API quản trị", async () => {
    assert.equal((await call("sale", "GET", "/api/staff")).status, 403);
    assert.equal((await call("sale", "POST", "/api/zalo-accounts/link")).status, 403);
  });

  it("liên kết số Zalo bằng QR (mock)", async () => {
    const start = await call("boss", "POST", "/api/zalo-accounts/link");
    assert.equal(start.status, 200);
    assert.ok(start.json.qr?.startsWith("data:image/"));
    let state = start.json;
    for (let i = 0; i < 50 && state.status !== "success"; i++) {
      await sleep(10);
      state = (await call("boss", "GET", `/api/zalo-accounts/link/${start.json.id}`)).json;
    }
    assert.equal(state.status, "success");
    accountId = state.accountId;
    await sleep(5);
    const accounts = (await call("boss", "GET", "/api/zalo-accounts")).json;
    assert.equal(accounts[0].status, "connected");
    assert.equal(accounts[0].hasSession, true);
    // Phiên được lưu ở dạng mã hoá, không phải JSON thô.
    const raw = await db.prepare("SELECT credentials_enc FROM zalo_accounts WHERE id = ?").get(accountId) as { credentials_enc: string };
    assert.ok(raw.credentials_enc.startsWith("v1."));
    session = manager.getSession(accountId) as MockSession;
  });

  it("đồng bộ tin bị lỡ bằng tay: chỉ quản lý số Zalo, số phải đang kết nối", async () => {
    const before = session.missedRequests;
    assert.equal((await call("sale", "POST", `/api/zalo-accounts/${accountId}/sync-missed`)).status, 403);
    assert.equal((await call("boss", "POST", `/api/zalo-accounts/${accountId}/sync-missed`)).status, 200);
    assert.equal(session.missedRequests, before + 1);
    assert.equal((await call("boss", "POST", `/api/zalo-accounts/999999/sync-missed`)).status, 404);
  });

  it("cấp quyền theo số Zalo", async () => {
    const put = (u: string, a: object) => call("boss", "PUT", `/api/staff/${ids[u]}/access`, { accounts: [{ zaloAccountId: accountId, ...a }] });
    assert.equal((await put("sale", { canViewUnassigned: false, canSend: true, canSeePhone: false, canAssign: false })).status, 200);
    assert.equal((await put("letan", { canViewUnassigned: true, canSend: true, canSeePhone: true, canAssign: true })).status, 200);
    assert.ok(revoked.includes(ids.sale!));
    // ktv: chưa được cấp số Zalo nào
  });

  it("khách nhắn tới → chỉ người được phép mới thấy", async () => {
    session.simulateIncoming("mock-c1", "Chào shop, SĐT mình 0901 234 567", "Nguyễn Văn An");
    await manager.idle();
    session.simulateIncoming("mock-c2", "Cho mình đặt lịch", "Trần Thị Bình");
    await manager.idle();
    await sleep(5);

    assert.equal((await convsOf("boss")).length, 2);
    assert.equal((await convsOf("letan")).length, 2, "lễ tân thấy hội thoại chưa phân công");
    assert.equal((await convsOf("sale")).length, 0, "sale chỉ thấy khách của mình");
    assert.equal((await convsOf("ktv")).length, 0, "ktv không có quyền vào số Zalo");

    // Realtime: lễ tân và admin nhận sự kiện, sale/ktv thì không.
    const got = new Set(events.filter((e) => e.event === "message:new").map((e) => e.userId));
    assert.ok(got.has(ids.letan!));
    assert.ok(!got.has(ids.sale!));
    assert.ok(!got.has(ids.ktv!));
  });

  it("che số điện thoại với người không có quyền xem SĐT", async () => {
    const c1 = (await convsOf("boss")).find((c) => c.name === "Nguyễn Văn An")!;
    // Giao cho sale để sale thấy được
    assert.equal((await call("letan", "PUT", `/api/conversations/${c1.id}/assignees/${ids.sale}`)).status, 200);

    const saleView = (await convsOf("sale"))[0]!;
    assert.equal(saleView.phone, "•••••••567");
    assert.ok(!saleView.lastMessagePreview.includes("0901"));
    const saleMsgs = (await call("sale", "GET", `/api/conversations/${c1.id}/messages`)).json;
    assert.ok(saleMsgs[0].text.includes("•••••••567"));

    const bossMsgs = (await call("boss", "GET", `/api/conversations/${c1.id}/messages`)).json;
    assert.ok(bossMsgs[0].text.includes("0901 234 567"));
  });

  it("giao khách: sale thấy, lễ tân mất (vì đã có người phụ trách)", async () => {
    const sale = await convsOf("sale");
    assert.equal(sale.length, 1);
    assert.equal((await convsOf("letan")).length, 1, "lễ tân chỉ còn thấy hội thoại chưa có ai phụ trách");
    assert.equal((await convsOf("letan", "unassigned")).length, 1);
    const removed = events.filter((e) => e.event === "conversation:removed" && e.userId === ids.letan);
    assert.ok(removed.length >= 1, "lễ tân nhận sự kiện ẩn hội thoại");
  });

  it("nhân viên không có can_assign thì không giao/nhận khách được", async () => {
    const c2 = (await convsOf("letan"))[0]!;
    const r = await call("sale", "PUT", `/api/conversations/${c2.id}/assignees/${ids.sale}`);
    assert.equal(r.status, 404, "sale không thấy hội thoại này nên coi như không tồn tại");
    const c1 = (await convsOf("sale"))[0]!;
    const r2 = await call("sale", "DELETE", `/api/conversations/${c1.id}/assignees/${ids.sale}`);
    assert.equal(r2.status, 403);
  });

  it("không giao được cho người chưa có quyền vào số Zalo", async () => {
    const c2 = (await convsOf("letan"))[0]!;
    const r = await call("letan", "PUT", `/api/conversations/${c2.id}/assignees/${ids.ktv}`);
    assert.equal(r.status, 403);
    assert.match(r.json.error, /chưa được cấp quyền/);
  });

  it("gửi tin: ghi tên nhân viên đã gửi, không bị trùng khi Zalo dội tin về", async () => {
    const c1 = (await convsOf("sale"))[0]!;
    const r = await call("sale", "POST", `/api/conversations/${c1.id}/messages`, { text: "Dạ em chào anh ạ" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.sentBy.name, "Lan Sale");
    assert.equal(r.json.via, "app");
    await sleep(100); // chờ "tiếng vọng" selfListen
    const msgs = (await call("boss", "GET", `/api/conversations/${c1.id}/messages`)).json as { text: string; sentBy: { name: string } | null }[];
    const out = msgs.filter((m) => m.text === "Dạ em chào anh ạ");
    assert.equal(out.length, 1);
    assert.equal(out[0]!.sentBy?.name, "Lan Sale");
  });

  it("tin gửi từ app Zalo gốc trên điện thoại vẫn được lưu (via=native)", async () => {
    const c1 = (await convsOf("boss")).find((c) => c.name === "Nguyễn Văn An")!;
    session.emit("message", {
      msgId: "native-1",
      threadId: "mock-c1",
      threadType: 0,
      isSelf: true,
      senderUid: session.profile.uid,
      senderName: session.profile.name,
      ts: Date.now(),
      msgType: "webchat",
      text: "Gửi từ điện thoại",
      attachment: null,
    });
    await manager.idle();
    const msgs = (await call("boss", "GET", `/api/conversations/${c1.id}/messages`)).json as { text: string; via: string; sentBy: unknown }[];
    const m = msgs.find((x) => x.text === "Gửi từ điện thoại")!;
    assert.equal(m.via, "native");
    assert.equal(m.sentBy, null);
  });

  it("chặn từ khoá cấm (không phân biệt dấu, hoa thường)", async () => {
    assert.equal((await call("boss", "POST", "/api/keywords", { patterns: "chuyển khoản riêng\nzalo cá nhân" })).status, 200);
    const c1 = (await convsOf("sale"))[0]!;
    const r = await call("sale", "POST", `/api/conversations/${c1.id}/messages`, { text: "Anh CHUYEN KHOAN RIENG cho em nhé" });
    assert.equal(r.status, 422);
    const v = (await call("boss", "GET", "/api/keywords/violations")).json;
    assert.equal(v.length, 1);
  });

  it("menu ⋯ của hội thoại: thẻ phân loại, đánh dấu chưa đọc, tắt thông báo, ẩn trò chuyện", async () => {
    const all = await convsOf("boss");
    const c1 = all.find((c) => c.name === "Nguyễn Văn An")!;
    const c2 = all.find((c) => c.name === "Trần Thị Bình")!;
    const conv = (who: string, id: number) => call(who, "GET", `/api/conversations/${id}`);

    // Thẻ phân loại: dùng chung cả đội, lọc được
    assert.equal((await call("boss", "PUT", `/api/conversations/${c2.id}/label`, { label: "khong-co" })).status, 400);
    const lb = await call("boss", "PUT", `/api/conversations/${c2.id}/label`, { label: "tiem-nang" });
    assert.equal(lb.status, 200);
    assert.equal(lb.json.label, "tiem-nang");
    assert.equal((await conv("letan", c2.id)).json.label, "tiem-nang", "người khác cũng thấy thẻ");
    const byLabel = (await call("boss", "GET", "/api/conversations?label=tiem-nang")).json as { id: number }[];
    assert.deepEqual(byLabel.map((c) => c.id), [c2.id]);
    assert.equal((await call("boss", "PUT", `/api/conversations/${c2.id}/label`, { label: null })).json.label, null);

    // Đánh dấu chưa đọc
    await call("boss", "POST", `/api/conversations/${c2.id}/read`);
    assert.equal((await call("boss", "POST", `/api/conversations/${c2.id}/unread`)).json.unreadCount, 1);

    // Tắt thông báo: riêng người bấm; tin mới vẫn tới nhưng có cờ muted, người khác vẫn được báo
    assert.equal((await call("boss", "PUT", `/api/conversations/${c1.id}/mute`, { until: Date.now() - 1000 })).status, 400);
    const until = Date.now() + 3_600_000;
    assert.equal((await call("boss", "PUT", `/api/conversations/${c1.id}/mute`, { until })).status, 200);
    const listed = (await call("boss", "GET", "/api/conversations")).json as { id: number; mutedUntil: number | null }[];
    assert.equal(listed.find((c) => c.id === c1.id)!.mutedUntil, until);
    events.length = 0;
    session.simulateIncoming("mock-c1", "Shop ơi còn lịch chiều không", "Nguyễn Văn An");
    await manager.idle();
    await sleep(5);
    const newMsg = (uid: number) => events.find((e) => e.event === "message:new" && e.userId === uid)?.payload as { muted?: boolean } | undefined;
    const bossId = (await call("boss", "GET", "/api/me")).json.id as number;
    assert.equal(newMsg(bossId)?.muted, true, "boss đã tắt thông báo");
    assert.ok(!newMsg(ids.sale!)?.muted, "sale không tắt nên vẫn được báo");
    assert.equal((await call("boss", "PUT", `/api/conversations/${c1.id}/mute`, { until: null })).status, 200);

    // Ẩn trò chuyện: mất khỏi danh sách, tìm theo tên thì thấy, khách nhắn mới thì hiện lại
    assert.equal((await call("boss", "PUT", `/api/conversations/${c2.id}/hidden`)).status, 200);
    assert.ok(!(await convsOf("boss")).some((c) => c.id === c2.id));
    assert.ok((await convsOf("letan")).some((c) => c.id === c2.id), "chỉ ẩn với người bấm");
    const found = (await call("boss", "GET", `/api/conversations?q=${encodeURIComponent("Bình")}`)).json as { id: number; hidden: boolean }[];
    assert.equal(found.find((c) => c.id === c2.id)?.hidden, true);
    session.simulateIncoming("mock-c2", "Mình hỏi thêm chút", "Trần Thị Bình");
    await manager.idle();
    assert.ok((await convsOf("boss")).some((c) => c.id === c2.id), "khách nhắn mới thì hiện lại");
  });

  it("không có can_send thì chỉ xem, không gửi được", async () => {
    await call("boss", "PUT", `/api/staff/${ids.sale}/access`, {
      accounts: [{ zaloAccountId: accountId, canViewUnassigned: false, canSend: false, canSeePhone: false, canAssign: false }],
    });
    const c1 = (await convsOf("sale"))[0]!;
    assert.equal((await call("sale", "POST", `/api/conversations/${c1.id}/messages`, { text: "hi" })).status, 403);
  });

  it("bàn giao khách khi nhân viên nghỉ", async () => {
    const r1 = await call("boss", "POST", `/api/staff/${ids.sale}/handover`, { toUserId: ids.ktv });
    assert.equal(r1.status, 400, "ktv chưa có quyền vào số Zalo");
    await call("boss", "PUT", `/api/staff/${ids.ktv}/access`, {
      accounts: [{ zaloAccountId: accountId, canViewUnassigned: false, canSend: true, canSeePhone: false, canAssign: false }],
    });
    const r2 = await call("boss", "POST", `/api/staff/${ids.sale}/handover`, { toUserId: ids.ktv });
    assert.equal(r2.json.moved, 1);
    assert.equal((await convsOf("sale")).length, 0);
    assert.equal((await convsOf("ktv")).length, 1);
    const c = (await convsOf("ktv"))[0]!;
    const log = (await call("boss", "GET", `/api/conversations/${c.id}/assignment-log`)).json;
    assert.ok(log.some((l: { reason: string }) => l.reason === "handover"));
  });

  it("khoá nhân viên → token cũ hết hiệu lực ngay", async () => {
    assert.equal((await call("boss", "PATCH", `/api/staff/${ids.sale}`, { active: false })).status, 200);
    assert.equal((await call("sale", "GET", "/api/me")).status, 401);
    assert.equal((await call(null, "POST", "/api/auth/login", { username: "sale", password: "password123" })).status, 403);
  });
});

describe("Tiện ích", () => {
  it("maskPhones che nhiều dạng số điện thoại VN", () => {
    assert.equal(maskPhones("gọi 0901234567 nhé"), "gọi •••••••567 nhé");
    assert.equal(maskPhones("+84 901 234 567"), "••••••••567");
    assert.equal(maskPhones("mã đơn 12345"), "mã đơn 12345");
  });
  it("normalize bỏ dấu tiếng Việt", () => {
    assert.equal(normalize("Chuyển  Khoản Đi"), "chuyen khoan di");
  });
});

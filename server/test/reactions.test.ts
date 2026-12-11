import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Reaction, Reactions } from "zca-js";
import { buildApp } from "../src/app.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now } from "../src/db.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver, MockSession } from "../src/zalo/mockDriver.ts";
import { QUICK_REACTIONS, REACTIONS, reactionEmoji } from "../src/zalo/reactions.ts";
import { parseReaction } from "../src/zalo/zcaDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();

const SECRET = "test-secret-test-secret-test-secret!!";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type R = { icon: string; count: number; name: string | null; self: boolean };

describe("Bảng cảm xúc khớp zca-js", () => {
  it("mọi mã cảm xúc đều có trong enum Reactions của zca-js, không trùng, 6 cảm xúc nhanh như Zalo", () => {
    const known = new Set<string>(Object.values(Reactions));
    for (const r of REACTIONS) assert.ok(known.has(r.code), `zca-js không biết mã ${r.code}`);
    assert.equal(new Set(REACTIONS.map((r) => r.code)).size, REACTIONS.length);
    // Đủ bộ của Zalo (trừ NONE = gỡ)
    assert.equal(REACTIONS.length, known.size - 1);
    assert.deepEqual(QUICK_REACTIONS.map((r) => r.emoji), ["👍", "❤️", "😆", "😮", "😭", "😡"]);
    assert.equal(reactionEmoji("/-heart"), "❤️");
    assert.equal(reactionEmoji("/-la"), "/-la");
  });

  it("đọc sự kiện reaction của zca-js: khách thả vào tin shop, và shop tự thả từ app Zalo (uidFrom = 0)", () => {
    const data = {
      actionId: "1",
      msgId: "9",
      cliMsgId: "8",
      msgType: "chat.reaction",
      uidFrom: "u-khach",
      idTo: "0",
      dName: "Khách A",
      content: { rMsg: [{ gMsgID: "777", cMsgID: "666", msgType: 1 }], rIcon: Reactions.HEART, rType: 5, source: 6 },
      ts: "1700000000000",
      ttl: 0,
    };
    const fromCustomer = parseReaction(new Reaction("shop-uid", structuredClone(data), false));
    assert.deepEqual(fromCustomer, {
      threadId: "u-khach",
      threadType: 0,
      isSelf: false,
      reactorUid: "u-khach",
      reactorName: "Khách A",
      icon: "/-heart",
      msgIds: ["777"],
      ts: 1700000000000,
    });
    const self = parseReaction(new Reaction("shop-uid", { ...structuredClone(data), uidFrom: "0", idTo: "u-khach" }, false));
    assert.equal(self.isSelf, true);
    assert.equal(self.threadId, "u-khach");
    assert.equal(self.reactorUid, "shop-uid");
  });
});

describe("Thả cảm xúc vào tin nhắn", () => {
  const db = tdb.db;
  const events: { userId: number; event: string; payload: any }[] = [];
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), (userId, event, payload) =>
    events.push({ userId, event, payload }),
  );
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  const ids: Record<string, number> = {};
  let conv = 0;
  let inMsg = 0;
  let session: MockSession;

  const call = async (who: string | null, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: who ? { authorization: `Bearer ${tok[who]}` } : {} });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const messages = async (who = "sale") => (await call(who, "GET", `/api/conversations/${conv}/messages`)).json as { id: number; text: string; direction: string; reactions: R[] }[];
  const reactionsOf = async (id: number, who = "sale") => (await messages(who)).find((m) => m.id === id)!.reactions;

  before(async () => {
    app = await buildApp({ db, manager, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json.token;
    for (const u of ["sale", "viewer", "outsider"]) {
      ids[u] = (await call("boss", "POST", "/api/staff", { username: u, displayName: u, password: "password123" })).json.id;
      tok[u] = (await call(null, "POST", "/api/auth/login", { username: u, password: "password123" })).json.token;
    }
    const start = await call("boss", "POST", "/api/zalo-accounts/link");
    let st = start.json;
    for (let i = 0; i < 50 && st.status !== "success"; i++) {
      await sleep(10);
      st = (await call("boss", "GET", `/api/zalo-accounts/link/${start.json.id}`)).json;
    }
    await sleep(5);
    const accountId = st.accountId;
    const access = (send: boolean) => ({ accounts: [{ zaloAccountId: accountId, canViewUnassigned: true, canSend: send, canSeePhone: false, canAssign: false, canRedeemVouchers: false }] });
    await call("boss", "PUT", `/api/staff/${ids.sale}/access`, access(true));
    await call("boss", "PUT", `/api/staff/${ids.viewer}/access`, access(false));
    session = manager.getSession(accountId) as MockSession;
    session.simulateIncoming("u-hoa", "Mình cần hàng nhắn e nha ạ", "Đỗ Thị Hoa", 0, "0906000001");
    await manager.idle();
    conv = ((await db.prepare("SELECT id FROM conversations").get()) as { id: number }).id;
    inMsg = (await messages())[0]!.id;
  });

  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("tin mới chưa có cảm xúc; lưu mã tin phía máy khách để gửi cảm xúc sang Zalo", async () => {
    assert.deepEqual(await reactionsOf(inMsg), []);
    const row = (await db.prepare("SELECT zalo_cli_msg_id FROM messages WHERE id = ?").get(inMsg)) as { zalo_cli_msg_id: string | null };
    assert.ok(row.zalo_cli_msg_id);
  });

  it("kiểm tra quyền và mã cảm xúc", async () => {
    const url = `/api/conversations/${conv}/messages/${inMsg}/reactions`;
    assert.equal((await call("viewer", "POST", url, { icon: "/-heart" })).status, 403);
    assert.equal((await call("outsider", "POST", url, { icon: "/-heart" })).status, 404);
    assert.equal((await call("sale", "POST", url, { icon: "/-khong-co" })).status, 400);
    assert.equal((await call("sale", "POST", `/api/conversations/${conv}/messages/999999/reactions`, { icon: "/-heart" })).status, 404);
    assert.equal(session.sentReactions.length, 0);
  });

  it("nhân viên thả ❤️: gửi thật sang Zalo, lưu, đẩy realtime; tiếng vọng từ Zalo không cộng đôi", async () => {
    events.length = 0;
    const r = await call("sale", "POST", `/api/conversations/${conv}/messages/${inMsg}/reactions`, { icon: "/-heart" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(r.json.reactions, [{ icon: "/-heart", count: 1, name: session.profile.name, self: true }]);
    const sent = session.sentReactions.at(-1)!;
    assert.equal(sent.icon, "/-heart");
    assert.equal(sent.threadId, "u-hoa");
    const row = (await db.prepare("SELECT zalo_msg_id, zalo_cli_msg_id FROM messages WHERE id = ?").get(inMsg)) as { zalo_msg_id: string; zalo_cli_msg_id: string };
    assert.deepEqual(sent.target, { msgId: row.zalo_msg_id, cliMsgId: row.zalo_cli_msg_id });

    const rt = events.filter((e) => e.event === "message:reactions");
    const who = new Set(rt.map((e) => e.userId));
    assert.ok(who.has(ids.sale!) && who.has(ids.viewer!), "người xem được hội thoại đều nhận");
    assert.ok(!who.has(ids.outsider!), "người không có quyền không nhận");
    assert.equal(rt[0]!.payload.messageId, inMsg);

    await sleep(80); // chờ tiếng vọng
    await manager.idle();
    assert.deepEqual(await reactionsOf(inMsg), [{ icon: "/-heart", count: 1, name: session.profile.name, self: true }]);

    // Thả tiếp cùng loại: cộng dồn như Zalo; loại khác: thêm dòng
    await call("sale", "POST", `/api/conversations/${conv}/messages/${inMsg}/reactions`, { icon: "/-heart" });
    await call("sale", "POST", `/api/conversations/${conv}/messages/${inMsg}/reactions`, { icon: "/-strong" });
    await sleep(80);
    await manager.idle();
    const rs = await reactionsOf(inMsg);
    assert.equal(rs.find((x) => x.icon === "/-heart")!.count, 2);
    assert.equal(rs.find((x) => x.icon === "/-strong")!.count, 1);
    const by = (await db.prepare("SELECT by_user_id FROM message_reactions WHERE message_id = ? AND icon = '/-strong'").get(inMsg)) as { by_user_id: number };
    assert.equal(by.by_user_id, ids.sale);
  });

  it("khách thả cảm xúc vào tin của shop: hiện ra và đẩy realtime; khách gỡ thì mất", async () => {
    await call("sale", "POST", `/api/conversations/${conv}/messages`, { text: "Dạ shop gửi chị bảng giá ạ" });
    await sleep(80);
    await manager.idle();
    const out = (await messages()).find((m) => m.direction === "out")!;
    const zid = ((await db.prepare("SELECT zalo_msg_id, zalo_cli_msg_id FROM messages WHERE id = ?").get(out.id)) as { zalo_msg_id: string; zalo_cli_msg_id: string | null });
    assert.ok(zid.zalo_cli_msg_id, "tiếng vọng điền mã tin phía máy khách cho tin shop gửi");

    events.length = 0;
    session.simulateReaction("u-hoa", zid.zalo_msg_id, "/-strong");
    await manager.idle();
    assert.deepEqual(await reactionsOf(out.id), [{ icon: "/-strong", count: 1, name: "Đỗ Thị Hoa", self: false }]);
    assert.ok(events.some((e) => e.event === "message:reactions" && e.payload.messageId === out.id && e.userId === ids.sale));

    session.simulateReaction("u-hoa", zid.zalo_msg_id, ":>");
    await manager.idle();
    assert.equal((await reactionsOf(out.id)).length, 2);
    session.simulateReaction("u-hoa", zid.zalo_msg_id, "");
    await manager.idle();
    assert.deepEqual(await reactionsOf(out.id), []);

    // Tin không có trong SaleKit: bỏ qua, không lỗi
    session.simulateReaction("u-hoa", "khong-co", "/-heart");
    session.simulateReaction("u-la", "khong-co", "/-heart");
    await manager.idle();
  });

  it("tên người thả bị che SĐT với nhân viên không được xem SĐT", async () => {
    const out = (await messages()).find((m) => m.direction === "out")!;
    const zid = ((await db.prepare("SELECT zalo_msg_id FROM messages WHERE id = ?").get(out.id)) as { zalo_msg_id: string }).zalo_msg_id;
    session.simulateReaction("u-hoa", zid, "/-heart", { reactorName: "0906000001" });
    await manager.idle();
    assert.notEqual((await reactionsOf(out.id, "sale"))[0]!.name, "0906000001");
    assert.equal((await reactionsOf(out.id, "boss"))[0]!.name, "0906000001");
  });

  it("nhân viên gỡ cảm xúc của shop (icon rỗng): gửi gỡ sang Zalo, chỉ mất cảm xúc của shop", async () => {
    const r = await call("sale", "POST", `/api/conversations/${conv}/messages/${inMsg}/reactions`, { icon: "" });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.reactions, []);
    assert.equal(session.sentReactions.at(-1)!.icon, "");
    await sleep(80);
    await manager.idle();
    assert.deepEqual(await reactionsOf(inMsg), []);
  });

  it("Zalo báo lỗi: trả 502, không lưu", async () => {
    session.reactionError = new Error("Zalo từ chối");
    const r = await call("sale", "POST", `/api/conversations/${conv}/messages/${inMsg}/reactions`, { icon: "/-heart" });
    session.reactionError = null;
    assert.equal(r.status, 502);
    assert.match(r.json.error ?? r.json.message ?? "", /Zalo từ chối/);
    assert.deepEqual(await reactionsOf(inMsg), []);
  });

  it("cảm xúc thuộc đúng đơn vị của tin (unit_id do trigger điền)", async () => {
    const rows = (await db.prepare("SELECT r.unit_id AS ru, m.unit_id AS mu FROM message_reactions r JOIN messages m ON m.id = r.message_id").all()) as { ru: number; mu: number }[];
    assert.ok(rows.length > 0);
    for (const x of rows) assert.equal(x.ru, x.mu);
  });
});

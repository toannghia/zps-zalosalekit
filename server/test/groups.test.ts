import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { GroupService } from "../src/groups/service.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now } from "../src/db.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver, MockSession } from "../src/zalo/mockDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();

const SECRET = "test-secret-test-secret-test-secret!!";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Quản lý nhóm Zalo – API (mock Zalo)", () => {
  const db = tdb.db;
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), () => {});
  let T = Date.now();
  const groups = new GroupService(db, manager, { now: () => T, random: () => 0 });
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  let session: MockSession;
  let accountId = 0;
  const g: Record<string, number> = {};

  const call = async (who: string | null, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: who ? { authorization: `Bearer ${tok[who]}` } : {} });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const members = async (conv: number) => (await call("boss", "GET", `/api/conversations/${conv}/group?refresh=1`)).json.members as { uid: string; role: string; name: string }[];

  before(async () => {
    app = await buildApp({ db, manager, groups, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json.token;
    const ids: Record<string, number> = {};
    for (const u of ["sale", "mod"]) {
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
    accountId = st.accountId;
    session = manager.getSession(accountId) as MockSession;
    const access = (manage: boolean) => ({ accounts: [{ zaloAccountId: accountId, canViewUnassigned: true, canSend: true, canSeePhone: false, canAssign: false, canManageGroups: manage }] });
    await call("boss", "PUT", `/api/staff/${ids.sale}/access`, access(false));
    await call("boss", "PUT", `/api/staff/${ids.mod}/access`, access(true));
    // Khách nhắn riêng (để thêm vào nhóm theo SĐT / theo hội thoại)
    session.simulateIncoming("u-lan", "Chào shop", "Ngô Thị Lan", 0, "0905000001");
    await manager.idle();
    session.simulateIncoming("u-minh", "Chào shop", "Trịnh Minh", 0, "0905000002");
    await manager.idle();
    await sleep(20);
  });

  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("đồng bộ danh sách nhóm; nhân viên thấy nhóm theo quyền", async () => {
    assert.equal((await call("sale", "POST", `/api/zalo-accounts/${accountId}/groups/sync`)).status, 403);
    const r = await call("boss", "POST", `/api/zalo-accounts/${accountId}/groups/sync`);
    assert.deepEqual(r.json, { total: 2, added: 2 });
    assert.deepEqual((await call("boss", "POST", `/api/zalo-accounts/${accountId}/groups/sync`)).json, { total: 2, added: 0 });
    const list = (await call("sale", "GET", "/api/groups")).json as { conversationId: number; name: string; myRole: string; totalMember: number }[];
    assert.equal(list.length, 2);
    // admin thấy mọi nhóm, lọc được theo số Zalo
    assert.equal(((await call("boss", "GET", "/api/groups")).json as unknown[]).length, 2);
    assert.equal(((await call("boss", "GET", `/api/groups?accountId=${accountId}`)).json as unknown[]).length, 2);
    for (const x of list) g[x.myRole === "owner" ? "vip" : "cd"] = x.conversationId;
    assert.equal(list.find((x) => x.conversationId === g.vip)!.totalMember, 4);
  });

  it("xem thành viên: vai trò, hội thoại riêng; nhân viên không có quyền quản lý thì không thao tác được", async () => {
    const d = (await call("sale", "GET", `/api/conversations/${g.vip}/group`)).json;
    assert.equal(d.myRole, "owner");
    assert.equal(d.canManage, false);
    assert.equal(d.pendingCount, 1);
    assert.deepEqual(
      d.members.map((m: { role: string }) => m.role),
      ["owner", "deputy", "member", "member"],
    );
    assert.equal((await call("sale", "POST", `/api/conversations/${g.vip}/group/members`, { phones: ["0905000001"] })).status, 403);
    assert.equal((await call("mod", "GET", `/api/conversations/${g.vip}/group`)).json.canManage, true);
  });

  it("thêm thành viên theo SĐT và theo hội thoại; giới hạn mỗi ngày; ghi nhật ký", async () => {
    const lan = (await db.prepare("SELECT id FROM conversations WHERE thread_id = 'u-lan'").get() as { id: number }).id;
    const r = await call("mod", "POST", `/api/conversations/${g.vip}/group/members`, { phones: ["0905 000 002", "0999999999"], conversationIds: [lan] });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(r.json.ok.sort(), ["u-lan", "u-minh"]);
    assert.deepEqual(r.json.notFound, ["0999999999"]);
    const m = await members(g.vip);
    assert.ok(m.some((x) => x.uid === "u-lan" && x.name === "Ngô Thị Lan"));
    const d = (await call("mod", "GET", `/api/conversations/${g.vip}/group`)).json;
    assert.equal(d.members.find((x: { uid: string }) => x.uid === "u-lan").conversationId, lan, "mở được chat riêng");

    assert.equal((await call("boss", "PUT", "/api/groups/limits", { addPerDay: 3 })).status, 200);
    const over = await call("mod", "POST", `/api/conversations/${g.vip}/group/members`, { uids: ["mock-c4", "mock-c5"] });
    assert.equal(over.status, 429, "đã thêm 2, giới hạn 3");
    assert.equal((await call("boss", "PUT", "/api/groups/limits", { addPerDay: 50 })).status, 200);

    const log = (await call("boss", "GET", `/api/conversations/${g.vip}/group/actions`)).json;
    assert.equal(log[0].action, "add_members");
    assert.equal(log[0].actorName, "mod");
    assert.deepEqual(log[0].detail.ok.sort(), ["u-lan", "u-minh"]);
  });

  it("duyệt yêu cầu vào nhóm, phó nhóm, xoá và chặn thành viên", async () => {
    const pending = (await call("mod", "GET", `/api/conversations/${g.vip}/group/pending`)).json;
    assert.deepEqual(
      pending.map((p: { uid: string }) => p.uid),
      ["mock-c5"],
    );
    assert.deepEqual((await call("mod", "POST", `/api/conversations/${g.vip}/group/pending`, { uids: ["mock-c5"], approve: true })).json.ok, ["mock-c5"]);
    assert.equal((await call("mod", "POST", `/api/conversations/${g.vip}/group/members/mock-c2/deputy`, { on: true })).status, 200);
    assert.equal((await members(g.vip)).find((x) => x.uid === "mock-c2")!.role, "deputy");

    assert.equal((await call("mod", "DELETE", `/api/conversations/${g.vip}/group/members/u-minh`)).status, 200);
    assert.equal((await call("mod", "POST", `/api/conversations/${g.vip}/group/members/mock-c5/block`)).status, 200);
    const owner = session.profile.uid;
    assert.equal((await call("mod", "DELETE", `/api/conversations/${g.vip}/group/members/${owner}`)).status, 409, "không xoá được trưởng nhóm");
    const m = await members(g.vip);
    assert.ok(!m.some((x) => x.uid === "u-minh" || x.uid === "mock-c5"));
    // Đã chặn thì không thêm lại được
    const again = await call("mod", "POST", `/api/conversations/${g.vip}/group/members`, { uids: ["mock-c5"] });
    assert.deepEqual(again.json.failed, ["mock-c5"]);
  });

  it("đổi tên, cài đặt, link mời", async () => {
    assert.equal((await call("mod", "PUT", `/api/conversations/${g.vip}/group/name`, { name: "VIP 2027" })).status, 200);
    assert.equal((await db.prepare("SELECT name FROM conversations WHERE id = ?").get(g.vip) as { name: string }).name, "VIP 2027");
    const s = await call("mod", "PUT", `/api/conversations/${g.vip}/group/settings`, { lockSendMsg: true, joinAppr: false, nope: true });
    assert.equal(s.json.lockSendMsg, true);
    assert.equal(s.json.joinAppr, false);
    assert.equal((await call("mod", "GET", `/api/conversations/${g.vip}/group?refresh=1`)).json.settings.lockSendMsg, true);
    const on = await call("mod", "POST", `/api/conversations/${g.vip}/group/link`, { enable: true });
    assert.match(on.json.link, /^https:\/\/zalo\.me\/g\//);
    assert.equal((await call("mod", "GET", `/api/conversations/${g.vip}/group?refresh=1`)).json.inviteLink, on.json.link);
    assert.equal((await call("mod", "POST", `/api/conversations/${g.vip}/group/link`, { enable: false })).json.link, null);
    await call("mod", "PUT", `/api/conversations/${g.vip}/group/settings`, { lockSendMsg: false });
  });

  it("nhóm mà số Zalo chỉ là thành viên: Zalo từ chối, ghi nhật ký lỗi", async () => {
    const r = await call("boss", "POST", `/api/conversations/${g.cd}/group/members`, { uids: ["u-lan"] });
    assert.equal(r.status, 409);
    assert.match(r.json.error ?? r.json.message, /trưởng\/phó nhóm/);
    const log = (await call("boss", "GET", `/api/group-actions`)).json;
    assert.equal(log[0].ok, false);
    assert.equal((await call("boss", "GET", `/api/conversations/${g.cd}/group`)).json.canAdmin, false);
  });

  it("tạo nhóm mới từ khách đã nhắn riêng", async () => {
    const lan = (await db.prepare("SELECT id FROM conversations WHERE thread_id = 'u-lan'").get() as { id: number }).id;
    assert.equal((await call("mod", "POST", "/api/groups", { zaloAccountId: accountId, name: "X", conversationIds: [lan] })).status, 403);
    const r = await call("boss", "POST", "/api/groups", { zaloAccountId: accountId, name: "Lớp chăm sóc da tháng 12", conversationIds: [lan], phones: ["0905000002"] });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    g.created = r.json.conversationId;
    const c = await db.prepare("SELECT thread_type, name FROM conversations WHERE id = ?").get(g.created) as { thread_type: number; name: string };
    assert.deepEqual({ ...c }, { thread_type: 1, name: "Lớp chăm sóc da tháng 12" });
    assert.equal((await members(g.created)).length, 3);
  });

  it("gửi vào nhiều nhóm: giãn nhịp, giới hạn mỗi ngày, bình chọn, huỷ", async () => {
    assert.equal((await call("mod", "POST", "/api/group-broadcasts", { title: "x", kind: "text", text: "hi", conversationIds: [g.vip] })).status, 403);
    await call("boss", "POST", "/api/keywords", { patterns: "chuyển khoản trước" });
    assert.equal((await call("boss", "POST", "/api/group-broadcasts", { title: "x", kind: "text", text: "Vui lòng chuyển khoản trước", conversationIds: [g.vip] })).status, 400);
    assert.equal((await call("boss", "POST", "/api/group-broadcasts", { title: "x", kind: "poll", question: "?", options: ["A"], conversationIds: [g.vip] })).status, 400);

    const ids = [g.vip, g.cd, g.created];
    const b = await call("boss", "POST", "/api/group-broadcasts", { title: "Thông báo nghỉ Tết", kind: "text", text: "Shop nghỉ Tết từ 28/1 ạ", conversationIds: ids, scheduledAt: T + 60_000 });
    assert.equal(b.status, 200, JSON.stringify(b.json));
    assert.equal(b.json.total, 3);
    await groups.drain();
    assert.equal((await call("boss", "GET", `/api/group-broadcasts/${b.json.id}`)).json.sent, 0, "chưa tới giờ hẹn");

    T += 60_000;
    await groups.drain();
    let d = (await call("boss", "GET", `/api/group-broadcasts/${b.json.id}`)).json;
    assert.equal(d.sent, 1, "mỗi số Zalo gửi 1 nhóm rồi chờ");
    assert.equal(d.status, "sending");
    T += 61_000;
    await groups.drain();
    T += 61_000;
    await groups.drain();
    d = (await call("boss", "GET", `/api/group-broadcasts/${b.json.id}`)).json;
    assert.equal(d.sent, 3);
    assert.equal(d.status, "done");
    await sleep(80);
    const msg = await db.prepare("SELECT sent_by_user_id, text FROM messages WHERE conversation_id = ? AND direction = 'out' ORDER BY id DESC").get(g.vip) as {
      sent_by_user_id: number;
      text: string;
    };
    assert.equal(msg.text, "Shop nghỉ Tết từ 28/1 ạ");
    assert.ok(msg.sent_by_user_id, "ghi người gửi");

    // Bình chọn + giới hạn 1 nhóm/ngày (đã gửi 3 hôm nay → hoãn sang ngày mai)
    await call("boss", "PUT", "/api/groups/limits", { broadcastPerDay: 4 });
    const p = await call("boss", "POST", "/api/group-broadcasts", {
      title: "Chọn lịch",
      kind: "poll",
      question: "Workshop ngày nào?",
      options: ["Thứ 7", "Chủ nhật"],
      conversationIds: [g.vip, g.created],
    });
    T += 200_000;
    await groups.drain();
    T += 200_000;
    await groups.drain();
    d = (await call("boss", "GET", `/api/group-broadcasts/${p.json.id}`)).json;
    assert.equal(d.sent, 1);
    assert.match(d.targets.find((x: { status: string }) => x.status === "queued").error, /hôm nay/);
    assert.deepEqual(session.groups.polls.map((x) => x.question), ["Workshop ngày nào?"]);
    assert.equal((await call("boss", "POST", `/api/group-broadcasts/${p.json.id}/cancel`)).json.status, "cancelled");
    assert.equal((await call("boss", "POST", `/api/group-broadcasts/${p.json.id}/cancel`)).status, 400);
  });
});

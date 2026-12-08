import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now } from "../src/db.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver, MockSession } from "../src/zalo/mockDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();
const SECRET = "test-secret-test-secret-test-secret!!";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Danh bạ: đồng bộ theo từng số Zalo, xem theo quyền", () => {
  const db = tdb.db;
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), () => {});
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  const ids: Record<string, number> = {};
  const acc: number[] = [];

  const call = async (who: string | null, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: who ? { authorization: `Bearer ${tok[who]}` } : {} });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const perm = (zaloAccountId: number, o: Record<string, boolean> = {}) => ({
    zaloAccountId,
    canViewUnassigned: false,
    canSend: true,
    canSeePhone: false,
    canAssign: false,
    canManageGroups: false,
    canRedeemVouchers: false,
    ...o,
  });
  const link = async () => {
    const start = await call("boss", "POST", "/api/zalo-accounts/link");
    let st = start.json;
    for (let i = 0; i < 50 && st.status !== "success"; i++) {
      await sleep(10);
      st = (await call("boss", "GET", `/api/zalo-accounts/link/${start.json.id}`)).json;
    }
    return st.accountId as number;
  };

  before(async () => {
    app = await buildApp({ db, manager, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json.token;
    for (const u of ["lan", "mai"]) {
      ids[u] = (await call("boss", "POST", "/api/staff", { username: u, displayName: u, password: "password123" })).json.id;
      tok[u] = (await call(null, "POST", "/api/auth/login", { username: u, password: "password123" })).json.token;
    }
    acc.push(await link(), await link());
    await sleep(30);
    (manager.getSession(acc[0]!) as MockSession).contacts = [
      { uid: "f-1", name: "Nguyễn Hoa", zaloName: "Hoa Nguyễn", avatar: null, phone: "0906111222", gender: 1 },
      { uid: "f-2", name: "Trần Bình", zaloName: null, avatar: null, phone: "84912000333", gender: 0 },
      { uid: "f-3", name: "Lê Cường", zaloName: null, avatar: null, phone: null, gender: null },
    ];
    (manager.getSession(acc[1]!) as MockSession).contacts = [{ uid: "g-1", name: "Khách CN2", zaloName: null, avatar: null, phone: null, gender: null }];
    // lan: số 1, không xem SĐT; mai: số 1, chỉ xem (không gửi tin)
    await call("boss", "PUT", `/api/staff/${ids.lan}/access`, { accounts: [perm(acc[0]!)] });
    await call("boss", "PUT", `/api/staff/${ids.mai}/access`, { accounts: [perm(acc[0]!, { canSend: false, canSeePhone: true })] });
  });
  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("đồng bộ theo từng số; chặn đồng bộ dồn dập; người không có quyền không đồng bộ được", async () => {
    const r = await call("boss", "POST", "/api/contacts/sync", { accountId: acc[0] });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.count, 3);
    assert.equal(r.json.groups, 2); // quản trị viên: đồng bộ luôn nhóm
    assert.equal((await call("boss", "POST", "/api/contacts/sync", { accountId: acc[0] })).status, 429);
    assert.equal((await call("lan", "POST", "/api/contacts/sync", { accountId: acc[1] })).status, 403);
    assert.equal((await call("boss", "POST", "/api/contacts/sync", { accountId: acc[1] })).status, 200);

    const accounts = (await call("lan", "GET", "/api/contacts/accounts")).json as { id: number; count: number }[];
    assert.deepEqual(
      accounts.map((a) => [a.id, a.count]),
      [[acc[0], 3]],
    );
    assert.equal((await call("boss", "GET", "/api/contacts/accounts")).json.length, 2);
  });

  it("xem, tìm theo tên/SĐT; che SĐT khi không có quyền", async () => {
    const all = (await call("boss", "GET", `/api/contacts?accountId=${acc[0]}&kind=user`)).json;
    assert.equal(all.total, 3);
    assert.deepEqual(
      all.items.map((x: { name: string }) => x.name),
      ["Lê Cường", "Nguyễn Hoa", "Trần Bình"],
    );
    // Lọc nhóm / tất cả
    const grp = (await call("boss", "GET", `/api/contacts?accountId=${acc[0]}&kind=group`)).json;
    assert.deepEqual(
      grp.items.map((x: { kind: string; name: string }) => [x.kind, x.name]),
      [
        ["group", "Hội yêu làm đẹp Sài Gòn"],
        ["group", "Khách VIP của shop"],
      ],
    );
    assert.ok(grp.items.every((x: { conversationId: number }) => x.conversationId > 0));
    assert.equal((await call("boss", "GET", `/api/contacts?accountId=${acc[0]}`)).json.total, 5);
    assert.equal((await call("boss", "GET", `/api/contacts?accountId=${acc[0]}&q=vip`)).json.items[0].kind, "group");
    // Nhân viên không thấy nhóm chưa phân công (không có quyền "thấy khách chưa phân công")
    assert.equal((await call("lan", "GET", `/api/contacts?accountId=${acc[0]}&kind=group`)).json.total, 0);
    assert.equal((await call("boss", "GET", `/api/contacts?accountId=${acc[0]}&q=hoa`)).json.total, 1);
    assert.equal((await call("boss", "GET", `/api/contacts?accountId=${acc[0]}&q=0912000`)).json.items[0].uid, "f-2");

    const lan = (await call("lan", "GET", `/api/contacts?accountId=${acc[0]}&q=hoa`)).json.items[0];
    assert.notEqual(lan.phone, "0906111222");
    // Không xem SĐT thì không dò được theo SĐT
    assert.equal((await call("lan", "GET", `/api/contacts?accountId=${acc[0]}&q=0906111`)).json.total, 0);
    assert.equal((await call("mai", "GET", `/api/contacts?accountId=${acc[0]}&q=hoa`)).json.items[0].phone, "0906111222");
    assert.equal((await call("lan", "GET", `/api/contacts?accountId=${acc[1]}`)).status, 403);
  });

  it("nhắn từ danh bạ: tạo hội thoại, nhân viên tự nhận khách; chỉ xem thì không nhắn được", async () => {
    assert.equal((await call("mai", "POST", "/api/contacts/chat", { accountId: acc[0], uid: "f-1" })).status, 403);

    const r = await call("lan", "POST", "/api/contacts/chat", { accountId: acc[0], uid: "f-1" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const conv = (await call("lan", "GET", `/api/conversations/${r.json.conversationId}`)).json;
    assert.equal(conv.name, "Nguyễn Hoa");

    const items = (await call("lan", "GET", `/api/contacts?accountId=${acc[0]}&kind=user&filter=chatted`)).json.items;
    assert.deepEqual(
      items.map((x: { uid: string; conversationId: number }) => [x.uid, x.conversationId]),
      [["f-1", r.json.conversationId]],
    );
    assert.equal((await call("boss", "GET", `/api/contacts?accountId=${acc[0]}&kind=user&filter=never`)).json.total, 2);

    // Mở lại: cùng hội thoại
    assert.equal((await call("lan", "POST", "/api/contacts/chat", { accountId: acc[0], uid: "f-1" })).json.conversationId, r.json.conversationId);
  });
  it("tìm ở Tin nhắn: gợi ý người trong danh bạ chưa có hội thoại để nhắn mới", async () => {
    const hits = (await call("boss", "GET", "/api/contacts/search?q=bình")).json as { uid: string; zaloAccountId: number; taken: boolean }[];
    assert.deepEqual(
      hits.map((h) => [h.uid, h.zaloAccountId, h.taken]),
      [["f-2", acc[0], false]],
    );
    // f-1 đã có hội thoại (lan đang phụ trách) → lan không thấy gợi ý; mai (không thấy hội thoại đó) thấy "người khác phụ trách"
    assert.deepEqual((await call("lan", "GET", "/api/contacts/search?q=hoa")).json, []);
    const mai = (await call("mai", "GET", "/api/contacts/search?q=hoa")).json as { uid: string; taken: boolean; phone: string }[];
    assert.deepEqual(
      mai.map((h) => [h.uid, h.taken]),
      [["f-1", true]],
    );
    // Lọc theo số Zalo; chuỗi quá ngắn thì không tìm
    assert.deepEqual((await call("boss", "GET", `/api/contacts/search?q=bình&accountIds=${acc[1]}`)).json, []);
    assert.deepEqual((await call("boss", "GET", "/api/contacts/search?q=b")).json, []);
  });
});

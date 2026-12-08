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
// Ảnh PNG 1x1
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("Công cụ khung chat kiểu Zalo: gửi ảnh/tệp, tìm tin, ảnh & tệp, ghim, tin nhắn nhanh", () => {
  const db = tdb.db;
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), () => {});
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  let conv = 0;
  let other = 0;

  const call = async (who: string | null, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: who ? { authorization: `Bearer ${tok[who]}` } : {} });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };

  before(async () => {
    app = await buildApp({ db, manager, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json.token;
    const ids: Record<string, number> = {};
    for (const u of ["sale", "viewer"]) {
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
    const s = manager.getSession(accountId) as MockSession;
    s.simulateIncoming("u-hoa", "Chào shop, cho em xin bảng giá gội đầu", "Đỗ Thị Hoa", 0, "0906000001");
    await manager.idle();
    s.simulateIncoming("u-lan", "Hello", "Trần Lan", 0, "0906000002");
    await manager.idle();
    const rows = (await db.prepare("SELECT id, name FROM conversations ORDER BY id").all()) as { id: number; name: string }[];
    conv = rows.find((r) => r.name.includes("Hoa"))!.id;
    other = rows.find((r) => r.name.includes("Lan"))!.id;
  });

  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("gửi ảnh: lưu tin của nhân viên, đường dẫn ảnh cập nhật khi Zalo dội tin về", async () => {
    assert.equal((await call("viewer", "POST", `/api/conversations/${conv}/attachments`, { kind: "image", filename: "a.png", dataBase64: PNG })).status, 403);
    assert.equal((await call("sale", "POST", `/api/conversations/${conv}/attachments`, { kind: "image", filename: "a.pdf", dataBase64: PNG })).status, 400);
    assert.equal((await call("sale", "POST", `/api/conversations/${conv}/attachments`, { kind: "file", filename: "khong-duoi", dataBase64: PNG })).status, 400);
    const r = await call("sale", "POST", `/api/conversations/${conv}/attachments`, { kind: "image", filename: "anh.png", dataBase64: PNG, width: 1, height: 1 });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.msgType, "chat.photo");
    assert.equal(r.json.sentBy.name, "sale");
    await sleep(80);
    await manager.idle();
    const ms = (await call("sale", "GET", `/api/conversations/${conv}/messages`)).json;
    const photo = ms.filter((m: { msgType: string }) => m.msgType === "chat.photo");
    assert.equal(photo.length, 1, "không nhân đôi khi tin dội về");
    assert.match(photo[0].attachment.href, /^data:image\/png;base64,/);
    assert.equal(photo[0].sentBy.name, "sale");

    const f = await call("sale", "POST", `/api/conversations/${conv}/attachments`, { kind: "file", filename: "bang-gia.pdf", dataBase64: Buffer.from("pdf").toString("base64") });
    assert.equal(f.json.msgType, "share.file");
    const c = (await call("sale", "GET", `/api/conversations/${conv}`)).json;
    assert.equal(c.lastMessagePreview, "[Tệp] bang-gia.pdf");
  });

  it("ảnh/video và tệp của hội thoại; tìm tin nhắn", async () => {
    await sleep(80);
    await manager.idle();
    const media = (await call("sale", "GET", `/api/conversations/${conv}/media`)).json;
    assert.deepEqual(media.map((m: { msgType: string }) => m.msgType).sort(), ["chat.photo", "share.file"]);
    const found = (await call("sale", "GET", `/api/conversations/${conv}/messages?q=bảng giá`)).json;
    assert.equal(found.length, 1);
    assert.match(found[0].text, /bảng giá/);
    assert.deepEqual((await call("sale", "GET", `/api/conversations/${conv}/messages?q=x`)).json, []);
  });

  it("ghim hội thoại: riêng từng người, luôn ở trang đầu", async () => {
    // `other` nhắn trước nên không nằm trong trang 1 phần tử, trừ khi được ghim
    assert.ok(!(await call("sale", "GET", "/api/conversations?limit=1")).json.some((c: { id: number }) => c.id === other));
    assert.equal((await call("sale", "PUT", `/api/conversations/${other}/pin`)).status, 200);
    const list = (await call("sale", "GET", "/api/conversations?limit=1")).json;
    assert.ok(list.some((c: { id: number; pinned: boolean }) => c.id === other && c.pinned), "hội thoại ghim có trong trang đầu");
    assert.ok(list.some((c: { id: number; pinned: boolean }) => c.id === conv && !c.pinned));
    const boss = (await call("boss", "GET", "/api/conversations")).json;
    assert.equal(boss.find((c: { id: number }) => c.id === other).pinned, false, "ghim là của riêng mỗi người");
    await call("sale", "DELETE", `/api/conversations/${other}/pin`);
    assert.equal((await call("sale", "GET", "/api/conversations")).json.find((c: { id: number }) => c.id === other).pinned, false);
  });

  it("tin nhắn nhanh: dùng chung (admin) và riêng từng người", async () => {
    assert.equal((await call("sale", "POST", "/api/quick-replies", { shortcut: "gia", text: "Giá…", shared: true })).status, 403);
    const shared = await call("boss", "POST", "/api/quick-replies", { shortcut: "/Bang gia", text: "Dạ bảng giá gội đầu là 80.000đ ạ", shared: true });
    assert.equal(shared.status, 200);
    assert.equal(shared.json.shortcut, "bang-gia");
    assert.equal((await call("boss", "POST", "/api/quick-replies", { shortcut: "bang-gia", text: "x", shared: true })).status, 400);
    const mine = await call("sale", "POST", "/api/quick-replies", { shortcut: "chao", text: "Dạ em chào anh/chị ạ" });
    assert.equal(mine.status, 200);
    assert.equal((await call("sale", "GET", "/api/quick-replies")).json.length, 2);
    assert.equal((await call("viewer", "GET", "/api/quick-replies")).json.length, 1, "không thấy tin riêng của người khác");
    assert.equal((await call("sale", "PUT", `/api/quick-replies/${shared.json.id}`, { shortcut: "bang-gia", text: "đổi" })).status, 403);
    assert.equal((await call("viewer", "DELETE", `/api/quick-replies/${mine.json.id}`)).status, 404);
    assert.equal((await call("sale", "PUT", `/api/quick-replies/${mine.json.id}`, { shortcut: "chao", text: "Dạ em chào chị ạ" })).json.text, "Dạ em chào chị ạ");
    assert.equal((await call("sale", "DELETE", `/api/quick-replies/${mine.json.id}`)).status, 200);
  });
});

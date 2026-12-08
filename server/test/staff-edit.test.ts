import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now } from "../src/db.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver } from "../src/zalo/mockDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();
const SECRET = "test-secret-test-secret-test-secret!!";

describe("Nhân viên: sửa thông tin, đổi tên đăng nhập, xoá", () => {
  const db = tdb.db;
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), () => {});
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  const ids: Record<string, number> = {};
  let bossId = 0;
  const revoked: number[] = [];

  const call = async (who: string | null, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: who ? { authorization: `Bearer ${tok[who]}` } : {} });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };

  before(async () => {
    app = await buildApp({ db, manager, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: (id) => revoked.push(id) });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    const login = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json;
    tok.boss = login.token;
    bossId = login.user.id;
    for (const u of ["lan", "mai"]) {
      const r = await call("boss", "POST", "/api/staff", { username: u, displayName: u, password: "password123", phone: "0901 234 567", email: `${u}@shop.vn` });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      ids[u] = r.json.id;
    }
  });
  after(async () => {
    await app.close();
    await tdb.close();
  });

  it("tạo kèm số điện thoại, email; sửa thông tin và tên đăng nhập", async () => {
    const list = (await call("boss", "GET", "/api/staff")).json as { id: number; phone: string; email: string }[];
    const lan = list.find((s) => s.id === ids.lan)!;
    assert.equal(lan.phone, "0901234567");
    assert.equal(lan.email, "lan@shop.vn");

    const r = await call("boss", "PATCH", `/api/staff/${ids.lan}`, { displayName: "Lan Sale", username: "lan.sale", phone: "", email: "", note: "Ca sáng" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.displayName, "Lan Sale");
    assert.equal(r.json.username, "lan.sale");
    assert.equal(r.json.phone, null);
    assert.equal(r.json.email, null);
    assert.equal(r.json.note, "Ca sáng");

    // Đăng nhập bằng tên mới
    assert.equal((await call(null, "POST", "/api/auth/login", { username: "lan.sale", password: "password123" })).status, 200);

    // Trùng tên đăng nhập, sai định dạng
    assert.equal((await call("boss", "PATCH", `/api/staff/${ids.mai}`, { username: "LAN.SALE" })).status, 400);
    assert.equal((await call("boss", "PATCH", `/api/staff/${ids.mai}`, { email: "khong-hop-le" })).status, 400);
    assert.equal((await call("boss", "PATCH", `/api/staff/${ids.mai}`, { phone: "abc" })).status, 400);
  });

  it("tài khoản của tôi: xem hồ sơ, tự sửa thông tin, đổi mật khẩu nhận token mới", async () => {
    tok.mai = (await call(null, "POST", "/api/auth/login", { username: "mai", password: "password123" })).json.token;
    const p = (await call("mai", "GET", "/api/me/profile")).json;
    assert.equal(p.username, "mai");
    assert.equal(p.email, "mai@shop.vn");
    assert.deepEqual(p.departments, []);

    assert.equal((await call("mai", "PATCH", "/api/me", { displayName: "Mai CSKH", phone: "0911222333", role: "admin" })).status, 200);
    const p2 = (await call("mai", "GET", "/api/me/profile")).json;
    assert.equal(p2.displayName, "Mai CSKH");
    assert.equal(p2.phone, "0911222333");
    assert.equal(p2.role, "staff"); // không tự nâng quyền được

    const old = tok.mai;
    const r = await call("mai", "POST", "/api/me/password", { currentPassword: "password123", newPassword: "password456" });
    assert.equal(r.status, 200);
    tok.mai = r.json.token;
    assert.equal((await call("mai", "GET", "/api/me")).status, 200);
    tok.old = old!;
    assert.equal((await call("old", "GET", "/api/me")).status, 401);
    // Đặt lại cho test sau
    await call("mai", "POST", "/api/me/password", { currentPassword: "password456", newPassword: "password123" });
  });

  it("xoá: được khi chưa có lịch sử; có lịch sử thì báo dùng Khoá; không tự xoá", async () => {
    assert.equal((await call("boss", "DELETE", `/api/staff/${bossId}`)).status, 400);

    // mai (quản trị) đã tạo dữ liệu dùng chung (tin nhắn nhanh) → không xoá được
    assert.equal((await call("boss", "PATCH", `/api/staff/${ids.mai}`, { role: "admin" })).status, 200);
    tok.mai = (await call(null, "POST", "/api/auth/login", { username: "mai", password: "password123" })).json.token;
    const qr = await call("mai", "POST", "/api/quick-replies", { shortcut: "chao", text: "Chào anh/chị", shared: true });
    assert.equal(qr.status, 200, JSON.stringify(qr.json));
    const blocked = await call("boss", "DELETE", `/api/staff/${ids.mai}`);
    assert.equal(blocked.status, 400);
    assert.match(blocked.json.error, /Khoá/);
    assert.ok((await call("boss", "GET", "/api/staff")).json.some((s: { id: number }) => s.id === ids.mai));

    // lan chưa có lịch sử → xoá được, đăng xuất ngay
    const ok = await call("boss", "DELETE", `/api/staff/${ids.lan}`);
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.ok(revoked.includes(ids.lan!));
    assert.ok(!(await call("boss", "GET", "/api/staff")).json.some((s: { id: number }) => s.id === ids.lan));
    assert.equal((await call(null, "POST", "/api/auth/login", { username: "lan.sale", password: "password123" })).status, 401);
  });
});

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now, runAsSystem } from "../src/db.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver } from "../src/zalo/mockDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();
const SECRET = "test-secret-test-secret-test-secret!!";

describe("Thông tin đơn vị: quản trị viên đơn vị tự cập nhật", () => {
  const db = tdb.db;
  const manager = new ZaloManager(db, createMockDriver({ traffic: false }), createSecretBox(SECRET), () => {});
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  let otherUnit = 0;

  const call = async (who: string | null, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: who ? { authorization: `Bearer ${tok[who]}` } : {} });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };

  before(async () => {
    app = await buildApp({ db, manager, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json.token;
    await call("boss", "POST", "/api/staff", { username: "lan", displayName: "Lan", password: "password123" });
    tok.lan = (await call(null, "POST", "/api/auth/login", { username: "lan", password: "password123" })).json.token;
    otherUnit = await tdb.createUnit("don-vi-2", "Đơn vị #2");
  });
  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("xem thông tin đơn vị: mã, tên, số liệu", async () => {
    const r = await call("boss", "GET", "/api/unit");
    assert.equal(r.status, 200);
    assert.equal(r.json.code, "don-vi-1");
    assert.equal(r.json.name, "Đơn vị #1");
    assert.equal(r.json.stats.users, 2);
    assert.equal(r.json.stats.admins, 1);
    assert.equal(r.json.phone, null);
    assert.equal((await call("lan", "GET", "/api/unit")).status, 200);
    assert.equal((await call(null, "GET", "/api/unit")).status, 401);
  });

  it("quản trị viên sửa tên + liên hệ; chỉ đơn vị của mình; tên mới hiện ở /me", async () => {
    const r = await call("boss", "PATCH", "/api/unit", {
      name: "  Spa Hoa Mai  ",
      phone: "0906 111 222",
      email: "lienhe@hoamai.vn",
      address: "12 Lê Lợi, Q.1",
      website: "hoamai.vn",
      description: "Spa gội đầu dưỡng sinh",
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.name, "Spa Hoa Mai");
    assert.equal(r.json.phone, "0906 111 222");
    assert.equal(r.json.website, "hoamai.vn");
    assert.ok(r.json.updatedAt > 0);
    assert.equal((await call("boss", "GET", "/api/me")).json.unit.name, "Spa Hoa Mai");
    const other = (await runAsSystem(() => db.prepare("SELECT name, phone FROM units WHERE id = ?").get(otherUnit))) as { name: string; phone: string | null };
    assert.deepEqual(other, { name: "Đơn vị #2", phone: null });

    // Xoá một trường: gửi chuỗi rỗng
    const r2 = await call("boss", "PATCH", "/api/unit", { website: "" });
    assert.equal(r2.json.website, null);
    assert.equal(r2.json.phone, "0906 111 222");
  });

  it("logo: tải lên ảnh nhỏ, hiện ở /me của mọi người, xoá được; từ chối dữ liệu không phải ảnh", async () => {
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const r = await call("boss", "PATCH", "/api/unit", { logo: png });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.logo, png);
    assert.equal((await call("lan", "GET", "/api/me")).json.unit.logo, png);
    const login = await call(null, "POST", "/api/auth/login", { username: "lan", password: "password123" });
    assert.equal(login.json.user.unit.logo, png);
    assert.equal((await call("boss", "PATCH", "/api/unit", { logo: "data:image/svg+xml;base64,PHN2Zz4=" })).status, 400);
    assert.equal((await call("boss", "PATCH", "/api/unit", { logo: "https://example.com/logo.png" })).status, 400);
    assert.equal((await call("boss", "PATCH", "/api/unit", { logo: `data:image/png;base64,${"A".repeat(300_001)}` })).status, 400);
    assert.equal((await call("lan", "PATCH", "/api/unit", { logo: png })).status, 403);
    assert.equal((await call("boss", "PATCH", "/api/unit", { logo: null })).json.logo, null);
    assert.equal((await call("boss", "GET", "/api/me")).json.unit.logo, null);
  });

  it("kiểm tra dữ liệu; nhân viên không sửa được; mã đơn vị không đổi qua đây", async () => {
    assert.equal((await call("boss", "PATCH", "/api/unit", { name: "   " })).status, 400);
    assert.equal((await call("boss", "PATCH", "/api/unit", { email: "khong-phai-email" })).status, 400);
    assert.equal((await call("boss", "PATCH", "/api/unit", { phone: "abc" })).status, 400);
    assert.equal((await call("boss", "PATCH", "/api/unit", { website: "khong co dau cham" })).status, 400);
    assert.equal((await call("boss", "PATCH", "/api/unit", {})).status, 400);
    assert.equal((await call("lan", "PATCH", "/api/unit", { name: "Lan đổi tên" })).status, 403);
    await call("boss", "PATCH", "/api/unit", { code: "doi-ma", name: "Spa Hoa Mai" });
    assert.equal((await call("boss", "GET", "/api/unit")).json.code, "don-vi-1");
  });
});

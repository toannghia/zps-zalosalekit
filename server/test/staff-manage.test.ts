import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now, runAsSystem, setDefaultScope } from "../src/db.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver } from "../src/zalo/mockDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();
const SECRET = "test-secret-test-secret-test-secret!!";

describe("Quản lý nhân viên: chức vụ, bảo mật, lịch sử đăng nhập", () => {
  const db = tdb.db;
  const manager = new ZaloManager(db, createMockDriver({ traffic: false }), createSecretBox(SECRET), () => {});
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  const ids: Record<string, number> = {};
  let otherUnit = 0;

  const call = async (who: string | null, method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.inject({
      method: method as "GET",
      url,
      payload: payload as object,
      headers: { ...headers, ...(who ? { authorization: `Bearer ${tok[who]}` } : {}) },
    });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const login = async (username: string, password: string, ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1") =>
    call(null, "POST", "/api/auth/login", { username, password }, { "user-agent": ua });

  before(async () => {
    app = await buildApp({ db, manager, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await login("boss", "boss-password")).json.token;
    ids.lan = (await call("boss", "POST", "/api/staff", { username: "lan", displayName: "Lan", password: "password123" })).json.id;
    tok.lan = (await login("lan", "password123")).json.token;
    otherUnit = await tdb.createUnit("don-vi-2", "Đơn vị #2");
  });
  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("chức vụ: thêm / sửa / trùng tên / chỉ quản trị viên", async () => {
    let r = await call("boss", "POST", "/api/positions", { name: "Lễ tân", description: "Đón khách, chia khách" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    r = await call("boss", "POST", "/api/positions", { name: "Kỹ thuật viên" });
    assert.deepEqual(
      r.json.map((p: { name: string }) => p.name),
      ["Lễ tân", "Kỹ thuật viên"],
    );
    ids.letan = r.json[0].id;
    ids.ktv = r.json[1].id;
    assert.equal((await call("boss", "POST", "/api/positions", { name: "lễ TÂN" })).status, 400);
    assert.equal((await call("boss", "PATCH", `/api/positions/${ids.ktv}`, { name: "Lễ tân" })).status, 400);
    r = await call("boss", "PATCH", `/api/positions/${ids.ktv}`, { name: "KTV", sortOrder: 0 });
    assert.equal(r.json[0].name, "KTV");
    assert.equal((await call("lan", "POST", "/api/positions", { name: "Giám đốc" })).status, 403);
    assert.equal((await call("lan", "GET", "/api/positions")).status, 200);
  });

  it("gán chức vụ cho nhân viên; xoá chức vụ thì nhân viên thành chưa có chức vụ", async () => {
    let r = await call("boss", "PATCH", `/api/staff/${ids.lan}`, { positionId: ids.letan });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(r.json.position, { id: ids.letan, name: "Lễ tân" });
    const list = (await call("boss", "GET", "/api/positions")).json as { id: number; memberCount: number }[];
    assert.equal(list.find((p) => p.id === ids.letan)!.memberCount, 1);

    // Chức vụ của đơn vị khác: từ chối
    const foreign = (await runAsSystem(() =>
      db.prepare("INSERT INTO positions (unit_id, name, created_at) VALUES (?, 'Ngoài', ?) RETURNING id").get(otherUnit, now()),
    )) as { id: number };
    assert.equal((await call("boss", "PATCH", `/api/staff/${ids.lan}`, { positionId: foreign.id })).status, 400);

    // Tạo mới kèm chức vụ
    r = await call("boss", "POST", "/api/staff", { username: "minh", displayName: "Minh", password: "password123", positionId: ids.ktv });
    assert.equal(r.json.position.name, "KTV");
    ids.minh = r.json.id;

    await call("boss", "DELETE", `/api/positions/${ids.letan}`);
    const lan = ((await call("boss", "GET", "/api/staff")).json as { id: number; position: unknown }[]).find((s) => s.id === ids.lan)!;
    assert.equal(lan.position, null);
    r = await call("boss", "PATCH", `/api/staff/${ids.minh}`, { positionId: null });
    assert.equal(r.json.position, null);
  });

  it("lịch sử: đăng nhập, đăng nhập sai, đặt lại mật khẩu, khoá, đổi loại tài khoản", async () => {
    assert.equal((await login("lan", "sai-mat-khau")).status, 401);
    await call("boss", "PATCH", `/api/staff/${ids.lan}`, { password: "newpass123" });
    tok.lan = (await login("lan", "newpass123")).json.token;
    await call("boss", "PATCH", `/api/staff/${ids.lan}`, { role: "admin" });
    await call("boss", "PATCH", `/api/staff/${ids.lan}`, { role: "staff" });
    await call("boss", "PATCH", `/api/staff/${ids.lan}`, { active: false });
    await call("boss", "PATCH", `/api/staff/${ids.lan}`, { active: true });

    const r = await call("boss", "GET", `/api/staff/${ids.lan}/activity`);
    assert.equal(r.status, 200);
    const kinds = (r.json.events as { kind: string }[]).map((e) => e.kind);
    assert.deepEqual(kinds, ["unlocked", "locked", "role_changed", "role_changed", "login", "password_reset", "login_failed", "login"]);
    assert.equal(r.json.failedLast24h, 1);
    assert.ok(r.json.lastLoginAt > 0);
    const reset = (r.json.events as { kind: string; actor: string; userAgent: string }[]).find((e) => e.kind === "password_reset")!;
    assert.equal(reset.actor, "Chủ shop");
    assert.match((r.json.events as { kind: string; userAgent: string }[]).find((e) => e.kind === "login")!.userAgent, /iPhone/);
    assert.ok(((await call("boss", "GET", "/api/staff")).json as { id: number; lastLoginAt: number }[]).find((s) => s.id === ids.lan)!.lastLoginAt > 0);
    // Khoá / đổi loại tài khoản làm phiên cũ hết hạn: đăng nhập lại rồi thử xem lịch sử (nhân viên không được xem)
    tok.lan = (await login("lan", "newpass123")).json.token;
    assert.equal((await call("lan", "GET", `/api/staff/${ids.lan}/activity`)).status, 403);
  });

  it("đổi mật khẩu của chính mình được ghi lại", async () => {
    tok.lan = (await login("lan", "newpass123")).json.token;
    const r = await call("lan", "POST", "/api/me/password", { currentPassword: "newpass123", newPassword: "password456" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const ev = (await call("boss", "GET", `/api/staff/${ids.lan}/activity`)).json.events as { kind: string }[];
    assert.equal(ev[0]!.kind, "password_changed");
  });

  it("bảo mật: đăng xuất khỏi mọi thiết bị làm phiên cũ hết hiệu lực", async () => {
    tok.lan = (await login("lan", "password456")).json.token;
    assert.equal((await call("lan", "GET", "/api/me")).status, 200);
    assert.equal((await call("boss", "POST", `/api/staff/${ids.lan}/logout-all`)).status, 200);
    assert.equal((await call("lan", "GET", "/api/me")).status, 401);
    assert.equal((await call("boss", "POST", `/api/staff/${ids.lan}/logout-all`)).status, 200);
    const boss = ((await call("boss", "GET", "/api/me")).json as { id: number }).id;
    assert.equal((await call("boss", "POST", `/api/staff/${boss}/logout-all`)).status, 400);
    const ev = (await call("boss", "GET", `/api/staff/${ids.lan}/activity`)).json.events as { kind: string }[];
    assert.equal(ev[0]!.kind, "logout_all");
  });

  it("chức vụ mang quyền chức năng: mở đúng trang quản lý, không hơn", async () => {
    tok.lan = (await login("lan", "password456")).json.token;
    const cat = (await call("lan", "GET", "/api/permissions")).json as { code: string }[];
    assert.ok(cat.some((p) => p.code === "VOUCHER_MANAGE"));
    const r = await call("boss", "POST", "/api/positions", { name: "Thu ngân trưởng", permissions: ["VOUCHER_MANAGE", "KHONG_CO", "VOUCHER_MANAGE"] });
    const pos = (r.json as { id: number; name: string; permissions: string[] }[]).find((p) => p.name === "Thu ngân trưởng")!;
    assert.deepEqual(pos.permissions, ["VOUCHER_MANAGE"]);
    ids.thungan = pos.id;

    tok.lan = (await login("lan", "password456")).json.token;
    assert.equal((await call("lan", "GET", "/api/care/vouchers")).status, 403);
    assert.deepEqual((await call("lan", "GET", "/api/me")).json.permissions, []);
    await call("boss", "PATCH", `/api/staff/${ids.lan}`, { positionId: ids.thungan });
    tok.lan = (await login("lan", "password456")).json.token;
    assert.deepEqual((await call("lan", "GET", "/api/me")).json.permissions, ["VOUCHER_MANAGE"]);
    assert.equal((await call("lan", "GET", "/api/care/vouchers")).status, 200);
    assert.equal((await call("lan", "GET", "/api/promotions")).status, 403);
    assert.equal((await call("lan", "GET", "/api/staff")).status, 403);
    // Quản trị viên luôn có mọi quyền
    assert.ok(((await call("boss", "GET", "/api/me")).json.permissions as string[]).includes("STAFF_MANAGE"));
  });

  it("người quản lý nhân viên (không phải quản trị viên) không tự nâng quyền", async () => {
    const r = await call("boss", "POST", "/api/positions", { name: "Quản lý nhân sự", permissions: ["STAFF_MANAGE"] });
    ids.hr = (r.json as { id: number; name: string }[]).find((p) => p.name === "Quản lý nhân sự")!.id;
    await call("boss", "PATCH", `/api/staff/${ids.minh}`, { positionId: ids.hr });
    tok.minh = (await login("minh", "password123")).json.token;
    const boss = ((await call("boss", "GET", "/api/me")).json as { id: number }).id;

    assert.equal((await call("minh", "GET", "/api/staff")).status, 200);
    // Được: sửa thông tin nhân viên thường
    assert.equal((await call("minh", "PATCH", `/api/staff/${ids.lan}`, { note: "ca sáng" })).status, 200);
    // Không được: đụng tới quản trị viên, đổi loại tài khoản, tạo quản trị viên
    assert.equal((await call("minh", "PATCH", `/api/staff/${boss}`, { note: "x" })).status, 403);
    assert.equal((await call("minh", "PATCH", `/api/staff/${boss}`, { password: "hacked123" })).status, 403);
    assert.equal((await call("minh", "PATCH", `/api/staff/${ids.lan}`, { role: "admin" })).status, 403);
    assert.equal((await call("minh", "POST", "/api/staff", { username: "xx1", displayName: "X", password: "password123", role: "admin" })).status, 403);
    // Không được: gán chức vụ có quyền mình không có; tự đổi chức vụ của mình
    assert.equal((await call("minh", "PATCH", `/api/staff/${ids.lan}`, { positionId: null })).status, 403); // Lan giữ chức vụ có VOUCHER_MANAGE
    assert.equal((await call("minh", "PATCH", `/api/staff/${ids.minh}`, { positionId: null })).status, 403);
    // Không được: tạo / sửa chức vụ có quyền vượt quyền mình, tự sửa quyền chức vụ của mình
    assert.equal((await call("minh", "POST", "/api/positions", { name: "Siêu", permissions: ["UNIT_MANAGE"] })).status, 403);
    assert.equal((await call("minh", "POST", "/api/positions", { name: "Trợ lý nhân sự", permissions: ["STAFF_MANAGE"] })).status, 200);
    assert.equal((await call("minh", "PATCH", `/api/positions/${ids.hr}`, { permissions: ["STAFF_MANAGE"] })).status, 403);
    assert.equal((await call("minh", "DELETE", `/api/positions/${ids.thungan}`)).status, 403);
    // Không được: tự bàn giao khách cho mình
    assert.equal((await call("minh", "POST", `/api/staff/${ids.lan}/handover`, { toUserId: ids.minh })).status, 403);
    // Đổi quyền của chức vụ → người giữ chức vụ có quyền mới ở lần tải sau
    await call("boss", "PATCH", `/api/positions/${ids.hr}`, { permissions: [] });
    tok.minh = (await login("minh", "password123")).json.token;
    assert.equal((await call("minh", "GET", "/api/staff")).status, 403);
  });

  it("nhật ký thuộc đơn vị: đơn vị khác không thấy", async () => {
    setDefaultScope({ kind: "unit", unitId: otherUnit });
    const n = (await db.prepare("SELECT COUNT(*) AS n FROM login_events").get()) as { n: number };
    setDefaultScope({ kind: "unit", unitId: tdb.unitId });
    const mine = (await db.prepare("SELECT COUNT(*) AS n FROM login_events").get()) as { n: number };
    assert.ok(Number(mine.n) > 0);
    assert.equal(Number(n.n), 0);
  });
});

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

describe("Phòng ban: đơn vị tự cấu hình, nhân viên được cộng quyền của phòng ban", () => {
  const db = tdb.db;
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), () => {});
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  const ids: Record<string, number> = {};
  const acc: number[] = [];
  const revoked: number[] = [];

  const call = async (who: string | null, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: who ? { authorization: `Bearer ${tok[who]}` } : {} });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const perm = (zaloAccountId: number, o: Partial<Record<"canViewUnassigned" | "canSend" | "canSeePhone" | "canAssign" | "canRedeemVouchers", boolean>> = {}) => ({
    zaloAccountId,
    canViewUnassigned: false,
    canSend: true,
    canSeePhone: false,
    canAssign: false,
    canManageGroups: false,
    canRedeemVouchers: false,
    ...o,
  });
  const visibleNames = async (who: string) => ((await call(who, "GET", "/api/conversations")).json as { name: string }[]).map((c) => c.name).sort();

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
    app = await buildApp({ db, manager, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: (id) => revoked.push(id) });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json.token;
    for (const u of ["lan", "mai"]) {
      ids[u] = (await call("boss", "POST", "/api/staff", { username: u, displayName: u, password: "password123" })).json.id;
      tok[u] = (await call(null, "POST", "/api/auth/login", { username: u, password: "password123" })).json.token;
    }
    acc.push(await link(), await link());
    (manager.getSession(acc[0]!) as MockSession).simulateIncoming("u-hoa", "Chào shop", "Khách chi nhánh 1", 0, "0906000001");
    (manager.getSession(acc[1]!) as MockSession).simulateIncoming("u-lan", "Chào shop", "Khách chi nhánh 2", 0, "0906000002");
    await manager.idle();
  });

  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("chỉ quản trị viên đơn vị tạo/sửa phòng ban; tên không trùng (không phân biệt hoa thường)", async () => {
    assert.equal((await call("lan", "POST", "/api/departments", { name: "Lễ tân" })).status, 403);
    assert.equal((await call("lan", "GET", "/api/departments")).status, 403);
    const d = await call("boss", "POST", "/api/departments", { name: "Lễ tân", description: "Nhận và chia khách" });
    assert.equal(d.status, 200, JSON.stringify(d.json));
    assert.deepEqual(d.json.memberIds, []);
    assert.equal((await call("boss", "POST", "/api/departments", { name: "lễ TÂN" })).status, 400);
    assert.equal((await call("boss", "POST", "/api/departments", { name: "  " })).status, 400);
    const e = await call("boss", "PATCH", `/api/departments/${d.json.id}`, { name: "Lễ tân CN1", description: "" });
    assert.equal(e.json.name, "Lễ tân CN1");
    assert.equal(e.json.description, null);
  });

  it("thành viên được cộng quyền theo số Zalo của phòng ban; gộp với quyền riêng", async () => {
    const d = (await call("boss", "GET", "/api/departments")).json[0];
    // Lan có quyền riêng trên số 2 (chỉ xem, thấy khách chưa phân công)
    await call("boss", "PUT", `/api/staff/${ids.lan}/access`, { accounts: [perm(acc[1]!, { canViewUnassigned: true, canSend: false })] });
    assert.deepEqual(await visibleNames("lan"), ["Khách chi nhánh 2"]);

    // Phòng ban: số 1 đầy đủ, số 2 được gửi tin
    const a = await call("boss", "PUT", `/api/departments/${d.id}/access`, {
      accounts: [perm(acc[0]!, { canViewUnassigned: true, canSeePhone: true, canAssign: true }), perm(acc[1]!, { canSend: true })],
    });
    assert.equal(a.status, 200, JSON.stringify(a.json));
    assert.equal((await call("boss", "PUT", `/api/departments/${d.id}/access`, { accounts: [perm(acc[0]!), perm(acc[0]!)] })).status, 400);
    assert.deepEqual(await visibleNames("lan"), ["Khách chi nhánh 2"], "chưa vào phòng ban thì chưa có quyền");

    revoked.length = 0;
    const m = await call("boss", "PUT", `/api/departments/${d.id}/members`, { userIds: [ids.lan] });
    assert.deepEqual(m.json.memberIds, [ids.lan]);
    assert.deepEqual(revoked, [ids.lan], "người được thêm bị ngắt realtime để tải lại quyền");
    assert.deepEqual(await visibleNames("lan"), ["Khách chi nhánh 1", "Khách chi nhánh 2"]);

    const staff = (await call("boss", "GET", "/api/staff")).json.find((s: { id: number }) => s.id === ids.lan);
    assert.deepEqual(staff.departments, [{ id: d.id, name: "Lễ tân CN1" }]);
    assert.equal(staff.directAccess.length, 1, "quyền riêng giữ nguyên");
    const on2 = staff.access.find((x: { zaloAccountId: number }) => x.zaloAccountId === acc[1]);
    assert.equal(on2.canSend, true, "gửi tin từ phòng ban");
    assert.equal(on2.canViewUnassigned, true, "thấy khách chưa phân công từ quyền riêng");

    const convs = (await call("lan", "GET", "/api/conversations")).json as { name: string; perms: { canSend: boolean; canSeePhone: boolean } }[];
    assert.equal(convs.find((c) => c.name === "Khách chi nhánh 1")!.perms.canSeePhone, true);
    assert.equal(convs.find((c) => c.name === "Khách chi nhánh 2")!.perms.canSend, true);
  });

  it("đổi quyền riêng không làm mất quyền phòng ban; đặt phòng ban từ phía nhân viên", async () => {
    await call("boss", "PUT", `/api/staff/${ids.lan}/access`, { accounts: [] });
    assert.deepEqual(await visibleNames("lan"), ["Khách chi nhánh 1"], "còn quyền phòng ban trên số 1");

    const d = (await call("boss", "GET", "/api/departments")).json[0];
    const r = await call("boss", "PUT", `/api/staff/${ids.mai}/departments`, { departmentIds: [d.id] });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(r.json.departments.map((x: { id: number }) => x.id), [d.id]);
    assert.deepEqual(await visibleNames("mai"), ["Khách chi nhánh 1"]);
    assert.equal((await call("boss", "PUT", `/api/staff/${ids.mai}/departments`, { departmentIds: [999999] })).status, 400);
  });

  it("gỡ khỏi phòng ban hoặc xoá phòng ban thì mất quyền ngay", async () => {
    const d = (await call("boss", "GET", "/api/departments")).json[0];
    await call("boss", "PUT", `/api/departments/${d.id}/members`, { userIds: [ids.mai] });
    assert.deepEqual(await visibleNames("lan"), []);
    assert.deepEqual(await visibleNames("mai"), ["Khách chi nhánh 1"]);
    assert.equal((await call("boss", "DELETE", `/api/departments/${d.id}`)).status, 200);
    assert.deepEqual(await visibleNames("mai"), []);
    assert.deepEqual((await call("boss", "GET", "/api/departments")).json, []);
  });
});

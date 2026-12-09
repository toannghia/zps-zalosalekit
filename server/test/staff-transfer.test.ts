import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now, runAsSystem } from "../src/db.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver, MockSession } from "../src/zalo/mockDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();
const SECRET = "test-secret-test-secret-test-secret!!";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Mã nhân viên, chuyển khách chọn lọc, chuyển nhân viên sang cơ sở khác", () => {
  const db = tdb.db;
  const events: { userId: number; event: string; payload: unknown }[] = [];
  const revoked: number[] = [];
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), (userId, event, payload) =>
    events.push({ userId, event, payload }),
  );
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  const ids: Record<string, number> = {};
  const convs: number[] = [];
  let accountId = 0;
  let unit2 = 0;

  const call = async (who: string | null, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: who ? { authorization: `Bearer ${tok[who]}` } : {} });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const login = async (username: string, password: string) => call(null, "POST", "/api/auth/login", { username, password });
  const assigneesOf = async (convId: number) =>
    ((await db.prepare("SELECT user_id FROM conversation_assignees WHERE conversation_id = ? ORDER BY user_id").all(convId)) as { user_id: number }[]).map((r) =>
      Number(r.user_id),
    );
  const grant = (who: string, canAssign = false) =>
    call("boss", "PUT", `/api/staff/${ids[who]}/access`, {
      accounts: [{ zaloAccountId: accountId, canViewUnassigned: false, canSend: true, canSeePhone: false, canAssign }],
    });

  before(async () => {
    app = await buildApp({ db, manager, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: (id) => revoked.push(id) });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await login("boss", "boss-password")).json.token;
    await runAsSystem(() =>
      db
        .prepare("INSERT INTO users (unit_id, username, display_name, password_hash, role, created_at) VALUES (NULL, 'root', 'Quản trị hệ thống', ?, 'superadmin', ?)")
        .run(hashPassword("root-password"), now()),
    );
    tok.root = (await login("root", "root-password")).json.token;

    // Số Zalo + 3 khách
    const start = await call("boss", "POST", "/api/zalo-accounts/link");
    let st = start.json;
    for (let i = 0; i < 50 && st.status !== "success"; i++) {
      await sleep(10);
      st = (await call("boss", "GET", `/api/zalo-accounts/link/${start.json.id}`)).json;
    }
    assert.equal(st.status, "success");
    accountId = st.accountId;
    const session = manager.getSession(accountId) as MockSession;
    for (const n of [1, 2, 3]) session.simulateIncoming(`khach-${n}`, `Xin chào ${n}`, `Khách ${n}`);
    await manager.idle();
    const list = (await call("boss", "GET", "/api/conversations")).json as { id: number }[];
    convs.push(...list.map((c) => c.id).sort((a, b) => a - b));
    assert.equal(convs.length, 3);

    // Cơ sở 2 (do Quản trị hệ thống tạo)
    const u2 = await call("root", "POST", "/api/admin/units", {
      code: "co-so-2",
      name: "Cơ sở 2",
      adminUsername: "quanly2",
      adminDisplayName: "Quản lý cơ sở 2",
      adminPassword: "password123",
    });
    assert.equal(u2.status, 200, JSON.stringify(u2.json));
    unit2 = u2.json.id;
    tok.boss2 = (await login("quanly2", "password123")).json.token;
  });

  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("mã nhân viên: đặt khi tạo, không trùng trong đơn vị (không phân biệt hoa thường), sửa và bỏ được", async () => {
    let r = await call("boss", "POST", "/api/staff", { username: "an.nv", displayName: "An", password: "password123", staffCode: "NV001" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.staffCode, "NV001");
    ids.an = r.json.id;
    r = await call("boss", "POST", "/api/staff", { username: "binh", displayName: "Bình", password: "password123", staffCode: "nv001" });
    assert.equal(r.status, 400, "trùng mã");
    assert.match(r.json.error, /Mã nhân viên/);
    assert.equal((await call("boss", "POST", "/api/staff", { username: "binh", displayName: "Bình", password: "password123", staffCode: "NV 002" })).status, 400);
    r = await call("boss", "POST", "/api/staff", { username: "binh", displayName: "Bình", password: "password123", staffCode: "NV002" });
    ids.binh = r.json.id;
    r = await call("boss", "POST", "/api/staff", { username: "chi", displayName: "Chi", password: "password123" });
    assert.equal(r.json.staffCode, null);
    ids.chi = r.json.id;
    for (const [k, u] of [["an", "an.nv"], ["binh", "binh"], ["chi", "chi"]] as const) tok[k] = (await login(u, "password123")).json.token;

    assert.equal((await call("boss", "PATCH", `/api/staff/${ids.binh}`, { staffCode: "NV001" })).status, 400);
    r = await call("boss", "PATCH", `/api/staff/${ids.chi}`, { staffCode: "NV003" });
    assert.equal(r.json.staffCode, "NV003");
    // Giữ nguyên mã của chính mình (đổi hoa thường) vẫn được
    assert.equal((await call("boss", "PATCH", `/api/staff/${ids.an}`, { staffCode: "nv001" })).json.staffCode, "nv001");
    assert.equal((await call("boss", "PATCH", `/api/staff/${ids.an}`, { staffCode: "NV001" })).json.staffCode, "NV001");
    // Chuỗi rỗng = bỏ mã; không gửi = giữ nguyên
    assert.equal((await call("boss", "PATCH", `/api/staff/${ids.chi}`, { staffCode: "" })).json.staffCode, null);
    assert.equal((await call("boss", "PATCH", `/api/staff/${ids.chi}`, { staffCode: "NV003" })).json.staffCode, "NV003");
    assert.equal((await call("boss", "PATCH", `/api/staff/${ids.chi}`, { note: "ca tối" })).json.staffCode, "NV003");

    const staff = (await call("boss", "GET", "/api/staff")).json as { id: number; staffCode: string | null }[];
    assert.equal(staff.find((s) => s.id === ids.binh)!.staffCode, "NV002");
    const users = (await call("boss", "GET", "/api/users")).json as { id: number; staffCode: string | null }[];
    assert.equal(users.find((s) => s.id === ids.an)!.staffCode, "NV001");
    // Đơn vị khác có bộ mã riêng: dùng lại mã NV002 được
    assert.equal((await call("boss2", "POST", "/api/staff", { username: "xuan", displayName: "Xuân", password: "password123", staffCode: "nv002" })).status, 200);
  });

  it("chuyển một vài khách đang phụ trách từ An sang Bình", async () => {
    await grant("an");
    for (const c of convs) assert.equal((await call("boss", "PUT", `/api/conversations/${c}/assignees/${ids.an}`)).status, 200);

    const list = await call("boss", "GET", `/api/staff/${ids.an}/customers`);
    assert.equal(list.status, 200);
    assert.equal(list.json.length, 3);
    assert.equal(list.json[0].zaloAccount.id, accountId);

    // Bình chưa có quyền vào số Zalo
    let r = await call("boss", "POST", `/api/staff/${ids.an}/transfer`, { toUserId: ids.binh, conversationIds: [convs[0], convs[1]] });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /chưa được cấp quyền/);
    await grant("binh");
    // Không chọn khách, chuyển cho chính An, khách không do An phụ trách → lỗi
    assert.equal((await call("boss", "POST", `/api/staff/${ids.an}/transfer`, { toUserId: ids.binh, conversationIds: [] })).status, 400);
    assert.equal((await call("boss", "POST", `/api/staff/${ids.an}/transfer`, { toUserId: ids.an, conversationIds: [convs[0]] })).status, 400);
    assert.equal((await call("boss", "POST", `/api/staff/${ids.binh}/transfer`, { toUserId: ids.an, conversationIds: [convs[0]] })).status, 400);

    events.length = 0;
    r = await call("boss", "POST", `/api/staff/${ids.an}/transfer`, { toUserId: ids.binh, conversationIds: [convs[0], convs[1], convs[1]] });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.moved, 2);
    assert.deepEqual(await assigneesOf(convs[0]!), [ids.binh]);
    assert.deepEqual(await assigneesOf(convs[1]!), [ids.binh]);
    assert.deepEqual(await assigneesOf(convs[2]!), [ids.an], "khách không chọn vẫn ở lại");
    assert.equal((await call("boss", "GET", `/api/staff/${ids.an}/customers`)).json.length, 1);

    // Realtime: Bình nhận khách, An mất khách
    assert.ok(events.some((e) => e.userId === ids.binh && e.event === "conversation:updated"));
    assert.ok(events.some((e) => e.userId === ids.an && e.event === "conversation:removed"));
    // Nhật ký giao khách
    const log = (await call("boss", "GET", `/api/conversations/${convs[0]}/assignment-log`)).json as { action: string; reason: string; user_name: string }[];
    assert.ok(log.some((l) => l.reason === "transfer" && l.action === "assign" && l.user_name === "Bình"));
    assert.ok(log.some((l) => l.reason === "transfer" && l.action === "unassign" && l.user_name === "An"));
    // Bình giờ thấy khách trong danh sách của mình
    const mine = (await call("binh", "GET", "/api/conversations?filter=mine")).json as { id: number }[];
    assert.deepEqual(mine.map((c) => c.id).sort((a, b) => a - b), [convs[0], convs[1]]);
  });

  it("người có quyền giao khách trên số Zalo cũng chuyển được; không có quyền thì bị chặn", async () => {
    // Chi chưa có quyền giao khách
    assert.equal((await call("chi", "GET", `/api/staff/${ids.binh}/customers`)).status, 403);
    assert.equal((await call("chi", "POST", `/api/staff/${ids.binh}/transfer`, { toUserId: ids.an, conversationIds: [convs[0]] })).status, 403);
    await grant("chi", true);
    tok.chi = (await login("chi", "password123")).json.token;
    const list = await call("chi", "GET", `/api/staff/${ids.binh}/customers`);
    assert.equal(list.status, 200);
    assert.equal(list.json.length, 2);
    // Không tự chuyển khách cho mình, không đụng khách của quản trị viên
    assert.equal((await call("chi", "POST", `/api/staff/${ids.binh}/transfer`, { toUserId: ids.chi, conversationIds: [convs[0]] })).status, 403);
    assert.equal((await call("chi", "GET", `/api/staff/${(await call("boss", "GET", "/api/users")).json.find((u: { role: string }) => u.role === "admin").id}/customers`)).status, 403);
    const r = await call("chi", "POST", `/api/staff/${ids.binh}/transfer`, { toUserId: ids.an, conversationIds: [convs[0]] });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(await assigneesOf(convs[0]!), [ids.an]);
    // Quản trị cơ sở khác không thấy nhân viên của cơ sở này
    assert.equal((await call("boss2", "GET", `/api/staff/${ids.an}/customers`)).status, 404);
  });

  it("Quản trị hệ thống chuyển An sang cơ sở 2: giữ đăng nhập, tên, mã; gỡ phòng ban, quyền số Zalo, khách", async () => {
    const dep = await call("boss", "POST", "/api/departments", { name: "Lễ tân" });
    assert.equal(dep.status, 200, JSON.stringify(dep.json));
    const depId = (Array.isArray(dep.json) ? dep.json.find((d: { name: string }) => d.name === "Lễ tân") : dep.json).id;
    assert.equal((await call("boss", "PUT", `/api/staff/${ids.an}/departments`, { departmentIds: [depId] })).status, 200);
    const before = (await call("boss", "GET", "/api/staff")).json.find((s: { id: number }) => s.id === ids.an);
    assert.equal(before.departments.length, 1);
    assert.equal(before.assignedCount, 2);

    // Chỉ Quản trị hệ thống
    assert.equal((await call("boss", "POST", `/api/admin/users/${ids.an}/move`, { toUnitId: unit2 })).status, 403);
    const users = (await call("root", "GET", `/api/admin/units/${tdb.unitId}/users`)).json as { id: number; staffCode: string | null; assignedCount: number }[];
    assert.equal(users.find((u) => u.id === ids.an)!.staffCode, "NV001");
    assert.equal(users.find((u) => u.id === ids.an)!.assignedCount, 2);

    revoked.length = 0;
    events.length = 0;
    const r = await call("root", "POST", `/api/admin/users/${ids.an}/move`, { toUnitId: unit2 });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(
      { from: r.json.fromUnitId, to: r.json.toUnitId, d: r.json.departments, z: r.json.zaloAccess, a: r.json.assignments },
      { from: tdb.unitId, to: unit2, d: 1, z: 1, a: 2 },
    );
    assert.ok(revoked.includes(ids.an), "ngắt realtime của An");
    assert.ok(events.some((e) => e.userId === ids.an && e.event === "conversation:removed"));

    // Phiên cũ hết hiệu lực; đăng nhập lại bằng tên + mật khẩu cũ vào thẳng cơ sở 2
    assert.equal((await call("an", "GET", "/api/conversations")).status, 401);
    const l = await login("an.nv", "password123");
    assert.equal(l.status, 200, JSON.stringify(l.json));
    assert.equal(l.json.user.unit.code, "co-so-2");

    // Cơ sở cũ không còn An; khách An phụ trách thành chưa ai phụ trách, có nhật ký 'unit_move'
    assert.ok(!(await call("boss", "GET", "/api/staff")).json.some((s: { id: number }) => s.id === ids.an));
    assert.deepEqual(await assigneesOf(convs[0]!), []);
    assert.deepEqual(await assigneesOf(convs[2]!), []);
    const log = (await call("boss", "GET", `/api/conversations/${convs[2]}/assignment-log`)).json as { reason: string; action: string }[];
    assert.ok(log.some((x) => x.reason === "unit_move" && x.action === "unassign"));

    // Cơ sở 2 thấy An với cùng tên, mã; không còn phòng ban / quyền số Zalo / khách
    const after = (await call("boss2", "GET", "/api/staff")).json.find((s: { id: number }) => s.id === ids.an);
    assert.ok(after, "An có trong cơ sở 2");
    assert.equal(after.username, "an.nv");
    assert.equal(after.displayName, "An");
    assert.equal(after.staffCode, "NV001");
    assert.deepEqual(after.departments, []);
    assert.deepEqual(after.access, []);
    assert.equal(after.assignedCount, 0);
    assert.equal(after.position, null);
    // Lịch sử đăng nhập đi theo người
    const act = (await call("boss2", "GET", `/api/staff/${ids.an}/activity`)).json;
    assert.ok(act.events.some((e: { kind: string }) => e.kind === "login"));
  });

  it("chặn chuyển khi trùng tên đăng nhập / mã nhân viên ở cơ sở đích, hoặc là quản trị viên cuối cùng", async () => {
    // Cơ sở 2 đã có tên đăng nhập "binh" → không đưa Bình sang được
    assert.equal((await call("boss2", "POST", "/api/staff", { username: "binh", displayName: "Bình 2", password: "password123" })).status, 200);
    let r = await call("root", "POST", `/api/admin/users/${ids.binh}/move`, { toUnitId: unit2 });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /tên đăng nhập/);
    // Chi (NV003) sang được; rồi thử đưa một người mã "NV003" khác từ cơ sở 1 sang
    assert.equal((await call("root", "POST", `/api/admin/users/${ids.chi}/move`, { toUnitId: unit2 })).status, 200);
    const d = (await call("boss", "POST", "/api/staff", { username: "dung", displayName: "Dũng", password: "password123", staffCode: "nv003" })).json.id;
    r = await call("root", "POST", `/api/admin/users/${d}/move`, { toUnitId: unit2 });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /mã nhân viên/);
    // Cùng đơn vị, đơn vị không tồn tại
    assert.equal((await call("root", "POST", `/api/admin/users/${d}/move`, { toUnitId: tdb.unitId })).status, 400);
    assert.equal((await call("root", "POST", `/api/admin/users/${d}/move`, { toUnitId: 999999 })).status, 404);
    // Quản trị viên duy nhất của cơ sở 2
    const admin2 = (await call("root", "GET", `/api/admin/units/${unit2}/users`)).json.find((u: { role: string }) => u.role === "admin").id;
    r = await call("root", "POST", `/api/admin/users/${admin2}/move`, { toUnitId: tdb.unitId });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /quản trị viên duy nhất/);
  });
});

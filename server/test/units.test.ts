import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now, runAsSystem, runInUnit } from "../src/db.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver, MockSession } from "../src/zalo/mockDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();

const SECRET = "test-secret-test-secret-test-secret!!";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Nhiều đơn vị: dữ liệu tách biệt", () => {
  const db = tdb.db;
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), () => {});
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  const unit: Record<string, number> = {};
  let accountA = 0;
  let convA = 0;
  let staffA = 0;

  const call = async (who: string | null, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: who ? { authorization: `Bearer ${tok[who]}` } : {} });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const login = async (username: string, password: string, unitCode?: string) => call(null, "POST", "/api/auth/login", { username, password, unitCode });

  before(async () => {
    app = await buildApp({ db, manager, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    await runAsSystem(() =>
      db
        .prepare("INSERT INTO users (unit_id, username, display_name, password_hash, role, created_at) VALUES (NULL, 'root', 'Quản trị hệ thống', ?, 'superadmin', ?)")
        .run(hashPassword("root-password"), now()),
    );
    const r = await login("root", "root-password");
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.user.role, "superadmin");
    assert.equal(r.json.user.unit, null);
    tok.root = r.json.token;

    for (const [k, code, name] of [
      ["a", "spa-a", "Spa A"],
      ["b", "spa-b", "Spa B"],
    ] as const) {
      const u = await call("root", "POST", "/api/admin/units", {
        code,
        name,
        adminUsername: "quanly",
        adminDisplayName: `Quản lý ${name}`,
        adminPassword: "password123",
      });
      assert.equal(u.status, 200, JSON.stringify(u.json));
      unit[k] = u.json.id;
      // Cùng tên đăng nhập ở hai đơn vị: phân biệt bằng mã đơn vị
      const l = await login("quanly", "password123", code);
      assert.equal(l.status, 200, JSON.stringify(l.json));
      assert.equal(l.json.user.unit.code, code);
      tok[k] = l.json.token;
    }

    // Đơn vị A: liên kết số Zalo, có khách nhắn tới, có nhân viên
    const start = await call("a", "POST", "/api/zalo-accounts/link");
    let st = start.json;
    for (let i = 0; i < 50 && st.status !== "success"; i++) {
      await sleep(10);
      st = (await call("a", "GET", `/api/zalo-accounts/link/${start.json.id}`)).json;
    }
    assert.equal(st.status, "success");
    accountA = st.accountId;
    (manager.getSession(accountA) as MockSession).simulateIncoming("khach-1", "Chào shop, SĐT 0903 111 222", "Khách của A", 0, "0903111222");
    await manager.idle();
    convA = (await call("a", "GET", "/api/conversations")).json[0].id;
    staffA = (await call("a", "POST", "/api/staff", { username: "lan", displayName: "Lan (A)", password: "password123" })).json.id;
    assert.equal((await call("a", "POST", "/api/care/services", { name: "Gội đầu A" })).status, 200);
    assert.equal((await call("a", "POST", "/api/keywords", { patterns: "từ cấm của A" })).status, 200);
  });

  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("chỉ Quản trị hệ thống quản lý đơn vị; quản trị hệ thống không vào dữ liệu nghiệp vụ", async () => {
    assert.equal((await call("a", "GET", "/api/admin/units")).status, 403);
    const list = (await call("root", "GET", "/api/admin/units")).json as { code: string; adminCount: number; zaloAccountCount: number }[];
    assert.deepEqual(list.map((u) => u.code).sort(), ["don-vi-1", "spa-a", "spa-b"]);
    assert.equal(list.find((u) => u.code === "spa-a")!.zaloAccountCount, 1);
    assert.equal((await call("root", "GET", "/api/conversations")).status, 403);
  });

  it("đăng nhập không cần mã đơn vị: tự vào đúng đơn vị theo tên đăng nhập + mật khẩu", async () => {
    // Cùng tên đăng nhập ở hai đơn vị, khác mật khẩu → mỗi người vào đúng đơn vị của mình
    assert.equal((await call("a", "POST", "/api/staff", { username: "thu.ngan", displayName: "Thu ngân A", password: "mat-khau-a1" })).status, 200);
    assert.equal((await call("b", "POST", "/api/staff", { username: "thu.ngan", displayName: "Thu ngân B", password: "mat-khau-b2" })).status, 200);
    const la = await login("thu.ngan", "mat-khau-a1");
    assert.equal(la.status, 200, JSON.stringify(la.json));
    assert.equal(la.json.user.unit.code, "spa-a");
    const lb = await login("THU.NGAN", "mat-khau-b2");
    assert.equal(lb.json.user.unit.code, "spa-b");
    assert.equal((await login("thu.ngan", "sai-mat-khau")).status, 401);

    // Trùng cả tên lẫn mật khẩu ở hai đơn vị → yêu cầu mã đơn vị
    const amb = await login("quanly", "password123");
    assert.equal(amb.status, 409);
    assert.equal(amb.json.code, "NEED_UNIT");
    assert.equal((await login("quanly", "password123", "spa-x")).status, 401);
    assert.equal((await login("quanly", "password123", "spa-b")).json.user.unit.code, "spa-b");
  });

  it("quản trị đơn vị B không thấy hội thoại, số Zalo, nhân viên, dịch vụ, từ khoá của A", async () => {
    assert.equal((await call("b", "GET", "/api/conversations")).json.length, 0);
    assert.equal((await call("b", "GET", `/api/conversations/${convA}`)).status, 404);
    assert.equal((await call("b", "GET", `/api/conversations/${convA}/messages`)).status, 404);
    assert.equal((await call("b", "POST", `/api/conversations/${convA}/messages`, { text: "xin chào" })).status, 404);
    assert.equal((await call("b", "GET", "/api/zalo-accounts")).json.length, 0);
    assert.equal((await call("b", "POST", `/api/zalo-accounts/${accountA}/disconnect`)).status, 404);
    const staffB = (await call("b", "GET", "/api/staff")).json as { id: number; displayName: string }[];
    assert.equal(staffB.some((s) => s.id === staffA), false, "không thấy nhân viên của A");
    assert.equal(staffB.some((s) => / A$/.test(s.displayName)), false);
    assert.equal((await call("b", "PATCH", `/api/staff/${staffA}`, { active: false })).status, 404);
    assert.equal((await call("b", "GET", "/api/care/services")).json.length, 0);
    assert.equal((await call("b", "GET", "/api/keywords")).json.length, 0);
    // B tạo nhân viên trùng tên đăng nhập với A: được phép
    assert.equal((await call("b", "POST", "/api/staff", { username: "lan", displayName: "Lan (B)", password: "password123" })).status, 200);
    // B không cấp quyền số Zalo của A cho nhân viên của mình
    const lanB = ((await call("b", "GET", "/api/staff")).json as { id: number; username: string }[]).find((s) => s.username === "lan")!;
    const put = await call("b", "PUT", `/api/staff/${lanB.id}/access`, { accounts: [{ zaloAccountId: accountA, canViewUnassigned: true, canSend: true }] });
    assert.notEqual(put.status, 200);
  });

  it("chương trình khuyến mãi: mã riêng theo đơn vị, không tra / xem được mã của đơn vị khác", async () => {
    const vnDay = (offset: number) => new Date(Date.now() + 7 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
    const promo = { name: "Tết", code: "TETCHUNG", kind: "amount", value: 50000, startDate: vnDay(-1), endDate: vnDay(10) };
    const a = await call("a", "POST", "/api/promotions", promo);
    assert.equal(a.status, 200, JSON.stringify(a.json));
    // Đơn vị B dùng trùng mã được (mã chỉ duy nhất trong một đơn vị)
    const b = await call("b", "POST", "/api/promotions", { ...promo, value: 10000 });
    assert.equal(b.status, 200, JSON.stringify(b.json));
    assert.equal((await call("b", "GET", "/api/promo-codes/TETCHUNG")).json.value, 10000);
    assert.equal((await call("a", "GET", "/api/promo-codes/TETCHUNG")).json.value, 50000);
    assert.deepEqual(((await call("b", "GET", "/api/promotions")).json as { id: number }[]).map((p) => p.id), [b.json.id]);
    assert.equal((await call("b", "GET", `/api/promotions/${a.json.id}`)).status, 404);
    assert.equal((await call("b", "POST", `/api/promotions/${a.json.id}/status`, { status: "ended" })).status, 404);
  });

  it("phòng ban riêng theo đơn vị: không xem, sửa, thêm người chéo đơn vị", async () => {
    const a = await call("a", "POST", "/api/departments", { name: "Lễ tân" });
    assert.equal(a.status, 200, JSON.stringify(a.json));
    assert.equal((await call("b", "POST", "/api/departments", { name: "Lễ tân" })).status, 200, "trùng tên ở đơn vị khác vẫn được");
    assert.deepEqual(((await call("b", "GET", "/api/departments")).json as { id: number }[]).some((d) => d.id === a.json.id), false);
    assert.equal((await call("b", "PATCH", `/api/departments/${a.json.id}`, { name: "Sửa trộm" })).status, 404);
    assert.equal((await call("b", "DELETE", `/api/departments/${a.json.id}`)).status, 404);
    const bDept = ((await call("b", "GET", "/api/departments")).json as { id: number }[])[0]!;
    const aStaff = ((await call("a", "GET", "/api/staff")).json as { id: number }[])[0]!;
    assert.equal((await call("b", "PUT", `/api/departments/${bDept.id}/members`, { userIds: [aStaff.id] })).status, 400);
    assert.equal((await call("a", "PUT", `/api/staff/${aStaff.id}/departments`, { departmentIds: [bDept.id] })).status, 400);
  });

  it("tin nhắn nhanh dùng chung chỉ có trong đơn vị đã tạo", async () => {
    const a = await call("a", "POST", "/api/quick-replies", { shortcut: "bang-gia", text: "Bảng giá A", shared: true });
    assert.equal(a.status, 200, JSON.stringify(a.json));
    assert.deepEqual((await call("b", "GET", "/api/quick-replies")).json, []);
    assert.equal((await call("b", "POST", "/api/quick-replies", { shortcut: "bang-gia", text: "Bảng giá B", shared: true })).status, 200);
    assert.equal((await call("b", "DELETE", `/api/quick-replies/${a.json.id}`)).status, 404);
  });

  it("cài đặt chăm sóc khách tách riêng theo đơn vị", async () => {
    const cur = (await call("a", "GET", "/api/care/settings")).json.settings;
    assert.equal((await call("a", "PUT", "/api/care/settings", { ...cur, accountDailyCap: 7 })).status, 200);
    assert.equal((await call("a", "GET", "/api/care/settings")).json.settings.accountDailyCap, 7);
    assert.notEqual((await call("b", "GET", "/api/care/settings")).json.settings.accountDailyCap, 7);
  });

  it("lớp RLS trong database: phạm vi đơn vị B không đọc, không ghi được dữ liệu của A", async () => {
    const count = async (u: number, table: string) =>
      ((await runInUnit(u, () => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get())) as { n: number }).n;
    for (const table of ["conversations", "messages", "zalo_accounts", "services", "banned_keywords"]) {
      assert.ok((await count(unit.a!, table)) > 0, `A có dữ liệu ${table}`);
      assert.equal(await count(unit.b!, table), 0, `B không thấy ${table} của A`);
    }
    // Không cập nhật được dòng của A
    const upd = await runInUnit(unit.b!, () => db.prepare("UPDATE conversations SET name = 'bị sửa' WHERE id = ?").run(convA));
    assert.equal(upd.changes, 0);
    // Không chèn được tin nhắn vào hội thoại của A (trigger từ chối tham chiếu khác đơn vị)
    const insertMsg = (u: number) =>
      runInUnit(u, () =>
        db
          .prepare("INSERT INTO messages (conversation_id, zalo_msg_id, direction, via, msg_type, text, ts) VALUES (?, ?, 'out', 'app', 'webchat', 'thử', ?)")
          .run(convA, `x-${u}`, now()),
      );
    await assert.rejects(insertMsg(unit.b!), (e: { code?: string }) => e.code === "23503" || e.code === "23514");
    assert.equal((await insertMsg(unit.a!)).changes, 1, "cùng câu lệnh trong đơn vị A thì hợp lệ");
    // Không giả unit_id của A khi chèn (chính sách RLS từ chối)
    await assert.rejects(
      runInUnit(unit.b!, () => db.prepare("INSERT INTO services (unit_id, name, created_at) VALUES (?, 'giả', ?)").run(unit.a!, now())),
      (e: { code?: string }) => e.code === "42501",
    );
    assert.equal(await count(unit.a!, "services"), 1);
  });

  it("khoá đơn vị A: phiên đăng nhập của A hết hiệu lực, không đăng nhập lại được; B vẫn chạy", async () => {
    assert.equal((await call("root", "PATCH", `/api/admin/units/${unit.a}`, { active: false })).status, 200);
    assert.equal((await call("a", "GET", "/api/me")).status, 401);
    assert.equal((await login("quanly", "password123", "spa-a")).status, 403);
    assert.equal((await call("b", "GET", "/api/me")).status, 200);
    assert.equal(manager.isConnected(accountA), false, "số Zalo của đơn vị bị khoá được ngắt");
    assert.equal((await call("root", "PATCH", `/api/admin/units/${unit.a}`, { active: true })).status, 200);
    assert.equal((await login("quanly", "password123", "spa-a")).status, 200);
  });
});

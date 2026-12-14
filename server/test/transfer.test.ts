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

describe("Quản trị hệ thống chuyển số Zalo (kèm lịch sử khách) sang đơn vị khác", () => {
  const db = tdb.db;
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), () => {});
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  const unit: Record<string, number> = {};
  const revoked: number[] = [];
  let acc = 0;
  let accStay = 0;
  let conv = 0;
  let staffA = 0;
  let orderId = 0;

  const call = async (who: string | null, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: who ? { authorization: `Bearer ${tok[who]}` } : {} });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const link = async (who: string) => {
    const start = await call(who, "POST", "/api/zalo-accounts/link");
    let st = start.json;
    for (let i = 0; i < 50 && st.status !== "success"; i++) {
      await sleep(10);
      st = (await call(who, "GET", `/api/zalo-accounts/link/${start.json.id}`)).json;
    }
    return st.accountId as number;
  };

  before(async () => {
    app = await buildApp({ db, manager, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: (id) => revoked.push(id) });
    await runAsSystem(() =>
      db
        .prepare("INSERT INTO users (unit_id, username, display_name, password_hash, role, created_at) VALUES (NULL, 'root', 'Root', ?, 'superadmin', ?)")
        .run(hashPassword("root-password"), now()),
    );
    tok.root = (await call(null, "POST", "/api/auth/login", { username: "root", password: "root-password" })).json.token;
    for (const [k, code] of [
      ["a", "spa-a"],
      ["b", "spa-b"],
    ] as const) {
      unit[k] = (await call("root", "POST", "/api/admin/units", { code, name: code, adminUsername: "quanly", adminDisplayName: `QL ${code}`, adminPassword: "password123" })).json.id;
      tok[k] = (await call(null, "POST", "/api/auth/login", { username: "quanly", password: "password123", unitCode: code })).json.token;
    }

    // Đơn vị A: 2 số Zalo; số thứ nhất có khách, nhân viên phụ trách, tin nhân viên gửi, lần mua, từ khoá riêng
    acc = await link("a");
    accStay = await link("a");
    (manager.getSession(acc) as MockSession).simulateIncoming("khach-1", "Chào shop", "Khách Hoa", 0, "0903111222");
    (manager.getSession(accStay) as MockSession).simulateIncoming("khach-2", "Chào", "Khách ở lại", 0, null);
    await manager.idle();
    conv = ((await call("a", "GET", "/api/conversations")).json as { id: number; name: string }[]).find((c) => c.name === "Khách Hoa")!.id;
    staffA = (await call("a", "POST", "/api/staff", { username: "lan", displayName: "Lan (A)", password: "password123" })).json.id;
    tok.lan = (await call(null, "POST", "/api/auth/login", { username: "lan", password: "password123", unitCode: "spa-a" })).json.token;
    await call("a", "PUT", `/api/staff/${staffA}/access`, {
      accounts: [{ zaloAccountId: acc, canViewUnassigned: false, canSend: true, canSeePhone: false, canAssign: false, canManageGroups: false, canRedeemVouchers: false }],
    });
    assert.equal((await call("a", "PUT", `/api/conversations/${conv}/assignees/${staffA}`)).status, 200);
    const sent = await call("lan", "POST", `/api/conversations/${conv}/messages`, { text: "Dạ em chào chị" });
    assert.equal(sent.status, 200, JSON.stringify(sent.json));
    const svc = (await call("a", "POST", "/api/care/services", { name: "Gội đầu A" })).json.id;
    assert.equal((await call("a", "POST", `/api/conversations/${conv}/purchases`, { date: "2026-12-01", serviceId: svc })).status, 200);
    assert.equal((await call("a", "POST", "/api/keywords", { patterns: "từ cấm riêng", zaloAccountId: acc })).status, 200);
    // Đơn hàng có món lấy từ danh mục sản phẩm của đơn vị A, đã hoàn thành (có lần mua)
    const src = (await runAsSystem(() => db.prepare("INSERT INTO ai_product_sources (unit_id, kind, link, label, created_at) VALUES (?, 'link', 'https://catalog.zalo.me/a', 'A', 0) RETURNING id").get(unit.a))) as { id: number };
    const prod = (await runAsSystem(() => db.prepare("INSERT INTO ai_products (unit_id, source_id, external_id, name, price, updated_at) VALUES (?, ?, 'x', 'Dầu gội A', 90000, 0) RETURNING id").get(unit.a, src.id))) as { id: number };
    const order = await call("a", "POST", `/api/conversations/${conv}/orders`, { customerName: "Hoa", items: [{ productId: prod.id, unitPriceVnd: 90000, quantity: 1 }], status: "confirmed" });
    assert.equal(order.status, 200, JSON.stringify(order.json));
    orderId = order.json.id;
    assert.equal((await call("a", "POST", `/api/orders/${orderId}/status`, { status: "done" })).status, 200);
    await manager.idle();
  });

  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("chỉ Quản trị hệ thống được chuyển; xem được danh sách số Zalo của đơn vị", async () => {
    assert.equal((await call("a", "POST", `/api/admin/zalo-accounts/${acc}/transfer`, { toUnitId: unit.b })).status, 403);
    const detail = (await call("root", "GET", `/api/admin/units/${unit.a}`)).json;
    assert.deepEqual(detail.zaloAccounts.map((z: { id: number }) => z.id).sort(), [acc, accStay].sort());
    assert.equal((await call("root", "POST", `/api/admin/zalo-accounts/${acc}/transfer`, { toUnitId: unit.a })).status, 400);
  });

  it("chuyển: lịch sử đi theo số, quyền/phụ trách của đơn vị cũ bị gỡ, số kết nối lại ở đơn vị mới", async () => {
    revoked.length = 0;
    const r = await call("root", "POST", `/api/admin/zalo-accounts/${acc}/transfer`, { toUnitId: unit.b });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.conversations, 1);
    assert.ok(r.json.messages >= 2);
    assert.ok(revoked.includes(staffA), "người dùng đơn vị cũ được tải lại dữ liệu");

    // Đơn vị A không còn thấy số và khách đó; số còn lại không bị ảnh hưởng
    const aConvs = (await call("a", "GET", "/api/conversations")).json as { name: string }[];
    assert.deepEqual(
      aConvs.map((c) => c.name),
      ["Khách ở lại"],
    );
    assert.equal((await call("lan", "GET", `/api/conversations/${conv}`)).status, 404);
    const lan = ((await call("a", "GET", "/api/staff")).json as { id: number; access: unknown[] }[]).find((s) => s.id === staffA)!;
    assert.deepEqual(lan.access, []);

    // Đơn vị B thấy khách kèm lịch sử; tin nhân viên cũ gửi vẫn giữ tên người gửi
    const bConvs = (await call("b", "GET", "/api/conversations")).json as { id: number; name: string; assignees: unknown[] }[];
    assert.deepEqual(
      bConvs.map((c) => [c.id, c.name, c.assignees.length]),
      [[conv, "Khách Hoa", 0]],
    );
    const msgs = (await call("b", "GET", `/api/conversations/${conv}/messages`)).json as { text: string; sentBy: { name: string } | null }[];
    assert.equal(msgs.find((m) => m.text === "Dạ em chào chị")?.sentBy?.name, "Lan (A)");
    const purchases = (await call("b", "GET", `/api/conversations/${conv}/care`)).json.purchases as { serviceId: number | null }[];
    assert.ok(purchases.every((p) => (p.serviceId ?? null) === null), "dịch vụ của đơn vị cũ không đi theo");
    // Đơn hàng đi theo khách; món chỉ giữ tên & giá (danh mục sản phẩm ở lại đơn vị A)
    const bOrders = (await call("b", "GET", `/api/conversations/${conv}/orders`)).json as { id: number; status: string; items: { name: string; productId: number | null }[] }[];
    assert.deepEqual(bOrders.map((o) => [o.id, o.status, o.items[0]!.name, o.items[0]!.productId]), [[orderId, "done", "Dầu gội A", null]]);
    assert.equal(purchases.length, 2, "lần mua của đơn hoàn thành cũng đi theo");
    assert.equal((await call("a", "GET", "/api/orders")).json.total, 0);
    assert.equal((await call("a", "GET", `/api/orders/${orderId}`)).status, 404);
    const kws = (await call("b", "GET", "/api/keywords")).json as { pattern: string }[];
    assert.ok(kws.some((k) => k.pattern === "từ cấm riêng"));

    // Số Zalo đã kết nối lại trong đơn vị B: nhắn đi và nhận tin mới đều vào B
    await sleep(30);
    assert.equal((await call("b", "POST", `/api/conversations/${conv}/messages`, { text: "Shop B chào chị" })).status, 200);
    (manager.getSession(acc) as MockSession).simulateIncoming("khach-moi", "Tôi là khách mới", "Khách Mới", 0, null);
    await manager.idle();
    const after = ((await call("b", "GET", "/api/conversations")).json as { name: string }[]).map((c) => c.name).sort();
    assert.deepEqual(after, ["Khách Hoa", "Khách Mới"]);
    assert.ok(!((await call("a", "GET", "/api/conversations")).json as { name: string }[]).some((c) => c.name === "Khách Mới"));

    // Danh sách của root cập nhật
    assert.equal((await call("root", "GET", `/api/admin/units/${unit.b}`)).json.zaloAccounts.length, 1);
  });
});

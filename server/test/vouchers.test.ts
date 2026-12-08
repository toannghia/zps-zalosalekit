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

describe("Quản lý & xác nhận mã ưu đãi – API", () => {
  const db = tdb.db;
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), () => {});
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  let accountId = 0;
  let conv = 0;
  let code = "";

  const call = async (who: string | null, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: who ? { authorization: `Bearer ${tok[who]}` } : {} });
    let json = null;
    try {
      json = res.body ? JSON.parse(res.body) : null;
    } catch {
      /* CSV */
    }
    return { status: res.statusCode, json, body: res.body, headers: res.headers };
  };
  const purchases = async () => (await db.prepare("SELECT COUNT(*) AS n FROM purchases WHERE conversation_id = ?").get(conv) as { n: number }).n;

  before(async () => {
    app = await buildApp({ db, manager, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json.token;
    const ids: Record<string, number> = {};
    for (const u of ["sale", "viewer", "cashier"]) {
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
    const access = (o: { unassigned: boolean; send: boolean; redeem: boolean }) => ({
      accounts: [{ zaloAccountId: accountId, canViewUnassigned: o.unassigned, canSend: o.send, canSeePhone: false, canAssign: false, canRedeemVouchers: o.redeem }],
    });
    // sale: chỉ thấy khách mình phụ trách; viewer: thấy nhưng chỉ xem; cashier: không thấy chat nhưng được xác nhận mã
    await call("boss", "PUT", `/api/staff/${ids.sale}/access`, access({ unassigned: false, send: true, redeem: false }));
    await call("boss", "PUT", `/api/staff/${ids.viewer}/access`, access({ unassigned: true, send: false, redeem: false }));
    await call("boss", "PUT", `/api/staff/${ids.cashier}/access`, access({ unassigned: false, send: false, redeem: true }));
    (manager.getSession(accountId) as MockSession).simulateIncoming("u-hoa", "Chào shop", "Đỗ Thị Hoa", 0, "0906000001");
    await sleep(20);
    await manager.idle();
    conv = (await db.prepare("SELECT id FROM conversations WHERE thread_type = 0").get() as { id: number }).id;
    const v = await call("boss", "POST", `/api/conversations/${conv}/vouchers`, { kind: "amount", value: 50000, validDays: 30, minSpendVnd: 200000, note: "Khách quen" });
    assert.equal(v.status, 200);
    code = v.json.code;
  });

  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("phân quyền tra mã: không thấy khách → 404; chỉ xem → không xác nhận được; thu ngân → xác nhận được", async () => {
    assert.equal((await call("sale", "GET", `/api/vouchers/${code}`)).status, 404);
    const viewer = await call("viewer", "GET", `/api/vouchers/${code.toLowerCase()}`);
    assert.equal(viewer.status, 200);
    assert.equal(viewer.json.canRedeem, false);
    assert.equal(viewer.json.chatId, conv);
    assert.equal((await call("viewer", "POST", `/api/vouchers/${code}/redeem`, { billVnd: 300000 })).status, 403);
    const cashier = await call("cashier", "GET", `/api/vouchers/${code}`);
    assert.equal(cashier.json.canRedeem, true);
    assert.equal(cashier.json.chatId, null, "thu ngân không mở được chat của khách");
    assert.equal(cashier.json.origin, "Cấp tay");
    assert.deepEqual(
      cashier.json.events.map((e: { action: string }) => e.action),
      ["issued"],
    );
    // Danh sách/báo cáo chỉ admin
    assert.equal((await call("cashier", "GET", "/api/care/vouchers")).status, 403);
    assert.equal((await call("cashier", "GET", "/api/care/vouchers/stats")).status, 403);
  });

  it("xác nhận mã: kiểm hoá đơn tối thiểu, ghi lần mua, ghi lịch sử, không dùng lại được", async () => {
    assert.equal((await call("cashier", "POST", `/api/vouchers/${code}/redeem`, { billVnd: 100000 })).status, 409);
    const r = await call("cashier", "POST", `/api/vouchers/${code}/redeem`, { billVnd: 300000, note: "HĐ 0012" });
    assert.equal(r.status, 200);
    assert.equal(r.json.status, "redeemed");
    assert.equal(r.json.discountVnd, 50000);
    assert.equal(r.json.redeemedBy, "cashier");
    assert.equal(r.json.redeemNote, "HĐ 0012");
    assert.deepEqual(
      r.json.events.map((e: { action: string }) => e.action),
      ["issued", "redeemed"],
    );
    assert.equal((await purchases()), 1);
    assert.equal((await call("cashier", "POST", `/api/vouchers/${code}/redeem`, { billVnd: 300000 })).status, 409);
  });

  it("lịch sử xác nhận trong ngày: nhân viên thấy của mình, admin xem được tất cả", async () => {
    const mine = (await call("cashier", "GET", "/api/voucher-redemptions")).json;
    assert.equal(mine.count, 1);
    assert.equal(mine.discountVnd, 50000);
    assert.equal(mine.billVnd, 300000);
    assert.equal((await call("viewer", "GET", "/api/voucher-redemptions")).json.count, 0);
    assert.equal((await call("boss", "GET", "/api/voucher-redemptions")).json.count, 0);
    assert.equal((await call("boss", "GET", "/api/voucher-redemptions?all=1")).json.count, 1);
  });

  it("hoàn tác (admin, cần lý do): mã trở lại chưa dùng, xoá lần mua tạo lúc xác nhận", async () => {
    assert.equal((await call("cashier", "POST", `/api/vouchers/${code}/unredeem`, { reason: "nhầm" })).status, 403);
    assert.equal((await call("boss", "POST", `/api/vouchers/${code}/unredeem`, {})).status, 400);
    const r = await call("boss", "POST", `/api/vouchers/${code}/unredeem`, { reason: "Thu ngân bấm nhầm khách" });
    assert.equal(r.status, 200);
    assert.equal(r.json.status, "issued");
    assert.equal(r.json.discountVnd, null);
    assert.equal((await purchases()), 0);
    const last = r.json.events.at(-1);
    assert.equal(last.action, "unredeemed");
    assert.equal(last.detail.reason, "Thu ngân bấm nhầm khách");
    assert.equal(last.detail.by, "cashier");
    assert.equal((await call("boss", "POST", `/api/vouchers/${code}/unredeem`, { reason: "x" })).status, 400);
  });

  it("gia hạn mã hết hạn, huỷ mã; mã đã huỷ không gia hạn/dùng được", async () => {
    await db.prepare("UPDATE vouchers SET expires_at = ? WHERE code = ?").run(now() - 1000, code);
    assert.equal((await call("boss", "GET", `/api/vouchers/${code}`)).json.status, "expired");
    assert.equal((await call("cashier", "POST", `/api/vouchers/${code}/redeem`, { billVnd: 300000 })).status, 409);
    assert.equal((await call("boss", "POST", `/api/vouchers/${code}/extend`, { days: 0 })).status, 400);
    const ext = await call("boss", "POST", `/api/vouchers/${code}/extend`, { days: 10 });
    assert.equal(ext.json.status, "issued");
    assert.ok(ext.json.expiresAt > now() + 9 * 86_400_000);
    assert.equal(ext.json.events.at(-1).action, "extended");

    const v2 = (await call("boss", "POST", `/api/conversations/${conv}/vouchers`, { kind: "percent", value: 10, validDays: 7, minSpendVnd: 0 })).json.code as string;
    const vd = await call("boss", "POST", `/api/vouchers/${v2}/void`, { reason: "Cấp nhầm" });
    assert.equal(vd.json.status, "void");
    assert.equal((await call("boss", "POST", `/api/vouchers/${v2}/extend`, { days: 5 })).status, 400);
    assert.equal((await call("boss", "POST", `/api/vouchers/${v2}/void`, {})).status, 400);
    assert.equal((await call("cashier", "POST", `/api/vouchers/${v2}/redeem`, { billVnd: 100000 })).status, 409);
  });

  it("danh sách lọc theo trạng thái/nguồn/ngày, báo cáo, xuất CSV", async () => {
    await call("cashier", "POST", `/api/vouchers/${code}/redeem`, { billVnd: 400000 });
    const all = (await call("boss", "GET", "/api/care/vouchers")).json as { code: string }[];
    assert.equal(all.length, 2);
    assert.equal(((await call("boss", "GET", "/api/care/vouchers?status=void")).json as unknown[]).length, 1);
    assert.equal(((await call("boss", "GET", `/api/care/vouchers?origin=${encodeURIComponent("Cấp tay")}`)).json as unknown[]).length, 2);
    assert.equal(((await call("boss", "GET", "/api/care/vouchers?from=2000-01-01&to=2000-01-02")).json as unknown[]).length, 0);
    assert.equal(((await call("boss", "GET", "/api/care/vouchers?dateField=redeemed&from=2000-01-01")).json as unknown[]).length, 1);
    assert.equal((await call("boss", "GET", "/api/care/vouchers?from=abc")).status, 400);

    const s = (await call("boss", "GET", "/api/care/vouchers/stats")).json;
    assert.equal(s.totals.issued, 1, "mã đã huỷ không tính là đã cấp");
    assert.equal(s.totals.redeemed, 1);
    assert.equal(s.totals.void, 1);
    assert.equal(s.totals.discountVnd, 50000);
    assert.equal(s.totals.redemptionRate, 1);
    assert.deepEqual(s.byStaff, [{ name: "cashier", count: 1, discountVnd: 50000 }]);
    assert.equal(s.byOrigin[0].origin, "Cấp tay");

    const csv = await call("boss", "GET", "/api/care/vouchers/export.csv?status=redeemed");
    assert.equal(csv.status, 200);
    assert.match(String(csv.headers["content-type"]), /text\/csv/);
    assert.ok(csv.body.startsWith("﻿Mã,Khách"));
    assert.ok(csv.body.includes(code));
    assert.equal(csv.body.trim().split("\n").length, 2);
    assert.equal((await call("cashier", "GET", "/api/care/vouchers/export.csv")).status, 403);
  });
});

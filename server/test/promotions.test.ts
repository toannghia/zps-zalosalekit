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
const VN = 7 * 3_600_000;
const day = (offset: number) => new Date(Date.now() + VN + offset * 86_400_000).toISOString().slice(0, 10);

describe("Chương trình khuyến mãi (mã chung)", () => {
  const db = tdb.db;
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), () => {});
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  const conv: Record<string, number> = {};
  let promoId = 0;

  const call = async (who: string | null, method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: { ...(who ? { authorization: `Bearer ${tok[who]}` } : {}), ...headers } });
    let json = null;
    try {
      json = res.body ? JSON.parse(res.body) : null;
    } catch {
      /* CSV */
    }
    return { status: res.statusCode, json, body: res.body };
  };
  const base = { name: "Tết 2027", code: "tet2027", kind: "percent", value: 20, maxDiscountVnd: 100000, minSpendVnd: 200000, startDate: day(-1), endDate: day(10), maxUses: 3, perCustomer: 1 };

  before(async () => {
    app = await buildApp({ db, manager, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json.token;
    const ids: Record<string, number> = {};
    for (const u of ["cashier", "nobody"]) {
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
    await call("boss", "PUT", `/api/staff/${ids.cashier}/access`, {
      accounts: [{ zaloAccountId: accountId, canViewUnassigned: false, canSend: false, canSeePhone: false, canAssign: false, canRedeemVouchers: true }],
    });
    const s = manager.getSession(accountId) as MockSession;
    s.simulateIncoming("u-hoa", "Chào shop", "Đỗ Thị Hoa", 0, "0906000001");
    s.simulateIncoming("u-lan", "Chào shop", "Trần Lan", 0, "0906000002");
    await manager.idle();
    for (const r of (await db.prepare("SELECT id, name FROM conversations WHERE thread_type = 0").all()) as { id: number; name: string }[]) conv[r.name.includes("Hoa") ? "hoa" : "lan"] = r.id;
  });

  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("tạo chương trình: kiểm tra dữ liệu, chuẩn hoá mã, không trùng, chỉ admin", async () => {
    assert.equal((await call("cashier", "POST", "/api/promotions", base)).status, 403);
    assert.equal((await call("boss", "POST", "/api/promotions", { ...base, code: "a b" })).status, 409);
    assert.equal((await call("boss", "POST", "/api/promotions", { ...base, endDate: day(-5) })).status, 409);
    const r = await call("boss", "POST", "/api/promotions", base);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.code, "TET2027");
    assert.equal(r.json.state, "running");
    assert.match(r.json.offer, /tối đa 100\.000/);
    promoId = r.json.id;
    assert.equal((await call("boss", "POST", "/api/promotions", base)).status, 400, "trùng mã");
    const list = await call("boss", "GET", "/api/promotions");
    assert.equal(list.json.length, 1);
  });

  it("quầy: tra mã, tìm khách, ghi lượt dùng có trần giảm & giới hạn mỗi khách", async () => {
    assert.equal((await call("nobody", "GET", "/api/promo-codes/TET2027")).status, 404, "nhân viên không có quyền nào");
    const look = await call("cashier", "GET", "/api/promo-codes/tet2027");
    assert.equal(look.status, 200);
    assert.equal(look.json.stats, undefined, "nhân viên không thấy doanh thu");
    assert.equal(look.json.remaining, 3);
    const found = await call("cashier", "GET", "/api/promo-codes/customers?q=0906000001");
    assert.equal(found.json.length, 1);
    assert.equal(found.json[0].phone, "•••••••001");

    assert.equal((await call("cashier", "POST", "/api/promo-codes/TET2027/redeem", { billVnd: 300000 })).status, 409, "giới hạn mỗi khách → cần chọn khách");
    assert.equal((await call("cashier", "POST", "/api/promo-codes/TET2027/redeem", { billVnd: 100000, conversationId: conv.hoa })).status, 409, "chưa đủ tối thiểu");
    const ok = await call("cashier", "POST", "/api/promo-codes/TET2027/redeem", { billVnd: 1000000, conversationId: conv.hoa, note: "HĐ 12" });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.discountVnd, 100000, "20% của 1tr = 200k nhưng tối đa 100k");
    assert.equal(ok.json.purchaseRecorded, true);
    const again = await call("cashier", "POST", "/api/promo-codes/TET2027/redeem", { billVnd: 300000, conversationId: conv.hoa });
    assert.equal(again.status, 409);
    assert.match(again.json.error, /hết 1 lượt/);

    const today = await call("cashier", "GET", "/api/voucher-redemptions");
    assert.equal(today.json.promos.length, 1);
    assert.equal(today.json.discountVnd, 100000);
  });

  it("tạm dừng, hết lượt, hoàn tác, thống kê, CSV, không xoá khi đã có lượt dùng", async () => {
    await call("boss", "POST", `/api/promotions/${promoId}/status`, { status: "paused" });
    const paused = await call("boss", "POST", "/api/promo-codes/TET2027/redeem", { billVnd: 300000, conversationId: conv.lan });
    assert.equal(paused.status, 409);
    assert.match(paused.json.error, /tạm dừng/);
    await call("boss", "POST", `/api/promotions/${promoId}/status`, { status: "active" });
    // Bỏ giới hạn mỗi khách để dùng khách lẻ; tổng 3 lượt
    const edit = await call("boss", "PATCH", `/api/promotions/${promoId}`, { ...base, perCustomer: null });
    assert.equal(edit.status, 200);
    assert.equal((await call("boss", "PATCH", `/api/promotions/${promoId}`, { ...base, code: "TET2028" })).status, 400, "đã có lượt dùng thì không đổi mã");
    assert.equal((await call("boss", "POST", "/api/promo-codes/TET2027/redeem", { billVnd: 300000, conversationId: conv.lan })).status, 200);
    const anon = await call("boss", "POST", "/api/promo-codes/TET2027/redeem", { billVnd: 250000 });
    assert.equal(anon.status, 200);
    assert.equal(anon.json.discountVnd, 50000);
    const sold = await call("boss", "POST", "/api/promo-codes/TET2027/redeem", { billVnd: 300000 });
    assert.equal(sold.status, 409);
    assert.match(sold.json.error, /hết lượt/);

    const purchasesLan = async () => ((await db.prepare("SELECT COUNT(*) AS n FROM purchases WHERE conversation_id = ?").get(conv.lan)) as { n: number }).n;
    assert.equal(await purchasesLan(), 1);
    const detail = await call("boss", "GET", `/api/promotions/${promoId}`);
    const lanUse = detail.json.uses.find((u: { conversationId: number }) => u.conversationId === conv.lan);
    assert.equal((await call("cashier", "POST", `/api/promotion-uses/${lanUse.id}/revert`, { reason: "nhầm" })).status, 403);
    assert.equal((await call("boss", "POST", `/api/promotion-uses/${lanUse.id}/revert`, { reason: "Nhập nhầm" })).status, 200);
    assert.equal(await purchasesLan(), 0, "xoá lần mua đã ghi");

    const d = (await call("boss", "GET", `/api/promotions/${promoId}`)).json;
    assert.equal(d.state, "running", "hoàn tác trả lại lượt");
    assert.equal(d.report.uses, 2);
    assert.equal(d.report.customers, 1);
    assert.equal(d.report.anonymous, 1);
    assert.equal(d.report.reverted, 1);
    assert.equal(d.report.remaining, 1);
    assert.equal(d.report.discountVnd, 150000);
    assert.equal(d.report.byDay.length, 1);
    assert.equal(d.report.byStaff.length, 2);
    const csv = await call("boss", "GET", `/api/promotions/${promoId}/uses.csv`);
    assert.match(csv.body, /Khách lẻ/);
    assert.match(csv.body, /Đã hoàn tác: Nhập nhầm/);
    assert.equal((await call("boss", "DELETE", `/api/promotions/${promoId}`)).status, 400);

    const fresh = await call("boss", "POST", "/api/promotions", { ...base, code: "THU", startDate: day(3), endDate: day(5) });
    assert.equal(fresh.json.state, "scheduled");
    assert.equal((await call("boss", "POST", "/api/promo-codes/THU/redeem", { billVnd: 300000, conversationId: conv.lan })).status, 409);
    assert.equal((await call("boss", "DELETE", `/api/promotions/${fresh.json.id}`)).status, 200);
  });

  it("webhook POS: mã chung ghi lượt dùng cho khách theo SĐT", async () => {
    await call("boss", "POST", "/api/promotions", { ...base, code: "POS10", kind: "amount", value: 10000, maxDiscountVnd: null, minSpendVnd: 0, maxUses: null, perCustomer: 1 });
    const key = (await call("boss", "POST", "/api/care/integration/token")).json.token as string;
    const orders = [{ ref: "HD-900", phone: "0906000002", amountVnd: 90000, billVnd: 100000, date: day(0), voucherCode: "pos10" }];
    const r = await call(null, "POST", "/api/integrations/purchases", { orders }, { "x-api-key": key });
    assert.equal(r.json.results[0].voucher, "redeemed", JSON.stringify(r.json));
    const second = await call(null, "POST", "/api/integrations/purchases", { orders: [{ ...orders[0], ref: "HD-901" }] }, { "x-api-key": key });
    assert.match(second.json.results[0].voucher, /rejected/);
    const p = (await call("boss", "GET", "/api/promotions")).json.find((x: { code: string }) => x.code === "POS10");
    const d = (await call("boss", "GET", `/api/promotions/${p.id}`)).json;
    assert.equal(d.uses[0].usedBy, "Máy POS");
    assert.equal(d.uses[0].discountVnd, 10000);
  });
});

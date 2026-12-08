import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { CareEngine } from "../src/care/engine.ts";
import { newReferralCode, ReferralService, validateReferral } from "../src/care/referral.ts";
import { buildSegments, DAY, vnDayStart, vnParts } from "../src/care/segments.ts";
import { checkRedeem, describeOffer, expiryFor, fillVoucher, validateSpec, VOUCHER_TOKEN, type VoucherState } from "../src/care/voucher.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now } from "../src/db.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver, MockSession } from "../src/zalo/mockDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();

const SECRET = "test-secret-test-secret-test-secret!!";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const H = 3_600_000;
const vnAt = (base: number, hour: number) => vnDayStart(base) + hour * H;
const isoVn = (t: number) => new Date(t + 7 * H).toISOString().slice(0, 10);

describe("Voucher & giới thiệu – hàm thuần", () => {
  const NOW = Date.UTC(2026, 11, 2, 3, 0);
  const v = (p: Partial<VoucherState> = {}): VoucherState => ({ conversationId: 1, kind: "percent", value: 20, minSpendVnd: 0, status: "issued", expiresAt: NOW + DAY, ...p });

  it("kiểm tra cấu hình ưu đãi và mô tả", () => {
    assert.deepEqual(validateSpec({ kind: "percent", value: 20 }), { kind: "percent", value: 20, validDays: 30, minSpendVnd: 0 });
    assert.throws(() => validateSpec({ kind: "percent", value: 60 }), /1–50%/);
    assert.throws(() => validateSpec({ kind: "amount", value: 500 }), /1\.000/);
    assert.throws(() => validateSpec({ kind: "x", value: 5 }));
    assert.throws(() => validateSpec({ kind: "percent", value: 10, validDays: 400 }), /365/);
    assert.equal(describeOffer({ kind: "percent", value: 20, minSpendVnd: 0 }), "giảm 20%");
    assert.match(describeOffer({ kind: "amount", value: 50000, minSpendVnd: 300000 }), /^giảm 50\.000₫ cho hoá đơn từ 300\.000₫$/);
  });

  it("hạn dùng tính tới cuối ngày giờ VN; điền mã vào tin", () => {
    const exp = expiryFor(NOW, 30);
    assert.equal(vnParts(exp).minutes, 23 * 60 + 59);
    assert.equal(Math.round((exp - NOW) / DAY), 31);
    assert.equal(fillVoucher(`Mã ${VOUCHER_TOKEN}`, "ZPS-ABCDEF", exp), "Mã ZPS-ABCDEF");
  });

  it("dùng mã: tính tiền giảm, chặn mã đã dùng/hết hạn/sai khách/chưa đạt tối thiểu", () => {
    assert.equal(checkRedeem(v(), 1, 500_000, NOW).discountVnd, 100_000);
    assert.equal(checkRedeem(v({ kind: "amount", value: 50_000 }), 1, 30_000, NOW).discountVnd, 30_000, "không giảm quá hoá đơn");
    assert.throws(() => checkRedeem(v({ status: "redeemed" }), 1, 1, NOW), /đã được sử dụng/);
    assert.throws(() => checkRedeem(v({ expiresAt: NOW - 1 }), 1, 1, NOW), /hết hạn/);
    assert.throws(() => checkRedeem(v(), 2, 1, NOW), /không thuộc/);
    assert.throws(() => checkRedeem(v({ minSpendVnd: 300_000 }), 1, 200_000, NOW), /tối thiểu/);
    assert.throws(() => checkRedeem(undefined, 1, 1, NOW), /Không tìm thấy/);
  });

  it("mã giới thiệu và luật giới thiệu", () => {
    assert.match(newReferralCode("Nguyễn Văn Đức"), /^DUC[0-9A-F]{4}$/);
    const ok = { referrerId: 1, referredId: 2, referrerPhone: "0901", referredPhone: "0902", referredHasPurchase: false, referredAlreadyReferred: false, referrerCountThisMonth: 0, maxPerMonth: 5 };
    assert.doesNotThrow(() => validateReferral(ok));
    assert.throws(() => validateReferral({ ...ok, referredId: 1 }), /tự giới thiệu/);
    assert.throws(() => validateReferral({ ...ok, referredPhone: "+84 901" }), /tự giới thiệu/);
    assert.throws(() => validateReferral({ ...ok, referredHasPurchase: true }), /đã từng mua/);
    assert.throws(() => validateReferral({ ...ok, referredAlreadyReferred: true }), /trước đó/);
    assert.throws(() => validateReferral({ ...ok, referrerCountThisMonth: 5 }), /tối đa 5/);
  });

  it("nhóm 'hỏi thăm sau khi mua': 1–3 ngày sau lần mua", () => {
    const conv = (id: number) => ({ id, name: `K${id}`, birthDate: null, optOut: false, lastInboundAt: NOW, lastMessageAt: NOW, lastMessageDir: "in" as const });
    const seg = buildSegments({
      now: NOW,
      conversations: [conv(1), conv(2), conv(3)],
      services: [{ id: 1, name: "Gội đầu", recallDays: null }],
      purchases: [
        { id: 1, conversationId: 1, serviceId: 1, performedAt: NOW - 2 * DAY },
        { id: 2, conversationId: 2, serviceId: 1, performedAt: NOW - 5 * H },
        { id: 3, conversationId: 3, serviceId: 1, performedAt: NOW - 4 * DAY },
      ],
    });
    assert.deepEqual(seg.after_purchase.map((m) => m.conversationId), [1]);
    assert.equal(seg.after_purchase[0]!.vars.dich_vu, "Gội đầu");
  });
});

describe("Voucher, giới thiệu bạn bè, POS – API (mock Zalo)", () => {
  const db = tdb.db;
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), () => {});
  let T = vnAt(Date.now() + 10 * DAY, 10);
  const care = new CareEngine(db, manager, { now: () => T, random: () => 0 });
  const referral = new ReferralService(db, care, () => T);
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  let session: MockSession;
  const conv: Record<string, number> = {};

  const call = async (who: string | null, method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: { ...(who ? { authorization: `Bearer ${tok[who]}` } : {}), ...headers } });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const drainAll = async () => {
    for (let i = 0; i < 10; i++) {
      await care.drain();
      T += 60_000;
    }
    await sleep(80);
  };
  const vouchersOf = async (k: string) => await db.prepare("SELECT * FROM vouchers WHERE conversation_id = ? ORDER BY id").all(conv[k]!) as { code: string; status: string; rule_id: number | null; void_reason: string | null }[];

  before(async () => {
    app = await buildApp({ db, manager, care, referral, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json.token;
    const ids: Record<string, number> = {};
    for (const u of ["sale", "ktv"]) {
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
    session = manager.getSession(st.accountId) as MockSession;
    await call("boss", "PUT", `/api/staff/${ids.sale}/access`, { accounts: [{ zaloAccountId: st.accountId, canViewUnassigned: true, canSend: true, canSeePhone: false, canAssign: false }] });
    for (const [k, name, phone] of [
      ["an", "Nguyễn Văn An", "0902000001"],
      ["binh", "Trần Thị Bình", "0902000002"],
      ["chau", "Lê Minh Châu", "0902000003"],
      ["dung", "Phạm Thu Dung", "0902000004"],
    ] as const) session.simulateIncoming(`t-${k}`, "Chào shop", name, 0, phone);
    await sleep(20);
    await manager.idle();
    for (const r of await db.prepare("SELECT id, thread_id FROM conversations").all() as { id: number; thread_id: string }[]) conv[r.thread_id.replace("t-", "")] = r.id;

    const svc = (await call("boss", "POST", "/api/care/services", { name: "Chăm sóc da", recallDays: 400 })).json.id;
    // An: 2 lần mua, lần cuối 100 ngày trước → "lâu chưa quay lại 90–179" (không phải "mới mua 1 lần")
    for (const d of [250, 100]) assert.equal((await call("boss", "POST", `/api/conversations/${conv.an}/purchases`, { serviceId: svc, date: isoVn(T - d * DAY) })).status, 200);
    // Bình: mua 2 ngày trước → "hỏi thăm sau khi mua"
    await call("boss", "POST", `/api/conversations/${conv.binh}/purchases`, { serviceId: svc, date: isoVn(T - 2 * DAY) });
  });

  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("kịch bản có ưu đãi: bắt buộc {voucher} trong mọi biến thể; ưu đãi sai bị từ chối", async () => {
    const base = { name: "Ngủ đông", segment: "dormant_90", enabled: true };
    assert.equal((await call("boss", "POST", "/api/care/rules", { ...base, variants: ["Chào {ten}"], voucher: { kind: "percent", value: 20 } })).status, 400);
    assert.equal((await call("boss", "POST", "/api/care/rules", { ...base, variants: ["Mã {voucher}"] })).status, 400);
    assert.equal((await call("boss", "POST", "/api/care/rules", { ...base, variants: ["Mã {voucher}"], voucher: { kind: "percent", value: 70 } })).status, 400);
    const pv = await call("boss", "POST", "/api/care/preview", { segment: "dormant_90", variants: ["{ten} ơi, tặng mã {voucher} ({uu_dai}) hạn {han_dung}"], voucher: { kind: "percent", value: 20, validDays: 30 } });
    assert.match(pv.json.members[0].text, /^An ơi, tặng mã ZPS-XXXXXX \(giảm 20%\) hạn \d\d\/\d\d\/\d{4}$/);
    assert.equal(((await db.prepare("SELECT COUNT(*) AS n FROM vouchers").get()) as { n: number }).n, 0, "xem trước không phát mã");
  });

  it("đầu-cuối 'lâu chưa quay lại': mã chỉ được phát khi tin thật sự gửi, tin chờ không lộ mã", async () => {
    const r = await call("boss", "POST", "/api/care/rules", {
      name: "Ngủ đông 90 ngày",
      segment: "dormant_90",
      enabled: true,
      variants: ["{ten} ơi, {so_ngay} ngày rồi chưa gặp! Tặng {ten} mã {voucher} ({uu_dai}), hạn {han_dung}"],
      voucher: { kind: "percent", value: 20, validDays: 30 },
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    T = vnAt(T, 22); // giờ yên lặng: xếp hàng nhưng chưa gửi
    assert.equal((await call("boss", "POST", "/api/care/tick")).json.queued, 1);
    assert.equal((await vouchersOf("an")).length, 0, "chưa gửi thì chưa phát mã");
    const queued = (await call("boss", "GET", "/api/care/sends?status=queued")).json;
    assert.match(queued[0].text, /\[mã ưu đãi\]/);

    T = vnAt(T + DAY, 10);
    await drainAll();
    const vs = await vouchersOf("an");
    assert.equal(vs.length, 1);
    assert.equal(vs[0]!.status, "issued");
    const msg = (await call("boss", "GET", `/api/conversations/${conv.an}/messages`)).json.at(-1);
    assert.equal(msg.auto, true);
    assert.ok(msg.text.includes(vs[0]!.code), msg.text);
    assert.match(msg.text, /giảm 20%/);
    assert.ok(!msg.text.includes("⟦"));
    const send = await db.prepare("SELECT voucher_code, text FROM care_sends WHERE conversation_id = ?").get(conv.an) as { voucher_code: string; text: string };
    assert.equal(send.voucher_code, vs[0]!.code);
  });

  it("gửi lỗi thì huỷ mã vừa phát; lần thử sau phát mã mới", async () => {
    const r = await call("boss", "POST", "/api/care/rules", {
      name: "Cảm ơn sau mua",
      segment: "after_purchase",
      enabled: true,
      variants: ["Cảm ơn {ten} đã dùng {dich_vu}! Lần sau dùng mã {voucher} nhé"],
      voucher: { kind: "amount", value: 30000, validDays: 14 },
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const original = session.sendText.bind(session);
    session.sendText = async () => {
      throw new Error("mạng lỗi");
    };
    await call("boss", "POST", "/api/care/tick");
    T += 60_000;
    await care.drain();
    session.sendText = original;
    assert.deepEqual((await vouchersOf("binh")).map((v) => v.status), ["void"]);
    T += 15 * 60_000;
    await drainAll();
    assert.deepEqual((await vouchersOf("binh")).map((v) => v.status), ["void", "issued"]);
  });

  it("nhân viên tra và dùng mã cho khách mình thấy; mã chỉ dùng 1 lần; người không có quyền không thấy", async () => {
    const code = (await vouchersOf("an"))[0]!.code;
    assert.equal((await call("ktv", "GET", `/api/vouchers/${code}`)).status, 404);
    const look = await call("sale", "GET", `/api/vouchers/${code.toLowerCase()}`);
    assert.equal(look.status, 200);
    assert.equal(look.json.offer, "giảm 20%");
    const red = await call("sale", "POST", `/api/vouchers/${code}/redeem`, { billVnd: 500000 });
    assert.equal(red.status, 200, JSON.stringify(red.json));
    assert.equal(red.json.discountVnd, 100000);
    assert.equal(red.json.status, "redeemed");
    assert.equal((await call("sale", "POST", `/api/vouchers/${code}/redeem`, { billVnd: 500000 })).status, 409);
    const info = (await call("sale", "GET", `/api/conversations/${conv.an}/care`)).json;
    assert.equal(info.purchases[0].amountVnd, 400000, "ghi nhận lần mua sau giảm giá");
    const stats = (await call("boss", "GET", "/api/care/stats")).json;
    const rule = stats.rules.find((r: { name: string }) => r.name === "Ngủ đông 90 ngày");
    assert.equal(rule.vouchersIssued, 1);
    assert.equal(rule.vouchersRedeemed, 1);
    assert.equal(rule.voucherRevenueVnd, 500000);
  });

  it("cấp mã thủ công, huỷ mã, mã hết hạn không dùng được", async () => {
    assert.equal((await call("sale", "POST", `/api/conversations/${conv.dung}/vouchers`, { kind: "percent", value: 10 })).status, 403);
    const m = await call("boss", "POST", `/api/conversations/${conv.dung}/vouchers`, { kind: "percent", value: 10, validDays: 1, note: "Khách VIP" });
    assert.equal(m.status, 200, JSON.stringify(m.json));
    const m2 = (await call("boss", "POST", `/api/conversations/${conv.dung}/vouchers`, { kind: "amount", value: 20000 })).json;
    assert.equal((await call("boss", "POST", `/api/vouchers/${m2.code}/void`, { reason: "Cấp nhầm" })).json.status, "void");
    assert.equal((await call("sale", "POST", `/api/vouchers/${m2.code}/redeem`, { billVnd: 100000 })).status, 409);
    T += 3 * DAY;
    await care.expireVouchers();
    assert.equal((await call("boss", "GET", `/api/vouchers/${m.json.code}`)).json.status, "expired");
    assert.equal((await call("sale", "POST", `/api/vouchers/${m.json.code}/redeem`, { billVnd: 100000 })).status, 409);
  });

  it("giới thiệu bạn bè: bạn mới nhận quà ngay, người giới thiệu nhận quà khi bạn mới mua lần đầu", async () => {
    const code = (await call("sale", "GET", `/api/conversations/${conv.an}/referral`)).json.code as string;
    assert.match(code, /^AN[0-9A-F]{4}$/);
    assert.equal((await call("sale", "POST", `/api/conversations/${conv.chau}/referral`, { code })).status, 409, "chương trình đang tắt");
    assert.equal((await call("sale", "PUT", "/api/care/referral/settings", { enabled: true })).status, 403);
    assert.equal((await call("boss", "PUT", "/api/care/referral/settings", { enabled: true, maxPerMonth: 1 })).status, 200);

    assert.equal((await call("sale", "POST", `/api/conversations/${conv.an}/referral`, { code })).status, 409, "tự giới thiệu");
    assert.equal((await call("sale", "POST", `/api/conversations/${conv.binh}/referral`, { code })).status, 409, "Bình đã mua");
    assert.equal((await call("sale", "POST", `/api/conversations/${conv.chau}/referral`, { code: "SAI123" })).status, 404);
    const ok = await call("sale", "POST", `/api/conversations/${conv.chau}/referral`, { code: code.toLowerCase() });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.referredBy.referrerName, "Nguyễn Văn An");
    assert.equal((await vouchersOf("chau")).length, 1, "voucher chào mừng");
    assert.equal((await call("sale", "POST", `/api/conversations/${conv.chau}/referral`, { code })).status, 409, "không ghi nhận 2 lần");
    assert.equal((await call("sale", "POST", `/api/conversations/${conv.dung}/referral`, { code })).status, 409, "quá 1 lượt/tháng");

    const before = (await vouchersOf("an")).length;
    const bought = await call("sale", "POST", `/api/conversations/${conv.chau}/purchases`, { date: isoVn(Date.now() - DAY) });
    assert.equal(bought.status, 200, JSON.stringify(bought.json));
    assert.equal((await vouchersOf("an")).length, before + 1, "người giới thiệu nhận voucher cảm ơn");
    const info = (await call("sale", "GET", `/api/conversations/${conv.an}/referral`)).json;
    assert.equal(info.referred[0].status, "rewarded");
    // Mua lần 2 không thưởng thêm
    await call("sale", "POST", `/api/conversations/${conv.chau}/purchases`, { date: isoVn(Date.now() - DAY) });
    assert.equal((await vouchersOf("an")).length, before + 1);
  });

  it("webhook POS: cần khoá; tạo lần mua theo SĐT, dùng mã ưu đãi, không trùng khi gửi lại", async () => {
    const orders = [{ ref: "HD-001", phone: "+84 902 000 003", service: "Gội đầu", amountVnd: 300000, date: isoVn(Date.now() - DAY), voucherCode: (await vouchersOf("chau"))[0]!.code }];
    assert.equal((await call(null, "POST", "/api/integrations/purchases", { orders })).status, 401);
    assert.equal((await call("sale", "POST", "/api/care/integration/token")).status, 403);
    const key = (await call("boss", "POST", "/api/care/integration/token")).json.token as string;
    assert.equal((await call(null, "POST", "/api/integrations/purchases", { orders }, { "x-api-key": "zps_sai" })).status, 401);
    const r = await call(null, "POST", "/api/integrations/purchases", { orders: [...orders, { ref: "HD-002", phone: "0999999999", date: "2026-01-01" }, { ref: "HD-003" }] }, { "x-api-key": key });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(r.json.results.map((x: { status: string }) => x.status), ["created", "no_customer", "invalid"]);
    assert.equal(r.json.results[0].voucher, "redeemed");
    assert.equal((await vouchersOf("chau"))[0]!.status, "redeemed");
    const again = await call(null, "POST", "/api/integrations/purchases", { orders }, { "x-api-key": key });
    assert.equal(again.json.results[0].status, "duplicate");
    // Tạo khoá mới thì khoá cũ hết hiệu lực
    await call("boss", "POST", "/api/care/integration/token");
    assert.equal((await call(null, "POST", "/api/integrations/purchases", { orders }, { "x-api-key": key })).status, 401);
  });
});

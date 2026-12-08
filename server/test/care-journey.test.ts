import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { groupConversations } from "../src/care/customers.ts";
import { CareEngine } from "../src/care/engine.ts";
import { ReferralService } from "../src/care/referral.ts";
import { DAY, journeyDue, vnDayStart, type SegConversation } from "../src/care/segments.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now } from "../src/db.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver, MockSession } from "../src/zalo/mockDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();

const SECRET = "test-secret-test-secret-test-secret!!";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const H = 3_600_000;
const isoVn = (t: number) => new Date(t + 7 * H).toISOString().slice(0, 10);

describe("Gộp khách & chuỗi tin – hàm thuần", () => {
  it("gộp hội thoại theo SĐT chuẩn hoá; hội thoại chính là nơi khách nhắn gần nhất", () => {
    const g = groupConversations([
      { id: 1, phone: "0901 111 222", lastInboundAt: 100, lastMessageAt: 100 },
      { id: 2, phone: "+84901111222", lastInboundAt: 200, lastMessageAt: 150 },
      { id: 3, phone: null, lastInboundAt: 300, lastMessageAt: 300 },
      { id: 4, phone: "123", lastInboundAt: 1, lastMessageAt: 1 },
      { id: 5, phone: "84901111222", lastInboundAt: null, lastMessageAt: 900 },
    ]);
    assert.deepEqual(g.groupOf(2), [1, 2, 5]);
    assert.equal(g.anchorOf(5), 1);
    assert.equal(g.primaryOf(1), 2);
    assert.deepEqual(g.groupOf(3), [3]);
    assert.deepEqual(g.groupOf(4), [4], "SĐT quá ngắn không gộp");
    assert.equal(g.groups().length, 3);
  });

  it("chuỗi tin: đúng bước theo mốc ngày, có ân hạn, tính từ lần mua gần nhất", () => {
    const NOW = Date.UTC(2026, 11, 2, 3, 0);
    const c = (id: number, optOut = false): SegConversation => ({ id, name: `Khách K${id}`, birthDate: null, optOut, lastInboundAt: NOW - 50 * DAY, lastMessageAt: null, lastMessageDir: null });
    const due = journeyDue({
      now: NOW,
      steps: [{ day: 1 }, { day: 7 }, { day: 30 }],
      services: [],
      conversations: [1, 2, 3, 4, 5, 6].map((i) => c(i)).concat(c(7, true)),
      purchases: [
        { id: 1, conversationId: 1, serviceId: null, performedAt: NOW - 1 * DAY },
        { id: 2, conversationId: 2, serviceId: null, performedAt: NOW - 5 * DAY }, // giữa bước 1 (hết ân hạn) và bước 2
        { id: 3, conversationId: 3, serviceId: null, performedAt: NOW - 8 * DAY },
        { id: 4, conversationId: 4, serviceId: null, performedAt: NOW - 30 * DAY },
        { id: 5, conversationId: 5, serviceId: null, performedAt: NOW - 40 * DAY },
        { id: 6, conversationId: 6, serviceId: null, performedAt: NOW - 40 * DAY },
        { id: 7, conversationId: 6, serviceId: null, performedAt: NOW - 1 * DAY - H }, // mua lại → chuỗi bắt đầu lại
        { id: 8, conversationId: 7, serviceId: null, performedAt: NOW - 1 * DAY },
      ],
    });
    assert.deepEqual(
      due.map((d) => [d.member.conversationId, d.step, d.member.cycleKey]),
      [
        [1, 0, "p1:s0"],
        [3, 1, "p3:s1"],
        [4, 2, "p4:s2"],
        [6, 0, "p7:s0"],
      ],
    );
  });
});

describe("Gộp khách theo SĐT, chuỗi tin, cảm ơn người giới thiệu – API (mock Zalo)", () => {
  const db = tdb.db;
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), () => {});
  let T = vnDayStart(Date.now() + 10 * DAY) + 10 * H;
  const care = new CareEngine(db, manager, { now: () => T, random: () => 0 });
  const referral = new ReferralService(db, care, () => T);
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  const sess: Record<string, MockSession> = {};
  const acc: Record<string, number> = {};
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
  const sendsOf = async (ids: number[]) =>
    await db.prepare(`SELECT * FROM care_sends WHERE conversation_id IN (${ids.join(",")}) ORDER BY id`).all() as {
      id: number;
      conversation_id: number;
      rule_id: number;
      status: string;
      reason: string | null;
      step: number | null;
      text: string;
      voucher_code: string | null;
    }[];
  const link = async (name: string) => {
    const start = await call("boss", "POST", "/api/zalo-accounts/link");
    let st = start.json;
    for (let i = 0; i < 50 && st.status !== "success"; i++) {
      await sleep(10);
      st = (await call("boss", "GET", `/api/zalo-accounts/link/${start.json.id}`)).json;
    }
    await sleep(5);
    acc[name] = st.accountId;
    sess[name] = manager.getSession(st.accountId) as MockSession;
  };
  /** Khách nhắn tới với thời điểm theo đồng hồ giả lập T. */
  const incoming = async (account: string, thread: string, text: string, name: string, phone: string | null = null) => {
    sess[account]!.simulateIncoming(thread, text, name, 0, phone);
    await sleep(20);
    await manager.idle();
    const id = (await db.prepare("SELECT id FROM conversations WHERE zalo_account_id = ? AND thread_id = ?").get(acc[account]!, thread) as { id: number }).id;
    await db.prepare("UPDATE messages SET ts = ? WHERE id = (SELECT MAX(id) FROM messages WHERE conversation_id = ?)").run(T, id);
    await db.prepare("UPDATE conversations SET last_inbound_at = ?, last_message_at = ? WHERE id = ?").run(T, T, id);
    return id;
  };

  before(async () => {
    app = await buildApp({ db, manager, care, referral, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json.token;
    const saleId = (await call("boss", "POST", "/api/staff", { username: "sale", displayName: "sale", password: "password123" })).json.id;
    tok.sale = (await call(null, "POST", "/api/auth/login", { username: "sale", password: "password123" })).json.token;
    await link("A");
    await link("B");
    // Nhân viên "sale" chỉ được làm trên số A
    await call("boss", "PUT", `/api/staff/${saleId}/access`, { accounts: [{ zaloAccountId: acc.A, canViewUnassigned: true, canSend: true, canSeePhone: false, canAssign: false }] });

    T -= 20 * DAY;
    conv.haA = await incoming("A", "t-ha", "Chào shop", "Vũ Thu Hà", "0903000001");
    T += DAY;
    conv.haB = await incoming("B", "t-ha2", "Shop ơi", "Hà Vũ", "+84 903 000 001"); // cùng khách, nhắn số B gần hơn
    conv.khoa = await incoming("A", "t-khoa", "Chào shop", "Đặng Minh Khoa", "0903000002");
    conv.lan = await incoming("A", "t-lan", "Chào shop", "Ngô Thị Lan", "0903000003");
    T += 19 * DAY;
  });

  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("gộp khách: hai hội thoại cùng SĐT dùng chung lần mua, ngày sinh, từ chối nhận tin", async () => {
    // Lần mua ghi ở hội thoại số B vẫn hiện khi xem hội thoại số A
    await call("boss", "POST", `/api/conversations/${conv.haB}/purchases`, { date: isoVn(T - 2 * DAY), amountVnd: 200000 });
    const info = (await call("sale", "GET", `/api/conversations/${conv.haA}/care`)).json;
    assert.equal(info.purchases.length, 1);
    assert.deepEqual(
      info.linked.map((l: { id: number }) => l.id),
      [conv.haB],
    );

    assert.equal((await call("sale", "PATCH", `/api/conversations/${conv.haA}/care`, { birthDate: "1995-03-08", optOut: true })).status, 200);
    const b = await db.prepare("SELECT birth_date, care_opt_out_at FROM conversations WHERE id = ?").get(conv.haB) as { birth_date: string; care_opt_out_at: number | null };
    assert.equal(b.birth_date, "1995-03-08");
    assert.ok(b.care_opt_out_at, "từ chối ở số A thì số B cũng ngưng");
    await call("sale", "PATCH", `/api/conversations/${conv.haA}/care`, { optOut: false });
    assert.equal((await db.prepare("SELECT care_opt_out_at AS t FROM conversations WHERE id = ?").get(conv.haB) as { t: number | null }).t, null);
  });

  it("gộp khách: chỉ MỘT tin tự động qua hội thoại chính; khách nhắn số kia thì huỷ tin chờ", async () => {
    const seg = (await call("boss", "GET", "/api/care/segments")).json as { key: string; count: number; members: { conversationId: number }[] }[];
    const ap = seg.find((s) => s.key === "after_purchase")!;
    assert.deepEqual(
      ap.members.map((m) => m.conversationId),
      [conv.haB],
      "khách xuất hiện một lần, qua hội thoại số B",
    );
    assert.ok(!seg.some((s) => s.key === "purchase_journey" || s.key === "referral_thanks"), "nhóm theo sự kiện/chuỗi không hiện ở tổng quan");

    // Tin chờ (đang giờ yên lặng) → khách nhắn qua số A → huỷ
    const rule = (await call("boss", "POST", "/api/care/rules", { name: "Hỏi thăm", segment: "after_purchase", variants: ["{ten} ơi, dùng {dich_vu} ổn không ạ?"], enabled: true })).json;
    T = vnDayStart(T) + 22 * H;
    assert.equal(await care.enqueueAll(), 1);
    assert.equal(await care.enqueueAll(), 0, "không xếp trùng");
    await care.drain();
    assert.deepEqual(
      (await sendsOf([conv.haA, conv.haB])).map((s) => [s.conversation_id, s.status, s.reason]),
      [[conv.haB, "queued", "QUIET_HOURS"]],
    );
    await incoming("A", "t-ha", "Mình ổn nha", "Vũ Thu Hà");
    assert.deepEqual(
      (await sendsOf([conv.haA, conv.haB])).map((s) => [s.status, s.reason]),
      [["cancelled", "CUSTOMER_REPLIED"]],
    );
    await call("boss", "DELETE", `/api/care/rules/${rule.id}`);
    T = vnDayStart(T) + DAY + 10 * H;
  });

  it("gộp khách: đơn POS ghi một lần cho khách; mã ưu đãi dùng được từ hội thoại bất kỳ của khách", async () => {
    const key = (await call("boss", "POST", "/api/care/integration/token")).json.token as string;
    const orders = [{ ref: "HD-9", phone: "0903.000.001", service: "Gội đầu", amountVnd: 150000, date: isoVn(T - DAY) }];
    const r = await call(null, "POST", "/api/integrations/purchases", { orders }, { "x-api-key": key });
    assert.equal(r.json.results[0].status, "created");
    assert.equal((await call(null, "POST", "/api/integrations/purchases", { orders }, { "x-api-key": key })).json.results[0].status, "duplicate");
    const rows = await db.prepare(`SELECT conversation_id FROM purchases WHERE source = 'pos'`).all() as { conversation_id: number }[];
    assert.deepEqual(
      rows.map((x) => x.conversation_id),
      [conv.haA],
      "một lần mua, vào hội thoại chính (khách vừa nhắn qua số A ở bài trước)",
    );

    // Mã cấp ở hội thoại số B; nhân viên chỉ có quyền số A vẫn tra & dùng được (cùng khách)
    const v = (await call("boss", "POST", `/api/conversations/${conv.haB}/vouchers`, { kind: "amount", value: 20000 })).json;
    assert.equal((await call("sale", "GET", `/api/conversations/${conv.haA}/care`)).json.vouchers[0].code, v.code);
    assert.equal((await call("sale", "POST", `/api/vouchers/${v.code}/redeem`, { billVnd: 100000 })).json.status, "redeemed");
    // Khách không liên quan thì vẫn không thấy
    const other = (await call("boss", "POST", `/api/conversations/${conv.lan}/vouchers`, { kind: "amount", value: 20000 })).json;
    assert.equal((await call("boss", "POST", `/api/vouchers/${other.code}/void`, {})).status, 200);
  });

  it("chuỗi tin: kiểm tra dữ liệu bước", async () => {
    const base = { name: "Chuỗi", segment: "purchase_journey", enabled: true };
    const step = (day: number, variants = ["Chào {ten}"], voucher?: unknown) => ({ day, variants, voucher });
    assert.equal((await call("boss", "POST", "/api/care/rules", { ...base, steps: [] })).status, 400);
    assert.equal((await call("boss", "POST", "/api/care/rules", { ...base, steps: [step(7), step(7)] })).status, 400, "ngày phải tăng dần");
    assert.equal((await call("boss", "POST", "/api/care/rules", { ...base, steps: [step(1), step(7, ["Chào"], { kind: "percent", value: 10 })] })).status, 400, "thiếu {voucher}");
    assert.equal((await call("boss", "POST", "/api/care/rules", { ...base, steps: [step(1, [""])] })).status, 400);
    assert.equal((await call("boss", "POST", "/api/care/rules", { ...base, kind: "campaign", steps: [step(1)] })).status, 400);
  });

  it("chuỗi tin: gửi D+1 → D+7 (kèm mã) → D+30 bị dừng vì khách đã trả lời", async () => {
    const created = await call("boss", "POST", "/api/care/rules", {
      name: "Chăm sóc sau mua",
      segment: "purchase_journey",
      enabled: true,
      stopOnReply: true,
      steps: [
        { day: 1, variants: ["Cảm ơn {ten} đã ghé ạ"] },
        { day: 7, variants: ["{ten} ơi, tặng mã {voucher} ({uu_dai}) đến {han_dung}"], voucher: { kind: "percent", value: 15, validDays: 14 } },
        { day: 30, variants: ["{ten} ơi, đến lúc quay lại rồi ạ"] },
      ],
    });
    assert.equal(created.status, 200, JSON.stringify(created.json));
    const rule = created.json;
    assert.equal(rule.steps.length, 3);
    // Hà đã nhận tin ở bài trước: tắt nhận để chỉ theo dõi Khoa
    await call("boss", "PATCH", `/api/conversations/${conv.haA}/care`, { optOut: true });

    await call("boss", "POST", `/api/conversations/${conv.khoa}/purchases`, { date: isoVn(T - 2 * DAY) }); // 12:00 hai ngày trước → D+1
    const pv = (await call("boss", "POST", "/api/care/preview", { segment: "purchase_journey", ruleId: rule.id, steps: rule.steps })).json;
    assert.deepEqual(
      pv.members.map((m: { conversationId: number; step: number; text: string }) => [m.conversationId, m.step, m.text]),
      [[conv.khoa, 0, "Cảm ơn Khoa đã ghé ạ"]],
    );

    await care.enqueueAll();
    await drainAll();
    assert.deepEqual(
      (await sendsOf([conv.khoa])).map((s) => [s.step, s.status]),
      [[0, "sent"]],
    );
    await care.enqueueAll();
    assert.equal((await sendsOf([conv.khoa])).length, 1, "mỗi bước một lần");

    T = vnDayStart(T) + 6 * DAY + 10 * H; // D+7
    await care.enqueueAll();
    await drainAll();
    const s1 = (await sendsOf([conv.khoa]))[1]!;
    assert.equal(s1.step, 1);
    assert.equal(s1.status, "sent");
    assert.match(s1.text, /^Khoa ơi, tặng mã ZPS-[A-Z0-9]{6} \(giảm 15%\) đến \d\d\/\d\d\/\d{4}$/);
    assert.equal((await db.prepare("SELECT rule_id FROM vouchers WHERE code = ?").get(s1.voucher_code) as { rule_id: number }).rule_id, rule.id);

    T += H;
    await incoming("A", "t-khoa", "Cảm ơn shop", "Đặng Minh Khoa");
    T = vnDayStart(T) + 23 * DAY + 10 * H; // D+30
    await care.enqueueAll();
    assert.deepEqual(
      (await sendsOf([conv.khoa])).map((s) => [s.step, s.status, s.reason]),
      [
        [0, "sent", null],
        [1, "sent", null],
        [2, "skipped", "JOURNEY_REPLIED"],
      ],
    );
    const st = (await call("boss", "GET", "/api/care/stats")).json.rules.find((r: { ruleId: number }) => r.ruleId === rule.id);
    assert.deepEqual(
      st.steps.map((x: { day: number; sent: number }) => [x.day, x.sent]),
      [
        [1, 1],
        [7, 1],
        [30, 0],
      ],
    );
    await call("boss", "PUT", `/api/care/rules/${rule.id}`, { ...rule, enabled: false });
  });

  it("cảm ơn người giới thiệu: tự nhắn kèm mã quà khi bạn được giới thiệu mua lần đầu", async () => {
    const base = { name: "Cảm ơn", segment: "referral_thanks", enabled: true };
    assert.equal((await call("boss", "POST", "/api/care/rules", { ...base, variants: ["Mã {voucher}"], voucher: { kind: "percent", value: 10 } })).status, 400);
    assert.equal((await call("boss", "POST", "/api/care/rules", { name: "X", segment: "dormant_90", variants: ["Chào {ban}"] })).status, 400, "{ban} chỉ dùng cho tin cảm ơn");
    const rule = await call("boss", "POST", "/api/care/rules", {
      ...base,
      variants: ["Cảm ơn {ten} đã giới thiệu {ban} ạ! Shop tặng {ten} mã {voucher} ({uu_dai}), dùng đến {han_dung}."],
    });
    assert.equal(rule.status, 200, JSON.stringify(rule.json));
    assert.equal(await care.runRule(rule.json.id), 0, "không quét theo nhóm");

    await call("boss", "PUT", "/api/care/referral/settings", { enabled: true });
    // Hà có 2 hội thoại: dùng chung một mã giới thiệu
    const codeA = (await call("boss", "GET", `/api/conversations/${conv.haA}/referral`)).json.code;
    assert.equal((await call("boss", "GET", `/api/conversations/${conv.haB}/referral`)).json.code, codeA);

    const code = (await call("sale", "GET", `/api/conversations/${conv.khoa}/referral`)).json.code;
    assert.equal((await call("sale", "POST", `/api/conversations/${conv.lan}/referral`, { code })).status, 200);
    await call("sale", "POST", `/api/conversations/${conv.lan}/purchases`, { date: isoVn(Date.now() - DAY) }); // so với giờ thật: lần mua đã xảy ra
    const thanks = (await sendsOf([conv.khoa])).filter((s) => s.rule_id === rule.json.id);
    assert.equal(thanks.length, 1);
    const reward = await db.prepare("SELECT reward_voucher_code AS c FROM referrals").get() as { c: string };
    assert.match(thanks[0]!.text, new RegExp(`^Cảm ơn Khoa đã giới thiệu Ngô Thị Lan ạ! Shop tặng Khoa mã ${reward.c} \\(giảm 50\\.000₫\\), dùng đến \\d\\d/\\d\\d/\\d{4}\\.$`));
    await drainAll();
    assert.equal((await sendsOf([conv.khoa])).find((s) => s.id === thanks[0]!.id)!.status, "sent");

    // Tắt kịch bản cảm ơn → vẫn thưởng mã nhưng không nhắn
    await call("boss", "PUT", `/api/care/rules/${rule.json.id}`, { ...rule.json, enabled: false });
    const n = (await sendsOf([conv.khoa])).length;
    const dung = await incoming("A", "t-dung", "Chào", "Phạm Dung", "0903000004");
    await call("boss", "PUT", "/api/care/referral/settings", { maxPerMonth: 5 });
    assert.equal((await call("sale", "POST", `/api/conversations/${dung}/referral`, { code })).status, 200);
    await call("sale", "POST", `/api/conversations/${dung}/purchases`, { date: isoVn(Date.now() - DAY) }); // so với giờ thật: lần mua đã xảy ra
    assert.equal((await sendsOf([conv.khoa])).length, n);
    assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM referrals WHERE status = 'rewarded'").get() as { n: number }).n, 2);
  });
});

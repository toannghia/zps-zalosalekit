import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { CareEngine } from "../src/care/engine.ts";
import { decide, DEFAULT_SETTINGS, inQuietHours, nextQuietEnd, type GuardInput } from "../src/care/guard.ts";
import { isOptOutMessage, renderText } from "../src/care/render.ts";
import { buildSegments, DAY, vnDayStart, vnParts } from "../src/care/segments.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now } from "../src/db.ts";
import { parseDate } from "../src/routes/care.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver, MockSession } from "../src/zalo/mockDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();

const SECRET = "test-secret-test-secret-test-secret!!";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const H = 3_600_000;
/** 10:00 giờ VN của ngày cách hôm nay `days` ngày. */
const vnAt = (base: number, hour: number, min = 0) => vnDayStart(base) + hour * H + min * 60_000;
const isoVn = (t: number) => new Date(t + 7 * H).toISOString().slice(0, 10);

describe("Chăm sóc tự động – hàm thuần", () => {
  const NOW = Date.UTC(2026, 11, 2, 3, 0); // 10:00 02/12/2026 giờ VN
  const conv = (id: number, extra: Partial<Parameters<typeof buildSegments>[0]["conversations"][0]> = {}) => ({
    id,
    name: `Nguyễn Văn K${id}`,
    birthDate: null,
    optOut: false,
    lastInboundAt: NOW - 200 * DAY,
    lastMessageAt: NOW - 200 * DAY,
    lastMessageDir: "out" as const,
    ...extra,
  });

  it("phân nhóm theo mốc ngày (89/90/179/180), chu kỳ dịch vụ, sinh nhật", () => {
    const seg = buildSegments({
      now: NOW,
      conversations: [conv(1), conv(2), conv(3), conv(4), conv(5, { birthDate: "1990-12-02" }), conv(6, { optOut: true, birthDate: "1990-12-02" })],
      services: [{ id: 1, name: "Cạo vôi", recallDays: 60 }],
      purchases: [
        { id: 11, conversationId: 1, serviceId: null, performedAt: NOW - 89 * DAY },
        { id: 12, conversationId: 2, serviceId: null, performedAt: NOW - 90 * DAY },
        { id: 13, conversationId: 3, serviceId: null, performedAt: NOW - 180 * DAY },
        { id: 14, conversationId: 4, serviceId: 1, performedAt: NOW - 57 * DAY },
        { id: 15, conversationId: 4, serviceId: 1, performedAt: NOW - 300 * DAY },
      ],
    });
    assert.deepEqual(seg.dormant_90.map((m) => m.conversationId), [2]);
    assert.deepEqual(seg.dormant_180.map((m) => m.conversationId), [3]);
    assert.deepEqual(seg.recall_due.map((m) => m.conversationId), [4], "57 ≥ 60 − 3");
    assert.equal(seg.recall_due[0]!.vars.dich_vu, "Cạo vôi");
    assert.deepEqual(seg.never_returned.map((m) => m.conversationId), [1, 2], "mua 1 lần, 30–179 ngày");
    assert.deepEqual(seg.birthday_today.map((m) => m.conversationId), [5], "khách đã từ chối nhận tin bị loại");
    assert.equal(seg.birthday_today[0]!.cycleKey, "y2026");
  });

  it("khách đã có lần hẹn trong tương lai thì không mời quay lại", () => {
    const seg = buildSegments({
      now: NOW,
      conversations: [conv(1)],
      services: [],
      purchases: [
        { id: 1, conversationId: 1, serviceId: null, performedAt: NOW - 120 * DAY },
        { id: 2, conversationId: 1, serviceId: null, performedAt: NOW + 2 * DAY },
      ],
    });
    assert.equal(seg.dormant_90.length, 0);
  });

  it("nhóm 'đã hỏi nhưng chưa chốt': im lặng 3–14 ngày, tin cuối là của shop", () => {
    const seg = buildSegments({
      now: NOW,
      services: [],
      purchases: [],
      conversations: [
        conv(1, { lastMessageAt: NOW - 5 * DAY, lastInboundAt: NOW - 6 * DAY }),
        conv(2, { lastMessageAt: NOW - 5 * DAY, lastMessageDir: "in" }),
        conv(3, { lastMessageAt: NOW - 20 * DAY }),
        conv(4, { lastMessageAt: NOW - 1 * DAY }),
      ],
    });
    assert.deepEqual(seg.no_reply_since.map((m) => m.conversationId), [1]);
  });

  it("giờ yên lặng qua nửa đêm, theo giờ VN", () => {
    assert.equal(inQuietHours(vnAt(NOW, 21), "20:00", "08:30"), true);
    assert.equal(inQuietHours(vnAt(NOW, 7), "20:00", "08:30"), true);
    assert.equal(inQuietHours(vnAt(NOW, 8, 30), "20:00", "08:30"), false);
    assert.equal(inQuietHours(vnAt(NOW, 12), "20:00", "08:30"), false);
    assert.equal(nextQuietEnd(vnAt(NOW, 21), "08:30"), vnAt(NOW, 8, 30) + DAY);
    assert.equal(vnParts(nextQuietEnd(vnAt(NOW, 6), "08:30")).d, vnParts(NOW).d);
  });

  it("bộ quyết định gửi: đủ các lý do chặn/hoãn", () => {
    const base: GuardInput = {
      now: vnAt(NOW, 10),
      settings: DEFAULT_SETTINGS,
      createdAt: vnAt(NOW, 9),
      optOut: false,
      isGroup: false,
      hasPriorInbound: true,
      lastHumanMessageAt: NOW - 10 * DAY,
      autoSentAt: [],
      accountConnected: true,
      accountPaused: false,
      accountSentToday: 0,
      accountNextAllowedAt: 0,
    };
    const r = (p: Partial<GuardInput>) => {
      const d = decide({ ...base, ...p });
      return d.action === "send" ? "send" : d.reason;
    };
    assert.equal(r({}), "send");
    assert.equal(r({ optOut: true }), "OPT_OUT");
    assert.equal(r({ isGroup: true }), "GROUP");
    assert.equal(r({ hasPriorInbound: false }), "NO_PRIOR_CHAT");
    assert.equal(r({ createdAt: base.now - 80 * H }), "EXPIRED");
    assert.equal(r({ now: vnAt(NOW, 22) }), "QUIET_HOURS");
    assert.equal(r({ lastHumanMessageAt: base.now - 2 * H }), "RECENT_CHAT");
    assert.equal(r({ autoSentAt: [base.now - 2 * DAY, base.now - 3 * DAY] }), "FREQUENCY_CAP");
    assert.equal(r({ autoSentAt: [base.now - 2 * H] }), "MIN_INTERVAL");
    assert.equal(r({ accountConnected: false }), "ACCOUNT_OFFLINE");
    assert.equal(r({ accountPaused: true }), "ACCOUNT_PAUSED");
    assert.equal(r({ accountSentToday: 40 }), "ACCOUNT_DAILY_CAP");
    assert.equal(r({ accountNextAllowedAt: base.now + 30_000 }), "ACCOUNT_PACING");
    assert.equal(r({ settings: { ...DEFAULT_SETTINGS, enabled: false } }), "DISABLED");
  });

  it("điền nội dung, thiếu biến thì không gửi; nhận diện lời từ chối", () => {
    assert.equal(renderText("Chào {ten}, đã {so_ngay} ngày rồi", { ten: "An", so_ngay: "90" }), "Chào An, đã 90 ngày rồi");
    assert.equal(renderText("Chào {ten}, {dich_vu}", { ten: "An" }), null);
    const kw = DEFAULT_SETTINGS.optOutKeywords;
    assert.equal(isOptOutMessage("DỪNG", kw), true);
    assert.equal(isOptOutMessage("hủy!", kw), true);
    assert.equal(isOptOutMessage("Không nhận tin", kw), true);
    assert.equal(isOptOutMessage("huỷ lịch mai giúp em", kw), false, "chỉ khớp nguyên câu");
  });

  it("đọc ngày YYYY-MM-DD và DD/MM/YYYY, từ chối ngày sai", () => {
    assert.equal(isoVn(parseDate("2026-02-28")!), "2026-02-28");
    assert.equal(isoVn(parseDate("05/01/2026")!), "2026-01-05");
    assert.equal(parseDate("2026-02-30"), null);
    assert.equal(parseDate("abc"), null);
  });
});

describe("Chăm sóc tự động – API + gửi qua Zalo (mock)", () => {
  const db = tdb.db;
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), () => {});
  // Đồng hồ giả: 10 ngày sau, 10:00 sáng giờ VN (tin khách thật nhắn "bây giờ" nên không bị coi là đang trò chuyện)
  let T = vnAt(Date.now() + 10 * DAY, 10);
  const care = new CareEngine(db, manager, { now: () => T, random: () => 0 });
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  let accountId = 0;
  let session: MockSession;
  const conv: Record<string, number> = {};

  const call = async (who: string | null, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: who ? { authorization: `Bearer ${tok[who]}` } : {} });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const sends = async () =>
    await db.prepare("SELECT s.*, c.thread_id FROM care_sends s JOIN conversations c ON c.id = s.conversation_id ORDER BY s.id").all() as {
      id: number;
      thread_id: string;
      segment: string;
      status: string;
      reason: string | null;
      text: string;
      scheduled_at: number;
    }[];
  const drainAll = async () => {
    for (let i = 0; i < 20; i++) {
      await care.drain();
      T += 60_000; // nhịp tối thiểu 45 giây
    }
    await sleep(80); // chờ "tiếng vọng" của mock
  };

  before(async () => {
    app = await buildApp({ db, manager, care, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json.token;
    const st = await call("boss", "POST", "/api/staff", { username: "sale", displayName: "Lan Sale", password: "password123" });
    tok.sale = (await call(null, "POST", "/api/auth/login", { username: "sale", password: "password123" })).json.token;

    const start = await call("boss", "POST", "/api/zalo-accounts/link");
    let state = start.json;
    for (let i = 0; i < 50 && state.status !== "success"; i++) {
      await sleep(10);
      state = (await call("boss", "GET", `/api/zalo-accounts/link/${start.json.id}`)).json;
    }
    accountId = state.accountId;
    await sleep(5);
    session = manager.getSession(accountId) as MockSession;
    await call("boss", "PUT", `/api/staff/${st.json.id}/access`, { accounts: [{ zaloAccountId: accountId, canViewUnassigned: true, canSend: true, canSeePhone: false, canAssign: false }] });

    for (const [k, name, phone] of [
      ["an", "Nguyễn Văn An", "0901000001"],
      ["binh", "Trần Thị Bình", "0901000002"],
      ["chau", "Lê Minh Châu", "0901000003"],
      ["dung", "Phạm Thu Dung", "0901000004"],
    ] as const) {
      session.simulateIncoming(`t-${k}`, "Chào shop", name, 0, phone);
      await manager.idle();
    }
    session.simulateIncoming("g-1", "Nhóm chat", "Nhóm khách VIP", 1);
    await manager.idle();
    await sleep(20);
    for (const r of await db.prepare("SELECT id, thread_id FROM conversations").all() as { id: number; thread_id: string }[]) conv[r.thread_id.replace("t-", "")] = r.id;
  });

  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("nhân viên không vào được màn quản trị chăm sóc, nhưng ghi nhận được lần mua cho khách mình thấy", async () => {
    assert.equal((await call("sale", "GET", "/api/care/rules")).status, 403);
    assert.equal((await call("sale", "POST", "/api/care/tick")).status, 403);
    const svc = await call("boss", "POST", "/api/care/services", { name: "Gội đầu dưỡng sinh", recallDays: 30 });
    assert.equal(svc.status, 200);
    const r = await call("sale", "POST", `/api/conversations/${conv.an}/purchases`, { serviceId: svc.json.id, date: isoVn(T - 35 * DAY), amountVnd: 250000 });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.purchases.length, 1);
    assert.equal((await call("sale", "POST", `/api/conversations/${conv["g-1"]}/purchases`, { date: isoVn(T) })).status, 400, "không ghi cho nhóm");
  });

  it("import CSV lần mua theo SĐT, tự tạo dịch vụ mới, báo dòng lỗi", async () => {
    const csv = ["sdt,dich_vu,ngay,so_tien", `0901000002,Massage cổ vai gáy,${isoVn(T - 100 * DAY)},300000`, "0999999999,Massage,01/01/2026,1", "0901000003,Massage,sai-ngay,1"].join("\n");
    const r = await call("boss", "POST", "/api/care/purchases/import", { csv });
    assert.equal(r.status, 200);
    assert.equal(r.json.imported, 1);
    assert.equal(r.json.errorCount, 2);
    // import lại không bị trùng
    assert.equal((await call("boss", "POST", "/api/care/purchases/import", { csv })).json.imported, 0);
    assert.equal((await call("boss", "PATCH", `/api/conversations/${conv.chau}/care`, { birthDate: `1995-${isoVn(T).slice(5)}` })).status, 200);
  });

  it("phân nhóm và xem trước kịch bản (không gửi gì)", async () => {
    const segs = (await call("boss", "GET", "/api/care/segments")).json as { key: string; count: number }[];
    const count = (k: string) => segs.find((s) => s.key === k)!.count;
    assert.equal(count("recall_due"), 1);
    assert.equal(count("birthday_today"), 1);
    assert.equal(count("never_returned"), 2, "An và Bình đều mới mua 1 lần");
    assert.equal(count("dormant_90"), 1);

    const pv = await call("boss", "POST", "/api/care/preview", { segment: "recall_due", variants: ["Chào {ten}, đã {so_ngay} ngày từ lần {dich_vu} rồi ạ"] });
    assert.equal(pv.json.willSend, 1);
    assert.match(pv.json.members[0].text, /^Chào An, đã 3[45] ngày từ lần Gội đầu dưỡng sinh rồi ạ$/);
    assert.equal((await sends()).length, 0);
  });

  it("chạy tự động: mỗi khách 1 tin theo nhóm ưu tiên, gửi giãn nhịp, không gửi trùng", async () => {
    const mk = (name: string, segment: string, variants: string[]) => call("boss", "POST", "/api/care/rules", { name, segment, variants, enabled: true });
    assert.equal((await mk("Nhắc quay lại theo chu kỳ", "recall_due", ["Chào {ten}, đến hạn {dich_vu} rồi ạ"])).status, 200);
    assert.equal((await mk("Sinh nhật", "birthday_today", ["Chúc mừng sinh nhật {ten}!"])).status, 200);
    assert.equal((await mk("Mới mua 1 lần", "never_returned", ["{ten} ơi, lâu rồi chưa gặp ạ"])).status, 200);
    assert.equal((await mk("Ngủ đông 90", "dormant_90", ["{ten} ơi, shop nhớ bạn"])).status, 200);
    assert.equal((await call("boss", "POST", "/api/care/rules", { name: "x", segment: "khong-co", variants: ["a"] })).status, 400);

    const tick = await call("boss", "POST", "/api/care/tick");
    assert.equal(tick.json.queued, 3, "An (chu kỳ), Châu (sinh nhật), Bình (mới mua 1 lần — ưu tiên hơn ngủ đông)");
    assert.equal(tick.json.sent, 1, "cùng một số Zalo: chỉ gửi 1 tin rồi giãn nhịp");
    const byThread = Object.fromEntries((await sends()).map((s) => [s.thread_id, s]));
    assert.equal(byThread["t-binh"]!.segment, "never_returned");
    assert.equal(byThread["t-dung"], undefined, "Dung chưa mua, chưa có ngày sinh");

    await drainAll();
    assert.deepEqual((await sends()).map((s) => s.status), ["sent", "sent", "sent"]);
    const autoMsgs = await db.prepare("SELECT COUNT(*) AS n FROM messages WHERE care_send_id IS NOT NULL").get() as { n: number };
    assert.equal(autoMsgs.n, 3, "tiếng vọng của Zalo không tạo tin trùng");
    const msgs = (await call("boss", "GET", `/api/conversations/${conv.an}/messages`)).json as { auto: boolean; text: string }[];
    assert.equal(msgs.at(-1)!.auto, true);
    assert.equal(msgs.at(-1)!.text, "Chào An, đến hạn Gội đầu dưỡng sinh rồi ạ");

    // Quét lại (cùng chu kỳ) không gửi thêm
    assert.equal((await call("boss", "POST", "/api/care/tick")).json.queued, 0);
  });

  it("giờ yên lặng: hoãn tới sáng; khách nhắn 'dừng' thì huỷ và ngưng hẳn", async () => {
    await call("boss", "PATCH", `/api/conversations/${conv.dung}/care`, { birthDate: `1990-${isoVn(T).slice(5)}` });
    T = vnAt(T, 21, 30);
    await call("boss", "POST", "/api/care/tick");
    const s = (await sends()).find((x) => x.thread_id === "t-dung")!;
    assert.equal(s.status, "queued");
    assert.equal(s.reason, "QUIET_HOURS");
    assert.equal(s.scheduled_at, vnAt(T, 8, 30) + DAY);

    session.simulateIncoming("t-dung", "Dừng", "Phạm Thu Dung");

    await manager.idle();
    await sleep(10);
    const after = (await sends()).find((x) => x.thread_id === "t-dung")!;
    assert.equal(after.status, "cancelled");
    assert.equal(after.reason, "CUSTOMER_REPLIED");
    const info = (await call("boss", "GET", `/api/conversations/${conv.dung}/care`)).json;
    assert.equal(info.optOut, true);
    const segs = (await call("boss", "GET", "/api/care/segments")).json as { key: string; members: { conversationId: number }[] }[];
    assert.ok(!segs.find((x) => x.key === "birthday_today")!.members.some((m) => m.conversationId === conv.dung));
  });

  it("Zalo báo lỗi 3 lần liên tiếp: tin bị đánh dấu lỗi và số Zalo tự tạm dừng gửi tự động", async () => {
    await call("boss", "PATCH", `/api/conversations/${conv.dung}/care`, { optOut: false });
    T = vnAt(T + 3 * DAY, 10); // qua khỏi 48 giờ "đang trò chuyện" kể từ tin "Dừng"
    await call("boss", "POST", `/api/conversations/${conv.dung}/purchases`, { date: isoVn(T - 40 * DAY) });
    const original = session.sendText.bind(session);
    session.sendText = async () => {
      throw new Error("Zalo từ chối");
    };
    try {
      await call("boss", "POST", "/api/care/tick");
      for (let i = 0; i < 3; i++) {
        T += 40 * 60_000;
        await care.drain();
      }
    } finally {
      session.sendText = original;
    }
    const s = (await sends()).find((x) => x.thread_id === "t-dung" && x.segment === "never_returned")!;
    assert.equal(s.status, "failed");
    assert.equal(s.reason, "SEND_ERROR");
    const st = (await call("boss", "GET", "/api/care/settings")).json;
    assert.ok(st.paused[String(accountId)], "số Zalo bị tạm dừng");
    assert.equal((await call("boss", "POST", `/api/care/accounts/${accountId}/resume`)).json.paused[String(accountId)], undefined);
  });

  it("thống kê hiệu quả: tỉ lệ phản hồi và quay lại mua", async () => {
    const sentAt = (await db.prepare("SELECT sent_at FROM care_sends WHERE segment = 'recall_due'").get() as { sent_at: number }).sent_at;
    session.simulateIncoming("t-an", "Dạ mai em qua nhé", "Nguyễn Văn An");
    await manager.idle();
    await sleep(10);
    await db.prepare("UPDATE messages SET ts = ? WHERE text = 'Dạ mai em qua nhé'").run(sentAt + H);
    await db.prepare("INSERT INTO purchases (conversation_id, performed_at, source, created_at) VALUES (?, ?, 'manual', ?)").run(conv.an, sentAt + 2 * DAY, now());
    const stats = (await call("boss", "GET", "/api/care/stats")).json;
    const recall = stats.rules.find((r: { segment: string }) => r.segment === "recall_due");
    assert.equal(recall.sent, 1);
    assert.equal(recall.replied, 1);
    assert.equal(recall.returned, 1);
    assert.equal(recall.returnRatePct, 100);
  });

  it("vừa nhận tin tự động thì kịch bản khác phải chờ hết thời gian nghỉ; tắt kịch bản thì tin đang chờ bị huỷ", async () => {
    const rules = (await call("boss", "GET", "/api/care/rules")).json as { id: number; segment: string; name: string; variants: string[] }[];
    const dormant = rules.find((r) => r.segment === "dormant_90")!;
    const pv = await call("boss", "POST", "/api/care/preview", { segment: "dormant_90", variants: dormant.variants });
    assert.equal(pv.json.members.find((m: { name: string }) => m.name === "Trần Thị Bình").blocked, "COOLDOWN");
    assert.equal((await call("boss", "POST", `/api/care/rules/${dormant.id}/run`)).json.queued, 0);

    T = vnAt(T + 31 * DAY, 22); // giờ yên lặng: tin được xếp nhưng hoãn tới sáng
    const run = await call("boss", "POST", `/api/care/rules/${dormant.id}/run`);
    assert.equal(run.json.queued, 1, "Bình: hết 30 ngày nghỉ, giờ thuộc nhóm ngủ đông");
    // /run gửi ngay ở nền: chờ lượt gửi đó hoãn tin vì giờ yên lặng
    for (let i = 0; i < 100 && !(await sends()).find((x) => x.segment === "dormant_90")!.reason; i++) await sleep(10);
    assert.equal((await sends()).find((x) => x.segment === "dormant_90")!.reason, "QUIET_HOURS");
    await call("boss", "PUT", `/api/care/rules/${dormant.id}`, { ...dormant, enabled: false });
    T = vnAt(T + DAY, 9);
    await care.drain();
    const s = (await sends()).find((x) => x.segment === "dormant_90")!;
    assert.equal(s.status, "cancelled");
    assert.equal(s.reason, "RULE_DISABLED");
  });
});

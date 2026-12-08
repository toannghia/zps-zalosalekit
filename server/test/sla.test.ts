import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now } from "../src/db.ts";
import { businessMs, SlaService } from "../src/sla/service.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver, MockSession } from "../src/zalo/mockDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();

const SECRET = "test-secret-test-secret-test-secret!!";
const MIN = 60_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Mốc giờ Việt Nam: vn("2026-12-07 20:55") */
const vn = (s: string) => Date.parse(`${s.replace(" ", "T")}:00+07:00`);

describe("businessMs – chỉ tính giờ làm việc", () => {
  const s = { workStart: "08:00", workEnd: "21:00", workDays: [0, 1, 2, 3, 4, 5, 6] };
  it("tin tới lúc 20:55, trả lời 8:05 sáng hôm sau → 10 phút", () => {
    assert.equal(businessMs(vn("2026-12-07 20:55"), vn("2026-12-08 08:05"), s), 10 * MIN);
  });
  it("tin tới ngoài giờ, trả lời trước giờ mở cửa → 0", () => {
    assert.equal(businessMs(vn("2026-12-07 22:00"), vn("2026-12-08 07:30"), s), 0);
  });
  it("bỏ qua ngày nghỉ (Chủ nhật)", () => {
    // 2026-12-05 là Thứ bảy, 2026-12-06 là Chủ nhật
    const noSunday = { ...s, workDays: [1, 2, 3, 4, 5, 6] };
    assert.equal(businessMs(vn("2026-12-05 20:50"), vn("2026-12-07 08:10"), noSunday), 20 * MIN);
    assert.equal(businessMs(vn("2026-12-05 20:50"), vn("2026-12-07 08:10"), s), 20 * MIN + 13 * 60 * MIN);
  });
  it("trong giờ: đúng bằng chênh lệch", () => {
    assert.equal(businessMs(vn("2026-12-07 10:00"), vn("2026-12-07 10:07"), s), 7 * MIN);
  });
});

describe("Thời gian phản hồi & nhắc nhở nhân viên – API (mock Zalo)", () => {
  const db = tdb.db;
  const sent: { uid: number; event: string; payload: { conversationId?: number; kind?: string } }[] = [];
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), (uid, event, payload) =>
    sent.push({ uid, event, payload: payload as { conversationId?: number } }),
  );
  let T = Date.now();
  const sla = new SlaService(db, manager, { now: () => T });
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  const ids: Record<string, number> = {};
  let session: MockSession;
  let accountId = 0;
  const conv: Record<string, number> = {};

  const call = async (who: string | null, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: who ? { authorization: `Bearer ${tok[who]}` } : {} });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const wait = async (c: number) =>
    await db.prepare("SELECT * FROM reply_waits WHERE conversation_id = ? ORDER BY id DESC LIMIT 1").get(c) as {
      id: number;
      status: string;
      level: number;
      in_count: number;
      answered_by: number | null;
      answered_via: string | null;
      business_ms: number | null;
      started_at: number;
    };
  const alertsOf = (who: string) => sent.filter((x) => x.uid === ids[who] && x.event === "sla:alert");
  const customer = async (key: string, name: string) => {
    session.simulateIncoming(`u-${key}`, "Shop ơi cho mình hỏi", name, 0, null);
    await manager.idle();
    await sleep(15);
    conv[key] = (await db.prepare("SELECT id FROM conversations WHERE thread_id = ?").get(`u-${key}`) as { id: number }).id;
  };
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

  before(async () => {
    app = await buildApp({ db, manager, sla, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json.token;
    ids.boss = 1;
    for (const u of ["sale", "duty", "viewer"]) {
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
    session = manager.getSession(accountId) as MockSession;
    const access = (unassigned: boolean, send: boolean) => ({
      accounts: [{ zaloAccountId: accountId, canViewUnassigned: unassigned, canSend: send, canSeePhone: false, canAssign: false }],
    });
    await call("boss", "PUT", `/api/staff/${ids.sale}/access`, access(false, true));
    await call("boss", "PUT", `/api/staff/${ids.duty}/access`, access(true, true));
    await call("boss", "PUT", `/api/staff/${ids.viewer}/access`, access(true, false));
    // Test chạy giờ nào cũng được: tính cả ngày
    assert.equal((await call("boss", "PUT", "/api/sla/settings", { workStart: "00:00", workEnd: "24:00" })).status, 200);
  });

  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("cài đặt: chỉ admin; kiểm tra mốc phút và giờ làm việc", async () => {
    assert.equal((await call("sale", "PUT", "/api/sla/settings", { warnAfterMin: 3 })).status, 403);
    assert.equal((await call("boss", "PUT", "/api/sla/settings", { warnAfterMin: 20 })).status, 400, "mốc báo quản lý phải lớn hơn");
    assert.equal((await call("boss", "PUT", "/api/sla/settings", { workStart: "25:00" })).status, 400);
    assert.equal((await call("boss", "PUT", "/api/sla/settings", { workDays: [] })).status, 400);
    const s = (await call("boss", "GET", "/api/sla/settings")).json;
    assert.equal(s.warnAfterMin, 5);
    assert.equal(s.escalateAfterMin, 15);
    assert.equal(s.workEnd, "24:00");
  });

  it("khách nhắn nhiều tin → một lượt chờ; hội thoại hiện 'đang chờ từ'", async () => {
    await customer("an", "Khách An");
    session.simulateIncoming("u-an", "Còn đó không shop?", "Khách An");
    await manager.idle();
    await sleep(15);
    const w = await wait(conv.an!);
    assert.equal(w.status, "open");
    assert.equal(w.in_count, 2);
    const c = (await call("boss", "GET", `/api/conversations/${conv.an}`)).json;
    assert.equal(c.waitingSince, w.started_at);
  });

  it("chưa ai phụ trách: quá 5 phút nhắc người trực (không nhắc người chỉ xem / sale khác)", async () => {
    T = (await wait(conv.an!)).started_at + 4 * MIN;
    assert.equal(await sla.tick(), 0);
    T = (await wait(conv.an!)).started_at + 6 * MIN;
    assert.equal(await sla.tick(), 1);
    assert.equal(alertsOf("duty").length, 1);
    assert.equal(alertsOf("duty")[0]!.payload.kind, "warn");
    assert.equal(alertsOf("viewer").length + alertsOf("sale").length + alertsOf("boss").length, 0);
    assert.equal(await sla.tick(), 0, "không nhắc lại");
    const a = (await call("duty", "GET", "/api/alerts")).json;
    assert.equal(a.unread, 1);
    assert.equal(a.items[0].conversationName, "Khách An");
    assert.ok(a.items[0].waitedMs >= 6 * MIN);
  });

  it("có người phụ trách: nhắc người đó; quá 15 phút báo admin; trả lời thì xoá nhắc", async () => {
    await customer("binh", "Khách Bình");
    assert.equal((await call("boss", "PUT", `/api/conversations/${conv.binh}/assignees/${ids.sale}`)).status, 200);
    const t0 = (await wait(conv.binh!)).started_at;
    T = t0 + 6 * MIN;
    await sla.tick();
    assert.equal(alertsOf("sale").length, 1);
    assert.equal(alertsOf("duty").length, 1, "người trực không bị nhắc khách đã có người phụ trách");
    T = t0 + 16 * MIN;
    await sla.tick();
    const bossBinh = alertsOf("boss").filter((x) => x.payload.conversationId === conv.binh);
    assert.equal(bossBinh.length, 1);
    assert.equal(bossBinh[0]!.payload.kind, "escalate");
    assert.equal((await wait(conv.binh!)).level, 2);
    // Sale chỉ thấy khách mình phụ trách trong bảng "đang chờ"; admin thấy tất cả
    const mine = (await call("sale", "GET", "/api/sla/open")).json as { conversationId: number }[];
    assert.deepEqual(
      mine.map((x) => x.conversationId),
      [conv.binh],
    );
    assert.equal(((await call("boss", "GET", "/api/sla/open")).json as unknown[]).length, 2);

    assert.equal((await call("sale", "POST", `/api/conversations/${conv.binh}/messages`, { text: "Dạ shop đây ạ" })).status, 200);
    await sleep(20);
    const w = await wait(conv.binh!);
    assert.equal(w.status, "answered");
    assert.equal(w.answered_by, ids.sale);
    assert.equal(w.answered_via, "app");
    assert.equal((await call("sale", "GET", "/api/alerts")).json.unread, 0, "nhắc đã được xử lý");
    assert.ok(sent.some((x) => x.uid === ids.boss && x.event === "sla:resolved"));
    assert.equal((await call("boss", "GET", `/api/conversations/${conv.binh}`)).json.waitingSince, null);
  });

  it("tin chăm sóc tự động không tính là trả lời; trả lời từ điện thoại có tính; tiếng vọng gắn đúng người gửi", async () => {
    await sla.onMessage({ conversationId: conv.an!, direction: "out", ts: Date.now(), userId: null, via: "app", automated: true, isGroup: false });
    assert.equal((await wait(conv.an!)).status, "open");
    session.emit("message", {
      msgId: crypto.randomUUID(),
      threadId: "u-an",
      threadType: 0,
      isSelf: true,
      senderUid: session.profile.uid,
      senderName: "Shop",
      ts: Date.now(),
      msgType: "webchat",
      text: "Dạ có ạ",
      attachment: null,
    });
    await manager.idle();
    await sleep(15);
    let w = await wait(conv.an!);
    assert.equal(w.status, "answered");
    assert.equal(w.answered_by, null);
    assert.equal(w.answered_via, "native");
    // Tin gửi qua hệ thống mà tiếng vọng tới trước: gắn lại người gửi
    await sla.onMessage({ conversationId: conv.an!, direction: "out", ts: Date.now(), userId: ids.duty!, via: "app", automated: false, isGroup: false });
    w = await wait(conv.an!);
    assert.equal(w.answered_by, ids.duty);
    assert.equal(w.answered_via, "app");
  });

  it("'Không cần trả lời': cần quyền gửi tin; chỉ khi khách đang chờ", async () => {
    await customer("chi", "Khách Chi");
    assert.equal((await call("viewer", "POST", `/api/conversations/${conv.chi}/sla/dismiss`)).status, 403);
    assert.equal((await call("sale", "POST", `/api/conversations/${conv.chi}/sla/dismiss`)).status, 404);
    assert.equal((await call("duty", "POST", `/api/conversations/${conv.chi}/sla/dismiss`)).status, 200);
    assert.equal((await wait(conv.chi!)).status, "dismissed");
    assert.equal((await call("duty", "POST", `/api/conversations/${conv.chi}/sla/dismiss`)).status, 400);
  });

  it("khởi động lại: tạo lượt chờ cho khách đang chờ, không nhắc dồn", async () => {
    await customer("dung", "Khách Dũng");
    await db.prepare("DELETE FROM reply_waits WHERE conversation_id = ?").run(conv.dung);
    await db.prepare("UPDATE conversations SET waiting_since = NULL WHERE id = ?").run(conv.dung);
    assert.equal(await sla.backfill(), 1);
    assert.equal(await sla.backfill(), 0);
    const w = await wait(conv.dung!);
    assert.equal(w.level, 9);
    const before = sent.length;
    T = w.started_at + 60 * MIN;
    await sla.tick();
    assert.equal(sent.filter((x) => x.event === "sla:alert").length, sent.slice(0, before).filter((x) => x.event === "sla:alert").length);
    // Đóng lại để thống kê bên dưới gọn
    await sla.dismiss(conv.dung!, ids.boss!);
  });

  it("thống kê theo nhân viên: số khách trả lời, đúng hạn, bị nhắc; chỉ admin", async () => {
    // Hai khách sale trả lời sau 3 phút (đúng hạn) và 10 phút (trễ)
    for (const [key, mins] of [
      ["em", 3],
      ["giang", 10],
    ] as const) {
      await customer(key, `Khách ${key}`);
      await call("boss", "PUT", `/api/conversations/${conv[key]}/assignees/${ids.sale}`);
      const w = await wait(conv[key]!);
      await sla.onMessage({ conversationId: conv[key]!, direction: "out", ts: w.started_at + mins * MIN, userId: ids.sale!, via: "app", automated: false, isGroup: false });
      assert.equal((await wait(conv[key]!)).business_ms, mins * MIN);
    }
    assert.equal((await call("sale", "GET", "/api/sla/stats")).status, 403);
    const s = (await call("boss", "GET", `/api/sla/stats?from=${today}&to=${today}`)).json;
    // an (duty), binh (sale), em (sale 3'), giang (sale 10') trả lời; chi, dung bỏ qua
    assert.equal(s.totals.waits, 6);
    assert.equal(s.totals.answered, 4);
    assert.equal(s.totals.dismissed, 2);
    assert.equal(s.totals.open, 0);
    assert.equal(s.totals.onTimeRate, 3 / 4);
    assert.equal(s.totals.late, 2, "an và binh đã bị nhắc");
    assert.equal(s.totals.escalated, 2, "an và binh bị báo quản lý; dung (tạo lúc khởi động) không tính");
    const sale = s.staff.find((x: { userId: number }) => x.userId === ids.sale);
    assert.equal(sale.answered, 3);
    assert.equal(sale.onTimeRate, 2 / 3);
    assert.equal(sale.warnings, 1);
    assert.equal(sale.customers, 3);
    assert.equal(sale.escalated, 1);
    const duty = s.staff.find((x: { userId: number }) => x.userId === ids.duty);
    assert.equal(duty.answered, 1);
    assert.equal(duty.warnings, 1);
    assert.equal(s.byDay.length, 1);
    assert.equal(s.byDay[0].waits, 6);
    assert.equal((await call("boss", "GET", "/api/sla/stats?from=abc")).status, 400);
    assert.equal(((await call("boss", "GET", "/api/sla/stats?from=2000-01-01&to=2000-01-02")).json.totals.waits), 0);
  });

  it("đánh dấu đã đọc nhắc nhở", async () => {
    await customer("hoa", "Khách Hoa");
    T = (await wait(conv.hoa!)).started_at + 6 * MIN;
    await sla.tick();
    assert.equal((await call("duty", "GET", "/api/alerts")).json.unread, 1);
    assert.equal((await call("duty", "POST", "/api/alerts/read-all")).json.unread, 0);
    const items = (await call("duty", "GET", "/api/alerts")).json.items as { readAt: number | null }[];
    assert.ok(items.every((x) => x.readAt));
  });
});

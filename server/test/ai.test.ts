import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { AiResponder } from "../src/ai/responder.ts";
import { detectHandoff, parseAiReply, searchKnowledge } from "../src/ai/knowledge.ts";
import type { AiClient, CompletionRequest } from "../src/ai/providers.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now } from "../src/db.ts";
import { SlaService } from "../src/sla/service.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver, MockSession } from "../src/zalo/mockDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();
const SECRET = "test-secret-test-secret-test-secret!!";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ALL = { negotiation: true, complaint: true, unsure: true, human_request: true };

describe("Trợ lý AI – hàm thuần", () => {
  it("nhận biết lúc phải trả cho nhân viên (có dấu / không dấu)", () => {
    assert.equal(detectHandoff("Bớt chút được không shop?", ALL), "negotiation");
    assert.equal(detectHandoff("giam gia cho minh di", ALL), "negotiation");
    assert.equal(detectHandoff("Mua 3 cái có rẻ hơn không", ALL), "negotiation");
    assert.equal(detectHandoff("Hàng bị lỗi, tôi muốn hoàn tiền", ALL), "complaint");
    assert.equal(detectHandoff("Cho mình gặp nhân viên tư vấn", ALL), "human_request");
    assert.equal(detectHandoff("Shop mở cửa mấy giờ?", ALL), null);
    assert.equal(detectHandoff("Chuyển hàng cho người nhà mình nhé", ALL), null);
    assert.equal(detectHandoff("Bớt chút được không", { ...ALL, negotiation: false }), null, "loại đã tắt thì bỏ qua");
  });

  it("tách dấu hiệu chuyển nhân viên trong câu trả lời của AI", () => {
    assert.deepEqual(parseAiReply("Dạ shop mở cửa 8h ạ"), { text: "Dạ shop mở cửa 8h ạ", handoff: null });
    const p = parseAiReply("Dạ anh chờ chút ạ.\n[[CHUYEN_NHAN_VIEN:unsure:không có thông tin bảo hành]]");
    assert.equal(p.text, "Dạ anh chờ chút ạ.");
    assert.equal(p.handoff?.kind, "unsure");
    assert.equal(p.handoff?.note, "không có thông tin bảo hành");
    assert.equal(parseAiReply("[[CHUYEN_NHAN_VIEN:complaint:khách bực]]").handoff?.kind, "complaint");
  });

  it("tìm đoạn kiến thức liên quan (BM25, không dấu vẫn khớp)", () => {
    const docs = [
      { id: 1, title: "Chính sách đổi trả", content: "Đổi trả trong 7 ngày nếu còn hoá đơn và tem." },
      { id: 2, title: "Giờ làm việc", content: "Mở cửa từ 8h đến 21h tất cả các ngày." },
    ];
    const hits = searchKnowledge(docs, "doi tra hang the nao");
    assert.equal(hits[0]?.docId, 1);
    assert.deepEqual(searchKnowledge(docs, "xyz"), []);
  });
});

describe("Trợ lý AI – tự trả lời khách (Zalo giả lập, AI giả)", () => {
  const db = tdb.db;
  const events: { uid: number; event: string; payload: unknown }[] = [];
  const box = createSecretBox(SECRET);
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), box, (uid, event, payload) => events.push({ uid, event, payload }));
  const sla = new SlaService(db, manager);

  /** AI giả: trả lời theo hàng đợi `replies` (hoặc lỗi), ghi lại mọi yêu cầu. */
  const calls: CompletionRequest[] = [];
  const replies: (string | Error)[] = [];
  const fake: AiClient = {
    async complete(req) {
      calls.push(req);
      const r = replies.shift() ?? "Dạ em chào anh/chị ạ.";
      if (r instanceof Error) throw r;
      return { text: r, tokensIn: 100, tokensOut: 20, model: req.model };
    },
  };
  const ai = new AiResponder(db, manager, box, { client: fake, delayMs: 0 });

  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  const ids: Record<string, number> = {};
  let session: MockSession;
  let accountId = 0;

  const call = async (who: string | null, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: who ? { authorization: `Bearer ${tok[who]}` } : {} });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const settle = async () => {
    await manager.idle();
    await ai.idle();
    await manager.idle();
    await sleep(60); // "tiếng vọng" của tin vừa gửi (mock Zalo dội lại sau 50ms)
    await manager.idle();
  };
  const customer = async (key: string, text: string, name = `Khách ${key}`) => {
    session.simulateIncoming(`u-${key}`, text, name);
    await settle();
    return ((await db.prepare("SELECT id FROM conversations WHERE thread_id = ?").get(`u-${key}`)) as { id: number }).id;
  };
  const conv = async (id: number) =>
    (await db.prepare("SELECT ai_mode, ai_handoff_reason, ai_changed_by FROM conversations WHERE id = ?").get(id)) as {
      ai_mode: string;
      ai_handoff_reason: string | null;
      ai_changed_by: number | null;
    };
  const outMsgs = async (id: number) =>
    (await db.prepare("SELECT text, sent_by_ai, sender_name FROM messages WHERE conversation_id = ? AND direction = 'out' ORDER BY id").all(id)) as {
      text: string;
      sent_by_ai: number;
      sender_name: string;
    }[];
  const lastEvent = async (id: number) =>
    (await db.prepare("SELECT kind, reason, detail FROM ai_events WHERE conversation_id = ? ORDER BY id DESC LIMIT 1").get(id)) as { kind: string; reason: string | null; detail: string | null };
  const aiOn = (who: string, id: number) => call(who, "PUT", `/api/conversations/${id}/ai`, { mode: "on" });

  before(async () => {
    app = await buildApp({ db, manager, sla, ai, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json.token;
    for (const u of ["sale", "viewer"]) {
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
    const access = (send: boolean) => ({ accounts: [{ zaloAccountId: accountId, canViewUnassigned: true, canSend: send, canSeePhone: false, canAssign: true }] });
    await call("boss", "PUT", `/api/staff/${ids.sale}/access`, access(true));
    await call("boss", "PUT", `/api/staff/${ids.viewer}/access`, access(false));
    assert.equal((await call("boss", "PATCH", "/api/unit", { name: "Spa Hoa Mai", address: "12 Lê Lợi, Huế" })).status, 200);
    await db.prepare("INSERT INTO services (name, created_at) VALUES ('Gội đầu dưỡng sinh', ?)").run(now());
  });

  after(async () => {
    ai.stop();
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("cài đặt: cần quyền Trợ lý AI; bật phải có khoá; khoá không bao giờ trả về", async () => {
    assert.equal((await call("sale", "GET", "/api/ai/settings")).status, 403);
    assert.equal((await call("boss", "PUT", "/api/ai/settings", { enabled: true })).status, 400, "chưa có khoá API");
    assert.equal((await call("boss", "PUT", "/api/ai/settings", { provider: "custom", model: "qwen", baseUrl: "http://127.0.0.1:11434/v1" })).status, 400, "chặn mạng nội bộ");
    const r = await call("boss", "PUT", "/api/ai/settings", {
      enabled: true,
      apiKey: "sk-ant-test-1234",
      faq: "H: Có chỗ gửi xe không?\nĐ: Có, gửi xe miễn phí trước cửa.",
      botName: "Bé Mai",
      replyDelaySec: 0,
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.hasApiKey, true);
    assert.equal(r.json.apiKeyHint, "…1234");
    assert.equal(r.json.apiKeyEnc, undefined);
    assert.ok(!JSON.stringify((await call("boss", "GET", "/api/ai/settings")).json).includes("sk-ant-test-1234"));
    const stored = (await db.prepare("SELECT value FROM settings WHERE key = 'ai'").get()) as { value: string };
    assert.ok(!stored.value.includes("sk-ant-test-1234"), "khoá lưu mã hoá");
    assert.deepEqual((await call("sale", "GET", "/api/ai/status")).json, { enabled: true, ready: true, botName: "Bé Mai" });
    assert.equal((await call("boss", "POST", "/api/ai/knowledge", { title: "Bảng giá gội đầu", content: "Gội đầu dưỡng sinh 150.000đ/lần, 60 phút." })).status, 200);
  });

  it("bật AI: chỉ người được trả lời khách; AI trả lời ngay tin đang chờ, tin đánh dấu do AI gửi", async () => {
    const c = await customer("an", "Gội đầu dưỡng sinh giá bao nhiêu vậy shop?");
    assert.equal((await aiOn("viewer", c)).status, 403);
    replies.push("Dạ gội đầu dưỡng sinh 150.000đ/lần, 60 phút ạ.");
    const r = await aiOn("sale", c);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.ai.mode, "on");
    await settle();
    const out = await outMsgs(c);
    assert.equal(out.length, 1);
    assert.equal(out[0]!.text, "Dạ gội đầu dưỡng sinh 150.000đ/lần, 60 phút ạ.");
    assert.equal(out[0]!.sent_by_ai, 1);
    assert.equal(out[0]!.sender_name, "Bé Mai");
    const msgs = (await call("sale", "GET", `/api/conversations/${c}/messages`)).json;
    const list = Array.isArray(msgs) ? msgs : msgs.messages;
    assert.equal(list.at(-1).ai, true);
    // Lời nhắc có đủ nguồn: thông tin đơn vị, dịch vụ, FAQ, kiến thức liên quan; khoá API đúng
    const req = calls.at(-1)!;
    assert.equal(req.apiKey, "sk-ant-test-1234");
    assert.match(req.system.stable, /Spa Hoa Mai/);
    assert.match(req.system.stable, /12 Lê Lợi/);
    assert.match(req.system.stable, /Gội đầu dưỡng sinh/);
    assert.match(req.system.stable, /gửi xe miễn phí/);
    assert.match(req.system.dynamic, /150\.000đ/);
    assert.equal(req.messages.at(-1)!.role, "user");
    // Khách đã được trả lời → không còn chờ (không nhắc nhân viên)
    const w = (await db.prepare("SELECT status, answered_via FROM reply_waits WHERE conversation_id = ? ORDER BY id DESC LIMIT 1").get(c)) as { status: string; answered_via: string };
    assert.deepEqual({ ...w }, { status: "answered", answered_via: "ai" });
    assert.equal((await lastEvent(c)).kind, "reply");
  });

  it("khách nhắn tiếp: AI trả lời kèm lịch sử chat", async () => {
    replies.push("Dạ có chỗ gửi xe miễn phí trước cửa ạ.");
    const c = await customer("an", "Có chỗ gửi xe không?");
    assert.equal((await outMsgs(c)).at(-1)!.text, "Dạ có chỗ gửi xe miễn phí trước cửa ạ.");
    const req = calls.at(-1)!;
    assert.ok(req.messages.length >= 3, "có tin trước đó làm ngữ cảnh");
    assert.match(req.messages[0]!.content, /giá bao nhiêu/);
  });

  it("khách mặc cả → trả cho nhân viên, không gọi AI, báo khách chờ nhân viên", async () => {
    const before = calls.length;
    const c = await customer("an", "Bớt chút được không shop");
    assert.equal(calls.length, before, "không gọi AI");
    const v = await conv(c);
    assert.equal(v.ai_mode, "off");
    assert.equal(v.ai_handoff_reason, "Khách mặc cả, xin giảm giá");
    assert.match((await outMsgs(c)).at(-1)!.text, /chuyển anh\/chị sang nhân viên/);
    // Lời báo chuyển nhân viên không tính là đã trả lời: khách vẫn đang chờ, nhân viên vẫn bị nhắc
    const w = (await db.prepare("SELECT status FROM reply_waits WHERE conversation_id = ? ORDER BY id DESC LIMIT 1").get(c)) as { status: string };
    assert.equal(w.status, "open");
    assert.ok(events.some((e) => e.event === "ai:handoff" && (e.payload as { conversationId: number }).conversationId === c));
    const view = (await call("sale", "GET", `/api/conversations/${c}`)).json;
    assert.deepEqual({ mode: view.ai.mode, reason: view.ai.handoffReason }, { mode: "off", reason: "Khách mặc cả, xin giảm giá" });
    // Đã trả quyền: khách nhắn tiếp thì AI không trả lời nữa
    const n = (await outMsgs(c)).length;
    await customer("an", "Alo shop");
    assert.equal((await outMsgs(c)).length, n);
  });

  it("AI không chắc → trả cho nhân viên", async () => {
    const c = await customer("binh", "Shop có bảo hành không?");
    replies.push("[[CHUYEN_NHAN_VIEN:unsure:không có thông tin bảo hành]]");
    await aiOn("sale", c);
    await settle();
    const v = await conv(c);
    assert.equal(v.ai_mode, "off");
    assert.equal(v.ai_handoff_reason, "AI không chắc câu trả lời");
    assert.equal((await lastEvent(c)).kind, "off");
  });

  it("câu trả lời của AI chứa từ khoá cấm → không gửi, trả cho nhân viên", async () => {
    await call("boss", "POST", "/api/keywords", { patterns: "chuyển khoản riêng" });
    const c = await customer("cuc", "Thanh toán sao shop?");
    replies.push("Anh chuyển khoản riêng cho em nhé");
    await aiOn("sale", c);
    await settle();
    assert.ok(!(await outMsgs(c)).some((m) => m.text.includes("chuyển khoản riêng")));
    assert.equal((await conv(c)).ai_handoff_reason, "Câu trả lời của AI chứa từ khoá cấm");
    assert.ok(await db.prepare("SELECT 1 FROM ai_events WHERE conversation_id = ? AND kind = 'blocked'").get(c));
  });

  it("lỗi gọi AI → trả cho nhân viên, ghi nhật ký lỗi", async () => {
    const c = await customer("dung", "Cho hỏi chút");
    replies.push(new Error("AI 529: overloaded"));
    await aiOn("sale", c);
    await settle();
    assert.equal((await conv(c)).ai_handoff_reason, "Lỗi gọi AI");
    const err = (await db.prepare("SELECT detail FROM ai_events WHERE conversation_id = ? AND kind = 'error'").get(c)) as { detail: string };
    assert.match(err.detail, /overloaded/);
  });

  it("nhân viên tự nhắn vào hội thoại AI đang giữ → nhân viên lấy lại quyền", async () => {
    const c = await customer("em", "Xin chào");
    replies.push("Dạ em chào anh ạ.");
    await aiOn("sale", c);
    await settle();
    assert.equal((await conv(c)).ai_mode, "on");
    assert.equal((await call("sale", "POST", `/api/conversations/${c}/messages`, { text: "Chào anh, em là Lan ạ" })).status, 200);
    await settle();
    const v = await conv(c);
    assert.equal(v.ai_mode, "off");
    assert.equal(Number(v.ai_changed_by), ids.sale);
    assert.equal(v.ai_handoff_reason, null);
  });

  it("giới hạn số tin AI / giờ trên một hội thoại", async () => {
    await call("boss", "PUT", "/api/ai/settings", { maxRepliesPerHour: 1 });
    const c = await customer("gia", "Shop ở đâu?");
    replies.push("Dạ 12 Lê Lợi ạ.");
    await aiOn("sale", c);
    await settle();
    await customer("gia", "Mấy giờ mở cửa?");
    assert.equal((await conv(c)).ai_handoff_reason, "AI đã trả lời nhiều tin liên tục, cần nhân viên xem");
    await call("boss", "PUT", "/api/ai/settings", { maxRepliesPerHour: 10 });
  });

  it("khách gửi ảnh → trả cho nhân viên", async () => {
    const c = await customer("hoa", "Chào shop");
    replies.push("Dạ em chào chị ạ.");
    await aiOn("sale", c);
    await settle();
    session.emit("message", {
      msgId: crypto.randomUUID(),
      threadId: "u-hoa",
      threadType: 0,
      isSelf: false,
      senderUid: "u-hoa",
      senderName: "Khách hoa",
      ts: Date.now(),
      msgType: "chat.photo",
      text: null,
      attachment: { href: "https://example.com/a.jpg" },
    });
    await settle();
    assert.equal((await conv(c)).ai_handoff_reason, "Khách gửi ảnh / tệp, AI không đọc được");
  });

  it("đơn vị tắt trợ lý AI → mọi hội thoại về nhân viên; không bật lại được", async () => {
    const c = await customer("khanh", "Hi shop");
    replies.push("Dạ chào anh ạ.");
    await aiOn("sale", c);
    await settle();
    assert.equal((await conv(c)).ai_mode, "on");
    assert.equal((await call("boss", "PUT", "/api/ai/settings", { enabled: false })).status, 200);
    assert.equal((await conv(c)).ai_mode, "off");
    assert.equal((await conv(c)).ai_handoff_reason, "Đơn vị đã tắt trợ lý AI");
    assert.equal((await aiOn("sale", c)).status, 400);
  });

  it("nhật ký AI và thử hỏi AI trong trang cài đặt", async () => {
    await call("boss", "PUT", "/api/ai/settings", { enabled: true });
    const log = (await call("boss", "GET", "/api/ai/events")).json;
    assert.ok(log.some((e: { kind: string }) => e.kind === "reply"));
    assert.ok(log.some((e: { kind: string }) => e.kind === "handoff"));
    replies.push("Dạ gội đầu 150.000đ ạ.");
    const p = (await call("boss", "POST", "/api/ai/preview", { question: "giá gội đầu?" })).json;
    assert.equal(p.reply, "Dạ gội đầu 150.000đ ạ.");
    assert.deepEqual(p.sources, ["Bảng giá gội đầu"]);
    assert.equal((await call("boss", "POST", "/api/ai/preview", { question: "giảm giá cho mình đi" })).json.handoff, "Khách mặc cả, xin giảm giá");
  });
});

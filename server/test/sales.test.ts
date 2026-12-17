import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now } from "../src/db.ts";
import { crc16, findPaymentRef, invoiceCode, invoiceText, plainText, stockDocCode, vietQrPayload } from "../src/orders/payment.ts";
import { encodeQr, qrPng } from "../src/orders/qrcode.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver, MockSession } from "../src/zalo/mockDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();

const SECRET = "test-secret-test-secret-test-secret!!";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

describe("Thanh toán: phần dùng chung", () => {
  it("VietQR: cấu trúc EMVCo, CRC16, nội dung không dấu", () => {
    assert.equal(crc16("123456789"), "29B1", "CRC-16/CCITT-FALSE");
    const p = vietQrPayload({ bin: "970436", accountNo: "0123456789" }, 345_000, "HD000012");
    assert.ok(p.startsWith("000201010212"), "QR động (có số tiền)");
    assert.match(p, /0010A00000072701240006970436011001234567890208QRIBFTTA/);
    assert.match(p, /530370454063450005802VN/);
    assert.match(p, /62120808HD000012/);
    assert.equal(p.slice(-4), crc16(p.slice(0, -4)));
    assert.ok(vietQrPayload({ bin: "970436", accountNo: "0123" }, 0, "").startsWith("000201010211"), "QR tĩnh khi không có số tiền");
    assert.equal(plainText("Thanh toán đơn Đặc biệt #12!"), "Thanh toan don Dac biet 12");
  });

  it("tìm mã hoá đơn / mã đơn trong nội dung chuyển khoản", () => {
    assert.deepEqual(findPaymentRef("NGUYEN VAN A chuyen tien HD000012 FT2345"), { invoiceId: 12 });
    assert.deepEqual(findPaymentRef("MBVCB.123.THANHTOANHD000045.CT"), { invoiceId: 45 });
    assert.deepEqual(findPaymentRef("thanh toan dh000077"), { orderId: 77 });
    assert.equal(findPaymentRef("chuyen tien an trua"), null);
    assert.equal(findPaymentRef("HD12"), null, "mã ngắn dễ trùng, bỏ qua");
    assert.equal(invoiceCode(7), "HD000007");
    assert.equal(stockDocCode("in", 3), "PN000003");
  });

  it("mã QR và ảnh PNG", () => {
    const q = encodeQr(vietQrPayload({ bin: "970436", accountNo: "0123456789" }, 345_000, "HD000012"));
    assert.ok(q.size >= 29 && (q.size - 17) % 4 === 0);
    assert.ok(q.dark(0, 0) && q.dark(6, 6) && !q.dark(7, 7), "mẫu định vị góc");
    const { png, width } = qrPng("hello", 4, 4);
    assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(width, (21 + 8) * 4);
  });

  it("tin hoá đơn có món, tiền, tài khoản và nội dung chuyển khoản", () => {
    const t = invoiceText({
      id: 12,
      orderId: 34,
      issuedAt: Date.UTC(2026, 11, 16, 3),
      shopName: "Shop Hoa",
      items: [{ name: "Kem", unitPriceVnd: 200_000, quantity: 2 }],
      subtotalVnd: 400_000,
      discountVnd: 0,
      shippingFeeVnd: 30_000,
      totalVnd: 430_000,
      paidVnd: 100_000,
      paymentMethod: "transfer",
      customerName: "Chị Hoa",
      bank: { bin: "970436", accountNo: "0123456789", accountName: "NGUYEN THI HOA" },
      footer: "Cảm ơn!",
    });
    assert.match(t, /HOÁ ĐƠN BÁN HÀNG HD000012/);
    assert.match(t, /Đơn DH000034 · 16\/12\/2026/);
    assert.match(t, /CÒN PHẢI TRẢ: 330\.000đ/);
    assert.match(t, /Vietcombank – 0123456789 – NGUYEN THI HOA/);
    assert.match(t, /Nội dung CK: HD000012/);
  });
});

describe("Kho hàng, hoá đơn, thanh toán", () => {
  const db = tdb.db;
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), () => {});
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  const ids: Record<string, number> = {};
  let conv = 0;
  let session: MockSession;
  let pZalo = 0; // hàng từ danh mục Zalo, có theo dõi tồn
  let pManual = 0; // hàng tự tạo

  const call = async (who: string | null, method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.inject({
      method: method as "GET",
      url,
      payload: payload as object,
      headers: { ...(who ? { authorization: `Bearer ${tok[who]}` } : {}), ...headers },
    });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const stockOf = async (id: number) => ((await db.prepare("SELECT stock FROM ai_products WHERE id = ?").get(id)) as { stock: number | null }).stock;
  const outMessages = async () =>
    (await db.prepare("SELECT msg_type, text FROM messages WHERE conversation_id = ? AND direction = 'out' ORDER BY id").all(conv)) as { msg_type: string; text: string | null }[];

  before(async () => {
    app = await buildApp({ db, manager, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json.token;
    for (const u of ["sale", "kho"]) {
      ids[u] = (await call("boss", "POST", "/api/staff", { username: u, displayName: u, password: "password123" })).json.id;
      tok[u] = (await call(null, "POST", "/api/auth/login", { username: u, password: "password123" })).json.token;
    }
    const pos = (await db.prepare("INSERT INTO positions (name, permissions, created_at) VALUES ('Thủ kho', ARRAY['STOCK_MANAGE'], ?) RETURNING id").get(now())) as { id: number };
    await db.prepare("UPDATE users SET position_id = ? WHERE id = ?").run(pos.id, ids.kho);

    const start = await call("boss", "POST", "/api/zalo-accounts/link");
    let st = start.json;
    for (let i = 0; i < 50 && st.status !== "success"; i++) {
      await sleep(10);
      st = (await call("boss", "GET", `/api/zalo-accounts/link/${start.json.id}`)).json;
    }
    await sleep(5);
    await call("boss", "PUT", `/api/staff/${ids.sale}/access`, {
      accounts: [{ zaloAccountId: st.accountId, canViewUnassigned: true, canSend: true, canSeePhone: true, canAssign: false, canRedeemVouchers: false }],
    });
    session = manager.getSession(st.accountId) as MockSession;
    session.simulateIncoming("u-hoa", "Shop ơi chị lấy 2 hộp kem nhé", "Đỗ Thị Hoa", 0, "0906000001");
    await manager.idle();
    conv = Number(((await db.prepare("SELECT id FROM conversations").get()) as { id: number }).id);
    const src = (await db
      .prepare("INSERT INTO ai_product_sources (kind, link, label, created_at) VALUES ('link', 'https://catalog.zalo.me/x', 'Shop', ?) RETURNING id")
      .get(now())) as { id: number };
    pZalo = Number(
      ((await db.prepare("INSERT INTO ai_products (source_id, external_id, name, price, updated_at) VALUES (?, 'p1', 'Kem dưỡng', 200000, ?) RETURNING id").get(src.id, now())) as {
        id: number;
      }).id,
    );
  });

  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("hàng hoá & phiếu kho: tạo hàng, nhập (giá vốn bình quân), xuất, kiểm kê, huỷ phiếu", async () => {
    assert.equal((await call("sale", "POST", "/api/stock/products", { name: "X" })).status, 403);
    let r = await call("kho", "POST", "/api/stock/products", { name: "Túi quà", sku: "TQ-01", unitName: "cái", price: 20_000, costVnd: 8_000, stock: 50 });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    pManual = r.json.id;
    assert.equal(r.json.manual, true);
    assert.equal(r.json.stock, 50);
    assert.equal((await call("kho", "POST", "/api/stock/products", { name: "Trùng", sku: "tq-01" })).status, 409, "mã hàng không trùng (không phân biệt hoa thường)");

    // Nhập hàng Zalo chưa theo dõi tồn → bắt đầu theo dõi; giá vốn bình quân
    r = await call("kho", "POST", "/api/stock/docs", { kind: "in", partner: "NCC Minh Anh", lines: [{ productId: pZalo, quantity: 10, unitCostVnd: 100_000 }] });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.match(r.json.doc.code, /^PN\d{6}$/);
    assert.equal(r.json.doc.totalVnd, 1_000_000);
    r = await call("kho", "POST", "/api/stock/docs", { kind: "in", lines: [{ productId: pZalo, quantity: 10, unitCostVnd: 120_000 }] });
    assert.equal(await stockOf(pZalo), 20);
    let prods = (await call("kho", "GET", "/api/stock/products")).json;
    assert.equal(prods.find((p: any) => p.id === pZalo).costVnd, 110_000);
    assert.equal((await call("kho", "PATCH", `/api/stock/products/${pZalo}`, { name: "Đổi tên" })).status, 400, "hàng Zalo đổi tên ở Zalo");
    assert.equal((await call("kho", "PATCH", `/api/stock/products/${pZalo}`, { sku: "KEM", unitName: "hộp" })).json.sku, "KEM");

    // Xuất quá tồn bị chặn, không đổi gì
    r = await call("kho", "POST", "/api/stock/docs", { kind: "out", lines: [{ productId: pZalo, quantity: 1 }, { productId: pManual, quantity: 51 }] });
    assert.equal(r.status, 409);
    assert.equal(await stockOf(pZalo), 20);
    r = await call("kho", "POST", "/api/stock/docs", { kind: "out", note: "Hàng mẫu", lines: [{ productId: pManual, quantity: 5 }] });
    assert.equal(r.status, 200);
    const outDoc = r.json.doc.id;
    assert.equal(await stockOf(pManual), 45);

    // Kiểm kê: đếm được 43 → chênh -2; đếm khớp → không có phiếu
    r = await call("kho", "POST", "/api/stock/docs", { kind: "adjust", lines: [{ productId: pManual, quantity: 43 }] });
    assert.equal(r.json.doc.lines[0].delta, -2);
    assert.equal((await call("kho", "POST", "/api/stock/docs", { kind: "adjust", lines: [{ productId: pManual, quantity: 43 }] })).json.doc, null);

    // Huỷ phiếu xuất → phiếu đảo, tồn hoàn lại; huỷ lần nữa bị chặn
    r = await call("kho", "POST", `/api/stock/docs/${outDoc}/cancel`, { reason: "Nhập nhầm" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.ok(r.json.cancelledAt);
    assert.match(r.json.cancelledByCode, /^PH/);
    assert.equal(await stockOf(pManual), 48);
    assert.equal((await call("kho", "POST", `/api/stock/docs/${outDoc}/cancel`)).status, 409);

    assert.equal((await call("kho", "GET", "/api/stock/docs")).status, 200);
    const list = (await call("kho", "GET", "/api/stock/docs?kind=in")).json;
    assert.ok(list.items.every((d: any) => d.kind === "in") && list.total >= 3);
    prods = (await call("sale", "GET", "/api/stock/products")).status;
    assert.equal(prods, 403);
  });

  it("cài đặt thanh toán: chỉ người có quyền thông tin đơn vị; kiểm tra tài khoản", async () => {
    assert.equal((await call("kho", "PUT", "/api/sales-settings", { autoSendOnConfirm: true })).status, 403);
    assert.equal((await call("boss", "PUT", "/api/sales-settings", { autoSendOnConfirm: true })).status, 400, "cần tài khoản trước");
    assert.equal((await call("boss", "PUT", "/api/sales-settings", { bank: { bin: "12", accountNo: "1", accountName: "A" } })).status, 400);
    const r = await call("boss", "PUT", "/api/sales-settings", {
      bank: { bin: "970436", accountNo: "0123 456 789", accountName: "Nguyễn Thị Hoa" },
      autoSendOnConfirm: true,
      thankOnPaid: true,
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.bank.accountNo, "0123456789");
    assert.equal(r.json.bank.accountName, "NGUYEN THI HOA");
    assert.equal(r.json.bankLabel, "Vietcombank");
    assert.match(r.json.previewQr, /^data:image\/png;base64,/);
  });

  let orderId = 0;
  let invoiceId = 0;

  it("xác nhận đơn: trừ tồn qua phiếu kho, tự xuất hoá đơn và gửi khách kèm mã QR", async () => {
    let r = await call("sale", "POST", `/api/conversations/${conv}/orders`, {
      customerName: "Chị Hoa",
      phone: "0906000001",
      items: [
        { productId: pZalo, unitPriceVnd: 200_000, quantity: 2 },
        { productId: pManual, unitPriceVnd: 20_000, quantity: 1 },
      ],
      shippingFeeVnd: 30_000,
      paymentMethod: "transfer",
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    orderId = r.json.id;
    const before = (await outMessages()).length;
    r = await call("sale", "POST", `/api/orders/${orderId}/status`, { status: "confirmed" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(await stockOf(pZalo), 18);
    assert.equal(await stockOf(pManual), 47);
    const docs = (await call("kho", "GET", "/api/stock/docs?kind=order")).json.items;
    assert.equal(docs[0].orderId, orderId);
    assert.match(docs[0].code, /^DX/);

    const msgs = (await outMessages()).slice(before);
    assert.equal(msgs.length, 2, "tin hoá đơn + ảnh QR");
    assert.match(msgs[0]!.text!, /HOÁ ĐƠN BÁN HÀNG HD\d{6}/);
    assert.match(msgs[0]!.text!, /CÒN PHẢI TRẢ: 450\.000đ/);
    assert.equal(msgs[1]!.msg_type, "chat.photo");

    r = await call("sale", "GET", `/api/orders/${orderId}/invoice`);
    assert.equal(r.status, 200);
    invoiceId = r.json.invoice.id;
    assert.equal(r.json.invoice.dueVnd, 450_000);
    assert.ok(r.json.invoice.sentAt);
    assert.equal(r.json.invoice.qr.amountVnd, 450_000);
    assert.equal(r.json.invoice.qr.content, invoiceCode(invoiceId));
    const ev = (await call("sale", "GET", `/api/orders/${orderId}`)).json.events.map((e: any) => e.action);
    assert.ok(ev.includes("invoice") && ev.includes("invoice_sent"));
  });

  it("đơn đổi tiền thì hoá đơn cũ bị huỷ; gửi lại xuất hoá đơn mới", async () => {
    let r = await call("sale", "PUT", `/api/orders/${orderId}`, { discountVnd: 50_000 });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    r = await call("sale", "GET", `/api/orders/${orderId}/invoice`);
    assert.equal(r.json.invoice, null);
    assert.equal(r.json.history[0].status, "void");
    r = await call("sale", "POST", `/api/orders/${orderId}/invoice/send`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.notEqual(r.json.invoice.id, invoiceId);
    invoiceId = r.json.invoice.id;
    assert.equal(r.json.invoice.totalVnd, 400_000);
  });

  it("ghi tay một khoản cọc", async () => {
    assert.equal((await call("sale", "POST", `/api/orders/${orderId}/payments`, { amountVnd: 900_000 })).status, 400, "quá số còn phải thu");
    const r = await call("sale", "POST", `/api/orders/${orderId}/payments`, { amountVnd: 100_000, method: "cash", note: "Cọc tại quầy" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.order.paidVnd, 100_000);
    assert.equal(r.json.invoice.dueVnd, 300_000);
    assert.equal(r.json.invoice.qr.amountVnd, 300_000);
    assert.equal(r.json.payments.length, 1);
  });

  it("webhook ngân hàng: khớp mã hoá đơn, chống ghi trùng, cảm ơn khách; tiền chưa khớp chờ đối soát", async () => {
    const sepay = (id: number, amount: number, content: string) => ({ id, gateway: "Vietcombank", transferType: "in", transferAmount: amount, content, accountNumber: "0123456789" });
    assert.equal((await call(null, "POST", "/api/integrations/payments", sepay(1, 1, "x"), { authorization: "Apikey sai" })).status, 401);
    const key = (await call("boss", "POST", "/api/sales-settings/webhook-token")).json.token as string;
    assert.match(key, /^zpspay_/);
    const hook = (b: unknown) => call(null, "POST", "/api/integrations/payments", b, { authorization: `Apikey ${key}` });

    const before = (await outMessages()).length;
    let r = await hook(sepay(9001, 300_000, `NGUYEN THI HOA CHUYEN TIEN ${invoiceCode(invoiceId)} FT26350`));
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.results[0].status, "matched");
    r = await hook(sepay(9001, 300_000, `${invoiceCode(invoiceId)}`));
    assert.equal(r.json.results[0].status, "duplicate", "SePay gửi lại cùng giao dịch");
    const o = (await call("sale", "GET", `/api/orders/${orderId}`)).json;
    assert.equal(o.paidVnd, 400_000);
    assert.equal(o.paymentState, "paid");
    const msgs = (await outMessages()).slice(before);
    assert.equal(msgs.length, 1);
    assert.match(msgs[0]!.text!, /đã nhận 300\.000đ.*thanh toán đủ/);

    // Tiền ra bị bỏ qua; nội dung không có mã → chờ đối soát rồi gán tay
    r = await hook({ ...sepay(9002, 50_000, "chuyen tien"), transferType: "out" });
    assert.equal(r.json.results.length, 0);
    r = await hook({ error: 0, data: [{ id: 9003, amount: 77_000, description: "ck tien hang" }] });
    assert.equal(r.json.results[0].status, "unmatched", "định dạng Casso");
    const pending = (await call("boss", "GET", "/api/bank-transactions")).json;
    assert.equal(pending.length, 1);
    const o2 = (await call("sale", "POST", `/api/conversations/${conv}/orders`, { customerName: "Chị Hoa", items: [{ name: "Quà", unitPriceVnd: 77_000, quantity: 1 }] })).json;
    r = await call("boss", "POST", `/api/bank-transactions/${pending[0].id}/assign`, { order: o2.code });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal((await call("sale", "GET", `/api/orders/${o2.id}`)).json.paidVnd, 77_000);
    assert.equal((await call("boss", "GET", "/api/bank-transactions")).json.length, 0);
  });

  it("danh sách hoá đơn và báo cáo nhập xuất tồn", async () => {
    let r = await call("boss", "GET", "/api/invoices");
    assert.equal(r.status, 200);
    assert.equal(r.json.total, 1, "chỉ hoá đơn còn hiệu lực");
    assert.equal(r.json.items[0].paymentState, "paid");
    assert.equal((await call("boss", "GET", "/api/invoices?status=void")).json.total, 1);
    assert.equal((await call("boss", "GET", `/api/invoices?q=${invoiceCode(invoiceId)}`)).json.total, 1);
    assert.equal((await call("sale", "GET", "/api/invoices")).json.total, 1, "nhân viên thấy hoá đơn của khách mình");

    r = await call("kho", "GET", `/api/stock/report?from=${today()}&to=${today()}`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const kem = r.json.items.find((i: any) => i.productId === pZalo);
    assert.deepEqual([kem.opening, kem.qtyIn, kem.qtyOut, kem.closing, kem.qtySold], [0, 20, 2, 18, 2]);
    const tui = r.json.items.find((i: any) => i.productId === pManual);
    // 50 tồn đầu (nhập) − 5 xuất − 2 kiểm kê + 5 huỷ phiếu − 1 bán = 47
    assert.deepEqual([tui.opening, tui.qtyIn, tui.qtyOut, tui.closing], [0, 55, 8, 47]);
    // Kỳ trước hôm nay: chưa có gì; kỳ sau hôm nay: tồn đầu = tồn hiện tại
    const tomorrow = new Date(Date.now() + 31 * 3_600_000).toISOString().slice(0, 10);
    r = await call("kho", "GET", `/api/stock/report?from=${tomorrow}&to=${tomorrow}`);
    assert.equal(r.json.items.find((i: any) => i.productId === pZalo).opening, 18);
  });

  it("huỷ đơn: hoàn tồn qua phiếu kho, huỷ hoá đơn", async () => {
    const r = await call("sale", "POST", `/api/orders/${orderId}/status`, { status: "cancelled", reason: "Khách đổi ý" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(await stockOf(pZalo), 20);
    assert.equal((await call("sale", "GET", `/api/orders/${orderId}/invoice`)).json.invoice, null);
  });
});

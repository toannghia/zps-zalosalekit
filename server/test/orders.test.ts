import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { buildApp } from "../src/app.ts";
import { createSecretBox, createTokenService, hashPassword } from "../src/crypto.ts";
import { now } from "../src/db.ts";
import { ORDER_NEXT, orderCode, orderSummaryText, orderTotals, parseOrderCode, paymentState } from "../src/orders/shared.ts";
import { ZaloManager } from "../src/zalo/manager.ts";
import { createMockDriver, MockSession } from "../src/zalo/mockDriver.ts";
import { testDb } from "./helpers/pg.ts";

const tdb = await testDb();

const SECRET = "test-secret-test-secret-test-secret!!";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Đơn hàng: phần dùng chung", () => {
  it("tính tiền, mã đơn, trạng thái thanh toán", () => {
    const t = orderTotals(
      [
        { name: "A", unitPriceVnd: 150_000, quantity: 2 },
        { name: "B", unitPriceVnd: 50_000, quantity: 1 },
      ],
      30_000,
      25_000,
    );
    assert.deepEqual(t, { subtotalVnd: 350_000, discountVnd: 30_000, shippingFeeVnd: 25_000, totalVnd: 345_000 });
    assert.equal(orderTotals([{ name: "A", unitPriceVnd: 10, quantity: 1 }], 999, 0).discountVnd, 10, "giảm không quá tiền hàng");
    assert.equal(orderCode(123), "DH000123");
    assert.equal(parseOrderCode("dh000123"), 123);
    assert.equal(parseOrderCode("#45"), 45);
    assert.equal(parseOrderCode("Lan"), null);
    assert.equal(paymentState(0, 100), "unpaid");
    assert.equal(paymentState(40, 100), "partial");
    assert.equal(paymentState(100, 100), "paid");
    assert.deepEqual(ORDER_NEXT.cancelled, []);
  });

  it("tóm tắt gửi khách có món, tiền, thanh toán, giao hàng", () => {
    const text = orderSummaryText({
      id: 7,
      status: "confirmed",
      items: [{ name: "Kem dưỡng", unitPriceVnd: 200_000, quantity: 2 }],
      subtotalVnd: 400_000,
      discountVnd: 50_000,
      shippingFeeVnd: 30_000,
      totalVnd: 380_000,
      paymentMethod: "cod",
      paidVnd: 100_000,
      customerName: "Chị Hoa",
      phone: "0906000001",
      address: "12 Lê Lợi, Q1",
      note: null,
    });
    assert.match(text, /DH000007 – Đã xác nhận/);
    assert.match(text, /1\. Kem dưỡng x2 = 400\.000đ/);
    assert.match(text, /Giảm giá: -50\.000đ/);
    assert.match(text, /Phí giao hàng: 30\.000đ/);
    assert.match(text, /Tổng cộng: 380\.000đ/);
    assert.match(text, /đã cọc 100\.000đ, còn 280\.000đ/);
    assert.match(text, /Giao tới: Chị Hoa – 0906000001 – 12 Lê Lợi, Q1/);
  });
});

describe("Đơn hàng trong hội thoại", () => {
  const db = tdb.db;
  const events: { userId: number; event: string; payload: any }[] = [];
  const manager = new ZaloManager(db, createMockDriver({ traffic: false, scanDelayMs: 20 }), createSecretBox(SECRET), (userId, event, payload) =>
    events.push({ userId, event, payload }),
  );
  let app: Awaited<ReturnType<typeof buildApp>>;
  const tok: Record<string, string> = {};
  const ids: Record<string, number> = {};
  let conv = 0;
  let session: MockSession;
  let pTracked = 0; // sản phẩm có theo dõi tồn
  let pFree = 0; // sản phẩm không theo dõi tồn

  const call = async (who: string | null, method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as object, headers: who ? { authorization: `Bearer ${tok[who]}` } : {} });
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
  };
  const stockOf = async (id: number) => ((await db.prepare("SELECT stock FROM ai_products WHERE id = ?").get(id)) as { stock: number | null }).stock;
  const newOrder = (who: string, extra: Record<string, unknown> = {}) =>
    call(who, "POST", `/api/conversations/${conv}/orders`, {
      customerName: "Chị Hoa",
      phone: "0906000001",
      address: "12 Lê Lợi, Q1",
      items: [
        { productId: pTracked, unitPriceVnd: 200_000, quantity: 2 },
        { name: "Túi quà", unitPriceVnd: 20_000, quantity: 1 },
      ],
      discountVnd: 20_000,
      shippingFeeVnd: 30_000,
      ...extra,
    });

  before(async () => {
    app = await buildApp({ db, manager, tokens: createTokenService(SECRET), tokenTtlHours: 1, revokeRealtime: () => {} });
    await db.prepare("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('boss','Chủ shop',?,'admin',?)").run(hashPassword("boss-password"), now());
    tok.boss = (await call(null, "POST", "/api/auth/login", { username: "boss", password: "boss-password" })).json.token;
    for (const u of ["sale", "viewer", "outsider", "kho"]) {
      ids[u] = (await call("boss", "POST", "/api/staff", { username: u, displayName: u, password: "password123" })).json.id;
      tok[u] = (await call(null, "POST", "/api/auth/login", { username: u, password: "password123" })).json.token;
    }
    // "kho": chức vụ có quyền Quản lý đơn hàng, không phụ trách khách nào
    const pos = (await db
      .prepare("INSERT INTO positions (name, permissions, created_at) VALUES ('Kho', ARRAY['ORDER_MANAGE'], ?) RETURNING id")
      .get(now())) as { id: number };
    await db.prepare("UPDATE users SET position_id = ? WHERE id = ?").run(pos.id, ids.kho);

    const start = await call("boss", "POST", "/api/zalo-accounts/link");
    let st = start.json;
    for (let i = 0; i < 50 && st.status !== "success"; i++) {
      await sleep(10);
      st = (await call("boss", "GET", `/api/zalo-accounts/link/${start.json.id}`)).json;
    }
    await sleep(5);
    const accountId = st.accountId;
    const access = (send: boolean, phone: boolean) => ({
      accounts: [{ zaloAccountId: accountId, canViewUnassigned: true, canSend: send, canSeePhone: phone, canAssign: false, canRedeemVouchers: false }],
    });
    await call("boss", "PUT", `/api/staff/${ids.sale}/access`, access(true, true));
    await call("boss", "PUT", `/api/staff/${ids.viewer}/access`, access(false, false));
    session = manager.getSession(accountId) as MockSession;
    session.simulateIncoming("u-hoa", "Shop ơi chị lấy 2 hộp kem nhé", "Đỗ Thị Hoa", 0, "0906000001");
    await manager.idle();
    conv = Number(((await db.prepare("SELECT id FROM conversations").get()) as { id: number }).id);

    const src = (await db
      .prepare("INSERT INTO ai_product_sources (kind, link, label, created_at) VALUES ('link', 'https://catalog.zalo.me/x', 'Shop', ?) RETURNING id")
      .get(now())) as { id: number };
    pTracked = Number(
      ((await db
        .prepare("INSERT INTO ai_products (source_id, external_id, name, price, stock, updated_at) VALUES (?, 'p1', 'Kem dưỡng', 200000, 5, ?) RETURNING id")
        .get(src.id, now())) as { id: number }).id,
    );
    pFree = Number(
      ((await db
        .prepare("INSERT INTO ai_products (source_id, external_id, name, price, updated_at) VALUES (?, 'p2', 'Sữa rửa mặt', 120000, ?) RETURNING id")
        .get(src.id, now())) as { id: number }).id,
    );
  });

  after(async () => {
    await manager.shutdown();
    await app.close();
    await tdb.close();
  });

  it("chỉ người được gửi tin (hoặc quản lý đơn hàng) lên đơn; người ngoài không thấy", async () => {
    assert.equal((await newOrder("viewer")).status, 403);
    assert.equal((await newOrder("outsider")).status, 404);
    assert.equal((await call("outsider", "GET", `/api/conversations/${conv}/orders`)).status, 404);
    assert.equal((await newOrder("sale", { items: [] })).status, 400);
    assert.equal((await newOrder("sale", { customerName: "" })).status, 400);
    assert.equal((await newOrder("sale", { discountVnd: 10_000_000 })).status, 400, "giảm giá quá tiền hàng");
    assert.equal((await newOrder("sale", { paymentMethod: "bitcoin" })).status, 400);
    assert.equal((await newOrder("sale", { items: [{ productId: 999999, unitPriceVnd: 1, quantity: 1 }] })).status, 400);
    assert.equal(Number(((await db.prepare("SELECT COUNT(*) AS n FROM orders").get()) as { n: number }).n), 0);
  });

  it("lên đơn: chép tên sản phẩm, tính tiền, ghi nhật ký, đẩy realtime theo quyền", async () => {
    events.length = 0;
    const r = await newOrder("sale", { paidVnd: 100_000, note: "Giao giờ hành chính" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const o = r.json;
    assert.equal(o.code, orderCode(o.id));
    assert.equal(o.status, "new");
    assert.deepEqual(
      o.items.map((i: any) => [i.name, i.quantity, i.unitPriceVnd]),
      [
        ["Kem dưỡng", 2, 200_000],
        ["Túi quà", 1, 20_000],
      ],
    );
    assert.equal(o.subtotalVnd, 420_000);
    assert.equal(o.totalVnd, 430_000);
    assert.equal(o.paymentState, "partial");
    assert.equal(o.events[0].action, "created");
    assert.equal(await stockOf(pTracked), 5, "đơn mới chưa giữ hàng");

    const rt = events.filter((e) => e.event === "order:updated");
    const who = new Set(rt.map((e) => e.userId));
    assert.ok(who.has(ids.sale!) && who.has(ids.viewer!) && who.has(ids.kho!), "người xem hội thoại và người quản lý đơn hàng đều nhận");
    assert.ok(!who.has(ids.outsider!));
    assert.equal(rt.find((e) => e.userId === ids.viewer)!.payload.phone, "•••••••001", "người không được xem SĐT nhận số đã che");
    assert.equal(rt.find((e) => e.userId === ids.kho)!.payload.phone, "0906000001", "quản lý đơn hàng cần SĐT để giao");

    const list = (await call("viewer", "GET", `/api/conversations/${conv}/orders`)).json;
    assert.equal(list.length, 1);
    assert.equal(list[0].canEdit, false);
  });

  it("xác nhận trừ tồn, huỷ hoàn tồn; không đủ hàng thì báo lỗi và không đổi gì", async () => {
    const o = (await newOrder("sale")).json;
    assert.equal((await call("viewer", "POST", `/api/orders/${o.id}/status`, { status: "confirmed" })).status, 403);
    assert.equal((await call("sale", "POST", `/api/orders/${o.id}/status`, { status: "done" })).status, 409, "Mới → Hoàn thành phải qua xác nhận");

    let r = await call("sale", "POST", `/api/orders/${o.id}/status`, { status: "confirmed" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.stockHeld, true);
    assert.equal(await stockOf(pTracked), 3);

    // Đơn thứ hai cần 4 trong khi còn 3
    const o2 = (await newOrder("sale", { items: [{ productId: pTracked, unitPriceVnd: 200_000, quantity: 4 }, { productId: pFree, unitPriceVnd: 120_000, quantity: 9 }] })).json;
    r = await call("sale", "POST", `/api/orders/${o2.id}/status`, { status: "confirmed" });
    assert.equal(r.status, 409);
    assert.match(r.json.error, /Không đủ hàng: "Kem dưỡng" còn 3/);
    assert.equal(await stockOf(pTracked), 3);
    assert.equal((await call("sale", "GET", `/api/orders/${o2.id}`)).json.status, "new");

    // Sửa món khi đang giữ hàng: hoàn tồn cũ rồi trừ theo món mới
    r = await call("sale", "PUT", `/api/orders/${o.id}`, { items: [{ productId: pTracked, unitPriceVnd: 190_000, quantity: 1 }] });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.subtotalVnd, 190_000);
    assert.equal(await stockOf(pTracked), 4);

    r = await call("sale", "POST", `/api/orders/${o.id}/status`, { status: "cancelled", reason: "Khách đổi ý" });
    assert.equal(r.json.status, "cancelled");
    assert.equal(r.json.cancelReason, "Khách đổi ý");
    assert.equal(await stockOf(pTracked), 5);
    assert.equal((await call("sale", "POST", `/api/orders/${o.id}/status`, { status: "new" })).status, 409, "đơn huỷ không mở lại");
    assert.equal((await call("sale", "PUT", `/api/orders/${o.id}`, { note: "x" })).status, 409);
  });

  it("quản lý đơn hàng xử lý đơn của khách mình không phụ trách; hoàn thành ghi lần mua, huỷ sau đó xoá lần mua", async () => {
    const o = (await newOrder("sale", { status: "confirmed" })).json;
    assert.equal(o.status, "confirmed");
    assert.equal(await stockOf(pTracked), 3);
    assert.equal((await call("kho", "GET", `/api/orders/${o.id}`)).json.canMessage, false);
    assert.equal((await call("kho", "POST", `/api/orders/${o.id}/status`, { status: "shipping" })).status, 200);
    assert.equal((await call("kho", "PUT", `/api/orders/${o.id}`, { discountVnd: 0 })).status, 409, "đang giao: không sửa giá");
    let r = await call("kho", "PUT", `/api/orders/${o.id}`, { paidVnd: 430_000, paymentMethod: "transfer" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.paymentState, "paid");
    r = await call("kho", "POST", `/api/orders/${o.id}/status`, { status: "done" });
    assert.equal(r.status, 200);
    const pur = (await db.prepare("SELECT o.purchase_id, p.amount_vnd, p.note FROM orders o JOIN purchases p ON p.id = o.purchase_id WHERE o.id = ?").get(o.id)) as {
      amount_vnd: number;
      note: string;
    };
    assert.equal(Number(pur.amount_vnd), 430_000);
    assert.equal(pur.note, `Đơn hàng ${o.code}`);
    const care = (await call("sale", "GET", `/api/conversations/${conv}/care`)).json;
    assert.ok(care.purchases.some((p: any) => p.note === `Đơn hàng ${o.code}`), "lần mua hiện ở phần chăm sóc khách");

    // Khách trả hàng: huỷ đơn đã hoàn thành
    r = await call("kho", "POST", `/api/orders/${o.id}/status`, { status: "cancelled" });
    assert.equal(r.status, 200);
    assert.equal(await stockOf(pTracked), 5);
    assert.equal(Number(((await db.prepare("SELECT COUNT(*) AS n FROM purchases").get()) as { n: number }).n), 0);
  });

  it("gửi tóm tắt đơn cho khách qua Zalo", async () => {
    const o = (await newOrder("sale")).json;
    assert.equal((await call("kho", "POST", `/api/orders/${o.id}/send`)).status, 403, "quản lý đơn không phụ trách khách thì không nhắn khách");
    const r = await call("sale", "POST", `/api/orders/${o.id}/send`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.match(r.json.message.text, new RegExp(`Đơn hàng ${o.code}`));
    assert.match(r.json.message.text, /Tổng cộng: 430\.000đ/);
    assert.ok(r.json.order.summarySentAt);
    const out = (await db.prepare("SELECT direction, sent_by_user_id, zalo_msg_id FROM messages WHERE id = ?").get(r.json.message.id)) as { direction: string; sent_by_user_id: number; zalo_msg_id: string | null };
    assert.equal(out.direction, "out");
    assert.equal(Number(out.sent_by_user_id), ids.sale, "gửi qua số Zalo, ghi người gửi");

    // Từ khoá cấm vẫn chặn
    await call("boss", "POST", "/api/keywords", { patterns: "Túi quà" });
    assert.equal((await call("sale", "POST", `/api/orders/${o.id}/send`)).status, 422);
  });

  it("trang danh sách: lọc trạng thái / thanh toán / tìm; nhân viên chỉ thấy đơn của khách mình xem được", async () => {
    let r = await call("boss", "GET", "/api/orders");
    assert.equal(r.status, 200);
    const all = r.json.total;
    assert.ok(all >= 5);
    assert.ok(r.json.byStatus.cancelled.count >= 2);
    r = await call("boss", "GET", "/api/orders?status=cancelled");
    assert.ok(r.json.items.every((o: any) => o.status === "cancelled"));
    assert.equal(r.json.byStatus.new.count, (await call("boss", "GET", "/api/orders?status=new")).json.total, "đếm theo trạng thái không phụ thuộc ô đang lọc");
    r = await call("boss", "GET", `/api/orders?q=${encodeURIComponent(orderCode(r.json.items[0].id))}`);
    assert.equal(r.json.total, 1);
    r = await call("boss", "GET", `/api/orders?q=${encodeURIComponent("hoa")}`);
    assert.equal(r.json.total, all);
    r = await call("boss", "GET", "/api/orders?payment=partial");
    assert.ok(r.json.items.length >= 1 && r.json.items.every((o: any) => o.paymentState === "partial"));
    assert.equal((await call("boss", "GET", "/api/orders?status=xyz")).status, 400);

    assert.equal((await call("outsider", "GET", "/api/orders")).json.total, 0);
    assert.equal((await call("viewer", "GET", "/api/orders")).json.total, all);
    assert.equal((await call("kho", "GET", "/api/orders")).json.total, all);
    assert.equal((await call("outsider", "GET", `/api/orders/${r.json.items[0].id}`)).status, 404);
  });

  it("tồn kho: chỉ quản lý đơn hàng sửa; đồng bộ lại danh mục giữ số tồn", async () => {
    assert.equal((await call("sale", "PUT", `/api/order-products/${pFree}/stock`, { stock: 10 })).status, 403);
    assert.equal((await call("kho", "PUT", `/api/order-products/${pFree}/stock`, { stock: -1 })).status, 400);
    assert.equal((await call("kho", "PUT", `/api/order-products/${pFree}/stock`, { stock: 10 })).status, 200);
    const list = (await call("sale", "GET", "/api/order-products")).json as { id: number; stock: number | null }[];
    assert.equal(list.find((p) => p.id === pFree)!.stock, 10);
    const { saveSourceProducts } = await import("../src/ai/catalog.ts");
    const src = ((await db.prepare("SELECT source_id FROM ai_products WHERE id = ?").get(pFree)) as { source_id: number }).source_id;
    await saveSourceProducts(
      db,
      Number(src),
      [
        { externalId: "p1", name: "Kem dưỡng", price: 210000, catalogName: null, description: null, image: null, url: null },
        { externalId: "p2", name: "Sữa rửa mặt", price: 120000, catalogName: null, description: null, image: null, url: null },
      ],
      null,
    );
    assert.equal(await stockOf(pFree), 10);
    assert.equal(await stockOf(pTracked), 5);
    assert.equal((await call("kho", "PUT", `/api/order-products/${pFree}/stock`, { stock: null })).json.stock, null);
  });
});

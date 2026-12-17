import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import type { ReferralService } from "../care/referral.ts";
import { groupIdsOf, inList } from "../care/customers.ts";
import { now, tx } from "../db.ts";
import { HttpError, bad, body, forbidden, hasPerm, intParam, me, notFound, str, type AuthedUser } from "../http.ts";
import { audienceFor, maskPhone, visibilitySql, type Viewer } from "../permissions.ts";
import { MESSAGE_SELECT, loadConversationFor, messageView, type MessageRow } from "../views.ts";
import { findBannedKeyword } from "./keywords.ts";
import { parseDate } from "./care.ts";
import { moveOrderStock, postStockDoc } from "../orders/stock.ts";
import {
  ORDER_NEXT,
  ORDER_STATUS_LABEL,
  holdsStock,
  isOrderStatus,
  isPaymentMethod,
  itemsEditable,
  orderCode,
  orderSummaryText,
  orderTotals,
  parseOrderCode,
  paymentState,
  type OrderStatus,
  type PaymentMethod,
} from "../orders/shared.ts";

/**
 * Đơn hàng nhân viên lên cho khách ngay trong hội thoại.
 *  - Lên / sửa đơn, đổi trạng thái: người được gửi tin trong hội thoại của khách, HOẶC có quyền "Quản lý đơn hàng".
 *  - Gửi tóm tắt đơn qua Zalo: phải được gửi tin trong hội thoại (như gửi tin thường, kiểm tra từ khoá cấm).
 *  - Danh sách đơn: người có quyền "Quản lý đơn hàng" thấy mọi đơn của đơn vị, nhân viên thấy đơn của khách mình xem được.
 *  - Tồn kho: trừ khi đơn được xác nhận (đang giữ hàng), hoàn khi đơn quay về "Mới" hoặc bị huỷ.
 *  - Hoàn thành: ghi một lần mua (purchases) để chăm sóc khách / giới thiệu bạn bè tính đúng; huỷ đơn đã hoàn thành thì xoá lần mua đó.
 * Mọi thay đổi ghi vào order_events và đẩy realtime "order:updated".
 */

type OrderRow = {
  id: number;
  conversation_id: number;
  status: OrderStatus;
  customer_name: string;
  phone: string | null;
  address: string | null;
  note: string | null;
  subtotal_vnd: number;
  discount_vnd: number;
  shipping_fee_vnd: number;
  total_vnd: number;
  payment_method: PaymentMethod;
  paid_vnd: number;
  stock_held: number;
  purchase_id: number | null;
  cancel_reason: string | null;
  created_by_name: string | null;
  created_at: number;
  updated_by_name: string | null;
  updated_at: number;
  summary_sent_at: number | null;
  conv_name: string;
  conv_avatar: string | null;
  account_name: string;
};
type ItemRow = { id: number; order_id: number; product_id: number | null; name: string; unit_price_vnd: number; quantity: number; image: string | null; stock: number | null };
type ItemInput = { productId: number | null; name: string; unitPriceVnd: number; quantity: number };

const ORDER_SELECT = `SELECT o.*, cu.display_name AS created_by_name, uu.display_name AS updated_by_name,
    COALESCE(NULLIF(c.nickname, ''), c.name) AS conv_name, c.avatar AS conv_avatar, z.display_name AS account_name
  FROM orders o JOIN conversations c ON c.id = o.conversation_id JOIN zalo_accounts z ON z.id = c.zalo_account_id
  LEFT JOIN users cu ON cu.id = o.created_by LEFT JOIN users uu ON uu.id = o.updated_by`;

/** Người xem kèm quyền chức năng (từ yêu cầu, hoặc dựng lại khi đẩy realtime). */
type OrderViewer = Viewer & { perms: readonly string[] };
type Access = { canEdit: boolean; canMessage: boolean; canSeePhone: boolean };

const num = (v: unknown) => Number(v ?? 0);

function money(b: Record<string, unknown>, key: string, fallback = 0): number {
  const v = b[key];
  if (v === undefined || v === null || v === "") return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 100_000_000_000) throw bad(`"${key}" phải là số tiền hợp lệ`);
  return n;
}

export async function orderRoutes(app: FastifyInstance, deps: AppDeps & { referral: ReferralService }): Promise<OrderHub> {
  const { db, manager, referral } = deps;

  const manages = (u: OrderViewer) => hasPerm(u, "ORDER_MANAGE");

  /** Quyền với đơn của một hội thoại. null = không thấy (báo như không tồn tại). */
  const accessFor = async (u: OrderViewer, conversationId: number): Promise<Access | null> => {
    const loaded = await loadConversationFor(db, u, conversationId);
    const m = manages(u);
    if (!loaded && !m) return null;
    return { canEdit: m || !!loaded?.perms.canSend, canMessage: !!loaded?.perms.canSend, canSeePhone: m || !!loaded?.perms.canSeePhone };
  };

  const loadItems = async (orderIds: number[]) => {
    if (!orderIds.length) return new Map<number, ItemRow[]>();
    const rows = (await db
      .prepare(
        `SELECT i.id, i.order_id, i.product_id, i.name, i.unit_price_vnd, i.quantity, p.image, p.stock
         FROM order_items i LEFT JOIN ai_products p ON p.id = i.product_id WHERE i.order_id IN (${inList(orderIds)}) ORDER BY i.order_id, i.position, i.id`,
      )
      .all(...orderIds)) as ItemRow[];
    const map = new Map<number, ItemRow[]>();
    for (const r of rows) {
      const k = Number(r.order_id);
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(r);
    }
    return map;
  };

  const view = (o: OrderRow, items: ItemRow[], a: Access) => {
    const total = num(o.total_vnd);
    const paid = num(o.paid_vnd);
    const status = o.status;
    return {
      id: Number(o.id),
      code: orderCode(Number(o.id)),
      conversationId: Number(o.conversation_id),
      conversationName: o.conv_name,
      conversationAvatar: o.conv_avatar,
      accountName: o.account_name,
      status,
      customerName: o.customer_name,
      phone: a.canSeePhone ? o.phone : maskPhone(o.phone),
      address: o.address,
      note: o.note,
      items: items.map((i) => ({
        id: Number(i.id),
        productId: i.product_id === null ? null : Number(i.product_id),
        name: i.name,
        unitPriceVnd: num(i.unit_price_vnd),
        quantity: Number(i.quantity),
        image: i.image,
      })),
      subtotalVnd: num(o.subtotal_vnd),
      discountVnd: num(o.discount_vnd),
      shippingFeeVnd: num(o.shipping_fee_vnd),
      totalVnd: total,
      paymentMethod: o.payment_method,
      paidVnd: paid,
      paymentState: paymentState(paid, total),
      stockHeld: !!o.stock_held,
      cancelReason: o.cancel_reason,
      createdBy: o.created_by_name,
      createdAt: num(o.created_at),
      updatedBy: o.updated_by_name,
      updatedAt: num(o.updated_at),
      summarySentAt: o.summary_sent_at === null ? null : num(o.summary_sent_at),
      next: ORDER_NEXT[status],
      editable: itemsEditable(status),
      canEdit: a.canEdit,
      canMessage: a.canMessage,
    };
  };

  const loadOrder = async (id: number) => (await db.prepare(`${ORDER_SELECT} WHERE o.id = ?`).get(id)) as OrderRow | undefined;

  const fullView = async (o: OrderRow, a: Access) => {
    const items = (await loadItems([Number(o.id)])).get(Number(o.id)) ?? [];
    const events = (
      (await db
        .prepare(`SELECT e.action, e.detail, e.at, u.display_name AS actor FROM order_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.order_id = ? ORDER BY e.id`)
        .all(o.id)) as { action: string; detail: string | null; at: number; actor: string | null }[]
    ).map((e) => ({ action: e.action, detail: e.detail ? JSON.parse(e.detail) : null, at: num(e.at), actor: e.actor }));
    return { ...view(o, items, a), events };
  };

  /** Đơn kèm quyền của người gọi; không thấy thì 404. */
  const orderFor = async (u: AuthedUser, id: number) => {
    const o = await loadOrder(id);
    if (!o) throw notFound("Không tìm thấy đơn hàng");
    const a = await accessFor(u, Number(o.conversation_id));
    if (!a) throw notFound("Không tìm thấy đơn hàng");
    return { o, a };
  };

  const logEvent = (orderId: number, action: string, actorId: number | null, detail: unknown) =>
    db.prepare("INSERT INTO order_events (order_id, action, detail, actor_id, at) VALUES (?, ?, ?, ?, ?)").run(orderId, action, detail === undefined ? null : JSON.stringify(detail), actorId, now());

  /** Đẩy đơn mới nhất tới người xem được hội thoại và người quản lý đơn hàng (mỗi người theo quyền của mình). */
  const broadcast = async (orderId: number) => {
    const o = await loadOrder(orderId);
    if (!o) return;
    const items = (await loadItems([orderId])).get(orderId) ?? [];
    const audience = new Set((await audienceFor(db, Number(o.conversation_id))).map(Number));
    const managers = (await db
      .prepare(
        `SELECT u.id FROM users u LEFT JOIN positions p ON p.id = u.position_id
         WHERE u.active = 1 AND u.unit_id IS NOT NULL AND (u.role = 'admin' OR 'ORDER_MANAGE' = ANY (p.permissions))`,
      )
      .all()) as { id: number }[];
    for (const m of managers) audience.add(Number(m.id));
    for (const uid of audience) {
      const u = (await db
        .prepare("SELECT u.id, u.role, u.unit_id, p.permissions FROM users u LEFT JOIN positions p ON p.id = u.position_id WHERE u.id = ? AND u.active = 1 AND u.unit_id IS NOT NULL")
        .get(uid)) as { id: number; role: Viewer["role"]; unit_id: number; permissions: string[] | null } | undefined;
      if (!u) continue;
      const viewer: OrderViewer = { id: Number(u.id), role: u.role, unitId: Number(u.unit_id), perms: u.permissions ?? [] };
      const a = await accessFor(viewer, Number(o.conversation_id));
      if (a) manager.notify(viewer.id, "order:updated", view(o, items, a));
    }
  };

  /** Cho các phần khác (hoá đơn, thanh toán) dùng lại: quyền, nhật ký, đẩy realtime; móc sau khi xác nhận đơn. */
  const hub: OrderHub = { orderFor, loadOrder, fullView, logEvent, broadcast, accessFor, hooks: {} };

  // ----- Kiểm tra dữ liệu vào -----

  const parseItems = async (raw: unknown): Promise<ItemInput[]> => {
    if (!Array.isArray(raw) || raw.length === 0) throw bad("Đơn cần ít nhất 1 món");
    if (raw.length > 100) throw bad("Đơn tối đa 100 món");
    const out: ItemInput[] = [];
    for (const r of raw) {
      if (!r || typeof r !== "object") throw bad("Món không hợp lệ");
      const b = r as Record<string, unknown>;
      const productId = b.productId === undefined || b.productId === null || b.productId === "" ? null : intParam(b.productId, "productId");
      let name = typeof b.name === "string" ? b.name.trim() : "";
      if (productId !== null) {
        const p = (await db.prepare("SELECT name FROM ai_products WHERE id = ?").get(productId)) as { name: string } | undefined;
        if (!p) throw bad("Sản phẩm không còn trong danh mục");
        name ||= p.name;
      }
      if (!name) throw bad("Món cần có tên");
      if (name.length > 300) throw bad("Tên món tối đa 300 ký tự");
      const quantity = Number(b.quantity);
      if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 100_000) throw bad(`Số lượng của "${name}" không hợp lệ`);
      out.push({ productId, name, unitPriceVnd: money(b, "unitPriceVnd"), quantity });
    }
    return out;
  };

  type Fields = {
    customerName: string;
    phone: string | null;
    address: string | null;
    note: string | null;
    discountVnd: number;
    shippingFeeVnd: number;
    paymentMethod: PaymentMethod;
    paidVnd: number;
  };
  const parseFields = (b: Record<string, unknown>, prev?: Fields): Fields => {
    const opt = (k: string, max: number, p: string | null | undefined) => (b[k] === undefined ? (p ?? null) : str(b, k, { optional: true, max }) || null);
    const customerName = b.customerName === undefined && prev ? prev.customerName : str(b, "customerName", { max: 200 });
    const phone = opt("phone", 30, prev?.phone);
    if (phone && !/^[0-9+().\s-]{6,30}$/.test(phone)) throw bad("Số điện thoại không hợp lệ");
    const pm = b.paymentMethod === undefined ? (prev?.paymentMethod ?? "cod") : b.paymentMethod;
    if (!isPaymentMethod(pm)) throw bad("Hình thức thanh toán không hợp lệ");
    return {
      customerName,
      phone,
      address: opt("address", 500, prev?.address),
      note: opt("note", 1000, prev?.note),
      discountVnd: money(b, "discountVnd", prev?.discountVnd ?? 0),
      shippingFeeVnd: money(b, "shippingFeeVnd", prev?.shippingFeeVnd ?? 0),
      paymentMethod: pm,
      paidVnd: money(b, "paidVnd", prev?.paidVnd ?? 0),
    };
  };

  // ----- Tồn kho -----

  /** Trừ (sign = -1) hoặc hoàn (sign = 1) tồn kho cho các món của đơn, ghi thành phiếu kho "Theo đơn hàng". */
  const moveStock = (orderId: number, sign: 1 | -1, userId: number) =>
    moveOrderStock(db, orderId, sign, userId, sign < 0 ? `Giữ hàng cho đơn ${orderCode(orderId)}` : `Hoàn hàng từ đơn ${orderCode(orderId)}`);

  /** Huỷ hoá đơn đang hiệu lực của đơn (đơn đổi tiền / bị huỷ): xuất lại hoá đơn mới khi cần. */
  const voidInvoice = async (orderId: number, reason: string, userId: number) => {
    const r = (await db
      .prepare("UPDATE invoices SET status = 'void', voided_at = ?, void_reason = ? WHERE order_id = ? AND status = 'issued' RETURNING id")
      .get(now(), reason, orderId)) as { id: number } | undefined;
    if (r) await logEvent(orderId, "invoice_void", userId, { invoiceId: Number(r.id), reason });
  };

  const writeItems = async (orderId: number, items: ItemInput[]) => {
    await db.prepare("DELETE FROM order_items WHERE order_id = ?").run(orderId);
    let pos = 0;
    for (const i of items) {
      await db
        .prepare("INSERT INTO order_items (order_id, product_id, name, unit_price_vnd, quantity, position) VALUES (?, ?, ?, ?, ?, ?)")
        .run(orderId, i.productId, i.name, i.unitPriceVnd, i.quantity, pos++);
    }
  };

  const itemsOf = async (orderId: number) =>
    ((await db.prepare("SELECT product_id, name, unit_price_vnd, quantity FROM order_items WHERE order_id = ? ORDER BY position, id").all(orderId)) as {
      product_id: number | null;
      name: string;
      unit_price_vnd: number;
      quantity: number;
    }[]).map((i) => ({ productId: i.product_id === null ? null : Number(i.product_id), name: i.name, unitPriceVnd: num(i.unit_price_vnd), quantity: Number(i.quantity) }));

  // ----- Sản phẩm để chọn khi lên đơn & tồn kho -----

  app.get("/order-products", async (req) => {
    me(req);
    const rows = (await db
      .prepare("SELECT id, catalog_name, name, price, image, stock, enabled, sku, unit_name FROM ai_products ORDER BY catalog_name NULLS LAST, name LIMIT 3000")
      .all()) as { id: number; catalog_name: string | null; name: string; price: number; image: string | null; stock: number | null; enabled: number; sku: string | null; unit_name: string | null }[];
    return rows.map((p) => ({
      id: Number(p.id),
      catalogName: p.catalog_name,
      name: p.name,
      price: num(p.price),
      image: p.image,
      stock: p.stock === null ? null : Number(p.stock),
      enabled: !!p.enabled,
      sku: p.sku,
      unitName: p.unit_name,
    }));
  });

  /** Đặt tồn kho của một sản phẩm (ghi phiếu kiểm kê với phần chênh lệch). null = không theo dõi tồn. */
  app.put("/order-products/:id/stock", async (req) => {
    const u = me(req);
    if (!hasPerm(u, "ORDER_MANAGE") && !hasPerm(u, "STOCK_MANAGE")) throw forbidden();
    const b = body(req);
    let stock: number | null = null;
    if (b.stock !== null && b.stock !== undefined && b.stock !== "") {
      stock = Number(b.stock);
      if (!Number.isInteger(stock) || stock < 0 || stock > 100_000_000) throw bad("Số tồn không hợp lệ");
    }
    const id = intParam((req.params as { id: string }).id);
    await tx(db, async () => {
      const p = (await db.prepare("SELECT stock FROM ai_products WHERE id = ? FOR UPDATE").get(id)) as { stock: number | null } | undefined;
      if (!p) throw notFound("Không tìm thấy sản phẩm");
      if (stock === null) {
        await db.prepare("UPDATE ai_products SET stock = NULL WHERE id = ?").run(id);
        return;
      }
      const cur = p.stock === null ? 0 : Number(p.stock);
      await postStockDoc(db, { kind: "adjust", userId: u.id, note: "Sửa nhanh số tồn", lines: [{ productId: id, delta: stock - cur }] });
    });
    return { ok: true, stock };
  });

  // ----- Đơn của một khách (bảng bên phải khung chat) -----

  app.get("/conversations/:id/orders", async (req) => {
    const u = me(req);
    const id = intParam((req.params as { id: string }).id);
    const a = await accessFor(u, id);
    if (!a) throw notFound("Không tìm thấy hội thoại hoặc bạn không có quyền xem");
    // Khách gộp theo SĐT: đơn của mọi hội thoại cùng khách (chỉ những hội thoại người này xem được)
    const ids: number[] = [];
    const access = new Map<number, Access>();
    for (const cid of await groupIdsOf(db, id)) {
      const ca = cid === id ? a : await accessFor(u, cid);
      if (ca) {
        ids.push(cid);
        access.set(cid, ca);
      }
    }
    const rows = (await db.prepare(`${ORDER_SELECT} WHERE o.conversation_id IN (${inList(ids)}) ORDER BY o.id DESC LIMIT 50`).all(...ids)) as OrderRow[];
    const items = await loadItems(rows.map((r) => Number(r.id)));
    return rows.map((r) => view(r, items.get(Number(r.id)) ?? [], access.get(Number(r.conversation_id))!));
  });

  app.post("/conversations/:id/orders", async (req) => {
    const u = me(req);
    const id = intParam((req.params as { id: string }).id);
    const a = await accessFor(u, id);
    if (!a) throw notFound("Không tìm thấy hội thoại hoặc bạn không có quyền xem");
    if (!a.canEdit) throw forbidden("Bạn chỉ có quyền xem hội thoại này");
    const c = (await db.prepare("SELECT thread_type FROM conversations WHERE id = ?").get(id)) as { thread_type: number };
    if (c.thread_type !== 0) throw bad("Chỉ lên đơn cho hội thoại cá nhân");
    const b = body(req);
    const items = await parseItems(b.items);
    const f = parseFields(b);
    const confirm = b.status === "confirmed";
    if (b.status !== undefined && b.status !== "new" && !confirm) throw bad("Đơn mới chỉ ở trạng thái Mới hoặc Đã xác nhận");
    const t = await totalsChecked(items, f);
    const orderId = await tx(db, async () => {
      const row = (await db
        .prepare(
          `INSERT INTO orders (conversation_id, status, customer_name, phone, address, note, subtotal_vnd, discount_vnd, shipping_fee_vnd, total_vnd,
             payment_method, paid_vnd, created_by, created_at, updated_by, updated_at)
           VALUES (?, 'new', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        )
        .get(id, f.customerName, f.phone, f.address, f.note, t.subtotalVnd, t.discountVnd, t.shippingFeeVnd, t.totalVnd, f.paymentMethod, f.paidVnd, u.id, now(), u.id, now())) as {
        id: number;
      };
      const oid = Number(row.id);
      await writeItems(oid, items);
      await logEvent(oid, "created", u.id, { totalVnd: t.totalVnd, items: items.length });
      if (confirm) {
        await moveStock(oid, -1, u.id);
        await db.prepare("UPDATE orders SET status = 'confirmed', stock_held = 1 WHERE id = ?").run(oid);
        await logEvent(oid, "status", u.id, { from: "new", to: "confirmed" });
      }
      return oid;
    });
    if (confirm) await hub.hooks.afterConfirm?.(orderId, u.id);
    await broadcast(orderId);
    return fullView((await loadOrder(orderId))!, a);
  });

  async function totalsChecked(items: ItemInput[], f: Fields) {
    const t = orderTotals(items, f.discountVnd, f.shippingFeeVnd);
    if (f.discountVnd > t.subtotalVnd) throw bad("Giảm giá không được lớn hơn tiền hàng");
    if (f.paidVnd > t.totalVnd) throw bad("Số tiền đã thanh toán lớn hơn tổng đơn");
    return t;
  }

  // ----- Danh sách đơn (trang Đơn hàng) -----

  app.get("/orders", async (req) => {
    const u = me(req);
    const q = req.query as Record<string, string | undefined>;
    const where: string[] = ["o.unit_id = :unit"];
    const params: Record<string, unknown> = { uid: u.id, unit: u.unitId };
    if (!manages(u)) where.push(`o.conversation_id IN (SELECT c.id FROM conversations c WHERE ${visibilitySql(u)})`);
    if (q.payment === "unpaid") where.push("o.paid_vnd = 0");
    else if (q.payment === "partial") where.push("o.paid_vnd > 0 AND o.paid_vnd < o.total_vnd");
    else if (q.payment === "paid") where.push("o.paid_vnd >= o.total_vnd AND o.paid_vnd > 0");
    if (q.mine === "1") where.push("o.created_by = :uid");
    const day = 86_400_000;
    if (q.from) {
      const t = parseDate(q.from);
      if (t === null) throw bad("Ngày bắt đầu không hợp lệ");
      params.from = t - 12 * 3_600_000; // mốc 00:00 giờ VN
      where.push("o.created_at >= :from");
    }
    if (q.to) {
      const t = parseDate(q.to);
      if (t === null) throw bad("Ngày kết thúc không hợp lệ");
      params.to = t - 12 * 3_600_000 + day;
      where.push("o.created_at < :to");
    }
    const term = (q.q ?? "").trim();
    if (term) {
      const id = parseOrderCode(term);
      const digits = term.replace(/\D/g, "");
      const parts = ["o.customer_name ILIKE :q", "c.name ILIKE :q", "c.nickname ILIKE :q", "o.address ILIKE :q"];
      params.q = `%${term.replace(/[%_\\]/g, "")}%`;
      if (id !== null) {
        parts.push("o.id = :oid");
        params.oid = id;
      }
      // Tìm theo SĐT chỉ dành cho người được xem SĐT (tránh dò số qua ô tìm kiếm)
      if (digits.length >= 6 && (manages(u) || u.role === "admin")) {
        parts.push("regexp_replace(COALESCE(o.phone, ''), '\\D', '', 'g') LIKE :p");
        params.p = `%${digits.replace(/^84/, "")}%`;
      }
      where.push(`(${parts.join(" OR ")})`);
    }
    // Số đơn theo trạng thái (cho các ô lọc) tính trước khi lọc theo trạng thái
    const base = `WHERE ${where.join(" AND ")}`;
    if (q.status) {
      if (!isOrderStatus(q.status)) throw bad("Trạng thái không hợp lệ");
      where.push("o.status = :status");
      params.status = q.status;
    }
    const W = `WHERE ${where.join(" AND ")}`;
    const pageSize = Math.min(Math.max(Number(q.pageSize) || 30, 1), 100);
    const page = Math.max(Number(q.page) || 1, 1);
    const from = `FROM orders o JOIN conversations c ON c.id = o.conversation_id`;
    const total = Number(((await db.prepare(`SELECT COUNT(*) AS n ${from} ${W}`).get(params)) as { n: number }).n);
    const sums = (await db
      .prepare(`SELECT o.status, COUNT(*) AS n, COALESCE(SUM(o.total_vnd), 0) AS v ${from} ${base} GROUP BY o.status`)
      .all(params)) as { status: OrderStatus; n: number; v: number }[];
    const rows = (await db
      .prepare(`${ORDER_SELECT} ${W} ORDER BY o.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`)
      .all(params)) as OrderRow[];
    const items = await loadItems(rows.map((r) => Number(r.id)));
    const access = new Map<number, Access>();
    const out = [];
    for (const r of rows) {
      const cid = Number(r.conversation_id);
      if (!access.has(cid)) access.set(cid, (await accessFor(u, cid)) ?? { canEdit: false, canMessage: false, canSeePhone: false });
      out.push(view(r, items.get(Number(r.id)) ?? [], access.get(cid)!));
    }
    return {
      items: out,
      total,
      page,
      pageSize,
      byStatus: Object.fromEntries(sums.map((s) => [s.status, { count: Number(s.n), totalVnd: num(s.v) }])),
    };
  });

  app.get("/orders/:id", async (req) => {
    const { o, a } = await orderFor(me(req), intParam((req.params as { id: string }).id));
    return fullView(o, a);
  });

  /** Sửa đơn: món / giá chỉ sửa được khi đơn chưa đi giao; thông tin giao hàng, ghi chú, thanh toán sửa được tới khi hoàn thành. */
  app.put("/orders/:id", async (req) => {
    const u = me(req);
    const id = intParam((req.params as { id: string }).id);
    const { o, a } = await orderFor(u, id);
    if (!a.canEdit) throw forbidden("Bạn chỉ có quyền xem đơn này");
    if (o.status === "cancelled") throw new HttpError(409, "Đơn đã huỷ, không sửa được");
    const b = body(req);
    const prev: Fields = {
      customerName: o.customer_name,
      phone: o.phone,
      address: o.address,
      note: o.note,
      discountVnd: num(o.discount_vnd),
      shippingFeeVnd: num(o.shipping_fee_vnd),
      paymentMethod: o.payment_method,
      paidVnd: num(o.paid_vnd),
    };
    // Người không được xem SĐT nhận số đã che; gửi lại nguyên số che thì giữ số cũ
    if (!a.canSeePhone && b.phone !== undefined && b.phone === maskPhone(o.phone)) delete b.phone;
    const f = parseFields(b, prev);
    const changeItems = b.items !== undefined;
    const moneyChanged = f.discountVnd !== prev.discountVnd || f.shippingFeeVnd !== prev.shippingFeeVnd;
    if ((changeItems || moneyChanged) && !itemsEditable(o.status)) throw new HttpError(409, `Đơn ${ORDER_STATUS_LABEL[o.status].toLowerCase()}: không sửa món hay giá được nữa`);
    const items = changeItems ? await parseItems(b.items) : await itemsOf(id);
    const t = await totalsChecked(items, f);
    await tx(db, async () => {
      if (changeItems) {
        if (o.stock_held) await moveStock(id, 1, u.id);
        await writeItems(id, items);
        if (o.stock_held) await moveStock(id, -1, u.id);
      }
      await db
        .prepare(
          `UPDATE orders SET customer_name = ?, phone = ?, address = ?, note = ?, subtotal_vnd = ?, discount_vnd = ?, shipping_fee_vnd = ?, total_vnd = ?,
             payment_method = ?, paid_vnd = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
        )
        .run(f.customerName, f.phone, f.address, f.note, t.subtotalVnd, t.discountVnd, t.shippingFeeVnd, t.totalVnd, f.paymentMethod, f.paidVnd, u.id, now(), id);
      // Đơn đã hoàn thành: lần mua đã ghi theo số tiền mới
      if (o.purchase_id) await db.prepare("UPDATE purchases SET amount_vnd = ? WHERE id = ?").run(t.totalVnd, o.purchase_id);
      if ((changeItems || moneyChanged) && t.totalVnd !== num(o.total_vnd)) await voidInvoice(id, "Đơn đổi tiền", u.id);
      const paymentChanged = f.paidVnd !== prev.paidVnd || f.paymentMethod !== prev.paymentMethod;
      if (paymentChanged) await logEvent(id, "payment", u.id, { paymentMethod: f.paymentMethod, paidVnd: f.paidVnd });
      if (changeItems || moneyChanged || f.customerName !== prev.customerName || f.phone !== prev.phone || f.address !== prev.address || f.note !== prev.note)
        await logEvent(id, "updated", u.id, { totalVnd: t.totalVnd });
    });
    await broadcast(id);
    return fullView((await loadOrder(id))!, a);
  });

  app.post("/orders/:id/status", async (req) => {
    const u = me(req);
    const id = intParam((req.params as { id: string }).id);
    const { o, a } = await orderFor(u, id);
    if (!a.canEdit) throw forbidden("Bạn chỉ có quyền xem đơn này");
    const b = body(req);
    const to = b.status;
    if (!isOrderStatus(to)) throw bad("Trạng thái không hợp lệ");
    if (!ORDER_NEXT[o.status].includes(to)) throw new HttpError(409, `Không chuyển được đơn từ "${ORDER_STATUS_LABEL[o.status]}" sang "${ORDER_STATUS_LABEL[to]}"`);
    const reason = to === "cancelled" ? str(b, "reason", { optional: true, max: 300 }) || null : null;
    const t = now();
    await tx(db, async () => {
      // Khoá dòng đơn: hai người bấm cùng lúc không trừ / hoàn tồn hai lần
      const cur = (await db.prepare("SELECT status, stock_held, purchase_id FROM orders WHERE id = ? FOR UPDATE").get(id)) as {
        status: OrderStatus;
        stock_held: number;
        purchase_id: number | null;
      };
      if (cur.status !== o.status) throw new HttpError(409, "Đơn vừa được người khác cập nhật, tải lại để xem");
      let held = !!cur.stock_held;
      if (holdsStock(to) && !held) {
        await moveStock(id, -1, u.id);
        held = true;
      } else if (!holdsStock(to) && held) {
        await moveStock(id, 1, u.id);
        held = false;
      }
      let purchaseId = cur.purchase_id === null ? null : Number(cur.purchase_id);
      if (to === "done" && purchaseId === null) {
        purchaseId = Number(
          ((await db
            .prepare(
              "INSERT INTO purchases (conversation_id, service_id, amount_vnd, performed_at, note, source, created_by, created_at) VALUES (?, NULL, ?, ?, ?, 'manual', ?, ?) RETURNING id",
            )
            .get(o.conversation_id, o.total_vnd, t, `Đơn hàng ${orderCode(id)}`, u.id, t)) as { id: number }).id,
        );
      }
      if (to === "cancelled" && purchaseId !== null) {
        await db.prepare("UPDATE orders SET purchase_id = NULL WHERE id = ?").run(id);
        await db.prepare("DELETE FROM purchases WHERE id = ?").run(purchaseId);
        purchaseId = null;
      }
      await db
        .prepare("UPDATE orders SET status = ?, stock_held = ?, purchase_id = ?, cancel_reason = ?, updated_by = ?, updated_at = ? WHERE id = ?")
        .run(to, held ? 1 : 0, purchaseId, to === "cancelled" ? reason : null, u.id, t, id);
      await logEvent(id, "status", u.id, { from: o.status, to, ...(reason ? { reason } : {}) });
      if (to === "cancelled") await voidInvoice(id, "Đơn bị huỷ", u.id);
    });
    if (to === "confirmed") await hub.hooks.afterConfirm?.(id, u.id);
    if (to === "done") await referral.onPurchase(Number(o.conversation_id));
    await broadcast(id);
    return fullView((await loadOrder(id))!, a);
  });

  /** Gửi tóm tắt đơn cho khách qua Zalo, bằng chính số Zalo của hội thoại. */
  app.post("/orders/:id/send", async (req) => {
    const u = me(req);
    const id = intParam((req.params as { id: string }).id);
    const { o, a } = await orderFor(u, id);
    if (!a.canMessage) throw forbidden("Bạn không có quyền gửi tin trong hội thoại của khách này");
    const conv = (await db.prepare("SELECT zalo_account_id FROM conversations WHERE id = ?").get(o.conversation_id)) as { zalo_account_id: number };
    const items = await itemsOf(id);
    const text = orderSummaryText({
      id,
      status: o.status,
      items,
      subtotalVnd: num(o.subtotal_vnd),
      discountVnd: num(o.discount_vnd),
      shippingFeeVnd: num(o.shipping_fee_vnd),
      totalVnd: num(o.total_vnd),
      paymentMethod: o.payment_method,
      paidVnd: num(o.paid_vnd),
      customerName: o.customer_name,
      phone: o.phone,
      address: o.address,
      note: o.note,
    });
    const banned = await findBannedKeyword(db, conv.zalo_account_id, text);
    if (banned) {
      await db.prepare("INSERT INTO blocked_send_log (conversation_id, user_id, keyword, text, at) VALUES (?, ?, ?, ?, ?)").run(o.conversation_id, u.id, banned, text, now());
      throw new HttpError(422, `Tóm tắt đơn chứa từ khoá bị cấm: "${banned}"`);
    }
    let messageId: number;
    try {
      messageId = await manager.sendText(Number(o.conversation_id), u.id, text);
    } catch (e) {
      throw new HttpError(502, e instanceof Error ? e.message : "Gửi tin thất bại");
    }
    await db.prepare("UPDATE orders SET summary_sent_at = ? WHERE id = ?").run(now(), id);
    await logEvent(id, "sent", u.id, undefined);
    await broadcast(id);
    const msg = (await db.prepare(`${MESSAGE_SELECT} WHERE m.id = ?`).get(messageId)) as MessageRow;
    return { order: await fullView((await loadOrder(id))!, a), message: messageView(msg, a.canSeePhone) };
  });
  return hub;
}

export type OrderHub = {
  orderFor: (u: AuthedUser, id: number) => Promise<{ o: OrderRow; a: Access }>;
  loadOrder: (id: number) => Promise<OrderRow | undefined>;
  fullView: (o: OrderRow, a: Access) => Promise<unknown>;
  logEvent: (orderId: number, action: string, actorId: number | null, detail: unknown) => Promise<unknown>;
  broadcast: (orderId: number) => Promise<void>;
  accessFor: (u: OrderViewer, conversationId: number) => Promise<Access | null>;
  /** Sau khi đơn chuyển sang "Đã xác nhận" (đã ghi xong): VD tự xuất và gửi hoá đơn. Lỗi tự xử lý bên trong. */
  hooks: { afterConfirm?: (orderId: number, userId: number) => Promise<void> };
};
export type { OrderRow, Access, OrderViewer };

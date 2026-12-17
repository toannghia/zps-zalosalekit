import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { AppDeps } from "../app.ts";
import { now, runAsSystem, setRequestScope, tx } from "../db.ts";
import { HttpError, bad, body, bool, forbidden, hasPerm, intParam, me, notFound, requirePerm, str, type AuthedUser } from "../http.ts";
import { maskPhone, visibilitySql } from "../permissions.ts";
import { findBannedKeyword } from "./keywords.ts";
import { parseDate } from "./care.ts";
import { isPaymentMethod, orderCode, paymentState, parseOrderCode, type OrderLine, type PaymentMethod } from "../orders/shared.ts";
import {
  bankLabel,
  findPaymentRef,
  invoiceCode,
  invoiceText,
  isAccountNo,
  isBin,
  paidText,
  plainText,
  vietQrPayload,
  type BankAccount,
} from "../orders/payment.ts";
import { qrPng } from "../orders/qrcode.ts";
import type { Access, OrderHub, OrderRow } from "./orders.ts";

/**
 * Hoá đơn bán hàng và thanh toán của đơn.
 *  - Hoá đơn chụp lại món + tiền của đơn lúc xuất (mã HD000123). Đơn đổi tiền hoặc bị huỷ → hoá đơn tự huỷ (routes/orders.ts).
 *  - Gửi hoá đơn cho khách qua Zalo: tin hoá đơn + ảnh mã VietQR (đúng số tiền còn phải trả, nội dung = mã hoá đơn).
 *    Tự động: bật "Tự gửi hoá đơn khi xác nhận đơn" trong Cài đặt thanh toán.
 *  - Thanh toán: ghi tay, hoặc tự động khi ngân hàng báo tiền về (webhook SePay / Casso, khớp mã HD/DH trong nội dung CK);
 *    nhận đủ tiền thì có thể tự nhắn cảm ơn khách.
 *  - Cài đặt (tài khoản nhận tiền, tự động gửi) do người có quyền "Thông tin đơn vị" sửa: đổi tài khoản nhận tiền là thao tác nhạy cảm.
 */

type SalesSettings = { bank: BankAccount | null; autoSendOnConfirm: boolean; thankOnPaid: boolean; invoiceFooter: string | null };
type WebhookSetting = { tokenHash: string; last4: string; createdAt: number };
const DEFAULTS: SalesSettings = { bank: null, autoSendOnConfirm: false, thankOnPaid: true, invoiceFooter: "Cảm ơn quý khách đã mua hàng!" };

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const num = (v: unknown) => Number(v ?? 0);
const dataUrl = (png: Buffer) => `data:image/png;base64,${png.toString("base64")}`;

type InvoiceRow = {
  id: number;
  order_id: number;
  status: "issued" | "void";
  items_json: string;
  subtotal_vnd: number;
  discount_vnd: number;
  shipping_fee_vnd: number;
  total_vnd: number;
  customer_name: string;
  phone: string | null;
  address: string | null;
  issued_by: number | null;
  issued_by_name: string | null;
  issued_at: number;
  sent_at: number | null;
  voided_at: number | null;
  void_reason: string | null;
  paid_vnd: number;
  order_total: number;
  payment_method: PaymentMethod;
  conversation_id: number;
  conv_name: string;
  order_status: string;
};
const INVOICE_SELECT = `SELECT i.*, u.display_name AS issued_by_name, o.paid_vnd, o.total_vnd AS order_total, o.payment_method, o.conversation_id,
    o.status AS order_status, COALESCE(NULLIF(c.nickname, ''), c.name) AS conv_name
  FROM invoices i JOIN orders o ON o.id = i.order_id JOIN conversations c ON c.id = o.conversation_id LEFT JOIN users u ON u.id = i.issued_by`;

export async function invoiceRoutes(app: FastifyInstance, deps: AppDeps & { orders: OrderHub }) {
  const { db, manager, orders } = deps;

  // ----- Cài đặt -----

  const getSettings = async (): Promise<SalesSettings> => {
    const r = (await db.prepare("SELECT value FROM settings WHERE key = 'sales'").get()) as { value: string } | undefined;
    return r ? { ...DEFAULTS, ...(JSON.parse(r.value) as Partial<SalesSettings>) } : { ...DEFAULTS };
  };
  const getWebhook = async () => {
    const r = (await db.prepare("SELECT value FROM settings WHERE key = 'payment_webhook'").get()) as { value: string } | undefined;
    return r ? (JSON.parse(r.value) as WebhookSetting) : null;
  };
  const putSetting = (key: string, value: unknown) =>
    db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(unit_id, key) DO UPDATE SET value = excluded.value").run(key, JSON.stringify(value));

  const settingsView = async () => {
    const s = await getSettings();
    const w = await getWebhook();
    return {
      ...s,
      bankLabel: s.bank ? bankLabel(s.bank.bin) : null,
      previewQr: s.bank ? dataUrl(qrPng(vietQrPayload(s.bank, 0, ""), 6).png) : null,
      webhook: w ? { enabled: true, last4: w.last4, createdAt: w.createdAt } : { enabled: false },
    };
  };

  app.get("/sales-settings", async (req) => {
    const u = me(req);
    if (!hasPerm(u, "UNIT_MANAGE") && !hasPerm(u, "ORDER_MANAGE")) throw forbidden();
    return settingsView();
  });

  app.put("/sales-settings", async (req) => {
    requirePerm(req, "UNIT_MANAGE");
    const b = body(req);
    const s = await getSettings();
    if (b.bank !== undefined) {
      if (b.bank === null) s.bank = null;
      else {
        const k = (b.bank ?? {}) as Record<string, unknown>;
        const bin = str(k, "bin", { max: 6 });
        const accountNo = str(k, "accountNo", { max: 19 }).replace(/\s+/g, "");
        const accountName = plainText(str(k, "accountName", { max: 100 }), 100).toUpperCase();
        if (!isBin(bin)) throw bad("Mã ngân hàng (BIN) gồm 6 số");
        if (!isAccountNo(accountNo)) throw bad("Số tài khoản không hợp lệ");
        if (!accountName) throw bad("Cần tên chủ tài khoản");
        s.bank = { bin, accountNo, accountName };
      }
    }
    s.autoSendOnConfirm = bool(b, "autoSendOnConfirm", s.autoSendOnConfirm);
    s.thankOnPaid = bool(b, "thankOnPaid", s.thankOnPaid);
    if (b.invoiceFooter !== undefined) s.invoiceFooter = str(b, "invoiceFooter", { optional: true, max: 500 }) || null;
    if (s.autoSendOnConfirm && !s.bank) throw bad("Cần nhập tài khoản nhận tiền trước khi bật tự gửi hoá đơn kèm mã QR");
    await putSetting("sales", s);
    return settingsView();
  });

  /** Khoá webhook ngân hàng mới (khoá cũ hết hiệu lực). Chỉ hiện MỘT lần. */
  app.post("/sales-settings/webhook-token", async (req) => {
    requirePerm(req, "UNIT_MANAGE");
    const token = `zpspay_${crypto.randomBytes(24).toString("base64url")}`;
    const w: WebhookSetting = { tokenHash: sha256(token), last4: token.slice(-4), createdAt: now() };
    await putSetting("payment_webhook", w);
    return { token, last4: w.last4, createdAt: w.createdAt };
  });
  app.delete("/sales-settings/webhook-token", async (req) => {
    requirePerm(req, "UNIT_MANAGE");
    await db.prepare("DELETE FROM settings WHERE key = 'payment_webhook'").run();
    return { ok: true };
  });

  // ----- Hoá đơn -----

  const loadInvoice = async (id: number) => (await db.prepare(`${INVOICE_SELECT} WHERE i.id = ?`).get(id)) as InvoiceRow | undefined;
  const currentInvoice = async (orderId: number) =>
    (await db.prepare(`${INVOICE_SELECT} WHERE i.order_id = ? AND i.status = 'issued'`).get(orderId)) as InvoiceRow | undefined;

  const view = (i: InvoiceRow, canSeePhone: boolean, s: SalesSettings) => {
    const total = num(i.total_vnd);
    const paid = num(i.paid_vnd);
    const due = Math.max(total - paid, 0);
    const qrOn = i.status === "issued" && due > 0 && !!s.bank;
    return {
      id: Number(i.id),
      code: invoiceCode(Number(i.id)),
      orderId: Number(i.order_id),
      orderCode: orderCode(Number(i.order_id)),
      conversationId: Number(i.conversation_id),
      conversationName: i.conv_name,
      status: i.status,
      items: JSON.parse(i.items_json) as OrderLine[],
      subtotalVnd: num(i.subtotal_vnd),
      discountVnd: num(i.discount_vnd),
      shippingFeeVnd: num(i.shipping_fee_vnd),
      totalVnd: total,
      paidVnd: paid,
      dueVnd: due,
      paymentState: paymentState(paid, total),
      paymentMethod: i.payment_method,
      customerName: i.customer_name,
      phone: canSeePhone ? i.phone : maskPhone(i.phone),
      address: i.address,
      issuedBy: i.issued_by_name,
      issuedAt: num(i.issued_at),
      sentAt: i.sent_at === null ? null : num(i.sent_at),
      voidedAt: i.voided_at === null ? null : num(i.voided_at),
      voidReason: i.void_reason,
      qr: qrOn
        ? {
            dataUrl: dataUrl(qrPng(vietQrPayload(s.bank!, due, invoiceCode(Number(i.id))), 6).png),
            bankLabel: bankLabel(s.bank!.bin),
            accountNo: s.bank!.accountNo,
            accountName: s.bank!.accountName,
            amountVnd: due,
            content: invoiceCode(Number(i.id)),
          }
        : null,
    };
  };

  /** Xuất hoá đơn cho đơn: huỷ hoá đơn cũ (nếu có) rồi chụp món + tiền hiện tại. */
  const issue = async (o: OrderRow, userId: number) =>
    tx(db, async () => {
      const cur = (await db.prepare("SELECT status FROM orders WHERE id = ? FOR UPDATE").get(o.id)) as { status: string };
      if (cur.status === "cancelled") throw new HttpError(409, "Đơn đã huỷ, không xuất hoá đơn được");
      await db
        .prepare("UPDATE invoices SET status = 'void', voided_at = ?, void_reason = 'Xuất hoá đơn mới' WHERE order_id = ? AND status = 'issued'")
        .run(now(), o.id);
      const items = (await db.prepare("SELECT name, unit_price_vnd, quantity FROM order_items WHERE order_id = ? ORDER BY position, id").all(o.id)) as {
        name: string;
        unit_price_vnd: number;
        quantity: number;
      }[];
      const fresh = (await orders.loadOrder(Number(o.id)))!;
      const r = (await db
        .prepare(
          `INSERT INTO invoices (order_id, items_json, subtotal_vnd, discount_vnd, shipping_fee_vnd, total_vnd, customer_name, phone, address, issued_by, issued_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        )
        .get(
          o.id,
          JSON.stringify(items.map((x) => ({ name: x.name, unitPriceVnd: num(x.unit_price_vnd), quantity: Number(x.quantity) }))),
          fresh.subtotal_vnd,
          fresh.discount_vnd,
          fresh.shipping_fee_vnd,
          fresh.total_vnd,
          fresh.customer_name,
          fresh.phone,
          fresh.address,
          userId,
          now(),
        )) as { id: number };
      await orders.logEvent(Number(o.id), "invoice", userId, { invoiceId: Number(r.id) });
      return Number(r.id);
    });

  /** Hoá đơn hiện hành còn khớp tiền của đơn thì dùng lại, không thì xuất mới. */
  const ensureInvoice = async (o: OrderRow, userId: number) => {
    const cur = await currentInvoice(Number(o.id));
    if (cur && num(cur.total_vnd) === num(o.total_vnd)) return Number(cur.id);
    return issue(o, userId);
  };

  const shopName = async (orderId: number) => {
    const r = (await db.prepare("SELECT name FROM units WHERE id = (SELECT unit_id FROM orders WHERE id = ?)").get(orderId)) as { name: string } | undefined;
    return r?.name ?? "Shop";
  };

  /** Gửi hoá đơn (và mã QR nếu còn phải trả) cho khách bằng số Zalo của hội thoại. */
  const sendInvoice = async (o: OrderRow, userId: number, auto: boolean) => {
    const invoiceId = await ensureInvoice(o, userId);
    const inv = (await loadInvoice(invoiceId))!;
    const s = await getSettings();
    const due = Math.max(num(inv.total_vnd) - num(inv.paid_vnd), 0);
    const text = invoiceText({
      id: invoiceId,
      orderId: Number(o.id),
      issuedAt: num(inv.issued_at),
      shopName: await shopName(Number(o.id)),
      items: JSON.parse(inv.items_json) as OrderLine[],
      subtotalVnd: num(inv.subtotal_vnd),
      discountVnd: num(inv.discount_vnd),
      shippingFeeVnd: num(inv.shipping_fee_vnd),
      totalVnd: num(inv.total_vnd),
      paidVnd: num(inv.paid_vnd),
      paymentMethod: inv.payment_method,
      customerName: inv.customer_name,
      bank: s.bank,
      footer: s.invoiceFooter,
    });
    const conv = (await db.prepare("SELECT zalo_account_id FROM conversations WHERE id = ?").get(o.conversation_id)) as { zalo_account_id: number };
    const banned = await findBannedKeyword(db, conv.zalo_account_id, text);
    if (banned) {
      await db.prepare("INSERT INTO blocked_send_log (conversation_id, user_id, keyword, text, at) VALUES (?, ?, ?, ?, ?)").run(o.conversation_id, userId, banned, text, now());
      throw new HttpError(422, `Hoá đơn chứa từ khoá bị cấm: "${banned}"`);
    }
    const messageIds: number[] = [];
    try {
      messageIds.push(await manager.sendText(Number(o.conversation_id), userId, text));
      if (due > 0 && s.bank) {
        const { png, width } = qrPng(vietQrPayload(s.bank, due, invoiceCode(invoiceId)), 10);
        messageIds.push(await manager.sendFile(Number(o.conversation_id), userId, { data: png, filename: `${invoiceCode(invoiceId)}.png`, kind: "image", width, height: width }));
      }
    } catch (e) {
      throw new HttpError(502, e instanceof Error ? e.message : "Gửi tin thất bại");
    }
    await db.prepare("UPDATE invoices SET sent_at = ? WHERE id = ?").run(now(), invoiceId);
    await db.prepare("UPDATE orders SET summary_sent_at = ? WHERE id = ?").run(now(), o.id);
    await orders.logEvent(Number(o.id), "invoice_sent", userId, { invoiceId, auto, qr: due > 0 && !!s.bank });
    return { invoiceId, messageIds };
  };

  // Tự gửi hoá đơn khi đơn được xác nhận (nếu bật). Lỗi không chặn việc xác nhận đơn: ghi vào lịch sử đơn.
  orders.hooks.afterConfirm = async (orderId, userId) => {
    const s = await getSettings();
    if (!s.autoSendOnConfirm) return;
    const o = await orders.loadOrder(orderId);
    if (!o) return;
    try {
      await sendInvoice(o, userId, true);
    } catch (e) {
      await orders.logEvent(orderId, "invoice_send_failed", userId, { error: e instanceof Error ? e.message : String(e) });
    }
  };

  const invoiceResp = async (orderId: number, a: Access) => {
    const cur = await currentInvoice(orderId);
    return cur ? view(cur, a.canSeePhone, await getSettings()) : null;
  };

  app.get("/orders/:id/invoice", async (req) => {
    const { o, a } = await orders.orderFor(me(req), intParam((req.params as { id: string }).id));
    const history = (await db.prepare("SELECT id, status, total_vnd, issued_at, voided_at, void_reason FROM invoices WHERE order_id = ? ORDER BY id DESC").all(o.id)) as {
      id: number;
      status: string;
      total_vnd: number;
      issued_at: number;
      voided_at: number | null;
      void_reason: string | null;
    }[];
    return {
      invoice: await invoiceResp(Number(o.id), a),
      history: history.map((h) => ({ id: Number(h.id), code: invoiceCode(Number(h.id)), status: h.status, totalVnd: num(h.total_vnd), issuedAt: num(h.issued_at), voidReason: h.void_reason })),
      payments: await paymentsOf(Number(o.id)),
    };
  });

  app.post("/orders/:id/invoice", async (req) => {
    const u = me(req);
    const id = intParam((req.params as { id: string }).id);
    const { o, a } = await orders.orderFor(u, id);
    if (!a.canEdit) throw forbidden("Bạn chỉ có quyền xem đơn này");
    await issue(o, u.id);
    await orders.broadcast(id);
    return { invoice: await invoiceResp(id, a) };
  });

  app.post("/orders/:id/invoice/send", async (req) => {
    const u = me(req);
    const id = intParam((req.params as { id: string }).id);
    const { o, a } = await orders.orderFor(u, id);
    if (!a.canMessage) throw forbidden("Bạn không có quyền gửi tin trong hội thoại của khách này");
    if (o.status === "cancelled") throw new HttpError(409, "Đơn đã huỷ");
    await sendInvoice(o, u.id, false);
    await orders.broadcast(id);
    return { invoice: await invoiceResp(id, a), order: await orders.fullView((await orders.loadOrder(id))!, a) };
  });

  // ----- Thanh toán -----

  const paymentsOf = async (orderId: number) =>
    (
      (await db
        .prepare(
          `SELECT p.id, p.amount_vnd, p.method, p.source, p.bank_ref, p.content, p.at, u.display_name AS by_name
           FROM order_payments p LEFT JOIN users u ON u.id = p.created_by WHERE p.order_id = ? ORDER BY p.id`,
        )
        .all(orderId)) as { id: number; amount_vnd: number; method: PaymentMethod; source: string; bank_ref: string | null; content: string | null; at: number; by_name: string | null }[]
    ).map((p) => ({ id: Number(p.id), amountVnd: num(p.amount_vnd), method: p.method, source: p.source, bankRef: p.bank_ref, content: p.content, at: num(p.at), by: p.by_name }));

  /**
   * Ghi một khoản thanh toán vào đơn (cộng vào "đã thanh toán", không vượt tổng đơn).
   * Trả về null nếu giao dịch ngân hàng này đã ghi rồi (webhook gửi lại).
   */
  const recordPayment = async (p: {
    orderId: number;
    invoiceId: number | null;
    amountVnd: number;
    method: PaymentMethod;
    source: "manual" | "bank";
    bankRef: string | null;
    content: string | null;
    userId: number | null;
  }) =>
    tx(db, async () => {
      const o = (await db.prepare("SELECT paid_vnd, total_vnd, status FROM orders WHERE id = ? FOR UPDATE").get(p.orderId)) as
        | { paid_vnd: number; total_vnd: number; status: string }
        | undefined;
      if (!o) return null;
      const ins = (await db
        .prepare(
          `INSERT INTO order_payments (order_id, invoice_id, amount_vnd, method, source, bank_ref, content, created_by, at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (unit_id, source, bank_ref) DO NOTHING RETURNING id`,
        )
        .get(p.orderId, p.invoiceId, p.amountVnd, p.method, p.source, p.bankRef, p.content, p.userId, now())) as { id: number } | undefined;
      if (!ins) return null;
      const total = num(o.total_vnd);
      const paid = Math.min(num(o.paid_vnd) + p.amountVnd, total);
      await db.prepare("UPDATE orders SET paid_vnd = ?, updated_at = ? WHERE id = ?").run(paid, now(), p.orderId);
      await orders.logEvent(p.orderId, "payment", p.userId, {
        paymentMethod: p.method,
        paidVnd: paid,
        amountVnd: p.amountVnd,
        source: p.source,
        ...(num(o.paid_vnd) + p.amountVnd > total ? { overpaidVnd: num(o.paid_vnd) + p.amountVnd - total } : {}),
      });
      return { paymentId: Number(ins.id), paidVnd: paid, totalVnd: total };
    });

  /** Nhắn cảm ơn khách sau khi nhận tiền (dưới tên người xuất hoá đơn / lên đơn). Lỗi chỉ ghi lịch sử. */
  const thank = async (orderId: number, invoiceId: number | null, amount: number, paid: number, total: number, userId: number | null) => {
    const o = (await db.prepare("SELECT conversation_id, created_by FROM orders WHERE id = ?").get(orderId)) as { conversation_id: number; created_by: number | null };
    let sender = userId;
    if (sender === null && invoiceId) sender = ((await db.prepare("SELECT issued_by FROM invoices WHERE id = ?").get(invoiceId)) as { issued_by: number | null } | undefined)?.issued_by ?? null;
    sender ??= o.created_by;
    if (sender === null) return;
    try {
      await manager.sendText(Number(o.conversation_id), Number(sender), paidText(invoiceId, orderId, amount, paid, total));
      await orders.logEvent(orderId, "thanked", null, { amountVnd: amount });
    } catch (e) {
      await orders.logEvent(orderId, "invoice_send_failed", null, { error: e instanceof Error ? e.message : String(e) });
    }
  };

  app.post("/orders/:id/payments", async (req) => {
    const u = me(req);
    const id = intParam((req.params as { id: string }).id);
    const { o, a } = await orders.orderFor(u, id);
    if (!a.canEdit) throw forbidden("Bạn chỉ có quyền xem đơn này");
    if (o.status === "cancelled") throw new HttpError(409, "Đơn đã huỷ");
    const b = body(req);
    const amount = Number(b.amountVnd);
    if (!Number.isInteger(amount) || amount <= 0 || amount > 100_000_000_000) throw bad("Số tiền không hợp lệ");
    const due = num(o.total_vnd) - num(o.paid_vnd);
    if (due <= 0) throw new HttpError(409, "Đơn đã thanh toán đủ");
    if (amount > due) throw bad(`Số tiền lớn hơn số còn phải thu (${due.toLocaleString("vi-VN")}đ)`);
    const method = b.method === undefined ? o.payment_method : b.method;
    if (!isPaymentMethod(method)) throw bad("Hình thức thanh toán không hợp lệ");
    const note = str(b, "note", { optional: true, max: 300 }) || null;
    const inv = await currentInvoice(id);
    const r = await recordPayment({ orderId: id, invoiceId: inv ? Number(inv.id) : null, amountVnd: amount, method, source: "manual", bankRef: null, content: note, userId: u.id });
    if (r && bool(b, "notify") && a.canMessage) await thank(id, inv ? Number(inv.id) : null, amount, r.paidVnd, r.totalVnd, u.id);
    await orders.broadcast(id);
    return { order: await orders.fullView((await orders.loadOrder(id))!, a), invoice: await invoiceResp(id, a), payments: await paymentsOf(id) };
  });

  // ----- Danh sách hoá đơn -----

  app.get("/invoices", async (req) => {
    const u = me(req);
    const q = req.query as Record<string, string | undefined>;
    const all = hasPerm(u, "ORDER_MANAGE");
    const where: string[] = ["i.unit_id = :unit"];
    const params: Record<string, unknown> = { uid: u.id, unit: u.unitId };
    if (!all) where.push(`o.conversation_id IN (SELECT c.id FROM conversations c WHERE ${visibilitySql(u)})`);
    if (q.status === "void") where.push("i.status = 'void'");
    else {
      where.push("i.status = 'issued'");
      if (q.status === "unpaid") where.push("o.paid_vnd < i.total_vnd");
      else if (q.status === "paid") where.push("o.paid_vnd >= i.total_vnd");
    }
    const day = 86_400_000;
    if (q.from) {
      const t = parseDate(q.from);
      if (t === null) throw bad("Ngày bắt đầu không hợp lệ");
      params.from = t - 12 * 3_600_000;
      where.push("i.issued_at >= :from");
    }
    if (q.to) {
      const t = parseDate(q.to);
      if (t === null) throw bad("Ngày kết thúc không hợp lệ");
      params.to = t - 12 * 3_600_000 + day;
      where.push("i.issued_at < :to");
    }
    const term = (q.q ?? "").trim();
    if (term) {
      const parts = ["i.customer_name ILIKE :q", "c.name ILIKE :q", "c.nickname ILIKE :q"];
      params.q = `%${term.replace(/[%_\\]/g, "")}%`;
      const hd = /^\s*hd\s*0*(\d{1,12})\s*$/i.exec(term);
      if (hd) {
        parts.push("i.id = :iid");
        params.iid = Number(hd[1]);
      }
      const oid = parseOrderCode(term);
      if (oid !== null && /dh|#/i.test(term)) {
        parts.push("i.order_id = :oid");
        params.oid = oid;
      }
      where.push(`(${parts.join(" OR ")})`);
    }
    const W = `WHERE ${where.join(" AND ")}`;
    const from = "FROM invoices i JOIN orders o ON o.id = i.order_id JOIN conversations c ON c.id = o.conversation_id";
    const pageSize = Math.min(Math.max(Number(q.pageSize) || 30, 1), 100);
    const page = Math.max(Number(q.page) || 1, 1);
    const total = Number(((await db.prepare(`SELECT COUNT(*) AS n ${from} ${W}`).get(params)) as { n: number }).n);
    const sum = (await db
      .prepare(`SELECT COALESCE(SUM(i.total_vnd), 0) AS total, COALESCE(SUM(LEAST(o.paid_vnd, i.total_vnd)), 0) AS paid ${from} ${W}`)
      .get(params)) as { total: number; paid: number };
    const rows = (await db.prepare(`${INVOICE_SELECT} ${W} ORDER BY i.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`).all(params)) as InvoiceRow[];
    const s = await getSettings();
    const out = [];
    const access = new Map<number, Access | null>();
    for (const r of rows) {
      const cid = Number(r.conversation_id);
      if (!access.has(cid)) access.set(cid, await orders.accessFor(u, cid));
      const { qr: _qr, items, ...rest } = view(r, !!access.get(cid)?.canSeePhone, { ...s, bank: null });
      out.push({ ...rest, itemCount: items.length });
    }
    return { items: out, total, page, pageSize, totals: { totalVnd: num(sum.total), paidVnd: num(sum.paid) } };
  });

  // ----- Giao dịch ngân hàng (webhook) -----

  /** Khoá webhook: header x-api-key, hoặc Authorization: "Apikey <khoá>" (SePay) / "Bearer <khoá>". Chuyển yêu cầu sang đơn vị của khoá. */
  const requireWebhookKey = async (req: FastifyRequest) => {
    let key = req.headers["x-api-key"];
    const auth = req.headers.authorization;
    if (typeof key !== "string" && typeof auth === "string") key = /^(?:apikey|bearer)\s+(.+)$/i.exec(auth.trim())?.[1];
    if (typeof key !== "string" || !key) throw new HttpError(401, "Thiếu hoặc sai khoá webhook");
    const hash = sha256(key);
    const rows = (await runAsSystem(() =>
      db
        .prepare(
          `SELECT s.unit_id, s.value FROM settings s JOIN units n ON n.id = s.unit_id
           WHERE s.key = 'payment_webhook' AND n.active = 1 AND s.value::jsonb ->> 'tokenHash' = ?`,
        )
        .all(hash),
    )) as { unit_id: number; value: string }[];
    const hit = rows.find((r) => {
      const a = Buffer.from(hash);
      const b = Buffer.from((JSON.parse(r.value) as WebhookSetting).tokenHash);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    });
    if (!hit || !req.scope) throw new HttpError(401, "Thiếu hoặc sai khoá webhook");
    setRequestScope(req.scope.store, { kind: "unit", unitId: hit.unit_id });
  };

  type BankTx = { ref: string; amount: number; content: string };
  /** Đọc giao dịch tiền VÀO từ SePay ({ id, transferType, transferAmount, content }), Casso ({ data: [{ id, amount, description }] }) hoặc dạng chung ({ ref, amount, content }). */
  const parseBankTxs = (b: Record<string, unknown>): BankTx[] => {
    const one = (x: Record<string, unknown>): BankTx | null => {
      if (x.transferType !== undefined && x.transferType !== "in") return null;
      const amount = Number(x.transferAmount ?? x.amount);
      const ref = x.id ?? x.tid ?? x.ref ?? x.referenceCode;
      const content = String(x.content ?? x.description ?? "").slice(0, 500);
      if (!Number.isFinite(amount) || amount <= 0 || (typeof ref !== "string" && typeof ref !== "number")) return null;
      return { ref: String(ref).slice(0, 100), amount: Math.round(amount), content };
    };
    const list = Array.isArray(b.data) ? (b.data as Record<string, unknown>[]) : [b];
    return list.map((x) => (x && typeof x === "object" ? one(x) : null)).filter((x): x is BankTx => !!x);
  };

  app.post("/integrations/payments", async (req) => {
    await requireWebhookKey(req);
    const txs = parseBankTxs(body(req));
    const s = await getSettings();
    const results: { ref: string; status: "matched" | "unmatched" | "duplicate"; order?: string }[] = [];
    for (const t of txs.slice(0, 200)) {
      const ref = findPaymentRef(t.content);
      let orderId: number | null = null;
      let invoiceId: number | null = null;
      if (ref && "invoiceId" in ref) {
        const inv = (await db.prepare("SELECT id, order_id FROM invoices WHERE id = ?").get(ref.invoiceId)) as { id: number; order_id: number } | undefined;
        if (inv) [invoiceId, orderId] = [Number(inv.id), Number(inv.order_id)];
      } else if (ref) {
        const o = (await db.prepare("SELECT id FROM orders WHERE id = ?").get(ref.orderId)) as { id: number } | undefined;
        if (o) orderId = Number(o.id);
      }
      if (orderId === null) {
        const ins = await db
          .prepare(
            `INSERT INTO order_payments (order_id, amount_vnd, method, source, bank_ref, content, at)
             VALUES (NULL, ?, 'transfer', 'bank', ?, ?, ?) ON CONFLICT (unit_id, source, bank_ref) DO NOTHING`,
          )
          .run(t.amount, t.ref, t.content, now());
        results.push({ ref: t.ref, status: ins.changes ? "unmatched" : "duplicate" });
        continue;
      }
      const r = await recordPayment({ orderId, invoiceId, amountVnd: t.amount, method: "transfer", source: "bank", bankRef: t.ref, content: t.content, userId: null });
      results.push({ ref: t.ref, status: r ? "matched" : "duplicate", order: orderCode(orderId) });
      if (r) {
        if (s.thankOnPaid) await thank(orderId, invoiceId, t.amount, r.paidVnd, r.totalVnd, null);
        await orders.broadcast(orderId);
      }
    }
    return { success: true, results };
  });

  /** Tiền về chưa khớp được đơn nào (nội dung CK thiếu mã): để đối soát và gán tay. */
  app.get("/bank-transactions", async (req) => {
    requirePerm(req, "ORDER_MANAGE");
    const rows = (await db
      .prepare("SELECT id, amount_vnd, bank_ref, content, at FROM order_payments WHERE order_id IS NULL ORDER BY id DESC LIMIT 200")
      .all()) as { id: number; amount_vnd: number; bank_ref: string | null; content: string | null; at: number }[];
    return rows.map((r) => ({ id: Number(r.id), amountVnd: num(r.amount_vnd), bankRef: r.bank_ref, content: r.content, at: num(r.at) }));
  });

  app.post("/bank-transactions/:id/assign", async (req) => {
    const u = requirePerm(req, "ORDER_MANAGE") as AuthedUser;
    const id = intParam((req.params as { id: string }).id);
    const b = body(req);
    const orderId = typeof b.order === "string" ? parseOrderCode(b.order) : Number(b.orderId);
    if (!orderId || !Number.isInteger(orderId)) throw bad("Cần mã đơn hàng (VD DH000123)");
    const { o } = await orders.orderFor(u, orderId);
    if (o.status === "cancelled") throw new HttpError(409, "Đơn đã huỷ");
    await tx(db, async () => {
      const p = (await db.prepare("SELECT amount_vnd FROM order_payments WHERE id = ? AND order_id IS NULL FOR UPDATE").get(id)) as { amount_vnd: number } | undefined;
      if (!p) throw notFound("Giao dịch không còn chờ đối soát");
      const ord = (await db.prepare("SELECT paid_vnd, total_vnd FROM orders WHERE id = ? FOR UPDATE").get(orderId)) as { paid_vnd: number; total_vnd: number };
      const inv = await currentInvoice(orderId);
      await db.prepare("UPDATE order_payments SET order_id = ?, invoice_id = ?, created_by = ? WHERE id = ?").run(orderId, inv ? inv.id : null, u.id, id);
      const paid = Math.min(num(ord.paid_vnd) + num(p.amount_vnd), num(ord.total_vnd));
      await db.prepare("UPDATE orders SET paid_vnd = ?, updated_at = ? WHERE id = ?").run(paid, now(), orderId);
      await orders.logEvent(orderId, "payment", u.id, { paymentMethod: "transfer", paidVnd: paid, amountVnd: num(p.amount_vnd), source: "bank" });
    });
    await orders.broadcast(orderId);
    return { ok: true };
  });
}

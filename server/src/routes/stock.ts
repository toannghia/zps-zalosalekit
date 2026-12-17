import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.ts";
import { now, tx } from "../db.ts";
import { HttpError, bad, body, forbidden, hasPerm, intParam, me, notFound, str, type AuthedUser } from "../http.ts";
import { STOCK_KIND_LABEL, stockDocCode, type StockKind } from "../orders/payment.ts";
import { postStockDoc } from "../orders/stock.ts";
import { parseDate } from "./care.ts";

/**
 * Kho hàng: hàng hoá, phiếu nhập / xuất / kiểm kê, huỷ phiếu và báo cáo nhập – xuất – tồn theo kỳ.
 * Quyền "Kho hàng" (STOCK_MANAGE). Người có quyền "Quản lý đơn hàng" được xem (không sửa) để biết hàng còn.
 * Phiếu theo đơn hàng do đơn tự ghi khi xác nhận / huỷ (xem routes/orders.ts), không huỷ tay được.
 */

const num = (v: unknown) => Number(v ?? 0);
const DAY = 86_400_000;
/** "YYYY-MM-DD" → mốc 00:00 giờ VN (parseDate trả 12:00 giờ VN của ngày đó). */
const dayStart = (s: string) => {
  const t = parseDate(s);
  if (t === null) throw bad("Ngày không hợp lệ");
  return t - 12 * 3_600_000;
};

function money(b: Record<string, unknown>, key: string, fallback = 0): number {
  const v = b[key];
  if (v === undefined || v === null || v === "") return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 100_000_000_000) throw bad(`"${key}" phải là số tiền hợp lệ`);
  return n;
}

type ProductRow = {
  id: number;
  source_id: number;
  source_kind: string;
  catalog_name: string | null;
  name: string;
  price: number;
  image: string | null;
  stock: number | null;
  enabled: number;
  sku: string | null;
  unit_name: string | null;
  cost_vnd: number;
};
const PRODUCT_SELECT = `SELECT p.id, p.source_id, s.kind AS source_kind, p.catalog_name, p.name, p.price, p.image, p.stock, p.enabled, p.sku, p.unit_name, p.cost_vnd
  FROM ai_products p JOIN ai_product_sources s ON s.id = p.source_id`;
const productView = (p: ProductRow) => ({
  id: Number(p.id),
  manual: p.source_kind === "manual",
  catalogName: p.catalog_name,
  name: p.name,
  price: num(p.price),
  image: p.image,
  stock: p.stock === null ? null : Number(p.stock),
  enabled: !!p.enabled,
  sku: p.sku,
  unitName: p.unit_name,
  costVnd: num(p.cost_vnd),
});

export async function stockRoutes(app: FastifyInstance, deps: AppDeps) {
  const { db } = deps;

  const canView = (u: AuthedUser) => hasPerm(u, "STOCK_MANAGE") || hasPerm(u, "ORDER_MANAGE");
  const viewer = (req: Parameters<typeof me>[0]) => {
    const u = me(req);
    if (!canView(u)) throw forbidden();
    return u;
  };
  const manager = (req: Parameters<typeof me>[0]) => {
    const u = me(req);
    if (!hasPerm(u, "STOCK_MANAGE")) throw forbidden("Bạn cần quyền \"Kho hàng\" để nhập / xuất / kiểm kê");
    return u;
  };

  // ----- Hàng hoá -----

  app.get("/stock/products", async (req) => {
    viewer(req);
    const rows = (await db.prepare(`${PRODUCT_SELECT} ORDER BY p.catalog_name NULLS LAST, p.name LIMIT 5000`).all()) as ProductRow[];
    return rows.map(productView);
  });

  const parseSku = (b: Record<string, unknown>) => {
    const sku = str(b, "sku", { optional: true, max: 60 }) || null;
    if (sku && !/^[0-9A-Za-z._\-/]+$/.test(sku)) throw bad("Mã hàng chỉ gồm chữ, số và . _ - /");
    return sku;
  };
  const skuTaken = async (sku: string | null, exceptId = 0) =>
    !!sku && !!(await db.prepare("SELECT 1 FROM ai_products WHERE lower(sku) = lower(?) AND id <> ?").get(sku, exceptId));

  /** Tạo hàng hoá tự quản (không từ danh mục Zalo). Tồn đầu (nếu có) ghi thành phiếu nhập. */
  app.post("/stock/products", async (req) => {
    const u = manager(req);
    const b = body(req);
    const name = str(b, "name", { max: 300 });
    const sku = parseSku(b);
    if (await skuTaken(sku)) throw new HttpError(409, `Mã hàng "${sku}" đã có`);
    const unitName = str(b, "unitName", { optional: true, max: 30 }) || null;
    const price = money(b, "price");
    const cost = money(b, "costVnd");
    let opening: number | null = null;
    if (b.stock !== undefined && b.stock !== null && b.stock !== "") {
      opening = Number(b.stock);
      if (!Number.isInteger(opening) || opening < 0 || opening > 100_000_000) throw bad("Tồn đầu không hợp lệ");
    }
    const id = await tx(db, async () => {
      let src = (await db.prepare("SELECT id FROM ai_product_sources WHERE kind = 'manual'").get()) as { id: number } | undefined;
      src ??= (await db
        .prepare("INSERT INTO ai_product_sources (kind, label, created_at) VALUES ('manual', 'Hàng tự tạo', ?) RETURNING id")
        .get(now())) as { id: number };
      const pid = Number(
        ((await db
          .prepare(
            `INSERT INTO ai_products (source_id, external_id, name, price, sku, unit_name, cost_vnd, stock, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
          )
          .get(src.id, `manual-${now()}-${Math.random().toString(36).slice(2, 8)}`, name, price, sku, unitName, cost, opening === null ? null : 0, now())) as { id: number }).id,
      );
      if (opening) await postStockDoc(db, { kind: "in", userId: u.id, note: "Tồn đầu khi tạo hàng", lines: [{ productId: pid, delta: opening, unitCostVnd: cost }] });
      await db.prepare("UPDATE ai_product_sources SET product_count = (SELECT COUNT(*) FROM ai_products WHERE source_id = ?) WHERE id = ?").run(src.id, src.id);
      return pid;
    });
    return productView((await db.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).get(id)) as ProductRow);
  });

  /** Sửa thông tin kho của hàng: mã hàng, đơn vị tính, giá vốn; hàng tự tạo sửa thêm tên, giá bán, ngừng bán. */
  app.patch("/stock/products/:id", async (req) => {
    manager(req);
    const id = intParam((req.params as { id: string }).id);
    const p = (await db.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).get(id)) as ProductRow | undefined;
    if (!p) throw notFound("Không tìm thấy hàng hoá");
    const b = body(req);
    const sets: string[] = [];
    const vals: Record<string, unknown> = { id };
    if (b.sku !== undefined) {
      const sku = parseSku(b);
      if (await skuTaken(sku, id)) throw new HttpError(409, `Mã hàng "${sku}" đã có`);
      sets.push("sku = :sku");
      vals.sku = sku;
    }
    if (b.unitName !== undefined) {
      sets.push("unit_name = :unit");
      vals.unit = str(b, "unitName", { optional: true, max: 30 }) || null;
    }
    if (b.costVnd !== undefined) {
      sets.push("cost_vnd = :cost");
      vals.cost = money(b, "costVnd");
    }
    const manual = p.source_kind === "manual";
    if (b.name !== undefined || b.price !== undefined || b.enabled !== undefined) {
      if (!manual) throw bad("Tên, giá bán của hàng từ danh mục Zalo sửa ở Zalo rồi đồng bộ lại");
      if (b.name !== undefined) {
        sets.push("name = :name");
        vals.name = str(b, "name", { max: 300 });
      }
      if (b.price !== undefined) {
        sets.push("price = :price");
        vals.price = money(b, "price");
      }
      if (b.enabled !== undefined) {
        if (typeof b.enabled !== "boolean") throw bad('"enabled" phải là true/false');
        sets.push("enabled = :enabled");
        vals.enabled = b.enabled ? 1 : 0;
      }
    }
    if (!sets.length) throw bad("Không có gì để cập nhật");
    await db.prepare(`UPDATE ai_products SET ${sets.join(", ")}, updated_at = :t WHERE id = :id`).run({ ...vals, t: now() });
    return productView((await db.prepare(`${PRODUCT_SELECT} WHERE p.id = ?`).get(id)) as ProductRow);
  });

  // ----- Phiếu kho -----

  type DocRow = {
    id: number;
    kind: StockKind;
    order_id: number | null;
    ref_doc_id: number | null;
    ref_kind: StockKind | null;
    partner: string | null;
    note: string | null;
    total_vnd: number;
    cancelled_at: number | null;
    created_by_name: string | null;
    created_at: number;
    line_count: number;
    qty: number;
  };
  const DOC_SELECT = `SELECT d.*, r.kind AS ref_kind, u.display_name AS created_by_name,
      (SELECT COUNT(*) FROM stock_lines l WHERE l.doc_id = d.id) AS line_count,
      (SELECT COALESCE(SUM(ABS(l.delta)), 0) FROM stock_lines l WHERE l.doc_id = d.id) AS qty
    FROM stock_docs d LEFT JOIN stock_docs r ON r.id = d.ref_doc_id LEFT JOIN users u ON u.id = d.created_by`;
  const docView = (d: DocRow) => ({
    id: Number(d.id),
    code: stockDocCode(d.kind, Number(d.id)),
    kind: d.kind,
    kindLabel: STOCK_KIND_LABEL[d.kind],
    orderId: d.order_id === null ? null : Number(d.order_id),
    refDocId: d.ref_doc_id === null ? null : Number(d.ref_doc_id),
    refDocCode: d.ref_doc_id === null || !d.ref_kind ? null : stockDocCode(d.ref_kind, Number(d.ref_doc_id)),
    partner: d.partner,
    note: d.note,
    totalVnd: num(d.total_vnd),
    cancelledAt: d.cancelled_at === null ? null : num(d.cancelled_at),
    createdBy: d.created_by_name,
    createdAt: num(d.created_at),
    lineCount: Number(d.line_count),
    quantity: Number(d.qty),
    cancellable: (d.kind === "in" || d.kind === "out" || d.kind === "adjust") && d.cancelled_at === null,
  });

  app.get("/stock/docs", async (req) => {
    const u = viewer(req);
    const q = req.query as Record<string, string | undefined>;
    const where: string[] = ["d.unit_id = :unit"];
    const params: Record<string, unknown> = { unit: u.unitId };
    if (q.kind) {
      if (!(q.kind in STOCK_KIND_LABEL)) throw bad("Loại phiếu không hợp lệ");
      where.push("d.kind = :kind");
      params.kind = q.kind;
    }
    if (q.from) {
      params.from = dayStart(q.from);
      where.push("d.created_at >= :from");
    }
    if (q.to) {
      params.to = dayStart(q.to) + DAY;
      where.push("d.created_at < :to");
    }
    if (q.productId) {
      params.pid = intParam(q.productId, "productId");
      where.push("EXISTS (SELECT 1 FROM stock_lines l WHERE l.doc_id = d.id AND l.product_id = :pid)");
    }
    const pageSize = Math.min(Math.max(Number(q.pageSize) || 30, 1), 100);
    const page = Math.max(Number(q.page) || 1, 1);
    const W = `WHERE ${where.join(" AND ")}`;
    const total = Number(((await db.prepare(`SELECT COUNT(*) AS n FROM stock_docs d ${W}`).get(params)) as { n: number }).n);
    const rows = (await db.prepare(`${DOC_SELECT} ${W} ORDER BY d.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`).all(params)) as DocRow[];
    return { items: rows.map(docView), total, page, pageSize };
  });

  const docDetail = async (id: number) => {
    const d = (await db.prepare(`${DOC_SELECT} WHERE d.id = ?`).get(id)) as DocRow | undefined;
    if (!d) throw notFound("Không tìm thấy phiếu kho");
    const lines = (await db
      .prepare(
        `SELECT l.product_id, l.delta, l.unit_cost_vnd, l.balance_after, p.name, p.sku, p.unit_name
         FROM stock_lines l JOIN ai_products p ON p.id = l.product_id WHERE l.doc_id = ? ORDER BY l.id`,
      )
      .all(id)) as { product_id: number; delta: number; unit_cost_vnd: number; balance_after: number; name: string; sku: string | null; unit_name: string | null }[];
    const cancelledBy = (await db.prepare("SELECT id FROM stock_docs WHERE ref_doc_id = ? AND kind = 'cancel'").get(id)) as { id: number } | undefined;
    return {
      ...docView(d),
      cancelledByCode: cancelledBy ? stockDocCode("cancel", Number(cancelledBy.id)) : null,
      lines: lines.map((l) => ({
        productId: Number(l.product_id),
        name: l.name,
        sku: l.sku,
        unitName: l.unit_name,
        delta: Number(l.delta),
        unitCostVnd: num(l.unit_cost_vnd),
        balanceAfter: Number(l.balance_after),
      })),
    };
  };

  app.get("/stock/docs/:id", async (req) => {
    viewer(req);
    return docDetail(intParam((req.params as { id: string }).id));
  });

  /**
   * Lập phiếu: kind = in (nhập: số lượng + giá nhập), out (xuất: số lượng), adjust (kiểm kê: số đếm thực tế).
   * lines: [{ productId, quantity, unitCostVnd? }]
   */
  app.post("/stock/docs", async (req) => {
    const u = manager(req);
    const b = body(req);
    const kind = b.kind;
    if (kind !== "in" && kind !== "out" && kind !== "adjust") throw bad("Loại phiếu phải là nhập, xuất hoặc kiểm kê");
    if (!Array.isArray(b.lines) || !b.lines.length) throw bad("Phiếu cần ít nhất 1 dòng hàng");
    if (b.lines.length > 500) throw bad("Phiếu tối đa 500 dòng");
    const seen = new Set<number>();
    const raw = b.lines.map((r) => {
      const l = (r ?? {}) as Record<string, unknown>;
      const productId = intParam(l.productId, "productId");
      if (seen.has(productId)) throw bad("Mỗi hàng chỉ một dòng trong phiếu");
      seen.add(productId);
      const quantity = Number(l.quantity);
      if (!Number.isInteger(quantity) || quantity < (kind === "adjust" ? 0 : 1) || quantity > 100_000_000) throw bad("Số lượng không hợp lệ");
      return { productId, quantity, unitCostVnd: l.unitCostVnd === undefined || l.unitCostVnd === null || l.unitCostVnd === "" ? undefined : money(l, "unitCostVnd") };
    });
    const partner = str(b, "partner", { optional: true, max: 200 }) || null;
    const note = str(b, "note", { optional: true, max: 1000 }) || null;
    const id = await tx(db, async () => {
      const lines = [];
      for (const l of raw) {
        if (kind !== "adjust") {
          lines.push({ productId: l.productId, delta: kind === "in" ? l.quantity : -l.quantity, unitCostVnd: kind === "in" ? l.unitCostVnd : undefined });
          continue;
        }
        const p = (await db.prepare("SELECT stock FROM ai_products WHERE id = ? FOR UPDATE").get(l.productId)) as { stock: number | null } | undefined;
        if (!p) throw bad("Sản phẩm không còn trong danh mục");
        lines.push({ productId: l.productId, delta: l.quantity - (p.stock === null ? 0 : Number(p.stock)) });
      }
      return postStockDoc(db, { kind, userId: u.id, partner, note, lines });
    });
    if (id === null) return { ok: true, doc: null, message: "Số đếm khớp tồn kho, không có chênh lệch" };
    return { ok: true, doc: await docDetail(id) };
  });

  /** Huỷ phiếu nhập / xuất / kiểm kê: ghi phiếu đảo ngược (giữ lịch sử), không xoá. */
  app.post("/stock/docs/:id/cancel", async (req) => {
    const u = manager(req);
    const id = intParam((req.params as { id: string }).id);
    const reason = str(body(req), "reason", { optional: true, max: 300 }) || null;
    await tx(db, async () => {
      const d = (await db.prepare("SELECT kind, cancelled_at FROM stock_docs WHERE id = ? FOR UPDATE").get(id)) as { kind: StockKind; cancelled_at: number | null } | undefined;
      if (!d) throw notFound("Không tìm thấy phiếu kho");
      if (d.kind === "order") throw new HttpError(409, "Phiếu theo đơn hàng tự đổi khi đơn đổi trạng thái, không huỷ tay");
      if (d.kind === "cancel") throw new HttpError(409, "Không huỷ được phiếu huỷ");
      if (d.cancelled_at !== null) throw new HttpError(409, "Phiếu đã huỷ rồi");
      const lines = (await db.prepare("SELECT product_id, delta, unit_cost_vnd FROM stock_lines WHERE doc_id = ?").all(id)) as { product_id: number; delta: number; unit_cost_vnd: number }[];
      await postStockDoc(db, {
        kind: "cancel",
        refDocId: id,
        userId: u.id,
        note: reason ? `Huỷ ${stockDocCode(d.kind, id)}: ${reason}` : `Huỷ ${stockDocCode(d.kind, id)}`,
        lines: lines.map((l) => ({ productId: Number(l.product_id), delta: -Number(l.delta), unitCostVnd: num(l.unit_cost_vnd) })),
      });
      await db.prepare("UPDATE stock_docs SET cancelled_at = ? WHERE id = ?").run(now(), id);
    });
    return docDetail(id);
  });

  // ----- Báo cáo nhập – xuất – tồn -----

  /**
   * Theo kỳ [from, to]: tồn đầu, nhập, xuất, tồn cuối cho từng hàng đang theo dõi tồn.
   * Tồn cuối kỳ = tồn hiện tại − mọi thay đổi sau kỳ; tồn đầu = tồn cuối − thay đổi trong kỳ.
   * Nhập = tổng dòng dương (nhập kho, hoàn hàng từ đơn, kiểm kê thừa, huỷ phiếu xuất); xuất = tổng dòng âm.
   */
  app.get("/stock/report", async (req) => {
    viewer(req);
    const q = req.query as Record<string, string | undefined>;
    if (!q.from || !q.to) throw bad("Cần chọn từ ngày, đến ngày");
    const from = dayStart(q.from);
    const to = dayStart(q.to) + DAY;
    if (to <= from) throw bad("Khoảng ngày không hợp lệ");
    const rows = (await db
      .prepare(
        `SELECT p.id, p.name, p.sku, p.unit_name, p.catalog_name, p.stock, p.cost_vnd,
           COALESCE(SUM(l.delta) FILTER (WHERE l.at >= :to), 0) AS after_delta,
           COALESCE(SUM(l.delta) FILTER (WHERE l.at >= :from AND l.at < :to AND l.delta > 0), 0) AS qty_in,
           COALESCE(-SUM(l.delta) FILTER (WHERE l.at >= :from AND l.at < :to AND l.delta < 0), 0) AS qty_out,
           COALESCE(SUM(l.delta * l.unit_cost_vnd) FILTER (WHERE l.at >= :from AND l.at < :to AND l.delta > 0), 0) AS value_in,
           COALESCE(-SUM(l.delta * l.unit_cost_vnd) FILTER (WHERE l.at >= :from AND l.at < :to AND l.delta < 0), 0) AS value_out,
           COALESCE(-SUM(l.delta) FILTER (WHERE l.at >= :from AND l.at < :to AND l.delta < 0 AND d.kind = 'order'), 0)
             - COALESCE(SUM(l.delta) FILTER (WHERE l.at >= :from AND l.at < :to AND l.delta > 0 AND d.kind = 'order'), 0) AS qty_sold
         FROM ai_products p
         LEFT JOIN stock_lines l ON l.product_id = p.id AND l.at >= :from
         LEFT JOIN stock_docs d ON d.id = l.doc_id
         WHERE p.stock IS NOT NULL
         GROUP BY p.id ORDER BY p.catalog_name NULLS LAST, p.name`,
      )
      .all({ from, to })) as {
      id: number;
      name: string;
      sku: string | null;
      unit_name: string | null;
      catalog_name: string | null;
      stock: number;
      cost_vnd: number;
      after_delta: number;
      qty_in: number;
      qty_out: number;
      value_in: number;
      value_out: number;
      qty_sold: number;
    }[];
    const items = rows.map((r) => {
      const closing = Number(r.stock) - num(r.after_delta);
      const qtyIn = num(r.qty_in);
      const qtyOut = num(r.qty_out);
      return {
        productId: Number(r.id),
        name: r.name,
        sku: r.sku,
        unitName: r.unit_name,
        catalogName: r.catalog_name,
        opening: closing - qtyIn + qtyOut,
        qtyIn,
        qtyOut,
        closing,
        qtySold: num(r.qty_sold),
        valueIn: num(r.value_in),
        valueOut: num(r.value_out),
        costVnd: num(r.cost_vnd),
        closingValue: closing * num(r.cost_vnd),
      };
    });
    const sum = (k: "opening" | "qtyIn" | "qtyOut" | "closing" | "valueIn" | "valueOut" | "closingValue") => items.reduce((s, i) => s + i[k], 0);
    return {
      from: q.from,
      to: q.to,
      items,
      totals: {
        opening: sum("opening"),
        qtyIn: sum("qtyIn"),
        qtyOut: sum("qtyOut"),
        closing: sum("closing"),
        valueIn: sum("valueIn"),
        valueOut: sum("valueOut"),
        closingValue: sum("closingValue"),
      },
    };
  });
}

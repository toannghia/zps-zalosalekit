import { now, tx, type DB } from "../db.ts";
import { HttpError } from "../http.ts";
import type { StockKind } from "./payment.ts";

/**
 * Sổ kho: mọi thay đổi tồn kho (ai_products.stock) đi qua đây và ghi thành một phiếu kho kèm các dòng
 * (+ nhập / - xuất, số tồn sau khi áp). Khoá dòng sản phẩm (FOR UPDATE, theo thứ tự id) nên hai phiếu cùng lúc
 * không làm lệch tồn. Sản phẩm không theo dõi tồn (stock NULL): phiếu theo đơn bỏ qua; nhập / kiểm kê thì bắt đầu theo dõi.
 */

export type StockLineInput = { productId: number; delta: number; unitCostVnd?: number };

export type PostStockDoc = {
  kind: StockKind;
  lines: StockLineInput[];
  userId: number | null;
  orderId?: number | null;
  refDocId?: number | null;
  partner?: string | null;
  note?: string | null;
};

/** Ghi phiếu kho và cập nhật tồn. Trả về id phiếu, hoặc null nếu không có dòng nào cần ghi. Chạy trong giao dịch. */
export async function postStockDoc(db: DB, p: PostStockDoc): Promise<number | null> {
  // Gộp theo sản phẩm, sắp theo id để khoá dòng cùng thứ tự (tránh khoá chéo)
  const merged = new Map<number, { delta: number; cost: number | undefined }>();
  for (const l of p.lines) {
    const m = merged.get(l.productId);
    if (m) m.delta += l.delta;
    else merged.set(l.productId, { delta: l.delta, cost: l.unitCostVnd });
  }
  const ids = [...merged.keys()].sort((a, b) => a - b);
  return tx(db, async () => {
    const t = now();
    let docId: number | null = null;
    let total = 0;
    for (const pid of ids) {
      const { delta, cost } = merged.get(pid)!;
      const prod = (await db.prepare("SELECT name, stock, cost_vnd FROM ai_products WHERE id = ? FOR UPDATE").get(pid)) as
        | { name: string; stock: number | null; cost_vnd: number }
        | undefined;
      if (!prod) throw new HttpError(400, "Sản phẩm không còn trong danh mục");
      if (prod.stock === null && (p.kind === "order" || p.kind === "cancel")) continue; // không theo dõi tồn
      if (delta === 0) {
        // Kiểm kê khớp số: không ghi dòng; sản phẩm chưa theo dõi thì bắt đầu theo dõi từ 0
        if (prod.stock === null) await db.prepare("UPDATE ai_products SET stock = 0 WHERE id = ?").run(pid);
        continue;
      }
      const cur = prod.stock === null ? 0 : Number(prod.stock);
      const next = cur + delta;
      if (next < 0) {
        if (p.kind === "order") throw new HttpError(409, `Không đủ hàng: "${prod.name}" còn ${cur}, đơn cần ${-delta}`);
        throw new HttpError(409, `Không đủ hàng: "${prod.name}" còn ${cur}, cần xuất ${-delta}`);
      }
      const oldCost = Number(prod.cost_vnd);
      const unitCost = cost ?? oldCost;
      // Giá vốn bình quân gia quyền khi nhập
      let newCost = oldCost;
      if (p.kind === "in" && delta > 0) newCost = next > 0 ? Math.round((cur * oldCost + delta * unitCost) / next) : unitCost;
      await db.prepare("UPDATE ai_products SET stock = ?, cost_vnd = ? WHERE id = ?").run(next, newCost, pid);
      if (docId === null) {
        docId = Number(
          ((await db
            .prepare("INSERT INTO stock_docs (kind, order_id, ref_doc_id, partner, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id")
            .get(p.kind, p.orderId ?? null, p.refDocId ?? null, p.partner ?? null, p.note ?? null, p.userId, t)) as { id: number }).id,
        );
      }
      await db
        .prepare("INSERT INTO stock_lines (doc_id, product_id, delta, unit_cost_vnd, balance_after, at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(docId, pid, delta, unitCost, next, t);
      total += Math.abs(delta) * unitCost;
    }
    if (docId !== null) await db.prepare("UPDATE stock_docs SET total_vnd = ? WHERE id = ?").run(total, docId);
    return docId;
  });
}

/** Giữ hàng (sign = -1) hoặc hoàn hàng (sign = 1) cho các món có trong danh mục của một đơn. */
export async function moveOrderStock(db: DB, orderId: number, sign: 1 | -1, userId: number | null, note: string) {
  const rows = (await db
    .prepare("SELECT product_id, SUM(quantity) AS q FROM order_items WHERE order_id = ? AND product_id IS NOT NULL GROUP BY product_id")
    .all(orderId)) as { product_id: number; q: number }[];
  if (!rows.length) return null;
  return postStockDoc(db, {
    kind: "order",
    orderId,
    userId,
    note,
    lines: rows.map((r) => ({ productId: Number(r.product_id), delta: sign * Number(r.q) })),
  });
}

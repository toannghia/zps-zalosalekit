/**
 * Sản phẩm cho trợ lý AI, lấy từ "Danh mục sản phẩm" Zalo (zBusiness). Hai nguồn:
 *  - Số Zalo đã kết nối: đọc thẳng danh mục của chính số đó (zca-js getCatalogList / getProductCatalogList).
 *  - Link chia sẻ catalog.zalo.me (theo integrations/zalo-catalog của ZPS Bot): trang catalog công khai tự gọi
 *    api-catalog.zalo.me, không cần đăng nhập: /v1/catalog?noise=<cid>&lastId=&limit= và /v1/product?productId=<pid>.
 * Cả hai đều là API nội bộ của Zalo, có thể đổi bất kỳ lúc nào → đọc dữ liệu thận trọng, báo lỗi dễ hiểu.
 * Danh mục Zalo không có tồn kho: chỉ lấy tên, giá, ảnh, mô tả, link.
 */
import { now, type DB } from "../db.ts";
import type { ZaloCatalogProduct } from "../zalo/types.ts";
import { searchKnowledge } from "./knowledge.ts";

export type CatalogProduct = {
  externalId: string;
  catalogName: string | null;
  name: string;
  /** 0 = chưa có giá / liên hệ */
  price: number;
  description: string | null;
  image: string | null;
  url: string | null;
};

export class CatalogError extends Error {
  readonly status: number;
  constructor(msg: string, status = 400) {
    super(msg);
    this.status = status;
  }
}

const API = () => (process.env.ZALO_CATALOG_API || "https://api-catalog.zalo.me").replace(/\/$/, "");
const PAGE = 20;
const MAX_PAGES = 50; // tối đa ~1.000 sản phẩm một danh mục
const DETAIL_LIMIT = 300; // số sản phẩm lấy thêm mô tả chi tiết
const DETAIL_CONCURRENCY = 3;
const PAGE_DELAY_MS = () => Number(process.env.ZALO_CATALOG_DELAY_MS ?? 250);
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const stripHtml = (s: unknown) =>
  String(s ?? "")
    .replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

/** Trang catalog hiển thị strPrice ("1.369.000 đ", "Liên hệ") trước, price (số) sau; 0 hoặc chữ không có số thì xét giá trị tiếp theo. */
export function toPrice(...vals: unknown[]): number {
  for (const v of vals) {
    if (v === undefined || v === null || v === "") continue;
    const n = typeof v === "number" ? Math.round(v) : Number(String(v).replace(/[^\d]/g, "") || 0);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

const httpsOnly = (u: unknown) => (typeof u === "string" && /^https:\/\//.test(u) ? u.slice(0, 1000) : null);

function photoUrl(p: Record<string, any> | undefined): string | null {
  const list = p?.productPhotos || p?.photos || p?.images || p?.photo_links || [];
  const first = Array.isArray(list) ? list[0] : list;
  return httpsOnly(typeof first === "string" ? first : first?.url || first?.src || first?.photo_url);
}

/** Link chia sẻ: https://catalog.zalo.me/?cid=… (cả danh mục) hoặc ?pid=… (một sản phẩm); có thể kèm globalId. */
export function parseCatalogLink(raw: unknown): { cid: string | null; pid: string | null; globalId: string | null; link: string } {
  const s = String(raw ?? "").trim();
  if (!s) throw new CatalogError("Dán link danh mục sản phẩm Zalo (catalog.zalo.me)");
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    throw new CatalogError("Link không hợp lệ");
  }
  if (u.hostname !== "catalog.zalo.me") throw new CatalogError("Link phải có dạng https://catalog.zalo.me/?cid=… (mở danh mục trên Zalo → Chia sẻ → Sao chép link)");
  const pick = (k: string) => {
    const v = u.searchParams.get(k);
    return v && ID_RE.test(v) ? v : null;
  };
  const cid = pick("cid");
  const pid = pick("pid");
  const globalId = pick("globalId");
  if (!cid && !pid) throw new CatalogError("Link không chứa mã danh mục (cid) hoặc mã sản phẩm (pid)");
  // Dạng chuẩn để nhận ra cùng một nguồn khi dán lại
  const q = new URLSearchParams();
  if (cid) q.set("cid", cid);
  else q.set("pid", pid!);
  if (globalId) q.set("globalId", globalId);
  return { cid, pid, globalId, link: `https://catalog.zalo.me/?${q}` };
}

async function get(path: string): Promise<Record<string, any>> {
  let res: Response;
  try {
    res = await fetch(API() + path, { headers: { accept: "application/json", "user-agent": "ZPS-SaleKit/1.0 (+catalog import)" }, redirect: "error", signal: AbortSignal.timeout(10_000) });
  } catch (e) {
    throw new CatalogError(`Không kết nối được Zalo Catalog: ${e instanceof Error ? e.message : e}`, 424);
  }
  const data = (await res.json().catch(() => null)) as Record<string, any> | null;
  if (!res.ok || !data) throw new CatalogError(`Zalo Catalog trả về lỗi ${res.status}`, 424);
  if (Number(data.error_code) === -404) throw new CatalogError("Danh mục hoặc sản phẩm không tồn tại, hoặc chủ shop đã ẩn", 404);
  if (data.error_code !== undefined && Number(data.error_code) !== 0) {
    throw new CatalogError(`Zalo không trả dữ liệu cho link này (mã ${data.error_code}). Kiểm tra lại link danh mục — có thể link sai, hoặc danh mục đã bị ẩn/xoá.`);
  }
  return (data.data as Record<string, any>) || {};
}

/** Mã dùng trên link sản phẩm: lấy từ path "?pid=…" của danh mục (có thể khác id), không có thì dùng id. */
const pidOf = (p: Record<string, any>) => {
  const m = String(p.path || "").match(/[?&]pid=([A-Za-z0-9_-]{1,128})/);
  return m ? m[1]! : String(p.id ?? "");
};

/** Chi tiết sản phẩm nằm trong data.product_info (name, strPrice, price, productPhotos, description). */
function mapLinkProduct(p: Record<string, any>, catalogName: string | null, detail?: Record<string, any>): CatalogProduct {
  const d = (detail?.product_info as Record<string, any>) || detail || {};
  const id = String(p.id ?? d.id ?? "");
  const pid = p.path ? pidOf(p) : String(d.pid || d.id || id);
  return {
    externalId: id,
    catalogName,
    name: String(d.name || p.name || "").trim().slice(0, 200),
    price: toPrice(d.strPrice, d.price, p.strPrice, p.price),
    description: stripHtml(d.description || d.desc || d.content || p.description || "").slice(0, 1000) || null,
    image: photoUrl(d) || photoUrl(p),
    url: `https://catalog.zalo.me/?pid=${encodeURIComponent(pid)}`,
  };
}

const fetchDetail = (pid: string, globalId: string | null) =>
  get(`/v1/product?productId=${encodeURIComponent(pid)}${globalId ? `&globalId=${encodeURIComponent(globalId)}` : ""}`);

/** Lấy toàn bộ danh mục theo trang (lastId), rồi lấy mô tả chi tiết từng sản phẩm (lỗi chi tiết thì bỏ qua). */
export async function fetchCatalogLink(raw: unknown): Promise<{ link: string; catalogName: string | null; products: CatalogProduct[]; truncated: boolean }> {
  const { cid, pid, globalId, link } = parseCatalogLink(raw);
  if (pid && !cid) {
    const data = await fetchDetail(pid, globalId);
    const d = (data?.product_info as Record<string, any>) || data;
    if (!d || (!d.name && !d.id)) throw new CatalogError("Không đọc được sản phẩm từ link này", 424);
    return { link, catalogName: null, products: [mapLinkProduct({ id: d.id || pid, path: `?pid=${pid}` }, null, d)], truncated: false };
  }
  const items: Record<string, any>[] = [];
  const seen = new Set<string>();
  let catalogName: string | null = null;
  let lastId: unknown = 0;
  let truncated = false;
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) {
      truncated = true;
      break;
    }
    if (page) await sleep(PAGE_DELAY_MS());
    const data = await get(`/v1/catalog?noise=${encodeURIComponent(cid!)}&lastId=${encodeURIComponent(String(lastId))}&limit=${PAGE}${globalId ? `&globalId=${encodeURIComponent(globalId)}` : ""}`);
    catalogName = catalogName || (data.catalog_name ? String(data.catalog_name).trim() : null);
    const list: Record<string, any>[] = Array.isArray(data.category_product) ? data.category_product : [];
    let added = 0;
    for (const p of list) {
      if (p?.id === undefined || seen.has(String(p.id))) continue;
      seen.add(String(p.id));
      items.push(p);
      added++;
    }
    const next = data.lastId ?? data.last_id;
    if (!added || list.length < PAGE || next === undefined || next === null || String(next) === String(lastId)) break;
    lastId = next;
  }
  if (!items.length) throw new CatalogError("Danh mục này chưa có sản phẩm nào, hoặc Zalo không trả dữ liệu", 404);

  const detailOf = new Map<string, Record<string, any>>();
  const queue = items.slice(0, DETAIL_LIMIT);
  await Promise.all(
    Array.from({ length: DETAIL_CONCURRENCY }, async () => {
      for (let p = queue.shift(); p; p = queue.shift()) {
        try {
          detailOf.set(String(p.id), await fetchDetail(pidOf(p), globalId));
        } catch {
          /* chỉ thiếu mô tả, vẫn nhập được */
        }
      }
    }),
  );
  return { link, catalogName, products: items.map((p) => mapLinkProduct(p, catalogName, detailOf.get(String(p.id)))), truncated };
}

/** Sản phẩm đọc từ số Zalo đã kết nối. */
export function mapAccountProduct(p: ZaloCatalogProduct): CatalogProduct {
  return {
    externalId: p.id,
    catalogName: p.catalogName?.trim() || null,
    name: String(p.name || "").trim().slice(0, 200),
    price: toPrice(p.price),
    description: stripHtml(p.description).slice(0, 1000) || null,
    image: httpsOnly(p.photos?.[0]),
    url: p.path ? `https://catalog.zalo.me/${String(p.path).replace(/^\//, "")}` : null,
  };
}

/**
 * Ghi kết quả đồng bộ của một nguồn: thêm / cập nhật theo mã Zalo, xoá sản phẩm không còn trong danh mục.
 * Sản phẩm admin đã tắt vẫn giữ trạng thái tắt.
 */
export async function saveSourceProducts(db: DB, sourceId: number, products: CatalogProduct[], userId: number | null) {
  const t = now();
  const list = products.filter((p) => p.externalId && p.name);
  await db.tx(async () => {
    for (const p of list) {
      await db
        .prepare(
          `INSERT INTO ai_products (source_id, external_id, catalog_name, name, price, description, image, url, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (source_id, external_id) DO UPDATE SET catalog_name = excluded.catalog_name, name = excluded.name, price = excluded.price,
             description = excluded.description, image = excluded.image, url = excluded.url, updated_at = excluded.updated_at`,
        )
        .run(sourceId, p.externalId.slice(0, 128), p.catalogName, p.name, p.price, p.description, p.image, p.url, t);
    }
    await db.prepare("DELETE FROM ai_products WHERE source_id = ? AND updated_at <> ?").run(sourceId, t);
    await db
      .prepare("UPDATE ai_product_sources SET synced_at = ?, synced_by = ?, product_count = ?, last_error = NULL WHERE id = ?")
      .run(t, userId, list.length, sourceId);
  });
  return list.length;
}

export type ProductRow = { id: number; name: string; price: number; description: string | null; url: string | null; catalog_name: string | null };

export const formatPrice = (n: number) => (Number(n) > 0 ? `${Number(n).toLocaleString("vi-VN")}đ` : "liên hệ");

/** Danh sách ngắn (tên — giá) đưa vào phần ổn định của lời nhắc, và chi tiết các sản phẩm liên quan tới câu hỏi. */
export function productContext(rows: ProductRow[], question: string, opts: { list?: number; detail?: number } = {}): { list: string[]; related: ProductRow[] } {
  const list = rows.slice(0, opts.list ?? 80).map((r) => `${r.name} — ${formatPrice(r.price)}`);
  const hits = searchKnowledge(
    rows.map((r) => ({ id: r.id, title: r.name, content: [r.catalog_name, r.description].filter(Boolean).join("\n") || r.name })),
    question,
    (opts.detail ?? 4) * 3,
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const related: ProductRow[] = [];
  for (const h of hits) {
    const r = byId.get(h.docId);
    if (r && !related.includes(r)) related.push(r);
    if (related.length >= (opts.detail ?? 4)) break;
  }
  return { list, related };
}

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, fmtDateTime } from "../api.ts";
import { errText, Modal, useToast } from "../components/ui.tsx";
import { fmtMoney } from "../../../server/src/orders/shared.ts";
import { STOCK_KIND_LABEL, type StockKind } from "../../../server/src/orders/payment.ts";

/** Kho hàng: tồn kho, phiếu nhập / xuất / kiểm kê, báo cáo nhập – xuất – tồn. */

export type StockProduct = {
  id: number;
  manual: boolean;
  catalogName: string | null;
  name: string;
  price: number;
  image: string | null;
  stock: number | null;
  enabled: boolean;
  sku: string | null;
  unitName: string | null;
  costVnd: number;
};
type StockDoc = {
  id: number;
  code: string;
  kind: StockKind;
  kindLabel: string;
  orderId: number | null;
  refDocCode: string | null;
  partner: string | null;
  note: string | null;
  totalVnd: number;
  cancelledAt: number | null;
  createdBy: string | null;
  createdAt: number;
  lineCount: number;
  quantity: number;
  cancellable: boolean;
};
type StockDocDetail = StockDoc & {
  cancelledByCode: string | null;
  lines: { productId: number; name: string; sku: string | null; unitName: string | null; delta: number; unitCostVnd: number; balanceAfter: number }[];
};
type ReportRow = {
  productId: number;
  name: string;
  sku: string | null;
  unitName: string | null;
  catalogName: string | null;
  opening: number;
  qtyIn: number;
  qtyOut: number;
  closing: number;
  qtySold: number;
  valueIn: number;
  valueOut: number;
  costVnd: number;
  closingValue: number;
};
type Report = { items: ReportRow[]; totals: Record<"opening" | "qtyIn" | "qtyOut" | "closing" | "valueIn" | "valueOut" | "closingValue", number> };

const digits = (s: string) => s.replace(/\D/g, "").slice(0, 12);
const moneyText = (n: number) => (n ? n.toLocaleString("vi-VN") : "");
const vnToday = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const monthStart = () => `${vnToday().slice(0, 8)}01`;
const qty = (n: number) => n.toLocaleString("vi-VN");

export function StockPage({ canManage }: { canManage: boolean }) {
  const [tab, setTab] = useState<"products" | "docs" | "report">("products");
  return (
    <>
      <div className="filters care-tabs">
        <button className={`chip ${tab === "products" ? "on" : ""}`} onClick={() => setTab("products")}>
          Hàng hoá & tồn
        </button>
        <button className={`chip ${tab === "docs" ? "on" : ""}`} onClick={() => setTab("docs")}>
          Phiếu nhập / xuất
        </button>
        <button className={`chip ${tab === "report" ? "on" : ""}`} onClick={() => setTab("report")}>
          Báo cáo nhập – xuất – tồn
        </button>
      </div>
      {tab === "products" && <ProductsTab canManage={canManage} />}
      {tab === "docs" && <DocsTab canManage={canManage} />}
      {tab === "report" && <ReportTab />}
    </>
  );
}

// ---------------------------------------------------------------- Hàng hoá

function ProductsTab({ canManage }: { canManage: boolean }) {
  const toast = useToast();
  const [list, setList] = useState<StockProduct[] | null>(null);
  const [q, setQ] = useState("");
  const [only, setOnly] = useState<"" | "tracked" | "low">("");
  const [edit, setEdit] = useState<StockProduct | "new" | null>(null);
  const [doc, setDoc] = useState<{ kind: "in" | "out" | "adjust"; product?: StockProduct } | null>(null);
  const load = useCallback(() => {
    api<StockProduct[]>("GET", "/stock/products")
      .then(setList)
      .catch((e) => toast(errText(e), "err"));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);
  const shown = (list ?? []).filter((p) => {
    const t = q.trim().toLowerCase();
    if (t && !p.name.toLowerCase().includes(t) && !(p.sku ?? "").toLowerCase().includes(t)) return false;
    if (only === "tracked") return p.stock !== null;
    if (only === "low") return p.stock !== null && p.stock <= 5;
    return true;
  });
  const value = (list ?? []).reduce((s, p) => s + (p.stock ?? 0) * p.costVnd, 0);
  const tracked = (list ?? []).filter((p) => p.stock !== null).length;
  return (
    <div className="card">
      <div className="row between wrap gap">
        <div className="row gap wrap">
          <input className="order-search" placeholder="Tìm tên, mã hàng" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={only} onChange={(e) => setOnly(e.target.value as typeof only)} style={{ width: "auto" }}>
            <option value="">Mọi hàng hoá</option>
            <option value="tracked">Đang theo dõi tồn</option>
            <option value="low">Sắp hết (≤ 5)</option>
          </select>
        </div>
        {canManage && (
          <div className="row gap wrap">
            <button className="btn btn-primary btn-sm" onClick={() => setDoc({ kind: "in" })}>
              + Nhập kho
            </button>
            <button className="btn btn-sm" onClick={() => setDoc({ kind: "out" })}>
              Xuất kho
            </button>
            <button className="btn btn-sm" onClick={() => setDoc({ kind: "adjust" })}>
              Kiểm kê
            </button>
            <button className="btn btn-sm" onClick={() => setEdit("new")}>
              + Thêm hàng hoá
            </button>
          </div>
        )}
      </div>
      <p className="muted small">
        {tracked} mặt hàng đang theo dõi tồn · giá trị tồn kho theo giá vốn: <b>{fmtMoney(value)}</b>. Hàng từ danh mục sản phẩm Zalo (trang Trợ lý AI) và hàng tự thêm ở
        đây đều chọn được khi lên đơn. Xác nhận đơn tự trừ kho, huỷ đơn tự hoàn kho.
      </p>
      <table className="table">
        <thead>
          <tr>
            <th>Hàng hoá</th>
            <th>Mã · ĐVT</th>
            <th className="num">Giá bán</th>
            <th className="num">Giá vốn</th>
            <th className="num">Tồn</th>
            <th className="num">Giá trị tồn</th>
            {canManage && <th />}
          </tr>
        </thead>
        <tbody>
          {list?.length === 0 && (
            <tr>
              <td colSpan={7} className="muted empty-state">
                Chưa có hàng hoá. Bấm "Thêm hàng hoá" hoặc đồng bộ danh mục sản phẩm Zalo ở trang Trợ lý AI.
              </td>
            </tr>
          )}
          {shown.map((p) => (
            <tr key={p.id} className={p.enabled ? "" : "inactive"}>
              <td>
                {p.name}
                <div className="muted small">{p.manual ? "Hàng tự thêm" : (p.catalogName ?? "Danh mục Zalo")}</div>
              </td>
              <td className="small">
                {p.sku ? <span className="mono">{p.sku}</span> : <span className="muted">—</span>}
                {p.unitName && <span className="muted"> · {p.unitName}</span>}
              </td>
              <td className="num">{p.price ? fmtMoney(p.price) : <span className="muted">Liên hệ</span>}</td>
              <td className="num">{p.costVnd ? fmtMoney(p.costVnd) : <span className="muted">—</span>}</td>
              <td className="num">
                {p.stock === null ? (
                  <span className="muted small">Không theo dõi</span>
                ) : (
                  <b className={p.stock === 0 ? "warn" : p.stock <= 5 ? "warn" : ""}>{qty(p.stock)}</b>
                )}
                {p.stock === 0 && <div className="warn small">Hết hàng</div>}
              </td>
              <td className="num">{p.stock ? fmtMoney(p.stock * p.costVnd) : ""}</td>
              {canManage && (
                <td className="num">
                  <div className="row gap" style={{ justifyContent: "flex-end" }}>
                    <button className="btn btn-sm" title="Nhập thêm hàng này" onClick={() => setDoc({ kind: "in", product: p })}>
                      + Nhập
                    </button>
                    <button className="btn btn-sm" onClick={() => setEdit(p)}>
                      Sửa
                    </button>
                  </div>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {edit && (
        <ProductEditor
          product={edit === "new" ? null : edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            load();
          }}
        />
      )}
      {doc && list && (
        <DocEditor
          kind={doc.kind}
          products={list}
          initial={doc.product}
          onClose={() => setDoc(null)}
          onSaved={() => {
            setDoc(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function ProductEditor({ product, onClose, onSaved }: { product: StockProduct | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const manual = !product || product.manual;
  const [f, setF] = useState({
    name: product?.name ?? "",
    sku: product?.sku ?? "",
    unitName: product?.unitName ?? "",
    price: product?.price ?? 0,
    costVnd: product?.costVnd ?? 0,
    stock: "",
    enabled: product?.enabled ?? true,
  });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      if (!product) {
        await api("POST", "/stock/products", { name: f.name, sku: f.sku, unitName: f.unitName, price: f.price, costVnd: f.costVnd, stock: f.stock === "" ? null : Number(f.stock) });
        toast("Đã thêm hàng hoá");
      } else {
        await api("PATCH", `/stock/products/${product.id}`, {
          sku: f.sku,
          unitName: f.unitName,
          costVnd: f.costVnd,
          ...(manual ? { name: f.name, price: f.price, enabled: f.enabled } : {}),
        });
        toast("Đã lưu");
      }
      onSaved();
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={product ? `Sửa: ${product.name}` : "Thêm hàng hoá"} onClose={onClose} width={520}>
      <div className="order-detail">
        <label>
          Tên hàng
          <input value={f.name} disabled={!manual} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus={!product} />
          {!manual && <span className="muted small">Hàng từ danh mục Zalo: tên và giá bán sửa trên Zalo rồi đồng bộ lại.</span>}
        </label>
        <div className="row gap">
          <label style={{ flex: 1 }}>
            Mã hàng (SKU)
            <input value={f.sku} placeholder="VD: KEM-01" onChange={(e) => setF({ ...f, sku: e.target.value })} />
          </label>
          <label style={{ flex: 1 }}>
            Đơn vị tính
            <input value={f.unitName} placeholder="hộp, chai, cái…" onChange={(e) => setF({ ...f, unitName: e.target.value })} />
          </label>
        </div>
        <div className="row gap">
          <label style={{ flex: 1 }}>
            Giá bán (đ)
            <input inputMode="numeric" disabled={!manual} value={moneyText(f.price)} onChange={(e) => setF({ ...f, price: Number(digits(e.target.value)) })} />
          </label>
          <label style={{ flex: 1 }}>
            Giá vốn (đ)
            <input inputMode="numeric" value={moneyText(f.costVnd)} onChange={(e) => setF({ ...f, costVnd: Number(digits(e.target.value)) })} />
          </label>
        </div>
        {!product && (
          <label>
            Tồn đầu (để trống = không theo dõi tồn)
            <input inputMode="numeric" value={f.stock} onChange={(e) => setF({ ...f, stock: digits(e.target.value) })} />
          </label>
        )}
        {product && manual && (
          <label className="check">
            <input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> Đang bán (bỏ chọn để ẩn khỏi trợ lý AI)
          </label>
        )}
        {product && <p className="muted small">Số tồn thay đổi qua phiếu nhập / xuất / kiểm kê để giữ lịch sử.</p>}
        <div className="row gap">
          <button className="btn btn-primary" disabled={busy || !f.name.trim()} onClick={save}>
            Lưu
          </button>
          <button className="btn" onClick={onClose}>
            Đóng
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Lập phiếu

type DocLine = { productId: number; quantity: string; unitCostVnd: number };

function DocEditor({
  kind,
  products,
  initial,
  onClose,
  onSaved,
}: {
  kind: "in" | "out" | "adjust";
  products: StockProduct[];
  initial?: StockProduct;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const [lines, setLines] = useState<DocLine[]>(() => (initial ? [{ productId: initial.id, quantity: "", unitCostVnd: initial.costVnd }] : []));
  const [q, setQ] = useState("");
  const [partner, setPartner] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const pickable = products
    .filter((p) => !lines.some((l) => l.productId === p.id))
    .filter((p) => (kind === "out" ? (p.stock ?? 0) > 0 : true))
    .filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()) || (p.sku ?? "").toLowerCase().includes(q.trim().toLowerCase()))
    .slice(0, 8);
  const set = (i: number, patch: Partial<DocLine>) => setLines(lines.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  const total = lines.reduce((s, l) => s + Number(l.quantity || 0) * (kind === "in" ? l.unitCostVnd : (byId.get(l.productId)?.costVnd ?? 0)), 0);
  const title = { in: "Phiếu nhập kho", out: "Phiếu xuất kho", adjust: "Phiếu kiểm kê" }[kind];
  const save = async () => {
    setBusy(true);
    try {
      const r = await api<{ doc: StockDocDetail | null; message?: string }>("POST", "/stock/docs", {
        kind,
        partner,
        note,
        lines: lines.map((l) => ({ productId: l.productId, quantity: Number(l.quantity || 0), ...(kind === "in" ? { unitCostVnd: l.unitCostVnd } : {}) })),
      });
      toast(r.doc ? `Đã lập ${r.doc.code}` : (r.message ?? "Đã lưu"));
      onSaved();
    } catch (e) {
      toast(errText(e), "err");
    } finally {
      setBusy(false);
    }
  };
  const valid = lines.length > 0 && lines.every((l) => l.quantity !== "" && (kind === "adjust" || Number(l.quantity) > 0));
  return (
    <Modal title={title} onClose={onClose} width={720}>
      <div className="order-detail">
        <div className="order-pick">
          <input placeholder="Tìm hàng theo tên hoặc mã để thêm vào phiếu" value={q} onChange={(e) => setQ(e.target.value)} autoFocus={!initial} />
          {q.trim() && pickable.length > 0 && (
            <ul className="order-pick-list" role="listbox">
              {pickable.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setLines([...lines, { productId: p.id, quantity: kind === "adjust" ? String(p.stock ?? 0) : "", unitCostVnd: p.costVnd }]);
                      setQ("");
                    }}
                  >
                    {p.image ? <img src={p.image} alt="" /> : <span className="order-pick-noimg" />}
                    <span className="order-pick-name">
                      {p.name}
                      {p.sku && <span className="muted small mono"> · {p.sku}</span>}
                    </span>
                    <span className="small muted">{p.stock === null ? "Chưa theo dõi" : `Tồn ${qty(p.stock)}`}</span>
                    <span />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {lines.length > 0 && (
          <table className="table order-lines">
            <thead>
              <tr>
                <th>Hàng</th>
                <th className="num">Tồn hiện tại</th>
                <th className="num">{kind === "adjust" ? "Số đếm thực tế" : "Số lượng"}</th>
                {kind === "in" && <th className="num">Giá nhập</th>}
                {kind === "adjust" && <th className="num">Chênh lệch</th>}
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const p = byId.get(l.productId)!;
                const cur = p.stock ?? 0;
                const n = Number(l.quantity || 0);
                return (
                  <tr key={l.productId}>
                    <td>
                      {p.name}
                      {p.unitName && <span className="muted small"> ({p.unitName})</span>}
                      {kind === "out" && n > cur && <div className="warn small">Kho chỉ còn {qty(cur)}</div>}
                    </td>
                    <td className="num muted">{p.stock === null ? "—" : qty(cur)}</td>
                    <td className="num">
                      <input className="order-qty" inputMode="numeric" value={l.quantity} onChange={(e) => set(i, { quantity: digits(e.target.value) })} />
                    </td>
                    {kind === "in" && (
                      <td className="num">
                        <input className="order-money" inputMode="numeric" value={moneyText(l.unitCostVnd)} onChange={(e) => set(i, { unitCostVnd: Number(digits(e.target.value)) })} />
                      </td>
                    )}
                    {kind === "adjust" && <td className={`num ${n - cur < 0 ? "warn" : ""}`}>{l.quantity === "" ? "" : `${n - cur > 0 ? "+" : ""}${qty(n - cur)}`}</td>}
                    <td>
                      <button className="icon-btn" title="Bỏ dòng" onClick={() => setLines(lines.filter((_, k) => k !== i))}>
                        ✕
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {kind !== "adjust" && (
          <label>
            {kind === "in" ? "Nhà cung cấp" : "Người nhận / lý do xuất"}
            <input value={partner} onChange={(e) => setPartner(e.target.value)} placeholder={kind === "in" ? "VD: Công ty Minh Anh" : "VD: Hàng mẫu, hàng hỏng"} />
          </label>
        )}
        <label>
          Ghi chú
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="row between wrap gap">
          <span className="muted">
            {kind === "in" ? "Tổng tiền nhập" : kind === "out" ? "Giá trị xuất (theo giá vốn)" : ""}
            {kind !== "adjust" && <b> {fmtMoney(total)}</b>}
          </span>
          <div className="row gap">
            <button className="btn btn-primary" disabled={busy || !valid} onClick={save}>
              Lưu phiếu
            </button>
            <button className="btn" onClick={onClose}>
              Đóng
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Danh sách phiếu

function DocsTab({ canManage }: { canManage: boolean }) {
  const [kind, setKind] = useState<"" | StockKind>("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: StockDoc[]; total: number; pageSize: number } | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const load = useCallback(() => {
    const p = new URLSearchParams({ page: String(page) });
    if (kind) p.set("kind", kind);
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    api<{ items: StockDoc[]; total: number; pageSize: number }>("GET", `/stock/docs?${p}`)
      .then(setData)
      .catch(() => {});
  }, [kind, from, to, page]);
  useEffect(load, [load]);
  const pages = data ? Math.max(Math.ceil(data.total / data.pageSize), 1) : 1;
  return (
    <div className="card">
      <div className="filters">
        <button className={`chip ${kind === "" ? "on" : ""}`} onClick={() => (setKind(""), setPage(1))}>
          Tất cả
        </button>
        {(Object.keys(STOCK_KIND_LABEL) as StockKind[]).map((k) => (
          <button key={k} className={`chip ${kind === k ? "on" : ""}`} onClick={() => (setKind(k), setPage(1))}>
            {STOCK_KIND_LABEL[k]}
          </button>
        ))}
      </div>
      <div className="row gap wrap voucher-filters">
        <input type="date" value={from} onChange={(e) => (setFrom(e.target.value), setPage(1))} />
        <span className="muted">→</span>
        <input type="date" value={to} onChange={(e) => (setTo(e.target.value), setPage(1))} />
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>Mã phiếu</th>
            <th>Loại</th>
            <th>Nội dung</th>
            <th className="num">Số lượng</th>
            <th className="num">Giá trị</th>
            <th>Ngày lập</th>
          </tr>
        </thead>
        <tbody>
          {data?.items.length === 0 && (
            <tr>
              <td colSpan={6} className="muted empty-state">
                Chưa có phiếu kho nào.
              </td>
            </tr>
          )}
          {data?.items.map((d) => (
            <tr key={d.id} className={`order-tr ${d.cancelledAt ? "inactive" : ""}`} onClick={() => setOpen(d.id)}>
              <td className="mono">
                {d.code}
                {d.cancelledAt && <div className="tag">Đã huỷ</div>}
              </td>
              <td>
                <span className={`tag stock-kind stock-kind-${d.kind}`}>{d.kindLabel}</span>
              </td>
              <td className="small">
                {d.partner && <div>{d.partner}</div>}
                <div className="muted">{d.note ?? (d.refDocCode ? `Đảo ${d.refDocCode}` : "")}</div>
              </td>
              <td className="num">
                {qty(d.quantity)} <span className="muted small">· {d.lineCount} dòng</span>
              </td>
              <td className="num">{fmtMoney(d.totalVnd)}</td>
              <td className="small muted">
                {fmtDateTime(d.createdAt)}
                {d.createdBy && <div>{d.createdBy}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {pages > 1 && (
        <div className="row gap order-pager">
          <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            ‹ Trước
          </button>
          <span className="small muted">
            Trang {page}/{pages}
          </span>
          <button className="btn btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Sau ›
          </button>
        </div>
      )}
      {open !== null && <DocDetailModal id={open} canManage={canManage} onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  );
}

function DocDetailModal({ id, canManage, onClose, onChanged }: { id: number; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<StockDocDetail | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  useEffect(() => {
    api<StockDocDetail>("GET", `/stock/docs/${id}`)
      .then(setD)
      .catch((e) => {
        toast(errText(e), "err");
        onClose();
      });
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return null;
  const cancel = async () => {
    try {
      setD(await api<StockDocDetail>("POST", `/stock/docs/${id}/cancel`, { reason }));
      setCancelling(false);
      toast("Đã huỷ phiếu, tồn kho đã được đảo lại");
      onChanged();
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  return (
    <Modal title={`${d.kindLabel} ${d.code}`} onClose={onClose} width={640}>
      <div className="order-detail">
        <dl className="voucher-dl">
          <dt>Ngày lập</dt>
          <dd>
            {fmtDateTime(d.createdAt)}
            {d.createdBy ? ` · ${d.createdBy}` : ""}
          </dd>
          {d.partner && (
            <>
              <dt>{d.kind === "in" ? "Nhà cung cấp" : "Người nhận"}</dt>
              <dd>{d.partner}</dd>
            </>
          )}
          {d.note && (
            <>
              <dt>Ghi chú</dt>
              <dd>{d.note}</dd>
            </>
          )}
          {d.orderId && (
            <>
              <dt>Đơn hàng</dt>
              <dd className="mono">DH{String(d.orderId).padStart(6, "0")}</dd>
            </>
          )}
          {d.cancelledAt && (
            <>
              <dt>Đã huỷ</dt>
              <dd>
                {fmtDateTime(d.cancelledAt)}
                {d.cancelledByCode ? ` · phiếu đảo ${d.cancelledByCode}` : ""}
              </dd>
            </>
          )}
        </dl>
        <table className="table order-lines">
          <thead>
            <tr>
              <th>Hàng</th>
              <th className="num">Nhập / xuất</th>
              <th className="num">Đơn giá</th>
              <th className="num">Tồn sau</th>
            </tr>
          </thead>
          <tbody>
            {d.lines.map((l) => (
              <tr key={l.productId}>
                <td>
                  {l.name}
                  {l.sku && <span className="muted small mono"> · {l.sku}</span>}
                </td>
                <td className={`num ${l.delta < 0 ? "warn" : "ok"}`}>
                  {l.delta > 0 ? "+" : ""}
                  {qty(l.delta)}
                  {l.unitName ? ` ${l.unitName}` : ""}
                </td>
                <td className="num">{fmtMoney(l.unitCostVnd)}</td>
                <td className="num">{qty(l.balanceAfter)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row between">
          <span className="muted">Tổng giá trị</span>
          <b>{fmtMoney(d.totalVnd)}</b>
        </div>
        {canManage && d.cancellable && !cancelling && (
          <div>
            <button className="btn btn-danger-outline btn-sm" onClick={() => setCancelling(true)}>
              Huỷ phiếu
            </button>
          </div>
        )}
        {cancelling && (
          <div className="care-form">
            <input placeholder="Lý do huỷ" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
            <span className="muted small">Huỷ sẽ lập phiếu đảo ngược để trả tồn kho về như trước, phiếu gốc vẫn được giữ.</span>
            <div className="row gap">
              <button className="btn btn-danger-outline btn-sm" onClick={cancel}>
                Xác nhận huỷ
              </button>
              <button className="btn btn-sm" onClick={() => setCancelling(false)}>
                Không huỷ
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Báo cáo

function ReportTab() {
  const toast = useToast();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(vnToday());
  const [r, setR] = useState<Report | null>(null);
  const [hideIdle, setHideIdle] = useState(false);
  useEffect(() => {
    if (!from || !to) return;
    api<Report>("GET", `/stock/report?from=${from}&to=${to}`)
      .then(setR)
      .catch((e) => toast(errText(e), "err"));
  }, [from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = (r?.items ?? []).filter((i) => !hideIdle || i.qtyIn || i.qtyOut);
  const sum = (k: keyof Report["totals"]) => rows.reduce((t, i) => t + i[k], 0);
  const csv = () => {
    if (!r) return;
    const head = ["Mã hàng", "Tên hàng", "ĐVT", "Tồn đầu", "Nhập", "Xuất", "Trong đó bán", "Tồn cuối", "Giá trị nhập", "Giá trị xuất", "Giá vốn", "Giá trị tồn"];
    const cell = (v: string | number | null) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const body = rows.map((i) =>
      [i.sku, i.name, i.unitName, i.opening, i.qtyIn, i.qtyOut, i.qtySold, i.closing, i.valueIn, i.valueOut, i.costVnd, i.closingValue].map(cell).join(","),
    );
    const blob = new Blob([`﻿${[head.map(cell).join(","), ...body].join("\r\n")}`], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `nhap-xuat-ton_${from}_${to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div className="card">
      <div className="row between wrap gap">
        <div className="row gap wrap voucher-filters">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <span className="muted">→</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          <label className="check">
            <input type="checkbox" checked={hideIdle} onChange={(e) => setHideIdle(e.target.checked)} /> Chỉ hàng có phát sinh
          </label>
        </div>
        <button className="btn btn-sm" disabled={!r} onClick={csv}>
          ⬇ Tải Excel (CSV)
        </button>
      </div>
      <p className="muted small">
        Nhập gồm phiếu nhập, hàng hoàn từ đơn huỷ, kiểm kê thừa; xuất gồm phiếu xuất, hàng giữ cho đơn đã xác nhận, kiểm kê thiếu. Chỉ tính hàng đang theo dõi tồn.
      </p>
      <table className="table">
        <thead>
          <tr>
            <th>Hàng hoá</th>
            <th className="num">Tồn đầu</th>
            <th className="num">Nhập</th>
            <th className="num">Xuất</th>
            <th className="num">Tồn cuối</th>
            <th className="num">Giá trị tồn</th>
          </tr>
        </thead>
        <tbody>
          {r && rows.length === 0 && (
            <tr>
              <td colSpan={6} className="muted empty-state">
                Không có hàng nào{hideIdle ? " có phát sinh trong kỳ" : " đang theo dõi tồn"}.
              </td>
            </tr>
          )}
          {rows.map((i) => (
            <tr key={i.productId}>
              <td>
                {i.name}
                <div className="muted small">
                  {i.sku && <span className="mono">{i.sku} · </span>}
                  {i.unitName ?? ""}
                </div>
              </td>
              <td className="num">{qty(i.opening)}</td>
              <td className="num">
                {i.qtyIn ? <span className="ok">+{qty(i.qtyIn)}</span> : <span className="muted">0</span>}
                {i.valueIn > 0 && <div className="muted small">{fmtMoney(i.valueIn)}</div>}
              </td>
              <td className="num">
                {i.qtyOut ? <span className="warn">−{qty(i.qtyOut)}</span> : <span className="muted">0</span>}
                {i.qtySold > 0 && <div className="muted small">bán {qty(i.qtySold)}</div>}
              </td>
              <td className="num">
                <b>{qty(i.closing)}</b>
              </td>
              <td className="num">{fmtMoney(i.closingValue)}</td>
            </tr>
          ))}
        </tbody>
        {r && rows.length > 0 && (
          <tfoot>
            <tr className="stock-total">
              <td>Tổng cộng</td>
              <td className="num">{qty(sum("opening"))}</td>
              <td className="num">
                +{qty(sum("qtyIn"))}
                <div className="muted small">{fmtMoney(sum("valueIn"))}</div>
              </td>
              <td className="num">
                −{qty(sum("qtyOut"))}
                <div className="muted small">{fmtMoney(sum("valueOut"))}</div>
              </td>
              <td className="num">{qty(sum("closing"))}</td>
              <td className="num">{fmtMoney(sum("closingValue"))}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

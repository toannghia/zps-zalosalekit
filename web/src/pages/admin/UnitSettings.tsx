import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { api, fmtDate, type UnitRef } from "../../api.ts";
import { NavIcon } from "../../components/icons.tsx";
import { errText, useToast } from "../../components/ui.tsx";

type UnitInfo = UnitRef & {
  phone: string | null;
  email: string | null;
  address: string | null;
  website: string | null;
  description: string | null;
  logo: string | null;
  createdAt: number;
  updatedAt: number | null;
  stats: { users: number; admins: number; departments: number; zaloAccounts: number; connected: number };
};

const FIELDS = ["name", "phone", "email", "address", "website", "description"] as const;
type Form = Record<(typeof FIELDS)[number], string>;
const toForm = (u: UnitInfo): Form => ({
  name: u.name,
  phone: u.phone ?? "",
  email: u.email ?? "",
  address: u.address ?? "",
  website: u.website ?? "",
  description: u.description ?? "",
});

const LOGO_SIZE = 256;
const LOGO_MAX = 300_000;

/** Thu ảnh về khung vuông 256px (giữ tỉ lệ, nền trong suốt), trả data URL PNG; ảnh quá nặng thì dùng WebP. */
async function shrinkLogo(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || LOGO_SIZE;
    const h = img.naturalHeight || LOGO_SIZE;
    const k = Math.min(1, LOGO_SIZE / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * k));
    const ch = Math.max(1, Math.round(h * k));
    const side = Math.max(cw, ch);
    const c = document.createElement("canvas");
    c.width = side;
    c.height = side;
    const ctx = c.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, (side - cw) / 2, (side - ch) / 2, cw, ch);
    let out = c.toDataURL("image/png");
    if (out.length > LOGO_MAX) out = c.toDataURL("image/webp", 0.85);
    if (!out.startsWith("data:image/webp") && out.length > LOGO_MAX) out = c.toDataURL("image/jpeg", 0.85);
    if (out.length > LOGO_MAX) throw new Error("Ảnh quá phức tạp, hãy chọn logo khác");
    return out;
  } catch (e) {
    throw e instanceof Error && e.message.startsWith("Ảnh") ? e : new Error("Không đọc được ảnh này – hãy chọn file PNG, JPG, WebP hoặc SVG");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Thông tin đơn vị (chỉ quản trị viên đơn vị): tên hiển thị, liên hệ, mô tả; xem mã đơn vị và link đăng nhập. */
export function UnitSettingsPage({ onUnitChange }: { onUnitChange: (u: UnitRef) => void }) {
  const toast = useToast();
  const [unit, setUnit] = useState<UnitInfo | null>(null);
  const [f, setF] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [logoBusy, setLogoBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<UnitInfo>("GET", "/unit")
      .then((u) => {
        setUnit(u);
        setF(toForm(u));
      })
      .catch((e) => setError(errText(e)));
  }, []);

  if (error) return <div className="page"><div className="card banner banner-warn">{error}</div></div>;
  if (!unit || !f) return <div className="page"><div className="muted">Đang tải…</div></div>;

  const original = toForm(unit);
  const changed = FIELDS.filter((k) => f[k].trim() !== original[k]);
  const loginLink = `${location.origin}/?don-vi=${encodeURIComponent(unit.code)}`;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!changed.length) return;
    setSaving(true);
    try {
      const u = await api<UnitInfo>("PATCH", "/unit", Object.fromEntries(changed.map((k) => [k, f[k].trim()])));
      setUnit(u);
      setF(toForm(u));
      onUnitChange({ id: u.id, name: u.name, code: u.code, logo: u.logo });
      toast("Đã lưu thông tin đơn vị");
    } catch (err) {
      toast(errText(err), "err");
    } finally {
      setSaving(false);
    }
  };
  const saveLogo = async (logo: string | null) => {
    setLogoBusy(true);
    try {
      const u = await api<UnitInfo>("PATCH", "/unit", { logo });
      setUnit(u);
      onUnitChange({ id: u.id, name: u.name, code: u.code, logo: u.logo });
      toast(logo ? "Đã cập nhật logo" : "Đã xoá logo");
    } catch (err) {
      toast(errText(err), "err");
    } finally {
      setLogoBusy(false);
    }
  };
  const pickLogo = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 10_000_000) return toast("Ảnh quá lớn (tối đa 10 MB)", "err");
    try {
      await saveLogo(await shrinkLogo(file));
    } catch (err) {
      toast(errText(err), "err");
    }
  };
  const initials = unit.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  const copyLink = () =>
    void navigator.clipboard.writeText(loginLink).then(
      () => toast("Đã chép link đăng nhập"),
      () => toast("Không chép được – hãy bôi đen và chép tay", "err"),
    );
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  return (
    <div className="page unit-page">
      <header className="page-head">
        <div>
          <h2 className="page-title">
            <NavIcon name="units" />
            Thông tin đơn vị
          </h2>
          <p className="muted">Logo, tên và thông tin liên hệ của đơn vị. Logo và tên đơn vị hiện trên menu của mọi người trong đơn vị.</p>
        </div>
      </header>

      <div className="card unit-hero">
        <div className="unit-logo-box">
          <div className="unit-logo">{unit.logo ? <img src={unit.logo} alt={`Logo ${unit.name}`} /> : <span aria-hidden="true">{initials || "?"}</span>}</div>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden onChange={(e) => void pickLogo(e)} />
          <button type="button" className="btn btn-sm" disabled={logoBusy} onClick={() => fileRef.current?.click()}>
            {logoBusy ? "Đang lưu…" : unit.logo ? "Đổi logo" : "Tải logo lên"}
          </button>
          {unit.logo && (
            <button type="button" className="btn btn-sm btn-ghost unit-logo-del" disabled={logoBusy} onClick={() => void saveLogo(null)}>
              Xoá logo
            </button>
          )}
        </div>
        <div className="unit-hero-main">
          <div className="muted small">Mã đơn vị</div>
          <div className="unit-code">{unit.code}</div>
          <div className="unit-link">
            <code title={loginLink}>{loginLink}</code>
            <button type="button" className="btn btn-sm" onClick={copyLink}>
              Chép link đăng nhập
            </button>
          </div>
          <p className="muted small">Gửi link này cho nhân viên: trang đăng nhập điền sẵn mã đơn vị. Muốn đổi mã đơn vị, liên hệ ZPS.</p>
        </div>
        <dl className="unit-stats">
          <div>
            <dt>Người dùng</dt>
            <dd>{unit.stats.users}</dd>
            <dd className="muted small">{unit.stats.admins} quản trị viên</dd>
          </div>
          <div>
            <dt>Phòng ban</dt>
            <dd>{unit.stats.departments}</dd>
          </div>
          <div>
            <dt>Số Zalo</dt>
            <dd>{unit.stats.zaloAccounts}</dd>
            <dd className="muted small">{unit.stats.connected} đang kết nối</dd>
          </div>
        </dl>
      </div>

      <form className="card form unit-form" onSubmit={save}>
        <h3 className="card-title">Thông tin chung</h3>
        <label className="unit-span">
          Tên đơn vị
          <input value={f.name} onChange={set("name")} required maxLength={200} />
        </label>
        <label>
          Số điện thoại
          <input value={f.phone} onChange={set("phone")} inputMode="tel" maxLength={20} placeholder="0901234567" />
        </label>
        <label>
          Email
          <input type="email" value={f.email} onChange={set("email")} maxLength={200} placeholder="lienhe@congty.vn" />
        </label>
        <label className="unit-span">
          Địa chỉ
          <input value={f.address} onChange={set("address")} maxLength={300} placeholder="Số nhà, đường, phường, quận, tỉnh/thành" />
        </label>
        <label className="unit-span">
          Website / Fanpage
          <input value={f.website} onChange={set("website")} maxLength={200} placeholder="congty.vn" />
        </label>
        <label className="unit-span">
          Giới thiệu ngắn
          <textarea value={f.description} onChange={set("description")} rows={3} maxLength={1000} placeholder="Lĩnh vực, dịch vụ chính, giờ mở cửa…" />
        </label>
        <div className="form-actions unit-span">
          <span className="muted small">
            Tạo ngày {fmtDate(unit.createdAt)}
            {unit.updatedAt ? ` · Cập nhật ${fmtDate(unit.updatedAt)}` : ""}
          </span>
          <button type="button" className="btn" disabled={!changed.length || saving} onClick={() => setF(original)}>
            Huỷ thay đổi
          </button>
          <button className="btn btn-primary" disabled={!changed.length || saving}>
            {saving ? "Đang lưu…" : "Lưu thông tin"}
          </button>
        </div>
      </form>
    </div>
  );
}

import { useEffect, useState, type FormEvent } from "react";
import { api, fmtDate, type UnitRef } from "../../api.ts";
import { NavIcon } from "../../components/icons.tsx";
import { errText, useToast } from "../../components/ui.tsx";

type UnitInfo = UnitRef & {
  phone: string | null;
  email: string | null;
  address: string | null;
  website: string | null;
  description: string | null;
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

/** Thông tin đơn vị (chỉ quản trị viên đơn vị): tên hiển thị, liên hệ, mô tả; xem mã đơn vị và link đăng nhập. */
export function UnitSettingsPage({ onUnitChange }: { onUnitChange: (u: UnitRef) => void }) {
  const toast = useToast();
  const [unit, setUnit] = useState<UnitInfo | null>(null);
  const [f, setF] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      onUnitChange({ id: u.id, name: u.name, code: u.code });
      toast("Đã lưu thông tin đơn vị");
    } catch (err) {
      toast(errText(err), "err");
    } finally {
      setSaving(false);
    }
  };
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
          <p className="muted">Tên và thông tin liên hệ của đơn vị. Tên đơn vị hiện trên menu và trang tài khoản của mọi người trong đơn vị.</p>
        </div>
      </header>

      <div className="card unit-hero">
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

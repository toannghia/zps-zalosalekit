import { useEffect, useState } from "react";
import { api, fmtDate, type UnitRef } from "../api.ts";
import { errText, Modal, useToast } from "./ui.tsx";

type UnitInfo = UnitRef & {
  phone: string | null;
  email: string | null;
  address: string | null;
  website: string | null;
  description: string | null;
  createdAt: number;
  stats: { users: number; admins: number; departments: number; zaloAccounts: number; connected: number };
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

const webHref = (w: string) => (/^https?:\/\//i.test(w) ? w : `https://${w}`);

/** Thông tin chi tiết đơn vị (mở khi bấm logo đơn vị trên menu). Ai trong đơn vị cũng xem được; người có quyền thì có nút Chỉnh sửa. */
export function UnitInfoDialog({ canEdit, onClose }: { canEdit: boolean; onClose: () => void }) {
  const toast = useToast();
  const [unit, setUnit] = useState<UnitInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<UnitInfo>("GET", "/unit").then(setUnit, (e) => setError(errText(e)));
  }, []);
  const loginLink = unit ? `${location.origin}/?don-vi=${encodeURIComponent(unit.code)}` : "";
  const copy = () =>
    void navigator.clipboard.writeText(loginLink).then(
      () => toast("Đã chép link đăng nhập"),
      () => toast("Không chép được, hãy chọn và sao chép thủ công", "err"),
    );
  const rows: [string, React.ReactNode][] = unit
    ? [
        ["Số điện thoại", unit.phone && <a href={`tel:${unit.phone}`}>{unit.phone}</a>],
        ["Email", unit.email && <a href={`mailto:${unit.email}`}>{unit.email}</a>],
        ["Địa chỉ", unit.address],
        [
          "Website",
          unit.website && (
            <a href={webHref(unit.website)} target="_blank" rel="noreferrer noopener">
              {unit.website}
            </a>
          ),
        ],
        ["Ngày tham gia", fmtDate(unit.createdAt)],
      ]
    : [];
  return (
    <Modal title="Thông tin đơn vị" onClose={onClose} width={540}>
      {error && <div className="form-error">{error}</div>}
      {!unit && !error && <div className="muted">Đang tải…</div>}
      {unit && (
        <div className="unit-info">
          <div className="unit-info-head">
            {unit.logo ? <img className="unit-info-logo" src={unit.logo} alt="" /> : <span className="unit-info-logo badge">{initials(unit.name)}</span>}
            <div>
              <h3>{unit.name}</h3>
              <div className="muted small">
                Mã đơn vị <b className="unit-info-code">{unit.code}</b>
              </div>
            </div>
          </div>
          {unit.description && <p className="unit-info-desc">{unit.description}</p>}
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
          <dl className="sd-kv unit-info-kv">
            {rows.map(([k, v]) => (
              <div key={k} style={{ display: "contents" }}>
                <dt>{k}</dt>
                <dd>{v || <span className="muted">Chưa có</span>}</dd>
              </div>
            ))}
          </dl>
          <div className="unit-link">
            <code title={loginLink}>{loginLink}</code>
            <button type="button" className="btn btn-sm" onClick={copy}>
              Chép link đăng nhập
            </button>
          </div>
          <div className="form-actions">
            {canEdit && (
              <a
                className="btn form-actions-left"
                href="#/unit"
                onClick={() => {
                  onClose();
                }}
              >
                Chỉnh sửa thông tin
              </a>
            )}
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Đóng
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

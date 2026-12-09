import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, fmtDate, fmtDateTime, type Department, type Staff, type User, type ZaloAccount } from "../../api.ts";
import { Avatar, errText, Modal, useToast } from "../../components/ui.tsx";

/* ------------------------------------------------------------------ */
/* Kiểu dữ liệu                                                        */
/* ------------------------------------------------------------------ */

export type Position = {
  id: number;
  name: string;
  description: string | null;
  sortOrder: number;
  /** Quyền chức năng của chức vụ */
  permissions: string[];
  createdAt: number;
  memberCount: number;
};
export type PermissionDef = { code: string; short: string; group: string; label: string };

type ActivityEvent = { id: number; kind: string; ip: string | null; userAgent: string | null; detail: string | null; at: number; actor: string | null };
type Activity = { lastLoginAt: number | null; failedLast24h: number; events: ActivityEvent[] };

export type StaffAction =
  | "view"
  | "edit"
  | "role"
  | "position"
  | "departments"
  | "access"
  | "handover"
  | "transfer"
  | "password"
  | "security"
  | "activity"
  | "toggle"
  | "delete";

/* ------------------------------------------------------------------ */
/* Icon nét mảnh cho menu                                              */
/* ------------------------------------------------------------------ */

const ICONS: Record<string, ReactNode> = {
  view: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="10" r="3" />
      <path d="M6.2 18.4a6.5 6.5 0 0 1 11.6 0" />
    </>
  ),
  edit: <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />,
  role: (
    <>
      <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8 7.5 9.5 4.3-1.5 7.5-4.9 7.5-9.5V6Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  position: (
    <>
      <path d="m3.5 6 1.5 1.5L8 4.5" />
      <path d="m3.5 12.5 1.5 1.5 3-3" />
      <path d="M11 6h10M11 12.5h10M11 19h10" />
      <path d="M4 19h4" />
    </>
  ),
  departments: (
    <>
      <rect x="9" y="3" width="6" height="5" rx="1" />
      <rect x="3" y="16" width="6" height="5" rx="1" />
      <rect x="15" y="16" width="6" height="5" rx="1" />
      <path d="M12 8v4M6 16v-2a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2" />
    </>
  ),
  access: (
    <>
      <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
      <path d="M10.5 18.5h3" />
      <path d="m9.5 10.5 2 2 3.5-3.5" />
    </>
  ),
  handover: (
    <>
      <path d="M7 7h12l-3-3M17 17H5l3 3" />
    </>
  ),
  transfer: (
    <>
      <circle cx="8" cy="8" r="3" />
      <path d="M3 19a5 5 0 0 1 10 0" />
      <path d="M14 12h7l-2.5-2.5M21 12l-2.5 2.5" />
    </>
  ),
  password: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="m10.8 12.2 8.7-8.7M16 7l2.5 2.5M14 9l2 2" />
    </>
  ),
  security: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
    </>
  ),
  activity: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="1.5" />
      <path d="M9 20h6M12 16v4" />
    </>
  ),
  toggleOff: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m5.7 5.7 12.6 12.6" />
    </>
  ),
  toggleOn: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12.5 2.5 2.5L16 9.5" />
    </>
  ),
  delete: (
    <>
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
    </>
  ),
  more: (
    <>
      <circle cx="5.5" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </>
  ),
};

function MIcon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg className="m-icon" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {ICONS[name]}
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Menu "⋯" trên từng nhân viên                                        */
/* ------------------------------------------------------------------ */

type MenuItem = { action: StaffAction; label: string; icon: string; danger?: boolean } | "sep";

export function staffMenuItems(s: Staff, me: User): MenuItem[] {
  const self = s.id === me.id;
  // Người quản lý nhân viên không phải quản trị viên: chỉ xem được tài khoản quản trị viên
  if (me.role !== "admin" && s.role === "admin") {
    return [
      { action: "view", label: "Xem hồ sơ", icon: "view" },
      { action: "activity", label: "Thiết bị và lịch sử", icon: "activity" },
    ];
  }
  const meAdmin = me.role === "admin";
  const items: MenuItem[] = [
    { action: "view", label: "Xem hồ sơ", icon: "view" },
    { action: "edit", label: "Sửa hồ sơ", icon: "edit" },
    "sep",
  ];
  if (!self && meAdmin) items.push({ action: "role", label: "Đổi loại tài khoản", icon: "role" });
  if (!self || meAdmin) items.push({ action: "position", label: "Gán chức vụ", icon: "position" });
  if (s.role !== "admin" && (!self || meAdmin)) {
    items.push({ action: "departments", label: "Gán phòng ban", icon: "departments" });
    items.push({ action: "access", label: "Phân quyền số Zalo", icon: "access" });
  }
  if (s.assignedCount > 0) {
    items.push({ action: "transfer", label: "Chuyển khách đã chọn", icon: "transfer" });
    items.push({ action: "handover", label: "Bàn giao toàn bộ khách", icon: "handover" });
  }
  items.push("sep", { action: "password", label: "Đặt lại mật khẩu", icon: "password" });
  items.push({ action: "security", label: "Bảo mật", icon: "security" });
  items.push({ action: "activity", label: "Thiết bị và lịch sử", icon: "activity" });
  if (!self) {
    items.push("sep");
    items.push(s.active ? { action: "toggle", label: "Vô hiệu hoá", icon: "toggleOff", danger: true } : { action: "toggle", label: "Kích hoạt lại", icon: "toggleOn" });
    items.push({ action: "delete", label: "Xoá nhân viên", icon: "delete", danger: true });
  }
  return items;
}

/** Nút "⋯" mở menu thao tác. Menu vẽ ngoài bảng (portal) để không bị cắt, tự lật lên khi gần đáy màn hình. */
export function StaffMenu({ staff, me, onAction }: { staff: Staff; me: User; onAction: (a: StaffAction) => void }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !btn.current || !menu.current) return;
    const r = btn.current.getBoundingClientRect();
    const m = menu.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let top = r.bottom + 6;
    if (top + m.height > vh - 8) top = Math.max(8, r.top - m.height - 6);
    const left = Math.min(Math.max(8, r.right - m.width), vw - m.width - 8);
    setPos({ top, left });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      const t = e.target as Node;
      if (menu.current?.contains(t) || btn.current?.contains(t)) return;
      setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        btn.current?.focus();
      }
    };
    const away = () => setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", away);
    window.addEventListener("scroll", away, true);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", away);
      window.removeEventListener("scroll", away, true);
    };
  }, [open]);

  useEffect(() => {
    if (open && pos) menu.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [open, pos]);

  const items = staffMenuItems(staff, me);
  const move = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const list = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
  };

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`btn btn-icon staff-more ${open ? "on" : ""}`}
        aria-label={`Thao tác với ${staff.displayName}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setPos(null);
          setOpen((o) => !o);
        }}
      >
        <MIcon name="more" />
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            className="staff-menu"
            role="menu"
            aria-label={`Thao tác với ${staff.displayName}`}
            style={pos ? { top: pos.top, left: pos.left } : { top: -9999, left: -9999 }}
            onKeyDown={move}
          >
            {items.map((it, i) =>
              it === "sep" ? (
                <div key={`s${i}`} className="staff-menu-sep" role="separator" />
              ) : (
                <button
                  key={it.action}
                  type="button"
                  role="menuitem"
                  className={`staff-menu-item ${it.danger ? "danger" : ""}`}
                  onClick={() => {
                    setOpen(false);
                    onAction(it.action);
                  }}
                >
                  <MIcon name={it.icon} />
                  <span>{it.label}</span>
                </button>
              ),
            )}
          </div>,
          document.body,
        )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Thiết bị từ user-agent                                              */
/* ------------------------------------------------------------------ */

export function describeDevice(ua: string | null): { label: string; mobile: boolean } {
  if (!ua) return { label: "Không rõ thiết bị", mobile: false };
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(ua)
            ? "macOS"
            : /Linux/.test(ua)
              ? "Linux"
              : "Thiết bị khác";
  const browser = /Zalo/i.test(ua)
    ? "Zalo"
    : /Edg\//.test(ua)
      ? "Edge"
      : /OPR\/|Opera/.test(ua)
        ? "Opera"
        : /CriOS|Chrome\//.test(ua)
          ? "Chrome"
          : /FxiOS|Firefox\//.test(ua)
            ? "Firefox"
            : /Safari\//.test(ua)
              ? "Safari"
              : "";
  return { label: browser ? `${browser} trên ${os}` : os, mobile: /iPhone|Android|Mobile/.test(ua) };
}

const EVENT_LABEL: Record<string, { label: string; tone: "ok" | "warn" | "info" | "danger" }> = {
  login: { label: "Đăng nhập", tone: "ok" },
  login_failed: { label: "Đăng nhập sai mật khẩu", tone: "danger" },
  logout_all: { label: "Bị đăng xuất khỏi mọi thiết bị", tone: "warn" },
  password_reset: { label: "Quản trị viên đặt lại mật khẩu", tone: "warn" },
  password_changed: { label: "Tự đổi mật khẩu", tone: "info" },
  locked: { label: "Bị vô hiệu hoá", tone: "danger" },
  unlocked: { label: "Được kích hoạt lại", tone: "ok" },
  role_changed: { label: "Đổi loại tài khoản", tone: "info" },
};

const ROLE_NAME: Record<string, string> = { admin: "Quản trị viên", staff: "Nhân viên" };

/* ------------------------------------------------------------------ */
/* Hộp thoại                                                           */
/* ------------------------------------------------------------------ */

/**
 * Chi tiết nhân viên: khung trượt từ bên phải. Mỗi mục có nút mở đúng thao tác (Sửa hồ sơ, Đổi vai trò, Đổi chức vụ…).
 */
export function StaffDetail({
  staff,
  me,
  accounts,
  positions,
  onClose,
  onAction,
}: {
  staff: Staff;
  me: User;
  accounts: ZaloAccount[];
  positions: Position[];
  onClose: () => void;
  onAction: (a: StaffAction) => void;
}) {
  const positionPerms = positions.find((p) => p.id === staff.position?.id)?.permissions;
  const { data } = useActivity(staff.id, staff.lastLoginAt);
  const self = staff.id === me.id;
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector(".modal-backdrop") && onClose();
    window.addEventListener("keydown", key);
    panel.current?.focus();
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  const accName = (id: number) => accounts.find((a) => a.id === id)?.displayName ?? `#${id}`;
  const none = <span className="muted">Chưa có</span>;
  const lastPw = data?.events.find((e) => e.kind === "password_reset" || e.kind === "password_changed");
  const devices = deviceList(data?.events ?? []).slice(0, 3);

  const roleRow = (icon: string, label: string, value: ReactNode, action: StaffAction | null, actionLabel = "Đổi") => (
    <div className="sd-role-row">
      <span className="sd-role-ic">
        <MIcon name={icon} />
      </span>
      <span className="sd-role-main">
        <span className="muted small">{label}</span>
        <span className="sd-role-val">{value}</span>
      </span>
      {action && (
        <button type="button" className="btn btn-sm" onClick={() => onAction(action)}>
          {actionLabel}
        </button>
      )}
    </div>
  );

  return createPortal(
    <div className="sd-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside ref={panel} className="sd-panel" role="dialog" aria-modal="true" aria-label={`Chi tiết nhân viên ${staff.displayName}`} tabIndex={-1}>
        <header className="sd-head">
          <Avatar name={staff.displayName} size={56} />
          <div className="sd-head-main">
            <h3>{staff.displayName}</h3>
            <div className="sd-pills">
              <span className="sd-pill">{ROLE_NAME[staff.role]}</span>
              {staff.active ? <span className="sd-pill ok">✓ Hoạt động</span> : <span className="sd-pill off">Đã vô hiệu hoá</span>}
            </div>
          </div>
          <button type="button" className="icon-btn sd-x" onClick={onClose} aria-label="Đóng">
            ×
          </button>
        </header>

        <div className="sd-body">
          <section className="sd-sec">
            <div className="sd-sec-head">
              <h4>Tài khoản</h4>
              <button type="button" className="link-btn" onClick={() => onAction("edit")}>
                Sửa hồ sơ
              </button>
            </div>
            <dl className="sd-kv">
              <dt>Mã nhân viên</dt>
              <dd className="mono">{staff.staffCode || none}</dd>
              <dt>Tên đăng nhập</dt>
              <dd className="mono">{staff.username}</dd>
              <dt>Email</dt>
              <dd>{staff.email || none}</dd>
              <dt>Điện thoại</dt>
              <dd>{staff.phone || none}</dd>
              <dt>Tham gia</dt>
              <dd>{fmtDate(staff.createdAt)}</dd>
              {staff.note && (
                <>
                  <dt>Ghi chú</dt>
                  <dd>{staff.note}</dd>
                </>
              )}
            </dl>
          </section>

          <section className="sd-sec">
            <div className="sd-sec-head">
              <h4>Vai trò và quyền</h4>
            </div>
            <div className="sd-roles">
              {roleRow("view", "Vai trò quản trị", ROLE_NAME[staff.role], self ? null : "role")}
              {roleRow(
                "position",
                "Chức vụ (quyền chức năng)",
                staff.role === "admin" ? (
                  <>
                    {staff.position?.name ?? "Quản trị viên"} <span className="muted">· toàn quyền</span>
                  </>
                ) : staff.position ? (
                  <>
                    {staff.position.name} <span className="muted">· {positionPerms?.length ? `${positionPerms.length} quyền` : "chưa có quyền"}</span>
                  </>
                ) : (
                  <span className="muted">Chưa có chức vụ – chỉ dùng Tin nhắn, Danh bạ, Mã ưu đãi</span>
                ),
                "position",
              )}
              {staff.role !== "admin" &&
                roleRow(
                  "departments",
                  "Phòng ban",
                  staff.departments.length ? (
                    <span className="acc-perm-list">
                      {staff.departments.map((d) => (
                        <span key={d.id} className="tag tag-dept">
                          {d.name}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="muted">Chưa thuộc phòng ban nào</span>
                  ),
                  "departments",
                )}
              {roleRow(
                "access",
                "Số Zalo được dùng",
                staff.role === "admin" ? (
                  "Toàn quyền mọi số"
                ) : staff.access.length ? (
                  <span className="acc-perm-list">
                    {staff.access.map((a) => (
                      <span key={a.zaloAccountId} className="tag tag-acc">
                        {accName(a.zaloAccountId)}
                        {a.canViewUnassigned && " · nhận khách mới"}
                        {!a.canSend && " · chỉ xem"}
                      </span>
                    ))}
                  </span>
                ) : (
                  <span className="muted">Chưa cấp số nào</span>
                ),
                staff.role === "admin" ? null : "access",
                "Phân quyền",
              )}
              {roleRow(
                "handover",
                "Đang phụ trách",
                `${staff.assignedCount} khách`,
                staff.assignedCount > 0 ? "transfer" : null,
                "Chuyển khách",
              )}
            </div>
          </section>

          <section className="sd-sec">
            <div className="sd-sec-head">
              <h4>Bảo mật</h4>
              <button type="button" className="link-btn" onClick={() => onAction("security")}>
                Thiết lập
              </button>
            </div>
            <dl className="sd-kv">
              <dt>Đăng nhập gần nhất</dt>
              <dd>{staff.lastLoginAt ? fmtDateTime(staff.lastLoginAt) : <span className="muted">Chưa đăng nhập</span>}</dd>
              <dt>Đổi mật khẩu</dt>
              <dd>
                {lastPw ? `${fmtDateTime(lastPw.at)} · ${lastPw.kind === "password_reset" ? "quản trị viên đặt lại" : "tự đổi"}` : <span className="muted">Chưa ghi nhận</span>}
              </dd>
              <dt>Đăng nhập sai</dt>
              <dd>{data ? data.failedLast24h ? <span className="warn">{data.failedLast24h} lần trong 24 giờ</span> : "Không có trong 24 giờ" : "…"}</dd>
            </dl>
          </section>

          <section className="sd-sec">
            <div className="sd-sec-head">
              <h4>Thiết bị và đăng nhập</h4>
              <button type="button" className="link-btn" onClick={() => onAction("activity")}>
                Xem lịch sử
              </button>
            </div>
            {!data ? (
              <p className="muted small">Đang tải…</p>
            ) : devices.length === 0 ? (
              <p className="muted small">Chưa có lần đăng nhập nào được ghi nhận.</p>
            ) : (
              <ul className="device-list">
                {devices.map((d) => (
                  <li key={d.label}>
                    <span className="device-ic">
                      <MIcon name={d.mobile ? "access" : "activity"} />
                    </span>
                    <span>
                      <b>{d.label}</b>
                      <span className="muted small">
                        {relTime(d.last)}
                        {d.ip && ` · IP ${d.ip}`}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <footer className="sd-foot">
          {!self ? (
            <button type="button" className={`btn sd-foot-btn ${staff.active ? "btn-danger-outline" : ""}`} onClick={() => onAction("toggle")}>
              <MIcon name={staff.active ? "toggleOff" : "toggleOn"} />
              {staff.active ? "Vô hiệu hoá" : "Kích hoạt lại"}
            </button>
          ) : (
            <span />
          )}
          <button type="button" className="btn sd-foot-btn" onClick={() => onAction("password")}>
            <MIcon name="password" />
            Đặt lại mật khẩu
          </button>
        </footer>
      </aside>
    </div>,
    document.body,
  );
}

/** "hôm nay 09:20", "hôm qua 18:05" hoặc ngày giờ đầy đủ. */
function relTime(ts: number) {
  const d = new Date(ts);
  const hm = d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === new Date().toDateString()) return `hôm nay ${hm}`;
  if (d.toDateString() === new Date(Date.now() - 86_400_000).toDateString()) return `hôm qua ${hm}`;
  return fmtDateTime(ts);
}

/** Gom các lần đăng nhập thành công theo thiết bị (trình duyệt + hệ điều hành), mới nhất trước. */
function deviceList(events: ActivityEvent[]) {
  const devices = new Map<string, { label: string; mobile: boolean; last: number; ip: string | null; count: number }>();
  for (const e of events) {
    if (e.kind !== "login") continue;
    const d = describeDevice(e.userAgent);
    const cur = devices.get(d.label);
    if (cur) cur.count++;
    else devices.set(d.label, { ...d, last: e.at, ip: e.ip, count: 1 });
  }
  return [...devices.values()];
}

export function RoleDialog({ staff, onClose, onDone }: { staff: Staff; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [role, setRole] = useState(staff.role);
  const [saving, setSaving] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (role === staff.role) return onClose();
    setSaving(true);
    try {
      await api("PATCH", `/staff/${staff.id}`, { role });
      toast(`${staff.displayName} giờ là ${ROLE_NAME[role]!.toLowerCase()}. Người này sẽ phải đăng nhập lại.`);
      onDone();
      onClose();
    } catch (err) {
      toast(errText(err), "err");
    } finally {
      setSaving(false);
    }
  };
  const opt = (value: Staff["role"], title: string, hint: string) => (
    <label className={`choice ${role === value ? "on" : ""}`}>
      <input type="radio" name="role" checked={role === value} onChange={() => setRole(value)} />
      <span>
        <b>{title}</b>
        <span className="muted small">{hint}</span>
      </span>
    </label>
  );
  return (
    <Modal title={`Đổi loại tài khoản – ${staff.displayName}`} onClose={onClose} width={460}>
      <form className="form" onSubmit={submit}>
        {opt("staff", "Nhân viên", "Chỉ dùng các số Zalo được cấp qua phòng ban hoặc quyền riêng; thấy khách theo quyền.")}
        {opt("admin", "Quản trị viên", "Toàn quyền: mọi số Zalo, mọi khách, quản lý nhân viên, cài đặt của đơn vị.")}
        <p className="muted small">Đổi loại tài khoản sẽ đăng xuất người này để áp dụng quyền mới.</p>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-primary" disabled={saving || role === staff.role}>
            Lưu
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function AssignPositionDialog({
  staff,
  positions,
  onClose,
  onDone,
  onManage,
}: {
  staff: Staff;
  positions: Position[];
  onClose: () => void;
  onDone: () => void;
  onManage: () => void;
}) {
  const toast = useToast();
  const [pid, setPid] = useState<number | null>(staff.position?.id ?? null);
  const [saving, setSaving] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api("PATCH", `/staff/${staff.id}`, { positionId: pid });
      const name = positions.find((p) => p.id === pid)?.name;
      toast(name ? `Đã gán chức vụ “${name}” cho ${staff.displayName}` : `Đã bỏ chức vụ của ${staff.displayName}`);
      onDone();
      onClose();
    } catch (err) {
      toast(errText(err), "err");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={`Gán chức vụ – ${staff.displayName}`} onClose={onClose} width={460}>
      <form className="form" onSubmit={submit}>
        {positions.length === 0 ? (
          <p className="muted">
            Đơn vị chưa có chức vụ nào.{" "}
            <button type="button" className="link-btn" onClick={onManage}>
              Tạo chức vụ
            </button>
          </p>
        ) : (
          <div className="choice-list">
            {positions.map((p) => (
              <label key={p.id} className={`choice ${pid === p.id ? "on" : ""}`}>
                <input type="radio" name="pos" checked={pid === p.id} onChange={() => setPid(p.id)} />
                <span>
                  <b>
                    {p.name} <span className="muted small">· {p.permissions.length ? `${p.permissions.length} quyền` : "chưa có quyền"}</span>
                  </b>
                  {p.description && <span className="muted small">{p.description}</span>}
                </span>
              </label>
            ))}
            <label className={`choice ${pid === null ? "on" : ""}`}>
              <input type="radio" name="pos" checked={pid === null} onChange={() => setPid(null)} />
              <span>
                <b>Chưa có chức vụ</b>
              </span>
            </label>
          </div>
        )}
        <p className="muted small">
          Chức vụ quyết định được dùng <b>trang quản lý nào</b>. Số Zalo và khách được thấy vẫn theo phòng ban. Đổi chức vụ sẽ tải lại quyền của người này.
        </p>
        <div className="form-actions">
          <button type="button" className="link-btn form-actions-left" onClick={onManage}>
            Quản lý danh sách chức vụ
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-primary" disabled={saving || positions.length === 0}>
            Lưu
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function AssignDepartmentsDialog({ staff, departments, onClose, onDone }: { staff: Staff; departments: Department[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [ids, setIds] = useState<number[]>(staff.departments.map((d) => d.id));
  const [saving, setSaving] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api("PUT", `/staff/${staff.id}/departments`, { departmentIds: ids });
      toast(`Đã cập nhật phòng ban của ${staff.displayName}`);
      onDone();
      onClose();
    } catch (err) {
      toast(errText(err), "err");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={`Gán phòng ban – ${staff.displayName}`} onClose={onClose} width={460}>
      <form className="form" onSubmit={submit}>
        {departments.length === 0 ? (
          <p className="muted">Đơn vị chưa có phòng ban nào. Tạo phòng ban ở tab “Phòng ban”.</p>
        ) : (
          <div className="choice-list">
            {departments.map((d) => (
              <label key={d.id} className={`choice ${ids.includes(d.id) ? "on" : ""}`}>
                <input type="checkbox" checked={ids.includes(d.id)} onChange={(e) => setIds(e.target.checked ? [...ids, d.id] : ids.filter((x) => x !== d.id))} />
                <span>
                  <b>{d.name}</b>
                  <span className="muted small">
                    {d.access.length ? `${d.access.length} số Zalo` : "Chưa cấp số Zalo"}
                    {d.description ? ` · ${d.description}` : ""}
                  </span>
                </span>
              </label>
            ))}
          </div>
        )}
        <p className="muted small">Nhân viên nhận quyền trên các số Zalo của mọi phòng ban mình thuộc (cộng với quyền cấp riêng).</p>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-primary" disabled={saving || departments.length === 0}>
            Lưu
          </button>
        </div>
      </form>
    </Modal>
  );
}

function useActivity(staffId: number, reloadKey?: unknown) {
  const [data, setData] = useState<Activity | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Activity>("GET", `/staff/${staffId}/activity`).then(setData, (e) => setError(errText(e)));
  }, [staffId, reloadKey]);
  return { data, error };
}

export function SecurityDialog({
  staff,
  me,
  onClose,
  onDone,
  onResetPassword,
  onToggle,
  onActivity,
}: {
  staff: Staff;
  me: User;
  onClose: () => void;
  onDone: () => void;
  onResetPassword: () => void;
  onToggle: () => void;
  onActivity: () => void;
}) {
  const toast = useToast();
  const { data } = useActivity(staff.id);
  const [busy, setBusy] = useState(false);
  const self = staff.id === me.id;
  const logoutAll = async () => {
    if (!window.confirm(`Đăng xuất “${staff.displayName}” khỏi mọi thiết bị? Người này phải đăng nhập lại.`)) return;
    setBusy(true);
    try {
      await api("POST", `/staff/${staff.id}/logout-all`);
      toast(`Đã đăng xuất ${staff.displayName} khỏi mọi thiết bị`);
      onDone();
    } catch (err) {
      toast(errText(err), "err");
    } finally {
      setBusy(false);
    }
  };
  const lastPw = data?.events.find((e) => e.kind === "password_reset" || e.kind === "password_changed");
  return (
    <Modal title={`Bảo mật – ${staff.displayName}`} onClose={onClose} width={520}>
      <dl className="profile-list">
        <div className="profile-row">
          <dt>Trạng thái</dt>
          <dd>{staff.active ? <span className="ok">Đang hoạt động</span> : <span className="warn">Đã vô hiệu hoá – không đăng nhập được</span>}</dd>
        </div>
        <div className="profile-row">
          <dt>Đăng nhập gần nhất</dt>
          <dd>{staff.lastLoginAt ? fmtDateTime(staff.lastLoginAt) : "Chưa đăng nhập"}</dd>
        </div>
        <div className="profile-row">
          <dt>Đổi mật khẩu gần nhất</dt>
          <dd>{lastPw ? `${fmtDateTime(lastPw.at)} (${lastPw.kind === "password_reset" ? "quản trị viên đặt lại" : "tự đổi"})` : <span className="muted">Chưa ghi nhận</span>}</dd>
        </div>
        <div className="profile-row">
          <dt>Đăng nhập sai (24 giờ)</dt>
          <dd>{data ? data.failedLast24h > 0 ? <span className="warn">{data.failedLast24h} lần</span> : "Không có" : "…"}</dd>
        </div>
      </dl>
      {data && data.failedLast24h >= 3 && (
        <div className="banner banner-warn security-warn">Có nhiều lần đăng nhập sai gần đây. Nên đặt lại mật khẩu và đăng xuất khỏi mọi thiết bị.</div>
      )}
      <div className="security-actions">
        <button type="button" className="sec-btn" onClick={onResetPassword}>
          <MIcon name="password" />
          <span>
            <b>Đặt lại mật khẩu</b>
            <span className="muted small">Đặt mật khẩu mới; mọi thiết bị đang đăng nhập bị đăng xuất.</span>
          </span>
        </button>
        {!self && (
          <button type="button" className="sec-btn" onClick={() => void logoutAll()} disabled={busy}>
            <MIcon name="security" />
            <span>
              <b>Đăng xuất khỏi mọi thiết bị</b>
              <span className="muted small">Dùng khi nghi lộ mật khẩu hoặc mất điện thoại. Mật khẩu giữ nguyên.</span>
            </span>
          </button>
        )}
        <button type="button" className="sec-btn" onClick={onActivity}>
          <MIcon name="activity" />
          <span>
            <b>Xem thiết bị và lịch sử</b>
            <span className="muted small">Các lần đăng nhập, đăng nhập sai và thay đổi bảo mật.</span>
          </span>
        </button>
        {!self && (
          <button type="button" className={`sec-btn ${staff.active ? "danger" : ""}`} onClick={onToggle}>
            <MIcon name={staff.active ? "toggleOff" : "toggleOn"} />
            <span>
              <b>{staff.active ? "Vô hiệu hoá tài khoản" : "Kích hoạt lại tài khoản"}</b>
              <span className="muted small">{staff.active ? "Chặn đăng nhập ngay, vẫn giữ lịch sử làm việc." : "Cho phép đăng nhập trở lại."}</span>
            </span>
          </button>
        )}
      </div>
      <div className="form-actions">
        <button type="button" className="btn" onClick={onClose}>
          Đóng
        </button>
      </div>
    </Modal>
  );
}

export function ActivityDialog({ staff, onClose }: { staff: Staff; onClose: () => void }) {
  const { data, error } = useActivity(staff.id);
  const devices = deviceList(data?.events ?? []);
  return (
    <Modal title={`Thiết bị và lịch sử – ${staff.displayName}`} onClose={onClose} width={620}>
      {error && <div className="form-error">{error}</div>}
      {!data && !error && <div className="muted">Đang tải…</div>}
      {data && (
        <>
          <h4 className="act-title">Thiết bị đã đăng nhập</h4>
          {devices.length === 0 ? (
            <p className="muted small">Chưa có lần đăng nhập nào được ghi nhận.</p>
          ) : (
            <ul className="device-list">
              {devices.map((d) => (
                <li key={d.label}>
                  <span className="device-ic">
                    <MIcon name={d.mobile ? "access" : "activity"} />
                  </span>
                  <span>
                    <b>{d.label}</b>
                    <span className="muted small">
                      Lần cuối {fmtDateTime(d.last)}
                      {d.ip && ` · IP ${d.ip}`} · {d.count} lần
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <h4 className="act-title">Lịch sử</h4>
          {data.events.length === 0 ? (
            <p className="muted small">Chưa có hoạt động nào.</p>
          ) : (
            <ul className="act-list">
              {data.events.map((e) => {
                const meta = EVENT_LABEL[e.kind] ?? { label: e.kind, tone: "info" as const };
                const dev = e.userAgent ? describeDevice(e.userAgent).label : null;
                return (
                  <li key={e.id} className={`act-${meta.tone}`}>
                    <i aria-hidden="true" />
                    <span>
                      <b>
                        {meta.label}
                        {e.kind === "role_changed" && e.detail ? `: ${ROLE_NAME[e.detail] ?? e.detail}` : ""}
                      </b>
                      <span className="muted small">
                        {fmtDateTime(e.at)}
                        {e.actor && e.kind !== "password_changed" && ` · bởi ${e.actor}`}
                        {dev && (e.kind === "login" || e.kind === "login_failed") && ` · ${dev}`}
                        {e.ip && (e.kind === "login" || e.kind === "login_failed") && ` · IP ${e.ip}`}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="muted small">Hiện 100 hoạt động gần nhất. Lịch sử được ghi từ khi có tính năng này.</p>
        </>
      )}
      <div className="form-actions">
        <button type="button" className="btn" onClick={onClose}>
          Đóng
        </button>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Tab Chức vụ: mỗi chức vụ gom một nhóm quyền chức năng                */
/* ------------------------------------------------------------------ */

export function PositionsTab({
  positions,
  catalog,
  staff,
  me,
  onChanged,
}: {
  positions: Position[];
  catalog: PermissionDef[];
  staff: Staff[];
  me: User;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState<Position | "new" | null>(null);
  const [q, setQ] = useState("");
  const label = (code: string) => catalog.find((c) => c.code === code)?.short ?? code;
  const full = (code: string) => catalog.find((c) => c.code === code)?.label ?? code;
  const holders = (id: number) => staff.filter((s) => s.position?.id === id);
  const remove = async (p: Position) => {
    const n = holders(p.id).length;
    if (!window.confirm(`Xoá chức vụ “${p.name}”?${n ? ` ${n} nhân viên đang giữ chức vụ này sẽ mất các quyền của nó.` : ""}`)) return;
    try {
      await api("DELETE", `/positions/${p.id}`);
      toast(`Đã xoá chức vụ ${p.name}`);
      onChanged();
    } catch (e) {
      toast(errText(e), "err");
    }
  };
  const key = q.trim().toLowerCase();
  const shown = positions.filter((p) => !key || p.name.toLowerCase().includes(key) || (p.description ?? "").toLowerCase().includes(key));
  const noPosition = staff.filter((s) => !s.position && s.role !== "admin").length;
  return (
    <div className="positions">
      <div className="positions-head">
        <p className="muted">
          Chức vụ gom các <b>quyền chức năng</b> (được dùng trang quản lý nào) để gán cho nhân viên. Số Zalo và khách mỗi người được thấy vẫn theo <b>phòng ban</b>. Nhân viên
          chưa có chức vụ vẫn dùng Tin nhắn, Danh bạ và xác nhận mã ưu đãi như bình thường.
        </p>
        <button className="btn btn-primary" onClick={() => setEditing("new")}>
          + Tạo chức vụ
        </button>
      </div>
      {positions.length > 0 && (
        <div className="positions-tools">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm theo tên hoặc mô tả" aria-label="Tìm chức vụ" />
          <span className="muted small">{positions.length} chức vụ</span>
        </div>
      )}
      {positions.length === 0 ? (
        <div className="card empty">
          <p>Chưa có chức vụ nào. Gợi ý: “Thu ngân trưởng” (quản lý mã ưu đãi), “Trưởng CSKH” (chăm sóc tự động, phản hồi khách), “Quản lý nhân sự”.</p>
          <button className="btn btn-primary" onClick={() => setEditing("new")}>
            + Tạo chức vụ đầu tiên
          </button>
        </div>
      ) : (
        <div className="pos-grid">
          {shown.map((p) => {
            const extra = me.role !== "admin" && p.permissions.some((c) => !me.permissions?.includes(c));
            return (
              <div key={p.id} className="card pos-card">
                <div className="pos-card-head">
                  <span className="pos-ic">
                    <MIcon name="role" />
                  </span>
                  <span>
                    <b>{p.name}</b>
                    <span className="muted small">{p.description || "Chưa có mô tả"}</span>
                  </span>
                </div>
                <div className="pos-perms">
                  {p.permissions.length === 0 ? (
                    <span className="muted small">Chưa gán quyền nào</span>
                  ) : (
                    <>
                      {p.permissions.slice(0, 4).map((c) => (
                        <span key={c} className="pos-perm" title={full(c)}>
                          {label(c)}
                        </span>
                      ))}
                      {p.permissions.length > 4 && (
                        <span className="pos-perm more" title={p.permissions.slice(4).map(label).join(", ")}>
                          +{p.permissions.length - 4}
                        </span>
                      )}
                    </>
                  )}
                </div>
                <div className="pos-card-foot">
                  <span className="muted small" title={holders(p.id).map((s) => s.displayName).join(", ")}>
                    👥 {holders(p.id).length} người
                  </span>
                  <span className="pos-actions">
                    <button className="btn btn-sm" onClick={() => setEditing(p)} disabled={extra} title={extra ? "Chức vụ có quyền bạn không có" : undefined}>
                      Chỉnh sửa
                    </button>
                    <button className="btn btn-sm btn-danger" onClick={() => void remove(p)} disabled={extra}>
                      Xoá
                    </button>
                  </span>
                </div>
              </div>
            );
          })}
          {shown.length === 0 && <p className="muted">Không có chức vụ nào khớp “{q}”.</p>}
        </div>
      )}
      {positions.length > 0 && noPosition > 0 && <p className="muted small">{noPosition} nhân viên chưa có chức vụ – gán ở menu ⋯ của từng người.</p>}
      {editing && (
        <PositionFormDialog position={editing === "new" ? null : editing} catalog={catalog} me={me} onClose={() => setEditing(null)} onDone={onChanged} />
      )}
    </div>
  );
}

const groupsOf = (catalog: PermissionDef[]) => {
  const m = new Map<string, PermissionDef[]>();
  for (const c of catalog) m.set(c.group, [...(m.get(c.group) ?? []), c]);
  return [...m.entries()];
};

function PositionFormDialog({
  position,
  catalog,
  me,
  onClose,
  onDone,
}: {
  position: Position | null;
  catalog: PermissionDef[];
  me: User;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(position?.name ?? "");
  const [description, setDescription] = useState(position?.description ?? "");
  const [perms, setPerms] = useState<string[]>(position?.permissions ?? []);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const mine = (c: string) => me.role === "admin" || !!me.permissions?.includes(c);
  const toggle = (c: string, on: boolean) => setPerms(on ? [...perms, c] : perms.filter((x) => x !== c));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = { name, description, permissions: perms };
      if (position) await api("PATCH", `/positions/${position.id}`, payload);
      else await api("POST", "/positions", payload);
      toast(position ? "Đã lưu chức vụ. Người giữ chức vụ này sẽ được tải lại quyền." : `Đã tạo chức vụ ${name}`);
      onDone();
      onClose();
    } catch (err) {
      setError(errText(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={position ? `Chỉnh sửa chức vụ – ${position.name}` : "Tạo chức vụ"} onClose={onClose} width={600}>
      <form className="form" onSubmit={submit}>
        <div className="form-row">
          <label>
            Tên chức vụ
            <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoFocus placeholder="VD: Thu ngân trưởng" />
          </label>
          <label>
            Mô tả
            <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} placeholder="Công việc chính" />
          </label>
        </div>
        <div className="perm-pick">
          <div className="perm-pick-head">
            <b>Quyền chức năng</b>
            <span className="muted small">{perms.length} đã chọn</span>
          </div>
          {groupsOf(catalog).map(([group, items]) => (
            <fieldset key={group} className="perm-group">
              <legend>{group}</legend>
              {items.map((c) => (
                <label key={c.code} className={`perm-item ${mine(c.code) ? "" : "locked"}`} title={mine(c.code) ? undefined : "Bạn không có quyền này nên không cấp được"}>
                  <input type="checkbox" checked={perms.includes(c.code)} disabled={!mine(c.code)} onChange={(e) => toggle(c.code, e.target.checked)} />
                  <span>{c.label}</span>
                  <code>{c.code}</code>
                </label>
              ))}
            </fieldset>
          ))}
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Huỷ
          </button>
          <button className="btn btn-primary" disabled={saving}>
            {position ? "Lưu" : "Tạo chức vụ"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Danh mục quyền chức năng (chỉ để tra cứu). */
export function PermissionsTab({ catalog, positions, onManage }: { catalog: PermissionDef[]; positions: Position[]; onManage: () => void }) {
  const [q, setQ] = useState("");
  const key = q.trim().toLowerCase();
  const holders = (code: string) => positions.filter((p) => p.permissions.includes(code));
  return (
    <div className="positions">
      <div className="banner banner-info">
        Quyền được cấp cho nhân viên qua{" "}
        <button type="button" className="link-btn" onClick={onManage}>
          chức vụ
        </button>
        , không cấp lẻ ở đây. Quản trị viên luôn có mọi quyền. Phạm vi số Zalo và khách được thấy cấp ở <b>Phòng ban</b> (hoặc quyền riêng của từng người).
      </div>
      <div className="positions-tools">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm quyền theo tên hoặc mã" aria-label="Tìm quyền" />
        <span className="muted small">{catalog.length} quyền</span>
      </div>
      <div className="perm-catalog">
        {groupsOf(catalog.filter((c) => !key || c.label.toLowerCase().includes(key) || c.code.toLowerCase().includes(key))).map(([group, items]) => (
          <div key={group} className="card perm-cat-card">
            <div className="perm-cat-head">
              <b>{group}</b>
              <span className="pill">{items.length} quyền</span>
            </div>
            {items.map((c) => (
              <div key={c.code} className="perm-cat-row">
                <span>
                  {c.label}
                  <span className="muted small">{holders(c.code).length ? `Chức vụ: ${holders(c.code).map((p) => p.name).join(", ")}` : "Chưa chức vụ nào có"}</span>
                </span>
                <code>{c.code}</code>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

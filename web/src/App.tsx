import { useEffect, useRef, useState } from "react";
import { useMobile } from "./mobile.ts";
import { NavIcon, type NavIconName } from "./components/icons.tsx";
import { api, setToken, setUnauthorizedHandler, getToken, unreadStore, type User, can, type AppPermission } from "./api.ts";
import { Avatar } from "./components/ui.tsx";
import { LoginPage } from "./pages/Login.tsx";
import { ChatPage } from "./pages/Chat.tsx";
import { ZaloAccountsPage } from "./pages/admin/ZaloAccounts.tsx";
import { StaffPage } from "./pages/admin/Staff.tsx";
import { KeywordsPage } from "./pages/admin/Keywords.tsx";
import { CarePage } from "./pages/admin/Care.tsx";
import { UnitInfoDialog } from "./components/UnitInfoDialog.tsx";
import { GroupsPage } from "./pages/admin/Groups.tsx";
import { VouchersPage } from "./pages/Vouchers.tsx";
import { ContactsPage } from "./pages/Contacts.tsx";
import { AccountPage } from "./pages/Account.tsx";
import { SlaPage } from "./pages/admin/Sla.tsx";
import { UnitsPage } from "./pages/admin/Units.tsx";
import { UnitSettingsPage } from "./pages/admin/UnitSettings.tsx";
import { AiPage } from "./pages/admin/Ai.tsx";
import { OrdersPage } from "./pages/Orders.tsx";
import { AlertBell } from "./components/AlertBell.tsx";
import { Notifier, stopPushForLogout } from "./components/Notifier.tsx";

type Page = "account" | "more" | "unit" | "chat" | "contacts" | "accounts" | "staff" | "keywords" | "care" | "groups" | "vouchers" | "sla" | "units" | "ai" | "orders";

/** Menu của người dùng thuộc một đơn vị. Quản trị hệ thống chỉ có trang Đơn vị (SYSTEM_NAV). */
/** hidden: mở được qua đường dẫn nhưng không hiện ở menu (VD Nhóm Zalo mở từ Danh bạ). */
/** manage: nằm trong nhóm "Quản lý" (menu web) / tab "Quản lý" (điện thoại). */
/** perm: chỉ hiện với người có quyền chức năng này (theo chức vụ; quản trị viên có mọi quyền). */
const NAV: { id: Page; icon: NavIconName; label: string; perm?: AppPermission[]; hidden?: boolean; manage?: boolean }[] = [
  { id: "chat", icon: "chat", label: "Tin nhắn" },
  { id: "contacts", icon: "contacts", label: "Danh bạ" },
  { id: "orders", icon: "orders", label: "Đơn hàng" },
  { id: "vouchers", icon: "vouchers", label: "Mã ưu đãi" },
  { id: "unit", icon: "units", label: "Thông tin đơn vị", perm: ["UNIT_MANAGE"], manage: true },
  { id: "accounts", icon: "accounts", label: "Số Zalo", perm: ["ZALO_ACCOUNT_MANAGE"], manage: true },
  { id: "staff", icon: "staff", label: "Nhân viên & phân quyền", perm: ["STAFF_MANAGE"], manage: true },
  { id: "keywords", icon: "keywords", label: "Từ khoá cấm", perm: ["KEYWORD_MANAGE"], manage: true },
  { id: "care", icon: "care", label: "Chăm sóc tự động", perm: ["CARE_MANAGE", "INTEGRATION_MANAGE"], manage: true },
  { id: "ai", icon: "ai", label: "Trợ lý AI", perm: ["AI_MANAGE"], manage: true },
  { id: "groups", icon: "groups", label: "Nhóm Zalo", perm: ["GROUP_MANAGE"], hidden: true },
  { id: "sla", icon: "sla", label: "Phản hồi khách", perm: ["SLA_MANAGE"], manage: true },
];
const SYSTEM_NAV: typeof NAV = [{ id: "units", icon: "units", label: "Đơn vị" }];

const NAV_KEY = "zps.nav-open";
const THEME_KEY = "zps.theme";

function pageFromHash(): Page {
  const h = location.hash.replace("#/", "").split("?")[0] as Page;
  return h === "account" || h === "more" || [...NAV, ...SYSTEM_NAV].some((n) => n.id === h) ? h : "chat";
}

function useUnread(): number {
  const [n, setN] = useState(0);
  useEffect(() => unreadStore.subscribe(setN), []);
  return n;
}

/** "Spa Hoa Mai" → "SH" (huy hiệu đơn vị khi menu thu gọn). */
function unitInitials(name: string): string {
  const words = name
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
  return (words.length > 1 ? words[0]![0]! + words[1]![0]! : (words[0] ?? "?").slice(0, 2)).toUpperCase();
}

export function App() {

  const mobile = useMobile();
  const unread = useUnread();
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState<Page>(pageFromHash);
  const [navOpen, setNavOpen] = useState(() => localStorage.getItem(NAV_KEY) === "1");
  // Mặc định giao diện sáng; tối chỉ khi người dùng chọn
  const [dark, setDark] = useState(() => localStorage.getItem(THEME_KEY) === "dark");
  const [unitInfo, setUnitInfo] = useState(false);
  useEffect(() => {
    if (dark) document.documentElement.dataset.theme = "dark";
    else delete document.documentElement.dataset.theme;
    localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setToken(null);
      setUser(null);
    });
    if (!getToken()) {
      setReady(true);
      return;
    }
    api<User>("GET", "/me")
      .then(setUser)
      .catch(() => setToken(null))
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    const on = () => setPage(pageFromHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  if (!ready) return <div className="center muted">Đang tải…</div>;
  if (!user) return <LoginPage onLogin={setUser} />;

  const isSystem = user.role === "superadmin";
  const nav = isSystem ? SYSTEM_NAV : NAV.filter((n) => !n.perm || n.perm.some((p) => can(user, p)));
  const toggleNav = () => {
    setNavOpen((o) => {
      localStorage.setItem(NAV_KEY, o ? "0" : "1");
      return !o;
    });
  };
  const hasManage = nav.some((n) => n.manage && !n.hidden);
  const current: Page = page === "account" || (page === "more" && mobile && hasManage) || nav.some((n) => n.id === page) ? page : nav[0]!.id;
  const logout = async () => {
    await stopPushForLogout();
    setToken(null);
    setUser(null);
    location.hash = "";
  };
  const unitLabel = isSystem ? "Quản trị hệ thống" : (user.unit?.name ?? "");
  const manageItems = nav.filter((n) => n.manage && !n.hidden);

  const content = (
    <main className="content">
      {unitInfo && <UnitInfoDialog canEdit={can(user, "UNIT_MANAGE")} onClose={() => setUnitInfo(false)} />}
      {current === "account" && <AccountPage user={user} onUserChange={setUser} onLogout={logout} onShowUnit={() => setUnitInfo(true)} />}
      {current === "chat" && <ChatPage user={user} />}
      {current === "accounts" && <ZaloAccountsPage />}
      {current === "staff" && <StaffPage me={user} />}
      {current === "keywords" && <KeywordsPage />}
      {current === "care" && <CarePage canCare={can(user, "CARE_MANAGE")} canPos={can(user, "INTEGRATION_MANAGE")} />}
      {current === "groups" && <GroupsPage />}
      {current === "contacts" && <ContactsPage canManageGroups={can(user, "GROUP_MANAGE")} />}
      {current === "vouchers" && <VouchersPage user={user} />}
      {current === "sla" && <SlaPage />}
      {current === "ai" && <AiPage />}
      {current === "orders" && <OrdersPage user={user} />}
      {current === "units" && <UnitsPage />}
      {current === "more" && <MorePage items={manageItems} />}
      {current === "unit" && <UnitSettingsPage onUnitChange={(unit) => setUser((u) => (u ? { ...u, unit } : u))} />}
    </main>
  );

  if (mobile) {
    const tabs: { id: Page; icon: NavIconName; label: string }[] = isSystem
      ? [
          { id: "units", icon: "units", label: "Đơn vị" },
          { id: "account", icon: "user", label: "Cá nhân" },
        ]
      : [
          { id: "chat", icon: "chat", label: "Tin nhắn" },
          { id: "contacts", icon: "contacts", label: "Danh bạ" },
          { id: "vouchers", icon: "vouchers", label: "Ưu đãi" },
          ...(hasManage ? [{ id: "more" as Page, icon: "settings" as NavIconName, label: "Quản lý" }] : []),
          { id: "account", icon: "user", label: "Cá nhân" },
        ];
    // Trang quản lý mở từ tab "Quản lý" (Số Zalo, Nhân viên...): tab "Quản lý" sáng, đầu trang có nút quay lại.
    const activeTab = tabs.some((t) => t.id === current) ? current : current === "groups" ? "contacts" : "more";
    const fromMore = !tabs.some((t) => t.id === current) && current !== "groups";
    const title =
      current === "account" ? "Cá nhân" : current === "more" ? "Quản lý" : ([...NAV, ...SYSTEM_NAV].find((n) => n.id === current)?.label ?? "");
    return (
      <div className={`shell mobile page-${current}`}>
        <header className="m-top">
          {fromMore || current === "groups" ? (
            <a className="m-top-btn" href={current === "groups" ? "#/contacts" : "#/more"} aria-label="Quay lại">
              <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M15 5.5 8.5 12l6.5 6.5" />
              </svg>
            </a>
          ) : (
            <img className="m-top-logo" src="/brand/salekit-icon-white.png" alt="" />
          )}
          <h1 className="m-top-title">{title}</h1>
          {!isSystem && <AlertBell />}
          <button className={`m-top-btn ${dark ? "on" : ""}`} aria-label={dark ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối"} onClick={() => setDark((d) => !d)}>
            <NavIcon name={dark ? "sun" : "moon"} />
          </button>
        </header>
        {content}
        <nav className="m-tabs" aria-label="Menu chính">
          {tabs.map((t) => (
            <a key={t.id} href={`#/${t.id}`} className={`m-tab ${activeTab === t.id ? "active" : ""}`} aria-current={activeTab === t.id ? "page" : undefined}>
              <span className="m-tab-icon">
                <NavIcon name={t.icon} />
                {t.id === "chat" && unread > 0 && <span className="badge m-tab-badge">{unread > 99 ? "99+" : unread}</span>}
              </span>
              <span>{t.label}</span>
            </a>
          ))}
        </nav>
        {!isSystem && <Notifier />}
      </div>
    );
  }

  return (
    <div className={`shell ${navOpen ? "nav-open" : ""}`}>
      <nav className={`rail ${navOpen ? "expanded" : ""}`} aria-label="Menu chính">
        <div className="brand" data-tip={navOpen ? undefined : "Mở rộng menu"}>
          {/* Bấm logo để mở rộng / thu gọn menu */}
          <button
            type="button"
            className="brand-toggle"
            aria-label={navOpen ? "Thu gọn menu" : "Mở rộng menu"}
            aria-expanded={navOpen}
            onClick={toggleNav}
          >
            <img src="/brand/salekit-icon-white.png" alt="" />
            <span className="rail-label brand-name">
              ZPS <b>SaleKit</b>
            </span>
          </button>
          <button type="button" className="rail-collapse" title="Thu gọn menu" aria-label="Thu gọn menu" onClick={toggleNav}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
              <path d="M9 4.5v15M15.5 9.5 13 12l2.5 2.5" />
            </svg>
          </button>
        </div>
        {unitLabel && (
          <button
            type="button"
            className={`rail-unit ${isSystem ? "is-system" : ""}`}
            data-tip={unitLabel}
            title={isSystem ? unitLabel : `${unitLabel} – xem thông tin đơn vị`}
            disabled={isSystem}
            onClick={() => setUnitInfo(true)}
          >
            {user.unit?.logo ? (
              <img className="rail-unit-logo" src={user.unit.logo} alt="" />
            ) : (
              <span className="rail-unit-badge" aria-hidden="true">
                {unitInitials(unitLabel)}
              </span>
            )}
            <span className="rail-label rail-unit-name">
              <small>{isSystem ? "Vai trò" : "Đơn vị"}</small>
              <b>{unitLabel}</b>
            </span>
          </button>
        )}
        {nav.filter((n) => !n.hidden && !n.manage).map((n) => (
          <RailLink key={n.id} n={n} active={current === n.id || (n.id === "contacts" && current === "groups")} />
        ))}
        {manageItems.length > 0 && <ManageGroup items={manageItems} current={current} expanded={navOpen} />}
        <div className="rail-spacer" />
        {!isSystem && <AlertBell />}
        <button className={`rail-btn ${dark ? "on" : ""}`} data-tip={dark ? "Giao diện sáng" : "Giao diện tối"} aria-label={dark ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối"} onClick={() => setDark((d) => !d)}>
          <NavIcon name={dark ? "sun" : "moon"} />
          <span className="rail-label">{dark ? "Giao diện sáng" : "Giao diện tối"}</span>
        </button>
        <a
          className={`rail-btn ${current === "account" ? "active" : ""}`}
          href="#/account"
          data-tip={`${user.displayName} – Tài khoản`}
          aria-label={`Tài khoản của ${user.displayName}`}
        >
          <span className="rail-avatar">
            <Avatar name={user.displayName} size={30} />
          </span>
          <span className="rail-label rail-user">
            <b>{user.displayName}</b>
            <small>Tài khoản của tôi</small>
          </span>
        </a>
      </nav>
      {content}
      {!isSystem && <Notifier />}
    </div>
  );
}

/** Tab "Quản lý" (bản điện thoại): danh sách chức năng quản trị như mục "Thêm" của Zalo. */
function MorePage({ items }: { items: typeof NAV }) {
  return (
    <div className="page m-more">
      <ul className="m-list">
        {items.map((n) => (
          <li key={n.id}>
            <a href={`#/${n.id}`} className="m-row">
              <NavIcon name={n.icon} />
              <span>{n.label}</span>
              <svg className="m-row-chev" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9.5 5.5 16 12l-6.5 6.5" />
              </svg>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

type NavItem = (typeof NAV)[number];

function RailLink({ n, active }: { n: NavItem; active: boolean }) {
  return (
    <a href={`#/${n.id}`} className={`rail-btn ${active ? "active" : ""}`} data-tip={n.label} aria-label={n.label} aria-current={active ? "page" : undefined}>
      <NavIcon name={n.icon} />
      <span className="rail-label">{n.label}</span>
    </a>
  );
}

const MANAGE_KEY = "zps.nav-manage";

/**
 * Nhóm "Quản lý" trên menu web (giống tab "Quản lý" của bản điện thoại).
 * Menu mở rộng: bấm để xổ / thu danh sách con (nhớ lựa chọn). Menu thu gọn: bấm để hiện bảng chọn nổi bên cạnh.
 */
function ManageGroup({ items, current, expanded }: { items: NavItem[]; current: Page; expanded: boolean }) {
  const inGroup = items.some((n) => n.id === current);
  const [open, setOpen] = useState(() => localStorage.getItem(MANAGE_KEY) !== "0");
  const [fly, setFly] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!fly) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setFly(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setFly(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [fly]);
  useEffect(() => setFly(false), [current, expanded]);
  const showList = expanded && (open || inGroup);
  return (
    <div className={`rail-group ${showList ? "open" : ""}`} ref={box}>
      <button
        type="button"
        className={`rail-btn rail-group-head ${inGroup && !showList ? "active" : ""} ${fly ? "on" : ""}`}
        data-tip={expanded || fly ? undefined : "Quản lý"}
        aria-expanded={expanded ? showList : fly}
        aria-label="Quản lý"
        onClick={() => {
          if (!expanded) return setFly((f) => !f);
          const next = !showList;
          setOpen(next);
          localStorage.setItem(MANAGE_KEY, next ? "1" : "0");
        }}
      >
        <NavIcon name="settings" />
        <span className="rail-label">Quản lý</span>
        <svg className="rail-label rail-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {showList && (
        <div className="rail-group-items">
          {items.map((n) => (
            <RailLink key={n.id} n={n} active={current === n.id} />
          ))}
        </div>
      )}
      {!expanded && fly && (
        <div className="rail-flyout" role="menu" aria-label="Quản lý">
          <div className="rail-flyout-title">Quản lý</div>
          {items.map((n) => (
            <a key={n.id} role="menuitem" href={`#/${n.id}`} className={`rail-flyout-item ${current === n.id ? "active" : ""}`}>
              <NavIcon name={n.icon} />
              <span>{n.label}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

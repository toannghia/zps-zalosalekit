import { useEffect, useState } from "react";
import { NavIcon, type NavIconName } from "./components/icons.tsx";
import { api, setToken, setUnauthorizedHandler, getToken, type User } from "./api.ts";
import { Avatar } from "./components/ui.tsx";
import { LoginPage } from "./pages/Login.tsx";
import { ChatPage } from "./pages/Chat.tsx";
import { ZaloAccountsPage } from "./pages/admin/ZaloAccounts.tsx";
import { StaffPage } from "./pages/admin/Staff.tsx";
import { KeywordsPage } from "./pages/admin/Keywords.tsx";
import { CarePage } from "./pages/admin/Care.tsx";
import { GroupsPage } from "./pages/admin/Groups.tsx";
import { VouchersPage } from "./pages/Vouchers.tsx";
import { ContactsPage } from "./pages/Contacts.tsx";
import { AccountPage } from "./pages/Account.tsx";
import { SlaPage } from "./pages/admin/Sla.tsx";
import { UnitsPage } from "./pages/admin/Units.tsx";
import { AlertBell } from "./components/AlertBell.tsx";
import { Notifier, stopPushForLogout } from "./components/Notifier.tsx";

type Page = "account" | "chat" | "contacts" | "accounts" | "staff" | "keywords" | "care" | "groups" | "vouchers" | "sla" | "units";

/** Menu của người dùng thuộc một đơn vị. Quản trị hệ thống chỉ có trang Đơn vị (SYSTEM_NAV). */
/** hidden: mở được qua đường dẫn nhưng không hiện ở menu (VD Nhóm Zalo mở từ Danh bạ). */
const NAV: { id: Page; icon: NavIconName; label: string; admin?: boolean; hidden?: boolean }[] = [
  { id: "chat", icon: "chat", label: "Tin nhắn" },
  { id: "contacts", icon: "contacts", label: "Danh bạ" },
  { id: "vouchers", icon: "vouchers", label: "Mã ưu đãi" },
  { id: "accounts", icon: "accounts", label: "Số Zalo", admin: true },
  { id: "staff", icon: "staff", label: "Nhân viên & phân quyền", admin: true },
  { id: "keywords", icon: "keywords", label: "Từ khoá cấm", admin: true },
  { id: "care", icon: "care", label: "Chăm sóc tự động", admin: true },
  { id: "groups", icon: "groups", label: "Nhóm Zalo", admin: true, hidden: true },
  { id: "sla", icon: "sla", label: "Phản hồi khách", admin: true },
];
const SYSTEM_NAV: typeof NAV = [{ id: "units", icon: "units", label: "Đơn vị" }];

const NAV_KEY = "zps.nav-open";
const THEME_KEY = "zps.theme";

function pageFromHash(): Page {
  const h = location.hash.replace("#/", "").split("?")[0] as Page;
  return h === "account" || [...NAV, ...SYSTEM_NAV].some((n) => n.id === h) ? h : "chat";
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

  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState<Page>(pageFromHash);
  const [navOpen, setNavOpen] = useState(() => localStorage.getItem(NAV_KEY) === "1");
  // Mặc định giao diện sáng; tối chỉ khi người dùng chọn
  const [dark, setDark] = useState(() => localStorage.getItem(THEME_KEY) === "dark");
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
  const isAdmin = user.role === "admin";
  const nav = isSystem ? SYSTEM_NAV : NAV.filter((n) => !n.admin || isAdmin);
  const toggleNav = () => {
    setNavOpen((o) => {
      localStorage.setItem(NAV_KEY, o ? "0" : "1");
      return !o;
    });
  };
  const current: Page = page === "account" || nav.some((n) => n.id === page) ? page : nav[0]!.id;
  const logout = async () => {
    await stopPushForLogout();
    setToken(null);
    setUser(null);
    location.hash = "";
  };
  const unitLabel = isSystem ? "Quản trị hệ thống" : (user.unit?.name ?? "");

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
            <img src="/brand/zps-icon-white.png" alt="" />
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
          <div className={`rail-unit ${isSystem ? "is-system" : ""}`} data-tip={unitLabel} title={unitLabel}>
            <span className="rail-unit-badge" aria-hidden="true">
              {unitInitials(unitLabel)}
            </span>
            <span className="rail-label rail-unit-name">
              <small>{isSystem ? "Vai trò" : "Đơn vị"}</small>
              <b>{unitLabel}</b>
            </span>
          </div>
        )}
        {nav.filter((n) => !n.hidden).map((n) => (
          <a
            key={n.id}
            href={`#/${n.id}`}
            className={`rail-btn ${current === n.id || (n.id === "contacts" && current === "groups") ? "active" : ""}`}
            data-tip={n.label}
            aria-label={n.label}
            aria-current={current === n.id ? "page" : undefined}
          >
            <NavIcon name={n.icon} />
            <span className="rail-label">{n.label}</span>
          </a>
        ))}
        <div className="rail-spacer" />
        {!isSystem && <AlertBell />}
        {!isSystem && <Notifier />}
        <button className="rail-btn" data-tip={dark ? "Giao diện sáng" : "Giao diện tối"} aria-label={dark ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối"} onClick={() => setDark((d) => !d)}>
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
      <main className="content">
        {current === "account" && <AccountPage user={user} onUserChange={setUser} onLogout={logout} />}
        {current === "chat" && <ChatPage user={user} />}
        {current === "accounts" && <ZaloAccountsPage />}
        {current === "staff" && <StaffPage me={user} />}
        {current === "keywords" && <KeywordsPage />}
        {current === "care" && <CarePage />}
        {current === "groups" && <GroupsPage />}
        {current === "contacts" && <ContactsPage isAdmin={isAdmin} />}
        {current === "vouchers" && <VouchersPage user={user} />}
        {current === "sla" && <SlaPage />}
        {current === "units" && <UnitsPage />}
      </main>
    </div>
  );
}

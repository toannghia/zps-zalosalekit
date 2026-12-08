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
import { SlaPage } from "./pages/admin/Sla.tsx";
import { AlertBell } from "./components/AlertBell.tsx";

type Page = "chat" | "accounts" | "staff" | "keywords" | "care" | "groups" | "vouchers" | "sla";

const NAV: { id: Page; icon: NavIconName; label: string; admin?: boolean }[] = [
  { id: "chat", icon: "chat", label: "Tin nhắn" },
  { id: "vouchers", icon: "vouchers", label: "Mã ưu đãi" },
  { id: "accounts", icon: "accounts", label: "Số Zalo", admin: true },
  { id: "staff", icon: "staff", label: "Nhân viên & phân quyền", admin: true },
  { id: "keywords", icon: "keywords", label: "Từ khoá cấm", admin: true },
  { id: "care", icon: "care", label: "Chăm sóc tự động", admin: true },
  { id: "groups", icon: "groups", label: "Nhóm Zalo", admin: true },
  { id: "sla", icon: "sla", label: "Phản hồi khách", admin: true },
];

const NAV_KEY = "zps.nav-open";
const THEME_KEY = "zps.theme";

function pageFromHash(): Page {
  const h = location.hash.replace("#/", "").split("?")[0] as Page;
  return NAV.some((n) => n.id === h) ? h : "chat";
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

  const isAdmin = user.role === "admin";
  const toggleNav = () => {
    setNavOpen((o) => {
      localStorage.setItem(NAV_KEY, o ? "0" : "1");
      return !o;
    });
  };
  const current = !isAdmin && NAV.find((n) => n.id === page)?.admin ? "chat" : page;

  return (
    <div className={`shell ${navOpen ? "nav-open" : ""}`}>
      <nav className={`rail ${navOpen ? "expanded" : ""}`} aria-label="Menu chính">
        <div className="brand">
          <img src="/brand/zps-icon-white.png" alt="ZPS" />
          <span className="rail-label brand-name">
            ZPS <b>SaleKit</b>
          </span>
        </div>
        {NAV.filter((n) => !n.admin || isAdmin).map((n) => (
          <a
            key={n.id}
            href={`#/${n.id}`}
            className={`rail-btn ${current === n.id ? "active" : ""}`}
            data-tip={n.label}
            aria-label={n.label}
            aria-current={current === n.id ? "page" : undefined}
          >
            <NavIcon name={n.icon} />
            <span className="rail-label">{n.label}</span>
          </a>
        ))}
        <div className="rail-spacer" />
        <AlertBell />
        <button className="rail-btn" data-tip={dark ? "Giao diện sáng" : "Giao diện tối"} aria-label={dark ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối"} onClick={() => setDark((d) => !d)}>
          <NavIcon name={dark ? "sun" : "moon"} />
          <span className="rail-label">{dark ? "Giao diện sáng" : "Giao diện tối"}</span>
        </button>
        <button
          className="rail-btn"
          data-tip={`${user.displayName} – Đăng xuất`}
          aria-label={`${user.displayName} – Đăng xuất`}
          onClick={() => {
            setToken(null);
            setUser(null);
          }}
        >
          <span className="rail-avatar">
            <Avatar name={user.displayName} size={30} />
          </span>
          <span className="rail-label rail-user">
            <b>{user.displayName}</b>
            <small>Đăng xuất</small>
          </span>
        </button>
        <button
          className="rail-btn rail-toggle"
          data-tip="Mở rộng menu"
          aria-label={navOpen ? "Thu gọn menu" : "Mở rộng menu"}
          aria-expanded={navOpen}
          onClick={toggleNav}
        >
          <svg className="nav-icon" viewBox="0 0 28 28" width="30" height="30" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d={navOpen ? "M16.5 9 11.5 14l5 5" : "M11.5 9l5 5-5 5"} />
          </svg>
          <span className="rail-label">Thu gọn menu</span>
        </button>
      </nav>
      <main className="content">
        {current === "chat" && <ChatPage user={user} />}
        {current === "accounts" && <ZaloAccountsPage />}
        {current === "staff" && <StaffPage me={user} />}
        {current === "keywords" && <KeywordsPage />}
        {current === "care" && <CarePage />}
        {current === "groups" && <GroupsPage />}
        {current === "vouchers" && <VouchersPage user={user} />}
        {current === "sla" && <SlaPage />}
      </main>
    </div>
  );
}

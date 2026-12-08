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

function pageFromHash(): Page {
  const h = location.hash.replace("#/", "").split("?")[0] as Page;
  return NAV.some((n) => n.id === h) ? h : "chat";
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState<Page>(pageFromHash);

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
  const current = !isAdmin && NAV.find((n) => n.id === page)?.admin ? "chat" : page;

  return (
    <div className="shell">
      <nav className="rail">
        <div className="brand" title="ZPS SaleKit">
          <img src="/brand/zps-icon-white.png" alt="ZPS" />
        </div>
        {NAV.filter((n) => !n.admin || isAdmin).map((n) => (
          <a key={n.id} href={`#/${n.id}`} className={`rail-btn ${current === n.id ? "active" : ""}`} title={n.label} aria-label={n.label}>
            <NavIcon name={n.icon} />
          </a>
        ))}
        <div className="rail-spacer" />
        <AlertBell />
        <button
          className="rail-btn"
          title={`${user.displayName} – Đăng xuất`}
          onClick={() => {
            setToken(null);
            setUser(null);
          }}
        >
          <Avatar name={user.displayName} size={32} />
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

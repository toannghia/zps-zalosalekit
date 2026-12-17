import { io, type Socket } from "socket.io-client";

export type Role = "superadmin" | "admin" | "staff";
export type UnitRef = { id: number; name: string; code: string; /** Logo đơn vị (data URL ảnh nhỏ) */ logo?: string | null };
export type User = {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  /** null = Quản trị hệ thống */
  unit: UnitRef | null;
  /** Quyền chức năng theo chức vụ (quản trị viên: tất cả) */
  permissions?: string[];
};

/** Mã quyền chức năng (khớp server/src/appPermissions.ts). */
export type AppPermission =
  | "VOUCHER_MANAGE"
  | "PROMOTION_MANAGE"
  | "ORDER_MANAGE"
  | "STOCK_MANAGE"
  | "CARE_MANAGE"
  | "AI_MANAGE"
  | "INTEGRATION_MANAGE"
  | "ZALO_ACCOUNT_MANAGE"
  | "GROUP_MANAGE"
  | "KEYWORD_MANAGE"
  | "SLA_MANAGE"
  | "STAFF_MANAGE"
  | "UNIT_MANAGE";

/** Người dùng có quyền chức năng này không (quản trị viên luôn có). */
export const can = (u: Pick<User, "role" | "permissions"> | null | undefined, code: AppPermission) =>
  !!u && (u.role === "admin" || !!u.permissions?.includes(code));

export type MyProfile = {
  username: string;
  displayName: string;
  role: Role;
  phone: string | null;
  email: string | null;
  createdAt: number;
  unit: { name: string; code: string } | null;
  departments: string[];
  zaloAccounts: { name: string; canSend: boolean; canViewUnassigned: boolean }[];
};

export type UnitAdmin = { id: number; username: string; displayName: string; active: boolean; createdAt: number };
export type Unit = {
  id: number;
  code: string;
  name: string;
  active: boolean;
  note: string | null;
  createdAt: number;
  userCount: number;
  adminCount: number;
  zaloAccountCount: number;
  connectedCount: number;
  admins?: UnitAdmin[];
  /** Số Zalo của đơn vị (chỉ có ở trang chi tiết). */
  zaloAccounts?: UnitZaloAccount[];
};
export type UnitZaloAccount = { id: number; displayName: string; phone: string | null; status: string; enabled: boolean; conversationCount: number };

export type Assignee = { id: number; name: string };
export type Conversation = {
  id: number;
  zaloAccountId: number;
  accountName: string;
  threadType: "user" | "group";
  name: string;
  nickname: string | null;
  avatar: string | null;
  phone: string | null;
  note: string | null;
  lastMessageAt: number | null;
  lastMessagePreview: string | null;
  lastMessageDir: "in" | "out" | null;
  unreadCount: number;
  birthDate: string | null;
  careOptOut: boolean;
  /** Khách đang chờ trả lời từ lúc này (NULL = không chờ). */
  waitingSince: number | null;
  assignees: Assignee[];
  /** Ai đang giữ hội thoại: trợ lý AI (mode "on") hay nhân viên; lý do AI trả quyền lần gần nhất. */
  ai: { mode: "off" | "on"; changedAt: number | null; handoffReason: string | null };
  perms: { canSend: boolean; canAssign: boolean; canSeePhone: boolean; canManageGroup: boolean; isAssignee: boolean };
  /** Thẻ phân loại (mã trong server/src/convLabels.ts), dùng chung cả đội. */
  label: string | null;
  /** Người xem đã ghim hội thoại lên đầu (chỉ có trong danh sách). */
  pinned?: boolean;
  /** Người xem đã tắt thông báo tới lúc này (chỉ có trong danh sách). */
  mutedUntil?: number | null;
  /** Người xem đã ẩn trò chuyện (chỉ hiện khi tìm theo tên). */
  hidden?: boolean;
};

export type Message = {
  id: number;
  conversationId: number;
  direction: "in" | "out";
  senderName: string | null;
  sentBy: { id: number; name: string | null } | null;
  via: "app" | "native";
  /** Tin do chăm sóc tự động gửi */
  auto: boolean;
  /** Tin do trợ lý AI trả lời khách */
  ai?: boolean;
  msgType: string;
  text: string | null;
  attachment: { title?: string; description?: string; href?: string; thumb?: string } | null;
  ts: number;
  /** Cảm xúc đã thả vào tin (mỗi người, mỗi loại một dòng). */
  reactions?: MessageReaction[];
};

/** Một người đã thả một loại cảm xúc (mã Zalo, VD "/-heart") `count` lần; `self` = chính số Zalo của shop. */
export type MessageReaction = { icon: string; count: number; name: string | null; self: boolean };

/** Trạng thái trợ lý AI của đơn vị (hiện nút "AI trả lời" trong khung chat khi đã bật). */
export type AiStatus = { enabled: boolean; ready: boolean; botName: string };

export type AccountAccess = { canViewUnassigned: boolean; canSend: boolean; canSeePhone: boolean; canAssign: boolean; canManageGroups: boolean; canRedeemVouchers: boolean };

export type ZaloAccount = {
  id: number;
  displayName: string;
  avatar: string | null;
  status: "connecting" | "connected" | "disconnected" | "expired";
  // chỉ admin
  zaloUid?: string;
  phone?: string | null;
  enabled?: boolean;
  hasSession?: boolean;
  lastError?: string | null;
  staffCount?: number;
  conversationCount?: number;
  updatedAt?: number;
  // chỉ nhân viên
  access?: AccountAccess;
};

export type Staff = {
  id: number;
  username: string;
  /** Mã nhân viên (tuỳ chọn, duy nhất trong đơn vị) */
  staffCode: string | null;
  displayName: string;
  role: Role;
  active: boolean;
  createdAt: number;
  phone: string | null;
  email: string | null;
  note: string | null;
  /** Quyền có hiệu lực = quyền riêng + quyền các phòng ban. */
  access: (AccountAccess & { zaloAccountId: number })[];
  /** Quyền cấp riêng cho người này. */
  directAccess: (AccountAccess & { zaloAccountId: number })[];
  departments: { id: number; name: string }[];
  assignedCount: number;
  /** Chức vụ (nhãn quản lý nhân sự, không cấp quyền) */
  position: { id: number; name: string } | null;
  lastLoginAt: number | null;
};

export type ContactAccount = {
  id: number;
  displayName: string;
  avatar: string | null;
  connected: boolean;
  status: string;
  syncedAt: number | null;
  count: number;
  groupCount: number;
};
export type Contact = {
  kind: "user" | "group";
  uid: string;
  name: string;
  zaloName: string | null;
  avatar: string | null;
  phone: string | null;
  gender: number | null;
  memberCount: number | null;
  /** Đã có hội thoại với người này (có thể do người khác phụ trách). */
  chatted: boolean;
  /** Hội thoại mà người dùng hiện tại mở được. */
  conversationId: number | null;
  lastMessageAt: number | null;
};
/** Người trong danh bạ chưa có hội thoại (kết quả tìm ở màn hình Tin nhắn). */
export type ContactHit = { zaloAccountId: number; accountName: string; uid: string; name: string; avatar: string | null; phone: string | null; taken: boolean };
export type ContactPage = { items: Contact[]; total: number; page: number; pageSize: number };

export type Department = {
  id: number;
  name: string;
  description: string | null;
  createdAt: number;
  memberIds: number[];
  access: (AccountAccess & { zaloAccountId: number })[];
};

export type LinkState = {
  id: string;
  status: "starting" | "qr" | "scanned" | "success" | "failed" | "expired" | "cancelled";
  qr: string | null;
  scannedName: string | null;
  accountId: number | null;
  error: string | null;
};

const TOKEN_KEY = "zps.token";

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}
export function setToken(t: string | null) {
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* bỏ qua */
  }
}

export class ApiError extends Error {
  status: number;
  /** Mã lỗi máy chủ gửi kèm (VD "NEED_UNIT"). */
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`/api${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && url !== "/auth/login") onUnauthorized();
    const d = data as { error?: string; code?: string } | null;
    throw new ApiError(res.status, d?.error ?? `Lỗi ${res.status}`, d?.code);
  }
  return data as T;
}

// ---------- Realtime: MỘT kết nối dùng chung cho cả tab ----------
// Máy chủ đẩy sự kiện (tin mới, cập nhật hội thoại, nhắc nhở) qua kết nối này; trình duyệt không phải hỏi định kỳ.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Handler = (...args: any[]) => void;
let shared: Socket | null = null;
let subscribers = 0;

/** Tab đang được xem: hiện trên màn hình và cửa sổ đang dùng. Không thì máy chủ gửi thông báo đẩy. */
export const pageActive = () => !document.hidden && document.hasFocus();
let presenceLast: boolean | null = null;
let presenceBound = false;
function reportPresence() {
  const active = pageActive();
  if (active === presenceLast || !shared?.connected) return;
  presenceLast = active;
  shared.emit("presence", active);
}
function bindPresence() {
  if (presenceBound) return;
  presenceBound = true;
  document.addEventListener("visibilitychange", reportPresence);
  for (const ev of ["focus", "blur", "pagehide", "pageshow"]) window.addEventListener(ev, reportPresence);
}

/** Đăng ký nghe sự kiện realtime trên kết nối dùng chung. Gọi `off()` khi không cần nữa. */
export function subscribeRealtime(handlers: Record<string, Handler>): { socket: Socket; off: () => void } {
  if (!shared) {
    // auth dạng hàm: mỗi lần (kết nối lại) đều lấy token mới nhất (VD vừa đổi mật khẩu).
    // tryAllTransports: proxy chặn WebSocket thì vẫn nhận tin qua long-polling.
    // active: tab có đang được xem không (máy chủ chỉ gửi thông báo đẩy khi không có tab nào đang xem).
    const s = io({
      auth: (cb) => {
        presenceLast = pageActive();
        cb({ token: getToken(), active: presenceLast });
      },
      transports: ["websocket", "polling"],
      tryAllTransports: true,
    });
    // Máy chủ chủ động ngắt (đổi quyền, đổi mật khẩu...) thì socket.io không tự nối lại → nối lại nếu còn đăng nhập.
    s.on("disconnect", (reason) => {
      if (reason === "io server disconnect")
        setTimeout(() => {
          if (shared === s && getToken()) s.connect();
        }, 1000);
    });
    shared = s;
    bindPresence();
  }
  const s = shared;
  subscribers++;
  for (const [ev, fn] of Object.entries(handlers)) s.on(ev, fn);
  return {
    socket: s,
    off: () => {
      for (const [ev, fn] of Object.entries(handlers)) s.off(ev, fn);
      subscribers--;
      if (subscribers <= 0 && shared === s) {
        s.disconnect();
        shared = null;
        subscribers = 0;
      }
    },
  };
}

/**
 * Số hội thoại còn tin chưa đọc (số đỏ trên tab "Tin nhắn" của bản điện thoại).
 * Trang Tin nhắn nạp cả danh sách; sự kiện realtime cập nhật từng hội thoại.
 */
const unreadByConv = new Map<number, number>();
const unreadListeners = new Set<(n: number) => void>();
const unreadTotal = () => [...unreadByConv.values()].filter((n) => n > 0).length;
const emitUnread = () => {
  const n = unreadTotal();
  for (const fn of unreadListeners) fn(n);
};
export const unreadStore = {
  setAll(list: { id: number; unreadCount: number }[]) {
    unreadByConv.clear();
    for (const c of list) unreadByConv.set(c.id, c.unreadCount);
    emitUnread();
  },
  set(id: number, unreadCount: number | null) {
    if (unreadCount === null) unreadByConv.delete(id);
    else unreadByConv.set(id, unreadCount);
    emitUnread();
  },
  subscribe(fn: (n: number) => void) {
    unreadListeners.add(fn);
    fn(unreadTotal());
    return () => void unreadListeners.delete(fn);
  },
};

/** Hội thoại đang mở trên màn hình Tin nhắn (để không báo tin mới của chính hội thoại đang xem). */
export const activeChat: { id: number | null } = { id: null };

export function fmtTime(ts: number | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });
}

export function fmtDateTime(ts: number): string {
  return new Date(ts).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric" });
}

export function fmtDate(ts: number): string {
  return new Date(ts).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export const fmtVnd = (n: number | null | undefined) => (n == null ? "" : `${n.toLocaleString("vi-VN")}₫`);

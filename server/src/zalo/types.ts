import type { EventEmitter } from "node:events";

export type ThreadKind = 0 | 1; // 0 = cá nhân, 1 = nhóm

export type IncomingMessage = {
  msgId: string;
  /** Mã tin phía máy khách Zalo, cần để thả cảm xúc vào tin. */
  cliMsgId?: string | null;
  threadId: string;
  threadType: ThreadKind;
  /** true nếu tin do chính tài khoản Zalo này gửi (từ hệ thống hoặc từ app Zalo gốc). */
  isSelf: boolean;
  senderUid: string;
  senderName: string;
  ts: number;
  msgType: string;
  text: string | null;
  attachment: Record<string, unknown> | null;
};

export type OutgoingFile = { data: Buffer; filename: string; kind: "image" | "file"; width?: number; height?: number };

export type PeerInfo = { name: string; avatar: string | null; phone: string | null };

/** Một người trong danh bạ (bạn bè Zalo) của số Zalo. */
export type ZaloContact = { uid: string; name: string; zaloName: string | null; avatar: string | null; phone: string | null; gender: number | null };

/** Một sản phẩm trong "Danh mục sản phẩm" (zBusiness) của số Zalo. */
export type ZaloCatalogProduct = {
  id: string;
  catalogId: string;
  catalogName: string;
  name: string;
  /** Giá như Zalo trả về (chuỗi số, có thể rỗng / "0" = chưa nhập giá) */
  price: string;
  currency: string;
  description: string;
  photos: string[];
  /** Đường dẫn tương đối, link đầy đủ: https://catalog.zalo.me/<path> */
  path: string;
};

export type AccountProfile = { uid: string; name: string; avatar: string | null; phone: string | null };

export type SessionStatusEvent =
  | { status: "connected" }
  | { status: "disconnected"; reason: string } // rớt mạng, thư viện tự kết nối lại
  | { status: "expired"; reason: string }; // phiên bị Zalo huỷ (đăng nhập nơi khác...) → phải liên kết lại

/** Một lần thả (hoặc gỡ) cảm xúc vào tin nhắn, từ khách / thành viên nhóm / chính số Zalo này. */
export type IncomingReaction = {
  threadId: string;
  threadType: ThreadKind;
  isSelf: boolean;
  reactorUid: string;
  reactorName: string;
  /** Mã cảm xúc Zalo (VD "/-heart"); rỗng = gỡ hết cảm xúc của người này khỏi tin. */
  icon: string;
  /** Mã tin (msgId) được thả cảm xúc. */
  msgIds: string[];
  ts: number;
};

/** Tin được thả cảm xúc: cần cả mã tin và mã phía máy khách. */
export type ReactionTarget = { msgId: string; cliMsgId: string };

export type SessionEvents = {
  message: [IncomingMessage];
  reaction: [IncomingReaction];
  status: [SessionStatusEvent];
};

// ---------------- Nhóm Zalo ----------------

export type GroupRole = "owner" | "deputy" | "member";
export type GroupMember = { uid: string; name: string; avatar: string | null; role: GroupRole };
/** Các cài đặt nhóm mà SaleKit cho chỉnh (true = bật). */
export type GroupSettings = {
  blockName: boolean; // thành viên không được đổi tên, ảnh nhóm
  signAdminMsg: boolean; // làm nổi tin của trưởng/phó nhóm
  enableMsgHistory: boolean; // thành viên mới xem được tin cũ
  joinAppr: boolean; // duyệt thành viên mới
  lockCreatePost: boolean; // thành viên không được tạo ghi chú, nhắc hẹn
  lockCreatePoll: boolean; // thành viên không được tạo bình chọn
  lockSendMsg: boolean; // chỉ trưởng/phó được nhắn
};
export const GROUP_SETTING_KEYS = ["blockName", "signAdminMsg", "enableMsgHistory", "joinAppr", "lockCreatePost", "lockCreatePoll", "lockSendMsg"] as const;

export type GroupDetails = {
  groupId: string;
  name: string;
  desc: string;
  avatar: string | null;
  totalMember: number;
  members: GroupMember[];
  settings: GroupSettings;
  pendingCount: number;
  /** Vai trò của chính số Zalo này trong nhóm: quyết định làm được gì. */
  myRole: GroupRole;
};
export type ZaloUserBasic = { uid: string; name: string; avatar: string | null };
export type MemberResult = { ok: string[]; failed: string[] };

/** Thao tác nhóm qua tài khoản Zalo cá nhân. Chỉ trưởng/phó nhóm mới làm được phần lớn thao tác. */
export interface ZaloGroups {
  listGroupIds(): Promise<string[]>;
  getGroup(groupId: string): Promise<GroupDetails>;
  findUserByPhone(phone: string): Promise<ZaloUserBasic | null>;
  addMembers(groupId: string, uids: string[]): Promise<MemberResult>;
  removeMembers(groupId: string, uids: string[]): Promise<MemberResult>;
  blockMember(groupId: string, uid: string): Promise<void>;
  pendingMembers(groupId: string): Promise<ZaloUserBasic[]>;
  reviewPending(groupId: string, uids: string[], approve: boolean): Promise<MemberResult>;
  setDeputy(groupId: string, uid: string, on: boolean): Promise<void>;
  rename(groupId: string, name: string): Promise<void>;
  updateSettings(groupId: string, settings: GroupSettings): Promise<void>;
  getInviteLink(groupId: string): Promise<{ link: string | null; expiresAt: number | null }>;
  /** Bật (tạo link mời) hoặc tắt link mời vào nhóm. */
  setInviteLink(groupId: string, enable: boolean): Promise<{ link: string | null; expiresAt: number | null }>;
  createGroup(name: string, uids: string[]): Promise<{ groupId: string; failed: string[] }>;
  createPoll(groupId: string, poll: { question: string; options: string[]; allowMultiChoices: boolean; expiresAt: number | null }): Promise<{ id: string }>;
  createNote(groupId: string, title: string, pin: boolean): Promise<{ id: string }>;
}

export interface ZaloSession extends EventEmitter<SessionEvents> {
  readonly profile: AccountProfile;
  /** Có nếu driver hỗ trợ quản lý nhóm. */
  readonly groups?: ZaloGroups;
  start(): void;
  stop(): void;
  sendText(threadId: string, threadType: ThreadKind, text: string): Promise<{ msgId: string }>;
  /** Gửi ảnh hoặc tệp (như nút Gửi hình ảnh / Đính kèm file của Zalo). */
  sendFile(threadId: string, threadType: ThreadKind, file: OutgoingFile): Promise<{ msgId: string }>;
  getPeerInfo(threadId: string, threadType: ThreadKind): Promise<PeerInfo | null>;
  /** Thả cảm xúc vào tin (mã Zalo, VD "/-heart"); icon rỗng = gỡ hết cảm xúc của số Zalo này khỏi tin. */
  addReaction?(threadId: string, threadType: ThreadKind, target: ReactionTarget, icon: string): Promise<void>;
  /** Danh bạ (toàn bộ bạn bè) của số Zalo. Không có nếu driver không hỗ trợ. */
  listContacts?(): Promise<ZaloContact[]>;
  /** Toàn bộ sản phẩm trong các danh mục sản phẩm (zBusiness) của số Zalo. Không có nếu driver không hỗ trợ. */
  listCatalog?(): Promise<ZaloCatalogProduct[]>;
  /** Phiên hiện tại (cookie có thể đã được Zalo làm mới) để lưu lại. */
  exportCredentials(): string;
  /** Xin Zalo gửi lại tin bị lỡ (tin tới lúc SaleKit không nghe được). Tin trả về qua sự kiện "message". */
  requestMissed?(): void;
}

export type LinkEvent =
  | { type: "qr"; image: string } // data URL
  | { type: "scanned"; name: string; avatar: string | null }
  | { type: "expired" }
  | { type: "declined" };

export type LinkResult = { session: ZaloSession; credentials: string };

export interface ZaloDriver {
  readonly name: string;
  /** Bắt đầu liên kết bằng QR. Huỷ bằng signal. */
  loginQR(onEvent: (e: LinkEvent) => void, signal: AbortSignal): Promise<LinkResult>;
  /** Đăng nhập lại bằng phiên đã lưu. */
  restore(credentials: string): Promise<ZaloSession>;
}

/** Nhãn ngắn hiển thị ở danh sách hội thoại cho tin không phải chữ. */
export function previewFor(msgType: string, text: string | null): string {
  const label: Record<string, string> = {
    "chat.photo": "[Hình ảnh]",
    "chat.sticker": "[Sticker]",
    "chat.gif": "[GIF]",
    "share.file": "[Tệp]",
    "chat.video.msg": "[Video]",
    "chat.voice": "[Ghi âm]",
    "chat.recommended": "[Liên kết]",
    "chat.link": "[Liên kết]",
    "chat.location.new": "[Vị trí]",
    "chat.call": "[Cuộc gọi]",
  };
  if (msgType === "webchat" || !label[msgType]) return text ?? "[Tin nhắn]";
  return text ? `${label[msgType]} ${text}` : label[msgType]!;
}

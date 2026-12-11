import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import type {
  GroupDetails,
  GroupRole,
  GroupSettings,
  ZaloGroups,
  ZaloUserBasic,
  AccountProfile,
  IncomingMessage,
  IncomingReaction,
  ReactionTarget,
  LinkEvent,
  LinkResult,
  OutgoingFile,
  PeerInfo,
  SessionEvents,
  ThreadKind,
  ZaloCatalogProduct,
  ZaloContact,
  ZaloDriver,
  ZaloSession,
} from "./types.ts";

/**
 * Driver giả lập để phát triển và kiểm thử: không kết nối Zalo thật.
 * QR giả tự "được quét" sau vài giây; khách hàng giả nhắn tin nếu bật MOCK_TRAFFIC=1.
 */

const CUSTOMERS = [
  { uid: "mock-c1", name: "Nguyễn Văn An", phone: "0901234567" },
  { uid: "mock-c2", name: "Trần Thị Bình", phone: "0912345678" },
  { uid: "mock-c3", name: "Lê Minh Châu", phone: "0987654321" },
  { uid: "mock-c4", name: "Phạm Thu Dung", phone: "0934567890" },
  { uid: "mock-c5", name: "Hoàng Gia Huy", phone: "0976543210" },
];
const LINES = [
  "Chào shop, cho mình hỏi giá dịch vụ ạ",
  "Mai mình qua lúc 9h được không?",
  "Số của mình là 0901 234 567 nhé",
  "Cảm ơn em nhiều",
  "Shop còn khuyến mãi tháng này không?",
  "Ok em",
];

function qrSvg(label: string): string {
  const cells: string[] = [];
  const rnd = crypto.createHash("sha256").update(label).digest();
  for (let y = 0; y < 21; y++)
    for (let x = 0; x < 21; x++) {
      const finder = (x < 7 && y < 7) || (x > 13 && y < 7) || (x < 7 && y > 13);
      const on = finder ? (x % 6 === 0 || y % 6 === 0 || (x % 7 > 1 && x % 7 < 5 && y % 7 > 1 && y % 7 < 5)) : (rnd[(x * 21 + y) % 32]! >> (x % 8)) & 1;
      if (on) cells.push(`<rect x="${x}" y="${y}" width="1" height="1"/>`);
    }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 25 27"><rect x="-2" y="-2" width="25" height="27" fill="#fff"/><g fill="#111">${cells.join("")}</g><text x="10.5" y="24" font-size="2" text-anchor="middle" fill="#c00">MOCK – không phải QR thật</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

type MockGroup = {
  id: string;
  name: string;
  members: Map<string, GroupRole>;
  pending: Set<string>;
  blocked: Set<string>;
  settings: GroupSettings;
  link: string | null;
};

const DEFAULT_GROUP_SETTINGS: GroupSettings = {
  blockName: true,
  signAdminMsg: true,
  enableMsgHistory: true,
  joinAppr: false,
  lockCreatePost: false,
  lockCreatePoll: false,
  lockSendMsg: false,
};

/** Nhóm giả lập: hành xử giống Zalo ở chỗ quan trọng nhất là chỉ trưởng/phó nhóm mới quản lý được. */
export class MockGroups implements ZaloGroups {
  groups = new Map<string, MockGroup>();
  polls: { groupId: string; question: string; options: string[] }[] = [];
  notes: { groupId: string; title: string; pin: boolean }[] = [];
  private session: MockSession;
  private seq = 0;

  constructor(session: MockSession) {
    this.session = session;
    const me = session.profile.uid;
    const tag = me.replace(/\W/g, "");
    this.groups.set(`g-${tag}-vip`, {
      id: `g-${tag}-vip`,
      name: "Khách VIP của shop",
      members: new Map<string, GroupRole>([[me, "owner"], ["mock-c1", "deputy"], ["mock-c2", "member"], ["mock-c3", "member"]]),
      pending: new Set(["mock-c5"]),
      blocked: new Set(),
      settings: { ...DEFAULT_GROUP_SETTINGS, joinAppr: true },
      link: null,
    });
    this.groups.set(`g-${tag}-cd`, {
      id: `g-${tag}-cd`,
      name: "Hội yêu làm đẹp Sài Gòn",
      members: new Map<string, GroupRole>([["mock-c4", "owner"], [me, "member"], ["mock-c2", "member"]]),
      pending: new Set(),
      blocked: new Set(),
      settings: { ...DEFAULT_GROUP_SETTINGS },
      link: null,
    });
  }

  private user(uid: string): ZaloUserBasic {
    if (uid === this.session.profile.uid) return { uid, name: this.session.profile.name, avatar: null };
    const c = CUSTOMERS.find((x) => x.uid === uid);
    return { uid, name: c?.name ?? this.session.peerName(uid) ?? uid, avatar: null };
  }

  private group(id: string) {
    const g = this.groups.get(id);
    if (!g || !g.members.has(this.session.profile.uid)) throw new Error("Không tìm thấy nhóm hoặc số Zalo này không còn trong nhóm");
    return g;
  }

  /** Như Zalo: chỉ trưởng nhóm (hoặc phó nhóm nếu `deputyOk`) mới được làm. */
  private admin(id: string, deputyOk = true) {
    const g = this.group(id);
    const r = g.members.get(this.session.profile.uid);
    if (r === "owner" || (deputyOk && r === "deputy")) return g;
    throw new Error(deputyOk ? "Số Zalo này không phải trưởng/phó nhóm nên không có quyền" : "Chỉ trưởng nhóm mới làm được thao tác này");
  }

  async listGroupIds() {
    return [...this.groups.values()].filter((g) => g.members.has(this.session.profile.uid)).map((g) => g.id);
  }

  async getGroup(id: string): Promise<GroupDetails> {
    const g = this.group(id);
    return {
      groupId: g.id,
      name: g.name,
      desc: "",
      avatar: null,
      totalMember: g.members.size,
      members: [...g.members].map(([uid, role]) => ({ ...this.user(uid), role })),
      settings: { ...g.settings },
      pendingCount: g.pending.size,
      myRole: g.members.get(this.session.profile.uid)!,
    };
  }

  async findUserByPhone(phone: string) {
    const p = phone.replace(/\D/g, "").replace(/^84/, "0");
    const c = CUSTOMERS.find((x) => x.phone === p);
    if (c) return { uid: c.uid, name: c.name, avatar: null };
    const extra = this.session.peerByPhone(p);
    return extra ? { uid: extra.uid, name: extra.name, avatar: null } : null;
  }

  async addMembers(id: string, uids: string[]) {
    const g = this.admin(id);
    const ok: string[] = [];
    const failed: string[] = [];
    for (const u of uids) {
      if (g.blocked.has(u) || u.startsWith("blocked")) failed.push(u);
      else {
        g.members.set(u, g.members.get(u) ?? "member");
        g.pending.delete(u);
        ok.push(u);
      }
    }
    return { ok, failed };
  }

  async removeMembers(id: string, uids: string[]) {
    const g = this.admin(id);
    const ok: string[] = [];
    const failed: string[] = [];
    for (const u of uids) {
      if (g.members.get(u) === "owner" || !g.members.has(u)) failed.push(u);
      else {
        g.members.delete(u);
        ok.push(u);
      }
    }
    return { ok, failed };
  }

  async blockMember(id: string, uid: string) {
    const g = this.admin(id);
    if (g.members.get(uid) === "owner") throw new Error("Không thể chặn trưởng nhóm");
    g.members.delete(uid);
    g.blocked.add(uid);
  }

  async pendingMembers(id: string) {
    const g = this.admin(id);
    return [...g.pending].map((u) => this.user(u));
  }

  async reviewPending(id: string, uids: string[], approve: boolean) {
    const g = this.admin(id);
    const ok = uids.filter((u) => g.pending.has(u));
    for (const u of ok) {
      g.pending.delete(u);
      if (approve) g.members.set(u, "member");
    }
    return { ok, failed: uids.filter((u) => !ok.includes(u)) };
  }

  async setDeputy(id: string, uid: string, on: boolean) {
    const g = this.admin(id, false);
    if (!g.members.has(uid) || g.members.get(uid) === "owner") throw new Error("Thành viên không hợp lệ");
    g.members.set(uid, on ? "deputy" : "member");
  }

  async rename(id: string, name: string) {
    this.admin(id).name = name;
  }

  async updateSettings(id: string, settings: GroupSettings) {
    this.admin(id).settings = { ...settings };
  }

  async getInviteLink(id: string) {
    const g = this.group(id);
    return { link: g.link, expiresAt: null };
  }

  async setInviteLink(id: string, enable: boolean) {
    const g = this.admin(id);
    g.link = enable ? `https://zalo.me/g/mock${crypto.randomBytes(4).toString("hex")}` : null;
    return { link: g.link, expiresAt: null };
  }

  async createGroup(name: string, uids: string[]) {
    const id = `g-new-${++this.seq}-${crypto.randomBytes(3).toString("hex")}`;
    const failed = uids.filter((u) => u.startsWith("blocked"));
    this.groups.set(id, {
      id,
      name,
      members: new Map<string, GroupRole>([[this.session.profile.uid, "owner"], ...uids.filter((u) => !failed.includes(u)).map((u) => [u, "member"] as [string, GroupRole])]),
      pending: new Set(),
      blocked: new Set(),
      settings: { ...DEFAULT_GROUP_SETTINGS },
      link: null,
    });
    return { groupId: id, failed };
  }

  async createPoll(id: string, p: { question: string; options: string[]; allowMultiChoices: boolean; expiresAt: number | null }) {
    const g = this.group(id);
    if (g.settings.lockCreatePoll && g.members.get(this.session.profile.uid) === "member") throw new Error("Nhóm không cho thành viên tạo bình chọn");
    this.polls.push({ groupId: id, question: p.question, options: p.options });
    return { id: String(this.polls.length) };
  }

  async createNote(id: string, title: string, pin: boolean) {
    const g = this.group(id);
    if (g.settings.lockCreatePost && g.members.get(this.session.profile.uid) === "member") throw new Error("Nhóm không cho thành viên tạo ghi chú");
    this.notes.push({ groupId: id, title, pin });
    return { id: String(this.notes.length) };
  }
}

export class MockSession extends EventEmitter<SessionEvents> implements ZaloSession {
  readonly profile: AccountProfile;
  readonly groups: MockGroups;
  private timer: NodeJS.Timeout | null = null;
  private traffic: boolean;

  constructor(profile: AccountProfile, traffic: boolean) {
    super();
    this.profile = profile;
    this.traffic = traffic;
    this.groups = new MockGroups(this);
  }

  peerName(uid: string) {
    return this.extraPeers.get(uid)?.name ?? null;
  }

  peerByPhone(phone: string) {
    for (const [uid, p] of this.extraPeers) if (p.phone && p.phone.replace(/\D/g, "").replace(/^84/, "0") === phone) return { uid, name: p.name };
    return null;
  }

  start() {
    queueMicrotask(() => this.emit("status", { status: "connected" }));
    if (this.traffic && !this.timer) {
      const tick = () => {
        const c = CUSTOMERS[Math.floor(Math.random() * CUSTOMERS.length)]!;
        this.simulateIncoming(c.uid, LINES[Math.floor(Math.random() * LINES.length)]!, c.name);
        this.timer = setTimeout(tick, 8000 + Math.random() * 10000);
      };
      this.timer = setTimeout(tick, 3000);
    }
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Số lần được yêu cầu lấy lại tin bị lỡ (để test). */
  missedRequests = 0;
  requestMissed() {
    this.missedRequests++;
  }

  /** Danh mục sản phẩm giả. Test có thể gán `catalog` để thay; gán `catalogError` để giả lập lỗi Zalo. */
  catalog: ZaloCatalogProduct[] = [
    { id: "p1", catalogId: "c1", catalogName: "Dịch vụ spa", name: "Gội đầu dưỡng sinh", price: "150000", currency: "đ", description: "Gội đầu thảo dược 45 phút, kèm massage cổ vai gáy.", photos: [], path: "?pid=p1" },
    { id: "p2", catalogId: "c1", catalogName: "Dịch vụ spa", name: "Chăm sóc da mặt cơ bản", price: "350000", currency: "đ", description: "Làm sạch sâu, đắp mặt nạ, 60 phút.", photos: [], path: "?pid=p2" },
  ];
  catalogError: Error | null = null;
  async listCatalog(): Promise<ZaloCatalogProduct[]> {
    if (this.catalogError) throw this.catalogError;
    return this.catalog;
  }

  /** Danh bạ giả: khách mẫu + khách do test/demo tạo. Test có thể gán `contacts` để thay. */
  contacts: ZaloContact[] | null = null;
  async listContacts(): Promise<ZaloContact[]> {
    if (this.contacts) return this.contacts;
    return [
      ...CUSTOMERS.map((c) => ({ uid: c.uid, name: c.name, zaloName: c.name, avatar: null, phone: c.phone, gender: null })),
      ...[...this.extraPeers].map(([uid, p]) => ({ uid, name: p.name, zaloName: p.name, avatar: p.avatar, phone: p.phone, gender: null })),
    ];
  }

  /** Khách giả do test/demo tạo (để getPeerInfo trả đúng tên, SĐT). */
  private extraPeers = new Map<string, PeerInfo>();

  /** Dùng trong test/demo: giả lập khách nhắn tới. */
  simulateIncoming(threadId: string, text: string, senderName = "Khách", threadType: ThreadKind = 0, phone: string | null = null) {
    if (!CUSTOMERS.some((c) => c.uid === threadId)) this.extraPeers.set(threadId, { name: senderName, avatar: null, phone });
    const msg: IncomingMessage = {
      msgId: crypto.randomUUID(),
      cliMsgId: String(Date.now()),
      threadId,
      threadType,
      isSelf: false,
      senderUid: threadId,
      senderName,
      ts: Date.now(),
      msgType: "webchat",
      text,
      attachment: null,
    };
    this.emit("message", msg);
    return msg;
  }

  async sendText(threadId: string, threadType: ThreadKind, text: string) {
    if (threadType === 1) {
      const g = this.groups.groups.get(threadId);
      if (g && !g.members.has(this.profile.uid)) throw new Error("Số Zalo này không còn trong nhóm");
      if (g?.settings.lockSendMsg && g.members.get(this.profile.uid) === "member") throw new Error("Nhóm chỉ cho trưởng/phó nhóm nhắn tin");
    }
    const msgId = crypto.randomUUID();
    // Giống selfListen của Zalo: tin vừa gửi sẽ "dội" lại qua listener.
    setTimeout(() => {
      this.emit("message", {
        msgId,
        threadId,
        threadType,
        cliMsgId: String(Date.now()),
        isSelf: true,
        senderUid: this.profile.uid,
        senderName: this.profile.name,
        ts: Date.now(),
        msgType: "webchat",
        text,
        attachment: null,
      });
    }, 50);
    return { msgId };
  }

  async sendFile(threadId: string, threadType: ThreadKind, file: OutgoingFile) {
    const msgId = crypto.randomUUID();
    // Zalo giả lập: ảnh nhỏ trả về dạng data URL để xem được ngay, tệp thì chỉ có tên
    const ext = file.filename.split(".").pop()?.toLowerCase() ?? "";
    const mime = ext === "png" ? "image/png" : ext === "gif" ? "image/gif" : ext === "webp" ? "image/webp" : "image/jpeg";
    const href = file.kind === "image" && file.data.length <= 2_000_000 ? `data:${mime};base64,${file.data.toString("base64")}` : null;
    setTimeout(() => {
      this.emit("message", {
        msgId,
        threadId,
        threadType,
        cliMsgId: String(Date.now()),
        isSelf: true,
        senderUid: this.profile.uid,
        senderName: this.profile.name,
        ts: Date.now(),
        msgType: file.kind === "image" ? "chat.photo" : "share.file",
        text: file.kind === "image" ? null : file.filename,
        attachment: { title: file.filename, href, thumb: href, size: file.data.length },
      });
    }, 50);
    return { msgId };
  }

  /** Các lần thả cảm xúc đã gửi (để test). Gán `reactionError` để giả lập lỗi Zalo. */
  sentReactions: { threadId: string; threadType: ThreadKind; target: ReactionTarget; icon: string }[] = [];
  reactionError: Error | null = null;
  async addReaction(threadId: string, threadType: ThreadKind, target: ReactionTarget, icon: string) {
    if (this.reactionError) throw this.reactionError;
    this.sentReactions.push({ threadId, threadType, target, icon });
    // Giống selfListen của Zalo: cảm xúc vừa thả "dội" lại qua listener.
    setTimeout(() => {
      this.emit("reaction", {
        threadId,
        threadType,
        isSelf: true,
        reactorUid: this.profile.uid,
        reactorName: this.profile.name,
        icon,
        msgIds: [target.msgId],
        ts: Date.now(),
      });
    }, 50);
  }

  /** Dùng trong test/demo: giả lập khách (hoặc thành viên nhóm `reactorUid`) thả cảm xúc vào tin. icon rỗng = gỡ. */
  simulateReaction(threadId: string, msgId: string, icon: string, opts: { threadType?: ThreadKind; reactorUid?: string; reactorName?: string } = {}) {
    const r: IncomingReaction = {
      threadId,
      threadType: opts.threadType ?? 0,
      isSelf: false,
      reactorUid: opts.reactorUid ?? threadId,
      reactorName: opts.reactorName ?? this.peerName(threadId) ?? "Khách",
      icon,
      msgIds: [msgId],
      ts: Date.now(),
    };
    this.emit("reaction", r);
    return r;
  }

  async getPeerInfo(threadId: string, threadType: ThreadKind = 0): Promise<PeerInfo | null> {
    if (threadType === 1) {
      const g = this.groups.groups.get(threadId);
      return g ? { name: g.name, avatar: null, phone: null } : null;
    }
    const c = CUSTOMERS.find((x) => x.uid === threadId);
    return c ? { name: c.name, avatar: null, phone: c.phone } : (this.extraPeers.get(threadId) ?? null);
  }

  exportCredentials() {
    return JSON.stringify({ mock: true, profile: this.profile });
  }
}

const DEMO_ACCOUNT_NAMES = ["Zalo CSKH – Chi nhánh 1", "Zalo Sale – Chi nhánh 2", "Zalo Hotline"];

export function createMockDriver(opts: { traffic: boolean; scanDelayMs?: number; usedNames?: () => string[] | Promise<string[]> }): ZaloDriver {
  const scanDelay = opts.scanDelayMs ?? 4000;
  return {
    name: "mock",
    loginQR(onEvent: (e: LinkEvent) => void, signal: AbortSignal): Promise<LinkResult> {
      return new Promise((resolve, reject) => {
        const n = Math.floor(Math.random() * 900 + 100);
        const profile: AccountProfile = { uid: `mock-acc-${n}`, name: `Zalo thử nghiệm ${n}`, avatar: null, phone: `0909000${n}` };
        // Tên demo đầu tiên chưa có trong hệ thống (không bị trùng kể cả sau khi khởi động lại).
        const named = Promise.resolve(opts.usedNames?.() ?? [])
          .then((names) => {
            const used = new Set(names);
            profile.name = DEMO_ACCOUNT_NAMES.find((x) => !used.has(x)) ?? profile.name;
          })
          .catch(() => {});
        onEvent({ type: "qr", image: qrSvg(profile.uid) });
        const t1 = setTimeout(() => void named.then(() => onEvent({ type: "scanned", name: profile.name, avatar: null })), scanDelay / 2);
        const t2 = setTimeout(() => {
          void named.then(() => {
            if (signal.aborted) return;
            const session = new MockSession(profile, opts.traffic);
            resolve({ session, credentials: session.exportCredentials() });
          });
        }, scanDelay);

        signal.addEventListener("abort", () => {
          clearTimeout(t1);
          clearTimeout(t2);
          reject(new Error("Đã huỷ liên kết"));
        });
      });
    },
    async restore(credentials: string) {
      const c = JSON.parse(credentials) as { profile: AccountProfile };
      return new MockSession(c.profile, opts.traffic);
    },
  };
}

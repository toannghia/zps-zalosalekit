import { EventEmitter } from "node:events";
import {
  CloseReason,
  LoginQRCallbackEventType,
  ThreadType,
  Zalo,
  type API,
  type Credentials,
  type Message,
  type Reaction,
  type Reactions,
} from "zca-js";
import {
  GROUP_SETTING_KEYS,
  type GroupDetails,
  type GroupRole,
  type GroupSettings,
  type MemberResult,
  type ZaloGroups,
  type ZaloUserBasic,
} from "./types.ts";
import type {
  AccountProfile,
  IncomingMessage,
  IncomingReaction,
  ReactionTarget,
  OutgoingFile,
  LinkEvent,
  LinkResult,
  PeerInfo,
  SessionEvents,
  ThreadKind,
  ZaloCatalogProduct,
  ZaloContact,
  ZaloDriver,
  ZaloSession,
} from "./types.ts";

/**
 * Driver thật, dùng thư viện mã nguồn mở zca-js: giả lập client Zalo Web để
 * đăng nhập bằng QR, giữ phiên (cookie + imei + userAgent), nghe WebSocket và gửi tin.
 *
 * LƯU Ý: đây KHÔNG phải API chính thức của Zalo. Zalo có thể khoá/hạn chế tài khoản
 * hoặc đổi giao thức bất cứ lúc nào.
 */

const MAX_QR_RETRIES = 2;

function newClient() {
  // selfListen: nhận cả tin do chính tài khoản gửi (từ app Zalo gốc trên điện thoại) để lưu đủ lịch sử.
  return new Zalo({ selfListen: true, checkUpdate: false, logging: false });
}

function toKind(t: ThreadType): ThreadKind {
  return t === ThreadType.Group ? 1 : 0;
}

function parseMessage(m: Message): IncomingMessage {
  const d = m.data;
  let text: string | null = null;
  let attachment: Record<string, unknown> | null = null;
  if (typeof d.content === "string") {
    text = d.content;
  } else if (d.content && typeof d.content === "object") {
    const c = d.content as Record<string, unknown>;
    attachment = {
      title: c.title ?? null,
      description: c.description ?? null,
      href: c.href ?? null,
      thumb: c.thumb ?? null,
      params: c.params ?? null,
    };
    const t = typeof c.title === "string" && c.title ? c.title : null;
    text = t;
  }
  return {
    msgId: String(d.msgId),
    cliMsgId: d.cliMsgId ? String(d.cliMsgId) : null,
    threadId: m.threadId,
    threadType: toKind(m.type),
    isSelf: m.isSelf,
    senderUid: String(d.uidFrom),
    senderName: d.dName ?? "",
    ts: Number(d.ts) || Date.now(),
    msgType: d.msgType || "webchat",
    text,
    attachment,
  };
}

/** Xuất ra để test. */
export function parseReaction(r: Reaction): IncomingReaction {
  const d = r.data;
  return {
    threadId: r.threadId,
    threadType: r.isGroup ? 1 : 0,
    isSelf: r.isSelf,
    reactorUid: String(d.uidFrom),
    reactorName: d.dName ?? "",
    icon: String(d.content?.rIcon ?? ""),
    msgIds: (d.content?.rMsg ?? []).map((x) => String(x.gMsgID)).filter((x) => x && x !== "0"),
    ts: Number(d.ts) || Date.now(),
  };
}

const chunk = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const failedOf = (uids: string[], errors: string[] | undefined): MemberResult => {
  const bad = new Set((errors ?? []).map(String));
  return { ok: uids.filter((u) => !bad.has(u)), failed: uids.filter((u) => bad.has(u)) };
};

/** Quản lý nhóm qua zca-js. Lỗi phân quyền của Zalo (không phải trưởng/phó) được ném lên cho route báo lại. */
class ZcaGroups implements ZaloGroups {
  private api: API;
  private ownId: string;
  constructor(api: API, ownId: string) {
    this.api = api;
    this.ownId = ownId;
  }

  async listGroupIds() {
    const r = await this.api.getAllGroups();
    return Object.keys(r.gridVerMap ?? {});
  }

  async getGroup(groupId: string): Promise<GroupDetails> {
    const r = await this.api.getGroupInfo(groupId);
    const g = r.gridInfoMap[groupId];
    if (!g) throw new Error("Không tìm thấy nhóm hoặc số Zalo này không còn trong nhóm");
    const fromVer = (g.memVerList ?? []).map((x) => String(x).split("_")[0]!).filter(Boolean);
    const ids = [...new Set([...(g.memberIds ?? []), ...fromVer, ...(g.currentMems ?? []).map((m) => m.id)])];
    const profiles: Record<string, { displayName: string; zaloName: string; avatar: string }> = {};
    for (const part of chunk(ids, 50)) {
      try {
        Object.assign(profiles, (await this.api.getGroupMembersInfo(part)).profiles);
      } catch (e) {
        console.warn("[zca] getGroupMembersInfo lỗi", e);
      }
    }
    const admins = new Set((g.adminIds ?? []).map(String));
    const roleOf = (uid: string): GroupRole => (uid === String(g.creatorId) ? "owner" : admins.has(uid) ? "deputy" : "member");
    const cur = new Map((g.currentMems ?? []).map((m) => [m.id, m]));
    const st = (g.setting ?? {}) as unknown as Record<string, number>;
    const settings = Object.fromEntries(GROUP_SETTING_KEYS.map((k) => [k, st[k] === 1])) as GroupSettings;
    return {
      groupId,
      name: g.name,
      desc: g.desc ?? "",
      avatar: g.fullAvt || g.avt || null,
      totalMember: g.totalMember ?? ids.length,
      members: ids.map((uid) => {
        const p = profiles[uid] ?? profiles[`${uid}_0`];
        const c = cur.get(uid) as { dName?: string; zaloName?: string; avatar?: string } | undefined;
        return { uid, name: p?.displayName || p?.zaloName || c?.dName || c?.zaloName || uid, avatar: p?.avatar || c?.avatar || null, role: roleOf(uid) };
      }),
      settings,
      pendingCount: g.pendingApprove?.uids?.length ?? 0,
      myRole: roleOf(this.ownId),
    };
  }

  async findUserByPhone(phone: string): Promise<ZaloUserBasic | null> {
    try {
      const u = await this.api.findUser(phone);
      return u?.uid ? { uid: String(u.uid), name: u.display_name || u.zalo_name || phone, avatar: u.avatar || null } : null;
    } catch {
      return null;
    }
  }

  async addMembers(groupId: string, uids: string[]) {
    const r = await this.api.addUserToGroup(uids, groupId);
    return failedOf(uids, r.errorMembers);
  }

  async removeMembers(groupId: string, uids: string[]) {
    const r = await this.api.removeUserFromGroup(uids, groupId);
    return failedOf(uids, r.errorMembers);
  }

  async blockMember(groupId: string, uid: string) {
    await this.api.addGroupBlockedMember(uid, groupId);
  }

  async pendingMembers(groupId: string) {
    const r = await this.api.getPendingGroupMembers(groupId);
    return (r.users ?? []).map((u) => ({ uid: String(u.uid), name: u.dpn || String(u.uid), avatar: u.avatar || null }));
  }

  async reviewPending(groupId: string, uids: string[], approve: boolean) {
    const r = await this.api.reviewPendingMemberRequest({ members: uids, isApprove: approve }, groupId);
    // 0 = thành công, 178 = đã ở trong nhóm (coi như xong)
    const ok = uids.filter((u) => r[u] === 0 || r[u] === 178);
    return { ok, failed: uids.filter((u) => !ok.includes(u)) };
  }

  async setDeputy(groupId: string, uid: string, on: boolean) {
    if (on) await this.api.addGroupDeputy(uid, groupId);
    else await this.api.removeGroupDeputy(uid, groupId);
  }

  async rename(groupId: string, name: string) {
    await this.api.changeGroupName(name, groupId);
  }

  async updateSettings(groupId: string, settings: GroupSettings) {
    await this.api.updateGroupSettings(settings, groupId);
  }

  async getInviteLink(groupId: string) {
    const r = await this.api.getGroupLinkDetail(groupId);
    return r.enabled === 1 && r.link ? { link: r.link, expiresAt: r.expiration_date ?? null } : { link: null, expiresAt: null };
  }

  async setInviteLink(groupId: string, enable: boolean) {
    if (!enable) {
      await this.api.disableGroupLink(groupId);
      return { link: null, expiresAt: null };
    }
    const r = await this.api.enableGroupLink(groupId);
    return { link: r.link || null, expiresAt: r.expiration_date ?? null };
  }

  async createGroup(name: string, uids: string[]) {
    const r = await this.api.createGroup({ name, members: uids });
    return { groupId: String(r.groupId), failed: (r.errorMembers ?? []).map(String) };
  }

  async createPoll(groupId: string, p: { question: string; options: string[]; allowMultiChoices: boolean; expiresAt: number | null }) {
    const r = await this.api.createPoll(
      // Zalo Web gửi expired_time là mốc thời gian (ms) hết hạn; 0 = không hết hạn. Cần thử lại trên Zalo thật.
      { question: p.question, options: p.options, allowMultiChoices: p.allowMultiChoices, expiredTime: p.expiresAt ?? 0 },
      groupId,
    );
    return { id: String(r.poll_id) };
  }

  async createNote(groupId: string, title: string, pin: boolean) {
    const r = await this.api.createNote({ title, pinAct: pin }, groupId);
    return { id: String(r.id) };
  }
}

/** Chỉ lấy lại tin bị lỡ trong khoảng này (tránh nhập lại lịch sử quá cũ). */
const CATCH_UP_WINDOW_MS = 48 * 3600_000;
/** Xin lại tin bị lỡ tối đa bấy nhiêu đợt cho mỗi loại (chat riêng / nhóm). */
const CATCH_UP_MAX_ROUNDS = 6;
/** Một đợt trả về ít hơn số này thì coi như đã hết tin cũ. */
const CATCH_UP_FULL_PAGE = 10;
/** Chờ trước khi tự kết nối lại lần 1, 2, 3...: tăng dần, tối đa 2 phút. */
const RESTART_DELAYS_MS = [3_000, 10_000, 30_000, 60_000, 120_000];
const WATCHDOG_INTERVAL_MS = 60_000;
/** Không nhận gói tin nào trong khoảng này thì coi kết nối đã treo. */
const STALE_MS = 10 * 60_000;

/** Xuất ra để test cơ chế tự kết nối lại. */
export class ZcaSession extends EventEmitter<SessionEvents> implements ZaloSession {
  readonly profile: AccountProfile;
  readonly groups: ZaloGroups;
  private api: API;
  private baseCreds: Credentials;
  private started = false;

  /** Lần kết nối đầu tiên có lấy lại tin cũ không (phiên khôi phục sau khi máy chủ khởi động lại: có). */
  private catchUpOnFirstConnect: boolean;
  private connectedOnce = false;
  /** Số đợt đã xin và mã tin cũ nhất đã xin theo, cho từng loại hội thoại. */
  private catchUpRound: Record<number, { rounds: number; lastId: string | null }> = {};
  private restartTimer: NodeJS.Timeout | null = null;
  private restartAttempt = 0;
  private watchdog: NodeJS.Timeout | null = null;
  /** Lần cuối nhận được bất kỳ gói tin nào từ Zalo (kể cả trả lời ping). */
  private lastFrameAt = Date.now();

  constructor(api: API, creds: Credentials, profile: AccountProfile, opts: { catchUp?: boolean } = {}) {
    super();
    this.api = api;
    this.baseCreds = creds;
    this.profile = profile;
    this.groups = new ZcaGroups(api, profile.uid);
    this.catchUpOnFirstConnect = opts.catchUp ?? false;

    const l = api.listener;
    l.on("connected", () => this.onConnected());
    l.on("message", (m) => {
      this.lastFrameAt = Date.now();
      try {
        this.emit("message", parseMessage(m));
      } catch (e) {
        console.error("[zca] không đọc được tin nhắn", e);
      }
    });
    // Tin nhắn bị lỡ trong lúc mất kết nối: Zalo trả về khi xin lại (requestOldMessages).
    l.on("old_messages", (msgs, type) => {
      this.lastFrameAt = Date.now();
      const since = Date.now() - CATCH_UP_WINDOW_MS;
      const parsed: IncomingMessage[] = [];
      let oldest: IncomingMessage | null = null;
      for (const m of msgs) {
        try {
          const x = parseMessage(m);
          if (!oldest || x.ts < oldest.ts) oldest = x;
          if (x.ts >= since) parsed.push(x);
        } catch (e) {
          console.error("[zca] không đọc được tin nhắn cũ", e);
        }
      }
      parsed.sort((a, b) => a.ts - b.ts);
      if (parsed.length) console.log(`[zca] ${this.profile.uid}: lấy lại ${parsed.length} tin trong lúc mất kết nối`);
      for (const x of parsed) this.emit("message", x);
      // Đợt đầy và tin cũ nhất vẫn trong 48 giờ → có thể còn tin lỡ cũ hơn: xin tiếp từ tin cũ nhất.
      // (Tin trùng bị bỏ qua khi lưu nên xin chồng lên nhau không sao.)
      const st = this.catchUpRound[type];
      if (st && oldest && msgs.length >= CATCH_UP_FULL_PAGE && oldest.ts >= since && st.rounds < CATCH_UP_MAX_ROUNDS && oldest.msgId !== st.lastId) {
        st.rounds++;
        st.lastId = oldest.msgId;
        this.askOld(type, oldest.msgId);
      }
    });
    // Cảm xúc thả vào tin (của khách vào tin shop, hoặc của chính số này từ app Zalo gốc).
    const onReaction = (r: Reaction) => {
      try {
        const x = parseReaction(r);
        if (x.msgIds.length) this.emit("reaction", x);
      } catch (e) {
        console.error("[zca] không đọc được cảm xúc", e);
      }
    };
    l.on("reaction", (r) => {
      this.lastFrameAt = Date.now();
      onReaction(r);
    });
    l.on("old_reactions", (rs) => {
      this.lastFrameAt = Date.now();
      const since = Date.now() - CATCH_UP_WINDOW_MS;
      for (const r of rs) if ((Number(r.data.ts) || 0) >= since) onReaction(r);
    });
    l.on("disconnected", (code, reason) => this.emit("status", { status: "disconnected", reason: `${code} ${reason}` }));
    l.on("closed", (code, reason) => {
      // Zalo đá phiên ra (đăng nhập Zalo Web ở nơi khác, đăng xuất từ điện thoại...) → cần liên kết lại.
      if (code === CloseReason.DuplicateConnection || code === CloseReason.KickConnection) {
        this.emit("status", { status: "expired", reason: `Phiên bị Zalo đóng (${code}) ${reason}` });
      } else if (code !== CloseReason.ManualClosure) {
        // Thư viện đã hết lượt tự kết nối lại (bộ đếm của nó không bao giờ đặt lại) → tự kết nối lại,
        // nếu không số Zalo vẫn GỬI được nhưng KHÔNG nhận tin nữa.
        this.emit("status", { status: "disconnected", reason: `${code} ${reason}` });
        this.scheduleRestart(`đóng ${code} ${reason}`);
      }
    });
    l.on("error", (e) => console.error("[zca] listener error", e));
  }

  private onConnected() {
    this.lastFrameAt = Date.now();
    this.restartAttempt = 0;
    const l = this.api.listener as unknown as {
      retryCount?: Record<string, { count: number }>;
      ws?: { on?: (ev: string, fn: () => void) => void } | null;
    };
    // Đặt lại bộ đếm tự kết nối của thư viện sau mỗi lần nối lại thành công.
    for (const r of Object.values(l.retryCount ?? {})) r.count = 0;
    // Mọi gói tin (kể cả trả lời ping) đều tính là kết nối còn sống.
    const alive = () => {
      this.lastFrameAt = Date.now();
    };
    l.ws?.on?.("message", alive);
    l.ws?.on?.("ping", alive);
    l.ws?.on?.("pong", alive);
    if (this.connectedOnce || this.catchUpOnFirstConnect) this.requestMissed();
    this.connectedOnce = true;
    this.emit("status", { status: "connected" });
  }

  /** Xin Zalo gửi lại tin bị lỡ (chat riêng và nhóm), tự xin tiếp nhiều đợt nếu còn. */
  requestMissed() {
    for (const t of [ThreadType.User, ThreadType.Group]) {
      this.catchUpRound[t] = { rounds: 1, lastId: null };
      this.askOld(t, null);
      // Cảm xúc khách thả trong lúc mất kết nối
      try {
        (this.api.listener as unknown as { requestOldReactions?: (t: ThreadType) => void }).requestOldReactions?.(t);
      } catch (e) {
        console.warn("[zca] không xin lại được cảm xúc cũ", e);
      }
    }
  }

  private askOld(type: ThreadType, lastId: string | null) {
    try {
      (this.api.listener as unknown as { requestOldMessages: (t: ThreadType, lastId?: string | null) => void }).requestOldMessages(type, lastId);
    } catch (e) {
      console.warn("[zca] không xin lại được tin cũ", e);
    }
  }

  private scheduleRestart(why: string) {
    if (!this.started || this.restartTimer) return;
    const delay = RESTART_DELAYS_MS[Math.min(this.restartAttempt, RESTART_DELAYS_MS.length - 1)]!;
    this.restartAttempt++;
    console.warn(`[zca] ${this.profile.uid}: kết nối nhận tin bị ngắt (${why}), thử lại sau ${delay / 1000}s`);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (!this.started) return;
      try {
        this.api.listener.start({ retryOnClose: true });
      } catch (e) {
        // "Already started": thư viện vẫn đang giữ một kết nối → để nó tự xử lý.
        if (!String(e).includes("Already started")) {
          console.warn("[zca] kết nối lại lỗi", e);
          this.scheduleRestart("kết nối lại lỗi");
        }
      }
    }, delay);
  }

  /** Kết nối "treo" (không đóng nhưng không còn nhận gì) → ngắt để thư viện / scheduleRestart nối lại. */
  private checkAlive() {
    if (!this.started || Date.now() - this.lastFrameAt < STALE_MS) return;
    const ws = (this.api.listener as unknown as { ws?: { terminate?: () => void; close: (code?: number) => void } | null }).ws;
    console.warn(`[zca] ${this.profile.uid}: ${Math.round((Date.now() - this.lastFrameAt) / 60000)} phút không nhận gì từ Zalo, kết nối lại`);
    this.lastFrameAt = Date.now();
    if (ws) {
      if (ws.terminate) ws.terminate();
      else ws.close(4000);
    } else {
      this.scheduleRestart("không có kết nối");
    }
  }

  start() {
    if (this.started) return;
    this.started = true;
    this.lastFrameAt = Date.now();
    this.api.listener.start({ retryOnClose: true });
    this.watchdog = setInterval(() => this.checkAlive(), WATCHDOG_INTERVAL_MS);
    this.watchdog.unref?.();
  }

  stop() {
    if (!this.started) return;
    this.started = false;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    if (this.watchdog) clearInterval(this.watchdog);
    this.watchdog = null;
    try {
      this.api.listener.stop();
    } catch {
      /* đã dừng */
    }
  }

  async sendText(threadId: string, threadType: ThreadKind, text: string) {
    const res = await this.api.sendMessage({ msg: text }, threadId, threadType === 1 ? ThreadType.Group : ThreadType.User);
    const id = res.message?.msgId;
    if (id === undefined || id === null) throw new Error("Zalo không trả về mã tin nhắn");
    return { msgId: String(id) };
  }

  async sendFile(threadId: string, threadType: ThreadKind, file: OutgoingFile) {
    const res = await this.api.sendMessage(
      {
        msg: "",
        attachments: [
          {
            data: file.data,
            filename: file.filename as `${string}.${string}`,
            metadata: { totalSize: file.data.length, ...(file.width ? { width: file.width, height: file.height } : {}) },
          },
        ],
      },
      threadId,
      threadType === 1 ? ThreadType.Group : ThreadType.User,
    );
    const id = res.attachment?.[0]?.msgId ?? res.message?.msgId;
    if (id === undefined || id === null) throw new Error("Zalo không trả về mã tin nhắn");
    return { msgId: String(id) };
  }

  async addReaction(threadId: string, threadType: ThreadKind, target: ReactionTarget, icon: string) {
    // Mã không có trong bảng của zca-js được gửi với rType -1 (= gỡ) → chỉ nhận mã đã biết hoặc rỗng.
    await this.api.addReaction(icon as Reactions, {
      data: { msgId: target.msgId, cliMsgId: target.cliMsgId },
      threadId,
      type: threadType === 1 ? ThreadType.Group : ThreadType.User,
    });
  }

  async listCatalog(): Promise<ZaloCatalogProduct[]> {
    const catalogs: { id: string; name: string; version: number }[] = [];
    // Giới hạn an toàn: 10 trang danh mục × 20, mỗi danh mục 20 trang × 100 sản phẩm
    for (let page = 0; page < 10; page++) {
      const r = await this.api.getCatalogList({ limit: 20, page });
      for (const c of r?.items ?? []) catalogs.push({ id: String(c.id), name: c.name ?? "", version: Number(c.version) || 0 });
      if (!r?.has_more || !(r.items ?? []).length) break;
    }
    const out: ZaloCatalogProduct[] = [];
    for (const c of catalogs) {
      const seen = new Set<string>();
      for (let page = 0; page < 20; page++) {
        const r = await this.api.getProductCatalogList({ catalogId: c.id, limit: 100, page, versionCatalog: c.version });
        let added = 0;
        for (const p of r?.items ?? []) {
          const id = String(p.product_id ?? "");
          if (!id || seen.has(id)) continue;
          seen.add(id);
          added++;
          out.push({
            id,
            catalogId: c.id,
            catalogName: c.name,
            name: p.product_name ?? "",
            price: String(p.price ?? ""),
            currency: p.currency_unit ?? "",
            description: p.description ?? "",
            photos: Array.isArray(p.product_photos) ? p.product_photos.filter((x) => typeof x === "string") : [],
            path: p.path ?? "",
          });
        }
        if (!r?.has_more || added === 0) break;
      }
    }
    return out;
  }

  async listContacts(): Promise<ZaloContact[]> {
    const out: ZaloContact[] = [];
    const seen = new Set<string>();
    // Zalo trả tối đa `count` người mỗi trang; lấy tiếp tới khi hết (giới hạn an toàn 20 trang).
    for (let page = 1; page <= 20; page++) {
      const list = await this.api.getAllFriends(5000, page);
      if (!Array.isArray(list) || list.length === 0) break;
      let added = 0;
      for (const u of list) {
        if (!u?.userId || seen.has(u.userId)) continue;
        seen.add(u.userId);
        added++;
        out.push({
          uid: u.userId,
          name: u.displayName || u.zaloName || u.userId,
          zaloName: u.zaloName || null,
          avatar: u.avatar || null,
          phone: u.phoneNumber || null,
          gender: typeof u.gender === "number" ? u.gender : null,
        });
      }
      if (list.length < 5000 || added === 0) break;
    }
    return out;
  }

  async getPeerInfo(threadId: string, threadType: ThreadKind): Promise<PeerInfo | null> {
    try {
      if (threadType === 1) {
        const r = await this.api.getGroupInfo(threadId);
        const g = r.gridInfoMap[threadId] as unknown as Record<string, unknown> | undefined;
        if (!g) return null;
        return { name: String(g.name ?? "Nhóm"), avatar: (g.fullAvt as string) || (g.avt as string) || null, phone: null };
      }
      const r = await this.api.getUserInfo(threadId);
      const u = r.changed_profiles[threadId] ?? (r.changed_profiles[`${threadId}_0`] as typeof r.changed_profiles[string] | undefined);
      if (!u) return null;
      return { name: u.displayName || u.zaloName || "Khách", avatar: u.avatar || null, phone: u.phoneNumber || null };
    } catch (e) {
      console.warn("[zca] getPeerInfo lỗi", threadId, e);
      return null;
    }
  }

  exportCredentials(): string {
    let cookie: Credentials["cookie"] = this.baseCreds.cookie;
    try {
      // Cookie có thể được Zalo làm mới trong lúc chạy; lấy bản mới nhất từ cookie jar.
      cookie = this.api.getCookie().toJSON()?.cookies ?? cookie;
    } catch {
      /* giữ cookie cũ */
    }
    return JSON.stringify({ ...this.baseCreds, cookie });
  }
}

async function buildSession(api: API, creds: Credentials, catchUp: boolean): Promise<ZcaSession> {
  const uid = String(api.getOwnId());
  let profile: AccountProfile = { uid, name: uid, avatar: null, phone: null };
  try {
    const info = await api.fetchAccountInfo();
    const p = info.profile;
    profile = { uid, name: p.displayName || p.zaloName || uid, avatar: p.avatar || null, phone: p.phoneNumber || null };
  } catch (e) {
    console.warn("[zca] fetchAccountInfo lỗi", e);
  }
  return new ZcaSession(api, creds, profile, { catchUp });
}

export const zcaDriver: ZaloDriver = {
  name: "zca",

  async loginQR(onEvent: (e: LinkEvent) => void, signal: AbortSignal): Promise<LinkResult> {
    let creds: Credentials | null = null;
    let retries = 0;
    let abortCurrent: (() => unknown) | null = null;
    const onAbort = () => abortCurrent?.();
    signal.addEventListener("abort", onAbort, { once: true });

    try {
      const api = await newClient().loginQR({}, (ev) => {
        switch (ev.type) {
          case LoginQRCallbackEventType.QRCodeGenerated:
            abortCurrent = ev.actions.abort;
            if (signal.aborted) ev.actions.abort();
            else onEvent({ type: "qr", image: `data:image/png;base64,${ev.data.image}` });
            break;
          case LoginQRCallbackEventType.QRCodeExpired:
            if (!signal.aborted && retries < MAX_QR_RETRIES) {
              retries++;
              ev.actions.retry(); // tự tạo mã QR mới
            } else {
              onEvent({ type: "expired" });
              ev.actions.abort();
            }
            break;
          case LoginQRCallbackEventType.QRCodeScanned:
            onEvent({ type: "scanned", name: ev.data.display_name, avatar: ev.data.avatar || null });
            break;
          case LoginQRCallbackEventType.QRCodeDeclined:
            onEvent({ type: "declined" });
            break;
          case LoginQRCallbackEventType.GotLoginInfo:
            creds = { cookie: ev.data.cookie, imei: ev.data.imei, userAgent: ev.data.userAgent };
            break;
        }
      });
      if (!creds) throw new Error("Không nhận được phiên đăng nhập từ Zalo");
      // Lấy lại tin bị lỡ ngay cả khi liên kết bằng QR: số bị đá ra (đăng nhập Zalo Web chỗ khác) rồi quét lại
      // thì tin trong lúc đó vẫn về; số mới liên kết thì có sẵn hội thoại 48 giờ gần nhất.
      const session = await buildSession(api, creds, true);
      return { session, credentials: session.exportCredentials() };
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  },

  async restore(credentials: string): Promise<ZaloSession> {
    const creds = JSON.parse(credentials) as Credentials;
    const api = await newClient().login(creds);
    // Khôi phục phiên (máy chủ khởi động lại, kết nối lại): lấy lại tin bị lỡ trong lúc ngừng.
    return buildSession(api, creds, true);
  },
};

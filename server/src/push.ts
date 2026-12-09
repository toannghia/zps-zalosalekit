import { zaloEmoji } from "./zalo/emoticons.ts";
import webpush from "web-push";
import type { createSecretBox } from "./crypto.ts";
import { now, runAsSystem, type DB } from "./db.ts";
import type { IncomingNotifier } from "./zalo/manager.ts";

type SecretBox = ReturnType<typeof createSecretBox>;
type VapidKeys = { publicKey: string; privateKey: string };

export type PushSubscriptionInput = { endpoint: string; keys: { p256dh: string; auth: string } };
export type PushMessage = { title: string; body: string; tag: string; url: string; icon?: string | null };

type Sender = (sub: webpush.PushSubscription, payload: string, options: webpush.RequestOptions) => Promise<unknown>;

type SubRow = { endpoint: string; p256dh: string; auth: string; origin: string | null };

/** Thông báo đẩy lâu nhất được giữ ở máy chủ đẩy khi máy người nhận đang tắt (giây). */
const TTL_SECONDS = 6 * 3600;

/**
 * Thông báo đẩy (Web Push) tới trình duyệt của nhân viên: hiện thông báo của hệ điều hành kể cả khi
 * tab SaleKit đang ẩn, bị trình duyệt cho "ngủ", hay đã đóng (trình duyệt vẫn chạy nền).
 *
 * Khoá VAPID: lấy từ biến môi trường VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY nếu có, nếu không thì tự tạo
 * một lần và lưu trong database (khoá bí mật được mã hoá bằng APP_SECRET), nên các máy chủ dùng chung
 * database dùng chung khoá và trình duyệt không phải đăng ký lại.
 */
export class PushService {
  private keys: Promise<VapidKeys> | null = null;
  private db: DB;
  private box: SecretBox | null;
  private contact: string;
  private sender: Sender;

  /** box = null: khoá chỉ nằm trong bộ nhớ (dùng cho test). sender: thay hàm gửi (test). */
  constructor(db: DB, box: SecretBox | null, opts: { contact?: string; sender?: Sender } = {}) {
    this.db = db;
    this.box = box;
    this.contact = opts.contact ?? (process.env.PUSH_CONTACT || "");
    this.sender = opts.sender ?? ((sub, payload, options) => webpush.sendNotification(sub, payload, options));
  }

  publicKey() {
    return this.vapid().then((k) => k.publicKey);
  }

  private vapid(): Promise<VapidKeys> {
    this.keys ??= this.loadKeys().catch((e) => {
      this.keys = null;
      throw e;
    });
    return this.keys;
  }

  private async loadKeys(): Promise<VapidKeys> {
    const envPub = process.env.VAPID_PUBLIC_KEY;
    const envPriv = process.env.VAPID_PRIVATE_KEY;
    if (envPub && envPriv) return { publicKey: envPub, privateKey: envPriv };
    const box = this.box;
    if (!box) return webpush.generateVAPIDKeys();
    return runAsSystem(async () => {
      const read = async () => (await this.db.prepare("SELECT value FROM system_keys WHERE name = 'vapid'").get()) as { value: string } | undefined;
      let row = await read();
      if (!row) {
        const k = webpush.generateVAPIDKeys();
        await this.db
          .prepare("INSERT INTO system_keys (name, value, created_at) VALUES ('vapid', ?, ?) ON CONFLICT (name) DO NOTHING")
          .run(JSON.stringify({ publicKey: k.publicKey, privateKey: box.seal(k.privateKey) }), now());
        row = await read();
      }
      const v = JSON.parse(row!.value) as VapidKeys;
      return { publicKey: v.publicKey, privateKey: box.open(v.privateKey) };
    });
  }

  async subscribe(userId: number, sub: PushSubscriptionInput, groups: boolean, origin: string | null, userAgent: string | null) {
    const t = now();
    // Một trình duyệt chỉ có một endpoint: đăng nhập tài khoản khác trên cùng máy thì chuyển sang người mới.
    await this.db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id <> ?").run(sub.endpoint, userId);
    await this.db
      .prepare(
        `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, groups, origin, user_agent, created_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, groups = excluded.groups,
           origin = excluded.origin, user_agent = excluded.user_agent, last_used_at = excluded.last_used_at`,
      )
      .run(sub.endpoint, userId, sub.keys.p256dh, sub.keys.auth, groups ? 1 : 0, origin, userAgent, t, t);
  }

  async unsubscribe(userId: number, endpoint: string) {
    await this.db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?").run(endpoint, userId);
  }

  async unsubscribeAll(userId: number) {
    await this.db.prepare("DELETE FROM push_subscriptions WHERE user_id = ?").run(userId);
  }

  /** Gửi tới mọi trình duyệt đã đăng ký của người dùng. Endpoint hết hạn (404/410) thì xoá. */
  async send(userId: number, msg: PushMessage, isGroup: boolean): Promise<number> {
    const subs = (await this.db
      .prepare(`SELECT endpoint, p256dh, auth, origin FROM push_subscriptions WHERE user_id = ? AND (? = 0 OR groups = 1)`)
      .all(userId, isGroup ? 1 : 0)) as SubRow[];
    if (!subs.length) return 0;
    const keys = await this.vapid();
    const payload = JSON.stringify(msg);
    let sent = 0;
    await Promise.all(
      subs.map(async (s) => {
        try {
          await this.sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
            TTL: TTL_SECONDS,
            urgency: "high",
            topic: msg.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || undefined,
            vapidDetails: { subject: this.subjectFor(s.origin), publicKey: keys.publicKey, privateKey: keys.privateKey },
          });
          sent++;
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            await this.db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(s.endpoint);
          } else {
            console.warn("[push] gửi thông báo lỗi", status ?? "", (e as Error).message);
          }
        }
      }),
    );
    return sent;
  }

  /** Máy chủ đẩy (Apple, Mozilla) yêu cầu "subject" là mailto: hoặc https:. */
  private subjectFor(origin: string | null) {
    if (this.contact) return this.contact.includes(":") ? this.contact : `mailto:${this.contact}`;
    if (origin?.startsWith("https://")) return origin;
    return "mailto:salekit@localhost.localdomain";
  }
}

/**
 * Báo tin khách mới bằng thông báo đẩy, chỉ khi người dùng KHÔNG có tab SaleKit nào đang được xem
 * (đang xem thì trang tự báo bằng tiếng/thông báo nhỏ, không làm phiền hai lần).
 */
export function incomingPushNotifier(push: PushService, isViewing: (userId: number) => Promise<boolean>): IncomingNotifier {
  return async (userId, conversation, message) => {
    if (await isViewing(userId)) return;
    const isGroup = conversation.threadType === "group";
    const who = conversation.nickname || conversation.name;
    const sender = isGroup && message.senderName ? `${message.senderName}: ` : "";
    const text = conversation.lastMessagePreview || zaloEmoji(message.text) || "Tin nhắn mới";
    await push.send(
      userId,
      {
        title: who,
        body: `${sender}${text.length > 160 ? `${text.slice(0, 160)}…` : text}\n${conversation.accountName}`,
        tag: `conv-${conversation.id}`,
        url: `/#/chat?c=${conversation.id}`,
        icon: conversation.avatar,
      },
      isGroup,
    );
  };
}

/**
 * Giới thiệu bạn bè. Port từ zalo-cskh-spec (newReferralCode, validateReferral, onAppointmentDone):
 *  - mỗi khách 1 mã giới thiệu;
 *  - bạn mới nhập mã → nhận voucher chào mừng ngay;
 *  - khi bạn mới có LẦN MUA ĐẦU TIÊN → người giới thiệu nhận voucher cảm ơn;
 *  - chặn tự giới thiệu, người đã là khách (đã có lần mua), quá số lượt/tháng.
 * Khách gộp theo SĐT: mã, lần mua, lượt giới thiệu tính chung cho mọi hội thoại cùng SĐT.
 */
import { randomBytes } from "node:crypto";
import type { DB } from "../db.ts";
import { tx } from "../db.ts";
import type { CareEngine } from "./engine.ts";
import { DAY, vnParts } from "./segments.ts";
import { validateSpec, type VoucherSpec } from "./voucher.ts";
import { groupIdsOf, inList } from "./customers.ts";

export type ReferralSettings = { enabled: boolean; maxPerMonth: number; welcome: VoucherSpec; reward: VoucherSpec };

export const DEFAULT_REFERRAL: ReferralSettings = {
  enabled: false, // chủ shop cần duyệt thể lệ trước khi bật
  maxPerMonth: 5,
  welcome: { kind: "percent", value: 10, validDays: 30, minSpendVnd: 0 },
  reward: { kind: "amount", value: 50_000, validDays: 60, minSpendVnd: 0 },
};

export class ReferralError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function newReferralCode(name: string): string {
  const base =
    name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/đ/gi, "d")
      .trim()
      .split(/\s+/)
      .pop()!
      .toUpperCase()
      .replace(/[^A-Z]/g, "")
      .slice(0, 6) || "KH";
  return `${base}${randomBytes(2).toString("hex").toUpperCase()}`;
}

const normPhone = (p: string | null) => (p ? p.replace(/\D/g, "").replace(/^84/, "0") : "");

/** Kiểm tra thuần trước khi ghi nhận một lượt giới thiệu. */
export function validateReferral(p: {
  referrerId: number;
  referredId: number;
  referrerPhone: string | null;
  referredPhone: string | null;
  referredHasPurchase: boolean;
  referredAlreadyReferred: boolean;
  referrerCountThisMonth: number;
  maxPerMonth: number;
}) {
  if (p.referrerId === p.referredId || (normPhone(p.referrerPhone) && normPhone(p.referrerPhone) === normPhone(p.referredPhone)))
    throw new ReferralError("REFERRAL_SELF", "Không thể tự giới thiệu chính mình");
  if (p.referredAlreadyReferred) throw new ReferralError("REFERRAL_EXISTS", "Khách này đã được ghi nhận giới thiệu trước đó");
  if (p.referredHasPurchase) throw new ReferralError("REFERRAL_NOT_NEW", "Khách này đã từng mua, không phải khách mới");
  if (p.referrerCountThisMonth >= p.maxPerMonth) throw new ReferralError("REFERRAL_LIMIT", `Mỗi khách giới thiệu tối đa ${p.maxPerMonth} người/tháng`);
}

export class ReferralService {
  private db: DB;
  private care: CareEngine;
  private clock: () => number;

  constructor(db: DB, care: CareEngine, clock: () => number = Date.now) {
    this.db = db;
    this.care = care;
    this.clock = clock;
    care.referralCodeOf = (id) => this.codeOf(id);
  }

  async settings(): Promise<ReferralSettings> {
    const row = (await this.db.prepare("SELECT value FROM settings WHERE key = 'referral'").get()) as { value: string } | undefined;
    try {
      return { ...DEFAULT_REFERRAL, ...(row ? JSON.parse(row.value) : {}) };
    } catch {
      return DEFAULT_REFERRAL;
    }
  }

  async saveSettings(b: Record<string, unknown>): Promise<ReferralSettings> {
    const cur = await this.settings();
    const next: ReferralSettings = {
      enabled: b.enabled === undefined ? cur.enabled : b.enabled === true,
      maxPerMonth: b.maxPerMonth === undefined ? cur.maxPerMonth : Number(b.maxPerMonth),
      welcome: b.welcome === undefined ? cur.welcome : validateSpec(b.welcome),
      reward: b.reward === undefined ? cur.reward : validateSpec(b.reward),
    };
    if (!Number.isInteger(next.maxPerMonth) || next.maxPerMonth < 1 || next.maxPerMonth > 100) throw new ReferralError("INVALID", "Số lượt/tháng phải từ 1 đến 100");
    await this.db.prepare("INSERT INTO settings (key, value) VALUES ('referral', ?) ON CONFLICT(unit_id, key) DO UPDATE SET value = excluded.value").run(JSON.stringify(next));
    return next;
  }

  /** Mã giới thiệu của khách (tạo khi cần lần đầu). Khách nhiều hội thoại cùng SĐT dùng chung một mã. */
  async codeOf(conversationId: number): Promise<string> {
    const ids = await groupIdsOf(this.db, conversationId);
    const shared = (await this.db
      .prepare(`SELECT referral_code FROM conversations WHERE id IN (${inList(ids)}) AND referral_code IS NOT NULL ORDER BY id LIMIT 1`)
      .get(...ids)) as { referral_code: string } | undefined;
    if (shared) return shared.referral_code;
    conversationId = ids[0]!;
    const row = (await this.db.prepare("SELECT referral_code, COALESCE(NULLIF(nickname,''), name) AS name FROM conversations WHERE id = ?").get(conversationId)) as
      | { referral_code: string | null; name: string }
      | undefined;
    if (!row) throw new ReferralError("NOT_FOUND", "Không tìm thấy khách");
    if (row.referral_code) return row.referral_code;
    for (let i = 0; i < 10; i++) {
      const code = newReferralCode(row.name);
      // Không dùng try/catch lỗi trùng: trong giao dịch PostgreSQL một lỗi sẽ huỷ cả giao dịch.
      if (await this.db.prepare("SELECT 1 FROM conversations WHERE referral_code = ?").get(code)) continue; // trùng mã: thử lại
      await this.db.prepare("UPDATE conversations SET referral_code = ? WHERE id = ? AND referral_code IS NULL").run(code, conversationId);
      return ((await this.db.prepare("SELECT referral_code FROM conversations WHERE id = ?").get(conversationId)) as { referral_code: string }).referral_code;
    }
    throw new Error("Không tạo được mã giới thiệu");
  }

  async info(conversationId: number) {
    const ids = await groupIdsOf(this.db, conversationId);
    const asReferred = await this.db
      .prepare(
        `SELECT r.id, r.status, r.code, r.created_at AS createdAt, r.welcome_voucher_code AS welcomeVoucher, COALESCE(NULLIF(c.nickname,''), c.name) AS referrerName
         FROM referrals r JOIN conversations c ON c.id = r.referrer_conversation_id WHERE r.referred_conversation_id IN (${inList(ids)})`,
      )
      .get(...ids);
    const referred = await this.db
      .prepare(
        `SELECT r.id, r.status, r.created_at AS createdAt, r.rewarded_at AS rewardedAt, r.reward_voucher_code AS rewardVoucher, COALESCE(NULLIF(c.nickname,''), c.name) AS name
         FROM referrals r JOIN conversations c ON c.id = r.referred_conversation_id WHERE r.referrer_conversation_id IN (${inList(ids)}) ORDER BY r.id DESC`,
      )
      .all(...ids);
    return { enabled: (await this.settings()).enabled, code: await this.codeOf(conversationId), referredBy: asReferred ?? null, referred };
  }

  /** Ghi nhận khách mới (hội thoại `referredId`) đến nhờ mã của người khác. Phát voucher chào mừng ngay. */
  async apply(referredId: number, rawCode: string, staffId: number) {
    const st = await this.settings();
    if (!st.enabled) throw new ReferralError("REFERRAL_DISABLED", "Chương trình giới thiệu đang tắt");
    const code = rawCode.trim().toUpperCase();
    const referrer = (await this.db.prepare("SELECT id, phone FROM conversations WHERE referral_code = ?").get(code)) as { id: number; phone: string | null } | undefined;
    if (!referrer) throw new ReferralError("REFERRAL_CODE_INVALID", "Mã giới thiệu không tồn tại");
    const referred = (await this.db.prepare("SELECT id, phone, thread_type FROM conversations WHERE id = ?").get(referredId)) as { id: number; phone: string | null; thread_type: number };
    const now = this.clock();
    const p = vnParts(now);
    const monthStart = Date.UTC(p.y, p.m - 1, 1) - 7 * 3_600_000;
    const rIds = await groupIdsOf(this.db, referrer.id);
    const dIds = await groupIdsOf(this.db, referredId);
    validateReferral({
      referrerId: referrer.id,
      referredId: dIds.includes(referrer.id) ? referrer.id : referredId,
      referrerPhone: referrer.phone,
      referredPhone: referred.phone,
      referredHasPurchase: !!await this.db.prepare(`SELECT 1 FROM purchases WHERE conversation_id IN (${inList(dIds)}) AND performed_at <= ?`).get(...dIds, now),
      referredAlreadyReferred: !!await this.db.prepare(`SELECT 1 FROM referrals WHERE referred_conversation_id IN (${inList(dIds)})`).get(...dIds),
      referrerCountThisMonth: (
        (await this.db.prepare(`SELECT COUNT(*) AS n FROM referrals WHERE referrer_conversation_id IN (${inList(rIds)}) AND created_at >= ?`).get(...rIds, monthStart)) as { n: number }
      ).n,
      maxPerMonth: st.maxPerMonth,
    });
    return tx(this.db, async () => {
      const welcome = await this.care.issueVoucher(referredId, st.welcome, { source: "manual", issuedBy: staffId, note: `Chào mừng – giới thiệu bởi mã ${code}` });
      const r = (await this.db
        .prepare(
          `INSERT INTO referrals (referrer_conversation_id, referred_conversation_id, code, status, welcome_voucher_code, created_by, created_at)
           VALUES (?, ?, ?, 'pending', ?, ?, ?) RETURNING id`,
        )
        .get(referrer.id, referredId, code, welcome.code, staffId, now)) as { id: number };
      return { id: r.id, welcomeVoucher: welcome.code };
    });
  }

  /** Gọi sau mỗi lần ghi nhận mua: lần mua đầu của khách được giới thiệu → thưởng người giới thiệu. */
  /**
   * Gọi sau mỗi lần ghi nhận mua: lần mua đầu của khách được giới thiệu → thưởng người giới thiệu,
   * rồi xếp tin cảm ơn (nếu có kịch bản "Cảm ơn người giới thiệu" đang bật).
   */
  async onPurchase(conversationId: number) {
    const ids = await groupIdsOf(this.db, conversationId);
    const ref = (await this.db
      .prepare(
        `SELECT r.id, r.referrer_conversation_id, COALESCE(NULLIF(c.nickname, ''), c.name) AS referred_name
         FROM referrals r JOIN conversations c ON c.id = r.referred_conversation_id
         WHERE r.referred_conversation_id IN (${inList(ids)}) AND r.status = 'pending'`,
      )
      .get(...ids)) as { id: number; referrer_conversation_id: number; referred_name: string } | undefined;
    if (!ref) return null;
    const st = await this.settings();
    const reward = await tx(this.db, async () => {
      const v = await this.care.issueVoucher(ref.referrer_conversation_id, st.reward, { source: "manual", note: "Cảm ơn đã giới thiệu bạn" });
      await this.db.prepare("UPDATE referrals SET status = 'rewarded', rewarded_at = ?, reward_voucher_code = ? WHERE id = ?").run(this.clock(), v.code, ref.id);
      return v;
    });
    const thanks = await this.care.enqueueReferralThanks({
      referralId: ref.id,
      referrerId: ref.referrer_conversation_id,
      referredName: ref.referred_name,
      voucher: { code: reward.code, expiresAt: reward.expiresAt, spec: st.reward },
    });
    return { referralId: ref.id, rewardVoucher: reward.code, thanks };
  }

  async stats() {
    const now = this.clock();
    const q = async (sql: string, ...a: number[]) => ((await this.db.prepare(sql).get(...a)) as { n: number }).n;
    return {
      total: await q("SELECT COUNT(*) AS n FROM referrals"),
      rewarded: await q("SELECT COUNT(*) AS n FROM referrals WHERE status = 'rewarded'"),
      last30Days: await q("SELECT COUNT(*) AS n FROM referrals WHERE created_at >= ?", now - 30 * DAY),
    };

  }
}

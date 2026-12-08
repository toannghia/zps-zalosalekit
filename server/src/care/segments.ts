/**
 * Phân nhóm khách để chăm sóc / kéo khách quay lại.
 * Port từ zalo-cskh-spec (packages/core/src/retention.ts → buildSegments), đổi "khách" thành hội thoại Zalo 1-1
 * và "lượt khám" thành bảng purchases. Hàm thuần: không đụng DB, dễ kiểm thử.
 */

export const DAY = 86_400_000;
const VN_OFFSET = 7 * 3_600_000;

export type SegmentKey =
  | "birthday_today"
  | "referral_thanks"
  | "after_purchase"
  | "purchase_journey"
  | "recall_due" | "no_reply_since" | "never_returned" | "dormant_90" | "dormant_180";

/**
 * `mode`: "segment" = quét định kỳ theo điều kiện; "journey" = chuỗi nhiều bước tính từ lần mua gần nhất;
 * "event" = gửi khi có sự kiện (không quét).
 */
export const SEGMENTS: Record<SegmentKey, { label: string; hint: string; mode: "segment" | "journey" | "event" }> = {
  birthday_today: { label: "Sinh nhật hôm nay", hint: "Chúc mừng sinh nhật, có thể kèm quà", mode: "segment" },
  referral_thanks: {
    label: "Cảm ơn người giới thiệu",
    hint: "Gửi khi bạn được giới thiệu mua lần đầu, kèm mã quà cảm ơn ({voucher}, {uu_dai}, {han_dung}) và tên bạn ({ban})",
    mode: "event",
  },
  after_purchase: { label: "Hỏi thăm sau khi mua", hint: "1–3 ngày sau lần mua: cảm ơn, hỏi cảm nhận", mode: "segment" },
  purchase_journey: {
    label: "Chuỗi chăm sóc sau mua (nhiều bước)",
    hint: "Nhiều tin theo mốc ngày sau lần mua gần nhất (VD D+1, D+7, D+30). Khách mua lại thì chuỗi bắt đầu lại từ đầu",
    mode: "journey",
  },
  recall_due: { label: "Đến hạn quay lại", hint: "Theo chu kỳ của dịch vụ đã mua (VD: 90 ngày)", mode: "segment" },
  no_reply_since: { label: "Đã hỏi nhưng chưa chốt", hint: "Khách hỏi, shop đã trả lời, khách im lặng 3–14 ngày, chưa mua", mode: "segment" },
  never_returned: { label: "Mới mua 1 lần", hint: "Mua lần đầu 30–179 ngày trước, chưa quay lại", mode: "segment" },
  dormant_90: { label: "Lâu chưa quay lại (90–179 ngày)", hint: "Mời quay lại kèm ưu đãi nhẹ", mode: "segment" },
  dormant_180: { label: "Ngủ đông (từ 180 ngày)", hint: "Ưu đãi mạnh hơn để kích hoạt lại", mode: "segment" },
};

/** Khách thuộc nhiều nhóm thì chỉ nhận tin của nhóm ưu tiên cao nhất trong một lượt. */
export const SEGMENT_PRIORITY: SegmentKey[] = ["birthday_today", "referral_thanks", "after_purchase", "purchase_journey", "recall_due", "no_reply_since", "never_returned", "dormant_90", "dormant_180"];

export const isSegment = (s: unknown): s is SegmentKey => typeof s === "string" && s in SEGMENTS;

export type SegConversation = {
  /** Hội thoại dùng để nhắn khách. */
  id: number;
  /** Mốc cố định của khách (khi gộp nhiều hội thoại cùng SĐT). Mặc định = id. */
  anchorId?: number;
  name: string;
  birthDate: string | null;
  optOut: boolean;
  lastInboundAt: number | null;
  lastMessageAt: number | null;
  lastMessageDir: "in" | "out" | null;
};
export type SegPurchase = { id: number; conversationId: number; serviceId: number | null; performedAt: number };
export type SegService = { id: number; name: string; recallDays: number | null };

export type SegmentMember = {
  conversationId: number;
  anchorId: number;
  name: string;
  reason: string;
  /** Mốc chu kỳ: cùng mốc thì không gửi lại (dùng làm khoá chống gửi trùng). */
  cycleKey: string;
  vars: Record<string, string>;
};

export function vnParts(ms: number) {
  const d = new Date(ms + VN_OFFSET);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

/** Thời điểm (ms) của 00:00 giờ VN của ngày chứa `ms`. */
export function vnDayStart(ms: number) {
  return Math.floor((ms + VN_OFFSET) / DAY) * DAY - VN_OFFSET;
}

export function buildSegments(input: {
  now: number;
  conversations: SegConversation[];
  purchases: SegPurchase[];
  services: SegService[];
}): Record<SegmentKey, SegmentMember[]> {
  const { now } = input;
  const out = Object.fromEntries(Object.keys(SEGMENTS).map((k) => [k, [] as SegmentMember[]])) as Record<SegmentKey, SegmentMember[]>;
  const today = vnParts(now);
  const byConv = new Map<number, SegPurchase[]>();
  for (const p of input.purchases) {
    if (p.performedAt > now) continue; // lịch tương lai không tính là đã mua
    const list = byConv.get(p.conversationId) ?? [];
    list.push(p);
    byConv.set(p.conversationId, list);
  }
  const services = new Map(input.services.map((s) => [s.id, s]));
  // Khách đã có lần mua đặt trước trong tương lai (đã hẹn) thì không cần mời quay lại
  const hasUpcoming = new Set(input.purchases.filter((p) => p.performedAt > now).map((p) => p.conversationId));

  for (const c of input.conversations) {
    if (c.optOut) continue;
    const firstName = c.name.trim().split(/\s+/).pop() ?? c.name;
    const list = (byConv.get(c.id) ?? []).sort((a, b) => b.performedAt - a.performedAt);
    const last = list[0];
    const base = { conversationId: c.id, anchorId: c.anchorId ?? c.id, name: c.name };

    if (c.birthDate) {
      const [, bm, bd] = c.birthDate.split("-").map(Number);
      if (bm === today.m && bd === today.d) {
        out.birthday_today.push({ ...base, reason: "Sinh nhật hôm nay", cycleKey: `y${today.y}`, vars: { ten: firstName } });
      }
    }

    if (last) {
      const d = Math.floor((now - last.performedAt) / DAY);
      const svc = last.serviceId != null ? services.get(last.serviceId) : undefined;
      if (d >= 1 && d <= 3) {
        out.after_purchase.push({ ...base, reason: `Mua ${d} ngày trước`, cycleKey: `p${last.id}`, vars: { ten: firstName, so_ngay: String(d), dich_vu: svc?.name ?? "dịch vụ" } });
      }
    }

    if (last && !hasUpcoming.has(c.id)) {
      const days = Math.floor((now - last.performedAt) / DAY);
      const svc = last.serviceId != null ? services.get(last.serviceId) : undefined;
      const vars = { ten: firstName, so_ngay: String(days), dich_vu: svc?.name ?? "dịch vụ" };
      if (svc?.recallDays && days >= svc.recallDays - 3 && days < 180) {
        out.recall_due.push({ ...base, reason: `${svc.name}: chu kỳ ${svc.recallDays} ngày, đã ${days} ngày`, cycleKey: `p${last.id}`, vars });
      }
      if (list.length === 1 && days >= 30 && days < 180) {
        out.never_returned.push({ ...base, reason: `Mới mua 1 lần, ${days} ngày trước`, cycleKey: `p${last.id}`, vars });
      }
      if (days >= 180) out.dormant_180.push({ ...base, reason: `${days} ngày chưa quay lại`, cycleKey: `p${last.id}`, vars });
      else if (days >= 90) out.dormant_90.push({ ...base, reason: `${days} ngày chưa quay lại`, cycleKey: `p${last.id}`, vars });
    }

    if (!last && c.lastInboundAt && c.lastMessageAt && c.lastMessageDir === "out") {
      const silent = Math.floor((now - c.lastMessageAt) / DAY);
      if (silent >= 3 && silent <= 14) {
        out.no_reply_since.push({ ...base, reason: `Đã hỏi, im lặng ${silent} ngày`, cycleKey: "once", vars: { ten: firstName, so_ngay: String(silent) } });
      }
    }
  }
  return out;
}

export type JourneyStepDay = { day: number };
/** Số ngày ân hạn: lỡ một lượt quét (máy tắt, giờ yên lặng…) vẫn gửi được bước đó trong khoảng này. */
export const JOURNEY_GRACE_DAYS = 3;

/**
 * Chuỗi nhiều bước sau lần mua gần nhất: mỗi khách đang ở đúng mốc ngày của bước nào thì đến hạn bước đó.
 * `steps` tăng dần theo `day`. Mỗi (lần mua, bước) chỉ gửi một lần nhờ cycleKey `p{id}:s{i}`.
 */
export function journeyDue(input: {
  now: number;
  conversations: SegConversation[];
  purchases: SegPurchase[];
  services: SegService[];
  steps: JourneyStepDay[];
}): { member: SegmentMember; step: number }[] {
  const { now, steps } = input;
  const last = new Map<number, SegPurchase>();
  for (const p of input.purchases) {
    if (p.performedAt > now) continue;
    const cur = last.get(p.conversationId);
    if (!cur || p.performedAt > cur.performedAt || (p.performedAt === cur.performedAt && p.id > cur.id)) last.set(p.conversationId, p);
  }
  const services = new Map(input.services.map((s) => [s.id, s]));
  const out: { member: SegmentMember; step: number }[] = [];
  for (const c of input.conversations) {
    if (c.optOut) continue;
    const p = last.get(c.id);
    if (!p) continue;
    const days = Math.floor((now - p.performedAt) / DAY);
    let step = -1;
    for (let i = 0; i < steps.length; i++) if (steps[i]!.day <= days) step = i;
    if (step < 0 || days > steps[step]!.day + JOURNEY_GRACE_DAYS) continue;
    const svc = p.serviceId != null ? services.get(p.serviceId) : undefined;
    const firstName = c.name.trim().split(/\s+/).pop() ?? c.name;
    out.push({
      step,
      member: {
        conversationId: c.id,
        anchorId: c.anchorId ?? c.id,
        name: c.name,
        reason: `Bước ${step + 1} (D+${steps[step]!.day}) · mua ${days} ngày trước`,
        cycleKey: `p${p.id}:s${step}`,
        vars: { ten: firstName, so_ngay: String(days), dich_vu: svc?.name ?? "dịch vụ" },
      },
    });
  }
  return out;
}

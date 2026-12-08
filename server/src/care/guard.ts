/**
 * Bộ quyết định trước khi gửi một tin tự động qua Zalo CÁ NHÂN.
 * Rút gọn từ resolveSend() của zalo-cskh-spec: bỏ nhánh ZBS/tag, thêm điều tốc theo từng số Zalo để tránh bị khoá.
 * Hàm thuần: mọi số liệu được truyền vào.
 */
import { DAY, vnDayStart, vnParts } from "./segments.ts";

export type CareSettings = {
  enabled: boolean;
  quietStart: string; // "20:00"
  quietEnd: string; // "08:30"
  perCustomerPerWeek: number;
  minHoursBetween: number; // khoảng cách tối thiểu giữa 2 tin tự động cho cùng khách
  accountDailyCap: number;
  minGapSec: number;
  maxGapSec: number;
  recentChatHours: number;
  maxQueueHours: number; // tin chờ quá lâu thì bỏ
  cooldownDays: number; // đã nhận tin tự động thì không xếp kịch bản khác trong N ngày (trừ sinh nhật)
  optOutKeywords: string[];
};

export const DEFAULT_SETTINGS: CareSettings = {
  enabled: true,
  quietStart: "20:00",
  quietEnd: "08:30",
  perCustomerPerWeek: 2,
  minHoursBetween: 24,
  accountDailyCap: 40,
  minGapSec: 45,
  maxGapSec: 120,
  recentChatHours: 48,
  maxQueueHours: 72,
  cooldownDays: 30,
  optOutKeywords: ["dừng", "stop", "huỷ", "hủy", "huỷ nhận tin", "không nhận tin", "dừng nhắn tin", "đừng nhắn nữa"],
};

export type GuardInput = {
  now: number;
  settings: CareSettings;
  createdAt: number;
  optOut: boolean;
  isGroup: boolean;
  hasPriorInbound: boolean;
  /** Tin gần nhất KHÔNG phải tin tự động (khách hoặc nhân viên), để không chen ngang cuộc trò chuyện. */
  lastHumanMessageAt: number | null;
  /** Thời điểm các tin tự động đã gửi cho khách này trong 7 ngày qua. */
  autoSentAt: number[];
  accountConnected: boolean;
  accountPaused: boolean;
  accountSentToday: number;
  accountNextAllowedAt: number;
};

export type GuardDecision = { action: "send" } | { action: "defer"; until: number; reason: string } | { action: "skip"; reason: string };

export const REASON_LABEL: Record<string, string> = {
  DISABLED: "Đã tắt chăm sóc tự động",
  OPT_OUT: "Khách từ chối nhận tin",
  GROUP: "Hội thoại nhóm",
  NO_PRIOR_CHAT: "Khách chưa từng nhắn với shop",
  EXPIRED: "Chờ quá lâu, đã bỏ",
  QUIET_HOURS: "Giờ yên lặng",
  RECENT_CHAT: "Đang trò chuyện với nhân viên",
  FREQUENCY_CAP: "Đủ số tin tự động/tuần",
  MIN_INTERVAL: "Vừa nhận tin tự động",
  ACCOUNT_OFFLINE: "Số Zalo mất kết nối",
  ACCOUNT_PAUSED: "Số Zalo bị tạm dừng gửi tự động",
  ACCOUNT_DAILY_CAP: "Số Zalo đã đủ tin/ngày",
  ACCOUNT_PACING: "Giãn nhịp gửi",
  CUSTOMER_REPLIED: "Khách đã nhắn lại",
  BANNED_KEYWORD: "Chứa từ khoá cấm",
  MISSING_VAR: "Thiếu dữ liệu để điền nội dung",
  SEND_ERROR: "Lỗi gửi Zalo",
  MANUAL: "Huỷ thủ công",
  RULE_DISABLED: "Kịch bản đã tắt",
  VOUCHER_REMOVED: "Kịch bản đã bỏ ưu đãi",
  JOURNEY_REPLIED: "Khách đã trả lời ở bước trước, dừng chuỗi",
  COOLDOWN: "Vừa nhận tin tự động khác gần đây",
  ALREADY_IN_CYCLE: "Đã xử lý trong chu kỳ này (đã gửi/huỷ/bỏ qua)",
};

const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export function inQuietHours(now: number, start: string, end: string): boolean {
  const cur = vnParts(now).minutes;
  const s = toMin(start);
  const e = toMin(end);
  if (s === e) return false;
  return s < e ? cur >= s && cur < e : cur >= s || cur < e;
}

/** Thời điểm kết thúc giờ yên lặng kế tiếp (giờ VN). */
export function nextQuietEnd(now: number, end: string): number {
  let t = vnDayStart(now) + toMin(end) * 60_000;
  while (t <= now) t += DAY;
  return t;
}

export function decide(i: GuardInput): GuardDecision {
  const s = i.settings;
  if (!s.enabled) return { action: "defer", until: i.now + 3_600_000, reason: "DISABLED" };
  if (i.optOut) return { action: "skip", reason: "OPT_OUT" };
  if (i.isGroup) return { action: "skip", reason: "GROUP" };
  if (!i.hasPriorInbound) return { action: "skip", reason: "NO_PRIOR_CHAT" };
  if (i.now - i.createdAt > s.maxQueueHours * 3_600_000) return { action: "skip", reason: "EXPIRED" };
  if (inQuietHours(i.now, s.quietStart, s.quietEnd)) return { action: "defer", until: nextQuietEnd(i.now, s.quietEnd), reason: "QUIET_HOURS" };
  if (i.lastHumanMessageAt && i.now - i.lastHumanMessageAt < s.recentChatHours * 3_600_000) {
    return { action: "defer", until: i.lastHumanMessageAt + s.recentChatHours * 3_600_000, reason: "RECENT_CHAT" };
  }
  const week = i.autoSentAt.filter((t) => i.now - t < 7 * DAY).sort((a, b) => a - b);
  if (week.length >= s.perCustomerPerWeek) return { action: "defer", until: week[0]! + 7 * DAY, reason: "FREQUENCY_CAP" };
  const lastAuto = week[week.length - 1];
  if (lastAuto && i.now - lastAuto < s.minHoursBetween * 3_600_000) {
    return { action: "defer", until: lastAuto + s.minHoursBetween * 3_600_000, reason: "MIN_INTERVAL" };
  }
  if (i.accountPaused) return { action: "defer", until: i.now + 3_600_000, reason: "ACCOUNT_PAUSED" };
  if (!i.accountConnected) return { action: "defer", until: i.now + 10 * 60_000, reason: "ACCOUNT_OFFLINE" };
  if (i.accountSentToday >= s.accountDailyCap) {
    return { action: "defer", until: vnDayStart(i.now) + DAY + toMin(s.quietEnd) * 60_000, reason: "ACCOUNT_DAILY_CAP" };
  }
  if (i.now < i.accountNextAllowedAt) return { action: "defer", until: i.accountNextAllowedAt, reason: "ACCOUNT_PACING" };
  return { action: "send" };
}

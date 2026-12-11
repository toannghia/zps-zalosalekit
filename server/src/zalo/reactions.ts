/**
 * Cảm xúc thả vào tin nhắn (reaction) của Zalo. Zalo gửi mã chữ (VD "/-heart"), khớp enum `Reactions` của zca-js.
 * Dùng chung cho server và web (web nhập file này khi build) — không phụ thuộc thư viện nào.
 *
 * QUICK: 6 cảm xúc hiện sẵn trên thanh chọn như Zalo; ALL: đủ bộ cảm xúc Zalo (mở bằng nút "thêm").
 */
export type ReactionDef = { code: string; emoji: string; label: string };

export const REACTIONS: ReactionDef[] = [
  // 6 cảm xúc mặc định của Zalo
  { code: "/-strong", emoji: "👍", label: "Thích" },
  { code: "/-heart", emoji: "❤️", label: "Tim" },
  { code: ":>", emoji: "😆", label: "Haha" },
  { code: ":o", emoji: "😮", label: "Ngạc nhiên" },
  { code: ":-((", emoji: "😭", label: "Buồn" },
  { code: ":-h", emoji: "😡", label: "Phẫn nộ" },
  // Các cảm xúc khác
  { code: ":-*", emoji: "😘", label: "Hôn" },
  { code: ":')", emoji: "😂", label: "Cười ra nước mắt" },
  { code: ";xx", emoji: "😍", label: "Yêu thích" },
  { code: "/-loveu", emoji: "🥰", label: "Yêu bạn" },
  { code: "/-rose", emoji: "🌹", label: "Hoa hồng" },
  { code: "/-break", emoji: "💔", label: "Tan vỡ" },
  { code: "/-weak", emoji: "👎", label: "Không thích" },
  { code: "/-ok", emoji: "👌", label: "OK" },
  { code: "/-v", emoji: "✌️", label: "Chiến thắng" },
  { code: "/-thanks", emoji: "🙇", label: "Cảm ơn" },
  { code: "_()_", emoji: "🙏", label: "Cầu nguyện" },
  { code: ":handclap", emoji: "👏", label: "Vỗ tay" },
  { code: "/-punch", emoji: "👊", label: "Cụng tay" },
  { code: "/-share", emoji: "🤝", label: "Bắt tay" },
  { code: "/-no", emoji: "🙅", label: "Không" },
  { code: "/-bad", emoji: "🫣", label: "Tệ" },
  { code: ":-bye", emoji: "👋", label: "Tạm biệt" },
  { code: ";-)", emoji: "😉", label: "Nháy mắt" },
  { code: ";-d", emoji: "😁", label: "Cười tươi" },
  { code: ":))", emoji: "🤣", label: "Cười lớn" },
  { code: "x-)", emoji: "😵", label: "Choáng" },
  { code: "8-)", emoji: "🤓", label: "Mọt sách" },
  { code: "b-)", emoji: "😎", label: "Ngầu" },
  { code: "$-)", emoji: "🤑", label: "Giàu" },
  { code: ";-/", emoji: "😕", label: "Bối rối" },
  { code: ":--|", emoji: "😐", label: "Bình thường" },
  { code: "--b", emoji: "😓", label: "Toát mồ hôi" },
  { code: ":((", emoji: "😢", label: "Rất buồn" },
  { code: "p-(", emoji: "🙁", label: "Mặt buồn" },
  { code: ":-<", emoji: "😞", label: "Thất vọng" },
  { code: "&-(", emoji: "😧", label: "Đau khổ" },
  { code: ">-|", emoji: "😠", label: "Bực" },
  { code: ":-o", emoji: "😲", label: "Bất ngờ" },
  { code: ";-s", emoji: "😳", label: "Ngượng" },
  { code: ";-a", emoji: "😨", label: "Sợ" },
  { code: ";-x", emoji: "🤐", label: "Im lặng" },
  { code: "|-)", emoji: "😪", label: "Buồn ngủ" },
  { code: ":wipe", emoji: "😅", label: "Lau mồ hôi" },
  { code: ":-dig", emoji: "🤔", label: "Suy nghĩ" },
  { code: ":-f", emoji: "🪑", label: "Ghế" },
  { code: ":-l", emoji: "🛋️", label: "Ghế trái" },
  { code: ":-r", emoji: "💺", label: "Ghế phải" },
  { code: "/-fade", emoji: "🥀", label: "Hoa héo" },
  { code: "/-li", emoji: "☀️", label: "Mặt trời" },
  { code: "/-bd", emoji: "🎁", label: "Sinh nhật" },
  { code: "/-beer", emoji: "🍺", label: "Bia" },
  { code: "/-bome", emoji: "💣", label: "Bom" },
  { code: "/-shit", emoji: "💩", label: "Phân" },
];

export const QUICK_REACTIONS = REACTIONS.slice(0, 6);

const BY_CODE = new Map(REACTIONS.map((r) => [r.code, r]));

export function isReactionCode(code: unknown): code is string {
  return typeof code === "string" && BY_CODE.has(code);
}

/** Emoji của một mã cảm xúc; mã lạ (Zalo thêm sau) thì hiện nguyên mã. */
export function reactionEmoji(code: string): string {
  return BY_CODE.get(code)?.emoji ?? code;
}

export function reactionLabel(code: string): string {
  return BY_CODE.get(code)?.label ?? code;
}

/**
 * Biểu tượng cảm xúc của Zalo: app Zalo gửi dưới dạng mã chữ (VD "/-strong" = 👍, ":)" = 🙂).
 * Đổi sang emoji để hiện đúng trong SaleKit (khung chat, danh sách hội thoại, thông báo).
 * Dùng chung cho server và web (web nhập file này khi build) — không phụ thuộc thư viện nào.
 */
const MAP: Record<string, string> = {
  // Nhóm "/-…"
  "/-heart": "❤️",
  "/-break": "💔",
  "/-strong": "👍",
  "/-weak": "👎",
  "/-ok": "👌",
  "/-v": "✌️",
  "/-thanks": "🙏",
  "/-punch": "👊",
  "/-share": "🤝",
  "/-no": "🙅",
  "/-bad": "👎",
  "/-loveu": "🥰",
  "/-showlove": "😘",
  "/-rose": "🌹",
  "/-fade": "🥀",
  "/-beer": "🍺",
  "/-coffee": "☕",
  "/-cake": "🎂",
  "/-bd": "🎁",
  "/-bome": "💣",
  "/-shit": "💩",
  "/-li": "☀️",
  "/-flag": "🚩",
  "/-bye": "👋",
  "/-sun": "☀️",
  "/-moon": "🌙",
  "/-gift": "🎁",
  "_()_": "🙏",
  // Mặt cười
  ":)": "🙂",
  ":-)": "🙂",
  ":))": "😆",
  ":)))": "🤣",
  ":d": "😃",
  ":-d": "😃",
  ";d": "😁",
  ";-d": "😁",
  ":(": "🙁",
  ":-(": "🙁",
  ":((": "😢",
  ":-((": "😭",
  ":'(": "😢",
  ":')": "🥲",
  ":p": "😛",
  ":-p": "😛",
  ";p": "😜",
  ":o": "😮",
  ":-o": "😮",
  ";)": "😉",
  ";-)": "😉",
  ":*": "😘",
  ":-*": "😘",
  ":x": "😍",
  "8-)": "😎",
  "b-)": "😎",
  ":$": "😳",
  ":>": "😏",
  ":|": "😐",
  ":-|": "😐",
  ":~": "🥺",
  ":z": "😴",
  "|-)": "😪",
  ":-h": "🤗",
  ":-bye": "👋",
  ":-dig": "🤔",
  ":wipe": "😓",
  ":handclap": "👏",
  "--b": "😓",
  ":!": "🤢",
  ";-s": "😖",
  ";-x": "🤐",
  ":-<": "😞",
  "x-)": "😵",
  "$-)": "🤑",
  ":3": "😊",
  "<3": "❤️",
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const KEYS = Object.keys(MAP).sort((a, b) => b.length - a.length);
/** Mã đứng riêng: đầu chuỗi hoặc sau khoảng trắng, theo sau là hết chuỗi, khoảng trắng hoặc dấu câu. */
const RE = new RegExp(`(^|\\s)(${KEYS.map(esc).join("|")})(?=$|\\s|[.,!?…])`, "giu");

export function zaloEmoji(text: string): string;
export function zaloEmoji(text: string | null | undefined): string | null | undefined;
export function zaloEmoji(text: string | null | undefined) {
  if (!text) return text;
  return text.replace(RE, (_m, pre: string, code: string) => pre + (MAP[code.toLowerCase()] ?? code));
}

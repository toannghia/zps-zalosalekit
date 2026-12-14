// Nét vẽ bộ icon ZPS (dùng chung cho web, PDF và video). Lưới glyph 24×24, khung hexagon 28×28.
export type NavIconName = "chat" | "vouchers" | "accounts" | "staff" | "keywords" | "care" | "groups" | "sla" | "bell" | "link" | "user" | "eyeOff" | "handover" | "question" | "hourglass" | "unlock" | "moon" | "units" | "sun" | "contacts" | "more" | "chevron" | "settings" | "ai" | "orders";

export const GLYPHS: Record<NavIconName, string[]> = {
  chat: ["M4 4.5h16a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5h-9L6 21.5v-4H4A1.5 1.5 0 0 1 2.5 16V6A1.5 1.5 0 0 1 4 4.5z", "M7.5 9.5h9", "M7.5 13h6"],
  vouchers: ["M3 6.5h18v3.5a2 2 0 0 0 0 4v3.5H3V14a2 2 0 0 0 0-4z", "M15 7v2", "M15 11v2", "M15 15v2"],
  accounts: ["M8 2.5h8A1.5 1.5 0 0 1 17.5 4v16a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 20V4A1.5 1.5 0 0 1 8 2.5z", "M10.5 18.5h3"],
  staff: ["M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z", "M2.5 20.5a6.5 6.5 0 0 1 13 0", "M16 4.3a3.5 3.5 0 0 1 0 6.4", "M18 14.2a6.5 6.5 0 0 1 3.5 6.3"],
  keywords: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M5.6 5.6l12.8 12.8"],
  care: ["M12 20s-7.5-4.6-7.5-10A4.2 4.2 0 0 1 12 7.6 4.2 4.2 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z", "M9 12.5h2l1-2 1.5 4 1-2h1.5"],
  groups: ["M12 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M6.5 21a5.5 5.5 0 0 1 11 0", "M5 12.5a2.3 2.3 0 1 0 0-4.6", "M19 12.5a2.3 2.3 0 1 1 0-4.6", "M1.5 19a4 4 0 0 1 3.5-4", "M22.5 19a4 4 0 0 0-3.5-4"],
  sla: ["M12 21.5a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "M12 9.5v4l2.5 2", "M9.5 2.5h5", "M12 2.5v3"],
  bell: ["M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z", "M10 21a2 2 0 0 0 4 0"],
  // Dùng cho tài liệu/video
  link: ["M10 14a4.5 4.5 0 0 0 6.4 0l3.2-3.2a4.5 4.5 0 0 0-6.4-6.4L11.6 6", "M14 10a4.5 4.5 0 0 0-6.4 0l-3.2 3.2a4.5 4.5 0 0 0 6.4 6.4l1.6-1.6"],
  user: ["M12 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M4.5 21a7.5 7.5 0 0 1 15 0"],
  eyeOff: ["M3 3l18 18", "M10.6 5.6A9.8 9.8 0 0 1 12 5.5c5.5 0 9 6.5 9 6.5a16 16 0 0 1-2.6 3.4", "M6.6 6.6C4.3 8.2 3 12 3 12s3.5 6.5 9 6.5a9 9 0 0 0 4.4-1.1", "M9.9 9.9a3 3 0 0 0 4.2 4.2"],
  handover: ["M4 8h14", "M14.5 4.5 18 8l-3.5 3.5", "M20 16H6", "M9.5 12.5 6 16l3.5 3.5"],
  question: ["M12 21.5a9.5 9.5 0 1 0 0-19 9.5 9.5 0 0 0 0 19z", "M9.3 9.2a2.8 2.8 0 0 1 5.4 1c0 1.9-2.7 2.5-2.7 4.3", "M12 17.6v.2"],
  hourglass: ["M6.5 2.5h11", "M6.5 21.5h11", "M7.5 2.5v3.2a4.5 4.5 0 0 0 1.8 3.6L12 12l2.7-2.7a4.5 4.5 0 0 0 1.8-3.6V2.5", "M7.5 21.5v-3.2a4.5 4.5 0 0 1 1.8-3.6L12 12l2.7 2.7a4.5 4.5 0 0 1 1.8 3.6v3.2"],
  unlock: ["M5.5 11h13a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1z", "M8 11V7.5a4 4 0 0 1 7.6-1.7", "M12 15v2"],
  moon: ["M20 14.5A8.5 8.5 0 1 1 9.5 4a6.8 6.8 0 0 0 10.5 10.5z"],
  // Đơn vị (Quản trị hệ thống): toà nhà nhiều chi nhánh
  units: ["M3.5 21h17", "M5 21V5.5A1.5 1.5 0 0 1 6.5 4h7A1.5 1.5 0 0 1 15 5.5V21", "M15 10h3a1.5 1.5 0 0 1 1.5 1.5V21", "M8 8h1.5", "M10.5 8H12", "M8 11.5h1.5", "M10.5 11.5H12", "M8 15h1.5", "M10.5 15H12", "M9 21v-2.5h2V21"],
  // Danh bạ: sổ có gáy + người
  ai: ["M6.5 9h11a2 2 0 0 1 2 2v6.5a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2z", "M12 9V5.5", "M10.5 4.5h3", "M9.5 13.5v1.5", "M14.5 13.5v1.5", "M2.5 13v2.5", "M21.5 13v2.5"],
  settings: ["M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0-1.1-2.7H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 2.7-1.1V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"],
  more: ["M5.5 3.5h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2z", "M15.5 3.5h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2z", "M5.5 13.5h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2z", "M15.5 13.5h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2z"],
  // Đơn hàng: bảng kẹp giấy có các dòng món
  orders: ["M8 4.5H6.5A1.5 1.5 0 0 0 5 6v14a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 20V6a1.5 1.5 0 0 0-1.5-1.5H16", "M9 3h6v3H9z", "M8.5 11h7", "M8.5 14.5h7", "M8.5 18h4"],
  chevron: ["M9.5 5.5 16 12l-6.5 6.5"],
  contacts: ["M6 2.5h12a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 20V4A1.5 1.5 0 0 1 6 2.5z", "M2.5 7h3M2.5 12h3M2.5 17h3", "M12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z", "M8 17a4 4 0 0 1 8 0"],
  sun: ["M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z", "M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"],
};

export const HEX = "M14 1.6 24.8 7.8v12.4L14 26.4 3.2 20.2V7.8z";

/** Chuỗi SVG (cho PDF/video, không cần React). */
export function iconSvg(name: NavIconName, size: number, o: { hex?: string; glyph?: string; fill?: string; stroke?: number } = {}): string {
  const glyph = o.glyph ?? "currentColor";
  const w = o.stroke ?? 1.6;
  const paths = GLYPHS[name].map((d) => `<path d="${d}" stroke-width="${w}" vector-effect="non-scaling-stroke"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" width="${size}" height="${size}" fill="none" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="${HEX}" stroke="${o.hex ?? glyph}" stroke-width="${w * 0.8}" fill="${o.fill ?? "none"}" vector-effect="non-scaling-stroke"/>` +
    `<g transform="translate(6.75 6.75) scale(0.6042)" stroke="${glyph}">${paths}</g></svg>`;
}

import { normalize } from "../routes/keywords.ts";

export const TEMPLATE_VARS = ["ten", "dich_vu", "so_ngay"] as const;

/** Điền biến {ten} {dich_vu} {so_ngay}. Thiếu biến thì trả null (không gửi nội dung lỗi cho khách). */
export function renderText(template: string, vars: Record<string, string>): string | null {
  let missing = false;
  const text = template.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = vars[k];
    if (v === undefined || v === "") {
      missing = true;
      return "";
    }
    return v;
  });
  return missing ? null : text.trim();
}

/** Chọn một biến thể nội dung (để tin không rập khuôn). */
export function pickVariant(variants: string[], random: () => number): string {
  return variants[Math.floor(random() * variants.length) % variants.length]!;
}

/** Tin khách gửi có phải lời từ chối nhận tin không (so khớp nguyên câu, không dấu). */
export function isOptOutMessage(text: string | null, keywords: string[]): boolean {
  if (!text) return false;
  const t = normalize(text).replace(/[.!?,;:~]+/g, "").trim();
  return keywords.some((k) => normalize(k) === t);
}

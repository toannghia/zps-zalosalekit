/** Thẻ phân loại hội thoại (như "Phân loại" của Zalo), dùng chung cho cả đội. Web dùng lại danh sách này. */
export const CONV_LABELS = [
  { code: "khach-hang", name: "Khách hàng", color: "#e5484d" },
  { code: "tiem-nang", name: "Tiềm năng", color: "#f76b15" },
  { code: "dang-tu-van", name: "Đang tư vấn", color: "#c99400" },
  { code: "da-chot", name: "Đã chốt", color: "#30a46c" },
  { code: "tra-loi-sau", name: "Trả lời sau", color: "#8e4ec6" },
  { code: "dong-nghiep", name: "Đồng nghiệp", color: "#0090ff" },
] as const;
export type ConvLabelCode = (typeof CONV_LABELS)[number]["code"];
export const isConvLabel = (v: unknown): v is ConvLabelCode => CONV_LABELS.some((l) => l.code === v);
/** Tắt thông báo "cho đến khi được mở lại". */
export const MUTE_FOREVER = 9_000_000_000_000_000;

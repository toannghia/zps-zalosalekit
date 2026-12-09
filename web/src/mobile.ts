import { useSyncExternalStore } from "react";

/** Bản điện thoại (bố cục như Zalo: tab dưới cùng, hội thoại mở toàn màn hình). */
export const MOBILE_QUERY = "(max-width: 760px)";
export const isMobile = () => typeof window !== "undefined" && matchMedia(MOBILE_QUERY).matches;

export function useMobile(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = matchMedia(MOBILE_QUERY);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    isMobile,
  );
}

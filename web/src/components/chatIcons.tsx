/** Biểu tượng nét cho thanh công cụ khung chat (đặt giống vị trí trên Zalo PC). */
const PATHS = {
  emoji: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M8.5 14.5c.9 1.2 2.1 1.8 3.5 1.8s2.6-.6 3.5-1.8", "M9 10h.01M15 10h.01"],
  image: ["M4 5h16v14H4z", "M4 16l4.5-4.5 3.5 3.5 2.5-2.5L20 18", "M15.5 9.5h.01"],
  attach: ["M20 11.5l-7.8 7.8a5 5 0 0 1-7.1-7.1l8.2-8.2a3.3 3.3 0 0 1 4.7 4.7l-8.2 8.2a1.7 1.7 0 0 1-2.4-2.4L15 6.9"],
  bolt: ["M13 2.5 5 13.5h6l-1 8 8-11h-6z"],
  search: ["M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z", "M20 20l-4-4"],
  panel: ["M4 5h16v14H4z", "M14.5 5v14"],
  like: ["M7.5 10.5V20H4.5v-9.5z", "M7.5 10.5 11 3.5c1.4 0 2.4 1.1 2.2 2.5L12.7 9h5.6a1.8 1.8 0 0 1 1.8 2.1l-1.3 7.2A2 2 0 0 1 16.8 20H7.5"],
  send: ["M4 12 20 4l-4 16-4-6.5z", "M12 13.5 20 4"],
  pin: ["M9 4h6l-1 5 3 3v1.5H7V12l3-3z", "M12 13.5V20"],
  copy: ["M9 9h11v11H9z", "M5 15H4V4h11v1"],
  close: ["M6 6l12 12M18 6 6 18"],
  file: ["M6 3h8l4 4v14H6z", "M14 3v4h4"],
  edit: ["M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z"],
} as const;
export type ToolIconName = keyof typeof PATHS;

export function ToolIcon({ name, size = 22 }: { name: ToolIconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

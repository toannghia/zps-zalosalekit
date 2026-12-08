// Bộ icon thanh menu theo nhận diện ZPS (Brand Book v1.2, mục 33):
// mỗi icon đặt trong khung hexagon mở (chỉ vẽ viền 6 cạnh, đỉnh nhọn hướng lên như logo),
// nét mảnh bo tròn, một màu (currentColor). Glyph vẽ trên lưới 24×24 rồi thu vào giữa hexagon.

import { GLYPHS, HEX, type NavIconName } from "./iconPaths.ts";

export type { NavIconName };

export function NavIcon({ name }: { name: NavIconName }) {
  return (
    <svg className="nav-icon" viewBox="0 0 28 28" width="30" height="30" aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <path className="hex" d={HEX} strokeWidth="1.3" />
      <g transform="translate(6.75 6.75) scale(0.6042)">
        {GLYPHS[name].map((d) => (
          <path key={d} d={d} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
        ))}
      </g>
    </svg>
  );
}

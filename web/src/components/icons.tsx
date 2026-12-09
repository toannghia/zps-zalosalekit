// Bộ icon thanh menu theo nhận diện ZPS (Brand Book v1.2, mục 33):
// mỗi icon đặt trong khung hexagon mở (chỉ vẽ viền 6 cạnh, đỉnh nhọn hướng lên như logo),
// nét mảnh bo tròn, một màu (currentColor). Glyph vẽ trên lưới 24×24 rồi thu vào giữa hexagon.

import { GLYPHS, HEX, type NavIconName } from "./iconPaths.ts";

export type { NavIconName };

/** Icon menu theo thiết kế mới (web/public/icon): bản thường và bản đang chọn. Mục chưa có thì dùng icon vẽ bên dưới. */
const NAV_IMAGES: Partial<Record<NavIconName, string>> = {
  chat: "tin-nhan",
  contacts: "danh-ba",
  vouchers: "ma-uu-dai",
  accounts: "so-zalo",
  staff: "nhan-vien-phan-quyen",
  keywords: "tu-khoa-cam",
  care: "cham-soc-tu-dong",
  sla: "phan-hoi-khach",
  bell: "thong-bao",
  moon: "che-do-toi",
  sun: "che-do-sang",
  settings: "cau-hinh",
};

export function NavIcon({ name }: { name: NavIconName }) {
  const img = NAV_IMAGES[name];
  if (img) {
    return (
      <span className="nav-icon nav-img" aria-hidden="true">
        <img className="ni-default" src={`/icon/default/${img}.svg`} alt="" draggable={false} />
        <img className="ni-selected" src={`/icon/selected/${img}.svg`} alt="" draggable={false} />
      </span>
    );
  }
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

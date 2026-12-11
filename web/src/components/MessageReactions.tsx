import { useEffect, useRef, useState } from "react";
import { QUICK_REACTIONS, REACTIONS, reactionEmoji, reactionLabel } from "../../../server/src/zalo/reactions.ts";
import type { MessageReaction } from "../api.ts";
import { ToolIcon } from "./chatIcons.tsx";

/** Cảm xúc gom theo loại: tổng số lần thả, loại nhiều nhất đứng trước (như huy hiệu cảm xúc của Zalo). */
export function summarize(rs: MessageReaction[]) {
  const by = new Map<string, number>();
  for (const r of rs) by.set(r.icon, (by.get(r.icon) ?? 0) + r.count);
  const icons = [...by].sort((a, b) => b[1] - a[1]).map(([icon]) => icon);
  return { icons, total: [...by.values()].reduce((a, b) => a + b, 0) };
}

const LONG_PRESS_MS = 450;
const HOVER_OPEN_MS = 350;
const HOVER_CLOSE_MS = 300;

/**
 * Thả cảm xúc như Zalo: nút 👍 ở góc bong bóng hiện khi rê chuột (điện thoại: nhấn giữ bong bóng),
 * rê vào nút hiện thanh 6 cảm xúc nhanh, nút "+" mở đủ bộ cảm xúc Zalo. Huy hiệu cạnh nút: các loại cảm xúc + tổng số;
 * bấm vào xem ai đã thả.
 *
 * Đặt bên trong bong bóng tin (nhấn giữ bắt trên bong bóng chứa nó). `onReact(icon)`: icon rỗng = gỡ cảm xúc của shop.
 */
export function MessageReactions({
  reactions,
  canReact,
  onReact,
}: {
  reactions: MessageReaction[];
  canReact: boolean;
  onReact: (icon: string) => Promise<void>;
}) {
  const [picker, setPicker] = useState<"off" | "quick" | "all">("off");
  const [who, setWho] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<number | null>(null);
  const { icons, total } = summarize(reactions);
  const mine = reactions.filter((r) => r.self).sort((a, b) => b.count - a.count);
  const myLast = [...reactions].filter((r) => r.self).at(-1)?.icon ?? null;

  const clearHover = () => {
    if (hoverTimer.current) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  };

  // Nhấn giữ bong bóng (điện thoại) → mở thanh cảm xúc
  useEffect(() => {
    const el = rootRef.current?.parentElement;
    if (!el || !canReact) return;
    let t: number | null = null;
    let fired = false;
    const cancel = () => {
      if (t) window.clearTimeout(t);
      t = null;
    };
    const start = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      fired = false;
      cancel();
      t = window.setTimeout(() => {
        fired = true;
        navigator.vibrate?.(15);
        setPicker("quick");
      }, LONG_PRESS_MS);
    };
    const end = (e: TouchEvent) => {
      cancel();
      if (fired) e.preventDefault(); // không mở ảnh / link sau khi nhấn giữ
    };
    const menu = (e: Event) => {
      if (fired) e.preventDefault();
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", cancel, { passive: true });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", cancel);
    el.addEventListener("contextmenu", menu);
    return () => {
      cancel();
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", cancel);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", cancel);
      el.removeEventListener("contextmenu", menu);
    };
  }, [canReact]);

  // Bấm ra ngoài / Esc → đóng
  useEffect(() => {
    if (picker === "off" && !who) return;
    const down = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setPicker("off");
        setWho(false);
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPicker("off");
        setWho(false);
      }
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [picker, who]);

  useEffect(() => clearHover, []);

  const react = async (icon: string) => {
    if (busy) return;
    setBusy(true);
    setPicker("off");
    try {
      await onReact(icon);
    } finally {
      setBusy(false);
    }
  };

  if (!canReact && total === 0) return null;

  // Chỉ mở bằng rê chuột thật (không phải chạm trên điện thoại)
  const hoverIn = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse" || !canReact) return;
    clearHover();
    if (picker === "off") hoverTimer.current = window.setTimeout(() => setPicker("quick"), HOVER_OPEN_MS);
  };
  const hoverOut = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    clearHover();
    if (picker === "quick") hoverTimer.current = window.setTimeout(() => setPicker("off"), HOVER_CLOSE_MS);
  };

  return (
    <div ref={rootRef} className={`react-bar ${total ? "has" : ""} ${picker !== "off" || who ? "open" : ""}`} onPointerEnter={hoverIn} onPointerLeave={hoverOut}>
      {total > 0 && (
        <button
          type="button"
          className="react-summary"
          onClick={() => {
            setPicker("off");
            setWho((w) => !w);
          }}
          title="Xem ai đã thả cảm xúc"
          aria-label={`${total} cảm xúc, xem chi tiết`}
        >
          {icons.slice(0, 3).map((i) => (
            <span key={i} className="react-emoji">
              {reactionEmoji(i)}
            </span>
          ))}
          <span className="react-count">{total}</span>
        </button>
      )}
      {canReact && (
        <button
          type="button"
          className={`react-btn ${myLast ? "mine" : ""}`}
          disabled={busy}
          onClick={() => {
            clearHover();
            // Bấm nhanh: thả 👍 (hoặc lại cảm xúc shop vừa thả) như Zalo
            void react(myLast ?? QUICK_REACTIONS[0]!.code);
          }}
          title={myLast ? `Thả thêm ${reactionLabel(myLast)}` : "Thích"}
          aria-label={myLast ? `Thả thêm ${reactionLabel(myLast)}` : "Thả cảm xúc Thích"}
        >
          {myLast ? <span className="react-emoji">{reactionEmoji(myLast)}</span> : <ToolIcon name="like" size={15} />}
        </button>
      )}

      {picker !== "off" && (
        <div className={`react-picker ${picker}`} role="menu" aria-label="Chọn cảm xúc" onPointerEnter={clearHover}>
          <div className="react-quick">
            {(picker === "all" ? REACTIONS : QUICK_REACTIONS).map((r) => (
              <button key={r.code} type="button" role="menuitem" className="react-pick" title={r.label} aria-label={r.label} onClick={() => void react(r.code)}>
                {r.emoji}
              </button>
            ))}
            {picker === "quick" && (
              <button type="button" className="react-more" title="Thêm cảm xúc" aria-label="Thêm cảm xúc" onClick={() => setPicker("all")}>
                +
              </button>
            )}
          </div>
          {mine.length > 0 && (
            <button type="button" className="react-remove" onClick={() => void react("")} title="Gỡ cảm xúc của shop khỏi tin này">
              <ToolIcon name="close" size={13} /> Gỡ cảm xúc của shop
            </button>
          )}
        </div>
      )}

      {who && total > 0 && (
        <div className="react-who" role="dialog" aria-label="Người đã thả cảm xúc">
          <div className="react-who-head">
            {icons.map((i) => (
              <span key={i}>
                {reactionEmoji(i)} {reactions.filter((r) => r.icon === i).reduce((a, r) => a + r.count, 0)}
              </span>
            ))}
          </div>
          <ul>
            {reactions.map((r, k) => (
              <li key={k}>
                <span className="react-who-name">{r.self ? `${r.name ?? "Shop"} (shop)` : (r.name ?? "Khách")}</span>
                <span>
                  {reactionEmoji(r.icon)}
                  {r.count > 1 && <small> ×{r.count}</small>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

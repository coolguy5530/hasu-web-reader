import { useState, type CSSProperties } from "react";
import { CAST_NAMES_EN, MEMBER_COLORS } from "../live/memberColors";
import { memberSymbolUrl } from "../live/memberSymbols";

/**
 * A member as the karaoke marks its singers: a circle in her colour with her symbol inside (the game's
 * `icon_charasymbol_<id>.webp`, which is itself the symbol on a circle of her colour, so it covers the plain circle
 * exactly once it loads). Maika and Aoi (9012, 9013) have no symbol in the game's data: their circle stays plain.
 * Anyone without a colour (a story NPC) gets a grey circle.
 *
 * `decorative` hides it from screen readers where her name is written beside it; otherwise its accessible name is
 * hers.
 */
export function MemberBadge({ characterId, size = 16, decorative = false, className = "", style }: {
  characterId: number;
  size?: number;
  decorative?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const [shown, setShown] = useState<"loading" | "ready" | "failed">("loading");
  const url = shown === "failed" ? null : memberSymbolUrl(characterId);
  const a11y = decorative ? { "aria-hidden": true } : { role: "img", "aria-label": CAST_NAMES_EN[characterId] ?? `#${characterId}` };
  return (
    <span
      {...a11y}
      className={`relative inline-block shrink-0 overflow-hidden rounded-full ${className}`}
      style={{ width: size, height: size, background: MEMBER_COLORS[characterId] ?? "#94a3b8", ...style }}
    >
      {url && (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          width={size}
          height={size}
          className={`absolute inset-0 h-full w-full ${shown === "ready" ? "" : "invisible"}`}
          onLoad={() => setShown("ready")}
          onError={() => setShown("failed")}
        />
      )}
    </span>
  );
}

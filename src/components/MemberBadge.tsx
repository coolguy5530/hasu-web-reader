import { useState, type CSSProperties } from "react";
import { CAST_NAMES_EN, MEMBER_COLORS } from "../live/memberColors";
import { memberSymbolUrl } from "../live/memberSymbols";

/** members outside the cast editor's list */
const OTHER_NAMES: Record<number, string> = { 1011: "Sachi" };

/**
 * A member as the karaoke marks its singers: a circle in her colour with her symbol inside (the game's
 * `icon_charasymbol_<id>.webp`, which is itself the symbol on a circle of her colour, so it covers the plain circle
 * exactly once it loads). Maika, Aoi, Sachi (as the cast's NPC, 9007) and Hiromi (9012, 9013, 9007, 9011) have no
 * symbol in the game's data: their circle stays plain. Sachi as a member (1011, the gacha's) has none either: her
 * member-profile portrait's face stands in (memberSymbols.ts FACE_CHARACTER_IDS).
 * Anyone without a colour (a story NPC) gets a grey circle.
 *
 * `decorative` hides it from screen readers where her name is written beside it; otherwise its accessible name is
 * hers. `src` replaces the symbol (the cast editor's official-site stand-ins for Maika and Aoi, CastEditor.tsx).
 */
export function MemberBadge({ characterId, size = 16, decorative = false, className = "", style, src }: {
  characterId: number;
  size?: number;
  decorative?: boolean;
  className?: string;
  style?: CSSProperties;
  src?: string;
}) {
  // load state per picture, so a badge handed another member starts over
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const symbol = src ?? memberSymbolUrl(characterId);
  const url = symbol && symbol !== failed ? symbol : null;
  const a11y = decorative ? { "aria-hidden": true } : { role: "img", "aria-label": CAST_NAMES_EN[characterId] ?? OTHER_NAMES[characterId] ?? `#${characterId}` };
  return (
    <span
      {...a11y}
      className={`relative inline-block shrink-0 overflow-hidden rounded-full ${className}`}
      style={{ width: size, height: size, background: MEMBER_COLORS[characterId] ?? "#94a3b8", ...style }}
    >
      {url && (
        <img
          key={url}
          src={url}
          alt=""
          // as memberSymbols.ts loads it for the karaoke canvas: one CORS-mode cache entry for both
          crossOrigin="anonymous"
          loading="lazy"
          decoding="async"
          width={size}
          height={size}
          className={`absolute inset-0 h-full w-full ${loaded === url ? "" : "invisible"}`}
          onLoad={() => setLoaded(url)}
          onError={() => setFailed(url)}
        />
      )}
    </span>
  );
}

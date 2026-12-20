import { assetUrl } from "../remoteAssets";
import { skillIcon } from "./cardDetail";

/** one AP digit in a mood's TMP sprite asset (spriteasset_card_view_num_card_ap_<mood>) */
const apDigit = (mood: number, d: string) => `/assets/gacha/skill/ap_${mood}_${d}.webp`;
/** the card's units (CardView is 290 wide) in the box's width, so it scales with any card size */
const cw = (n: number) => `${(n * 100) / 290}cqw`;

/**
 * CardView's top-left corner (CardView.Initialize: SetSpriteAssetText): the skill's AP cost in the card's mood's digits
 * (one glyph per digit, centred on (35.6, 34) of the 290 × 394 card) over its skill icon (64.9 × 64.2 at (−1.5, 63.3)).
 * The digits' size and spacing follow TextMeshPro's autosize in the 71.2 × 68.1 box (font size 54.3 for one digit,
 * 45.6 for two; each glyph 1.05 × that, 0.51 × that apart), worked out from TMP's layout rules rather than read off the game.
 * Goes inside the card's box (art and frame), over them.
 */
export function CardCorner({ sk, mood, ap }: { sk?: number; mood?: number; ap?: number }) {
  const digits = ap === undefined || !mood ? [] : String(ap).split("");
  const f = digits.length > 1 ? 45.6 : 54.3;
  const sq = 1.05 * f;
  const step = 0.51 * f;
  const x0 = 35.6 - (sq + step * (digits.length - 1)) / 2;
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0" style={{ containerType: "inline-size" }}>
      {sk !== undefined && <img src={assetUrl(skillIcon(sk))} alt="" loading="lazy" className="absolute" style={{ left: cw(-1.5), top: cw(63.3), width: cw(64.9), height: cw(64.2) }} />}
      {digits.map((d, i) => (
        <img key={i} src={assetUrl(apDigit(mood!, d))} alt="" loading="lazy" className="absolute" style={{ left: cw(x0 + i * step), top: cw(34 - sq / 2), width: cw(sq), height: cw(sq) }} />
      ))}
    </span>
  );
}

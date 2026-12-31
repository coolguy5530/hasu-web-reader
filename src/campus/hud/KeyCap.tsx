import { assetUrl } from "../../remoteAssets";

/**
 * The game's glossy square button (School Idol Stage's ui_sukusute_btn_02_blue, 60 × 72, served with the gacha's UI
 * sprites in gacha/ui/; the gacha's own `sliced` helper would bring the card viewer along), its nine-slice border as 5.1.0's Sprite has it: 28 left and right, 28 top, 40 bottom (the darker
 * base under its raised face).
 */
const CAP = "/assets/gacha/ui/ui_sukusute_btn_02_blue.webp";
const SLICE = { top: 28, right: 28, bottom: 40, left: 28, height: 72 };
/** The key's ink (HudKit.Blue). */
const INK = "#0084ff";

/**
 * A key cap before a button's words (HudKit.KeyCap; the user, 2026-12-25: "Glyph-first across the campus"). The game is
 * played by touch and has no key prompts, so a key is drawn on its button, in Rodin EB in the game (Noto Sans JP 800
 * stands in, as on School Idol Stage's screens: docs/data-not-from-the-dump.md). `height` in CSS px. Left out on touch
 * screens, which have no keys to press: the caller doesn't draw it there.
 */
export function KeyCap({ k, height }: { k: string; height: number }) {
  const s = height / SLICE.height;
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center leading-none"
      style={{
        height,
        minWidth: height,
        // the key inside the button's inner ring, on its raised face (its top 59 of 72 px)
        padding: `0 ${height * 0.36}px ${height * 0.16}px`,
        border: "0 solid transparent",
        // (its link on each draw: a direct one once the signatures are in)
        borderImageSource: `url("${assetUrl(CAP)}")`,
        borderImageSlice: `${SLICE.top} ${SLICE.right} ${SLICE.bottom} ${SLICE.left} fill`,
        borderImageWidth: `${SLICE.top * s}px ${SLICE.right * s}px ${SLICE.bottom * s}px ${SLICE.left * s}px`,
        fontFamily: "'Noto Sans JP', sans-serif",
        fontWeight: 800,
        fontSize: height * 0.38,
        color: INK,
      }}
    >
      {k}
    </span>
  );
}

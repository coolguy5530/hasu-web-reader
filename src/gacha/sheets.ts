import type { CSSProperties } from "react";
import { assetUrl } from "../remoteAssets";

/**
 * The result screen's small sprites drawn from sheets, a few files a pull instead of one per sprite (#156, 2026-12-20;
 * scripts/export_gacha_art.py `apsheet`, `giftsheet`). Each is a CSS background over the box the sprite fills, at its
 * place in the sheet, so it scales with the box as the single file did.
 */

/** each mood's AP digits as the game keeps them: spriteasset_card_view_num_card_ap_<mood>, 480 × 48, digit d at x = 48 d */
export const apSheet = (mood: number) => `/assets/gacha/skill/ap_${mood}.webp`;
/** the gift bonus's rarity frames (256 × 256 along the top) and rank badges (140 × 104 under them), 4 px apart, 1036 × 364 */
export const GIFT_SHEET = "/assets/gacha/item/gift_sheet.webp";

/** the sprite at (x, y), w × h, of a sheetW × sheetH sheet, stretched over its box */
function fromSheet(url: string, sheetW: number, sheetH: number, x: number, y: number, w: number, h: number): CSSProperties {
  const pos = (at: number, size: number, sheet: number) => (sheet === size ? 0 : (at / (sheet - size)) * 100);
  return {
    backgroundImage: `url("${assetUrl(url)}")`,
    backgroundSize: `${(sheetW / w) * 100}% ${(sheetH / h) * 100}%`,
    backgroundPosition: `${pos(x, w, sheetW)}% ${pos(y, h, sheetH)}%`,
    backgroundRepeat: "no-repeat",
  };
}

/** one AP digit (num_card_ap_<mood>_<d>) */
export const apDigit = (mood: number, d: string) => fromSheet(apSheet(mood), 480, 48, 48 * Number(d), 0, 48, 48);
/** an item rarity's frame (icon_itemframe_item_<r>, 1–4) */
export const giftFrame = (rarity: number) => fromSheet(GIFT_SHEET, 1036, 364, 260 * (rarity - 1), 0, 256, 256);
/** a rank's badge (ui_gacha_icon_giftbonus_<g>, 1等–6等) */
export const giftGrade = (rank: number) => fromSheet(GIFT_SHEET, 1036, 364, 144 * (rank - 1), 260, 140, 104);

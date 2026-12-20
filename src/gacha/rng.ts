import type { GachaDetail, GachaTier } from "./catalog";

/**
 * Drawing cards at the game's odds (#156, docs/gacha.md). The server drew them in the game; what it drew with is in
 * the rates it showed (`GetGachaDetailResponse`): each card's odds in 1/10,000,000, per slot of a purchase (cards 1–9
 * and the 10th of a 10-pull). A single pull is card 1.
 *
 * `random` is injectable for the tests (src/gacha/rng.test.mjs); the page uses crypto.getRandomValues.
 */

export const ODDS_TOTAL = 10_000_000;

export type Random = () => number;

/** An integer in [0, n) from crypto.getRandomValues, without modulo bias (rejection sampling). */
export function cryptoInt(n: number): number {
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}

export type IntSource = (n: number) => number;

/** The tier a card slot (1-based) draws from. */
export function tierFor(detail: GachaDetail, slot: number): GachaTier {
  const t = detail.tiers.find((x) => x.min <= slot && slot <= x.max) ?? detail.tiers[0];
  return t;
}

/** One card from a tier: a number in [0, 10⁷) walked through the cards' cumulative odds. */
export function drawCard(tier: GachaTier, int: IntSource = cryptoInt): number {
  let r = int(ODDS_TOTAL);
  for (const [series, odds] of tier.cards) {
    if (r < odds) return series;
    r -= odds;
  }
  // the build checks every tier adds up to 10⁷, so this isn't reached
  return tier.cards[tier.cards.length - 1][0];
}

/** A gift bonus item: [name, quantity, rank (1等–6等), item id, item rarity]; saves from before 2026-12-19 hold only the first two */
export type GiftItem = [string, number, number?, number?, number?];

/** One gift bonus draw (the game drew one per card on a gift bonus gacha); null where the odds leave nothing. */
export function drawItem(tier: GachaTier, int: IntSource = cryptoInt): GiftItem | null {
  if (!tier.items.length) return null;
  let r = int(ODDS_TOTAL);
  for (const [name, quantity, odds, rank, id, rarity] of tier.items) {
    if (r < odds) return [name, quantity, rank, id, rarity];
    r -= odds;
  }
  return null;
}

export interface Drawn {
  series: number;
  /** the slot it was drawn for (1–10) */
  slot: number;
  item: GiftItem | null;
}

/** A purchase of `count` cards: card i is slot i. */
/** One card among the tier's cards that `keep` accepts, at their own odds relative to each other; null if none. */
export function drawCardWhere(tier: GachaTier, keep: (series: number) => boolean, int: IntSource = cryptoInt): number | null {
  const cards = tier.cards.filter(([series]) => keep(series));
  const total = cards.reduce((a, [, odds]) => a + odds, 0);
  if (!total) return null;
  let r = int(total);
  for (const [series, odds] of cards) {
    if (r < odds) return series;
    r -= odds;
  }
  return cards[cards.length - 1][0];
}

/**
 * A purchase of `count` cards: card i is slot i. `guarantee` (the simulator's own mode, not the game's): when none of
 * the cards is one it accepts (UR, BR or LR), the last card is drawn again among those of its slot, at their own odds.
 */
export function drawPurchase(detail: GachaDetail, count: number, gift: boolean, int: IntSource = cryptoInt, guarantee?: (series: number) => boolean): Drawn[] {
  const out: Drawn[] = [];
  for (let slot = 1; slot <= count; slot++) {
    const tier = tierFor(detail, slot);
    out.push({ series: drawCard(tier, int), slot, item: gift ? drawItem(tier, int) : null });
  }
  if (guarantee && out.length && !out.some((d) => guarantee(d.series))) {
    const last = out[out.length - 1];
    const series = drawCardWhere(tierFor(detail, last.slot), guarantee, int);
    if (series !== null) last.series = series;
  }
  return out;
}

/** The rarity groups the pull animation plays (GetCardAnimationSceneController.SetGroupTrackMute): R, SR, UR. */
export type AnimRarity = "R" | "SR" | "UR";

export function animGroup(rarity: string): AnimRarity | "DR" | "LR" {
  if (rarity === "R" || rarity === "mR") return "R";
  if (rarity === "SR" || rarity === "mSR") return "SR";
  if (rarity === "DR" || rarity === "LR") return rarity;
  return "UR"; // UR, BR, mUR, mBR
}

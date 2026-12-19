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

/** One gift bonus draw (the game drew one per card on a gift bonus gacha); null where the odds leave nothing. */
export function drawItem(tier: GachaTier, int: IntSource = cryptoInt): [string, number] | null {
  if (!tier.items.length) return null;
  let r = int(ODDS_TOTAL);
  for (const [name, quantity, odds] of tier.items) {
    if (r < odds) return [name, quantity];
    r -= odds;
  }
  return null;
}

export interface Drawn {
  series: number;
  /** the slot it was drawn for (1–10) */
  slot: number;
  item: [string, number] | null;
}

/** A purchase of `count` cards: card i is slot i. */
export function drawPurchase(detail: GachaDetail, count: number, gift: boolean, int: IntSource = cryptoInt): Drawn[] {
  const out: Drawn[] = [];
  for (let slot = 1; slot <= count; slot++) {
    const tier = tierFor(detail, slot);
    out.push({ series: drawCard(tier, int), slot, item: gift ? drawItem(tier, int) : null });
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

/**
 * The rarity a card first shows as (GetCardAnimationSceneController.GetRandomAnimRarity, 0x4BE1F14,
 * Random.Range(0, 100)): a UR shows as UR 60%, SR 30%, R 10%; an SR as SR 80%, R 20%; then it ranks up to what it is.
 */
export function shownRarity(group: AnimRarity | "DR" | "LR", int: IntSource = cryptoInt): AnimRarity | "DR" | "LR" {
  const r = int(100);
  if (group === "UR") return r < 60 ? "UR" : r < 90 ? "SR" : "R";
  if (group === "SR") return r < 80 ? "SR" : "R";
  return group;
}

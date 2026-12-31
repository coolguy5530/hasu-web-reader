/**
 * The minigames' numbers: their seeded random numbers, and C#'s rounding.
 *
 * What the Unity walk's rounds took from `System.Random(seed)` (Next(n), NextDouble) comes from mulberry32 instead.
 * System.Random's sequence doesn't replay in TypeScript, so a seed gives other orders, boxes and fish than the Unity
 * walk's: the tests' seeded cases were redone for it (rules.test.mjs).
 */
export class SeededRandom {
  private a: number;

  constructor(seed: number) {
    this.a = seed >>> 0;
  }

  /** A number in [0, 1). */
  nextDouble(): number {
    this.a = (this.a + 0x6d2b79f5) >>> 0;
    let t = this.a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** An integer in [0, n). */
  next(n: number): number {
    return Math.floor(this.nextDouble() * n);
  }
}

/** A seed from the clock, for a round nobody asked to replay (the Unity walk's Environment.TickCount). */
export const clockSeed = () => (Date.now() ^ Math.floor(performance.now() * 1000)) >>> 0;

export const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

/**
 * C#'s Math.Round: to the nearest whole number, a half to the even one (a rare fish at combo 4 is 450 × 1.45 = 652.5,
 * 652 in Unity; Math.round would give 653).
 */
export function roundHalfEven(x: number): number {
  const r = Math.round(x);
  return r - x === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

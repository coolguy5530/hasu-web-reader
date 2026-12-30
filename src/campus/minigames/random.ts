/**
 * The minigames' seeded random numbers: what the Unity walk's rounds took from `System.Random(seed)` (Next(n), NextDouble),
 * from mulberry32 instead. System.Random's sequence doesn't replay in TypeScript, so a seed gives other orders, boxes and
 * fish than the Unity walk's: the tests' seeded cases were redone for it (rules.test.mjs).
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

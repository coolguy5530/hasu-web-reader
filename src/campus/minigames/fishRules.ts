import { SeededRandom, clamp, roundHalfEven } from "./numbers.ts";

/**
 * Fishing at 蓮ノ湖's pier (hasu-campus M10c, #39), a port of the Unity walk's FishRules.cs: the rules, with nothing of
 * the page in them (rules.test.mjs checks the numbers). Borrowed (docs/data-not-from-the-dump.md, the user's OK
 * 2026-12-25) from masafykun/sea-fishing (MIT: FishingGameManager.cs: the bite window, the line's tension kept in a
 * drifting safe zone, snapping and slack, the catch's progress, the combo and the difficulty) and Animal Crossing
 * (Nookipedia, "Catching fish": one to four nibbles, then the bite). Written from those rules, not ported code. The Unity
 * walk's: no cast (the story's rods come with their line out), three kinds of fish (common, uncommon, rare: their
 * difficulty, pull and points), the fish's tug scaled as below, a session of 120 s, and the ranks.
 */

export const SESSION = 120;
/** The wait for a bite (s), shorter as the difficulty rises (to 78% at level 15). */
export const MIN_WAIT = 1.8, MAX_WAIT = 5.2;
export const waitScale = (level: number) => 1 - (0.22 * Math.min(level, 15)) / 15;
/** How long a bite waits for the press (s): 1.36, less for a higher level and a harder fish, down to 0.55. */
export const biteWindow = (level: number, fishDiff: number) =>
  Math.max(0.55, Math.min(1.36, 1.36 - (level - 1) * 0.045 - fishDiff * 0.025));
/** The line snaps at this tension; below this it's slack. */
export const SNAP = 0.97, SLACK = 0.04;

export interface Fish {
  name: string;
  diff: number;
  strength: number;
  points: number;
}

/** The Unity walk's: the kinds of fish, how often they come (of 100), and what they're worth. */
export const KINDS: readonly { fish: Fish; weight: number }[] = [
  { fish: { name: "Common", diff: 0, strength: 1, points: 120 }, weight: 60 },
  { fish: { name: "Uncommon", diff: 2, strength: 1.5, points: 260 }, weight: 30 },
  { fish: { name: "Rare", diff: 4, strength: 2, points: 450 }, weight: 10 },
];

/** The level: 1, a step for every 3 fish caught and every 1800 points, to 15. */
export const level = (caught: number, score: number) =>
  Math.max(1, Math.min(15, 1 + Math.trunc(caught / 3) + Math.trunc(score / 1800)));

/** The safe zone's middle and width at t s into the fight. */
export const safeCentre = (t: number, level: number, fishDiff: number) =>
  clamp(0.53 + Math.sin(t * (0.55 + level * 0.055)) * 0.08 + Math.sin(t * 1.73 + fishDiff) * 0.025, 0.26, 0.74);
export const safeWidth = (level: number, f: Fish) =>
  clamp(0.34 - level * 0.012 - f.diff * 0.01 - (f.strength - 1) * 0.02, 0.12, 0.32);

/** How fast the tension rises while held and falls while not (per s). */
export const rise = (level: number, f: Fish) => 0.32 + f.strength * 0.05 + level * 0.012;
export const fall = (level: number) => 0.24 + level * 0.011;
/** The fish's tug on the tension (per s) at t: a slow wander and a swing (the Unity walk's: by 0.6 + 0.04 a level, and its pull). */
export const tug = (t: number, level: number, f: Fish) =>
  ((noise(t * 0.9, f.diff * 0.37) - 0.5) * 0.24 + Math.sin(t * (1.35 + f.diff * 0.21)) * 0.12) * (0.6 + 0.04 * level) * f.strength;
/** The catch's progress a second, by the fish and the level. */
export const catchRate = (level: number, f: Fish) => clamp(0.32 - f.strength * 0.028 - level * 0.008, 0.1, 0.3);
/** The escape meter's rise while the line is slack, and its fall otherwise (per s). */
export const escapeRise = (level: number) => 0.36 + level * 0.035;
export const ESCAPE_FALL = 0.55;
/** The combo's multiplier: 15% more for each catch in a row after the first, to 12 of them (2.8 times). */
export const combo = (combo: number) => 1 + Math.min(Math.max(combo - 1, 0), 12) * 0.15;

export const rank = (score: number) => (score >= 2500 ? "S" : score >= 1600 ? "A" : score >= 900 ? "B" : "C");

/** Smooth value noise, 0-1 (the Unity walk's stand-in for Unity's Perlin noise; the same numbers here). */
export function noise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** The C# hash's unchecked int and uint arithmetic, in 32 bits. */
function hash(x: number, y: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

export type FishPhase = "Waiting" | "Bite" | "Fight" | "Landing" | "Lost" | "Result";
export type FishLoss = "None" | "Scared" | "Late" | "Snapped" | "Escaped";
const LOST_TIME = 1.2;

/**
 * A session at the pier, step by step (the place plays it with the story's motions; tests play it directly): she waits
 * with her rod out while a fish nibbles, presses when it bites, then holds and lets go of Space to keep the line's
 * tension in the safe zone until it's landed; landing it takes as long as the story's motions do (given).
 */
export class FishRound {
  phase: FishPhase = "Waiting";
  phaseTime = 0;
  timeLeft = SESSION;
  fish: Fish = KINDS[0].fish;
  /** In the fight: the tension, the safe zone, the catch's progress and the escape meter (all 0-1). */
  tension = 0;
  safeCentre = 0;
  safeWidth = 0;
  progress = 0;
  escape = 0;
  /** The nibbles to come before the bite, and how many have come (the view's cue for each). */
  nibbles = 0;
  nibbled = 0;
  biteWindow = 0;
  score = 0;
  caught = 0;
  combo = 0;
  lastPoints = 0;
  lastLoss: FishLoss = "None";
  /** Counts up each time a fish is landed or lost (the view's cue). */
  ended = 0;

  private landTime: number;
  private random: SeededRandom;
  private wait = 0;
  private nibbleEvery = 0;

  constructor(landTime: number, seed: number) {
    this.landTime = landTime;
    this.random = new SeededRandom(seed);
    this.nextFish();
  }

  get level() {
    return level(this.caught, this.score);
  }

  private between(a: number, b: number) {
    return a + this.random.nextDouble() * (b - a);
  }

  private nextFish() {
    const roll = this.random.next(100);
    let sum = 0;
    this.fish = KINDS[0].fish;
    for (const { fish, weight } of KINDS) {
      sum += weight;
      if (roll < sum) {
        this.fish = fish;
        break;
      }
    }
    this.wait = this.between(MIN_WAIT, MAX_WAIT) * waitScale(this.level);
    this.nibbles = 1 + this.random.next(4);
    this.nibbleEvery = this.wait / (this.nibbles + 1);
    this.nibbled = 0;
    this.to("Waiting");
  }

  private to(p: FishPhase) {
    this.phase = p;
    this.phaseTime = 0;
  }

  /** One step: dt (s), whether Space is held and was just pressed. */
  update(dt: number, held: boolean, pressed: boolean) {
    if (this.phase === "Result") return;
    this.phaseTime += dt;
    if (this.phase !== "Landing") this.timeLeft = Math.max(0, this.timeLeft - dt);
    switch (this.phase) {
      case "Waiting":
        if (pressed) {
          this.lose("Scared");
          break;
        }
        while (this.nibbled < this.nibbles && this.phaseTime >= this.nibbleEvery * (this.nibbled + 1)) this.nibbled++;
        if (this.phaseTime >= this.wait) {
          this.biteWindow = biteWindow(this.level, this.fish.diff);
          this.to("Bite");
        }
        break;
      case "Bite":
        if (pressed) {
          this.tension = 0.45;
          this.progress = this.escape = 0;
          this.to("Fight");
        } else if (this.phaseTime >= this.biteWindow) this.lose("Late");
        break;
      case "Fight":
        this.fight(dt, held);
        break;
      case "Landing":
        if (this.phaseTime >= this.landTime) this.nextOrEnd();
        break;
      case "Lost":
        if (this.phaseTime >= LOST_TIME) this.nextOrEnd();
        break;
    }
    // (the step may have changed the phase: TypeScript narrows it past the return above)
    const now = this.phase as FishPhase;
    if (this.timeLeft <= 0 && now !== "Landing" && now !== "Result") this.to("Result");
  }

  private fight(dt: number, held: boolean) {
    const lv = this.level, f = this.fish;
    this.safeCentre = safeCentre(this.phaseTime, lv, f.diff);
    this.safeWidth = safeWidth(lv, f);
    this.tension += (held ? rise(lv, f) : -fall(lv)) * dt + tug(this.phaseTime, lv, f) * dt;
    this.tension = clamp(this.tension, 0, 1);
    if (this.tension >= SNAP) {
      this.lose("Snapped");
      return;
    }
    this.escape = this.tension <= SLACK ? this.escape + escapeRise(lv) * dt : Math.max(0, this.escape - ESCAPE_FALL * dt);
    if (this.escape >= 1) {
      this.lose("Escaped");
      return;
    }
    const inZone = Math.abs(this.tension - this.safeCentre) <= this.safeWidth / 2;
    const rate = catchRate(lv, f);
    this.progress = Math.max(0, this.progress + (held ? (inZone ? rate : 0.25 * rate) : -0.08 * rate) * dt);
    if (this.progress >= 1) {
      this.progress = 1;
      this.combo++;
      this.caught++;
      this.lastPoints = roundHalfEven(f.points * combo(this.combo));
      this.score += this.lastPoints;
      this.lastLoss = "None";
      this.ended++;
      this.to("Landing");
    }
  }

  private lose(why: FishLoss) {
    this.combo = 0;
    this.lastPoints = 0;
    this.lastLoss = why;
    this.ended++;
    this.to("Lost");
  }

  private nextOrEnd() {
    if (this.timeLeft <= 0) this.to("Result");
    else this.nextFish();
  }
}

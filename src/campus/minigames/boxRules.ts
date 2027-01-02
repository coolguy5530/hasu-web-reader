import { SeededRandom, roundHalfEven } from "./numbers.ts";

/**
 * Carrying boxes into Kaho's room (hasu-campus M10b, #38), a port of the Unity walk's BoxRules.cs: the rules, with
 * nothing of the page in them (rules.test.mjs checks the numbers). Borrowed (docs/data-not-from-the-dump.md, the user's
 * OK 2026-12-25) from oli-broughton/open-stack-game (MIT: Stack.cs, BlockConfig.asset, DifficultyConfig.asset): a marker
 * sweeps over the stack and one press sets the box down where it is; within 7.5% of the box's width is a perfect
 * placement, and a run of perfect ones is rewarded. Written from those rules, not ported code. The Unity walk's: rigid
 * boxes that make the stack wobble instead of being cut, three lives, two stacks (single boxes left, double boxes right),
 * fifteen boxes a round, and she stays where she stands (the story has no walk while carrying).
 */

/** A round: this many boxes, this many lives. */
export const BOXES = 15, LIVES = 3;
/** The marker's sweep there and back (s): 1.25 at first (BlockPingPongLoopTime), 0.04 less a box, down to 0.65. */
export const sweep = (placed: number, doubled: boolean) => Math.max(0.65, 1.25 - 0.04 * placed) / (doubled ? 1.15 : 1);
/** How far the marker swings either side of the stack's middle (a share of the box's width). */
export const SWING = 0.75;

/** Where the marker is (a share of the box's width, ±SWING) t s into its sweep. */
export function markerAt(t: number, sweep: number): number {
  const phase = t / sweep - Math.floor(t / sweep);
  return SWING * (1 - 4 * Math.abs(phase - 0.5));
}

export type BoxGrade = "Perfect" | "Good" | "Miss" | "Collapse" | "WrongStack";

/** A placement's grade by how far off the middle it is (a share of the box's width). */
export const judge = (offset: number): BoxGrade =>
  Math.abs(offset) <= 0.075 ? "Perfect" : Math.abs(offset) <= 0.45 ? "Good" : "Miss";

/** The wobble a good (not perfect) placement adds to its stack, in percent: 40 a box's width off, half again for a double. */
export const wobble = (offset: number, doubled: boolean) => Math.abs(offset) * 40 * (doubled ? 1.5 : 1);

/** A box's points: 150 perfect, 100 good, half again for a double. */
export const points = (g: BoxGrade, doubled: boolean) =>
  roundHalfEven((g === "Perfect" ? 150 : g === "Good" ? 100 : 0) * (doubled ? 1.5 : 1));

/** The bonus for getting every box onto a stack. */
export const CLEAR_BONUS = 200;

export const rank = (score: number) => (score >= 2400 ? "S" : score >= 1800 ? "A" : score >= 1200 ? "B" : "C");

export type BoxPhase = "Ready" | "Lifting" | "Aiming" | "Placing" | "Result";

/**
 * A round of boxes, step by step (the place plays it with the story's motions; tests play it directly): she lifts the
 * next box (Space), holds it while the marker sweeps over the stack she faces (A/D picks the single or the double stack),
 * and sets it down (Space). The lift and the setting down take as long as the motions do (given here). A stack that
 * reaches its capacity (the room's height, given here) is carried further in and a fresh one starts in its place, its
 * wobble gone (the Unity walk's: the user, 2026-12-25).
 */
export class BoxRound {
  phase: BoxPhase = "Ready";
  phaseTime = 0;
  /** Which box this is (0-based), and whether it's a double. */
  boxIndex = 0;
  doubled: boolean;
  /** The stack she faces: 0 the singles' (left), 1 the doubles' (right). */
  stack = 0;
  /** The marker now, and where the box went (shares of its width). */
  marker = 0;
  placedAt = 0;
  lives = LIVES;
  score = 0;
  perfectRun = 0;
  perfects = 0;
  goods = 0;
  /** Each stack's boxes and wobble (percent), the boxes on stacks in all, and the stacks carried in. */
  readonly height = [0, 0];
  placed = 0;
  carried = 0;
  readonly wobble = [0, 0];
  lastGrade: BoxGrade | null = null;
  lastPoints = 0;
  /** The stack the last box went to (or fell from). */
  lastStack = 0;
  /** Counts up each time a box is graded (the view's cue to show it). */
  graded = 0;
  cleared = false;
  /** How long she's aimed this box (s): where the marker will be is markerAt(aimClock, sweep). */
  aimClock = 0;

  private liftTime: number;
  private placeTime: number;
  private capacity: [number, number];
  private random: SeededRandom;

  constructor(liftTime: number, placeTime: number, seed: number, singles = Infinity, doubles = Infinity) {
    this.liftTime = liftTime;
    this.placeTime = placeTime;
    this.capacity = [singles, doubles];
    this.random = new SeededRandom(seed);
    this.doubled = this.random.next(2) === 1;
  }

  /** The marker's sweep for this box. */
  get sweep() {
    return sweep(this.placed, this.doubled);
  }

  private to(p: BoxPhase) {
    this.phase = p;
    this.phaseTime = 0;
  }

  /** One step: dt (s), whether Space was just pressed, and a turn to the other stack (-1, 0, +1: A/D). */
  update(dt: number, pressed: boolean, turn: number) {
    if (this.phase === "Result") return;
    this.phaseTime += dt;
    switch (this.phase) {
      case "Ready":
        if (pressed) this.to("Lifting");
        break;
      case "Lifting":
        if (this.phaseTime >= this.liftTime) {
          this.aimClock = 0;
          this.to("Aiming");
        }
        break;
      case "Aiming":
        if (turn !== 0) this.stack = turn > 0 ? 1 : 0;
        this.aimClock += dt;
        this.marker = markerAt(this.aimClock, this.sweep);
        if (pressed) {
          this.placedAt = this.marker;
          this.to("Placing");
        }
        break;
      case "Placing":
        if (this.phaseTime >= this.placeTime) this.grade();
        break;
    }
  }

  private grade() {
    const s = this.stack;
    let g: BoxGrade = s !== (this.doubled ? 1 : 0) ? "WrongStack" : judge(this.placedAt);
    if (g === "Good") {
      this.wobble[s] += wobble(this.placedAt, this.doubled);
      if (this.wobble[s] >= 100) g = "Collapse";
    }
    if (g === "Perfect") {
      this.perfectRun++;
      this.perfects++;
      // (open-stack-game regrows the block at 4 and 8 perfect in a row; a rigid box steadies its stack instead)
      if (this.perfectRun === 4 || this.perfectRun === 8) this.wobble[s] = Math.max(0, this.wobble[s] - 25);
    } else this.perfectRun = 0;
    if (g === "Good") this.goods++;
    if (g === "Perfect" || g === "Good") {
      this.height[s]++;
      this.placed++;
      if (this.height[s] >= this.capacity[s]) {
        // (full to the ceiling: carried further in, and a fresh stack begins)
        this.height[s] = 0;
        this.wobble[s] = 0;
        this.carried++;
      }
    } else {
      this.lives--;
      // (a toppled stack loses its top and settles at 30%; a miss or the wrong stack leaves it as shaky as it was, and
      // at least 30%: open-stack-game's reset, which mustn't make a miss a way to steady a stack)
      this.wobble[s] = g === "Collapse" ? 30 : Math.max(this.wobble[s], 30);
    }
    this.lastPoints = points(g, this.doubled);
    this.score += this.lastPoints;
    this.lastGrade = g;
    this.lastStack = s;
    this.graded++;
    this.boxIndex++;
    if (this.lives <= 0 || this.boxIndex >= BOXES) {
      this.cleared = this.lives > 0 && this.placed === BOXES;
      if (this.cleared) this.score += CLEAR_BONUS;
      this.to("Result");
      return;
    }
    this.doubled = this.random.next(2) === 1;
    this.to("Ready");
  }
}

/**
 * The campus walk's gaits (the Unity walk's CampusMember): story motions' own loops (@l) that walk and run in place and
 * close without a seam: 歩く (mot_00_40420, Kaho's in 105-ep12-part13) and 走る (mot_00_01280). 5.1.0's code has no
 * looping 3D walk of its own (its only "Walk" is the grade live's 2D Spine track). Until 2026-12-30 the browser cut one
 * stride out of the walk-out and run-out motions' @a (mot_00_40004, mot_00_40002), whose ends didn't quite meet; the
 * Unity walk moved to these loops on 2026-12-23, when its run's seam jumped by 9 times a normal step.
 *
 * The story's clips carry their travel in the body's pose, so each stride is sampled once on her own body
 * (measureStride): its hips' sway round her (less their straight line from the stride's start to its end), the speed it
 * carries her at (the hips' travel forward and how fast her planted foot slides back), and its gait cycles (the left
 * foot passing the right), by which the walk and the run keep in step.
 */
export interface GaitSpec {
  /** The story motion and its clip (the whole clip is the stride). */
  motion: string;
  clip: string;
}

/** 歩く (walk), Kaho's in 105-ep12-part13: a walk in place. */
export const WALK: GaitSpec = { motion: "mot_00_40420", clip: "m_00_40420@l" };
/** 走る (run): a run in place. */
export const RUN: GaitSpec = { motion: "mot_00_01280", clip: "m_00_01280@l" };

/** A point in her body's space (x across, y up, z forward: the way she faces), m. */
export type Point = [number, number, number];

/** A stride, sampled (CampusMember.Gait). */
export interface Stride {
  /** Its length (s). */
  length: number;
  /** The hips' sway across and forward at even shares of the stride (x, z pairs; the first is 0, 0). */
  sway: Float32Array;
  /** How fast it carries her (m/s): the hips' travel forward over it and her planted foot's slide back. */
  speed: number;
  /** Its gait cycles (the left foot passing the right going forward), and where the first begins (a share of it). */
  cycles: number;
  first: number;
}

/** How far over the lower foot's lowest a foot is still planted (m). */
const PLANTED = 0.03;
/** How far behind the right the left foot must be before passing it counts as a cycle (m: feet side by side don't). */
const BEHIND = 0.02;

/**
 * A stride from its hips' and feet's positions sampled at n + 1 even times along it (CampusMember.Sample): the sway
 * round the straight line from the hips' start to their end; the speed, that line's forward length over the stride and
 * the median speed the planted foot (the lower, within 3 cm of the lowest) slides back at; and the cycles, the times
 * the left foot passes the right going forward after being 2 cm behind it.
 */
export function measureStride(hips: Point[], left: Point[], right: Point[], length: number): Stride {
  const n = hips.length - 1;
  const ax = hips[n][0] - hips[0][0], az = hips[n][2] - hips[0][2];
  let floor = Infinity;
  for (let k = 0; k <= n; k++) floor = Math.min(floor, left[k][1], right[k][1]);
  const slides: number[] = [];
  let cycles = 0, first = 0, behind = false;
  for (let k = 0; k < n; k++) {
    const isLeft = left[k][1] < right[k][1];
    const foot = isLeft ? left : right;
    if (foot[k][1] < floor + PLANTED) slides.push(-((foot[k + 1][2] - foot[k][2]) * n) / length);
    const d0 = left[k][2] - right[k][2], d1 = left[k + 1][2] - right[k + 1][2];
    if (d0 < -BEHIND) behind = true;
    if (behind && d0 <= 0 && d1 > 0) {
      if (cycles++ === 0) first = (k + d0 / (d0 - d1)) / n;
      behind = false;
    }
  }
  slides.sort((a, b) => a - b);
  const slide = slides.length ? Math.max(0, slides[slides.length >> 1]) : 0;
  // (round her: a loop can stand metres out all along, the walk's 4.2 m ahead in the Unity walk's measure)
  const sway = new Float32Array((n + 1) * 2);
  for (let k = 0; k <= n; k++) {
    sway[k * 2] = hips[k][0] - hips[0][0] - (ax * k) / n;
    sway[k * 2 + 1] = hips[k][2] - hips[0][2] - (az * k) / n;
  }
  return { length, sway, speed: Math.max(0, az / length + slide), cycles: Math.max(1, cycles), first };
}

/** The sway at share f of the stride (0-1), into out [x, z]. */
export function swayAt(s: Stride, f: number, out: [number, number]): [number, number] {
  const last = s.sway.length / 2 - 1;
  const x = f * last;
  const k = Math.min(Math.max(Math.floor(x), 0), last - 1);
  const t = x - k;
  out[0] = s.sway[k * 2] + (s.sway[k * 2 + 2] - s.sway[k * 2]) * t;
  out[1] = s.sway[k * 2 + 1] + (s.sway[k * 2 + 3] - s.sway[k * 2 + 1]) * t;
  return out;
}

/** How far a stride carries her in one of its cycles (m). */
export const perCycle = (s: Stride) => (s.speed * s.length) / s.cycles;

/** A stride's share (0-1) at a count of gait cycles gone by: cycle 0 at its first cycle's start (CampusMember.SetStrides). */
export function strideAt(s: Stride, cycle: number): number {
  const x = s.first + cycle / s.cycles;
  return x - Math.floor(x);
}

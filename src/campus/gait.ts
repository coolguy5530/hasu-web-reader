/**
 * The campus walk's gaits (the Unity walk's CampusMember): story motions' own loops (@l) that walk and run in place and
 * close without a seam: each member's own walk where the story has one (walkOf, since 2026-12-31; else 歩く,
 * mot_00_40420, Kaho's in 105-ep12-part13), and 走る (mot_00_01280) for everyone. 5.1.0's code has no looping 3D walk
 * of its own (its only "Walk" is the grade live's 2D Spine track). Until 2026-12-30 the browser cut one stride out of
 * the walk-out and run-out motions' @a (mot_00_40004, mot_00_40002), whose ends didn't quite meet; the Unity walk moved
 * to these loops on 2026-12-23, when its run's seam jumped by 9 times a normal step.
 *
 * The story's clips carry their travel in the body's pose, so each stride is sampled once on her own body
 * (measureStride): where her body is over the ground through it (the hips and how far the ground slides back under her
 * planted foot), and from that the heading it walks in, the speed it carries her at and her sway round her (less its
 * straight line from the stride's start to its end); and its gait cycles (the left foot passing the right), by which the
 * walk and the run keep in step.
 */
export interface GaitSpec {
  /** The story motion and its clip (the whole clip is the stride). */
  motion: string;
  clip: string;
}

/** 歩く (walk), Kaho's in 105-ep12-part13: a walk in place; the walk of the members with no loop of their own. */
export const WALK: GaitSpec = { motion: "mot_00_40420", clip: "m_00_40420@l" };

const loop = (id: string): GaitSpec => ({ motion: `mot_00_${id}`, clip: `m_00_${id}@l` });
/**
 * Each member's own walk, by character id: the story's seamless walk loops each plays (the 2026-12-31 survey of every
 * story motion's @l: docs/campus.md, "Gaits"). Sayaka's and Rurino's 歩く beside Kaho's in 105-ep12-part13; Ceras's and
 * Izumi's walking hand in hand in 105-ep5 (parts 4 and 6), each the one facing front (06875 and 06876 look at the other,
 * their heads turned 20°; Izumi's 06878 has no name in the dump), the held hand kept (the user, 2026-12-31). Kozue,
 * Tsuzuri, Megumi, Ginko, Kosuzu and Hime have no walk loop of their own: 歩く (the user's pick over a stride cut from
 * their own walk-outs, which closes 1.5-3.3 cm off each stride).
 */
const WALKS: Record<number, GaitSpec> = {
  1031: WALK,
  1032: loop("40430"),
  1033: loop("40440"),
  1051: loop("06878"),
  1052: loop("06877"),
};
/** Her walk (character id). */
export const walkOf = (cid: number): GaitSpec => WALKS[cid] ?? WALK;
/** 走る (run): a run in place. */
export const RUN: GaitSpec = { motion: "mot_00_01280", clip: "m_00_01280@l" };

/** A point in her body's space (x across, y up, z forward: the way she faces), m. */
export type Point = [number, number, number];

/** A stride, sampled (CampusMember.Gait). */
export interface Stride {
  /**
   * Which way it walks in her body's space (rad about up from the way she faces, + towards +x): her travel over the
   * ground over it (measureStride). A story loop can walk turned from her (Ceras's, 120° off:
   * her stand's 150° in its scene), so the member turns the clip by it (the rest is measured along it, so stays).
   */
  heading: number;
  /** Its length (s). */
  length: number;
  /** Her sway over the ground across and forward at even shares of the stride (x, z pairs; the first is 0, 0). */
  sway: Float32Array;
  /** How fast it carries her (m/s): her travel over the ground (the hips' and the planted foot's slide back) over it. */
  speed: number;
  /** Its gait cycles (the left foot passing the right going forward), and where the first begins (a share of it). */
  cycles: number;
  first: number;
}

/** How far over the lower foot's lowest a foot is still planted (m). */
const PLANTED = 0.03;
/** How far behind the right the left foot must be before passing it counts as a cycle (m: feet side by side don't). */
const BEHIND = 0.02;

/** The median of a list (sorted in place; 0 if empty). */
function median(v: number[]): number {
  v.sort((a, b) => a - b);
  return v.length ? v[v.length >> 1] : 0;
}

/**
 * A stride from its hips' and feet's positions sampled at n + 1 even times along it (CampusMember.Sample). Where her body
 * is over the ground at each: the hips, plus how far the ground has slid back under her planted foot so far; with
 * neither foot within 3 cm of the lowest (a run's flight), at the planted foot's median pace. Its travel over the stride
 * gives the heading, and in that heading the speed (its length over the stride) and the sway round its straight line;
 * the cycles are the times the left foot passes the right going forward after being 2 cm behind it.
 *
 * The planted foot is the one going back round her hips (the other swings forward), not the lower: the motions are
 * baked on Kaho's skeleton (KahDeA_*), and on another member's legs a foot can hover in its stance or drag forward low
 * (Ceras's 06877 on her body: her left foot 3-4.7 cm up planted, her right 1-2 cm up swinging). Forward is along the
 * axis the feet part along (the principal axis of the left foot round the right), the way the higher foot goes.
 * Measured over the ground, a loop whose planted foot slides back unevenly (Ceras's: 0.55-0.85 m/s on her left foot,
 * 0.32-0.45 on her right) sways her forward and back on her stand by as much, and her planted foot holds still.
 */
export function measureStride(hipsIn: Point[], leftIn: Point[], rightIn: Point[], length: number): Stride {
  const n = hipsIn.length - 1;
  let floor = Infinity;
  for (let k = 0; k <= n; k++) floor = Math.min(floor, leftIn[k][1], rightIn[k][1]);
  // the axis the feet part along, and which way along it is forward
  let mx = 0, mz = 0;
  for (let k = 0; k <= n; k++) {
    mx += (leftIn[k][0] - rightIn[k][0]) / (n + 1);
    mz += (leftIn[k][2] - rightIn[k][2]) / (n + 1);
  }
  let sxx = 0, sxz = 0, szz = 0;
  for (let k = 0; k <= n; k++) {
    const x = leftIn[k][0] - rightIn[k][0] - mx, z = leftIn[k][2] - rightIn[k][2] - mz;
    sxx += x * x;
    sxz += x * z;
    szz += z * z;
  }
  const phi = Math.atan2(2 * sxz, sxx - szz) / 2;
  let fx = Math.cos(phi), fz = Math.sin(phi);
  // (each foot's going forward round her hips, along the axis)
  const goes = (foot: Point[], k: number) =>
    (foot[k + 1][0] - hipsIn[k + 1][0] - foot[k][0] + hipsIn[k][0]) * fx + (foot[k + 1][2] - hipsIn[k + 1][2] - foot[k][2] + hipsIn[k][2]) * fz;
  let sign = 0;
  for (let k = 0; k < n; k++) sign += (goes(leftIn, k) - goes(rightIn, k)) * (leftIn[k][1] - rightIn[k][1]);
  if (sign < 0) [fx, fz] = [-fx, -fz];
  // the ground's slide under the planted foot each step (x, z; null with neither foot down)
  const steps: ([number, number] | null)[] = [];
  const px: number[] = [], pz: number[] = [];
  for (let k = 0; k < n; k++) {
    const foot = goes(leftIn, k) < goes(rightIn, k) ? leftIn : rightIn;
    if (Math.min(leftIn[k][1], rightIn[k][1]) >= floor + PLANTED) {
      steps.push(null);
      continue;
    }
    const d: [number, number] = [foot[k][0] - foot[k + 1][0], foot[k][2] - foot[k + 1][2]];
    steps.push(d);
    px.push(d[0]);
    pz.push(d[1]);
  }
  const air: [number, number] = [median(px), median(pz)];
  const over: [number, number][] = [[hipsIn[0][0], hipsIn[0][2]]];
  let gx = 0, gz = 0;
  for (let k = 0; k < n; k++) {
    const d = steps[k] ?? air;
    gx += d[0];
    gz += d[1];
    over.push([hipsIn[k + 1][0] + gx, hipsIn[k + 1][2] + gz]);
  }
  const tx = over[n][0] - over[0][0], tz = over[n][1] - over[0][1];
  const heading = Math.hypot(tx, tz) > 1e-6 ? Math.atan2(tx, tz) : 0;
  // (the rest in the frame she walks along: her heading turned onto +z)
  const c = Math.cos(heading), s = Math.sin(heading);
  const along = over.map(([x, z]): [number, number] => [x * c - z * s, x * s + z * c]);
  const left = leftIn.map((p) => p[0] * s + p[2] * c), right = rightIn.map((p) => p[0] * s + p[2] * c);
  let cycles = 0, first = 0, behind = false;
  for (let k = 0; k < n; k++) {
    const d0 = left[k] - right[k], d1 = left[k + 1] - right[k + 1];
    if (d0 < -BEHIND) behind = true;
    if (behind && d0 <= 0 && d1 > 0) {
      if (cycles++ === 0) first = (k + d0 / (d0 - d1)) / n;
      behind = false;
    }
  }
  const ax = along[n][0] - along[0][0], az = along[n][1] - along[0][1];
  // (round her: a loop can stand metres out all along, the walk's 4.2 m ahead in the Unity walk's measure)
  const sway = new Float32Array((n + 1) * 2);
  for (let k = 0; k <= n; k++) {
    sway[k * 2] = along[k][0] - along[0][0] - (ax * k) / n;
    sway[k * 2 + 1] = along[k][1] - along[0][1] - (az * k) / n;
  }
  return { heading, length, sway, speed: Math.max(0, az / length), cycles: Math.max(1, cycles), first };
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

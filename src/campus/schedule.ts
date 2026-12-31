import type { CampusPlace } from "./npcs";

/**
 * The campus's school-day clock and its 4-slot schedule for The Buds' eight (the Unity walk's CampusSchedule, ported
 * nearly line for line; composed, approved by the user on 2026-12-24 and 25 for the Unity walk and on 2026-12-30 for the
 * port: docs/data-not-from-the-dump.md). The game has no daily schedule for its members. A day is four slots of 16
 * minutes; each slot sends everyone to a pair's spot at a campus place, where the two of them have exchanges in the
 * story (npcs-<cid>.json "meet"), so their meeting plays one.
 *
 * Space: the stage's (glTF's, as npcs.json's `at`). CampusSchedule's constants are in the Unity walk's space, which is
 * this with x negated: each is mirrored here, and its offsets too.
 */
export type DaySlot = "Morning" | "Lunch" | "AfterSchool" | "Night";
export const DAY_SLOTS: DaySlot[] = ["Morning", "Lunch", "AfterSchool", "Night"];

export interface Spot {
  x: number;
  y: number;
  z: number;
  /** Facing (degrees about y, 0 = +z), towards her partner. */
  yaw: number;
  place: CampusPlace;
}

export type V3 = [number, number, number];

/**
 * One slot in real seconds. The Unity walk measured the longest trip between two slots' spots on its NavMesh at 274 m
 * (196 m before it laid the story's courtyard on the campus, which the site hasn't: phase 2's story ground), 472 s at the
 * walk's 0.58 m/s; a slot is at least twice that, rounded up to whole minutes, so she has as long again there.
 */
export const SLOT_S = 960;
export const DAY_S = 4 * SLOT_S;
/** The day's length in whole minutes, for the picker. */
export const DAY_MINUTES = Math.round(DAY_S / 60);

/** A CampusSchedule point in the Unity walk's space, mirrored into the stage's. */
const fromUnity = (x: number, y: number, z: number): V3 => [-x, y, z];

export const GATE_WEST = fromUnity(-6.0, -1.2, 46.0);
export const GATE_EAST = fromUnity(6.0, -1.2, 42.0);
export const FRONT_WEST = fromUnity(-14.0, -1.06, 12.0);
export const FRONT_EAST = fromUnity(14.0, -2.41, 12.0);
export const COURTYARD_CENTER = fromUnity(36.0, -4.49, 26.5);
export const COURTYARD_SOUTH = fromUnity(37.0, -4.49, 25.0);
export const COURTYARD_NORTH = fromUnity(35.0, -4.49, 28.0);
export const HALL2_SPOT = fromUnity(-112.0, 1.05, 20.0);
export const HALL2_NORTH = fromUnity(-112.0, 1.05, 24.0);
export const GYM_SPOT = fromUnity(90.0, -10.33, 10.0);
/** Lunch's cafeteria front where stage 38's 05_syokudo isn't found. */
export const CAFETERIA_FALLBACK = fromUnity(31.0, -4.49, 22.0);
/**
 * Night's anchor: outside the school's dorm door on its steps (kousya_stair_main; CampusHallway.Entrance's Dorm door at
 * the Unity walk's (1.75, −0.624, −10.93) and 1.18 m out from it), the way to the dorm in the Unity walk (stage 38 has no
 * dorm: composed, its row).
 */
export const DORM_DOOR_OUTSIDE = fromUnity(1.75, -0.624, -10.93 + 1.18);
/** How near one of a place's points two members must be to count as there (m). */
export const PLACE_REACH = 12;

/** The shown times of each slot: its start and span (minutes from midnight; the Unity walk's own). */
const SHOWN: Record<DaySlot, [number, number]> = {
  Morning: [8 * 60, 60], // 08:00 – 09:00
  Lunch: [12 * 60, 60], // 12:00 – 13:00
  AfterSchool: [15 * 60 + 30, 180], // 15:30 – 18:30
  Night: [19 * 60 + 30, 150], // 19:30 – 22:00
};
const LABEL: Record<DaySlot, string> = { Morning: "Morning", Lunch: "Lunch", AfterSchool: "After school", Night: "Night" };

/** A pair of a slot: the campus place, the point they stand round, and each one's offset from it (m, Unity's space). */
interface Pair {
  place: CampusPlace;
  at: (s: CampusSchedule) => V3;
  a: number;
  offA: V3;
  b: number;
  offB: V3;
}
const ZERO: V3 = [0, 0, 0];

/**
 * Each slot's pairs (CampusSchedule.PairsOf, its offsets in the Unity walk's space). Every pair has exchanges in the
 * story at its place (make_campus_npcs.py prints them: "meet A + B: gate 2, …").
 */
const PAIRS: Record<DaySlot, Pair[]> = {
  // the main gate and the school front
  Morning: [
    { place: "gate", at: () => GATE_WEST, a: 1031, offA: ZERO, b: 1032, offB: [2.2, 0, -1.0] }, // Kaho, Sayaka
    { place: "gate", at: () => GATE_EAST, a: 1041, offA: ZERO, b: 1051, offB: [-2.2, 0, -0.8] }, // Ginko, Izumi
    { place: "front", at: () => FRONT_WEST, a: 1042, offA: ZERO, b: 1052, offB: [2.0, 0, 1.3] }, // Kosuzu, Ceras
    { place: "front", at: () => FRONT_EAST, a: 1033, offA: ZERO, b: 1043, offB: [2.0, 0, 1.2] }, // Rurino, Hime
  ],
  // outside the cafeteria and the courtyard
  Lunch: [
    { place: "cafeteria", at: (s) => s.cafeteria, a: 1031, offA: [-1.2, 0, -0.8], b: 1032, offB: [0.9, 0, -0.5] }, // Kaho, Sayaka
    { place: "cafeteria", at: (s) => s.cafeteria, a: 1033, offA: [-0.9, 0, 2.2], b: 1043, offB: [1.2, 0, 2.0] }, // Rurino, Hime
    { place: "courtyard", at: () => COURTYARD_SOUTH, a: 1041, offA: ZERO, b: 1052, offB: [-1.9, 0, 0.9] }, // Ginko, Ceras
    { place: "courtyard", at: () => COURTYARD_NORTH, a: 1042, offA: ZERO, b: 1051, offB: [-1.9, 0, 1.0] }, // Kosuzu, Izumi
  ],
  // the units: the school front, the 2nd music hall, the gym
  AfterSchool: [
    { place: "front", at: () => FRONT_WEST, a: 1031, offA: [-1.5, 0, 1.5], b: 1041, offB: [0.6, 0, 0.4] }, // Cerise Bouquet
    { place: "hall2", at: () => HALL2_SPOT, a: 1032, offA: [0, 0, -1.0], b: 1042, offB: [2.0, 0, -0.4] }, // DOLLCHESTRA
    { place: "hall2", at: () => HALL2_NORTH, a: 1033, offA: [0, 0, 1.0], b: 1043, offB: [2.0, 0, 1.6] }, // Mira-Cra Park!
    { place: "gym", at: () => GYM_SPOT, a: 1051, offA: ZERO, b: 1052, offB: [-2.0, 0, 1.1] }, // Edel Note
  ],
  // outside the dorm door on the school's steps (either side of the doors' way), the gate, the courtyard
  Night: [
    { place: "front", at: (s) => s.dorm, a: 1031, offA: [-5.5, 0, 3.5], b: 1032, offB: [-3.5, 0, 4.0] }, // Kaho, Sayaka
    { place: "front", at: (s) => s.dorm, a: 1051, offA: [2.5, 0, 4.0], b: 1052, offB: [4.5, 0, 3.5] }, // Izumi, Ceras
    { place: "gate", at: () => GATE_EAST, a: 1041, offA: ZERO, b: 1042, offB: [-2.1, 0, 0.6] }, // Ginko, Kosuzu
    { place: "courtyard", at: () => COURTYARD_NORTH, a: 1033, offA: ZERO, b: 1043, offB: [1.8, 0, -1.2] }, // Rurino, Hime
  ],
};

export function slotOf(t: number): DaySlot {
  const f = ((t % 1) + 1) % 1;
  return f < 0.25 ? "Morning" : f < 0.5 ? "Lunch" : f < 0.75 ? "AfterSchool" : "Night";
}
export const startOf = (slot: DaySlot) => DAY_SLOTS.indexOf(slot) / 4;
export const labelOf = (slot: DaySlot) => LABEL[slot];

export class CampusSchedule {
  /** Progress through the day in [0, 1): 0 Morning, 0.25 Lunch, 0.5 After school, 0.75 Night. */
  time = 0;
  /** A slot the campus is held in (null: the clock runs), and whether the clock is paused where it is. */
  pinned: DaySlot | null = null;
  paused = false;
  /** How many times faster than real time the clock runs (1; the debug mode speeds it up). */
  rate = 1;
  /** Lunch's and Night's anchors (stage space): the cafeteria's front once found, the dorm door's step. */
  cafeteria: V3 = CAFETERIA_FALLBACK;
  dorm: V3 = DORM_DOOR_OUTSIDE;

  get slot(): DaySlot {
    return this.pinned ?? slotOf(this.time);
  }

  get label(): string {
    return LABEL[this.slot];
  }

  /** The school-day clock as HH:mm, through the slot's shown times (its start while pinned). */
  get displayTime(): string {
    const slot = this.slot;
    const frac = this.pinned ? 0 : Math.min(1, Math.max(0, (this.time - startOf(slot)) * 4));
    const [start, span] = SHOWN[slot];
    const total = start + Math.floor(frac * span);
    return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  }

  /** The clock chip's words: the slot, its time, and whether it's pinned or paused. */
  get chipText(): string {
    const tag = this.pinned ? " · Pinned" : this.paused ? " · Paused" : "";
    return `${this.label}  ${this.displayTime}${tag}`;
  }

  /** Advance the clock by dt real seconds (not while paused or pinned). */
  advance(dt: number) {
    if (this.paused || this.pinned || dt <= 0) return;
    this.time = (((this.time + (dt * this.rate) / DAY_S) % 1) + 1) % 1;
  }

  /** Who goes where changed (a slot held, or the day let run again): the living campus plans again (CampusLiving.ReplanAll). */
  onReplan?: () => void;

  /** Hold the campus in a slot, or null to let the clock run again (from that slot's start). */
  setPinned(slot: DaySlot | null) {
    this.pinned = slot;
    if (slot) this.time = startOf(slot);
    this.onReplan?.();
  }

  setPaused(paused: boolean) {
    this.paused = paused;
  }

  /** The day's length in whole minutes (the time-of-day list's). */
  get dayMinutes(): number {
    return DAY_MINUTES;
  }

  /** Where member `cid` goes in `slot`, facing her partner there. */
  targetFor(cid: number, slot: DaySlot): Spot {
    for (const p of PAIRS[slot]) {
      if (cid !== p.a && cid !== p.b) continue;
      const at = p.at(this);
      const [mo, ho] = cid === p.a ? [p.offA, p.offB] : [p.offB, p.offA];
      // (the offsets are the Unity walk's: mirrored as the points are)
      const mine: V3 = [at[0] - mo[0], at[1] + mo[1], at[2] + mo[2]];
      const hers: V3 = [at[0] - ho[0], at[1] + ho[1], at[2] + ho[2]];
      const yaw = (Math.atan2(hers[0] - mine[0], hers[2] - mine[2]) * 180) / Math.PI;
      return { x: mine[0], y: mine[1], z: mine[2], yaw, place: p.place };
    }
    // (anyone else: the main gate's west, as the Unity walk; its −180° faces −z either way)
    return { x: GATE_WEST[0], y: GATE_WEST[1], z: GATE_WEST[2], yaw: 180, place: "gate" };
  }

  /** Who `cid` is to meet in `slot` (0: nobody). */
  partnerOf(cid: number, slot: DaySlot): number {
    for (const p of PAIRS[slot]) {
      if (cid === p.a) return p.b;
      if (cid === p.b) return p.a;
    }
    return 0;
  }

  /** Each campus place's points, its first the place's own (the dorm door's step is the school front). */
  private points(): [CampusPlace, V3][] {
    return [
      ["gate", GATE_WEST], ["gate", GATE_EAST],
      ["front", FRONT_WEST], ["front", FRONT_EAST], ["front", this.dorm],
      ["courtyard", COURTYARD_CENTER], ["courtyard", COURTYARD_SOUTH], ["courtyard", COURTYARD_NORTH],
      ["hall2", HALL2_SPOT], ["hall2", HALL2_NORTH],
      ["gym", GYM_SPOT],
      ["cafeteria", this.cafeteria],
    ];
  }

  /** A campus place's own point (the story quest's marker there, quests/route.ts): its first. */
  pointOf(place: CampusPlace): V3 {
    return this.points().find(([p]) => p === place)![1];
  }

  /** The campus place a point is at: the nearest of the places' points within PLACE_REACH, or null. */
  placeAt(x: number, z: number): CampusPlace | null {
    let best: CampusPlace | null = null, bestD = PLACE_REACH;
    for (const [place, q] of this.points()) {
      const d = Math.hypot(x - q[0], z - q[2]);
      if (d < bestD) [best, bestD] = [place, d];
    }
    return best;
  }
}

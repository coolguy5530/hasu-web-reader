import { CAMPUS, placeOf, sceneOf } from "../places.ts";
import { campusDoors, roomDoorsIn, type Door, type DoorManifest } from "../doors.ts";
import { CAFETERIA_FALLBACK, COURTYARD_CENTER, FRONT_WEST, GATE_WEST, GYM_SPOT, HALL2_SPOT } from "../schedule.ts";
import type { CampusPlace } from "../npcs.ts";
import type { QuestStep } from "./model.ts";

/**
 * The way to a quest step's place (M8 PR 3, docs/campus.md "Story quests"): over the walk's own doors (doors.ts, the
 * reference's portals and the two game rooms' doors), shortest first, so the marker stands at the next door to take from
 * where she is. A place no door leads to (the Places list's hall and bath, a stage) is gone to from the list, as Places
 * does. No three.js here, so it's tested on its own (quests.test.mjs).
 */

/** Where a step is: its place, an outdoor spot on the campus, and how the walk reaches it (`Place.reach`). */
export interface QuestTarget {
  placeId: string;
  campusSpot?: CampusPlace;
  reach: "door" | "list";
}

/** A 3D step's target (none for a 2D step: it plays where she is). */
export function questTarget(step: QuestStep | null): QuestTarget | null {
  if (!step || step.mode !== "3d" || !step.placeId || !step.placeReach) return null;
  return { placeId: step.placeId, reach: step.placeReach, ...(step.campusSpot ? { campusSpot: step.campusSpot } : {}) };
}

/**
 * Each outdoor campus spot's point, in the stage's space: the first of the points the school day counts as that place
 * (schedule.ts `placeAt`, the Unity walk's `CampusSchedule` constants).
 */
export const SPOT_POINTS: Readonly<Record<CampusPlace, readonly [number, number, number]>> = {
  gate: GATE_WEST,
  front: FRONT_WEST,
  courtyard: COURTYARD_CENTER,
  hall2: HALL2_SPOT,
  gym: GYM_SPOT,
  cafeteria: CAFETERIA_FALLBACK,
};

/** A place's id as the place table has it (a reference room's light version is its room). */
const idOf = (id: string) => placeOf(id)?.id ?? id;

/** The doors of a place as the walk makes them there (the campus's outdoor doors, a room's portals in its default scene). */
function doorsOf(m: DoorManifest, id: string): Door[] {
  if (id === CAMPUS) return campusDoors(m);
  const place = placeOf(id);
  if (!place) return [];
  return roomDoorsIn(m, (place.kind === "room" && sceneOf(place)) || place.id);
}

/**
 * The places from `from` to `to` through doors, both ends included (`[from]` when she's there), or null when no door
 * leads there. Breadth first: the fewest doors.
 */
export function doorPath(m: DoorManifest, from: string, to: string): string[] | null {
  const start = idOf(from), goal = idOf(to);
  if (start === goal) return [start];
  const back = new Map<string, string>([[start, ""]]);
  const queue = [start];
  while (queue.length) {
    const at = queue.shift()!;
    for (const d of doorsOf(m, at)) {
      const next = idOf(d.to);
      if (back.has(next)) continue;
      back.set(next, at);
      if (next === goal) {
        const path = [goal];
        for (let p = at; p; p = back.get(p)!) path.unshift(p);
        return path;
      }
      queue.push(next);
    }
  }
  return null;
}

/** Where she is, for the way on: her place, its doors as the walk has them now, and her feet. */
export interface RouteHere {
  place: string;
  doors: readonly Door[];
  x: number;
  y: number;
  z: number;
}

export type Waypoint =
  /** She's there: in the step's place (on the campus, at its spot). */
  | { kind: "here" }
  /** On the campus, its spot to walk to. */
  | { kind: "spot"; at: { x: number; y: number; z: number } }
  /** The next door to take (one of `here.doors`), and how many more after it. */
  | { kind: "door"; door: Door; at: { x: number; y: number; z: number }; more: number }
  /** No door leads there from here: the Places list goes. */
  | { kind: "list" };

/** How near a campus spot she counts as there (m; the school day's PLACE_REACH is 12, too loose to stop a marker at). */
export const SPOT_REACH = 6;

/**
 * The way on to a target from where she is (`m`: the reference's manifest, for the doors of the places on the way; null
 * while it loads, when only the place she's in and the Places list are known).
 */
export function waypointFor(target: QuestTarget, here: RouteHere, m: DoorManifest | null): Waypoint {
  const goal = idOf(target.placeId), at = idOf(here.place);
  if (at === goal) {
    if (goal !== CAMPUS || !target.campusSpot) return { kind: "here" };
    const [x, y, z] = SPOT_POINTS[target.campusSpot];
    return Math.hypot(here.x - x, here.z - z) <= SPOT_REACH ? { kind: "here" } : { kind: "spot", at: { x, y, z } };
  }
  if (target.reach === "list" || !m) return { kind: "list" };
  const path = doorPath(m, at, goal);
  if (!path || path.length < 2) return { kind: "list" };
  // (of the doors here to the next place, the nearest: the campus has two into the foyer)
  let best: Door | null = null, bestD = Infinity;
  for (const d of here.doors) {
    if (idOf(d.to) !== path[1]) continue;
    const away = Math.hypot(here.x - d.at.x, here.z - d.at.z);
    if (away < bestD) [best, bestD] = [d, away];
  }
  return best ? { kind: "door", door: best, at: best.at, more: path.length - 2 } : { kind: "list" };
}

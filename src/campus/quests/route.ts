import { CAMPUS, placeOf, sceneOf } from "../places.ts";
import { campusDoors, roomDoorsIn, type Door, type DoorManifest } from "../doors.ts";
import type { CampusPlace } from "../npcs.ts";
import type { QuestStep } from "./model.ts";

/**
 * The way to a quest step's place (M8 PR 3, docs/campus.md "Story quests"): over the walk's own doors (doors.ts, the
 * reference's portals and the two game rooms' doors), shortest first, so the marker stands at the next door to take from
 * where she is. A place no door leads to (the Places list's hall and bath, a stage) is gone to from the list, as Places
 * does. No three.js here, so it's tested on its own (route.test.mjs).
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

/** A place's id as the place table has it (a reference room's light version is its room). */
const idOf = (id: string) => placeOf(id)?.id ?? id;

/** The doors of a place as the walk makes them there (the campus's outdoor doors, a room's portals in its default scene). */
function doorsOf(m: DoorManifest, id: string): Door[] {
  if (id === CAMPUS) return campusDoors(m);
  const place = placeOf(id);
  if (!place) return [];
  return roomDoorsIn(m, (place.kind === "room" && sceneOf(place)) || place.id);
}

/** The paths found, by manifest and "from>to": they change only with the place she's in or the step. */
const paths = new WeakMap<DoorManifest, Map<string, string[] | null>>();

/**
 * The places from `from` to `to` through doors, both ends included (`[from]` when she's there), or null when no door
 * leads there. Breadth first: the fewest doors. Each room's doors as its default scene has them.
 */
export function doorPath(m: DoorManifest, from: string, to: string): string[] | null {
  const start = idOf(from), goal = idOf(to);
  if (start === goal) return [start];
  let known = paths.get(m);
  if (!known) paths.set(m, (known = new Map()));
  const key = `${start}>${goal}`;
  if (!known.has(key)) known.set(key, search(m, start, goal));
  return known.get(key)!;
}

function search(m: DoorManifest, start: string, goal: string): string[] | null {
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

/**
 * Where she is, for the way on: her place, its doors as the walk has them now (a room's light version's), her feet, and
 * a campus spot's point (the school day's: `CampusSchedule.pointOf`, the cafeteria's once found).
 */
export interface RouteHere {
  place: string;
  doors: readonly Door[];
  x: number;
  y: number;
  z: number;
  spotAt: (spot: CampusPlace) => readonly [number, number, number];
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
    const [x, y, z] = here.spotAt(target.campusSpot);
    return Math.hypot(here.x - x, here.z - z) <= SPOT_REACH ? { kind: "here" } : { kind: "spot", at: { x, y, z } };
  }
  if (target.reach === "list" || !m) return { kind: "list" };
  // (from the doors she has here, the one with the fewest after it, then the nearest: the campus has two into the foyer)
  let best: Door | null = null, bestMore = Infinity, bestD = Infinity;
  for (const d of here.doors) {
    const path = doorPath(m, d.to, goal);
    if (!path) continue;
    const more = path.length - 1, away = Math.hypot(here.x - d.at.x, here.z - d.at.z);
    if (more < bestMore || (more === bestMore && away < bestD)) [best, bestMore, bestD] = [d, more, away];
  }
  return best ? { kind: "door", door: best, at: best.at, more: bestMore } : { kind: "list" };
}

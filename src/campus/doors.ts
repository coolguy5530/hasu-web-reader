import { CAMPUS, placeOf } from "./places.ts";
import { OUTDOOR_PORTALS, makeOutdoorPortalTransform } from "./suiteLayout.ts";

/**
 * The walk's doors (port plan item 21, docs/campus.md "Doors"): teleport doors, the reference's own default (D3). On the
 * campus, its outdoor doors (`OUTDOOR_PORTALS`, each within its manifest entrance's radius); in a room, its manifest's
 * portals. E at a door goes to the place behind it, arriving as the reference's viewer puts you
 * (`outdoor-portals.js` enterPose / exitPose without crossing, a portal's own `arrive` between rooms). No three.js here,
 * so it's tested on its own (doors.test.mjs).
 */

/** A pose in a place's space: feet, and the walk's facing (0 faces +z). */
export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface Door {
  id: string;
  /** Where it stands (its floor) and how near (on the flat, m) she must be to use it. */
  at: { x: number; y: number; z: number };
  radius: number;
  /** The place it leads to (a place's id or a room's scene id), its name, and where she arrives there. */
  to: string;
  name: string;
  arrive: Pose;
  /** The words over it (the manifest's label, in English: "School Foyer", "Outdoor"). */
  sign: string;
}

/** The parts of the reference's rooms manifest the doors read. */
export interface DoorManifest {
  entrances: { id: string; label: string; pos: [number, number, number]; radius: number }[];
  scenes: {
    id: string;
    floorY: number;
    spawn: { pos: [number, number, number] };
    portals: { id: string; label: string; pos: [number, number, number]; radius: number; target?: string; arrive?: { pos: [number, number, number]; yaw: number } }[];
  }[];
}

/** From the door plane: where a door puts you inside, and outside (outdoor-portals.js ARRIVE_IN, ARRIVE_OUT). */
const ARRIVE_IN = 0.7;
const ARRIVE_OUT = 1.2;
/** A door is in reach within its radius on the flat and this much above or below (main.js nearestWithin). */
const LEVELS = 1.5;

/** The English of a manifest label ("部室 Clubroom": Clubroom). */
const english = (label: string) => label.slice(label.search(/[A-Za-z]/)).trim() || label;
/** The reference's camera yaw (a three.js camera at 0 looks −z) as the walk's facing (0 faces +z). */
export const facing = (cameraYaw: number) => cameraYaw + Math.PI;
/** How high the eye is over a room's floor in its poses (suite-manager.js eyeOf). */
export const eyeOf = (s: { floorY: number; spawn: { pos: [number, number, number] } }) => {
  const h = s.spawn.pos[1] - s.floorY;
  return h > 0.8 && h < 2.2 ? h : 1.55;
};

/** The campus's doors: each outdoor door, into the room behind it, arriving just inside facing in (enterPose). */
export function campusDoors(m: DoorManifest): Door[] {
  return OUTDOOR_PORTALS.flatMap((p) => {
    const e = m.entrances.find((x) => x.id === p.id);
    if (!e) return [];
    const nI = makeOutdoorPortalTransform(p).nI;
    return [{
      id: p.id, at: { x: e.pos[0], y: e.pos[1], z: e.pos[2] }, radius: e.radius, to: p.targetScene,
      name: placeOf(p.targetScene)?.en ?? english(e.label), sign: english(e.label),
      arrive: { x: p.indoor.at[0] - nI[0] * ARRIVE_IN, y: p.indoor.y, z: p.indoor.at[1] - nI[1] * ARRIVE_IN, yaw: facing(p.indoor.out) },
    }];
  });
}

/**
 * A room's doors: to the room behind each (at the portal's own `arrive`), or out onto the campus (an outdoor door: just
 * outside it, facing out, exitPose).
 */
export function roomDoorsIn(m: DoorManifest, scene: string): Door[] {
  const room = m.scenes.find((s) => s.id === scene);
  if (!room) return [];
  return room.portals.flatMap((q): Door[] => {
    const at = { x: q.pos[0], y: q.pos[1], z: q.pos[2] };
    if (q.target && q.arrive) {
      const there = m.scenes.find((s) => s.id === q.target);
      const eye = there ? eyeOf(there) : 1.55;
      const [x, y, z] = q.arrive.pos;
      return [{ id: q.id, at, radius: q.radius, to: q.target, name: placeOf(q.target)?.en ?? english(q.label), sign: english(q.label), arrive: { x, y: y - eye, z, yaw: facing(q.arrive.yaw) } }];
    }
    const p = OUTDOOR_PORTALS.find((o) => o.id === q.id);
    if (!p) return [];
    const nO = makeOutdoorPortalTransform(p).nO;
    return [{
      id: q.id, at, radius: q.radius, to: CAMPUS, name: "Campus", sign: english(q.label),
      arrive: { x: p.outdoor.at[0] + nO[0] * ARRIVE_OUT, y: p.outdoor.y, z: p.outdoor.at[1] + nO[1] * ARRIVE_OUT, yaw: p.outdoor.inYaw },
    }];
  });
}

/** The door she's at: the nearest within its radius on the flat and LEVELS above or below (main.js nearestWithin). */
export function doorAt(doors: readonly Door[], x: number, y: number, z: number): Door | null {
  let best: Door | null = null, bestD = Infinity;
  for (const d of doors) {
    const away = Math.hypot(x - d.at.x, z - d.at.z);
    if (away <= d.radius && Math.abs(y - d.at.y) < LEVELS && away < bestD) [best, bestD] = [d, away];
  }
  return best;
}

/** The prompt's words at a door (the Unity walk's: "Back to the campus" out of a building). */
export const doorPrompt = (d: Door) => (d.to === CAMPUS ? "Back to the campus" : `Enter ${d.name}`);

import { CAMPUS, placeOf } from "./places.ts";
import { COUNCIL_WAY_OUT, HALLWAY_DOOR } from "./councilLayout.ts";
import { DORM_DOORS, DORM_ROOM_DOOR, OUTDOOR_PORTALS, SCENE_VARIANTS, makeOutdoorPortalTransform } from "./suiteLayout.ts";
import { toWalk } from "./referenceSpace.ts";
import type { RoomManifest } from "./referenceRoom";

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
  /** Where she's by it instead of a circle (x, z bounds: minX, minZ, maxX, maxZ), as the council room's (ByDoor). */
  zone?: [number, number, number, number];
  /** The place it leads to (a place's id or a room's scene id), its name, and where she arrives there. */
  to: string;
  name: string;
  arrive: Pose;
  /** The words over it (the manifest's label, in English: "School Foyer", "Outdoor"). */
  sign: string;
}

/** The parts of the reference's rooms manifest the doors read (referenceRoom.ts's). */
export type DoorManifest = Pick<RoomManifest, "entrances"> & { scenes: (Pick<RoomManifest["scenes"][number], "id" | "portals"> & { spawn?: RoomManifest["scenes"][number]["spawn"] })[] };

/**
 * From the door plane: where a door from the campus puts her inside, and one out onto it outside. Outside, the
 * reference's (outdoor-portals.js ARRIVE_OUT); inside, the Unity walk's (`CampusBootstrap.RoomEntry`, its door's reach
 * and 0.3 m) rather than the reference's 0.7 m: its viewer is seen from her eyes, the walk from behind her, and the
 * camera stops at the room's door (CampusStage's door boxes), so at 0.7 m it would be in her hair.
 */
const ARRIVE_IN = 1.1;
const ARRIVE_OUT = 1.2;
/** A door is in reach within its radius on the flat and this much above or below (main.js nearestWithin). */
const LEVELS = 1.5;

/** The English of a manifest label, "<Japanese> <English>" ("部室棟1Fロビー Club Building 1F Lobby": Club Building 1F Lobby). */
export const english = (label: string) => {
  const gap = label.indexOf(" ");
  return gap > 0 ? label.slice(gap + 1).trim() : label;
};
/** The reference's camera yaw (a three.js camera at 0 looks −z) as the walk's facing (0 faces +z). */
export const facing = (cameraYaw: number) => cameraYaw + Math.PI;
/** The eye's height over the feet in the reference's poses (main.js EYE: feet = a pose's eye less this, then settled). */
export const EYE = 1.62;

/**
 * The campus's doors: each outdoor door, into the room behind it, arriving just inside facing in (enterPose). In the
 * walk's space (referenceSpace.ts), where the reference's buildings stand.
 */
export function campusDoors(m: DoorManifest): Door[] {
  return OUTDOOR_PORTALS.flatMap((p) => {
    const e = m.entrances.find((x) => x.id === p.id);
    if (!e) return [];
    const nI = makeOutdoorPortalTransform(p).nI;
    return [{
      id: p.id, at: toWalk(e.pos[0], e.pos[1], e.pos[2]), radius: e.radius, to: p.targetScene,
      name: placeOf(p.targetScene)?.en ?? english(e.label), sign: english(e.label),
      arrive: { x: p.indoor.at[0] - nI[0] * ARRIVE_IN, y: p.indoor.y, z: p.indoor.at[1] - nI[1] * ARRIVE_IN, yaw: facing(p.indoor.out) },
    }];
  });
}

/**
 * A room's doors: to the room behind each (at the portal's own `arrive`), or out onto the campus (an outdoor door: just
 * outside it, facing out, exitPose); and Kozue's and Megumi's (gameRoomDoors), in the corridor and in their rooms
 * (`scene` is a game room's place id there).
 */
export function roomDoorsIn(m: DoorManifest, scene: string): Door[] {
  const room = m.scenes.find((s) => s.id === scene);
  if (!room) return [...gameRoomDoors(m, scene), ...councilDoors(scene)];
  return [...gameRoomDoors(m, scene), ...councilDoors(scene), ...room.portals.flatMap((q): Door[] => {
    const at = { x: q.pos[0], y: q.pos[1], z: q.pos[2] };
    if (q.target && q.arrive) {
      const [x, y, z] = q.arrive.pos;
      return [{ id: q.id, at, radius: q.radius, to: q.target, name: placeOf(q.target)?.en ?? english(q.label), sign: english(q.label), arrive: { x, y: y - EYE, z, yaw: facing(q.arrive.yaw) } }];
    }
    const p = OUTDOOR_PORTALS.find((o) => o.id === q.id);
    if (!p) return [];
    const nO = makeOutdoorPortalTransform(p).nO;
    return [{
      id: q.id, at, radius: q.radius, to: CAMPUS, name: "Campus", sign: english(q.label),
      arrive: { ...toWalk(p.outdoor.at[0] + nO[0] * ARRIVE_OUT, p.outdoor.y, p.outdoor.at[1] + nO[1] * ARRIVE_OUT), yaw: p.outdoor.inYaw },
    }];
  })];
}

/**
 * Where she arrives in a reference room reached without a door (a link, the Places list): just inside one of its doors,
 * facing in, as the Unity walk puts her in a room (`CampusBootstrap.Go`: `RoomEntry`, yaw −90), at the door's own
 * arrival (the campus's doors' and the other rooms' into it, any light version of it), the one nearest the room's
 * spawn. The manifest's spawn is the reference's first-person view, often looking across the room: a camera behind her
 * there stands outside the room's corner (the club room's, behind its glass cabinet, #1024). Only a room as the Unity
 * walk's are, its doors all from one place (the club room, a member's room, a classroom's two doors off its corridor);
 * its corridors and halls, which the Unity walk hasn't, keep their spawn, looking along them. Null there, or where no
 * door leads in.
 */
export function roomEntry(m: DoorManifest, scene: string): Pose | null {
  const place = placeOf(scene);
  const spawn = m.scenes.find((s) => s.id === scene)?.spawn;
  if (!place || !spawn) return null;
  const into = (to: string) => placeOf(to) === place;
  const entries = [
    ...campusDoors(m).filter((d) => into(d.to)).map((d) => ({ from: CAMPUS, at: d.arrive })),
    ...m.scenes.flatMap((s) => roomDoorsIn(m, s.id).filter((d) => d.to !== CAMPUS && into(d.to)).map((d) => ({ from: placeOf(s.id)?.id ?? s.id, at: d.arrive }))),
  ];
  if (new Set(entries.map((e) => e.from)).size !== 1) return null;
  const away = (p: Pose) => Math.hypot(p.x - spawn.pos[0], p.z - spawn.pos[2]);
  return entries.reduce<Pose | null>((best, { at }) => (!best || away(at) < away(best) ? at : best), null);
}

/**
 * Kozue's and Megumi's rooms (places "11" and "12": their story sets, laid out as the reference's rooms; places.ts)
 * behind two of the reference corridor's unused doors (the user, 2026-12-30: Kozue between Kaho's 23 and Ginko's 25,
 * Megumi beside Rurino's 11, units together as the reference has them). Each door's z: the corridor's Door mesh has all 33 of its doors 3.31 m apart, these at
 * 2.65 and 3.18 (measured 2026-12-30), the reference's neighbours less that spacing.
 */
export const GAME_ROOM_DOORS: { door: number; place: string; next: number }[] = [
  { door: 24, place: "11", next: 23 },
  { door: 10, place: "12", next: 11 },
];
/** The corridor's doors' spacing along it (m). */
const DOOR_SPACING = 3.31;

/**
 * The game rooms' doors as the reference's own dorm rooms have theirs (the same shell and door: the reference's rooms are
 * the story's own-room sets, as Kozue's and Megumi's are): in the corridor, a door on its wall (doors 18+ on the −x
 * side, suite-layout.js TA) leading in as the corridor's other doors do (their `arrive`); in the room, its door
 * (`DORM_ROOM_DOOR`) leading back out as the reference's rooms on that side do. From the manifest's own doors (their
 * neighbour's z less the spacing too), so the two follow it.
 */
export function gameRoomDoors(m: DoorManifest, scene: string): Door[] {
  const corridor = SCENE_VARIANTS.get("dorm_corridor_day")!;
  const like = (right: boolean) => {
    // (a reference door on the same wall: door 21 on the −x side, 7 on the +x side)
    const n = right ? 21 : 7;
    const out = m.scenes.find((s) => s.id === DORM_DOORS[n][0])?.portals.find((q) => q.id === `door${n}`);
    const inn = m.scenes.find((s) => s.id === "dorm_corridor_day")?.portals.find((q) => q.id === `door${n}`);
    return out?.arrive && inn?.arrive ? { out, inn } : null;
  };
  const corridorDoors = m.scenes.find((s) => s.id === "dorm_corridor_day")?.portals ?? [];
  return GAME_ROOM_DOORS.flatMap(({ door, place, next }): Door[] => {
    const right = door > 17, ref = like(right);
    const beside = corridorDoors.find((q) => q.id === `door${next}`);
    if (!ref || !beside) return [];
    const z = beside.pos[2] - DOOR_SPACING;
    const name = placeOf(place)?.en ?? place;
    if (corridor.includes(scene)) {
      const [x, y, rz] = ref.inn.arrive!.pos;
      return [{
        id: `door${door}`, at: { x: ref.inn.pos[0], y: ref.inn.pos[1], z }, radius: ref.inn.radius, to: place, name, sign: name,
        arrive: { x, y: y - EYE, z: rz, yaw: facing(ref.inn.arrive!.yaw) },
      }];
    }
    if (scene !== place) return [];
    const [x, y] = ref.out.arrive!.pos;
    const [dx, dz] = DORM_ROOM_DOOR.at;
    return [{
      id: `door${door}`, at: { x: dx, y: DORM_ROOM_DOOR.y, z: dz }, radius: ref.out.radius, to: "dorm_corridor_day",
      name: placeOf("dorm_corridor_day")!.en, sign: english(ref.out.label),
      arrive: { x, y: y - EYE, z, yaw: facing(ref.out.arrive!.yaw) },
    }];
  });
}

/**
 * The student council room's doors (councilRoom.ts; the user, 2026-12-30; their measures councilLayout.ts): in the 2F
 * hallway, the middle door of its south wall where the Unity walk has it (the reference's hallway is the story's ppadv148
 * the Unity walk used), within its reach, in at the room's entry (its place's spawn); in the room, by its sliding doors
 * (CouncilInterior.ByDoor's zone), out to 1.05 m into the hallway facing along it (the Unity walk's threshold).
 */
export function councilDoors(scene: string): Door[] {
  const council = placeOf("council")!, hallway = placeOf("hallway_2f")!;
  if (scene === "hallway_2f") {
    return [{ id: "council", at: { ...HALLWAY_DOOR.at }, radius: HALLWAY_DOOR.reach, to: "council", name: council.en, sign: council.en, arrive: { ...council.spawn! } }];
  }
  if (scene === "council") {
    const out = COUNCIL_WAY_OUT;
    return [{ id: "council", at: { ...out.at }, radius: 1.2, zone: out.zone, to: "hallway_2f", name: hallway.en, sign: hallway.en, arrive: { ...HALLWAY_DOOR.out } }];
  }
  return [];
}

/** The door she's at: the nearest within its radius on the flat and LEVELS above or below (main.js nearestWithin). */
export function doorAt(doors: readonly Door[], x: number, y: number, z: number): Door | null {
  let best: Door | null = null, bestD = Infinity;
  for (const d of doors) {
    const away = Math.hypot(x - d.at.x, z - d.at.z);
    const near = d.zone ? x >= d.zone[0] && x <= d.zone[2] && z >= d.zone[1] && z <= d.zone[3] : away <= d.radius;
    if (near && Math.abs(y - d.at.y) < LEVELS && away < bestD) [best, bestD] = [d, away];
  }
  return best;
}

/** The prompt's words at a door (the Unity walk's: "Back to the campus" out of a building). */
export const doorPrompt = (d: Door) => (d.to === CAMPUS ? "Back to the campus" : `Enter ${d.name}`);

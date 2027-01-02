import { dormRoomPlacement, localToSuite, solveSuite, type Frame, type InteriorManifest } from "../suiteLayout.ts";

/**
 * The buildings' floor plans on Places (port item 24, part 2; the Unity walk's CampusFloorPlan and CampusAtlas's hall
 * maps): a sheet for each floor of the reference's buildings, its rooms where its suite puts them (solveSuite: the
 * reference's own layout, one space per building), drawn from above by scripts/make_campus_plans.py from the rooms' GLBs
 * as Unity draws a hall's plan (floors filled, what stands on them as lines) and served as small pictures
 * (`live/campus-mirror/plans/`, the user, 2026-12-30). No three.js and nothing of the page here (floors.test.mjs).
 *
 * Space: a sheet's is its suite's (the reference's, glTF's: x as the site has it). A sheet's picture is that space seen
 * from straight above, turned so `up` (a direction on the floor, x and z) is its top.
 */

export interface FloorDef {
  /** Its sheet's id (Places), and its picture's name. */
  id: string;
  title: string;
  /** The reference's building it's a floor of (`SUITES`). */
  suite: string;
  /** The direction on the floor (x, z) that's the picture's top: each turned to lie wide, its way in from outdoors low or right. */
  up: [number, number];
}

/**
 * The four floors: the school's ground floor (foyer, lobby, classroom corridor, stairs, classroom); its 2nd floor (the
 * 2F hallway, the club room, the lesson room, and the club building's lobby the stairs come up from, a floor below);
 * the dormitory's ground floor (entrance, lounge, stairs) and its 2nd (the corridor and the members' rooms).
 */
export const FLOORS: readonly FloorDef[] = [
  { id: "school_1f", title: "School 1F", suite: "school", up: [0, -1] },
  { id: "school_2f", title: "School 2F", suite: "club", up: [0, -1] },
  { id: "dorm_1f", title: "Dormitory 1F", suite: "dorm1f", up: [1, 0] },
  { id: "dorm_2f", title: "Dormitory 2F", suite: "dorm2f", up: [1, 0] },
];

/** A room on a floor: where its suite puts it, and whether it's drawn (on the floor's level; else a node only). */
export interface FloorRoom {
  scene: string;
  frame: Frame;
  drawn: boolean;
}

/** How far off the floor's level a room's floor may be and still be drawn on it (m: club_1f is 3.2 below the 2F hallway). */
const LEVEL = 0.5;

/** A floor's rooms: every member of its suite (the reference's default scenes), where the suite puts it. */
export function floorRooms(floor: FloorDef, manifest: InteriorManifest | null): FloorRoom[] {
  const solved = solveSuite(floor.suite, manifest);
  return Object.entries(solved.placed).map(([scene, frame]) => ({ scene, frame, drawn: Math.abs(frame.y) < LEVEL }));
}

/** Which floor a reference room is on, by its suite (the music halls are on none). */
export function floorOfSuite(suite: string | undefined): FloorDef | null {
  return FLOORS.find((f) => f.suite === suite) ?? null;
}

/** A floor's picture as the exporter wrote it (`plans.json`): its file, its top, and where it lies (m) in its sheet's terms. */
export interface FloorPlan {
  file: string;
  up: [number, number];
  /** Its top left corner and size, in metres across and down the sheet (`onSheet`). */
  lo: [number, number];
  size: [number, number];
  /** Its size (px). */
  width: number;
  height: number;
}

/** `plans.json`: the floors' pictures by sheet id. */
export interface FloorPlans {
  version: number;
  floors: Record<string, FloorPlan>;
}

/**
 * Where a point on the floor (x, z) lands on a sheet with `up` at its top: metres across (to the right) and down. Seen
 * from above in the site's space (right-handed, y up), the right of `up` is (−up.z, up.x): with −z up, +x is right.
 */
export function onSheet(up: readonly [number, number], x: number, z: number): [number, number] {
  return [-up[1] * x + up[0] * z, -(up[0] * x + up[1] * z)];
}

/** A point on the floor (x, z) on a plan: 0-1 across from the left, 0-1 down from the top. */
export const planUv = (p: FloorPlan) => (x: number, z: number): [number, number] => {
  const [sx, sy] = onSheet(p.up, x, z);
  return [(sx - p.lo[0]) / p.size[0], (sy - p.lo[1]) / p.size[1]];
};

/** Her arrow's turn on a sheet with `up` at its top for a yaw (rad, 0 faces +z), drawn pointing down at 0. */
export function arrowTurnOn(up: readonly [number, number], yaw: number): number {
  const [sx, sy] = onSheet(up, Math.sin(yaw), Math.cos(yaw));
  return Math.atan2(-sx, sy);
}

/** A room's middle in its suite (x, z): the middle of its bounds (the manifest's, in its own space), else its frame's origin. */
export function roomMiddle(room: FloorRoom, bounds?: { min: number[]; max: number[] }): [number, number] {
  if (!bounds) return [room.frame.x, room.frame.z];
  const p = localToSuite(room.frame, (bounds.min[0] + bounds.max[0]) / 2, 0, (bounds.min[2] + bounds.max[2]) / 2);
  return [p.x, p.z];
}

/**
 * Behind one of the dorm corridor's own doors (Kozue's and Megumi's rooms, doors.ts GAME_ROOM_DOORS: the game's rooms,
 * not in the suite): where a dorm room would stand there, its middle (x, z), as the reference's rooms behind the
 * corridor's doors are placed (suite-layout.js TA). `doorZ` is the door's z in the corridor; `middle` a reference dorm
 * room's middle in its own space (`roomMiddle`'s, from its bounds).
 */
export function behindDormDoor(door: number, doorZ: number, middle: [number, number]): [number, number] {
  const p = localToSuite(dormRoomPlacement(door, doorZ).frame, middle[0], 0, middle[1]);
  return [p.x, p.z];
}

/** Every floor's rooms, for the exporter (scripts/make_campus_plans.py reads this as JSON). */
export function floorsForExport(manifest: InteriorManifest | null) {
  return FLOORS.map((f) => ({ ...f, rooms: floorRooms(f, manifest) }));
}

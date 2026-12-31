import { CAMPUS, PLACES, placeOf, type Place } from "../places.ts";
import { OUTDOOR_PORTALS, STAIR_HANDOFFS, localToSuite } from "../suiteLayout.ts";
import { toWalk } from "../referenceSpace.ts";
import { councilDoors, gameRoomDoors, GAME_ROOM_DOORS } from "../doors.ts";
import type { RoomManifest, RoomMeta } from "../referenceRoom";
import type { AtlasNode, AtlasSheet, DoorKind } from "./atlas.ts";
import { FLOORS, arrowTurnOn, behindDormDoor, floorOfSuite, floorRooms, planUv, roomMiddle, type FloorDef, type FloorPlans } from "./floors.ts";

/**
 * Places' sheets as the walk has them now (CampusAtlas.Build, on track E's place table, places.ts): the campus from above
 * with a node at each of the reference's outdoor doors (OUTDOOR_PORTALS, by the place each leads to: the school foyer's
 * two doors are one node), the members where they are and her arrow while she's on it; in its list the 2nd hall's
 * With×MEETS version after the 2nd hall (it has no door), the off-campus Fes×LIVE venues, and under "Elsewhere" the
 * places the Places list alone reaches. A door into a building with floor plans (floors.ts: the school's two floors, the
 * dormitory's two) opens its floor's sheet instead: each of the floor's rooms a node at its middle (a member's room her
 * face), Kozue's and Megumi's behind their doors, the dormitory's stairs to its other floor, her arrow on the floor she's
 * on. Without the plans (not fetched), the buildings' rooms are under "Elsewhere" as before. A place she can't go to yet
 * is marked closed.
 */

export interface SheetHost {
  /** Where she is (a place's id). */
  place: string;
  playerPlace: () => { x: number; z: number; yaw: number } | null;
  /** The members on the campus now. */
  members: () => { cid: number; x: number; z: number }[];
  canGoTo: (id: string) => boolean;
  /** A room tile's address by its id (the character viewer's room tiles: `/assets/3d/room_thumbs/<id>.webp`). */
  roomThumb: (id: string) => string;
}

/** The floors' plans and what places them: the rooms' manifest (bounds, doors) and a plan picture's address. */
export interface FloorData {
  manifest: Pick<RoomManifest, "entrances"> & { scenes: Pick<RoomMeta, "id" | "portals" | "bounds">[] };
  plans: FloorPlans;
  url: (file: string) => string;
}

/** The picture's look on the campus's sheet (its render, brightened as the minimap's). */
const CAMPUS_LOOK = "brightness(1.25) saturate(0.85)";

/** A door's kind by the place behind it (the reference's buildings as the Unity walk's discs were coloured). */
function kindOf(p: Place): DoorKind {
  const suite = p.suite ?? "";
  if (p.venue || p.id.startsWith("music_hall") || p.id === "31") return "MusicHall";
  if (p.owner || suite.startsWith("dorm") || p.id === "ppadv111_bath") return "Dorm";
  if (suite.startsWith("club")) return "Club";
  if (p.kind === "campus") return "Exit";
  return "School";
}

/** A place's card picture: a game stage's or a story set's room tile (the character viewer's, scripts/render_room_thumbs.mjs). */
function pictureOf(p: Place, thumb: (id: string) => string): string | null {
  if (p.stage) return thumb(p.stage);
  if (p.set) return thumb(p.set.replace(/^ppadv/, ""));
  return null;
}

/** A member's room's name on a map: hers ("Kaho" for Kaho's room). */
const roomOwnerName = (p: Place) => (p.owner ? p.en.replace(/'s room$/, "") : null);

export function campusSheets(
  host: SheetHost,
  picture: { url: string; width: number; height: number; toUv: (x: number, z: number) => [number, number] } | null,
  floors: FloorData | null = null,
): AtlasSheet[] {
  const onCampus = host.place === CAMPUS;
  const here = placeOf(host.place)?.id ?? host.place;
  const node = (p: Place, more: Partial<AtlasNode> = {}): AtlasNode => ({
    id: p.id, label: p.en, sub: p.ja ?? null, kind: kindOf(p), cid: p.owner ?? 0, picture: pictureOf(p, host.roomThumb),
    here: p.id === here, closed: p.id !== here && !host.canGoTo(p.id), ...more,
  });
  const floorSheets = floors ? FLOORS.flatMap((f) => (floors.plans.floors[f.id] ? [floorSheet(f, floors, node, host, here)] : [])) : [];
  /** The floor sheet a place is on (by its building), or null. */
  const sheetOf = (p: Place) => {
    const f = floorOfSuite(p.suite);
    return (f && floorSheets.find((s) => s.id === f.id)) ?? null;
  };
  const mapped = new Set(floorSheets.flatMap((s) => s.nodes.filter((n) => !n.area).map((n) => n.id)));
  /** The floor she's on, and whether she's in a sheet's building: on it, or on a floor its stairs lead to. */
  const onFloor = floorSheets.find((s) => s.nodes.some((n) => n.here && !n.area));
  const inBuilding = (s: AtlasSheet) => !!onFloor && (onFloor === s || s.nodes.some((n) => n.area && n.id === onFloor.id));
  /** The floors a door on the campus already opens (one door each: another into the same floor goes to its own place). */
  const opened = new Set<string>();

  const nodes: AtlasNode[] = [];
  if (!onCampus) nodes.push(node(placeOf(CAMPUS)!, { kind: "Exit", sub: "Back to where you left it", here: false }));
  // the outdoor doors, one node a place they lead to, where they stand in the walk's space (on the school's roof: its
  // stairs' door)
  const doors = new Map<string, [number, number][]>();
  for (const d of OUTDOOR_PORTALS) {
    const w = toWalk(d.outdoor.at[0], d.outdoor.y, d.outdoor.at[1]);
    doors.set(d.targetScene, [...(doors.get(d.targetScene) ?? []), [w.x, w.z]]);
  }
  const entered = new Set<string>();
  for (const [scene, at] of doors) {
    const p = placeOf(scene);
    if (!p) continue;
    entered.add(p.id);
    const mid: [number, number] = [at.reduce((s, a) => s + a[0], 0) / at.length, at.reduce((s, a) => s + a[1], 0) / at.length];
    // (into a building with floor plans: its floor's sheet, ringed where she's somewhere in the building; CampusAtlas's
    // area nodes. The roof's door into the school's stairs stays a door to them: the foyer's opens School 1F)
    const inside = sheetOf(p);
    if (inside && !opened.has(inside.id)) {
      opened.add(inside.id);
      nodes.push(node(p, { at: mid, id: inside.id, area: true, here: inBuilding(inside), closed: false }));
    } else nodes.push(node(p, { at: mid }));
    // (the 2nd hall's With×MEETS version has no door of its own: in the list, after the 2nd hall)
    if (p.id === "music_hall_2") nodes.push(node(placeOf("31")!));
  }
  // the off-campus Fes×LIVE venues, which no door on the campus leads to
  let section: string | null = "Off campus · Fes×LIVE venues";
  for (const p of PLACES.filter((x) => x.venue)) {
    nodes.push(node(p, { section }));
    section = null;
  }
  // elsewhere: the Places list's own places, and the rooms inside buildings with no sheet of their own
  section = "Elsewhere";
  for (const p of PLACES) {
    if (p.venue || p.id === "31" || p.kind === "campus" || p.kind === "minigame" || entered.has(p.id) || mapped.has(p.id)) continue;
    if (p.reach !== "list" && p.reach !== "door") continue;
    nodes.push(node(p, { section }));
    section = null;
  }
  const campus = placeOf(CAMPUS)!;
  return [{
    id: CAMPUS,
    title: "Campus",
    ja: campus.ja ?? null,
    picture: picture && { url: picture.url, width: picture.width, height: picture.height, filter: CAMPUS_LOOK },
    toUv: picture?.toUv ?? (() => [0.5, 0.5]),
    nodes,
    me: onCampus ? host.playerPlace : null,
    members: onCampus ? host.members : undefined,
    // (her arrow, drawn pointing down: the gate, +z, is down on the campus's sheet, +x to the right)
    arrowTurn: (yaw) => -Math.atan2(Math.sin(yaw), Math.cos(yaw)),
  }, ...floorSheets];
}

/**
 * A floor's sheet (CampusAtlas's hall maps, on the reference's buildings): its plan, a node at each of its rooms'
 * middles (a member's room her face, named by her; a room a floor below or above too, as the club building's lobby
 * under the 2F hallway), Kozue's and Megumi's rooms behind their corridor doors, and on the dormitory's floors the stairs'
 * node to the other one.
 */
function floorSheet(
  f: FloorDef,
  floors: FloorData,
  node: (p: Place, more?: Partial<AtlasNode>) => AtlasNode,
  host: SheetHost,
  here: string,
): AtlasSheet {
  const plan = floors.plans.floors[f.id];
  const bounds = new Map(floors.manifest.scenes.map((s) => [s.id, s.bounds]));
  const rooms = floorRooms(f, floors.manifest);
  const nodes: AtlasNode[] = [];
  for (const room of rooms) {
    const p = placeOf(room.scene);
    if (p) nodes.push(node(p, { at: roomMiddle(room, bounds.get(room.scene)), mapLabel: roomOwnerName(p) }));
  }
  if (f.suite === "dorm2f") {
    // (Kozue's and Megumi's: where a reference dorm room would stand behind their doors, its middle as Kaho's)
    const kaho = rooms.find((r) => r.scene === "dorm_room_kaho"), b = bounds.get("dorm_room_kaho");
    const middle: [number, number] = b ? [(b.min[0] + b.max[0]) / 2, (b.min[2] + b.max[2]) / 2] : [0, 0];
    const doors = gameRoomDoors(floors.manifest, "dorm_corridor_day");
    for (const { door, place } of GAME_ROOM_DOORS) {
      const d = doors.find((x) => x.id === `door${door}`), p = placeOf(place);
      if (d && p && kaho) nodes.push(node(p, { at: behindDormDoor(door, d.at.z, middle), mapLabel: roomOwnerName(p) }));
    }
  }
  if (f.suite === "club") {
    // (the council room behind the 2F hallway's middle south door, doors.ts councilDoors; the hallway is the building's
    // anchor, so in its space; not drawn, a node a metre and a half behind the door)
    const door = councilDoors("hallway_2f")[0], p = placeOf("council");
    if (door && p) nodes.push(node(p, { at: [door.at.x, door.at.z + 1.5] }));
  }
  // the dormitory's stairs: its other floor's sheet, at the stairs' end on this one (STAIR_HANDOFFS: the stairs' two ends)
  for (const s of STAIR_HANDOFFS) {
    const [side, other] = f.suite === s.lowerSuite ? [s.a, s.upperSuite] : f.suite === s.upperSuite ? [s.b, s.lowerSuite] : [null, null];
    const to = FLOORS.find((x) => x.suite === other);
    const frame = side && rooms.find((r) => r.scene === side.room)?.frame;
    if (!side || !to || !frame || !floors.plans.floors[to.id]) continue;
    const at = localToSuite(frame, side.at[0], 0, side.at[1]);
    nodes.push({ id: to.id, label: to.title, kind: "Dorm", at: [at.x, at.z], area: true });
  }
  // her arrow while she's in one of its rooms drawn on it (not the club building's lobby under School 2F): where she is
  // in its building's space
  const mine = rooms.find((r) => r.drawn && placeOf(r.scene)?.id === here && placeOf(host.place)?.kind === "room");
  return {
    id: f.id,
    title: f.title,
    ja: null,
    picture: { url: floors.url(plan.file), width: plan.width, height: plan.height },
    toUv: planUv(plan),
    nodes,
    me: mine
      ? () => {
        const p = host.playerPlace();
        if (!p) return null;
        const s = localToSuite(mine.frame, p.x, 0, p.z, p.yaw);
        return { x: s.x, z: s.z, yaw: s.yaw };
      }
      : null,
    arrowTurn: (yaw) => arrowTurnOn(plan.up, yaw),
  };
}

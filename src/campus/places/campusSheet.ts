import { CAMPUS, PLACES, placeOf, type Place } from "../places.ts";
import { OUTDOOR_PORTALS } from "../suiteLayout.ts";
import { toWalk } from "../referenceSpace.ts";
import type { AtlasNode, AtlasSheet, DoorKind } from "./atlas.ts";

/**
 * Places' sheets as the walk has them now (CampusAtlas.Build, on track E's place table, places.ts): the campus from above
 * with a node at each of the reference's outdoor doors (OUTDOOR_PORTALS, by the place each leads to: the school foyer's
 * two doors are one node), the members where they are and her arrow while she's on it; in its list the 2nd hall's
 * With×MEETS version after the 2nd hall (it has no door), the off-campus Fes×LIVE venues, and under "Elsewhere" the
 * places the Places list alone reaches and those inside buildings that have no sheet of their own yet (floor plans come
 * with the rooms loading, port plan item 20). A place she can't go to yet is marked closed.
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

export function campusSheets(host: SheetHost, picture: { url: string; width: number; height: number; toUv: (x: number, z: number) => [number, number] } | null): AtlasSheet[] {
  const onCampus = host.place === CAMPUS;
  const here = placeOf(host.place)?.id ?? host.place;
  const node = (p: Place, more: Partial<AtlasNode> = {}): AtlasNode => ({
    id: p.id, label: p.en, sub: p.ja ?? null, kind: kindOf(p), cid: p.owner ?? 0, picture: pictureOf(p, host.roomThumb),
    here: p.id === here, closed: p.id !== here && !host.canGoTo(p.id), ...more,
  });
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
    // (a door's place is ringed only where she's in it: a building she's somewhere in is its sheet's node, with part 2)
    nodes.push(node(p, { at: mid }));
    // (the 2nd hall's With×MEETS version has no door of its own: in the list, after the 2nd hall)
    if (p.id === "music_hall_2") nodes.push(node(placeOf("31")!));
  }
  // the off-campus Fes×LIVE venues, which no door on the campus leads to
  let section: string | null = "Off campus · Fes×LIVE venues";
  for (const p of PLACES.filter((x) => x.venue)) {
    nodes.push(node(p, { section }));
    section = null;
  }
  // elsewhere: the Places list's own places, and the rooms inside buildings with no sheet of their own yet
  section = "Elsewhere";
  for (const p of PLACES) {
    if (p.venue || p.id === "31" || p.kind === "campus" || p.kind === "minigame" || entered.has(p.id)) continue;
    if (p.reach !== "list" && p.reach !== "door") continue;
    nodes.push(node(p, { section }));
    section = null;
  }
  const campus = placeOf(CAMPUS)!;
  return [{
    id: CAMPUS,
    title: "Campus",
    ja: campus.ja ?? null,
    picture: picture && { url: picture.url, width: picture.width, height: picture.height },
    toUv: picture?.toUv ?? (() => [0.5, 0.5]),
    nodes,
    me: onCampus ? host.playerPlace : null,
    members: onCampus ? host.members : undefined,
    // (her arrow, drawn pointing down: the gate, +z, is down on the campus's sheet, +x to the right)
    arrowTurn: (yaw) => -Math.atan2(Math.sin(yaw), Math.cos(yaw)),
  }];
}

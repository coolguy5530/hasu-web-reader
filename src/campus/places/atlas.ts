/**
 * Places as a map (a port of the Unity walk's CampusAtlas.cs: its model and its layout; PlacesMap.tsx draws it), the way
 * an MMO's world map works: a sheet for the campus from above, with a node where each door stands, and a sheet for each
 * building that has a floor plan; beside it the place picked and every place in a list. Nothing of the page in this file
 * (atlas.test.mjs).
 *
 * The places and their doors are track E's (the port plan's item 19, the reference's suite-layout.js with D1): until they
 * come, the campus's sheet has none and its list says so; `Sheet.nodes` is where they go.
 */

/** A door's kind (CampusDoors.DoorKind): its disc's colour, its node's. */
export type DoorKind = "School" | "Dorm" | "MusicHall" | "Club" | "Outdoor" | "Exit";

/** The discs' colours (CampusDoors.ColorFor: the dorm the site's pink, the way back a pale grey), as nodes and dots are drawn. */
const rgb = (r: number, g: number, b: number) => `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`;
export const KIND_COLOURS: Record<DoorKind, string> = {
  Dorm: rgb(1, 0.31, 0.63), School: rgb(0.36, 0.71, 1), MusicHall: rgb(1, 0.72, 0.3), Club: rgb(0.32, 0.85, 0.61),
  Outdoor: rgb(0.7, 0.53, 1), Exit: rgb(0.86, 0.89, 0.96),
};

/** A place on a map, or in its list only (no `at`). */
export interface AtlasNode {
  /** The place it goes to, or for a building the sheet it opens. */
  id: string;
  label: string;
  sub?: string | null;
  /** Its name on the map where it's shorter than the list's ("Kaho" for Kaho's room). */
  mapLabel?: string | null;
  kind: DoorKind;
  /** Where it stands in its sheet's space (x, z), or null for the list only. */
  at?: [number, number] | null;
  /** A building: it opens the sheet `id` instead of going there. */
  area?: boolean;
  /** Whose room it is (her face on the map), or 0. */
  cid?: number;
  /** She's here (in it, or for a building somewhere in it). */
  here?: boolean;
  /** Its card's picture. */
  picture?: string | null;
  /** A heading in the list before it ("Off campus · Fes×LIVE venues", "Elsewhere"). */
  section?: string | null;
  /** She can't go there yet (its place doesn't load: port plan item 20): shown, but a pick does nothing. */
  closed?: boolean;
}

/** One map: the campus, or a building's floor plan. */
export interface AtlasSheet {
  id: string;
  title: string;
  ja?: string | null;
  /**
   * Its picture, its size (px), a CSS filter it's drawn with (the campus's render brightened), and a point in its space
   * on it (0-1 across from the left, 0-1 down from the top).
   */
  picture: { url: string; width: number; height: number; filter?: string } | null;
  toUv: (x: number, z: number) => [number, number];
  nodes: AtlasNode[];
  /** Where she is in its space and her facing (rad, a member's yaw) now, when she's in its place. */
  me?: (() => { x: number; z: number; yaw: number } | null) | null;
  /** The members on it now. */
  members?: () => { cid: number; x: number; z: number }[];
  /** Her arrow's turn for a yaw on this sheet (rad, 0 drawn pointing down). */
  arrowTurn: (yaw: number) => number;
}

/** What the list calls a sheet's places. */
export const listTitle = (s: AtlasSheet, campusId: string) =>
  s.id === campusId ? "Places on the campus" : `Places in the ${s.title.charAt(0).toLowerCase()}${s.title.slice(1)}`;

/** A node's name on its map: its short name, else its name with › for a building. */
export const nameOnMap = (n: AtlasNode) => n.mapLabel ?? n.label + (n.area ? "  ›" : "");

/** What the card says a pick does. */
export const cardHint = (n: AtlasNode) =>
  n.area ? (n.here ? "You're in here · open its map" : "Open its map") : n.here ? "You are here" : n.closed ? "Not open yet" : "Go here";

/** A node laid out on the map (px): where it's drawn, its radius, its name's box. */
export interface Placed {
  i: number;
  spot: [number, number];
  px: [number, number];
  r: number;
  label?: { x: number; y: number; w: number; h: number };
}

/** A node's radius on the map (px): a member's room her face, a building a rounded square, a place a dot. */
export const radiusOf = (n: AtlasNode) => (n.cid ? 23 : n.area ? 22 : 16);

/**
 * The nodes where they stand on a map `size` px across, pushed apart where they'd cover each other (40 passes; the
 * Unity walk's Arrange), each with a line back to its spot where it moved.
 */
export function spread(nodes: AtlasNode[], sheet: AtlasSheet, size: [number, number]): Placed[] {
  const shown: Placed[] = [];
  nodes.forEach((n, i) => {
    if (!n.at) return;
    const [u, v] = sheet.toUv(n.at[0], n.at[1]);
    const spot: [number, number] = [u * size[0], v * size[1]];
    shown.push({ i, spot, px: [...spot], r: radiusOf(n) });
  });
  for (let pass = 0; pass < 40; pass++) {
    let moved = false;
    for (let a = 0; a < shown.length; a++) {
      for (let b = a + 1; b < shown.length; b++) {
        const A = shown[a], B = shown[b];
        const dx = B.px[0] - A.px[0], dy = B.px[1] - A.px[1];
        const want = A.r + B.r + 8, have = Math.hypot(dx, dy);
        if (have >= want) continue;
        const [ux, uy] = have > 0.01 ? [dx / have, dy / have] : [Math.cos(a + b), Math.sin(a + b)];
        const push = (want - have) / 2;
        A.px = [A.px[0] - ux * push, A.px[1] - uy * push];
        B.px = [B.px[0] + ux * push, B.px[1] + uy * push];
        moved = true;
      }
    }
    if (!moved) break;
  }
  return shown;
}

interface Box { x: number; y: number; w: number; h: number }
const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const inside = (r: Box, size: [number, number]) => r.x >= 6 && r.y >= 6 && r.x + r.w <= size[0] - 6 && r.y + r.h <= size[1] - 6;

/**
 * Each name where it covers the least of the nodes and the names placed before it, inside the map: beside its node, away
 * from the map's middle first (above in its top half, below in its bottom half), clear of the other nodes so it reads as
 * its own (the Unity walk's Arrange). `measure` gives a name's box (w, h px).
 */
export function placeLabels(placed: Placed[], size: [number, number], measure: (i: number) => [number, number]) {
  const taken: Box[] = placed.map((p) => ({ x: p.px[0] - p.r, y: p.px[1] - p.r, w: 2 * p.r, h: 2 * p.r }));
  const near = (p: Placed): Box => ({ x: p.px[0] - p.r - 14, y: p.px[1] - p.r - 14, w: 2 * (p.r + 14), h: 2 * (p.r + 14) });
  for (const p of placed) {
    const [w, h] = measure(p.i);
    const [x, y] = p.px, r = p.r, gap = 4;
    const below = { x: x - w / 2, y: y + r + gap, w, h }, above = { x: x - w / 2, y: y - r - gap - h, w, h };
    const right = { x: x + r + gap + 2, y: y - h / 2, w, h }, left = { x: x - r - gap - 2 - w, y: y - h / 2, w, h };
    const shift = (b: Box, dx: number) => ({ ...b, x: b.x + dx });
    const tries = y < size[1] / 2
      ? [above, below, right, left, shift(above, w / 2), shift(above, -w / 2), shift(below, w / 2), shift(below, -w / 2)]
      : [below, above, right, left, shift(below, w / 2), shift(below, -w / 2), shift(above, w / 2), shift(above, -w / 2)];
    let best = tries[0], cost = Infinity;
    for (const t of tries) {
      const c = (inside(t, size) ? 0 : 1e7) + taken.reduce((s, o) => s + overlap(o, t), 0)
        + placed.filter((o) => o !== p).reduce((s, o) => s + overlap(near(o), t), 0) / 2;
      if (c < cost) [cost, best] = [c, t];
    }
    taken.push(best);
    p.label = best;
  }
}

/**
 * To the nearest node on the map to the right (+1) or left (-1) of the one picked (CampusAtlas.Toward: across counts once,
 * up and down twice); from a node in the list only, the first on the map. The node's index, or null for none that way.
 */
export function toward(placed: Placed[], from: number, side: 1 | -1): number | null {
  const at = placed.find((p) => p.i === from);
  if (!at) return placed[0]?.i ?? null;
  let best: number | null = null, cost = Infinity;
  for (const p of placed) {
    if (p === at) continue;
    const dx = p.px[0] - at.px[0], dy = p.px[1] - at.px[1];
    if (dx * side <= 0.5) continue;
    const c = Math.abs(dx) + 2 * Math.abs(dy);
    if (c < cost) [cost, best] = [c, p.i];
  }
  return best;
}

/** How much wider than its frame a zoomed sheet can be drawn. */
export const MAX_ZOOM = 5;

/**
 * A sheet's size in its frame (px): fitted whole, as the Unity walk's Arrange; but where that leaves it a short strip in
 * a tall frame (a phone held upright: the campus fitted to 358 px across is 190 px high, its seven names on each other,
 * hasu-campus #209), drawn to the frame's height instead, at most MAX_ZOOM times as wide, to pan sideways. `pans` when
 * it's wider than the frame.
 */
export function fitSheet(frame: [number, number], aspect: number): { w: number; h: number; pans: boolean } {
  const [fw, fh] = frame;
  if (!(fw > 0) || !(fh > 0) || !(aspect > 0)) return { w: 0, h: 0, pans: false };
  const w = Math.min(fw, fh * aspect);
  if (w / aspect >= 0.6 * fh) return { w, h: w / aspect, pans: false };
  const zw = Math.min(fh * aspect, MAX_ZOOM * fw);
  return { w: zw, h: zw / aspect, pans: zw > fw + 0.5 };
}

/**
 * Where a panning sheet's view scrolls to (px from its left) to show `x`: as it is (`scroll`) while `x` is in it with
 * `margin` to spare, else (or with no `scroll`) with `x` in the middle; inside the sheet's ends.
 */
export function panTo(x: number, scroll: number | null, view: number, width: number, margin = 48): number {
  const max = Math.max(0, width - view);
  if (scroll !== null && x >= scroll + margin && x <= scroll + view - margin) return Math.min(max, Math.max(0, scroll));
  return Math.min(max, Math.max(0, x - view / 2));
}

/** The sheet she starts on: the building she's in, else the campus (the first). */
export const startSheet = (sheets: AtlasSheet[], campusId: string) =>
  sheets.find((s) => s.id !== campusId && s.nodes.some((n) => n.here)) ?? sheets[0] ?? null;

/**
 * The area the campus's sheet shows (m, the walk's space: x from the dorm to the 2nd music hall, z from the outdoor stage
 * past the gate): the Unity walk's CampusArea (Rect −75..185 × −55..110, its space this one mirrored in x) widened to take
 * in every one of the reference's outdoor doors, which reach past it on three sides (the 2nd hall's O3_5 at x 183, the
 * club building's O7 at z 100, the dorm's O6 far west at x −349, z 231).
 */
export const CAMPUS_AREA = { minX: -365, maxX: 200, minZ: -55, maxZ: 245 };
/** How many pixels a metre on the campus's sheet. */
export const CAMPUS_PX_PER_M = 3;

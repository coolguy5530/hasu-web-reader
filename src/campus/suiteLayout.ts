/**
 * How the reference's rooms join (port plan item 19, docs/campus.md "Places"): hoo-knows' campus archive's
 * `viewer/suite-layout.js` (its `?seamless` preview, fetched 2026-12-30 into the private backup's
 * `site/preview/transitions/`), ported line for line with types, with its owner's permission (the user, 2026-12-29; the
 * port plan's D2). Its rooms are joined in "suites" (one shared space per building, every door closing), its outdoor
 * doors map the campus onto the room behind each, and `DOOR_SPECS` measures every door. Its comments are kept; "page/
 * app.js" is the withdrawn 蓮を散歩 site's own code, which the reference ported.
 *
 * Space: the reference's, glTF's (the walk's stage space: stage 38 with x as the site has it). Yaw 0 faces +z, π/2 faces
 * +x.
 */

const PI = Math.PI;

/** j0: wrap an angle into (-PI, PI]. */
export function wrapAngle(a: number): number {
  a = (a + PI) % (PI * 2);
  return a <= 0 ? a + PI : a - PI;
}

/** nm: rotate (x, z) by yaw. */
export function rotateXZ(x: number, z: number, yaw: number): [number, number] {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [x * c + z * s, -x * s + z * c];
}

/** A room's place in a suite (or a point with a heading). */
export interface Frame {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** Cs: a member's local point into suite space. */
export function localToSuite(frame: Frame, x: number, y: number, z: number, yaw = 0): Frame {
  const [rx, rz] = rotateXZ(x, z, frame.yaw);
  return { x: frame.x + rx, y: frame.y + y, z: frame.z + rz, yaw: wrapAngle(yaw + frame.yaw) };
}

/** Pc: a suite-space point into a member's local space. */
export function suiteToLocal(frame: Frame, x: number, y: number, z: number, yaw = 0): Frame {
  const [rx, rz] = rotateXZ(x - frame.x, z - frame.z, -frame.yaw);
  return { x: rx, y: y - frame.y, z: rz, yaw: wrapAngle(yaw - frame.yaw) };
}

/**
 * An exterior doorway's campus side: where (x, z), its floor, `inYaw` the heading from the doorway out onto the campus
 * (it turns onto the room side's `out`: O1a's is 0, +z, away from the school) and `outYaw` the one back in; its size.
 */
export interface OutdoorSide {
  at: [number, number];
  y: number;
  inYaw: number;
  outYaw: number;
  w: number;
  h: number;
}

/** An exterior doorway's room side, in the room's own space: where, its floor, the heading out. */
export interface IndoorSide {
  at: [number, number];
  y: number;
  out: number;
}

export interface OutdoorPortal {
  id: string;
  label: string;
  outdoor: OutdoorSide;
  leafNames: [string, string];
  backName: string | null;
  targetScene: string;
  indoor: IndoorSide;
  preloadRadius: number;
  /** A solved suite position of the room side, where given (else `indoor`). */
  world?: { x: number; y: number; z: number; out: number };
}

export interface PortalTransform {
  turn: number;
  nO: [number, number];
  nI: [number, number];
  toIn(x: number, y: number, z: number): [number, number, number];
  toOut(x: number, y: number, z: number): [number, number, number];
  outO(x: number, z: number): number;
  outI(x: number, z: number): number;
}

/**
 * _3: transform between the outdoor campus and the interior side of an exterior doorway.
 * portal.outdoor = { at:[x,z], y, inYaw }; the interior side is portal.world ({x,y,z,out}, e.g. a solved suite position)
 * or else portal.indoor ({ at:[x,z], y, out }, in the target scene's local space).
 */
export function makeOutdoorPortalTransform(portal: Pick<OutdoorPortal, "outdoor" | "indoor" | "world">): PortalTransform {
  const e = portal.outdoor;
  const w = portal.world ?? { x: portal.indoor.at[0], y: portal.indoor.y, z: portal.indoor.at[1], out: portal.indoor.out };
  const turn = w.out - e.inYaw, c = Math.cos(turn), s = Math.sin(turn);
  const nO: [number, number] = [Math.sin(e.inYaw), Math.cos(e.inYaw)], nI: [number, number] = [Math.sin(w.out), Math.cos(w.out)];
  return {
    turn, nO, nI,
    toIn(x, y, z) { const u = x - e.at[0], f = z - e.at[1]; return [w.x + u * c + f * s, y - e.y + w.y, w.z - u * s + f * c]; },
    toOut(x, y, z) { const u = x - w.x, f = z - w.z; return [e.at[0] + u * c - f * s, y - w.y + e.y, e.at[1] + u * s + f * c]; },
    outO: (x, z) => (x - e.at[0]) * nO[0] + (z - e.at[1]) * nO[1],
    outI: (x, z) => (x - w.x) * nI[0] + (z - w.z) * nI[1],
  };
}

// ---- suites -------------------------------------------------------------------------------------------------------

/** One side of a door: its room, where in the room (x, z), its floor, the heading through it out of the room, its width. */
export interface DoorSide {
  room: string;
  at: [number, number];
  y: number;
  out: number;
  w: number;
  dormDoor?: number;
}

export interface SuiteDoor {
  id: string;
  passage: boolean;
  a: DoorSide;
  b: DoorSide;
  dormDoor?: number;
}

export interface SuiteMember {
  variants?: string[];
  dormDoor?: number;
}

export interface Suite {
  id: string;
  anchor: string;
  members: Record<string, SuiteMember>;
  doors: SuiteDoor[];
}

const side = (room: string, at: [number, number], y: number, out: number, w: number, extra: Partial<DoorSide> = {}): DoorSide =>
  ({ room, at, y, out, w, ...extra });

const Wx = Math.atan2(7.8, 29.2), Rc = Math.cos(Wx), Cc = Math.sin(Wx);
const M6 = (n: number, t: number): [number, number] => [n * Rc - t * Cc, -17.8 + n * Cc + t * Rc];

/** Dorm corridor door number -> [room scene, default door z in dorm_corridor_day]. Doors <= 17 are on the +x side. */
export const DORM_DOORS: Record<number, [string, number]> = {
  7: ["dorm_room_tsuzuri", -9.264], 8: ["dorm_room_sayaka", -5.955], 11: ["dorm_room_rurino", 6.494],
  21: ["dorm_room_ceras", 12.576], 22: ["dorm_room_izumi", 9.266], 23: ["dorm_room_kaho", 5.956],
  25: ["dorm_room_ginko", -3.185], 26: ["dorm_room_kosuzu", -6.494], 27: ["dorm_room_hime", -9.803],
};
/** Where the door is inside every dorm_room_* scene (manifest portals). */
export const DORM_ROOM_DOOR = { at: [-3.77, 0.475] as [number, number], y: 0, out: -PI / 2, w: 0.95 };

export const SUITES: Record<string, Suite> = {
  club: {
    id: "club", anchor: "hallway_2f",
    members: { hallway_2f: {}, club_1f: {}, clubroom_default: { variants: ["clubroom_daylight"] }, lessonroom: {} },
    doors: [
      { id: "P1", passage: true, a: side("hallway_2f", [3.8, -0.35], -1.93, -PI / 2, 1.2), b: side("club_1f", [3.8, -0.35], 1.27, PI / 2, 1.2) },
      { id: "L11", passage: false, a: side("hallway_2f", [4.4595, 1.81], 0, 0, 0.79), b: side("clubroom_default", [3.01, 4.5905], 0, PI / 2, 0.79) },
      // The practice room; page/app.js has it nowhere in the building. Of the hallway's doors this one, in the south wall, has room for it
      // behind it, nothing in front of it, and its hinge on the side where the practice room's own door has it.
      { id: "L12", passage: false, a: side("hallway_2f", [-17.453, -5.99], 0, PI, 0.79), b: side("lessonroom", [-4.01, -2.1535], 0, -PI / 2, 0.86) },
    ],
  },
  dorm1f: {
    id: "dorm1f", anchor: "lounge_day",
    members: { lounge_day: { variants: ["lounge_night"] }, dorm_entrance: {}, dorm_stair: {} },
    doors: [
      { id: "L2", passage: false, a: side("lounge_day", [1.385, 17.444], 0, Math.atan2(-0.0411, 0.9992), 1.82), b: side("dorm_entrance", [-3.4, -4.45], 0, PI, 1.82) },
      { id: "L14", passage: false, a: side("lounge_day", [3.698, -13.085], 0, Math.atan2(0.0637, -0.998), 1.82), b: side("dorm_stair", [-1.31, 25.19], 0, PI / 2, 1.82) },
    ],
  },
  dorm2f: {
    id: "dorm2f", anchor: "dorm_corridor_day",
    members: {
      dorm_corridor_day: { variants: ["dorm_corridor_night", "dorm_corridor_izumi"] },
      ...Object.fromEntries(Object.entries(DORM_DOORS).map(([door, [room]]) => [room, { dormDoor: Number(door) }])),
    },
    doors: [], // built by solveSuite from TA()
  },
  school: {
    id: "school", anchor: "school_lobby",
    members: { school_lobby: {}, school_foyer: {}, classroom_corridor: {}, school_stair: {}, classroom_day: { variants: ["classroom_afternoon", "classroom_sunset"] } },
    doors: [
      { id: "M1", passage: false, a: side("school_lobby", [0, -27.1], 0, 0, 1.44), b: side("school_foyer", [0, -5.0], 0, PI, 1.44) },
      { id: "L5", passage: false, a: side("classroom_corridor", [-23.3, 0.455], 0, -PI / 2, 0.86), b: side("school_lobby", M6(2.55, -12.75 + 0.455), 0, Math.atan2(Rc, Cc), 0.86) },
      { id: "U", passage: true, a: side("classroom_corridor", [-0.17, -2.45], 0, PI, 1.6), b: side("school_stair", [-0.17, -2.45], 0, 0, 1.6) },
      { id: "M2b", passage: false, a: side("classroom_corridor", [-2.495, 2.34], 0, 0, 0.86), b: side("classroom_day", [2.125, -5.11], 0, PI, 0.86) },
      { id: "M2f", passage: false, a: side("classroom_corridor", [-10.115, 2.34], 0, 0, 0.86), b: side("classroom_day", [-5.495, -5.11], 0, PI, 0.86) },
    ],
  },
};
// (`passage` marks the open stairways, which have neither frame nor leaf; everything else is a door: set on each above)

/** Every member and variant scene id -> { suiteId, slotId }. The music halls stand alone and are not in it; SCENE_VARIANTS has them too. */
export const SCENE_TO_SUITE = new Map<string, { suiteId: string; slotId: string }>();
for (const [suiteId, suite] of Object.entries(SUITES)) {
  for (const [slotId, m] of Object.entries(suite.members)) {
    for (const id of [slotId, ...(m.variants ?? [])]) SCENE_TO_SUITE.set(id, { suiteId, slotId });
  }
}

/** Rooms that belong to no suite: entered from outdoors only. */
export const STANDALONE_SCENES: Record<string, SuiteMember> = {
  music_hall: { variants: ["music_hall_autumn", "music_hall_lights"] },
  music_hall_2: { variants: ["music_hall_2_bgp"] },
};

/** Every scene id -> all scenes that are the same room in another light, itself included, the default first. One entry: no variants. */
export const SCENE_VARIANTS = new Map<string, readonly string[]>();
for (const members of [...Object.values(SUITES).map((s) => s.members), STANDALONE_SCENES]) {
  for (const [id, m] of Object.entries(members)) {
    const all = Object.freeze([id, ...(m.variants ?? [])]);
    for (const v of all) SCENE_VARIANTS.set(v, all);
  }
}

/** TA: placement of a dorm room behind corridor door `door` at corridor z `doorZ`. */
export function dormRoomPlacement(door: number, doorZ: number) {
  const right = door > 17;
  const oz = right ? doorZ + 0.465 : doorZ - 0.465;
  return {
    right, oz,
    frame: (right ? { x: -5.1, y: 0, z: oz, yaw: PI } : { x: 5.1, y: 0, z: oz, yaw: 0 }) as Frame,
    local: (x: number, z: number): [number, number] => (right ? [-(x + 5.1), oz - z] : [x - 5.1, z - oz]),
    world: (x: number, z: number): [number, number] => (right ? [-5.1 - x, oz - z] : [x + 5.1, z + oz]),
  };
}

/** The part of the reference's rooms manifest (`scene/interiors/manifest.json`) the layout reads: its scenes' portals. */
export interface InteriorManifest {
  scenes: { id: string; portals?: { id: string; pos: [number, number, number] }[] }[];
}

function dormDoorZ(door: number, manifest: InteriorManifest | null): number {
  const corridor = manifest?.scenes?.find((s) => s.id === "dorm_corridor_day");
  const p = corridor?.portals?.find((q) => q.id === `door${door}`);
  return p ? p.pos[2] : DORM_DOORS[door][1];
}

/** A door of a solved suite, with its place in suite space (`out` from room a's side, `w` the narrower side's). */
export interface SolvedDoor extends SuiteDoor {
  world: { x: number; y: number; z: number; out: number; w: number };
}

export interface SolvedSuite {
  id: string;
  anchor: string;
  placed: Record<string, Frame>;
  doors: SolvedDoor[];
  warnings: string[];
}

/** Xx: place every member of a suite relative to its anchor; checks every door closes. */
export function solveSuite(suiteId: string, manifest: InteriorManifest | null = null): SolvedSuite {
  const suite = SUITES[suiteId];
  if (!suite) throw new Error(`unknown suite ${suiteId}`);
  const placed: Record<string, Frame> = { [suite.anchor]: { x: 0, y: 0, z: 0, yaw: 0 } };
  const warnings: string[] = [];
  let doors = suite.doors;
  if (suiteId === "dorm2f") {
    doors = Object.entries(DORM_DOORS).map(([d, [room]]) => {
      const door = Number(d), doorZ = dormDoorZ(door, manifest), ta = dormRoomPlacement(door, doorZ);
      placed[room] = ta.frame;
      return {
        id: `door${door}`, passage: false, dormDoor: door,
        a: side("dorm_corridor_day", [ta.right ? -1.31 : 1.31, doorZ], 0, ta.right ? -PI / 2 : PI / 2, 0.95, { dormDoor: door }),
        b: side(room, [...DORM_ROOM_DOOR.at], DORM_ROOM_DOOR.y, DORM_ROOM_DOOR.out, DORM_ROOM_DOOR.w, { dormDoor: door }),
      };
    });
  }
  const queue = [...doors];
  let progress = true;
  while (queue.length && progress) {
    progress = false;
    for (let i = 0; i < queue.length; i++) {
      const d = queue[i], ha = Object.hasOwn(placed, d.a.room), hb = Object.hasOwn(placed, d.b.room);
      if (ha && hb) { queue.splice(i--, 1); progress = true; continue; }
      if (ha === hb) continue;
      const [from, room, near, far] = ha ? [placed[d.a.room], d.b.room, d.a, d.b] : [placed[d.b.room], d.a.room, d.b, d.a];
      const p = localToSuite(from, near.at[0], near.y, near.at[1]);
      const yaw = wrapAngle(from.yaw + near.out + PI - far.out);
      const [vx, vz] = rotateXZ(far.at[0], far.at[1], yaw);
      placed[room] = { x: p.x - vx, y: p.y - far.y, z: p.z - vz, yaw };
      queue.splice(i--, 1); progress = true;
    }
  }
  if (queue.length) warnings.push("unconnected doors: " + queue.map((d) => d.id).join(", "));
  for (const slot of Object.keys(suite.members)) if (!placed[slot]) warnings.push(`member ${slot} not placed`);
  const out: SolvedDoor[] = [];
  for (const d of doors) {
    const fa = placed[d.a.room], fb = placed[d.b.room];
    if (!fa || !fb) continue;
    const pa = localToSuite(fa, d.a.at[0], d.a.y, d.a.at[1]), pb = localToSuite(fb, d.b.at[0], d.b.y, d.b.at[1]);
    const dw = Math.abs(d.a.w - d.b.w), dy = Math.abs(pa.y - pb.y), dc = Math.hypot(pa.x - pb.x, pa.z - pb.z);
    const facing = Math.abs(wrapAngle(fa.yaw + d.a.out - (fb.yaw + d.b.out) - PI));
    if (dw > 0.1 + 1e-6) warnings.push(`${d.id} width mismatch ${dw.toFixed(3)} m`);
    if (dy > 0.02 + 1e-6) warnings.push(`${d.id} floor mismatch ${dy.toFixed(3)} m`);
    if (dc > 0.05) warnings.push(`${d.id} centre mismatch ${dc.toFixed(3)} m`);
    if (facing > 1e-6) warnings.push(`${d.id} sides do not face each other (${facing.toFixed(4)} rad)`);
    out.push({ ...d, world: { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2, z: (pa.z + pb.z) / 2, out: wrapAngle(fa.yaw + d.a.out), w: Math.min(d.a.w, d.b.w) } });
  }
  return { id: suiteId, anchor: suite.anchor, placed, doors: out, warnings };
}

export interface StairHandoff extends SuiteDoor {
  lowerSuite: string;
  lowerMember: string;
  upperSuite: string;
  upperMember: string;
  deltaY: number;
  upZone(x: number, y: number, z: number): boolean;
  downZone(x: number, y: number, z: number): boolean;
}

/** Yx: stair hand-off between the dorm 1F suite (dorm_stair) and the 2F corridor; zones are in dorm_stair-local / corridor coords as in page/app.js. */
export const STAIR_HANDOFFS: StairHandoff[] = [{
  id: "L14_stair", passage: true, lowerSuite: "dorm1f", lowerMember: "dorm_stair", upperSuite: "dorm2f", upperMember: "dorm_corridor_day", deltaY: 3.5,
  a: side("dorm_stair", [-1.25, 26.05], 3.5, PI / 2, 2.6), b: side("dorm_corridor_day", [-2.45, 26], 0, -PI / 2, 2.8), // the stairs' two ends, where only one room is loaded at a time
  upZone: (x, y, z) => x < -6.05 && z > 26.05 && z < 27.55 && y > 1.5,
  downZone: (x, y, z) => x < -6.05 && z > 24.45 && z < 25.75 && y < -1.2,
}];

// ---- outdoor portals (Lc) -------------------------------------------------------------------------------------------
const frameAlong = (x0: number, z0: number, a: number, b: number) => {
  const yaw = Math.atan2(a, b), c = Math.cos(yaw), s = Math.sin(yaw);
  return { yaw, at: (u: number, v = 0): [number, number] => [x0 + c * u + s * v, z0 - s * u + c * v] };
};
const om = Math.atan2(3, 7);
const em = (u: number, v: number): [number, number] => [-343.48 + u * Math.cos(om) + v * Math.sin(om), 243.87 - u * Math.sin(om) + v * Math.cos(om)];
const Kl = 2.991099822159679, jl = [Math.sin(Kl), Math.cos(Kl)];
const O7at: [number, number] = [-166.4552 - 1.5 * jl[0] + 0.1 * jl[1], 98.1127 - 1.5 * jl[1] - 0.1 * jl[0]];
const ff = frameAlong(-102.62, 74.17, -0.5889, 0.8082);
// The 2nd hall's row of 18 doors, number n = 1..18 (page/app.js k6 and Kx).
const o3 = frameAlong(180.5, 30.95, -0.966, -0.259), O3at = (n: number) => o3.at(-0.435 + 2.128 * (n - 10), 0.03 - 0.0022 * (n - 10));
const O8yaw = -0.2592, O8at: [number, number] = [29.65 - 2.5 * Math.sin(0.2592), -26.2 + 2.5 * Math.cos(0.2592)];

const portal = (id: string, label: string, at: [number, number], y: number, inYaw: number, w: number, h: number, back: boolean, targetScene: string, indoor: IndoorSide): OutdoorPortal => ({
  id, label, outdoor: { at, y, inYaw, outYaw: inYaw + PI, w, h },
  leafNames: [`door-leaf-${id}L`, `door-leaf-${id}R`], backName: back ? `door-back-${id}` : null,
  targetScene, indoor, preloadRadius: 14,
});

// Doors that join the same two scenes have to agree on one rigid transform between them (tools/test-suite-layout.mjs checks it): with two that do not,
// walking in by one and out by the other would put you somewhere else. Where the buildings disagree, only one door is open.
export const OUTDOOR_PORTALS: OutdoorPortal[] = [
  portal("O1a", "School Foyer", [-1.46, -16.98], 0.61, 0, 2.7, 2.05, true, "school_foyer", { at: [-1.525, 5], y: 0, out: 0 }),
  portal("O1b", "School Foyer", [1.46, -16.98], 0.61, 0, 2.7, 2.05, true, "school_foyer", { at: [1.525, 5], y: 0, out: 0 }),
  // The hall has two doors and a wall between them, 19 m from end to end, where the front has three doors within 9 m: only one of them can fit. O2a
  // is open; O2b and O2c stay shut.
  portal("O2a", "Music Hall", ff.at(-4.37, 0), -11.41, ff.yaw, 2.34, 2.56, true, "music_hall", { at: [-9.48, 42.8], y: -1.272, out: 0 }),
  // Nobody has seen the 2nd hall's foyer, so of its eighteen front doors the one opposite the hall's left door (O3a in page/app.js) leads straight
  // there. The hall's right door is turned 134 degrees against it, so no front door can lead there as well: 14 stays shut like all the others.
  portal("O3_5", "2nd Music Hall", O3at(5), 2.41, o3.yaw, 2, 1.98, true, "music_hall_2", { at: [-15.73, 20.92], y: 0.05, out: Math.atan2(-0.92, -0.391) }),
  portal("O6", "Dormitory entrance", em(0, -13.68), -15.4, om, 1.96, 2.13, true, "dorm_entrance", { at: [-3.4, 4], y: 0, out: 0 }),
  portal("O7", "Club Building 1F Lobby", O7at, -12.15, Kl, 2, 2, true, "club_1f", { at: [-0.6, -5.7], y: 0, out: PI }),
  // Indoors the door is at the end of the porch in school_stair.glb, at the place that page/app.js has it on the 4th floor; our stairs leave out three storeys.
  portal("O8", "School Stairs (rooftop)", O8at, 14.5, O8yaw, 1.94, 1.98, true, "school_stair", { at: [0.627, -0.517], y: 3.4725, out: 0 }),
];

/**
 * How the campus and the room behind an exterior door map onto each other for the viewer: { turn, toIn, toOut } as in makeOutdoorPortalTransform().
 * The two foyer doors are 6.5 cm off their indoor counterparts, one each way. The doors of a room share the mean of their transforms, so whichever
 * you take, you walk in the same space. For a room with one door it is that door's own transform.
 */
export function makeOutdoorRoomTransform(portal: OutdoorPortal, portals: OutdoorPortal[] = OUTDOOR_PORTALS) {
  const tf = makeOutdoorPortalTransform(portal), own = tf.toOut(0, 0, 0);
  const all = portals.filter((p) => p.targetScene === portal.targetScene).map((p) => makeOutdoorPortalTransform(p).toOut(0, 0, 0));
  const off = own.map((v, k) => v - all.reduce((sum, o) => sum + o[k], 0) / all.length);
  return {
    turn: tf.turn,
    toIn: (x: number, y: number, z: number) => tf.toIn(x + off[0], y + off[1], z + off[2]),
    toOut: (x: number, y: number, z: number) => tf.toOut(x, y, z).map((v, k) => v - off[k]) as [number, number, number],
  };
}

/** A way out of a room, as its own space has it. */
export interface RoomDoor {
  at: [number, number];
  y: number;
  out: number;
  w: number;
}

/**
 * Every way out of a room, as its own space has it: door id -> { at: [x, z], y, out (the heading that leads out), w }. For a room that is loaded alone;
 * the manifest's portals say where these doors lead, but not which way they face.
 */
export function roomDoors(sceneId: string, manifest: InteriorManifest | null = null): Map<string, RoomDoor> {
  const ref = SCENE_TO_SUITE.get(sceneId), slot = ref?.slotId, out = new Map<string, RoomDoor>();
  for (const d of [...(ref ? solveSuite(ref.suiteId, manifest).doors : []), ...STAIR_HANDOFFS]) for (const s of [d.a, d.b]) if (s.room === slot) out.set(d.id, { at: s.at, y: s.y, out: s.out, w: s.w });
  for (const p of OUTDOOR_PORTALS) if (SCENE_VARIANTS.get(p.targetScene)!.includes(sceneId)) out.set(p.id, { ...p.indoor, w: p.outdoor.w });
  return out;
}

// ---- door leaves ------------------------------------------------------------------------------------------------------
// A door's own frame: origin on the floor in the middle of the doorway, y up, n = (sin out, cos out) through the door and t = (cos out, -sin out)
// along it, which is a three.js group at that point with rotation.y = out, t being its x and n its z. For a suite door `out` is door.world.out, so
// n runs from room a to room b. For an exterior door n runs outdoors: rotation.y is outdoor.inYaw on the campus and indoor.out in the room.
const LEAF_THICKNESS = 0.04;

export interface LeafPrism {
  center: [number, number, number];
  size: [number, number, number];
  yaw: number;
  hinge: [number, number] | null;
  corners: [number, number][];
}

interface LeafShape {
  w: number;
  h: number;
  doubleLeaf: boolean;
  swing: number;
  hingeSide: number;
  slide: number;
}

/**
 * The leaves of a door as boxes in the door's frame, `open` from 0 (shut) to 1. Each has center [t, y, n], size [width, height, thickness],
 * yaw (the box's rotation.y; its local x runs along the leaf), hinge [t, n] (null for a sliding door) and corners, its plan as four [t, n].
 */
export function doorLeafPrisms({ w, h, doubleLeaf, swing, hingeSide, slide }: LeafShape, open = 1): LeafPrism[] {
  const box = (width: number, t: number, n: number, yaw: number, hinge: [number, number] | null): LeafPrism => {
    const c = Math.cos(yaw), s = Math.sin(yaw), k = LEAF_THICKNESS / 2;
    return {
      center: [t, h / 2, n], size: [width, h, LEAF_THICKNESS], yaw, hinge,
      corners: ([[-width / 2, -k], [width / 2, -k], [width / 2, k], [-width / 2, k]] as [number, number][]).map(([x, z]) => [t + x * c + z * s, n - x * s + z * c]),
    };
  };
  if (slide) return [box(w, slide * w * open, 0, 0, null)];
  const width = doubleLeaf ? w / 2 : w, angle = Math.abs(swing) * open;
  return (doubleLeaf ? [-1, 1] : [hingeSide]).map((s) => {
    const t = -s * Math.cos(angle), n = Math.sign(swing) * Math.sin(angle), hinge: [number, number] = [s * w / 2, 0]; // from the hinge along the leaf
    return box(width, hinge[0] + t * width / 2, n * width / 2, Math.atan2(-n, t), hinge);
  });
}

/** A shut leaf (or pair) modelled in a room: what has to go for the doorway to be open. */
export interface ModelledLeaf {
  w: number;
  h: number;
  t: number;
  inset?: number;
  framed?: boolean;
  color?: number;
}

export interface DoorSpec extends LeafShape {
  leafColor: number;
  glassColor?: number;
  passage: false;
  a: ModelledLeaf | null;
  b: ModelledLeaf | null;
  openPrism: readonly LeafPrism[];
}

const INDOOR_SWING = -1.65, DORM_SWING = -1.84, OUTDOOR_SWING = -1.48; // page/app.js: every door opens towards room a, or indoors
type SpecOptions = Partial<Omit<DoorSpec, "w" | "h" | "leafColor" | "openPrism" | "passage">>;
const doorSpec = (w: number, h: number, leafColor: number, { doubleLeaf = false, hingeSide = 0, slide = 0, swing = slide ? 0 : INDOOR_SWING, a = null, b = null, ...more }: SpecOptions = {}): DoorSpec => {
  const spec = { w, h, leafColor, doubleLeaf, swing, hingeSide, slide, passage: false as const, a, b, ...more };
  return Object.freeze({ ...spec, openPrism: Object.freeze(doorLeafPrisms(spec)) });
};
const double = (w: number, h: number, leafColor: number, more?: SpecOptions) => doorSpec(w, h, leafColor, { doubleLeaf: true, ...more });
const outer = (w: number, h: number, leafColor: number, glassColor: number, a: ModelledLeaf) => double(w, h, leafColor, { swing: OUTDOOR_SWING, glassColor, a });

/**
 * Door id -> its measurements, for every door but the open stairways:
 *   w, h        the clear opening, which the leaves fill when shut. The doors of SUITES may let you walk a little wider or narrower
 *   leafColor   the leaf as seen from room a, or from outdoors; exterior doors also have glassColor
 *   doubleLeaf  two leaves, hinged at both sides; hingeSide is 0 then
 *   swing       the angle of the open leaf in radians, negative towards room a (or indoors); 0 for a sliding door
 *   hingeSide   the hinge is at t = hingeSide * w / 2
 *   slide       sliding doors (the classrooms'): the direction along t in which the leaf goes, by its own width; else 0
 *   a, b        the shut leaf (or pair) modelled in room a and in room b, { w, h, t }, t being its middle: what has to go for the doorway to be
 *               open; null where the room has no door modelled there. An exterior door has `a` only, the one in its room. inset, where given:
 *               how far into that room its door, or what stands before it, sticks out, if further than portal-renderer.js INSET. framed: the other room's
 *               door is modelled larger than the opening here, and what stands beside that would show: the doorway narrows to w and h. Exterior doors always do.
 *               color, where given: of that side; in the dark halls the campus side's white would glow
 *   openPrism   doorLeafPrisms() of the open door: one box, or two for a double door
 * All measured on the vertices of scene/interiors/*.glb and, for exterior doors, on door-back-* and door-leaf-* in scene/raw/scene.json.
 */
export const DOOR_SPECS: Readonly<Record<string, DoorSpec>> = Object.freeze({
  L11: doorSpec(0.79, 1.81, 0x7b522c, { hingeSide: 1, a: { w: 0.792, h: 1.812, t: 0, inset: 0.19 }, b: { w: 0.975, h: 2.2, t: 0 } }),
  L12: doorSpec(0.79, 1.81, 0x7d5129, { hingeSide: 1, a: { w: 0.792, h: 1.811, t: 0, inset: 0.19 }, b: { w: 0.857, h: 1.865, t: 0 } }),
  L2: double(1.8, 2.335, 0x40281d, { a: { w: 1.761, h: 2.881, t: 0, inset: 0.21 }, b: { w: 1.814, h: 2.337, t: 0 } }),
  L14: double(1.334, 2.07, 0x40281d, { a: { w: 1.761, h: 2.881, t: 0, inset: 0.21 }, b: { w: 1.334, h: 2.077, t: 0 } }),
  M1: double(1.44, 2.05, 0xda9149, { a: { w: 1.432, h: 2.05, t: 0 }, b: { w: 1.432, h: 2.05, t: 0 } }),
  L5: doorSpec(0.86, 2.05, 0xd68d46, { hingeSide: -1, b: { w: 0.853, h: 2.05, t: 0 } }), // the corridor has no door here, nor a wall
  M2b: doorSpec(0.9, 1.995, 0xe09d51, { slide: -1, a: { w: 0.906, h: 1.995, t: 0, inset: 0.18, framed: true }, b: { w: 1.172, h: 2.43, t: 0.142 } }),
  M2f: doorSpec(0.9, 1.995, 0xe09d51, { slide: -1, a: { w: 0.906, h: 1.995, t: 0, inset: 0.18, framed: true }, b: { w: 1.176, h: 2.43, t: -0.232, inset: 0.28 } }),
  ...Object.fromEntries(Object.keys(DORM_DOORS).map((n) => [`door${n}`,
    doorSpec(0.796, 2, 0x2f1908, { hingeSide: 1, swing: DORM_SWING, a: { w: 0.796, h: 1.999, t: 0 }, b: { w: 0.811, h: 2.014, t: 0 } })])),
  O1a: outer(2.32, 2.05, 0x85899a, 0x34539a, { w: 2.28, h: 2.15, t: 0 }),
  O1b: outer(2.32, 2.05, 0x85899a, 0x34539a, { w: 2.28, h: 2.15, t: 0 }),
  O2a: outer(2.34, 2.56, 0xcfccd9, 0x4a7482, { w: 2.7, h: 2.7, t: 0, color: 0x2b2320 }),
  O3_5: outer(1.84, 1.98, 0xdde5ec, 0x4f93b8, { w: 2.1, h: 2.68, t: 0, color: 0x3b2016 }),
  O6: outer(1.9, 2.13, 0x8a5434, 0x2d3f47, { w: 1.914, h: 2.127, t: 0 }),
  O7: outer(1.88, 2, 0x222c4a, 0x4f8494, { w: 1.876, h: 2, t: 0 }),
  O8: outer(1.84, 1.98, 0xdfeae8, 0xb4ccc8, { w: 1.84, h: 1.98, t: 0 }),
});

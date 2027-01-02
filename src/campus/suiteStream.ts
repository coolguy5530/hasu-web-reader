import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Ground } from "./ground";
import { createPortalRenderer, drawWithExtras, INSET, prismGeometry, swung, type Portal, type PortalLook } from "./portals";
import { disposeReferenceRoom, loadReferenceRoom, sizeRoomTextures, type LoadedRoom, type RoomManifest, type RoomMeta } from "./referenceRoom";
import { HORIZON, byUrgency, roomBytes, share, speedometer, urgency, type Want } from "./roomScheduler";
import { guestFrame, inHandoffZone, onCap, openStairs, stairCaps, stairPartner, stairsAway, type StairCap, type StairsAway } from "./stairs";
import { DOOR_SPECS, SCENE_TO_SUITE, SUITES, localToSuite, solveSuite, suiteToLocal, type Frame, type SolvedSuite } from "./suiteLayout";

/**
 * Seamless doors between a building's rooms (port plan item 26, D3: after teleport doors): hoo-knows' campus archive's
 * `viewer/suite-manager.js` (its `?seamless` preview; its owner's permission, D2), as the walk has it. The rooms of the
 * suite she's in stream in beside the room she's in, as far as the memory budget goes, those first whose door she could be
 * at soonest (roomScheduler.ts); a door opens once the rooms on both its sides are loaded, and the room behind it is seen
 * through it from the first moment (portals.ts: each other room drawn in a scene of its own, its picture laid over the
 * shut door modelled in the wall, so rooms that overlap in space never show in each other); she walks through, and the
 * room behind becomes the one she's in, with no loading.
 *
 * Unlike the reference, which keeps everything in one "suite space" (its anchor room at the origin) and is seen from her
 * eyes, the walk keeps the room she's in at the origin, in its own space, as every other part of the walk has it (doors,
 * spawns, wardrobes, hosts, the camera's stops), and the others where the suite puts them beside it; walking into
 * another one turns everything round onto that one (`update`'s Switch). Her floor is the rooms' own surfaces (Ground), each
 * counted only on its own side of its open doorways, as the reference's `_support` counts its floors.
 *
 * Seen from behind her rather than from her eyes, the room drawn is the one the camera is in (the "view" room), not
 * necessarily hers: walking through a door, she's in the next room before the camera behind her is, and the room the
 * camera's still in stays drawn round it, she in the doorway's picture of the next one (drawn into it with that room);
 * the camera comes into a room only through an open doorway, never through a wall (`cameraMay`), so no room that's here
 * is ever seen from outside, where only its doorways would show it.
 *
 * The open stairs (the club building's lobby up to the 2F hallway, the classroom corridor up the school stairs: the
 * reference's passages, stairs.ts) have no doorway: the two rooms they join are drawn together, in the stage's scene
 * while the camera's in either, else in one scene of their own, and each counts everywhere in its box (the reference's
 * `_beyondDoor` passes them by), its stairwell's cap gone while the other's here.
 *
 * The dorm's stairs join its two floors, two suites: the room at the other end is a guest in the suite she's in, placed
 * where they meet and drawn with the room at the stairs, and in the hand-off zone on them the stream becomes the other
 * suite's (`promote`), keeping only that room of the old one (the reference's guest suite, stairs.ts).
 *
 * Not yet (later parts of item 26): the campus's doors.
 */

/**
 * How much may be on the GPU at once (MEMORY_BUDGETS: the reference's, by quality; phones the low one): first of all
 * bytes; maxRooms bounds the drawing. sizes: the limits for the textures of the rooms next door, which get the smallest
 * at first, so that all are there soon, and larger ones, up to maxTex, as far as the memory goes, the nearest first.
 */
export const MEMORY_BUDGETS = {
  low: { maxRooms: 11, maxVramBytes: 75e6, maxTex: 512, sizes: [256, 512], quality: "low" as const },
  mid: { maxRooms: 11, maxVramBytes: 170e6, maxTex: 1024, sizes: [256, 512, 1024], quality: "mid" as const },
};
type Budget = (typeof MEMORY_BUDGETS)[keyof typeof MEMORY_BUDGETS];

const WALK = 4.5; // m/s, the reference's walk for its urgency (she's slower: it only orders the doors)
const AT_ONCE = 2; // loads
const SHARPEN = 3; // s: only rooms she could be in this soon get larger textures
const PLAN_MS = 200; // between two looks at which rooms are needed
const RETRY_MS = 8000; // a room that failed to load is not tried again by itself for this long
const BEYOND = 2; // s: how much later than its door a room counts that's reached through another (up the stairs, or behind it)
const STAIR_APPROACH = 3.5; // m: from the dorm's 2F corridor, how near the stairwell the room down them must be here
const HANDOFF_REARM_MS = 600; // after a hand-off on the dorm's stairs, the way back is armed again only after this, out of its zone
const PASSAGE_RISE = 3.5; // m: how far above or below a door she may be and still be on its floor, by the stairs
const SWITCH = 0.2; // she changes rooms this far behind a door plane, past the shut leaf modelled there
const JAMB = 0.06; // the camera keeps this far from the jambs, or it would look past the picture's edge
const DOOR_MARGIN = 0.35, PAD = 0.25; // reach of an open doorway on either side
const SILL_STEP = 0.05, SILL_FINE = 0.01, SILL_NEAR = 0.2; // m between the probes across an open threshold (bridge), finer this near its plane
const HEADROOM = 1; // a level surface closer than this to a room's top is its ceiling, not a floor
const DOOR_HEIGHT = 2.05, DOOR_COLOR = 0x7b563a, DOOR_SWING = 1.48; // where DOOR_SPECS says nothing
/**
 * How a doorway is shown, beyond DOOR_SPECS (the reference's DOOR_LOOKS): fit, only the clear opening of the shut door is
 * covered; blank, no door is modelled on that side (dressSuiteRoom adds one).
 */
const DOOR_LOOKS: Record<string, { fit?: boolean; a?: { blank?: boolean }; b?: { blank?: boolean }; dim?: number }> = {
  L2: { fit: true }, L14: { fit: true }, L5: { a: { blank: true } },
};
type Point = [number, number, number];
/**
 * Plain walls where a room's model just ends, in the room's own space (the reference's CLOSURES): quads (four corners,
 * counterclockwise as seen, and a colour) and bars (centre, size, colour). hallway_2f: the stairs go on up to a 3F that
 * isn't there, so the shaft is closed above it (y 3.32 to 5.46). classroom_corridor: the end with L5, which its model
 * leaves open (#1056).
 */
const CLOSURES: Record<string, { quads?: [Point, Point, Point, Point, number][]; bars?: [number, number, number, number, number, number, number][] }> = {
  hallway_2f: {
    quads: [
      [[2.07, 3.2, 1.7], [2.07, 3.2, -2.25], [2.07, 5.46, -2.25], [2.07, 5.46, 1.7], 0x9a988a],
      [[5.55, 3.2, 1.695], [2.07, 3.2, 1.695], [2.07, 5.46, 1.695], [5.55, 5.46, 1.695], 0xa3a092],
      [[2.07, 5.455, -2.25], [5.55, 5.455, -2.25], [5.55, 5.455, 1.7], [2.07, 5.455, 1.7], 0xb4b0a1],
    ],
    bars: [[2.16, 4.2, -1.52, 0.06, 0.07, 1.12, 0x7a4520], [2.16, 3.78, -1.52, 0.035, 0.035, 1.12, 0x6b7486]],
  },
  classroom_corridor: {
    quads: [
      [[-23.288, 0, 3.2], [-23.288, 0, -3.2], [-23.288, 0.93, -3.2], [-23.288, 0.93, 3.2], 0xeaa355],
      [[-23.288, 0.93, 3.2], [-23.288, 0.93, -3.2], [-23.288, 3.55, -3.2], [-23.288, 3.55, 3.2], 0xf6f6f2],
      [[-23.288, 0, -2.3], [-22.2, 0, -2.3], [-22.2, 0.93, -2.3], [-23.288, 0.93, -2.3], 0xdc9649], [[-22.2, 0, 2.3], [-23.288, 0, 2.3], [-23.288, 0.93, 2.3], [-22.2, 0.93, 2.3], 0xdc9649],
      [[-23.288, 0.93, -2.3], [-22.2, 0.93, -2.3], [-22.2, 2.84, -2.3], [-23.288, 2.84, -2.3], 0xe9e9e3], [[-22.2, 0.93, 2.3], [-23.288, 0.93, 2.3], [-23.288, 2.84, 2.3], [-22.2, 2.84, 2.3], 0xe9e9e3],
    ],
  },
};

/**
 * What a suite's room lacks of its model, added to it as it's loaded, before its floor is built (the reference's
 * `_addClosures` and `_addShutDoors`): its CLOSURES as one mesh, and the shut doors DOOR_LOOKS calls blank on its side,
 * which an open doorway's picture covers as it does the modelled ones. Freed with the room.
 */
export function dressSuiteRoom(room: LoadedRoom) {
  const id = room.meta.id, plan = CLOSURES[id];
  if (plan) {
    const pos: number[] = [], col: number[] = [], c = new THREE.Color();
    const add = (points: number[][], color: number, shade = 1) => { c.set(color).multiplyScalar(shade); for (const p of points) { pos.push(...p); col.push(c.r, c.g, c.b); } };
    for (const [p, q, r, t, color] of plan.quads ?? []) add([p, q, r, p, r, t], color);
    for (const [x, y, z, w, h, d, color] of plan.bars ?? []) {
      const box = new THREE.BoxGeometry(w, h, d).toNonIndexed(), p = box.attributes.position;
      for (let i = 0; i < p.count; i += 6) add([0, 1, 2, 3, 4, 5].map((k) => [x + p.getX(i + k), y + p.getY(i + k), z + p.getZ(i + k)]), color, i === 12 ? 1.15 : i === 18 ? 0.6 : 0.85);
      box.dispose();
    }
    const geometry = new THREE.BufferGeometry(), material = new THREE.MeshBasicMaterial({ vertexColors: true });
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = material.name = "closure";
    room.group.add(mesh);
  }
  const slot = SCENE_TO_SUITE.get(id)?.slotId;
  for (const suite of Object.values(SUITES)) for (const d of suite.doors) for (const side of ["a", "b"] as const) {
    if (d[side].room !== slot || !DOOR_LOOKS[d.id]?.[side]?.blank) continue;
    const { w, h, color } = doorSpec(d.id, d[side].w), { at, y, out } = d[side];
    const material = new THREE.MeshBasicMaterial({ color, vertexColors: true });
    const mesh = new THREE.Mesh(prismGeometry({ w, h }), material);
    mesh.name = `door-shut-${d.id}`;
    material.name = "door-prism";
    mesh.position.set(at[0], y, at[1]);
    mesh.rotation.y = out + Math.PI; // (+z into the room)
    room.group.add(mesh);
  }
  room.group.updateMatrixWorld(true);
}
/** A plane that clips nothing: the rooms' materials keep one plane either way, so their shaders stay the same. */
const NO_CLIP = new THREE.Plane(new THREE.Vector3(0, 1, 0), 1e6);

interface LeafFace { w: number; h: number; t: number; inset?: number; framed?: boolean }
interface DoorLook {
  w: number; h: number; swing: number; hingeSide: number; slide: number; doubleLeaf: boolean; color: number; fit?: boolean;
  a: LeafFace; b: LeafFace;
}

/** The measurements of a door (the reference's doorSpec): DOOR_SPECS, DOOR_LOOKS, defaults. */
export function doorSpec(id: string, w: number, h = DOOR_HEIGHT): DoorLook {
  const given = (DOOR_SPECS as Record<string, Partial<DoorLook> & { leafColor?: number; a?: Partial<LeafFace> | null; b?: Partial<LeafFace> | null }>)[id] ?? {};
  const look = DOOR_LOOKS[id] ?? {};
  const out = {
    w, h, swing: DOOR_SWING, hingeSide: 1, slide: 0, doubleLeaf: (given.w ?? w) > 1.3, ...given, ...look,
    color: (given.a as { color?: number } | null | undefined)?.color ?? given.color ?? given.leafColor ?? DOOR_COLOR,
  } as DoorLook & { a?: Partial<LeafFace> | null; b?: Partial<LeafFace> | null };
  const FRAME = 0.15; // a shut leaf this much larger than the opening is covered whole all the same
  const face = (g?: Partial<LeafFace> | null): LeafFace => {
    const leaf = { w: out.w, h: out.h, t: 0, ...(g ?? {}) };
    const fit = (size: number, clear: number) => (out.fit && size - clear > FRAME ? clear : size);
    return { ...leaf, w: fit(leaf.w, out.w), h: fit(leaf.h, out.h) };
  };
  return { ...out, a: face(given.a), b: face(given.b) };
}

/** A room of the suite, loading or here. */
interface StreamRoom {
  slot: string;
  sceneId: string;
  meta: RoomMeta;
  state: "loading" | "ready";
  loaded: LoadedRoom | null;
  /** Its own surfaces, built in its own space and placed beside the room she's in. */
  ground: Ground | null;
  /** The scene it's drawn in: the stage's (its group in `host`), or one of its own (and the room up or down its stairs'). */
  scene: THREE.Scene | null;
  /** What stands where its open stairs lead on (stairs.ts), in its own space: not there while they're open. */
  caps: StairCap[];
  /** The clip plane its materials share ([0]: NO_CLIP, or a doorway's while its picture is drawn). */
  clip: THREE.Plane[];
  abort: AbortController;
  /** Its textures' limit now (px), and what it takes at that (the reference's estimate). */
  maxTex: number;
  bytes: number;
  lastUsed: number;
}

/** A doorway between two rooms of the suite. */
interface StreamDoor {
  id: string;
  aSlot: string;
  bSlot: string;
  /** Open stairs (stairs.ts): no mark, no leaf, no picture; its rooms are drawn together. */
  passage: boolean;
  /** In suite space: its middle, its floor, the heading out of room a, its width. */
  world: { x: number; y: number; z: number; out: number; w: number };
  spec: DoorLook;
  /** Which room its open leaf swings into. */
  leafSide: "a" | "b";
  /** The side its mark and leaf were made for (hostOf), null for none. */
  host: "a" | "b" | null;
  mark: THREE.Mesh | null;
  reveal: THREE.Mesh | null;
  leaf: THREE.Mesh | null;
  openSince: number | null;
  /** Its rooms were asked for (E at it while it's shut). */
  forced: boolean;
}

/** What the stage does when she walks into another room: her place's new room, and how to turn her onto it. */
export interface Switch {
  room: LoadedRoom;
  ground: Ground;
  /** A point (and a facing, rad: the walk's) in the old room's space, in the new one's. */
  toNew: (x: number, y: number, z: number, yaw: number) => { x: number; y: number; z: number; yaw: number };
}

/**
 * The room of the other suite across the dorm's stairs (stairs.ts), here in this suite's space: its slot, its frame in
 * this suite's space, the stairs as seen from here, and its suite's layout (for when she's handed over to it).
 */
interface Guest {
  slot: string;
  /** Its box (the stairwell's, from the corridor: it shares x and z with it), or null. */
  bounds: RoomMeta["bounds"] | null;
  frame: Frame;
  away: StairsAway;
  layout: SolvedSuite;
}

/** She's in another room: it, and how to turn her onto it from the old one (`before` and `after`: their frames in one space). */
function switched(room: LoadedRoom, ground: Ground, before: Frame, after: Frame): Switch {
  return {
    room, ground,
    toNew: (x, y, z, yaw) => {
      const s = localToSuite(before, x, y, z, yaw), l = suiteToLocal(after, s.x, s.y, s.z, s.yaw);
      return { x: l.x, y: l.y, z: l.z, yaw: l.yaw };
    },
  };
}

export class SuiteStream {
  private suite: string;
  private layout: SolvedSuite;
  /** The other suite's room across the stairs (the dorm's), or null: a guest among the rooms, never one she's in by her floor. */
  private guest: Guest | null = null;
  /** After a hand-off, the way back stays shut till she's out of its zone and HANDOFF_REARM_MS has gone by. */
  private handoffGuard: { at: number; cleared: boolean } | null = null;
  /** E at the stairs' teleport door while the room across isn't here: it's asked for at once. */
  private guestForced = false;
  /** Each suite's layout, solved once (the dorm's two, again at every hand-off otherwise). */
  private layouts = new Map<string, SolvedSuite>();
  private rooms = new Map<string, StreamRoom>();
  private doors: StreamDoor[] = [];
  private active: string;
  private budget: Budget;
  private portals;
  /** What the stage draws (in its ground group): the room the camera's in, its doorways' marks and open leaves. */
  readonly host = new THREE.Group();
  /** The marks and open leaves of the room the camera's in. */
  private doorGroup = new THREE.Group();
  /** The room the camera's in, drawn in the stage's scene (the others in scenes of their own, seen through doorways). */
  private view: string;
  /** The scenes of the rooms the camera's not in, one for a room and the room up or down its stairs: by the first slot's name. */
  private sides = new Map<string, THREE.Scene>();
  /**
   * The open doorways' and stairways' thresholds where their rooms' floors don't meet (bridge: null where they do), each
   * with the two rooms it was measured on, in her floor with the rooms.
   */
  private sills = new Map<StreamDoor, { a: StreamRoom; b: StreamRoom; sill: Ground | null }>();
  /** Each room up or down the open stairs from another (stairs.ts), both ways. */
  private stairs = new Map<string, string>();
  private failed = new Map<string, number>();
  private speed = speedometer();
  private planAt = 0;
  private joined: Ground | null = null;
  private disposed = false;
  /** Every room's frame, and every door's, in the room she's in's space (made again when that changes: reframe). */
  private frames = new Map<string, Frame>();
  private doorFrames = new Map<StreamDoor, { x: number; y: number; z: number; out: number; w: number }>();

  constructor(
    private renderer: THREE.WebGLRenderer,
    private loader: GLTFLoader,
    private manifest: RoomManifest,
    suiteId: string,
    activeSlot: string,
    active: LoadedRoom,
    activeGround: Ground,
    lowMemory: boolean,
    /** What's drawn into a doorway's picture with the room behind it (her and her shadow: she may stand in it). */
    private extras: () => THREE.Object3D[],
    /** What the stage adds to a room of its own (the council room's plaque in the 2F hallway), for one loaded here. */
    private dress: (room: LoadedRoom) => void,
  ) {
    this.suite = suiteId;
    this.layout = this.solve(suiteId);
    this.budget = lowMemory ? MEMORY_BUDGETS.low : MEMORY_BUDGETS.mid;
    this.portals = createPortalRenderer({ renderer, quality: this.budget.quality });
    this.active = this.view = activeSlot;
    this.host.name = "suite";
    this.doorGroup.name = "suite-doors";
    this.host.add(this.doorGroup);
    // (the room she's in as large as the budget's textures go: on a phone 512 px, as the reference's)
    sizeRoomTextures(active.group, this.budget.maxTex);
    this.rooms.set(activeSlot, {
      slot: activeSlot, sceneId: active.meta.id, meta: active.meta, state: "ready", loaded: active, ground: activeGround, scene: null,
      caps: stairCaps(active.group, active.meta.id), clip: this.clipOf(active), abort: new AbortController(), maxTex: this.budget.maxTex,
      bytes: this.estimate(active.meta, this.budget.maxTex), lastUsed: performance.now(),
    });
    this.buildDoors();
    this.reframe();
    this.placeAll();
  }

  /** The suite she's in (it changes on the dorm's stairs). */
  get suiteId() { return this.suite; }
  /** A suite's layout (the reference's `_layout`), its warnings told once. */
  private solve(suiteId: string): SolvedSuite {
    const known = this.layouts.get(suiteId);
    if (known) return known;
    const layout = solveSuite(suiteId, this.manifest);
    this.layouts.set(suiteId, layout);
    if (layout.warnings.length) console.warn(`[campus] suite ${suiteId}: ${layout.warnings.join("; ")}`);
    return layout;
  }
  /**
   * The doors of the suite she's in, which rooms are up or down whose stairs, and the other suite's room across the
   * dorm's stairs (its guest), placed where they meet; for the suite at the start and after each hand-off.
   */
  private buildDoors() {
    for (const d of this.doors) this.unmake(d);
    this.doors = [];
    for (const t of this.sills.values()) t.sill?.dispose();
    this.sills.clear();
    this.doorFrames.clear();
    for (const d of this.layout.doors) {
      const spec = doorSpec(d.id, d.world.w ?? Math.min(d.a.w, d.b.w));
      this.doors.push({
        id: d.id, aSlot: d.a.room, bSlot: d.b.room, passage: d.passage,
        world: { ...d.world, w: d.passage ? d.world.w : Math.min(d.world.w, spec.w, spec.a.w, spec.b.w) }, spec,
        leafSide: spec.swing < 0 || spec.slide ? "a" : "b", host: null, mark: null, reveal: null, leaf: null, openSince: null, forced: false,
      });
    }
    this.stairs.clear();
    for (const slot of Object.keys(this.layout.placed)) {
      const other = stairPartner(this.layout.doors, slot);
      if (other) this.stairs.set(slot, other);
    }
    const away = stairsAway(this.suite), mine = away && this.layout.placed[away.mine];
    this.guest = away && mine ? {
      slot: away.theirs, frame: guestFrame(away, mine), away, layout: this.solve(away.otherSuite),
      bounds: this.manifest.scenes.find((s) => s.id === this.sceneFor(away.theirs))?.bounds ?? null,
    } : null;
    if (this.guest) {
      // (drawn with the room at the stairs, as a flight's two rooms are)
      this.stairs.set(this.guest.away.mine, this.guest.slot);
      this.stairs.set(this.guest.slot, this.guest.away.mine);
    }
  }
  /** Whether a room (a scene id) belongs to a suite, and which; null for one that's in none. */
  static suiteOf(sceneId: string): { suiteId: string; slotId: string } | null {
    return SCENE_TO_SUITE.get(sceneId) ?? null;
  }

  // ---- frames ------------------------------------------------------------------------------------------------------
  /** The rooms' and doors' frames in the room she's in's space, and its doorways' marks made again there. */
  private reframe() {
    const a = this.layout.placed[this.active];
    this.frames.clear();
    for (const [slot, f] of Object.entries(this.layout.placed)) this.frames.set(slot, suiteToLocal(a, f.x, f.y, f.z, f.yaw));
    if (this.guest) { const f = this.guest.frame; this.frames.set(this.guest.slot, suiteToLocal(a, f.x, f.y, f.z, f.yaw)); }
    for (const d of this.doors) {
      const p = suiteToLocal(a, d.world.x, d.world.y, d.world.z, d.world.out);
      this.doorFrames.set(d, { x: p.x, y: p.y, z: p.z, out: p.yaw, w: d.world.w });
    }
    this.rebuildDoors();
  }
  /** A room's frame in the room she's in's space (where the suite puts it beside her room). */
  private rel(slot: string): Frame { return this.frames.get(slot)!; }
  /** A door in the room she's in's space: its middle, its floor, the heading out of room a. */
  private doorRel(d: StreamDoor) { return this.doorFrames.get(d)!; }
  /** Every room where the suite puts it beside the room she's in, its surfaces too, and the doorways' marks. */
  private placeAll() {
    for (const r of this.rooms.values()) {
      if (r.state !== "ready" || !r.loaded) continue;
      const f = this.rel(r.slot);
      r.loaded.group.position.set(f.x, f.y, f.z);
      r.loaded.group.rotation.set(0, f.yaw, 0);
      r.loaded.group.updateMatrixWorld(true);
      r.ground?.place(f.x, f.y, f.z, f.yaw);
      r.ground?.setAccept(this.acceptFor(r.slot));
    }
    // (the thresholds' strips, made in their doors' frames, where those stand now)
    for (const [d, t] of this.sills) {
      const r = this.doorRel(d);
      if (r) t.sill?.place(r.x, r.y, r.z, r.out);
    }
    if (!this.ready(this.view)) this.view = this.active;
    this.syncScenes();
    this.joined = null;
  }
  /** The room up or down a room's open stairs, if it's here (stairs.ts), or null. */
  private partner(slot: string): string | null {
    const other = this.stairs.get(slot) ?? null;
    return other && this.ready(other) ? other : null;
  }
  /** A room and the room up or down its stairs, if that's here. */
  private withStairs(slot: string): string[] {
    const other = this.partner(slot);
    return other ? [slot, other] : [slot];
  }
  /** The rooms drawn in the stage's scene: the one the camera's in, and the one up or down its stairs. */
  private here(): string[] { return this.withStairs(this.view); }
  /**
   * The room the camera's in and the one up or down its stairs into the stage's scene, every other one into a scene of
   * its own, shared with the room up or down its stairs (the reference's `_syncScenes`); a room's stairwell cap gone while
   * that room is here. One room's lamps light a scene (each room carries its own): the camera's, else the first.
   */
  private syncScenes() {
    const here = new Set(this.here()), lit = new Set<THREE.Object3D>();
    for (const r of this.rooms.values()) {
      if (r.state !== "ready" || !r.loaded) continue;
      openStairs(r.caps, !!this.partner(r.slot));
      let parent: THREE.Object3D = this.host, scene: THREE.Scene | null = null;
      if (!here.has(r.slot)) {
        const key = this.withStairs(r.slot).sort()[0];
        scene = this.sides.get(key) ?? null;
        if (!scene) this.sides.set(key, (scene = new THREE.Scene()));
        parent = scene;
      }
      if (r.loaded.group.parent !== parent) parent.add(r.loaded.group);
      r.scene = scene;
      const first = scene ? !lit.has(scene) : r.slot === this.view;
      if (first && scene) { lit.add(scene); scene.background = r.loaded.background; }
      for (const o of r.loaded.group.children) if ((o as THREE.Light).isLight) o.visible = first;
    }
    for (const [key, scene] of this.sides) if (!scene.children.length) this.sides.delete(key);
  }

  // ---- her floor ---------------------------------------------------------------------------------------------------
  /** (n, t): how far a point is in front of a door (along its outward normal from room a) and to its side. */
  private doorLocal(d: StreamDoor, x: number, z: number) {
    const r = this.doorRel(d), s = Math.sin(r.out), c = Math.cos(r.out), dx = x - r.x, dz = z - r.z;
    return { n: dx * s + dz * c, t: dx * c - dz * s, y: r.y };
  }
  /** A slot's room as the manifest has it, here or not. */
  private metaOf(slot: string): RoomMeta | undefined {
    return this.rooms.get(slot)?.meta ?? this.manifest.scenes.find((s) => s.id === this.sceneFor(slot));
  }
  /** Whether a point (the room she's in's space) is inside a room's box (here or not), `pad` in from its walls. */
  private inBox(slot: string, p: THREE.Vector3, pad: number): boolean {
    const b = this.metaOf(slot)?.bounds, f = this.frames.get(slot);
    if (!b || !f) return false;
    const l = suiteToLocal(f, p.x, p.y, p.z);
    return l.x >= b.min[0] + pad && l.x <= b.max[0] - pad && l.z >= b.min[2] + pad && l.z <= b.max[2] - pad
      && l.y >= b.min[1] - 0.6 && l.y <= b.max[1] + 0.2;
  }
  /**
   * Which of a room's surfaces count where (Ground.setAccept): through an open doorway her walls don't stop her (its
   * shut leaf is modelled there), and a room counts only on its own side of its open doorways, where it overlaps another.
   * Open stairs fence in neither room (the reference's `_beyondDoor`), and a stairwell's cap isn't there while they're open.
   */
  private acceptFor(slot: string) {
    // (made again by placeAll whenever a room comes or goes or the frames change: what it needs is worked out once here)
    const caps = this.partner(slot) ? this.rooms.get(slot)?.caps ?? [] : [], local = new THREE.Vector3();
    const f = this.rel(slot), cos = Math.cos(f.yaw), sin = Math.sin(f.yaw);
    // (the room across the dorm's stairs is floor only, as the reference counts every room: its own model of the
    // stairwell ends in walls where the stairs room has its doors, L14 to the lounge; the stairwell's walls it shares
    // with the stairs room, and she's handed over before she could be anywhere else of it)
    if (slot === this.guest?.slot) return (_p: THREE.Vector3, level: boolean) => level;
    return (p: THREE.Vector3, level: boolean): boolean => {
      if (caps.length) {
        const dx = p.x - f.x, dz = p.z - f.z; // (suiteToLocal: into the room's own space)
        if (onCap(caps, local.set(dx * cos - dz * sin, p.y - f.y, dx * sin + dz * cos), level)) return false;
      }
      for (const d of this.doors) {
        if (d.aSlot !== slot && d.bSlot !== slot) continue;
        if (d.passage || !this.passable(d)) continue;
        const { n, t, y } = this.doorLocal(d, p.x, p.z), mine = d.aSlot === slot ? -n : n; // (> 0 on this room's side)
        const inDoor = Math.abs(t) <= d.world.w / 2 + 0.05 && Math.abs(n) <= DOOR_MARGIN && p.y > y - 0.3 && p.y < y + d.spec.h + 0.2;
        if (inDoor && !level) return false; // (the shut leaves and the wall round them)
        const other = d.aSlot === slot ? d.bSlot : d.aSlot;
        if (mine < -0.02 && this.inBox(other, p, 0)) return false; // (past this door, inside the room behind it)
      }
      return true;
    };
  }
  /** Her floor and walls: the rooms that are here, each on its own side of its open doorways, and their thresholds' gaps bridged. */
  get walkable(): Ground {
    if (!this.joined) {
      const grounds = [...this.rooms.values()].filter((r) => r.state === "ready" && r.ground).map((r) => r.ground!);
      // (each open doorway's and stairway's threshold measured once while its two rooms stay the same ones)
      let floors: Ground | null = null;
      for (const [d, s] of this.sills) if (!this.passable(d) || s.a !== this.rooms.get(d.aSlot) || s.b !== this.rooms.get(d.bSlot)) { s.sill?.dispose(); this.sills.delete(d); }
      for (const d of this.doors) {
        if (!this.passable(d) || this.sills.has(d)) continue;
        floors ??= Ground.join(grounds);
        this.sills.set(d, { a: this.rooms.get(d.aSlot)!, b: this.rooms.get(d.bSlot)!, sill: this.bridge(d, floors) });
      }
      const sills = [...this.sills.values()].map((s) => s.sill).filter((g) => !!g);
      this.joined = Ground.join([...grounds, ...sills]);
    }
    return this.joined;
  }

  /**
   * A floor for an open doorway's or stairway's threshold where its two rooms' floors don't meet, or null where they do:
   * the school stairs' and the corridor's are 10 cm apart; at a dorm door the corridor's floor ends at the door plane and
   * the room's starts a few cm in (walking slowly, 1 cm a frame, she stopped in between, before 2026-12-31); the club's
   * stairs meet, halfway up its lower flight. Probed along three lines across it (its middle and 10 cm in from each side),
   * every SILL_FINE within SILL_NEAR of its plane and every SILL_STEP further out to the reference's `_inThreshold` reach,
   * at the door's height; the strip covers only the floorless runs that reach into SILL_NEAR, a little wider (a stairway's
   * SILL_STEP, a doorway's 2 cm), so a flight's own steps, or a step down further out, stay her floor. The reference lets
   * you stand anywhere in an open threshold. Never drawn; in the door's own frame.
   */
  private bridge(d: StreamDoor, floors: Ground): Ground | null {
    const r = this.doorRel(d), s = Math.sin(r.out), c = Math.cos(r.out), reach = DOOR_MARGIN + PAD, side = d.world.w / 2 - 0.1;
    // (on whole steps: no drift past SILL_NEAR)
    const far = Math.round((reach - SILL_NEAR) / SILL_STEP), near = Math.round((2 * SILL_NEAR) / SILL_FINE), ns: number[] = [];
    for (let i = 0; i < far; i++) ns.push(-reach + i * SILL_STEP);
    for (let i = 0; i <= near; i++) ns.push(-SILL_NEAR + i * SILL_FINE);
    for (let i = far - 1; i >= 0; i--) ns.push(reach - i * SILL_STEP);
    let lo = Infinity, hi = -Infinity;
    for (const t of [-side, 0, side]) {
      const none = ns.map((n) => floors.floorAt(r.x + n * s + t * c, r.z + n * c - t * s, r.y) === null);
      // (the floorless runs that reach into SILL_NEAR of the plane)
      for (let i = 0; i < ns.length; i++) {
        if (!none[i]) continue;
        let j = i;
        while (j + 1 < ns.length && none[j + 1]) j++;
        if (ns[i] <= SILL_NEAR + 1e-9 && ns[j] >= -SILL_NEAR - 1e-9) [lo, hi] = [Math.min(lo, ns[i]), Math.max(hi, ns[j])];
        i = j;
      }
    }
    if (lo > hi) return null;
    const pad = d.passage ? SILL_STEP : 2 * SILL_FINE, from = Math.max(-reach, lo - pad), to = Math.min(reach, hi + pad);
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(d.world.w + 0.04, to - from).rotateX(-Math.PI / 2).translate(0, 0, (from + to) / 2));
    const sill = new Ground(strip, null);
    strip.geometry.dispose();
    sill.place(r.x, r.y, r.z, r.out);
    return sill;
  }


  // ---- doors -------------------------------------------------------------------------------------------------------
  private ready(slot: string) { return this.rooms.get(slot)?.state === "ready"; }
  /** Whether she can walk through a doorway: the rooms on both its sides are here. */
  private passable(d: StreamDoor) { return this.ready(d.aSlot) && this.ready(d.bSlot); }
  /** A door of the room she's in by its id (its suite's: L11, door23, P1), passable or not; null for none. */
  private doorOf(id: string) { return this.doors.find((d) => d.id === id && (d.aSlot === this.active || d.bSlot === this.active)) ?? null; }
  /** Whether a door (or the open stairs) of the room she's in stands open to walk through (no E: she walks). */
  isOpen(id: string): boolean {
    if (this.guest && id === this.guest.away.handoff.id) return this.active === this.guest.away.mine && this.ready(this.guest.slot);
    const d = this.doorOf(id);
    return !!d && this.passable(d);
  }
  /** Whether any door of the room she's in stands open to walk through (not counting its stairs). */
  get anyOpen(): boolean {
    return this.doors.some((d) => !d.passage && (d.aSlot === this.active || d.bSlot === this.active) && this.passable(d));
  }
  /** E at a shut door: its rooms asked for, now, before any other (the reference's openDoor). Resolves to whether it opened. */
  openDoor(id: string): boolean {
    // (the dorm's stairs: the room across asked for, then walked to)
    if (this.guest && id === this.guest.away.handoff.id && this.active === this.guest.away.mine) {
      if (!this.sceneFor(this.guest.slot) || this.failed.has(this.guest.slot)) return false;
      this.guestForced = true;
      this.planAt = 0;
      return true;
    }
    const d = this.doorOf(id);
    // (a room that can't load here, or didn't: the door's used as a teleport door instead)
    if (!d || [d.aSlot, d.bSlot].some((s) => !this.sceneFor(s) || this.failed.has(s))) return false;
    d.forced = true;
    this.planAt = 0;
    return true;
  }
  /**
   * Whether the camera may stand at `eye` looking at her (`target`, her head): in her room or the one up or down its
   * stairs (drawn with it), or in another that's here only where it sees her through one of their open doorways (the
   * line between crosses its opening, JAMB in from the jambs); not inside another room behind a wall, where that room
   * wouldn't be drawn round it.
   */
  cameraMay(target: THREE.Vector3, eye: THREE.Vector3): boolean {
    const room = this.roomAt(eye), mine = this.withStairs(this.active);
    if (!room || mine.includes(room)) return true;
    return this.doors.some((d) => {
      if (d.passage || !this.passable(d) || !((mine.includes(d.aSlot) && d.bSlot === room) || (mine.includes(d.bSlot) && d.aSlot === room))) return false;
      const a = this.doorLocal(d, target.x, target.z), b = this.doorLocal(d, eye.x, eye.z);
      if (a.n === b.n || Math.sign(a.n) === Math.sign(b.n)) return false;
      const k = a.n / (a.n - b.n), t = a.t + (b.t - a.t) * k, y = target.y + (eye.y - target.y) * k;
      return Math.abs(t) <= d.world.w / 2 - JAMB && y > a.y && y < a.y + d.spec.h - JAMB;
    });
  }
  /**
   * Hides the open leaves of the room the camera's in that stand between `from` and `to` (her head and the camera), for
   * the next picture: the dorm's swing 105° out into its corridor, across the line behind her, and a camera stopped in
   * front of one would be in her hair. A wall drawn towards her lets the camera through the same way (Ground.sightline).
   */
  clearLeaves(from: THREE.Vector3, to: THREE.Vector3) {
    const leaves = this.doors.filter((d) => d.leaf?.visible && d.leaf.parent === this.doorGroup).map((d) => d.leaf!);
    if (!leaves.length) return;
    const dir = to.clone().sub(from), far = dir.length();
    this.caster.set(from, dir.normalize());
    this.caster.far = far;
    for (const leaf of leaves) if (this.caster.intersectObject(leaf, false).length) leaf.visible = false;
  }
  private caster = new THREE.Raycaster();
  /**
   * The room a point is in (its slot, here or not): of the rooms whose box holds it the smallest (a box may hold others:
   * the dorm corridor's holds every member's room), or null.
   */
  private roomAt(p: THREE.Vector3): string | null {
    let best: string | null = null, area = Infinity;
    for (const slot of this.frames.keys()) {
      const b = this.metaOf(slot)?.bounds;
      if (!b || !this.inBox(slot, p, 0)) continue;
      const a = (b.max[0] - b.min[0]) * (b.max[2] - b.min[2]);
      if (a < area || (a === area && slot === this.active)) [best, area] = [slot, a];
    }
    return best;
  }
  /** The marks and leaves made again for the room she's in (after it changed). */
  private rebuildDoors() {
    for (const d of this.doors) this.unmake(d);
  }
  /** A doorway's mark and leaf freed (made again by dressDoors for the side it's seen from). */
  private unmake(d: StreamDoor) {
    this.portals.free(d.mark); this.portals.free(d.reveal); this.portals.free(d.leaf);
    d.mark = d.reveal = d.leaf = null;
    d.host = null;
  }
  /** Which side of a doorway the stage's scene has (the camera's room, or the one up or down its stairs), or null. */
  private hostOf(d: StreamDoor, here = this.here()): "a" | "b" | null {
    return d.passage ? null : here.includes(d.aSlot) ? "a" : here.includes(d.bSlot) ? "b" : null;
  }
  /** Opens and shuts the doorways of the rooms in the stage's scene: marks and leaves only where the room behind is here. */
  private dressDoors(t: number) {
    const here = this.here();
    for (const d of this.doors) {
      const host = this.hostOf(d, here);
      if (host !== d.host) this.unmake(d); // (the rooms in the stage's scene changed)
      d.host = host;
      const live = !!host && this.passable(d);
      d.openSince = this.passable(d) ? d.openSince ?? t : null; // (one that opened out of view is found open)
      if (!host) continue;
      if (live && !d.mark) this.makeMark(d, host);
      if (live && !d.leaf) this.makeLeaf(d);
      if (!live) (d.mark?.userData.portal as PortalLook | undefined)?.clear();
      if (d.leaf) {
        d.leaf.userData.setAjar(d.openSince === null ? 0 : swung(d.openSince, t));
        d.leaf.visible = live && host === d.leafSide; // (in the room it opens into; drawn with the room behind when that's the other one)
      }
    }
  }
  /** The doorway as the room the camera's in sees it: +z of the mark points into that room. */
  private makeMark(d: StreamDoor, host: "a" | "b") {
    const r = this.doorRel(d), face = d.spec[host], mark = this.portals.makePortalMark({ w: face.w, h: face.h });
    mark.name = `portal-mark-${d.id}`;
    mark.position.set(r.x + Math.cos(r.out) * face.t, r.y, r.z - Math.sin(r.out) * face.t);
    mark.rotation.y = host === "a" ? r.out + Math.PI : r.out;
    this.doorGroup.add(mark);
    d.mark = mark;
    // (next to its door plane nothing of the room behind is drawn: this frames the gap there, part of that picture only)
    const far = d.spec[host === "a" ? "b" : "a"];
    d.reveal = this.portals.makeReveal({
      w: face.w, h: face.h, inset: far.inset ?? INSET, color: d.spec.color,
      to: far.framed ? { w: d.spec.w - 0.04, h: d.spec.h - 0.04, x: host === "a" ? face.t : -face.t } : null,
    });
    d.reveal.position.copy(mark.position);
    d.reveal.rotation.y = mark.rotation.y;
    d.reveal.updateMatrixWorld(true);
  }
  private makeLeaf(d: StreamDoor) {
    const { w, h, color, doubleLeaf, swing, hingeSide, slide } = d.spec, a = d.leafSide === "a", r = this.doorRel(d);
    const leaf = this.portals.makeDoorPrism({ w, h, color, doubleLeaf, swing: Math.abs(swing) || DOOR_SWING, hingeSide: (hingeSide || 1) * (a ? -1 : 1), slide: slide * (a ? -1 : 1) });
    leaf.name = `door-leaf-${d.id}`;
    leaf.position.set(r.x, r.y, r.z);
    leaf.rotation.y = a ? r.out + Math.PI : r.out;
    this.doorGroup.add(leaf);
    d.leaf = leaf;
  }

  // ---- loading -----------------------------------------------------------------------------------------------------
  /** What a room takes on the GPU with its textures at most `maxTex` (the reference's roomBytes; no larger than its files'). */
  private estimate(meta: RoomMeta, maxTex: number): number {
    const m = meta as RoomMeta & { stats?: { maxTex?: number } };
    return roomBytes(m as Parameters<typeof roomBytes>[0], Math.min(maxTex, m.stats?.maxTex ?? maxTex));
  }
  /** A room's textures to another limit, swapped in as they're made (their full pictures are kept: sizeRoomTextures). */
  private resize(r: StreamRoom, maxTex: number) {
    if (!r.loaded || r.maxTex === maxTex) return;
    sizeRoomTextures(r.loaded.group, maxTex);
    r.maxTex = maxTex;
    r.bytes = this.estimate(r.meta, maxTex);
  }
  /** A slot's scene: its default, or the light version of it that matches the room she's in (the evening lounge to the evening corridor). */
  private sceneFor(slot: string): string | null {
    const member = SUITES[SCENE_TO_SUITE.get(slot)?.suiteId ?? this.suite]?.members[slot]; // (the guest's is its own suite's)
    const list = [slot, ...(member?.variants ?? [])].filter((id) => this.manifest.scenes.some((s) => s.id === id));
    if (!list.length) return null;
    const light = this.rooms.get(this.active)?.meta.lighting;
    return list.find((id) => this.manifest.scenes.find((s) => s.id === id)?.lighting === light) ?? list[0];
  }
  /** Its materials made to share one clip plane (NO_CLIP but while a doorway's picture of it is drawn). */
  private clipOf(room: LoadedRoom): THREE.Plane[] {
    const planes = [NO_CLIP];
    room.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) m.clippingPlanes = planes;
    });
    return planes;
  }
  private load(slot: string, maxTex: number) {
    const sceneId = this.sceneFor(slot), meta = this.manifest.scenes.find((s) => s.id === sceneId);
    if (!sceneId || !meta) return;
    const room: StreamRoom = {
      slot, sceneId, meta, state: "loading", loaded: null, ground: null, scene: null, caps: [], clip: [NO_CLIP], abort: new AbortController(),
      maxTex, bytes: this.estimate(meta, maxTex), lastUsed: performance.now(),
    };
    this.rooms.set(slot, room);
    const gone = () => this.disposed || room.abort.signal.aborted || this.rooms.get(slot) !== room;
    loadReferenceRoom(this.loader, sceneId).then(async (loaded) => {
      // (its textures as small as asked before they're ever uploaded; its surfaces built in its own space, before it's placed)
      if (!gone()) {
        this.dress(loaded);
        await sizeRoomTextures(loaded.group, maxTex).done;
      }
      if (gone()) {
        disposeReferenceRoom(loaded.group);
        return;
      }
      room.ground = Ground.ofRoom(loaded.group);
      room.loaded = loaded;
      room.caps = stairCaps(loaded.group, sceneId);
      room.clip = this.clipOf(loaded);
      room.state = "ready";
      this.placeAll();
    }, (e) => {
      if (this.rooms.get(slot) === room) this.rooms.delete(slot);
      this.failed.set(slot, performance.now());
      for (const d of this.doors) if (d.aSlot === slot || d.bSlot === slot) d.forced = false;
      if (slot === this.guest?.slot) this.guestForced = false;
      console.warn(`[campus] ${meta.name} didn't load beside the room she's in`, e);
    });
  }
  private evict(slot: string) {
    const r = this.rooms.get(slot);
    if (!r || slot === this.active) return;
    this.rooms.delete(slot);
    r.abort.abort();
    r.ground?.dispose();
    if (r.loaded) {
      r.loaded.group.removeFromParent(); // (out of the scene it shared with the room up or down its stairs, or the stage's)
      disposeReferenceRoom(r.loaded.group);
    }
    this.placeAll();
  }

  /**
   * Loads what's wanted, the most urgent first, as far as the memory goes (the reference's _wanted, _plan): the room she's
   * in, those behind its doors by how soon she could be at each, a door asked for at once.
   */
  private plan(you: { x: number; y: number; z: number; yaw: number; vx: number; vz: number }, clear: (x: number, y: number, z: number) => boolean) {
    const wants = new Map<string, Want & { slot: string }>();
    const limits = this.budget.sizes;
    const want = (slot: string, score: number, must = false) => {
      const w = wants.get(slot), r = this.rooms.get(slot);
      const meta = r?.meta ?? this.manifest.scenes.find((s) => s.id === this.sceneFor(slot));
      if (!meta) return;
      if (!w) {
        const size = r ? Math.max(0, limits.reduce((at, t, i) => (t <= r.maxTex ? i : at), -1)) : -1;
        wants.set(slot, { key: slot, slot, score, must, have: !!r, costs: limits.map((t) => this.estimate(meta, t)), size, first: slot === this.active });
      } else { w.score = Math.min(w.score, score); w.must ||= must; }
    };
    want(this.active, 0, true);
    // (open stairs never end in nothing: the room they lead to comes along)
    const g = this.guest, next = g?.slot === this.stairs.get(this.active) ? null : this.stairs.get(this.active) ?? null;
    if (next) want(next, 0.1, true);
    // (the dorm's stairs: the room across, by how soon she could be at the stairs' end; at once near them or past the zone)
    const hand = this.handoff(you);
    if (g && hand) {
      const end = g.away.dir === "up" ? g.away.handoff.a : g.away.handoff.b;
      const u = urgency({ x: you.x, z: you.z, yaw: you.yaw, vx: you.vx, vz: you.vz }, { x: end.at[0], z: end.at[1], nx: -Math.sin(end.out), nz: -Math.cos(end.out) }, WALK, () => clear(end.at[0], end.y + 1.2, end.at[1]));
      want(g.slot, u.score, hand.near || hand.inZone || this.guestForced);
    }
    for (const d of this.doors) {
      if (d.forced) for (const s of [d.aSlot, d.bSlot]) want(s, 0.2, true);
      // (the doors of the room she's in, and of the one up or down its stairs, that much later)
      const from = d.passage ? null : [this.active, next].find((s) => s && (d.aSlot === s || d.bSlot === s));
      if (!from) continue;
      const r = this.doorRel(d), k = d.aSlot === from ? -1 : 1, other = d.aSlot === from ? d.bSlot : d.aSlot;
      const u = urgency({ x: you.x, z: you.z, yaw: you.yaw, vx: you.vx, vz: you.vz }, { x: r.x, z: r.z, nx: k * Math.sin(r.out), nz: k * Math.cos(r.out) }, WALK, () => clear(r.x, r.y + 1.2, r.z));
      const far = from !== this.active || Math.abs(you.y - r.y) > PASSAGE_RISE ? BEYOND : 0, beyond = this.stairs.get(other);
      want(other, u.score + far);
      if (beyond) want(beyond, u.score + far + BEYOND);
    }
    const list = byUrgency([...wants.values()].filter((w) => w.have || w.must || w.score <= HORIZON));
    const sizes = share(list, { bytes: this.budget.maxVramBytes, rooms: this.budget.maxRooms });
    const t = performance.now(), resting = (slot: string) => t - (this.failed.get(slot) ?? -Infinity) < RETRY_MS;
    const scores = new Map(list.map((w) => [w.slot, w.score]));
    const musts = new Set(list.filter((w) => w.must).map((w) => w.slot));
    // a load no longer wanted is called off; a room that's here stays till the memory's wanted for another
    for (const r of [...this.rooms.values()]) if (r.state === "loading" && !musts.has(r.slot) && !sizes.has(r.slot)) this.evict(r.slot);
    // where the memory is short, rooms that are here make do with smaller textures, before the others come
    for (const w of list) {
      const r = this.rooms.get(w.slot), size = sizes.get(w.slot);
      if (r?.state === "ready" && size !== undefined && size < w.size) this.resize(r, limits[size]);
    }
    let loads = [...this.rooms.values()].filter((r) => r.state === "loading").length;
    for (const w of list) {
      const size = sizes.get(w.slot);
      if (size === undefined || this.rooms.has(w.slot) || resting(w.slot)) continue;
      if (loads >= AT_ONCE && !w.must) break;
      const at = w.must ? size : 0;
      if (!this.makeRoomFor(w.costs[at], scores, musts) && !w.must) continue;
      this.load(w.slot, limits[at]);
      loads++;
    }
    // nothing's missing: the nearest room that's to have larger textures gets them (the room she's in first)
    if (!loads) for (const w of list) {
      const r = this.rooms.get(w.slot), size = sizes.get(w.slot);
      if (r?.state !== "ready" || size === undefined || !(size > w.size) || (w.score > SHARPEN && !w.first)) continue;
      if (!this.makeRoomFor(w.costs[size] - r.bytes, scores, new Set([...musts, w.slot]), 0) && !w.first) continue;
      this.resize(r, limits[size]);
      break;
    }
    this.enforceBudget(scores, musts);
  }

  /**
   * The dorm's stairs as they stand for her (the reference's `_handoffs`), in the room at the stairs only (else null):
   * whether she's in the hand-off zone, and whether she's near them, where the room across must be here: always in the
   * small stairwell, from the long corridor only within STAIR_APPROACH of the stairwell's box (it shares x and z with it).
   */
  private handoff(her: { x: number; y: number; z: number }): { inZone: boolean; near: boolean } | null {
    const g = this.guest;
    if (!g || this.active !== g.away.mine) return null;
    const inZone = inHandoffZone(g.away, her.x, her.y, her.z);
    if (g.away.dir === "up") return { inZone, near: true };
    const b = g.bounds;
    const dx = b ? Math.max(b.min[0] - her.x, 0, her.x - b.max[0]) : 0, dz = b ? Math.max(b.min[2] - her.z, 0, her.z - b.max[2]) : 0;
    return { inZone, near: Math.hypot(dx, dz) < STAIR_APPROACH };
  }

  /** What the rooms here and loading take: { count, bytes }. */
  private totals() {
    let count = 0, bytes = 0;
    for (const r of this.rooms.values()) { count++; bytes += r.bytes; }
    return { count, bytes };
  }
  /** The room to free next: the one needed last, and of those not needed at all the one she's been in or near longest ago. */
  private victim(scores: Map<string, number>, protect: Set<string>): StreamRoom | null {
    let best: StreamRoom | null = null, bs = 0;
    for (const r of this.rooms.values()) {
      if (protect.has(r.slot) || r.slot === this.active) continue;
      const score = scores.get(r.slot) ?? Infinity;
      if (!best || score > bs || (score === bs && r.lastUsed < best.lastUsed)) { best = r; bs = score; }
    }
    return best;
  }
  /** Frees rooms until one more of `bytes` fits (the reference's _makeRoomFor). Returns whether it fits. */
  private makeRoomFor(bytes: number, scores: Map<string, number>, protect: Set<string>, rooms = 1): boolean {
    const fits = () => { const t = this.totals(); return t.count + rooms <= this.budget.maxRooms && t.bytes + bytes <= this.budget.maxVramBytes; };
    for (let v; !fits() && (v = this.victim(scores, protect));) this.evict(v.slot);
    return fits();
  }
  /** Frees rooms while over the budget, always keeping the room she's in and those that must be here. */
  private enforceBudget(scores: Map<string, number>, protect: Set<string>) {
    const over = () => { const t = this.totals(); return t.count > this.budget.maxRooms || t.bytes > this.budget.maxVramBytes; };
    for (let v; over() && (v = this.victim(scores, protect));) this.evict(v.slot);
  }

  // ---- every frame -------------------------------------------------------------------------------------------------
  /**
   * Loads the rooms she walks up to, opens their doors, and notices when she walks into another room: then `onSwitch`
   * gets the room and how to turn her onto it, and the stream is the new room's. `her`: feet and facing (the walk's yaw)
   * in the room she's in's space. `clear`: whether nothing stands between her head and a point (a door's middle).
   */
  update(dt: number, her: { x: number; y: number; z: number; yaw: number }, clear: (x: number, y: number, z: number) => boolean): Switch | null {
    if (this.disposed) return null;
    const t = performance.now();
    const v = this.speed(her.x, her.z, dt);
    // (the reference's yaw is a camera's: 0 looks −z; the walk's 0 faces +z)
    const you = { x: her.x, y: her.y, z: her.z, yaw: her.yaw - Math.PI, ...v };
    const active = this.rooms.get(this.active);
    if (active) active.lastUsed = t;
    for (const d of this.doors) if (d.forced && this.passable(d)) d.forced = false;
    // (asked for at the stairs' end: done once it's here, or once she's left the room at the stairs)
    if (this.guestForced && (!this.guest || this.ready(this.guest.slot) || this.active !== this.guest.away.mine)) this.guestForced = false;
    if (t - this.planAt > PLAN_MS) {
      this.planAt = t;
      this.plan(you, clear);
    }
    this.dressDoors(t);
    // which room she's in: of those whose own floor carries her the smallest, but the one she's in until another is
    // clearly smaller; in a doorway she stays in the room she came from till she's past the leaf modelled in the other
    const feet = new THREE.Vector3(her.x, her.y, her.z);
    const inDoor = this.doors.some((d) => {
      if (d.passage || (d.aSlot !== this.active && d.bSlot !== this.active) || !this.passable(d)) return false;
      const { n, t: side, y } = this.doorLocal(d, her.x, her.z), past = d.aSlot === this.active ? n : -n;
      return Math.abs(her.y - y) <= 1.2 && past > -0.05 && past < SWITCH && Math.abs(side) <= d.world.w / 2;
    });
    if (inDoor) return null;
    type Seat = { slot: string; floor: boolean; area: number };
    let cur = null as Seat | null, best = null as Seat | null;
    for (const r of this.rooms.values()) {
      if (r.state !== "ready" || !r.ground || !r.meta.bounds || r.slot === this.guest?.slot) continue; // (that's on the stairs)
      if (!this.inBox(r.slot, feet, -0.02)) continue;
      const b = r.meta.bounds, area = (b.max[0] - b.min[0]) * (b.max[2] - b.min[2]);
      const top = this.rel(r.slot).y + b.max[1] - HEADROOM;
      if (her.y > top) continue;
      const floor = r.ground.floorAt(her.x, her.z, her.y) !== null;
      const c = { slot: r.slot, floor, area };
      if (r.slot === this.active) cur = c;
      if (!best || (c.floor === best.floor ? c.area < best.area : c.floor)) best = c;
    }
    const next = cur && best && (best.floor ? cur.floor && best.area >= cur.area * 0.7 : true) ? cur : best;
    if (next && next.slot !== this.active) return this.switchTo(next.slot);
    return this.handOver(her, t);
  }

  /**
   * The dorm's stairs (the reference's `_checkHandoffs`): in the hand-off zone, with the room across here, she's handed
   * over to its suite, and the stream is that suite's (promote). The way back is armed again once she's left the zone
   * and HANDOFF_REARM_MS has gone by, so she doesn't bounce straight back. Still loading: she's on her own floor's stairs
   * a moment longer.
   */
  private handOver(her: { x: number; y: number; z: number }, t: number): Switch | null {
    const hand = this.handoff(her), g = this.guest;
    if (!hand || !g) return null;
    const guard = this.handoffGuard;
    if (guard) {
      if (!hand.inZone) guard.cleared = true;
      if (!guard.cleared || t - guard.at < HANDOFF_REARM_MS) return null;
      this.handoffGuard = null;
    }
    if (!hand.inZone || !this.ready(g.slot)) return null;
    const sw = this.promote();
    if (sw) this.handoffGuard = { at: t, cleared: false };
    return sw;
  }
  /**
   * The suite across the stairs becomes hers (the reference's `_promoteGuest`): of the suite she's leaving only the room at
   * its stairs stays, as the new one's guest; the rest are freed. She's in the room across, turned onto its space.
   */
  private promote(): Switch | null {
    const g = this.guest!, room = this.rooms.get(g.slot), pivot = this.active;
    if (!room?.loaded || !room.ground) return null;
    const before = this.layout.placed[pivot], after = g.frame; // (both in the suite she's leaving's space)
    for (const r of [...this.rooms.values()]) if (r.slot !== pivot && r.slot !== g.slot) this.evict(r.slot);
    this.suite = g.away.otherSuite;
    this.layout = g.layout;
    this.active = this.view = g.slot;
    this.guestForced = false;
    this.buildDoors();
    this.reframe();
    this.placeAll();
    return switched(room.loaded, room.ground, before, after);
  }

  /** She's walked into another room: it's the one she's in now, and everything turns round onto it. */
  private switchTo(slot: string): Switch | null {
    const room = this.rooms.get(slot), old = this.rooms.get(this.active);
    if (!room?.loaded || !room.ground || !old?.loaded) return null;
    const before = this.layout.placed[this.active], after = this.layout.placed[slot];
    // (which room's drawn is the camera's: it stays the old one till the camera follows her through the doorway)
    this.active = slot;
    for (const d of this.doors) if (d.aSlot !== slot && d.bSlot !== slot) d.forced = false; // (asked for from the room she's left)
    this.reframe();
    this.placeAll();
    return switched(room.loaded, room.ground, before, after);
  }

  /** The room she's in, as a slot of the suite. */
  get activeSlot() { return this.active; }
  /** The room she's in's own surfaces (placed at the origin: hers). */
  get activeGround(): Ground | null { return this.rooms.get(this.active)?.ground ?? null; }

  // ---- drawing -----------------------------------------------------------------------------------------------------
  /**
   * Draws what's behind every open doorway of the room she's in that's in view, for the next picture of the stage's
   * scene with this camera (call it right before that's drawn).
   */
  renderPortals(camera: THREE.PerspectiveCamera) {
    // the room the camera's in is the one drawn: it changes as the camera follows her through a doorway
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const view = this.roomAt(eye) ?? this.active;
    if (view !== this.view && this.ready(view)) {
      this.view = view;
      this.syncScenes();
      this.dressDoors(performance.now()); // (the doorways of rooms no longer in the stage's scene freed, the new ones made)
    }
    const list: Portal[] = [];
    for (const d of this.doors) {
      const host = d.host;
      if (!host || !this.passable(d) || !d.mark) continue;
      const far = this.rooms.get(host === "a" ? d.bSlot : d.aSlot);
      if (!far?.scene) continue;
      list.push({
        id: d.id, mark: d.mark, inset: d.spec[host === "a" ? "b" : "a"].inset,
        renderTarget: (cam, _rt, plane) => this.drawBehind(d, far, host, cam, plane),
      });
    }
    return this.portals.renderPortals({ hostCamera: camera, portals: list });
  }
  /**
   * Draws the room behind a door for renderPortals (and the room up or down its stairs, in its scene with it): clipped at
   * its door plane, the doorway's reveal and leaf with it.
   */
  private drawBehind(d: StreamDoor, far: StreamRoom, host: "a" | "b", camera: THREE.PerspectiveCamera, plane: THREE.Plane) {
    const scene = far.scene!, leaf = d.leaf && d.leafSide !== host ? d.leaf : null;
    const rooms = [...this.rooms.values()].filter((r) => r.scene === scene);
    for (const r of rooms) r.clip[0] = plane;
    if (d.reveal) scene.add(d.reveal);
    if (leaf) { leaf.visible = true; scene.add(leaf); }
    try {
      // (her too: she may be in that room, or in the doorway, where the mark stands in front of her)
      drawWithExtras(scene, this.extras(), () => this.renderer.render(scene, camera));
    } finally {
      for (const r of rooms) r.clip[0] = NO_CLIP;
      d.reveal?.removeFromParent();
      if (leaf) { leaf.visible = false; this.doorGroup.add(leaf); }
    }
  }

  // ---- freeing -----------------------------------------------------------------------------------------------------
  /**
   * Frees every room but the one she's in (the stage's), every room's surfaces (hers too: the stage gave it hers, unless
   * `keepHers`), the doorways and the picture's target.
   */
  dispose({ keepHers = false }: { keepHers?: boolean } = {}) {
    this.disposed = true;
    for (const r of this.rooms.values()) {
      r.abort.abort();
      if (!(keepHers && r.slot === this.active)) r.ground?.dispose(); // (hers, asked for: walked out, hers goes behind its door, outdoorDoors.ts)
      if (r.slot !== this.active && r.loaded) disposeReferenceRoom(r.loaded.group); // (hers stays the stage's)
    }
    this.rooms.clear();
    this.sides.clear();
    for (const s of this.sills.values()) s.sill?.dispose();
    this.sills.clear();
    this.host.removeFromParent();
    this.portals.dispose();
  }

  /** For checks: the rooms here and loading, the rooms drawn in the stage's scene, and their doors, open or not. */
  get stats() {
    const here = this.here();
    return {
      suite: this.suite, guest: this.guest?.slot ?? null, active: this.active, view: this.view, here,
      rooms: [...this.rooms.values()].map((r) => ({ slot: r.slot, scene: r.sceneId, state: r.state })),
      doors: this.doors.filter((d) => here.includes(d.aSlot) || here.includes(d.bSlot)).map((d) => ({
        id: d.id, passage: d.passage, open: this.passable(d), live: !!(d.mark?.userData.portal as PortalLook | undefined)?.live,
      })),
      target: this.portals.targetSize,
    };
  }
}


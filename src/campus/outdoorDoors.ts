import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { Ground, type JoinFilter } from "./ground";
import { createPortalRenderer, drawWithExtras, INSET, swung, type Portal, type PortalLook } from "./portals";
import { disposeReferenceRoom, loadReferenceRoom, sizeRoomTextures, type LoadedRoom, type RoomManifest, type RoomMeta } from "./referenceRoom";
import { REF_TO_WALK } from "./referenceSpace";
import { HORIZON, byUrgency, roomBytes, share, speedometer, urgency, type Want } from "./roomScheduler";
import { DOOR_SPECS, OUTDOOR_PORTALS, makeOutdoorPortalTransform, type Frame, type OutdoorPortal, type PortalTransform, type RoomDoor } from "./suiteLayout";
import { rampProfile, roomFrame } from "./doorRamp";

/**
 * The campus's doors into its buildings, seamless (port plan item 26, part 4; off with `?seamless=0` as the rest): hoo-knows'
 * campus archive's `viewer/outdoor-portals.js` (its `?seamless` preview; its owner's permission, D2), as the walk has it.
 * The rooms behind the doors she could be at soon are loaded ahead, each in a scene of its own, as far as a small budget
 * goes (the reference's BUDGETS); then the doorway's captured leaves swing open and the room shows in it, and she walks in.
 *
 * Unlike the reference, which carries its camera through the door into the room's own space, the walk puts the room on
 * the campus where the door's transform puts it (`makeOutdoorRoomTransform`: the same for every door of a room, so either
 * way in lands in the same place), as the suite's rooms stand beside each other (suiteStream.ts): so she, drawn into the
 * doorway's picture from behind, needs no carrying, and her floor is the room's own surfaces there. The room's never
 * drawn in the campus's scene (rooms don't fit their buildings), only through its doorways. Seen from behind her, she's
 * in the room before the camera is: the stage moves her into the room's own space, the campus freed, once the camera's
 * followed her in (`entered`; the reference, seen from her eyes, crosses at the door plane).
 *
 * Space: the reference's outdoor space is the walk's less REF_TO_WALK; the marks, leaves and sills go into the
 * reference's outdoor group, which stands there, and the rooms' groups and floors are placed in the walk's.
 */

/** Of all rooms here together, by quality (the reference's BUDGETS: a phone the low one): how many, how many bytes. */
const BUDGETS = { low: { rooms: 3, bytes: 20e6 }, mid: { rooms: 3, bytes: 60e6 } };
/** The textures' limits (px): every room's at first (PREVIEW), then the budget's at most, the nearest first. */
const PREVIEW = 256, MAX_TEX = { low: 256, mid: 512 };
const SWING = 1.48; // page/app.js: the leaves stand 1.48 rad open, inwards
const WALK = 6.5; // m/s, as the reference's main.js (it only orders the doors)
const REACH = 60, RISE = 4, SLOPE = 0.15; // no room is loaded for a door farther off (m), or more than RISE (from afar SLOPE of the distance) above or below her
const KEEP_K = 1.25; // a room is kept this much farther than it's loaded
const PLAN_MS = 150, AT_ONCE = 2; // how often to look which rooms are wanted, and how many load at a time
const SHARPEN = 4; // s: only rooms she could be in this soon get larger textures
const RETRY_MS = 8000; // a room that failed to load isn't tried again by itself for this long
const CROSS = -0.15; // she's through at 0.15 m behind the door plane
const DEEP = 1.1; // m behind it she's in the room whatever the camera (doors.ts ARRIVE_IN: where a teleport door puts her)
const THROUGH_MORE = 0.9, THROUGH_SIDE = 0.6; // m: how much deeper than DEEP, and wider than the doorway, the room is hers before she's in it
const SILL = 0.35; // how far outside the door plane its floor reaches (the reference's: the height map has pits before O2a and O6)
/** How high the sill in front of a door is (m above its floor; the reference's, measured on the campus's models). */
const SILL_TOP: Record<string, number> = { O1a: 0.02, O1b: 0.02, O2a: 0.068, O3_5: 0.008, O6: 0.018 };
const DOOR_MARGIN = 0.35; // reach of an open doorway on either side of its plane, where its shut leaves and frame don't count
const INSIDE = 0.6; // how far behind the door plane its sill reaches
const SILL_STEP = 0.05; // m between the probes out from a door (sillOf)
const RAMP_REACH = 4; // m: how far out from a door its porch, steps and the ground before them are looked for
const RAMP_DEPTH = 1.5; // m: how far under a door the ground before it may lie and be ramped up to
/** A plane that clips nothing: the rooms' materials keep one plane either way, so their shaders stay the same. */
const NO_CLIP = new THREE.Plane(new THREE.Vector3(0, 1, 0), 1e6);

/** A door of the campus into a building. */
interface OutDoor {
  p: OutdoorPortal;
  tf: PortalTransform;
  /** Its frame in the reference's space (the door-back panel's where there is one): +z points outside. */
  frame: THREE.Matrix4;
  half: number;
  height: number;
  middle: number;
  /** The captured leaves, and how each stands open that far (found once they've streamed in), or null not yet looked for. */
  swings: [THREE.Object3D, (k: number) => THREE.Matrix4][] | null;
  prism: THREE.Mesh | null;
  back: THREE.Object3D | null;
  pane: THREE.Object3D | null;
  /** Whether each was shown as the walk had it before the door first opened. */
  backShown: boolean;
  paneShown: boolean;
  mark: THREE.Mesh | null;
  reveal: THREE.Mesh | null;
  sill: Ground | null;
  /** The campus floor its sill was measured over, and how far out its porch goes (m; at least SILL). */
  sillFor: Ground | null;
  porch: number;
  openSince: number | null;
  ajar: number;
}

/** A room behind one of the doors, loading or here. */
interface OutRoom {
  id: string;
  meta: RoomMeta;
  state: "loading" | "ready";
  loaded: LoadedRoom | null;
  ground: Ground | null;
  scene: THREE.Scene | null;
  clip: THREE.Plane[];
  /** Where it stands: its frame in the walk's space. */
  frame: Frame;
  maxTex: number;
  bytes: number;
  abort: AbortController;
}

/** A door as the stage's camera meets it (campusStage.ts cameraDoors): where (its plane's middle), the heading past it, its box there. */
export type CameraDoor = RoomDoor & { box: THREE.Box3; cos: number; sin: number; member: boolean };

/** What the stage takes when she's walked in: the room, its floor (in its own space again), and how to turn her onto it. */
export interface Entry {
  door: string;
  room: LoadedRoom;
  ground: Ground;
  /** A point (and a facing) of the walk's space in the room's own. */
  toRoom: (x: number, y: number, z: number, yaw: number) => { x: number; y: number; z: number; yaw: number };
}

export class OutdoorDoors {
  private doors: OutDoor[] = [];
  private rooms = new Map<string, OutRoom>();
  private portals;
  private budget: (typeof BUDGETS)["low"];
  private limits: number[];
  private maxTex: number;
  private failed = new Map<string, number>();
  private speed = speedometer();
  private planAt = 0;
  private wanted: string | null = null; // a door asked for (E at it while it's shut): its room comes whatever the distance
  private disposed = false;
  private joined: { from: Ground; to: Ground } | null = null;
  /** The open doors and their rooms as her floor was last made (walkable): what its filter asks per hit. */
  private openNow: [OutDoor, OutRoom][] = [];
  /** The open doors' camera boxes (cameraDoors), made again when a door opens or shuts. */
  private camDoors: { door: OutDoor; it: CameraDoor }[] | null = null;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private loader: GLTFLoader,
    private manifest: RoomManifest,
    lowMemory: boolean,
    /** The reference's outdoor group (its meshes by name, in its own space, under it). */
    private world: THREE.Object3D,
    private named: () => Record<string, THREE.Object3D[]>,
    /** The scene a door's room loads: the light version of it the walk shows now (the halls'). */
    private sceneOf: (targetScene: string) => string,
    /** What's drawn into a doorway's picture with the room behind it (her and her shadow). */
    private extras: () => THREE.Object3D[],
    /** What the stage adds to a room of its own, for one loaded here. */
    private dress: (room: LoadedRoom) => void,
  ) {
    const q = lowMemory ? "low" : "mid";
    this.budget = BUDGETS[q];
    this.maxTex = MAX_TEX[q];
    this.limits = this.maxTex > PREVIEW ? [PREVIEW, this.maxTex] : [this.maxTex];
    this.portals = createPortalRenderer({ renderer, quality: q });
    for (const p of OUTDOOR_PORTALS) {
      const tf = makeOutdoorPortalTransform(p), o = p.outdoor;
      this.doors.push({
        p, tf, frame: new THREE.Matrix4().makeRotationY(o.inYaw).setPosition(o.at[0], o.y, o.at[1]), half: o.w / 2, height: o.h, middle: 0,
        swings: null, prism: null, back: null, pane: null, backShown: false, paneShown: false, mark: null, reveal: null, sill: null, sillFor: null, porch: 0, openSince: null, ajar: 0,
      });
    }
  }

  // ---- where things are ------------------------------------------------------------------------------------------------
  /** How far a walk-space point is outside a door's plane (> 0 out on the campus), and to its side. */
  private outO(d: OutDoor, x: number, z: number) { return d.tf.outO(x - REF_TO_WALK.x, z - REF_TO_WALK.z); }
  private lateral(d: OutDoor, x: number, z: number) {
    const yaw = d.p.outdoor.inYaw, dx = x - REF_TO_WALK.x - d.p.outdoor.at[0], dz = z - REF_TO_WALK.z - d.p.outdoor.at[1];
    return dx * Math.cos(yaw) - dz * Math.sin(yaw);
  }
  /** A door's floor in the walk's space. */
  private floorY(d: OutDoor) { return d.p.outdoor.y + REF_TO_WALK.y; }
  /** The scene id of the room behind a door now. */
  private roomOf(d: OutDoor) { return this.sceneOf(d.p.targetScene); }
  private metaOf(id: string) { return this.manifest.scenes.find((s) => s.id === id); }
  /** Whether a walk-space point is inside a room's box (where it's placed), `pad` in from its walls. */
  private inRoom(r: OutRoom, p: THREE.Vector3, pad = 0): boolean {
    const b = r.meta.bounds;
    if (!b) return false;
    const f = r.frame, dx = p.x - f.x, dz = p.z - f.z, c = Math.cos(f.yaw), s = Math.sin(f.yaw);
    const x = dx * c - dz * s, z = dx * s + dz * c, y = p.y - f.y;
    return x >= b.min[0] + pad && x <= b.max[0] - pad && z >= b.min[2] + pad && z <= b.max[2] - pad && y >= b.min[1] - 0.6 && y <= b.max[1] + 0.2;
  }
  private frameOf(d: OutDoor): Frame { return roomFrame(d.p); }

  // ---- the doors --------------------------------------------------------------------------------------------------
  /**
   * A door's own meshes (the reference's: its door-back panel, the walk's window pane in front of it, its captured leaves
   * and how each swings open, inwards about the jamb farther from the doorway's middle), found once they've streamed in;
   * plain boxes where none were captured (the reference's prism). Its mark, reveal and sill made with them.
   */
  private dressDoor(d: OutDoor) {
    const named = this.named(), p = d.p, o = p.outdoor;
    const back = named[p.backName ?? `door-back-${p.id}`]?.[0] ?? null;
    if (back) {
      d.back = back;
      d.backShown = back.visible;
      d.frame = back.matrix.clone();
      const g = (back as THREE.Mesh).geometry;
      if (g) {
        if (!g.boundingBox) g.computeBoundingBox(); // (a streamed piece has its own: its numbers have left the page, referenceData.ts toGeometry)
        const bb = g.boundingBox!;
        if (bb.max.x - bb.min.x > 0.3 && bb.max.y > 1) {
          d.half = (bb.max.x - bb.min.x) / 2;
          d.middle = (bb.max.x + bb.min.x) / 2;
          d.height = bb.max.y;
        }
      }
    }
    d.pane = named[`door-window-${p.id}`]?.[0] ?? null;
    d.paneShown = d.pane?.visible ?? false;
    const own = new RegExp(`^door-leaf-${p.id}[LR]?$`), m = new THREE.Matrix4(), r = new THREE.Matrix4(), t = new THREE.Matrix4(), v = new THREE.Vector3();
    d.swings = [];
    for (const name of new Set([...p.leafNames, ...Object.keys(named).filter((n) => own.test(n))])) {
      for (const leaf of named[name] ?? []) {
        const mesh = leaf as THREE.Mesh;
        if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) continue;
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const bb = mesh.geometry.boundingBox!, base = mesh.matrix.clone();
        const hz = Math.min(bb.max.z, Math.max(bb.min.z, 0)); // (the door plane, through the leaf)
        const away = (x: number) => { v.set(x, 0, hz).applyMatrix4(base); return Math.hypot(v.x - o.at[0], v.z - o.at[1]); };
        const [hx, fx] = away(bb.min.x) >= away(bb.max.x) ? [bb.min.x, bb.max.x] : [bb.max.x, bb.min.x];
        const turned = (angle: number) => base.clone().multiply(m.makeTranslation(hx, 0, hz).multiply(r.makeRotationY(angle)).multiply(t.makeTranslation(-hx, 0, -hz)));
        const inward = (s: number) => { v.set(fx, 0, hz).applyMatrix4(turned(s)); return d.tf.outO(v.x, v.z); };
        const open = SWING * (inward(1) <= inward(-1) ? 1 : -1);
        d.swings.push([mesh, (k) => (k ? turned(open * k) : base)]);
      }
    }
    const spec = DOOR_SPECS[p.id], at = d.frame.clone().multiply(m.makeTranslation(d.middle, 0, 0));
    if (!d.swings.length && spec) {
      d.prism = this.portals.makeDoorPrism({ w: d.half * 2, h: d.height, color: spec.leafColor, doubleLeaf: spec.doubleLeaf, swing: -Math.abs(spec.swing || SWING), hingeSide: spec.hingeSide || 1, slide: 0, pull: false });
      d.prism.name = `door-leaf-${p.id}`;
      d.prism.matrixAutoUpdate = false;
      d.prism.matrix.copy(at);
      d.prism.matrixWorldNeedsUpdate = true;
      d.prism.visible = false;
      this.world.add(d.prism);
    }
    d.mark = this.portals.makePortalMark({ w: d.half * 2, h: d.height });
    d.mark.name = `portal-mark-${p.id}`;
    d.mark.matrixAutoUpdate = false;
    d.mark.matrix.copy(at);
    d.mark.matrixWorldNeedsUpdate = true; // (set by hand: three doesn't know)
    this.world.add(d.mark);
    d.reveal = this.portals.makeReveal({
      w: d.half * 2, h: d.height, inset: spec?.a?.inset ?? INSET, color: spec?.a?.color ?? spec?.leafColor ?? 0x808080,
      to: spec ? { w: spec.w, h: spec.h, x: -d.middle } : null,
    });
    d.reveal.matrixAutoUpdate = false;
  }
  /**
   * Her floor through a doorway, never drawn (the user's choice, 2026-12-31: docs/data-not-from-the-dump.md): from INSIDE
   * behind its plane out to SILL before it (the reference's), or as far as the campus has floor at the door's height (its
   * porch, or its steps' top tread: the reference's porch slabs aren't her floor), and where the ground she walks on lies
   * lower, a ramp down to it past the last tread above it (over the drawn steps; at most 35°). Before the school's doors
   * the courtyard's story set lies 0.56 m under the reference's door, before the music hall's the ground 0.83 m
   * (measured 2026-12-31): teleport doors put their spot on whatever floor is there, a door walked through needs a way up.
   */
  private sillOf(d: OutDoor, campus: Ground): Ground {
    const y = this.floorY(d), [nx, nz] = d.tf.nO, at = this.doorAt(d);
    // (the highest floor at each step out along the door's middle, from its height to RAMP_DEPTH under it)
    const h: (number | null)[] = [];
    for (let i = 0; i * SILL_STEP <= RAMP_REACH; i++) {
      const n = i * SILL_STEP;
      h.push(campus.floorsUnder(at.x + nx * n, at.z + nz * n, y + 0.1, y - RAMP_DEPTH)[0] ?? null);
    }
    const { flat, end, drop } = rampProfile(h, y, SILL_STEP, SILL);
    d.porch = flat;
    const top0 = SILL_TOP[d.p.id] ?? 0, low = drop > 0.1 ? -drop : top0, w = Math.max(0.6, d.half * 2 - 0.3) / 2;
    // (in the door's frame: x across, y up from its floor, z out of it; the flat part, then the ramp)
    const rows: [number, number][] = [[-INSIDE, top0], [flat, top0], [end, low]];
    const pos: number[] = [];
    for (let k = 0; k + 1 < rows.length; k++) {
      const [z0, y0] = rows[k], [z1, y1] = rows[k + 1];
      if (z1 - z0 < 1e-3) continue;
      pos.push(-w, y0, z0, -w, y1, z1, w, y1, z1, -w, y0, z0, w, y1, z1, w, y0, z0);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    const strip = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    strip.matrixAutoUpdate = false;
    strip.matrix.makeTranslation(REF_TO_WALK.x, REF_TO_WALK.y, REF_TO_WALK.z).multiply(d.frame).multiply(new THREE.Matrix4().makeTranslation(d.middle, 0, 0));
    const sill = new Ground(strip, null);
    geo.dispose();
    (strip.material as THREE.Material).dispose();
    return sill;
  }
  /** A door's middle on its floor, in the walk's space. */
  private doorAt(d: OutDoor) {
    return new THREE.Vector3(d.p.outdoor.at[0] + REF_TO_WALK.x, this.floorY(d), d.p.outdoor.at[1] + REF_TO_WALK.z);
  }
  /** Opens a door while its room is here (its leaves swing in, its panel and pane go), shuts it while it isn't. */
  private dressDoors(t: number) {
    for (const d of this.doors) {
      const room = this.rooms.get(this.roomOf(d)), live = room?.state === "ready";
      if (live && !d.mark) {
        this.dressDoor(d);
        this.camDoors = null;
      }
      d.openSince = live ? d.openSince ?? t : null;
      const ajar = live ? swung(d.openSince!, t) : 0;
      if (!live) (d.mark?.userData.portal as PortalLook | undefined)?.clear();
      // (as they were captured while it's shut: the walk's pane hides the panel behind it where it put one)
      if (d.back) d.back.visible = d.backShown && !live;
      if (d.pane) d.pane.visible = d.paneShown && !live;
      if (d.prism) d.prism.visible = live;
      if (ajar === d.ajar) continue;
      d.ajar = ajar;
      for (const [leaf, at] of d.swings ?? []) { leaf.matrix.copy(at(ajar)); leaf.updateMatrixWorld(true); }
      d.prism?.userData.setAjar(ajar);
    }
  }
  /** Whether a door stands open (its room's here): she walks through it, no E. */
  isOpen(id: string): boolean {
    const d = this.doors.find((x) => x.p.id === id);
    return !!d && this.rooms.get(this.roomOf(d))?.state === "ready";
  }
  /** E at a shut door: its room asked for at once, however far (the reference's ready()). Whether it can come. */
  openDoor(id: string): boolean {
    const d = this.doors.find((x) => x.p.id === id);
    // (a room that can't load here, or didn't a moment ago: the door's used as a teleport door instead)
    if (!d || !this.metaOf(this.roomOf(d)) || performance.now() - (this.failed.get(this.roomOf(d)) ?? -Infinity) < RETRY_MS) return false;
    this.wanted = id;
    this.planAt = 0;
    return true;
  }

  // ---- her floor ----------------------------------------------------------------------------------------------------
  /** The live doors and their rooms. */
  private open(): [OutDoor, OutRoom][] {
    const out: [OutDoor, OutRoom][] = [];
    for (const d of this.doors) {
      const r = this.rooms.get(this.roomOf(d));
      if (r?.state === "ready" && r.ground) out.push([d, r]);
    }
    return out;
  }
  /** A room's surfaces count behind its door's plane only, and in its open doorway not its walls (its modelled shut door). */
  private acceptRoom(r: OutRoom) {
    const doors = this.doors.filter((d) => this.roomOf(d) === r.id);
    // (in line with one of its doors, behind it: through; and there not its walls in the doorway, its modelled shut door)
    return (p: THREE.Vector3, level: boolean): boolean => doors.some((d) => {
      const o = this.outO(d, p.x, p.z), t = Math.abs(this.lateral(d, p.x, p.z));
      if (!(o <= 0.02 && (o > -0.05 || this.through(d, o, t)) && t <= d.half + THROUGH_SIDE)) return false;
      return level || !(o > -DOOR_MARGIN && t <= d.half + 0.05 && p.y < this.floorY(d) + d.height + 0.2);
    });
  }
  /**
   * The campus's surfaces at an open door: no walls in the doorway or over its porch (its shut leaves, frame and panel;
   * before the school's doors the courtyard's story set's own wall, 0.4 m out, not drawn there), nor anything of it
   * behind the door plane where the room stands (her floor and walls there are the room's).
   */
  private acceptCampus: JoinFilter = (p, level, owner) => {
    // (a room's or a sill's own surfaces are theirs to judge: acceptRoom)
    if (this.openNow.some(([d, r]) => owner === r.ground || owner === d.sill)) return true;
    for (const [d, r] of this.openNow) {
      const o = this.outO(d, p.x, p.z), y = this.floorY(d), t = Math.abs(this.lateral(d, p.x, p.z));
      if (!level && o > -DOOR_MARGIN && o < Math.max(DOOR_MARGIN, d.porch) && t <= d.half + 0.05 && p.y > y - 0.3 && p.y < y + d.height + 0.2) return false;
      if (this.through(d, o, t) && this.inRoom(r, p)) return false;
    }
    return true;
  };
  /**
   * Whether a point `o` behind a door's plane and `t` to its side (outO, lateral) is where she'd be come in by that door:
   * in line with its doorway, as deep as she goes before she's in the room (DEEP) and a little more. Not beside its
   * building, where a room that doesn't fit it may reach out behind its facade's plane: the campus is hers there.
   */
  private through(d: OutDoor, o: number, t: number) {
    return o < -0.05 && o > -(DEEP + THROUGH_MORE) && t <= d.half + THROUGH_SIDE;
  }
  /** Her floor and walls on the campus (`campus`), with the rooms behind its open doors and their sills, each where it counts. */
  walkable(campus: Ground): Ground {
    if (this.joined?.from === campus) return this.joined.to;
    const open = this.openNow = this.open();
    if (!open.length) return campus;
    // (each open door's sill measured over the campus's floor as it is now)
    for (const [d] of open) {
      if (d.sillFor === campus) continue;
      d.sill?.dispose();
      d.sill = this.sillOf(d, campus);
      d.sillFor = campus;
    }
    const parts = [campus, ...open.flatMap(([d, r]) => [r.ground!, ...(d.sill ? [d.sill] : [])])];
    this.joined = { from: campus, to: Ground.join(parts, this.acceptCampus) };
    return this.joined.to;
  }

  // ---- loading ------------------------------------------------------------------------------------------------------
  private load(id: string, meta: RoomMeta, d: OutDoor) {
    const maxTex = this.limits[0];
    const room: OutRoom = {
      id, meta, state: "loading", loaded: null, ground: null, scene: null, clip: [NO_CLIP], frame: this.frameOf(d), maxTex,
      bytes: roomBytes(meta as Parameters<typeof roomBytes>[0], maxTex), abort: new AbortController(),
    };
    this.rooms.set(id, room);
    const gone = () => this.disposed || room.abort.signal.aborted || this.rooms.get(id) !== room;
    loadReferenceRoom(this.loader, id).then(async (loaded) => {
      if (!gone()) {
        this.dress(loaded);
        await sizeRoomTextures(loaded.group, maxTex).done;
      }
      if (gone()) return void disposeReferenceRoom(loaded.group);
      const f = room.frame;
      room.ground = new Ground(loaded.group, null);
      room.ground.place(f.x, f.y, f.z, f.yaw);
      room.ground.setAccept(this.acceptRoom(room));
      loaded.group.position.set(f.x, f.y, f.z);
      loaded.group.rotation.set(0, f.yaw, 0);
      loaded.group.updateMatrixWorld(true);
      loaded.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) mat.clippingPlanes = room.clip;
      });
      room.scene = new THREE.Scene();
      room.scene.background = loaded.background;
      room.scene.add(loaded.group);
      room.loaded = loaded;
      room.state = "ready";
      this.joined = null;
      this.camDoors = null;
    }, (e) => {
      if (this.rooms.get(id) === room) this.rooms.delete(id);
      this.failed.set(id, performance.now());
      if (this.wanted && this.roomOf(this.doors.find((x) => x.p.id === this.wanted)!) === id) this.wanted = null;
      console.warn(`[campus] ${meta.name} didn't load behind its door`, e);
    });
  }
  private drop(id: string) {
    const r = this.rooms.get(id);
    if (!r) return;
    this.rooms.delete(id);
    r.abort.abort();
    r.ground?.dispose();
    if (r.loaded) {
      r.loaded.group.removeFromParent();
      disposeReferenceRoom(r.loaded.group);
    }
    this.joined = null;
    this.camDoors = null;
  }
  /** Gives a room that's here larger or smaller textures (the reference's resize; nothing loads again). */
  private resize(r: OutRoom, maxTex: number) {
    if (!r.loaded || r.maxTex === maxTex) return;
    sizeRoomTextures(r.loaded.group, maxTex);
    r.maxTex = maxTex;
    r.bytes = roomBytes(r.meta as Parameters<typeof roomBytes>[0], maxTex);
  }
  /** Loads the rooms she could be in soon, the most urgent first, as far as the budget goes, and frees the others (the reference's plan). */
  private plan(you: { x: number; y: number; z: number; yaw: number; vx: number; vz: number }, clear: (x: number, y: number, z: number) => boolean) {
    const t = performance.now(), all = new Map<string, Want & { id: string; door: OutDoor; meta: RoomMeta; now: boolean }>();
    for (const d of this.doors) {
      const id = this.roomOf(d), room = this.rooms.get(id), must = d.p.id === this.wanted, meta = this.metaOf(id);
      if (!meta || (!room && t - (this.failed.get(id) ?? -Infinity) < RETRY_MS && !must)) continue;
      const ax = d.p.outdoor.at[0] + REF_TO_WALK.x, az = d.p.outdoor.at[1] + REF_TO_WALK.z, r = Math.hypot(you.x - ax, you.z - az), k = room ? KEEP_K : 1;
      const u = urgency(you, { x: ax, z: az, nx: d.tf.nO[0], nz: d.tf.nO[1] }, WALK, () => clear(ax + d.tf.nO[0], this.floorY(d) + 1.2, az + d.tf.nO[1]));
      const now = r < REACH * k && Math.abs(you.y - this.floorY(d)) < Math.max(RISE, r * SLOPE) * k, was = all.get(id);
      if (was) { was.must ||= must; was.now ||= now; if (was.score <= u.score) continue; }
      const size = !room ? -1 : room.maxTex >= this.maxTex ? this.limits.length - 1 : 0, costs = this.limits.map((x) => roomBytes(meta as Parameters<typeof roomBytes>[0], x));
      if (room) costs[size] = room.bytes;
      if (!must) costs[0] = Math.min(costs[0], this.budget.bytes); // (one alone always has its place)
      all.set(id, { key: id, id, door: d, meta, score: u.score, must: must || !!was?.must, now: now || !!was?.now, have: !!room, size, costs, first: false });
    }
    const list = byUrgency([...all.values()]), here = list.filter((w) => w.must || (w.now && (w.have || w.score <= HORIZON)));
    const sizes = share(here, this.budget);
    for (const id of [...this.rooms.keys()]) if (!sizes.has(id)) this.drop(id);
    let busy = [...this.rooms.values()].filter((r) => r.state === "loading").length;
    for (const w of here) if (sizes.has(w.id) && !this.rooms.has(w.id) && (w.must || busy < AT_ONCE)) { this.load(w.id, w.meta, w.door); busy++; }
    // (all here: the nearest gets its larger textures; one that makes room for another smaller ones)
    const other = (w: (typeof here)[number]) => sizes.has(w.id) && sizes.get(w.id) !== w.size && this.rooms.get(w.id)?.state === "ready";
    const w = here.find((x) => other(x) && sizes.get(x.id)! < x.size) ?? (busy ? null : here.find((x) => other(x) && x.score < SHARPEN));
    if (w) this.resize(this.rooms.get(w.id)!, this.limits[sizes.get(w.id)!]);
  }

  // ---- every frame --------------------------------------------------------------------------------------------------
  /**
   * Loads the rooms behind the doors she walks up to and opens their doors. `her`: feet and facing (the walk's) in the walk's
   * space; `clear`: whether nothing stands between her head and a point.
   */
  update(dt: number, her: { x: number; y: number; z: number; yaw: number }, clear: (x: number, y: number, z: number) => boolean) {
    if (this.disposed) return;
    const t = performance.now();
    const v = this.speed(her.x, her.z, dt);
    if (t - this.planAt > PLAN_MS) {
      this.planAt = t;
      // (the reference's yaw is a camera's: 0 looks −z; the walk's 0 faces +z)
      this.plan({ x: her.x, y: her.y, z: her.z, yaw: her.yaw - Math.PI, ...v }, clear);
    }
    if (this.wanted && this.isOpen(this.wanted)) this.wanted = null;
    this.dressDoors(t);
  }

  /**
   * The door she's walked in by, once the camera's followed her through it into the room (the stage moves her there), or
   * null: she's 0.15 m behind its plane, in its doorway or further in the room, and the camera's in the room's box behind
   * it; or she's DEEP in, where a teleport door puts her, with the camera still out (it trails 3.4 m; a room's door keeps it
   * in once she's there, as after a teleport: the stairs room behind the roof's door hasn't room for it to follow).
   */
  entered(her: THREE.Vector3, eye: THREE.Vector3): string | null {
    let best: OutDoor | null = null, side = Infinity;
    for (const [d, r] of this.open()) {
      const o = this.outO(d, her.x, her.z), t = Math.abs(this.lateral(d, her.x, her.z));
      if (o >= CROSS || t > d.half + THROUGH_SIDE || !this.inRoom(r, her, -0.3)) continue;
      if (!(o < -DEEP || (this.outO(d, eye.x, eye.z) < -0.05 && this.inRoom(r, eye)))) continue;
      // (of a room's doors the one she came in by: the school's two front doors lead into one foyer)
      if (t < side) [best, side] = [d, t];
    }
    return best?.p.id ?? null;
  }

  /**
   * Hands the room behind door `id` over to the stage, out of its place on the campus (its group and floor in its own
   * space again), and frees everything else here.
   */
  take(id: string): Entry | null {
    const d = this.doors.find((x) => x.p.id === id), r = d && this.rooms.get(this.roomOf(d));
    if (!d || !r?.loaded || !r.ground) return null;
    this.rooms.delete(r.id);
    const f = r.frame, c = Math.cos(f.yaw), s = Math.sin(f.yaw), g = r.loaded.group;
    g.removeFromParent();
    g.position.set(0, 0, 0);
    g.rotation.set(0, 0, 0);
    g.updateMatrixWorld(true);
    r.clip[0] = NO_CLIP;
    r.ground.place(0, 0, 0, 0);
    r.ground.setAccept(null);
    this.joined = null;
    this.camDoors = null;
    return {
      door: id, room: r.loaded, ground: r.ground,
      toRoom: (x, y, z, yaw) => {
        const dx = x - f.x, dz = z - f.z;
        return { x: dx * c - dz * s, y: y - f.y, z: dx * s + dz * c, yaw: yaw - f.yaw };
      },
    };
  }

  /**
   * The open doors as the follow camera meets them (the stage's camera doors, as a room's doors to the campus have them),
   * while her head's out on the campus before them: a thin box just past each door's plane on its building's side, in the
   * walk's space, so the camera behind her stops at it rather than going on into the building, where only the doorway's
   * picture shows the room. Not once she's through (her head behind the plane): then the camera trails her in.
   */
  cameraDoors(head: THREE.Vector3): readonly CameraDoor[] {
    if (!this.camDoors) {
      this.camDoors = [];
      for (const [d] of this.open()) {
        if (!d.mark) continue; // (measured once it's dressed)
        d.mark.updateWorldMatrix(true, false, true); // (not drawn yet, maybe: its matrix is set by hand)
        const at = new THREE.Vector3().setFromMatrixPosition(d.mark.matrixWorld), inward = d.p.outdoor.inYaw + Math.PI, w = d.half * 2;
        const box = new THREE.Box3(new THREE.Vector3(-(w + 0.15) / 2, 0, 0), new THREE.Vector3((w + 0.15) / 2, d.height + 0.5, 0.1));
        this.camDoors.push({ door: d, it: { at: [at.x, at.z], y: at.y, out: inward, w, box, cos: Math.cos(inward), sin: Math.sin(inward), member: false } });
      }
    }
    return this.camDoors.filter(({ door }) => this.outO(door, head.x, head.z) > 0).map(({ it }) => it);
  }

  /**
   * Takes a room back as the room behind door `id` (walked out of it onto the campus, campusExits.ts): placed where the
   * door puts it, its floor with it, shown in the doorway at once, open as she left it. Whether it's taken (not: it's not
   * the room that door leads to now; the caller frees it).
   */
  adopt(id: string, loaded: LoadedRoom, ground: Ground): boolean {
    const d = this.doors.find((x) => x.p.id === id);
    if (!d || this.disposed || this.roomOf(d) !== loaded.meta.id) return false;
    this.drop(loaded.meta.id);
    const f = this.frameOf(d), maxTex = this.maxTex;
    const room: OutRoom = {
      id: loaded.meta.id, meta: loaded.meta, state: "ready", loaded, ground, scene: new THREE.Scene(), clip: [NO_CLIP], frame: f, maxTex,
      bytes: roomBytes(loaded.meta as Parameters<typeof roomBytes>[0], maxTex), abort: new AbortController(),
    };
    sizeRoomTextures(loaded.group, maxTex);
    ground.place(f.x, f.y, f.z, f.yaw);
    ground.setAccept(this.acceptRoom(room));
    loaded.group.position.set(f.x, f.y, f.z);
    loaded.group.rotation.set(0, f.yaw, 0);
    loaded.group.updateMatrixWorld(true);
    loaded.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) mat.clippingPlanes = room.clip;
      if ((o as THREE.Light).isLight) o.visible = true; // (a building's rooms lit by one of them: its own lamps again)
    });
    room.scene!.background = loaded.background;
    room.scene!.add(loaded.group);
    this.rooms.set(room.id, room);
    for (const x of this.doors) if (this.roomOf(x) === room.id) x.openSince = -Infinity; // (it's been open all along)
    this.joined = null;
    this.camDoors = null;
    return true;
  }

  /** Frees every room here and shuts the doors as they were captured (the campus kept aside while she's in a room). */
  shutAll() {
    this.wanted = null;
    for (const id of [...this.rooms.keys()]) this.drop(id);
    this.dressDoors(performance.now());
  }

  /**
   * Shows doors open, or as captured, for one picture (the kept campus seen out of a room's ways out: those doors stand
   * open onto it, campusExits.ts): their leaves, panel and pane; no room of theirs is drawn.
   */
  lookOpen(ids: readonly string[], open: boolean) {
    for (const d of this.doors) {
      if (!ids.includes(d.p.id)) continue;
      if (!d.swings) this.dressDoor(d);
      const k = open ? 1 : 0;
      for (const [leaf, at] of d.swings ?? []) { leaf.matrix.copy(at(k)); leaf.updateMatrixWorld(true); }
      d.prism?.userData.setAjar(k);
      if (d.prism) d.prism.visible = open;
      if (d.back) d.back.visible = d.backShown && !open;
      if (d.pane) d.pane.visible = d.paneShown && !open;
      (d.mark?.userData.portal as PortalLook | undefined)?.clear();
    }
  }

  // ---- drawing ------------------------------------------------------------------------------------------------------
  /** Draws what's behind every open doorway in view, for the next picture of the campus with this camera. */
  renderPortals(camera: THREE.PerspectiveCamera) {
    const list: Portal[] = [];
    for (const [d, r] of this.open()) {
      if (!d.mark || !r.scene) continue;
      list.push({ id: d.p.id, mark: d.mark, inset: DOOR_SPECS[d.p.id]?.a?.inset, renderTarget: (cam, _rt, plane) => this.drawBehind(d, r, cam, plane) });
    }
    return this.portals.renderPortals({ hostCamera: camera, portals: list });
  }
  /** Draws a door's room for renderPortals: clipped behind its door plane, with the doorway's reveal and her. */
  private drawBehind(d: OutDoor, r: OutRoom, camera: THREE.PerspectiveCamera, plane: THREE.Plane) {
    const scene = r.scene!;
    r.clip[0] = plane;
    if (d.reveal) {
      d.reveal.matrix.copy(d.mark!.matrixWorld);
      scene.add(d.reveal);
      d.reveal.updateMatrixWorld(true);
    }
    try {
      drawWithExtras(scene, this.extras(), () => this.renderer.render(scene, camera));
    } finally {
      r.clip[0] = NO_CLIP;
      d.reveal?.removeFromParent();
    }
  }

  // ---- freeing ------------------------------------------------------------------------------------------------------
  /** Frees every room, the doorways' meshes and the picture's target, and shuts the doors as they were captured. */
  dispose() {
    if (this.disposed) return;
    for (const id of [...this.rooms.keys()]) this.drop(id);
    this.dressDoors(performance.now());
    this.disposed = true;
    for (const d of this.doors) d.sill?.dispose();
    this.portals.dispose();
  }

  /** For checks: the rooms here and loading, and the doors, open or not. */
  get stats() {
    return {
      rooms: [...this.rooms.values()].map((r) => ({ id: r.id, state: r.state, maxTex: r.maxTex })),
      bytes: [...this.rooms.values()].reduce((n, r) => n + r.bytes, 0),
      doors: this.doors.map((d) => ({ id: d.p.id, open: this.isOpen(d.p.id), live: !!(d.mark?.userData.portal as PortalLook | undefined)?.live, leaves: d.swings?.length ?? null })),
      target: this.portals.targetSize,
    };
  }
}

import * as THREE from "three";
import { MeshBVH, acceleratedRaycast } from "three-mesh-bvh";
import { slices } from "./referenceTasks.ts"; // (.ts: ground.test.mjs runs it in node)
import type { Occluder } from "./occluders";

/**
 * Where she can walk on the campus: one bounding volume tree (three-mesh-bvh) over the venue's solid surfaces in world
 * space, copied as the venue comes in (before LiveVenue batches its renderers). Its floor is whatever level surface is
 * under her feet within a step; its walls are whatever stands in her way at knee or chest height.
 *
 * Left out of it: the moving lights (Fixtures, MovingSpot) and their beams, effects, the sky's effect set, additive and
 * see-through surfaces (light cones, glows, whatever their names), and the far campus's base plane under everything
 * (y −23, Ground_outfield_base): none of it is something to stand on or bump into.
 */
export const SKIP = /fixture|movingspot|beam|effect|skyeffect|flare|laser|outfield_base/i;
/**
 * Of a room's see-through meshes (Ground.ofRoom's glass), by their names, those that aren't glass: light shafts and shadows
 * laid on the floor (the dorm corridor's Daylight_Lighting, the music hall's Light_In, the members' rooms' shadow decals;
 * the reference's 35 rooms, 2027-01-01).
 */
const NOT_GLASS = /lighting|light_in|shadow/i;

/** How high a step she climbs and how far down one she steps (m); her body's radius (m). */
export const STEP_UP = 0.45;
export const STEP_DOWN = 0.9;
export const RADIUS = 0.25;
/** A surface this level (normal's y) is floor; steeper is wall. */
export const LEVEL = 0.6;

const DOWN = new THREE.Vector3(0, -1, 0);
const normal = new THREE.Vector3(), spot = new THREE.Vector3(), inverse = new THREE.Matrix4();
const IDENTITY = new THREE.Matrix4(), isIdentity = (m: THREE.Matrix4) => m.equals(IDENTITY);

/** Her rays' heights over her feet (knee and chest), and their starts (bodyRays: reused by every step). */
const BODY_UP = [STEP_UP + 0.05, 1.1], BODY_SIDES = [0, 1, -1];
const rays = Array.from({ length: 6 }, () => new THREE.Vector3()), rayEnd = new THREE.Vector3();

/** Where her rays for a step from `from` (feet) along `dir` start: at knee and chest height, and each side of her. */
function bodyRays(from: THREE.Vector3, dir: THREE.Vector3): THREE.Vector3[] {
  const sx = -dir.z * RADIUS * 0.8, sz = dir.x * RADIUS * 0.8;
  BODY_UP.forEach((up, i) => BODY_SIDES.forEach((s, k) => rays[i * 3 + k].set(from.x + sx * s, from.y + up, from.z + sz * s)));
  return rays;
}

/**
 * Ground.clearance against solids that aren't part of a Ground (the trees' trunks: storyGround.ts and referenceFlora.ts
 * trunks), by the same rays; the front of any surface of theirs they meet stops her (from inside one she walks out). The
 * rays are 0.2 m apart: the trunks are wider where she meets them (the reference's at least 0.2 m across, 2027-01-01).
 */
export function clearanceOf(solid: Occluder, from: THREE.Vector3, dir: THREE.Vector3, far: number): number {
  let free = far;
  for (const o of bodyRays(from, dir)) {
    const d = solid.hit(o, rayEnd.copy(o).addScaledVector(dir, far + RADIUS), THREE.FrontSide);
    if (d !== null) free = Math.min(free, Math.max(0, d - RADIUS));
  }
  return free;
}

/** A floor built elsewhere: its triangles in world space, their tree (MeshBVH.serialize's roots, the index it reordered), the box round them. */
export interface BuiltFloor {
  positions: Float32Array;
  index: Uint32Array;
  twoSided: Uint8Array;
  roots: ArrayBuffer[];
  /** min x, y, z, max x, y, z */
  box: number[];
}

/** One tree of surfaces: a Ground's own, or one of those a joined Ground asks (Ground.join). */
interface Part {
  geometry: THREE.BufferGeometry;
  /** A mesh that's never drawn, for the raycaster (it asks the tree through the geometry's boundsTree). */
  mesh: THREE.Mesh;
  /**
   * Per vertex: its mesh is drawn from both sides (a double-sided material), for sightline's camerasSide (per vertex, as the
   * tree reorders the triangles but not the vertices).
   */
  twoSided: Uint8Array;
  /**
   * Which of its hits count (a point in the ground's space, and whether it's on a level surface, a floor): all, or for a
   * room among others (seamless doors, suiteStream.ts), only those on its own side of its doorways.
   */
  accept: ((p: THREE.Vector3, level: boolean) => boolean) | null;
  /** The Ground it was built for (a joined Ground's filter tells them apart). */
  owner: Ground;
  /** A room's glass (Ground.ofRoom): only the camera meets it (sightline), nothing that walks or finds a floor. */
  glass: boolean;
}

/** Which hits of a joined Ground count, besides each part's own accept: by the point, whether it's level, and whose it is. */
export type JoinFilter = (p: THREE.Vector3, level: boolean, owner: Ground) => boolean;

/** How far over a level surface another ground drawn takes it off her floor (m; drawnOnTop): past a step, to a hill's height. */
export const COVER = { from: 0.25, to: 20 };

/**
 * A join's filter for two grounds drawn over each other (#1057: the reference's terrain and stage 38's ground it keeps):
 * a level surface of one with the other's drawn over it (COVER) isn't floor, so she walks on the ground that shows, not
 * on what's under it. Each surface is told by lying on `a` or `b` (their own, not a building's floor or a step on them).
 */
export function drawnOnTop(a: Ground, b: Ground): JoinFilter {
  const on = (g: Ground, p: THREE.Vector3) => g.floorsUnder(p.x, p.z, p.y + 0.02, p.y - 0.02).length > 0;
  const over = (g: Ground, p: THREE.Vector3) => g.floorsUnder(p.x, p.z, p.y + COVER.to, p.y + COVER.from).length > 0;
  return (p, level) => !level || !((over(b, p) && on(a, p)) || (over(a, p) && on(b, p)));
}

export class Ground {
  private parts: Part[];
  /** Its parts' meshes but the glass (what walks and finds a floor meets); `seen`: all of them (the camera's). */
  private meshes: THREE.Mesh[];
  private seen: THREE.Mesh[];
  private caster = new THREE.Raycaster();
  /** Whether its parts are its own to free (a joined Ground's belong to the Grounds it joins). */
  private owned = true;
  /** A joined Ground's own filter (Ground.join), or null. */
  private filter: JoinFilter | null = null;
  /** The filters of the joined Grounds it joins in turn, each with the parts it judges (theirs still count, #1057). */
  private inner: { filter: JoinFilter; parts: ReadonlySet<Part> }[] = [];
  readonly box = new THREE.Box3();

  /**
   * From the venue's scene as loaded (its world matrices up to date), and anything else laid on it (the story ground's
   * sets, storyGround.ts). `skip`: meshes left out by their path's names (SKIP, the venue's lights and effects; null for a
   * room, whose names are its own); `leaveOut`: others left out (the story ground's skies and leaves); `drop`: for a mesh,
   * which of its triangles to leave out by their centre in world space (the gate's bollards), or null: all kept.
   * `{ joined }`: several Grounds asked as one (Ground.join). `{ built }`: one built elsewhere (Ground.built). `glass`:
   * its see-through surfaces kept too, for the camera alone (Ground.ofRoom).
   */
  constructor(
    scenes: THREE.Object3D | THREE.Object3D[] | { joined: readonly Ground[]; filter?: JoinFilter | null } | { built: BuiltFloor },
    skip: RegExp | null = SKIP,
    leaveOut?: (mesh: THREE.Mesh) => boolean,
    drop?: (mesh: THREE.Mesh) => ((x: number, y: number, z: number) => boolean) | null,
    glass = false,
  ) {
    if ("joined" in scenes) {
      this.parts = scenes.joined.flatMap((x) => x.parts);
      this.meshes = this.parts.filter((p) => !p.glass).map((p) => p.mesh);
      this.seen = this.parts.map((p) => p.mesh);
      this.owned = false;
      this.filter = scenes.filter ?? null;
      this.inner = scenes.joined.flatMap((x) => [...x.inner, ...(x.filter ? [{ filter: x.filter, parts: new Set(x.parts) }] : [])]);
      for (const x of scenes.joined) this.box.union(x.box);
      return;
    }
    if ("built" in scenes) {
      const { positions, index, twoSided, roots, box } = scenes.built;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setIndex(new THREE.BufferAttribute(index, 1));
      geometry.boundsTree = MeshBVH.deserialize({ version: 1, roots, index, indirectBuffer: null } as unknown as Parameters<typeof MeshBVH.deserialize>[0], geometry);
      this.box.set(new THREE.Vector3(box[0], box[1], box[2]), new THREE.Vector3(box[3], box[4], box[5]));
      geometry.boundingBox = this.box.clone();
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      mesh.raycast = acceleratedRaycast;
      this.parts = [{ geometry, mesh, twoSided, accept: null, owner: this, glass: false }];
      this.meshes = this.seen = [mesh];
      return;
    }
    const roots = Array.isArray(scenes) ? scenes : [scenes];
    this.parts = [this.partOf(Ground.pick(roots, skip, leaveOut), drop, false)];
    this.box.copy(this.parts[0].geometry.boundingBox!);
    this.meshes = [this.parts[0].mesh];
    const seeThrough = glass ? Ground.pick(roots, skip, leaveOut, true, undefined, true) : null;
    if (seeThrough?.meshes.length) this.parts.push(this.partOf(seeThrough, drop, true));
    this.seen = this.parts.map((p) => p.mesh);
  }

  /**
   * A reference room's or a story set's ground (their names their own: no SKIP), its glass kept for the camera: drawn
   * from both sides over her, it stops the camera behind her as a wall drawn towards it does (sightline), where a room's
   * wall behind her, drawn towards her, lets it out (the club room's windows onto the 2F hallway, #1060).
   */
  static ofRoom(root: THREE.Object3D): Ground {
    return new Ground(root, null, undefined, undefined, true);
  }

  /** One part from `pick`'s meshes: counted first, filled into typed arrays (one copy, in world space), its tree built. */
  private partOf({ meshes, vertices, corners }: ReturnType<typeof Ground.pick>, drop: Parameters<typeof Ground.fill>[6], glass: boolean): Part {
    const positions = new Float32Array(vertices * 3);
    const indices = new Uint32Array(corners);
    const twoSided = new Uint8Array(vertices);
    let base = 0, at = 0;
    for (const mesh of meshes) [base, at] = Ground.fill(mesh, positions, indices, twoSided, base, at, drop);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(at < indices.length ? indices.slice(0, at) : indices, 1));
    geometry.boundsTree = new MeshBVH(geometry);
    geometry.computeBoundingBox();
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    mesh.raycast = acceleratedRaycast;
    return { geometry, mesh, twoSided, accept: null, owner: this, glass };
  }

  /**
   * Puts its surfaces somewhere else, as a room among others is placed (seamless doors: a neighbouring room's floor where
   * its suite puts it beside the room she's in): moved by `x, y, z` and turned `yaw` about y, as from its space when built.
   * The rays find it there (three's raycaster honours its meshes' transforms), and `triangles`, `near` and `drawn` too.
   */
  place(x: number, y: number, z: number, yaw: number) {
    if (!this.owned) return;
    for (const { mesh } of this.parts) {
      mesh.position.set(x, y, z);
      mesh.rotation.set(0, yaw, 0);
      mesh.updateMatrixWorld(true);
    }
  }

  /** Which of its hits count from now on (Part.accept; null: all). Its own surfaces only. */
  setAccept(accept: ((p: THREE.Vector3, level: boolean) => boolean) | null) {
    if (!this.owned) return;
    for (const p of this.parts) p.accept = accept;
  }

  /** The rays' hits on `meshes` (its own but the glass; `seen` the camera's) that count (their part's accept), nearest first. */
  private cast(meshes = this.meshes): THREE.Intersection[] {
    const hits = this.caster.intersectObjects(meshes, false);
    if (!this.filter && !this.inner.length && !this.parts.some((p) => p.accept)) return hits;
    // (a placed part is only ever turned about y: its faces' level is their normal's y as it is)
    return hits.filter((h) => {
      const part = this.parts.find((p) => p.mesh === h.object)!, level = !!h.face && Math.abs(h.face.normal.y) >= LEVEL;
      return (part.accept?.(h.point, level) ?? true) && (this.filter?.(h.point, level, part.owner) ?? true)
        && this.inner.every(({ filter, parts }) => !parts.has(part) || filter(h.point, level, part.owner));
    });
  }

  /**
   * One ground made of several (the campus's and the reference's buildings on it, referenceOutdoor.ts), asked as one:
   * nothing is copied, and it frees nothing (each of them is freed by whoever made it, after this is no longer used). A
   * joined Ground among them keeps its filter over its own parts.
   */
  static join(grounds: readonly Ground[], filter: JoinFilter | null = null): Ground {
    return new Ground({ joined: grounds, filter });
  }

  /**
   * The meshes of `roots` that are floor or wall (the constructor's rule), their world matrices brought up to date, and
   * their vertices and corners counted. `ownVisibility`: a root's own `visible` and its parents' are left out of the
   * reckoning (a story ground's sets, hidden until they show: buildOffPage), its children's still count; `visible`: what
   * counts as shown (`visible`, or more: hides.ts hiddenOnlyByStory). `glass`: instead, the see-through meshes (none of
   * their materials solid, one see-through but not additive) that are glass (NOT_GLASS).
   */
  private static pick(roots: THREE.Object3D[], skip: RegExp | null, leaveOut?: (mesh: THREE.Mesh) => boolean, ownVisibility = true, visible = (o: THREE.Object3D) => o.visible, glass = false) {
    for (const r of roots) r.updateMatrixWorld(true);
    const top = new Set(ownVisibility ? [] : roots);
    const path = (o: THREE.Object3D | null): string => (o ? `${path(o.parent)}/${o.name}` : "");
    const shown = (o: THREE.Object3D | null): boolean => !o || top.has(o) || (visible(o) && shown(o.parent));
    const meshes: THREE.Mesh[] = [];
    let vertices = 0, corners = 0;
    for (const root of roots) root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (mesh as THREE.Mesh & { isSkinnedMesh?: boolean }).isSkinnedMesh || (mesh as THREE.BatchedMesh).isBatchedMesh || !shown(mesh)) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const solid = mats.some((m) => m.visible && !m.userData.additive && !(m.transparent && !m.depthWrite));
      if (glass ? solid || !mats.some((m) => m.visible && !m.userData.additive) : !solid) return;
      if (skip?.test(path(mesh)) || leaveOut?.(mesh) || (glass && NOT_GLASS.test(mesh.name))) return;
      const pos = mesh.geometry.getAttribute("position");
      if (!pos) return;
      meshes.push(mesh);
      vertices += pos.count;
      corners += mesh.geometry.getIndex()?.count ?? pos.count;
    });
    return { meshes, vertices, corners };
  }

  /**
   * One mesh's vertices into `positions` (world space) from `base`, its triangles into `indices` from `at` (a mirrored
   * mesh's turned back round, so each faces the way it's drawn: sightline's camerasSide; `drop`'s left out), whether it's
   * drawn from both sides into `twoSided`. Returns the next base and at.
   */
  private static fill(mesh: THREE.Mesh, positions: Float32Array, indices: Uint32Array, twoSided: Uint8Array, base: number, at: number, drop?: (mesh: THREE.Mesh) => ((x: number, y: number, z: number) => boolean) | null): [number, number] {
    const v = new THREE.Vector3();
    const pos = mesh.geometry.getAttribute("position");
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      positions[(base + i) * 3] = v.x;
      positions[(base + i) * 3 + 1] = v.y;
      positions[(base + i) * 3 + 2] = v.z;
    }
    const index = mesh.geometry.getIndex();
    const flip = mesh.matrixWorld.determinant() < 0;
    const corner = (i: number) => (index ? index.getX(i) : i);
    const n = index ? index.count : pos.count;
    const both = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).some((m) => m.side === THREE.DoubleSide) ? 1 : 0;
    twoSided.fill(both, base, base + pos.count);
    const out = drop?.(mesh) ?? null;
    const at3 = (k: number, j: number) => positions[(base + k) * 3 + j];
    for (let i = 0; i + 2 < n; i += 3) {
      const a = corner(i), b = corner(flip ? i + 2 : i + 1), c = corner(flip ? i + 1 : i + 2);
      if (out && out((at3(a, 0) + at3(b, 0) + at3(c, 0)) / 3, (at3(a, 1) + at3(b, 1) + at3(c, 1)) / 3, (at3(a, 2) + at3(b, 2) + at3(c, 2)) / 3)) continue;
      indices[at++] = base + a;
      indices[at++] = base + b;
      indices[at++] = base + c;
    }
    return [base + pos.count, at];
  }

  /**
   * The constructor's Ground built with the page free to draw: its triangles gathered a mesh at a time (referenceTasks.ts
   * slices), its tree in a worker (referenceJobs.ts floorOf, as the reference's streamed floors). `ownVisibility`,
   * `visible`: see pick. Null once `wanted` says no; rejects if the worker failed with its arrays (build it here then).
   */
  static async buildOffPage(
    roots: THREE.Object3D[], { skip = SKIP, leaveOut, drop, ownVisibility = true, visible, wanted = () => true }: {
      skip?: RegExp | null;
      leaveOut?: (mesh: THREE.Mesh) => boolean;
      drop?: (mesh: THREE.Mesh) => ((x: number, y: number, z: number) => boolean) | null;
      ownVisibility?: boolean;
      visible?: (o: THREE.Object3D) => boolean;
      wanted?: () => boolean;
    } = {},
  ): Promise<Ground | null> {
    const { meshes, vertices, corners } = Ground.pick(roots, skip, leaveOut, ownVisibility, visible);
    const positions = new Float32Array(vertices * 3), indices = new Uint32Array(corners), twoSided = new Uint8Array(vertices);
    const rest = slices();
    let base = 0, at = 0;
    for (const mesh of meshes) {
      [base, at] = Ground.fill(mesh, positions, indices, twoSided, base, at, drop);
      if (rest.due()) {
        await rest.pause();
        if (!wanted()) return null;
      }
    }
    // (imported here: node's tests import this file, and the worker's module chain isn't theirs)
    const { floorOf } = await import("./referenceJobs");
    const built = await floorOf(positions, at < indices.length ? indices.slice(0, at) : indices, null, [0, 0, 0], twoSided, true);
    return wanted() ? Ground.built(built) : null;
  }

  /** One piece's floor built off the page's thread (referenceUnpack.ts floor: its triangles in world space and their tree). */
  static built(floor: BuiltFloor): Ground {
    return new Ground({ built: floor });
  }

  /**
   * Its triangles (world space, as its meshes face) whose level extent overlaps the box `within` (x and z), for the
   * paths' navmesh: copies, the vertices those triangles use renumbered.
   */
  triangles(within: { minX: number; maxX: number; minZ: number; maxZ: number }): { positions: Float32Array; indices: Uint32Array } {
    return Ground.trianglesOf(this.parts.filter((p) => !p.glass), within);
  }

  private static trianglesOf(parts: readonly Part[], within: { minX: number; maxX: number; minZ: number; maxZ: number }): { positions: Float32Array; indices: Uint32Array } {
    const keep: number[] = [];
    const kept: Float32Array[] = [];
    let vertices = 0;
    for (const { geometry, mesh } of parts) {
      const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
      const idx = geometry.getIndex()!;
      const ix = idx.array as Uint32Array;
      let p = pos.array as Float32Array;
      if (!isIdentity(mesh.matrixWorld)) { // (placed: its vertices where it's placed)
        p = Float32Array.from(p);
        for (let i = 0; i < p.length; i += 3) spot.fromArray(p, i).applyMatrix4(mesh.matrixWorld).toArray(p, i);
      }
      const overlaps = (a: number, b: number, c: number) => {
        const [ax, bx, cx, az, bz, cz] = [p[a * 3], p[b * 3], p[c * 3], p[a * 3 + 2], p[b * 3 + 2], p[c * 3 + 2]];
        return Math.max(ax, bx, cx) >= within.minX && Math.min(ax, bx, cx) <= within.maxX
          && Math.max(az, bz, cz) >= within.minZ && Math.min(az, bz, cz) <= within.maxZ;
      };
      const remap = new Int32Array(pos.count).fill(-1);
      const first = vertices;
      for (let t = 0; t < ix.length; t += 3) {
        if (!overlaps(ix[t], ix[t + 1], ix[t + 2])) continue;
        for (let k = 0; k < 3; k++) {
          const i = ix[t + k];
          if (remap[i] < 0) remap[i] = vertices++;
          keep.push(remap[i]);
        }
      }
      const positions = new Float32Array((vertices - first) * 3);
      for (let i = 0; i < pos.count; i++) if (remap[i] >= 0) positions.set(p.subarray(i * 3, i * 3 + 3), (remap[i] - first) * 3);
      kept.push(positions);
    }
    const positions = new Float32Array(vertices * 3);
    let at = 0;
    for (const k of kept) {
      positions.set(k, at);
      at += k.length;
    }
    return { positions, indices: Uint32Array.from(keep) };
  }

  /**
   * triangles(), a part at a time with the page free to draw in between (referenceTasks.ts slices: the reference's
   * streamed floors are hundreds of parts, 700k triangles, tens of milliseconds in one go); null once `wanted` says no.
   */
  async trianglesInSlices(within: { minX: number; maxX: number; minZ: number; maxZ: number }, wanted: () => boolean = () => true): Promise<{ positions: Float32Array; indices: Uint32Array } | null> {
    const parts = this.parts.filter((p) => !p.glass);
    if (parts.length === 1) return this.triangles(within);
    const each: { positions: Float32Array; indices: Uint32Array }[] = [];
    const rest = slices();
    for (const p of parts) {
      if (p.geometry.boundingBox && (p.geometry.boundingBox.max.x < within.minX || p.geometry.boundingBox.min.x > within.maxX
        || p.geometry.boundingBox.max.z < within.minZ || p.geometry.boundingBox.min.z > within.maxZ)) continue;
      each.push(Ground.trianglesOf([p], within));
      if (rest.due()) {
        await rest.pause();
        if (!wanted()) return null;
      }
    }
    let vertices = 0, corners = 0;
    for (const e of each) {
      vertices += e.positions.length / 3;
      corners += e.indices.length;
    }
    const positions = new Float32Array(vertices * 3), indices = new Uint32Array(corners);
    let v = 0, c = 0;
    for (const e of each) {
      positions.set(e.positions, v * 3);
      for (let i = 0; i < e.indices.length; i++) indices[c + i] = e.indices[i] + v;
      v += e.positions.length / 3;
      c += e.indices.length;
    }
    return { positions, indices };
  }

  /** The floor's height under (x, z) for feet at y: the highest level surface within STEP_UP above and STEP_DOWN below. */
  floorAt(x: number, z: number, y: number): number | null {
    return this.floorsUnder(x, z, y + STEP_UP, y - STEP_DOWN)[0] ?? null;
  }

  /** The heights of every level surface under (x, z) between `top` and `bottom` (m), from the top down. */
  floorsUnder(x: number, z: number, top: number, bottom: number): number[] {
    this.caster.set(new THREE.Vector3(x, top, z), DOWN);
    this.caster.far = top - bottom;
    return this.cast()
      .filter((h) => h.face && Math.abs(h.face.normal.y) >= LEVEL)
      .map((h) => h.point.y);
  }

  /**
   * The highest upward-facing surface (normal y over 0.7) a ray straight down from (x, top, z) meets within `far` (m), as
   * Unity's Physics.Raycast's first hit (its raycasts don't hit back faces: not the undersides of slabs); null where
   * there's none. CampusBootstrap.Reground's (the field stage come or gone, fieldStage.ts).
   */
  topUnder(x: number, z: number, top: number, far: number): number | null {
    this.caster.set(new THREE.Vector3(x, top, z), DOWN);
    this.caster.far = far;
    let high: number | null = null;
    for (const h of this.caster.intersectObjects(this.meshes, false)) {
      if (h.face && h.face.normal.y > 0.7 && (high === null || h.point.y > high)) high = h.point.y;
    }
    return high;
  }

  /**
   * The lowest upward-facing surface (normal y over 0.7) a ray straight down from (x, top, z) meets within `far` (m): the
   * ground, not a roof or a canopy over it, as Unity's RaycastAll on the collision meshes finds it (its raycasts don't hit
   * back faces, so the undersides of slabs and steps don't count; the export's winding is the game's). The cherry trees'
   * roots (blossom.ts); null where there's none.
   */
  groundUnder(x: number, z: number, top: number, far: number): number | null {
    this.caster.set(new THREE.Vector3(x, top, z), DOWN);
    this.caster.far = far;
    let low: number | null = null;
    for (const h of this.cast()) {
      if (h.face && h.face.normal.y > 0.7 && (low === null || h.point.y < low)) low = h.point.y;
    }
    return low;
  }

  /**
   * How far she can go from `from` (feet) along the level direction `dir` (unit) before a wall, up to `far` (m), her
   * radius kept clear: rays at knee and chest height, and one each side of her, meet no steep surface sooner.
   */
  clearance(from: THREE.Vector3, dir: THREE.Vector3, far: number): number {
    let free = far;
    for (const o of bodyRays(from, dir)) {
      this.caster.set(o, dir);
      this.caster.far = far + RADIUS;
      for (const h of this.cast()) {
        if (!h.face || Math.abs(h.face.normal.y) >= LEVEL) continue;
        free = Math.min(free, Math.max(0, h.distance - RADIUS));
        break;
      }
    }
    return free;
  }

  /**
   * The nearest open floor to (x, z) within `radius` (m), at about the height `y` (within a step: the floor of that
   * spot, not a roof, an awning or a tree's crown over it): a spot with room to step `room` m each way (not in a flower
   * bed or a hedge), searched in rings 0.5 m apart; `level`: only floor within that much of `y` (a room's own floor, not a
   * chair's seat or a low table within a step of it). null where there's none.
   */
  openSpotNear(x: number, z: number, y: number, radius = 8, room = 0.6, level = Infinity): THREE.Vector3 | null {
    const dirs = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)];
    for (let r = 0; r <= radius; r += 0.5) {
      const n = r === 0 ? 1 : Math.ceil((2 * Math.PI * r) / 0.5);
      for (let k = 0; k < n; k++) {
        const a = (k / n) * 2 * Math.PI;
        const px = x + r * Math.cos(a), pz = z + r * Math.sin(a);
        const fy = this.floorAt(px, pz, y);
        if (fy === null || Math.abs(fy - y) > level) continue;
        const p = new THREE.Vector3(px, fy, pz);
        if (dirs.every((d) => this.clearance(p, d, room) >= room - 1e-3)) return p;
      }
    }
    return null;
  }

  /**
   * The first surface the camera's line from `target` to `eye` meets, as a distance (the camera stays in front of it).
   * `camerasSide`: only a surface whose drawn side faces the camera (`eye`), which would draw over her; one drawn towards
   * her alone (a room's wall behind her, seen from inside) doesn't stop it, as the camera behind it sees through its back
   * (the Unity walk's camera collider in rooms, `CampusColliders.Load` forCamera: the faces' backs only, #798). `glass`:
   * whether a room's glass counts (Ground.ofRoom: it draws over her; her own eyes see through it).
   */
  sightline(target: THREE.Vector3, eye: THREE.Vector3, camerasSide = false, glass = true): number | null {
    const dir = eye.clone().sub(target);
    const far = dir.length();
    this.caster.set(target, dir.normalize());
    this.caster.far = far;
    for (const hit of this.cast(glass ? this.seen : this.meshes)) {
      // (its face's normal is in its mesh's space: turned as the mesh is, for a placed room's)
      if (camerasSide && hit.face && normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).dot(dir) < 0 && !this.parts.find((p) => p.mesh === hit.object)!.twoSided[hit.face.a]) continue;
      return hit.distance;
    }
    return null;
  }

  /** Whether a surface comes within `r` of `p` (m): a camera's near clip in a wall (the talk camera's). */
  near(p: THREE.Vector3, r: number): boolean {
    // (a placed part: the point into its space as built; it's only moved and turned, so distances stay. The tree's
    // threshold only skips boxes: a leaf it opens gives its nearest triangle however far)
    return this.parts.some(({ geometry, mesh }) => ((geometry.boundsTree as MeshBVH).closestPointToPoint(
      isIdentity(mesh.matrixWorld) ? p : spot.copy(p).applyMatrix4(inverse.copy(mesh.matrixWorld).invert()),
      { point: new THREE.Vector3(), distance: 0, faceIndex: 0 }, 0, r)?.distance ?? Infinity) <= r);
  }

  /** The first surface along the ray from `from` along `dir` (unit) within `far` (m), as a point (the debug mode's teleport). */
  hit(from: THREE.Vector3, dir: THREE.Vector3, far: number): THREE.Vector3 | null {
    this.caster.set(from, dir);
    this.caster.far = far;
    return this.cast()[0]?.point ?? null;
  }

  get triangleCount(): number {
    return this.parts.reduce((n, p) => n + (p.glass ? 0 : (p.geometry.getIndex()?.count ?? 0) / 3), 0);
  }

  /**
   * Its triangles drawn with `material` (the debug mode's collision view): a mesh for each of its parts, with the same
   * geometry, not a copy; never disposes them.
   */
  drawn(material: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    for (const p of this.parts) {
      const m = new THREE.Mesh(p.geometry, material);
      m.matrixAutoUpdate = false;
      m.matrix.copy(p.mesh.matrixWorld); // (where it's placed)
      g.add(m);
    }
    return g;
  }

  dispose() {
    if (!this.owned) return;
    for (const { geometry, mesh } of this.parts) {
      geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  }
}

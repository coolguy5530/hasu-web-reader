import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { Occluder } from "./occluders";
import type { PackPart } from "./packCodec";
import { freeOnUpload, toAttribute, type OutdoorIndex, type OutdoorMesh } from "./referenceData";
import type { Laid } from "./referenceLawn";

/**
 * The reference's outdoor models that are always there, drawn many times from placements (its viewer's `campus.js`,
 * "the models that are always there" to "trees and props", and `outdoor-optimize.js`'s grass, ported; the shadow maps'
 * passes and its view from high above left out): trees in four levels of detail that cross-fade in its shaders, chosen
 * by distance for each view from a grid of 64 m squares; props (stalls, urns, cars) as a detailed, a simplified and for
 * the stalls a simpler mesh still; flower beds in groups of neighbours; instanced meshes with fixed placements left out
 * beyond a distance; and the grass blades that stand on lawn near the camera. Everything in the reference's space.
 */

/** How far things are drawn (m), by quality (low, mid, high: phones are low, computers mid). */
const TREE_REACH = [200, 280, 360], PROP_REACH = [95, 155, 245], BLOSSOM_REACH = [65, 95, 140];
/** Props switch to the simplified mesh beyond this distance, and the stalls to the simpler one: from there its 3 cm are half a pixel. */
const DETAIL_REACH = [16, 22, 26], FAR_REACH = [40, 48, 70];
/** Props whose projected diameter is smaller than this (px) are left out. */
const MIN_PIXELS = 4;
const STATIC_REACH: Record<string, number[]> = {
  flowers: [90, 140, 165], "prop-lantern": [120, 180, 260], banners: [140, 200, 280],
  "door-fix-row": [260, 340, 420], "door-leaf-Lrow": [260, 340, 420], "door-leaf-Rrow": [260, 340, 420],
};
/** The outdoor stage, whose blossom and tufts are drawn only near it. */
const STAGE = [-80.1, 117.2];
/** The trees' rings: where each level of detail hands over (m), and over how far they cross-fade. */
const RINGS = [30, 78, 125], FADE = [3, 7, 12];
/** The trees by square of the map (m). */
const CELL = 64;
/** Round the box a shadow map's camera sees (m): what lies further out never reaches the map. */
const SHADOW_MARGIN = { near: 1, far: 4 };
/** A selection for the view, or for one of the shadow maps (`near` round her, `far` all of the campus). */
export type FloraMode = "view" | "near" | "far";
/** Seen from above 18 m the ground opens up: all but the small things reach 8 m farther for every metre of height. */
const higher = (eye: THREE.Vector3) => Math.max(0, eye.y - 18) * 8;

// ---- the grass (outdoor-optimize.js: page/app.js's `blades.userData.pick`) --------------------------------------------
/** The blades' tile (m), as in their vertex shader. */
const TILE = 34;
/** Where the lawn map lies, and its texels per metre. */
const LAWN = { x0: -240, z0: -131, scale: 5 };

interface Tree {
  M: Float32Array;
  c: Float32Array;
  /** It has no detailed version. */
  far: boolean;
  out: THREE.InstancedMesh[][];
  x: number; y: number; z: number; r: number;
}
interface Cell {
  x: number; y: number; z: number; r: number;
  list: Tree[];
  away: number;
}
interface Prop {
  near: THREE.InstancedMesh;
  low: THREE.InstancedMesh;
  far: THREE.InstancedMesh | null;
  M: Float32Array;
  c: Float32Array | undefined;
  s: THREE.Sphere;
  away: number;
}

export class OutdoorFlora {
  /** Mesh number -> its (first) mesh. */
  readonly made = new Map<number, THREE.Object3D>();
  /** The flower beds' geometries (they share the flower's attributes). */
  private beds: THREE.BufferGeometry[] = [];
  /** Every instanced mesh made: disposed with it, or their placements' and tints' buffers stay on the GPU (three frees an InstancedMesh's own attributes only on its dispose). */
  private instances: THREE.InstancedMesh[] = [];
  private statics: { o: THREE.Object3D; box: THREE.Box3; reach: number }[] = [];
  private cells: Cell[] = [];
  private props: Prop[] = [];
  private chosen: THREE.InstancedMesh[] = [];
  private frustum = new THREE.Frustum();
  private pvm = new THREE.Matrix4();
  private sphere = new THREE.Sphere();
  private buffer = new THREE.Vector2();
  private picked = { pos: new THREE.Vector3(1e9, 0, 0), dir: new THREE.Vector3(), lens: "" };
  private look = new THREE.Vector3();
  private tier: number;
  private grass: { blades: THREE.Mesh; geo: THREE.InstancedBufferGeometry; off: Float32Array; dyn: THREE.InstancedBufferAttribute; mask: Uint8Array; row: number; width: number; height: number; last: THREE.Vector3; lastDir: THREE.Vector3; lastLens: string } | null = null;
  /** The lawn as the reference has it, before fitGround changed it. */
  private mask0: Uint8Array | null = null;
  /** The trees' detailed models, by their geometry, for the cameras (TreeOccluders). */
  private shapes = new Map<THREE.BufferGeometry, TreeShape>();
  private occluding: TreeOccluders | null = null;
  /** Of those, the trunks (the detailed level's `trunk` mesh), for the walk (TreeOccluders over them alone). */
  private trunkShapes = new Map<THREE.BufferGeometry, TreeShape>();
  private trunking: TreeOccluders | null = null;

  /**
   * The meshes `always` (index numbers) made and put into `world`, with their placements (`parts`: trees-, fill-,
   * crowd-, mesh-, blades-, lawn), models (`geometry`: by id, and `lod-<i>` for the simpler stall) and materials.
   */
  constructor(
    private index: OutdoorIndex,
    always: number[],
    world: THREE.Object3D,
    named: Record<string, THREE.Object3D[]>,
    geometry: Map<string, THREE.BufferGeometry>,
    parts: Map<string, PackPart>,
    material: (id: string) => THREE.Material,
    private uRing: { value: number },
    coarse: boolean,
    skipFlower: (x: number, z: number) => boolean = () => false,
  ) {
    this.tier = coarse ? 0 : 1;
    const { meshes } = index;
    const take = new Set(always);
    // mesh number -> what's drawn many times: { count, matrix, color (null: chosen anew for each view) }
    const instances = new Map<number, { count: number; matrix: THREE.InstancedBufferAttribute | null; color: THREE.InstancedBufferAttribute | boolean | null }>();
    // Trees: each in four levels of detail, each of several meshes (leaves, trunk). shape: the cosine and sine of its turn times its width, and its height.
    const trees = index.trees.map(({ levels }, k) => {
      const list: Omit<Tree, "out" | "x" | "y" | "z" | "r">[] = [];
      for (const id of [`trees-${k}`, `fill-${k}`]) {
        const p = parts.get(id);
        if (!p) continue;
        const { at, shape, color, far } = p, n = at.data.length / 3;
        for (let i = 0; i < n; i++) {
          const M = new Float32Array(16), [a, b, h] = shape.data.subarray(i * 3, i * 3 + 3) as Float32Array;
          M[0] = M[10] = a; M[2] = -b; M[8] = b; M[5] = h; M[15] = 1;
          M.set(at.data.subarray(i * 3, i * 3 + 3) as Float32Array, 12);
          list.push({ M, c: color.data.subarray(i * 3, i * 3 + 3) as Float32Array, far: !far || far.data[i] === 1 }); // (far: it has no detailed version)
        }
      }
      const near = list.filter((t) => !t.far).length;
      levels.forEach((of, lod) => {
        for (const i of of) instances.set(i, { count: Math.max(1, lod < 2 ? near : list.length), matrix: null, color: true });
      });
      return { list, out: levels.map(() => [] as THREE.InstancedMesh[]) };
    });
    // Stalls, urns, cars…: a detailed and a simplified mesh, and of the stalls a simpler one still.
    // (those whose meshes are taken: the festival's only with the Bloom Garden Party switch on, referenceLook.ts FESTIVAL)
    const crowds = index.crowds.flatMap(([near, low], k) => {
      const p = take.has(near) ? parts.get(`crowd-${k}`) : undefined;
      if (!p) return [];
      const { matrix, color } = p, count = matrix.data.length / 16;
      for (const i of [near, low]) instances.set(i, { count, matrix: null, color: Boolean(color) });
      return [{ near, low, far: null as THREE.InstancedMesh | null, m: matrix.data as Float32Array, c: (color?.data as Float32Array | undefined), n: count }];
    });
    const spread: { o: THREE.Object3D; box: THREE.Box3 }[] = [];
    const instanced = (geo: THREE.BufferGeometry, mat: THREE.Material, { count, matrix, color }: { count: number; matrix: THREE.InstancedBufferAttribute | null; color: THREE.InstancedBufferAttribute | boolean | null }, box: number[] | null = null, bounds: number[] | null = null) => {
      const o = new THREE.InstancedMesh(geo, mat, matrix ? 0 : count);
      this.instances.push(o);
      if (matrix) {
        o.instanceMatrix = matrix;
        o.count = count;
      }
      if (color) o.instanceColor = color === true ? new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3) : color;
      o.frustumCulled = Boolean(bounds); // (three culls it against the camera once it knows its bounds)
      if (bounds) o.boundingSphere = new THREE.Sphere(new THREE.Vector3(bounds[0], bounds[1], bounds[2]), bounds[3]);
      if (box) spread.push({ o, box: new THREE.Box3(new THREE.Vector3(box[0], box[1], box[2]), new THREE.Vector3(box[3], box[4], box[5])) });
      return o;
    };
    /**
     * Flowers come in groups of neighbours, each a mesh of its own: those too far away or out of view are left out. Not
     * those on the field stage while the Bloom Garden Party switch is off (`skipFlower`).
     */
    const flowerBeds = (geo: THREE.BufferGeometry, mat: THREE.Material, groups: NonNullable<OutdoorMesh["groups"]>, { at, turn, size, color, cell }: PackPart) => {
      const M = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      const each = (data: Float32Array, n: number) => new THREE.InstancedBufferAttribute(data, n).onUpload(freeOnUpload);
      let from = 0;
      return groups.flatMap(([count, box, bounds]) => {
        const to = from + count, kept: number[] = [];
        for (let i = from; i < to; i++) if (!skipFlower(at.data[i * 3], at.data[i * 3 + 2])) kept.push(i);
        from = to;
        if (!kept.length) return [];
        const n = kept.length, bed = new THREE.BufferGeometry(), matrices = new Float32Array(n * 16), cells = new Float32Array(n), tints = new Float32Array(n * 3);
        for (const k in geo.attributes) bed.setAttribute(k, geo.attributes[k]);
        bed.setIndex(geo.index);
        bed.boundingSphere = geo.boundingSphere;
        kept.forEach((i, j) => {
          M.compose(p.fromArray(at.data, i * 3), q.fromArray(turn.data, i * 4).normalize(), s.setScalar(size.data[i])).toArray(matrices, j * 16);
          cells[j] = cell.data[i];
          tints.set((color.data as Float32Array).subarray(i * 3, i * 3 + 3), j * 3);
        });
        bed.setAttribute("cell", each(cells, 1));
        const o = instanced(bed, mat, { count: n, matrix: each(matrices, 16), color: each(tints, 3) }, box, bounds);
        this.beds.push(bed);
        return [o];
      });
    };
    for (const [i, m] of meshes.entries()) {
      if (!take.has(i)) continue;
      const geo = geometry.get(m.geo)!, mat = material(m.mat), fixed = parts.get(`mesh-${i}`);
      const placed = (a: PackPart[string] | undefined) => (a ? (toAttribute(a, THREE.InstancedBufferAttribute) as THREE.InstancedBufferAttribute) : null);
      let list: THREE.Mesh[];
      if (m.groups) list = flowerBeds(geo, mat, m.groups, fixed!);
      else if (fixed) list = [instanced(geo, mat, { count: m.placed!, matrix: placed(fixed.matrix), color: placed(fixed.color) }, m.box ?? null, m.sphere ?? null)];
      else if (instances.has(i)) list = [instanced(geo, mat, instances.get(i)!)];
      else list = [new THREE.Mesh(geo, mat)];
      if (geometry.has(`lod-${i}`)) { // (no mesh of the capture: the simpler stall)
        const far = instanced(geometry.get(`lod-${i}`)!, mat, instances.get(i)!);
        far.userData.simpler = true; // (the draw order's FAR_REACH)
        list.push(far);
        crowds.find((c) => c.low === i)!.far = far;
      }
      for (const o of list) {
        if (m.matrix) o.matrix.fromArray(m.matrix);
        o.matrixAutoUpdate = false;
        o.name = m.name;
        o.visible = !m.hidden;
        if (m.name === "blades") o.frustumCulled = false; // (wherever she is)
        if (m.noShadow) o.userData.noShadow = true;
        (named[m.name] ??= []).push(o);
        world.add(o);
      }
      this.made.set(i, list[0]);
    }
    index.trees.forEach(({ levels }, k) => {
      trees[k].out = levels.map((of) => of.flatMap((i) => (this.made.has(i) ? [this.made.get(i) as THREE.InstancedMesh] : [])));
      // (the detailed models' numbers for the cameras, before they leave the page for the GPU)
      for (const o of trees[k].out[0] ?? []) {
        if (!this.shapes.has(o.geometry)) this.shapes.set(o.geometry, new TreeShape(o.geometry));
        if (o.name === "trunk") this.trunkShapes.set(o.geometry, this.shapes.get(o.geometry)!);
      }
    });

    // Instanced meshes with fixed placements left out beyond a distance.
    const tier = this.tier;
    this.statics = spread.flatMap(({ o, box }) => (STATIC_REACH[o.name] && o.visible ? [{ o, box, reach: STATIC_REACH[o.name][tier] }] : []));

    // the trees by square of the map, so that most of them are never looked at
    const all: Tree[] = trees.flatMap(({ out, list }) => list.map(({ M, c, far }) => {
      const r = Math.hypot(M[0], M[2]) * 1.35, h = M[5] * 1.9;
      return { M, c, far, out, x: M[12], y: M[13] + h * 0.5, z: M[14], r: Math.hypot(r, h * 0.5) + 0.6 };
    }));
    const grid = new Map<string, Tree[]>();
    for (const t of all) {
      const k = `${Math.floor(t.x / CELL)},${Math.floor(t.z / CELL)}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k)!.push(t);
    }
    const box = new THREE.Box3(), c = new THREE.Vector3();
    this.cells = [...grid.values()].map((list) => {
      box.makeEmpty();
      for (const t of list) box.expandByPoint(c.set(t.x, t.y, t.z));
      box.getCenter(c);
      return { x: c.x, y: c.y, z: c.z, r: list.reduce((r, t) => Math.max(r, Math.hypot(t.x - c.x, t.y - c.y, t.z - c.z) + t.r), 0), list, away: 0 };
    });
    const madeOf = (i: number) => this.made.get(i) as THREE.InstancedMesh | undefined;
    this.props = crowds.flatMap(({ near, low, far, m, c: col, n }) => {
      const nearMesh = madeOf(near), lowMesh = madeOf(low);
      if (!nearMesh || !lowMesh) return [];
      const M = new THREE.Matrix4();
      nearMesh.geometry.boundingSphere ?? nearMesh.geometry.computeBoundingSphere();
      return Array.from({ length: n }, (_, i) => ({
        near: nearMesh, low: lowMesh, far, M: m.subarray(i * 16, i * 16 + 16), c: col?.subarray(i * 3, i * 3 + 3),
        s: nearMesh.geometry.boundingSphere!.clone().applyMatrix4(M.fromArray(m, i * 16)), away: 0,
      }));
    });
    this.chosen = [
      ...trees.flatMap((g) => g.out.flat()),
      ...crowds.flatMap((cr) => [madeOf(cr.near), madeOf(cr.low), cr.far ?? undefined].filter((o): o is THREE.InstancedMesh => Boolean(o))),
    ];

    // the grass: of the tens of thousands of blades on a tile that repeats every 34 m, only those that stand on lawn, near
    // and in front of the camera (one to five thousand)
    const blades = named.blades?.[0] as THREE.Mesh | undefined;
    const lawn = parts.get("lawn");
    if (blades && lawn) {
      const some = Array.from({ length: coarse ? 1 : 2 }, (_, k) => parts.get(`blades-${k}`)?.off.data as Float32Array | undefined).filter((a): a is Float32Array => Boolean(a));
      const off = new Float32Array(some.reduce((n, a) => n + a.length, 0));
      let to = 0;
      for (const a of some) {
        off.set(a, to);
        to += a.length;
      }
      const geo = blades.geometry as THREE.InstancedBufferGeometry;
      const dyn = new THREE.InstancedBufferAttribute(new Float32Array(off.length), 3).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute("off", dyn);
      geo.instanceCount = 0;
      blades.visible = false;
      this.grass = {
        blades, geo, off, dyn, mask: lawn.mask.data as Uint8Array, row: Math.ceil(index.lawn.width / 8), width: index.lawn.width, height: index.lawn.height,
        last: new THREE.Vector3(1e9, 0, 0), lastDir: new THREE.Vector3(), lastLens: "",
      };
    }
  }

  // ---- trees and props: its own selection by distance, the levels cross-fading in the shaders ----------------------------
  private inside(x: number, y: number, z: number, r: number) {
    this.sphere.center.set(x, y, z);
    this.sphere.radius = r;
    return this.frustum.intersectsSphere(this.sphere);
  }
  /** Whether the sphere just tested lies inside altogether. */
  private whole(r: number) {
    return this.frustum.planes.every((p) => p.distanceToPoint(this.sphere.center) >= r);
  }

  /**
   * The trees and props `camera` (the reference's space) sees, put into their instanced meshes: for the view, or a shadow
   * map's (`mode`), whose eye is still hers (`eye`).
   */
  private selectTrees(mode: FloraMode, camera: THREE.Camera, eye: THREE.Vector3, renderer: THREE.WebGLRenderer) {
    const tier = this.tier, view = mode === "view";
    for (const o of this.chosen) o.count = 0;
    this.uRing.value = view ? RINGS[2] : 1e6;
    this.frustum.setFromProjectionMatrix(this.pvm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const margin = (d: number) => (view ? 1 + 0.09 * d : SHADOW_MARGIN[mode]); // (the picture's chosen anew only after she's moved or turned a little)
    const put = (t: Tree, lod: number) => {
      for (const o of t.out[lod]) {
        if (o.count >= o.instanceMatrix.count) continue;
        const i = o.count++;
        (o.instanceMatrix.array as Float32Array).set(t.M, i * 16);
        (o.instanceColor!.array as Float32Array).set(t.c, i * 3);
      }
    };
    const treeReach = view ? TREE_REACH[tier] + higher(eye) : Infinity, u = mode === "near" ? 1.5 : 1.2;
    for (const cell of this.cells) cell.away = Math.hypot(cell.x - eye.x, cell.z - eye.z);
    for (const p of this.props) p.away = p.s.center.distanceTo(eye);
    // (those in front are drawn first)
    if (view) {
      this.cells.sort((a, b) => a.away - b.away);
      this.props.sort((a, b) => a.away - b.away);
    }
    for (const cell of this.cells) {
      // (the margin is that of each tree below, for the farthest one this cell can have)
      if (cell.away - cell.r > treeReach || !this.inside(cell.x, cell.y, cell.z, cell.r + margin(cell.away + cell.r + 0.8 * (Math.abs(cell.y - eye.y) + cell.r)))) continue;
      const each = !this.whole(cell.r); // (some of its trees may be out of view)
      for (const t of cell.list) {
        const w = Math.hypot(t.x - eye.x, t.z - eye.z) + Math.max(0, Math.abs(t.M[13] - eye.y) - 12) * 0.8;
        if (w > treeReach || (each && !this.inside(t.x, t.y, t.z, t.r + margin(w)))) continue;
        if (mode === "far") {
          put(t, 2);
          continue;
        }
        if (!t.far) {
          if (w < RINGS[0] + FADE[0] + u) put(t, 0);
          if (w > RINGS[0] - FADE[0] - u && w < RINGS[1] + FADE[1] + u) put(t, 1);
        }
        if (w > RINGS[1] - FADE[1] - u && (mode === "near" || w < RINGS[2] + FADE[2] + u)) put(t, 2);
        if (view && w > RINGS[2] - FADE[2] - u) put(t, 3);
      }
    }
    // projected diameter in pixels = 2r / d · (height / 2) / tan(fov / 2)
    // (the edges of shadows are softer than 3 cm)
    const pixels = view ? renderer.getDrawingBufferSize(this.buffer).y / Math.tan(((camera as THREE.PerspectiveCamera).fov * Math.PI) / 360) : 0;
    const propReach = view ? PROP_REACH[tier] + higher(eye) : Infinity, detailReach = DETAIL_REACH[tier];
    const farReach = { view: FAR_REACH[tier], near: detailReach, far: 0 }[mode];
    for (const { near, low, far, M, c, s, away: d } of this.props) {
      const { x, y, z } = s.center;
      if (d > propReach || (view && s.radius * pixels < MIN_PIXELS * d) || !this.inside(x, y, z, s.radius + margin(d))) continue;
      const o = view && d - s.radius < detailReach ? near : far && d - s.radius > farReach ? far : low, i = o.count;
      if (i >= o.instanceMatrix.count) continue;
      o.count++;
      (o.instanceMatrix.array as Float32Array).set(M, i * 16);
      if (c && o.instanceColor) (o.instanceColor.array as Float32Array).set(c, i * 3);
    }
    for (const o of this.chosen) {
      o.visible = o.count > 0;
      if (!o.visible) continue;
      for (const [a, k] of [[o.instanceMatrix, 16], [o.instanceColor, 3]] as const) {
        if (!a) continue;
        a.clearUpdateRanges();
        a.addUpdateRange(0, o.count * k);
        a.needsUpdate = true;
      }
    }
  }

  /** The instanced meshes with fixed placements within their distance, the outdoor stage's blossom near it. */
  private cullStatics(eye: THREE.Vector3, named: Record<string, THREE.Object3D[]>) {
    for (const { o, box, reach } of this.statics) o.visible = box.distanceToPoint(eye) < reach;
    const d = Math.hypot(eye.x - STAGE[0], eye.z - STAGE[1]);
    for (const k of ["stage-blossom", "stage-tuft", "stage-fall", "stage-fallen"]) {
      for (const o of named[k] ?? []) o.visible = d < (k === "stage-blossom" ? BLOSSOM_REACH[this.tier] + higher(eye) : 48);
    }
  }

  /** Before each picture, from `camera` (the reference's space, its matrices up to date). */
  update(camera: THREE.PerspectiveCamera, renderer: THREE.WebGLRenderer, named: Record<string, THREE.Object3D[]>) {
    camera.getWorldDirection(this.look);
    this.cullStatics(camera.position, named);
    this.updateGrass(camera);
    const e = camera.projectionMatrix.elements;
    const lens = `${e[0].toFixed(3)},${e[5].toFixed(3)},${renderer.getDrawingBufferSize(this.buffer).y}`;
    const { picked } = this;
    if (lens === picked.lens && picked.pos.distanceTo(camera.position) < 0.5 && this.look.dot(picked.dir) > 0.9986) return;
    picked.lens = lens;
    picked.pos.copy(camera.position);
    picked.dir.copy(this.look);
    this.selectTrees("view", camera, camera.position, renderer);
  }

  /**
   * Before a shadow map is drawn with `camera` (the reference's space; campus.js flora.choose): its trees and props, and
   * every instanced mesh with fixed placements; the next update() chooses the view's again. `eye`: hers.
   */
  choose(mode: "near" | "far", camera: THREE.Camera, eye: THREE.Vector3, renderer: THREE.WebGLRenderer) {
    this.picked.lens = "";
    for (const { o } of this.statics) o.visible = true;
    this.selectTrees(mode, camera, eye, renderer);
  }

  /** The blades wanted: where on the tile, near `px, pz`, in front (dx, dz: the way the camera looks; least: the cosine of the widest angle to it). */
  private pick(px: number, pz: number, dx: number, dz: number, least: number): number {
    const g = this.grass!, { off, mask, row, width, height } = g, dst = g.dyn.array as Float32Array, reach = (TILE * 0.5 + 0.6) ** 2;
    let n = 0;
    for (let k = 0; k < off.length; k += 3) {
      let x = off[k] * TILE - px, z = off[k + 1] * TILE - pz;
      x -= TILE * Math.floor(x / TILE) + TILE * 0.5; // (from her)
      z -= TILE * Math.floor(z / TILE) + TILE * 0.5;
      const far = x * x + z * z;
      if (far > reach || (far > 3.24 && x * dx + z * dz < least * Math.sqrt(far))) continue;
      const ix = Math.floor((x + px - LAWN.x0) * LAWN.scale + 0.5), iz = Math.floor((z + pz - LAWN.z0) * LAWN.scale + 0.5);
      if (ix <= 1 || iz <= 1 || ix >= width - 2 || iz >= height - 2 || !((mask[iz * row + (ix >> 3)] >> (ix & 7)) & 1)) continue;
      dst[n] = off[k]; dst[n + 1] = off[k + 1]; dst[n + 2] = off[k + 2];
      n += 3;
    }
    return n / 3;
  }

  private updateGrass(camera: THREE.PerspectiveCamera) {
    const g = this.grass;
    if (!g) return;
    const dir = this.look, e = camera.projectionMatrix.elements, lens = `${e[0].toFixed(3)},${e[5].toFixed(3)}`;
    if (lens === g.lastLens && camera.position.distanceToSquared(g.last) < 0.16 && dir.dot(g.lastDir) > 0.9986) return;
    g.lastLens = lens;
    g.last.copy(camera.position);
    g.lastDir.copy(dir);
    const flat = Math.hypot(dir.x, dir.z) || 1, level = Math.abs(dir.y) < 0.65;
    const half = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect) + 0.16;
    const count = this.pick(g.last.x, g.last.z, dir.x / flat, dir.z / flat, level ? Math.cos(half) : -2);
    g.geo.instanceCount = count;
    g.blades.visible = count > 0;
    if (!count) return;
    g.dyn.clearUpdateRanges();
    g.dyn.addUpdateRange(0, count * 3);
    g.dyn.needsUpdate = true;
  }

  /** The blades' height and lawn map (`t56`), on the GPU; null without blades. */
  get lawnMap(): THREE.Texture | null {
    return ((this.grass?.blades.material as THREE.ShaderMaterial | undefined)?.uniforms.map?.value as THREE.Texture | undefined) ?? null;
  }

  /**
   * The blades on the ground drawn where it isn't the reference's (referenceLawn.ts layGround, over its box: `lawn` 1 or 0
   * there, −1 where the reference's stays): the lawn they're chosen on, as their map (lawnMap) has it now.
   */
  fitGround({ box, lawn }: Laid) {
    const g = this.grass;
    if (!g) return;
    const mask0 = (this.mask0 ??= g.mask.slice());
    for (let j = 0; j < box.h; j++) {
      for (let i = 0; i < box.w; i++) {
        const l = lawn[j * box.w + i], x = box.i0 + i, at = (box.j0 + j) * g.row + (x >> 3), bit = 1 << (x & 7);
        const on = l < 0 ? (mask0[at] & bit) !== 0 : l === 1;
        g.mask[at] = on ? g.mask[at] | bit : g.mask[at] & ~bit;
      }
    }
    g.lastLens = ""; // (chosen again)
  }

  /** The trees for the cameras (occluders.ts), in the space `shift` from the reference's (the walk's). */
  occluders(shift: THREE.Vector3): Occluder {
    return (this.occluding ??= new TreeOccluders(this.cells, this.shapes, shift));
  }

  /**
   * The trees' trunks for the walk to stop her at (#1038; ground.ts clearanceOf), in the space `shift` from the reference's:
   * those with a detailed model, whose detailed level has its trunk apart (not the young trees, one mesh, nor those with
   * no detailed version).
   */
  trunks(shift: THREE.Vector3): Occluder {
    return (this.trunking ??= new TreeOccluders(this.cells, this.trunkShapes, shift));
  }

  dispose() {
    for (const geo of this.beds) geo.dispose();
    this.beds = [];
    for (const o of this.instances) o.dispose();
    this.instances = [];
    for (const s of this.shapes.values()) s.dispose();
    this.shapes.clear();
    this.trunkShapes.clear();
    this.occluding = null;
    this.trunking = null;
  }
}

// ---- the trees for the cameras ----------------------------------------------------------------------------------------
/** How much further round a spot than it was asked about the trees near it are gathered (m): the next asks nearby use them. */
const GATHER_SLACK = 4;

/** A tree's detailed model in its own space: its numbers, kept from before they went to the GPU, and a BVH over them once asked. */
class TreeShape {
  private positions: Float32Array;
  private index: Uint32Array;
  private tree: MeshBVH | null = null;
  private geometry: THREE.BufferGeometry | null = null;

  constructor(g: THREE.BufferGeometry) {
    const pos = g.getAttribute("position") as THREE.BufferAttribute, corners = g.getIndex();
    // (16-bit floats marked so, as toAttribute gives them: three reads them as they are)
    const half = (pos as unknown as { isFloat16BufferAttribute?: boolean }).isFloat16BufferAttribute && !(pos instanceof THREE.Float16BufferAttribute);
    this.positions = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      for (let k = 0; k < 3; k++) {
        const v = pos.getComponent(i, k);
        this.positions[i * 3 + k] = half ? THREE.DataUtils.fromHalfFloat(v) : v;
      }
    }
    this.index = corners ? Uint32Array.from(corners.array as ArrayLike<number>) : Uint32Array.from({ length: pos.count }, (_, i) => i);
  }

  get bvh(): MeshBVH {
    if (!this.tree) {
      this.geometry = new THREE.BufferGeometry();
      this.geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
      this.geometry.setIndex(new THREE.BufferAttribute(this.index, 1));
      this.tree = new MeshBVH(this.geometry);
    }
    return this.tree;
  }

  dispose() {
    this.geometry?.dispose();
  }
}

/** A tree near where the cameras ask: where it stands (the walk's space) and its detailed models. */
interface Placed {
  sphere: THREE.Sphere;
  world: THREE.Matrix4;
  local: THREE.Matrix4;
  shapes: TreeShape[];
}

/**
 * The reference's trees as they're drawn near her (the detailed model of those that have one, their only one within 30 m
 * of the camera: selectTrees), for the follow and talk cameras, and over their trunks alone for the walk (trunks()): each
 * model's BVH in its own space once, each tree's placement bringing the ball or the line into it. The trees round where
 * they're asked are gathered from the squares of the map and kept for the asks round there.
 */
class TreeOccluders extends Occluder {
  private around = new THREE.Sphere(new THREE.Vector3(), -1);
  private placed: Placed[] = [];
  private box = new THREE.Box3();
  private localRay = new THREE.Ray();
  private end = new THREE.Vector3();
  private at = new THREE.Vector3();
  private reach = new THREE.Sphere();

  constructor(private cells: Cell[], private shapes: Map<THREE.BufferGeometry, TreeShape>, private shift: THREE.Vector3) {
    super();
  }

  /** The trees within reach of a ball (the walk's space). */
  private gather(s: THREE.Sphere): Placed[] {
    if (this.around.radius >= 0 && s.center.distanceTo(this.around.center) + s.radius <= this.around.radius) return this.placed;
    this.around.set(s.center, s.radius + GATHER_SLACK);
    const x = s.center.x - this.shift.x, y = s.center.y - this.shift.y, z = s.center.z - this.shift.z, r = this.around.radius;
    const shiftM = new THREE.Matrix4().makeTranslation(this.shift);
    this.placed = [];
    for (const cell of this.cells) {
      if (Math.hypot(cell.x - x, cell.y - y, cell.z - z) > cell.r + r) continue;
      for (const t of cell.list) {
        if (t.far || Math.hypot(t.x - x, t.y - y, t.z - z) > t.r + r) continue;
        const shapes = (t.out[0] ?? []).flatMap((o) => this.shapes.get(o.geometry) ?? []);
        if (!shapes.length) continue;
        const world = new THREE.Matrix4().fromArray(t.M).premultiply(shiftM);
        this.placed.push({ sphere: new THREE.Sphere(new THREE.Vector3(t.x, t.y, t.z).add(this.shift), t.r), world, local: world.clone().invert(), shapes });
      }
    }
    return this.placed;
  }

  protected touches(sphere: THREE.Sphere): boolean {
    for (const p of this.gather(sphere)) {
      if (!p.sphere.intersectsSphere(sphere)) continue;
      for (const s of p.shapes) {
        const hit = s.bvh.shapecast({
          intersectsBounds: (box) => this.box.copy(box).applyMatrix4(p.world).intersectsSphere(sphere),
          intersectsTriangle: (tri) => {
            tri.a.applyMatrix4(p.world);
            tri.b.applyMatrix4(p.world);
            tri.c.applyMatrix4(p.world);
            return tri.intersectsSphere(sphere);
          },
        });
        if (hit) return true;
      }
    }
    return false;
  }

  protected first(ray: THREE.Ray, far: number, side: THREE.Side): number | null {
    const end = this.end.copy(ray.origin).addScaledVector(ray.direction, far);
    const reach = this.reach;
    reach.center.copy(ray.origin).add(end).multiplyScalar(0.5);
    reach.radius = far / 2;
    let first: number | null = null;
    for (const p of this.gather(reach)) {
      if (!p.sphere.intersectsSphere(reach) || ray.distanceSqToPoint(p.sphere.center) > p.sphere.radius ** 2) continue;
      // (the line in the tree's own space: its placement turns, stretches and moves it)
      const from = this.localRay.origin.copy(ray.origin).applyMatrix4(p.local);
      const d = this.localRay.direction.copy(end).applyMatrix4(p.local).sub(from);
      const len = d.length();
      if (len < 1e-9) continue;
      d.divideScalar(len);
      for (const s of p.shapes) {
        const hit = s.bvh.raycastFirst(this.localRay, side, 0, len);
        if (!hit) continue;
        const at = this.at.copy(hit.point).applyMatrix4(p.world).distanceTo(ray.origin);
        if (first === null || at < first) first = at;
      }
    }
    return first;
  }

  dispose() {}
}

import * as THREE from "three";
import type { PackPart } from "./packCodec";
import type { OutdoorData, OutdoorMesh } from "./referenceData";
import { uploadVertices } from "./referenceTasks";

/**
 * The reference's outdoor models brought when she comes close and let go, with their GPU memory, once she's well away,
 * the heaviest shown simplified from afar: its viewer's `outdoor-stream.js`, ported (its view from high above, the
 * shadow maps' passes and its stats left out: the walk has none of them). index.json says where each model stands
 * (`where`, a sphere, in the reference's space), which are details nobody misses from afar (`detail`) and which have a
 * simplified version (`lod`: its triangles, and by how many metres it's off). referenceData.ts downloads them and
 * shares those that stand in several places.
 *
 * The walk's own: a model that's part of her floor (`floor`) hands its arrays on (`onFloor`) when it first comes in full,
 * and says when it goes (`onFloor(i, null)`); it keeps its floor while shown simplified.
 */

/** Metres from a model's sphere at which it comes and goes; between the two it stays as it is, so that walking to and fro changes nothing. */
export const RANGES = {
  mobile: { load: 75, unload: 105, detailLoad: 48, detailUnload: 72 },
  low: { load: 95, unload: 130, detailLoad: 58, detailUnload: 84 },
  mid: { load: 145, unload: 190, detailLoad: 95, detailUnload: 130 },
  high: { load: 225, unload: 285, detailLoad: 155, detailUnload: 205 },
};
export type Tier = keyof typeof RANGES;
/**
 * Where a model that has a simplified version is shown in full: closer than `near` (m from its sphere), and until it's
 * `keep` m further away. One whose simplified version is off by less than FULL_ERROR m may come closer in proportion,
 * down to LEAST_NEAR of `near`: the tree trunks, off by 1 cm, look the same from there.
 */
const LOD0 = { mobile: { near: 30, keep: 10 }, low: { near: 38, keep: 12 }, mid: { near: 55, keep: 15 }, high: { near: 85, keep: 20 } };
const FULL_ERROR = 0.04, LEAST_NEAR = 0.3;
/** Details smaller than this on the screen (px) are hidden, and come back once they're a little bigger. */
const MIN_PX = 6, SHOW_PX = 7;
/** Before a failed download is tried again (ms); what's there stays meanwhile. */
const RETRY_MS = 5000;
/** Files on their way at a time, so that what's seen from where she is now gets its turn soon. */
const MAX_PACKS_MOBILE = 4, MAX_PACKS_DESKTOP = 8;
/** Moving less than this (m) asks for nothing new. */
const STEP = 2.5;
/** The levels of detail. */
const FULL = 0, SIMPLE = 1, NONE = -1;
type Level = typeof FULL | typeof SIMPLE | typeof NONE;

interface Item {
  i: number;
  m: OutdoorMesh;
  x: number; y: number; z: number; r: number;
  isDetail: boolean;
  /** Closer than this it's wanted in full. */
  near: number;
  /** The level `mesh` shows. */
  mesh: THREE.Mesh | null;
  level: Level;
  /** The level on its way, and the number of the last try. */
  coming: Level;
  token: number;
  failedAt: number;
  /** Hidden by cull(). */
  culled: boolean;
  /** Casts no shadow: its own say, or a small detail. */
  noShadow: boolean;
  /** Part of her floor, and whether its floor was handed on. */
  floor: boolean;
  floored: boolean;
}

export interface StreamOptions {
  renderer: THREE.WebGLRenderer;
  /** Where the models go (the reference's space). */
  world: THREE.Object3D;
  /** name -> meshes, kept up to date. */
  named: Record<string, THREE.Object3D[]>;
  data: OutdoorData;
  /** The streamed meshes (index numbers into index.meshes). */
  take: number[];
  material: (id: string) => THREE.Material;
  /** Resolves once that material has its pictures. */
  dress: (id: string) => Promise<unknown>;
  tier: Tier;
  coarse: boolean;
  /** Of the picture, in pixels. */
  viewHeight: () => number;
  /** Meshes that came, went or changed their level of detail. */
  onChange?: (meshes: THREE.Object3D[]) => void;
  /** Whether a mesh is part of her floor. */
  floor?: (m: OutdoorMesh) => boolean;
  /** A floor mesh's arrays as they came in full, or null: it went. */
  onFloor?: (i: number, part: PackPart | null) => void;
}

export class OutdoorStream {
  private items: Item[];
  private range: (typeof RANGES)[Tier];
  private lodRange: (typeof LOD0)[Tier];
  private maxPacks: number;
  private cutoff: number;
  private at = { x: Infinity, z: Infinity };
  private disposed = false;
  private starting = false;
  /** When to try the last failed download again. */
  private retryAt = Infinity;
  /** Those under way: their promises, and how many wait for which file. */
  private loads = new Set<Promise<void>>();
  private packs = new Map<number, number>();
  private gone = new AbortController();
  private changed = new Set<THREE.Object3D>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private frustum = new THREE.Frustum();
  private viewProjection = new THREE.Matrix4();
  private sphere = new THREE.Sphere();
  /** Whether `frustum` says where the camera looks. */
  private looking = false;
  /** Names kept hidden (setHidden: the field stage's open set while another set is up), as they come too. */
  private hidden = new Set<string>();

  constructor(private o: StreamOptions) {
    const { tier } = o;
    this.range = RANGES[tier];
    this.lodRange = LOD0[tier];
    this.maxPacks = o.coarse ? MAX_PACKS_MOBILE : MAX_PACKS_DESKTOP;
    this.cutoff = this.range.detailLoad + 5;
    this.items = o.take.flatMap((i) => {
      const m = o.data.index.meshes[i];
      if (!m.where) return [];
      const [x, y, z, r] = m.where;
      return [{
        i, m, x, y, z, r, isDetail: Boolean(m.detail),
        near: m.lod ? this.lodRange.near * Math.min(1, Math.max(LEAST_NEAR, m.lod.error / FULL_ERROR)) : Infinity,
        mesh: null, level: NONE, coming: NONE, token: 0, failedAt: -Infinity, culled: false, noShadow: Boolean(m.noShadow) || (Boolean(m.detail) && r < 8),
        floor: o.floor?.(m) ?? false, floored: false,
      }];
    });
  }

  private idOf(item: Item, level: Level) {
    return level === SIMPLE ? `lod-${item.i}` : item.m.geo;
  }

  // ---- telling of changes, several at once ----------------------------------------------------------------------------
  private tell() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.disposed || !this.changed.size) return;
    const meshes = [...this.changed];
    this.changed.clear();
    this.o.onChange?.(meshes);
  }
  private tellSoon(mesh: THREE.Object3D) {
    this.changed.add(mesh);
    this.timer ??= setTimeout(() => this.tell(), 120);
  }

  // ---- one model ------------------------------------------------------------------------------------------------------
  private distance(item: Item) {
    return Math.hypot(this.at.x - item.x, this.at.z - item.z) - item.r;
  }
  /** The level it should have where she is now. */
  private wanted(item: Item): Level {
    const is = (level: Level) => item.level === level || item.coming === level, d = this.distance(item), here = is(FULL) || is(SIMPLE);
    const { range } = this;
    if (d > (item.isDetail ? (here ? range.detailUnload : range.detailLoad) : here ? range.unload : range.load)) return NONE;
    return d <= item.near + (is(FULL) ? this.lodRange.keep : 0) ? FULL : SIMPLE;
  }
  /** Puts the item's mesh into the world, or gives the one that's there another level of detail. */
  private show(item: Item, mesh: THREE.Mesh, level: Level) {
    const before = item.level;
    item.level = level;
    if (item.mesh) {
      item.mesh.geometry = mesh.geometry;
      this.o.data.release(this.idOf(item, before));
      this.tellSoon(item.mesh);
      return;
    }
    if (item.m.matrix) mesh.matrix.fromArray(item.m.matrix);
    mesh.matrixAutoUpdate = false;
    mesh.name = item.m.name;
    mesh.visible = !item.m.hidden && !this.hidden.has(item.m.name);
    if (item.noShadow) mesh.userData.noShadow = true;
    this.o.world.add(mesh);
    mesh.updateMatrixWorld(true);
    (this.o.named[mesh.name] ??= []).push(mesh);
    item.mesh = mesh;
    item.culled = false;
    this.tellSoon(mesh);
  }
  private hide(item: Item) {
    this.cancel(item);
    if (item.floored) {
      item.floored = false;
      this.o.onFloor?.(item.i, null);
    }
    const { mesh } = item;
    if (!mesh) return;
    const list = this.o.named[mesh.name];
    mesh.removeFromParent();
    list.splice(list.indexOf(mesh), 1);
    if (!list.length) delete this.o.named[mesh.name];
    this.o.data.release(this.idOf(item, item.level));
    item.mesh = null;
    item.level = NONE;
    item.culled = false;
    this.tellSoon(mesh);
  }
  private cancel(item: Item) {
    item.token++;
    item.coming = NONE;
  }

  private load(item: Item, level: Level): Promise<void> {
    const { data } = this.o, id = this.idOf(item, level), pack = data.packOf(id)!, mine = ++item.token;
    const called = () => item.token !== mine || this.disposed;
    item.coming = level;
    this.packs.set(pack, (this.packs.get(pack) ?? 0) + 1);
    // (its floor: from its arrays in full, the first time)
    const keep = level === FULL && item.floor && !item.floored
      ? (part: PackPart) => {
        if (called() || item.floored) return;
        item.floored = true;
        this.o.onFloor?.(item.i, part);
      }
      : undefined;
    const run = (async () => {
      try {
        const pictures = this.o.dress(item.m.mat), mesh = new THREE.Mesh(await data.geometry(id, keep), this.o.material(item.m.mat));
        try {
          await pictures;
        } catch (e) {
          data.release(id);
          throw e;
        }
        // (else the frame that first draws it would have to)
        if (!this.starting && !called()) await uploadVertices(this.o.renderer, [mesh], () => this.gone.signal.aborted);
        if (called()) return void data.release(id); // (off, meanwhile)
        item.coming = NONE;
        this.show(item, mesh, level);
      } catch (e) {
        if (called()) return;
        item.coming = NONE;
        item.failedAt = performance.now();
        this.retryAt = item.failedAt + RETRY_MS;
        console.warn(`[campus] the reference's ${item.m.name}: ${(e as Error).message}`);
      } finally {
        const n = this.packs.get(pack) ?? 0;
        if (n > 1) this.packs.set(pack, n - 1);
        else this.packs.delete(pack);
        if (!this.disposed && !this.starting) this.pump();
      }
    })();
    this.loads.add(run);
    void run.finally(() => this.loads.delete(run));
    return run;
  }

  // ---- all of them ----------------------------------------------------------------------------------------------------
  private inView(item: Item) {
    if (!this.looking) return true;
    this.sphere.center.set(item.x, item.y, item.z);
    this.sphere.radius = item.r;
    return this.frustum.intersectsSphere(this.sphere);
  }
  /** Sends away what's too far, and orders what's missing: what the camera sees first, of that what's not there at all, and of that the nearest. */
  private pump() {
    const need: [number, number, Item, Level][] = [], now = performance.now();
    for (const item of this.items) {
      const want = this.wanted(item);
      if (want === NONE) {
        if (item.mesh || item.coming !== NONE || item.floored) this.hide(item);
        continue;
      }
      if (want === item.level) {
        if (item.coming !== NONE) this.cancel(item);
        continue;
      }
      const next = want === FULL && item.level === NONE && item.m.lod ? SIMPLE : want; // (the simplified version is there sooner)
      if (item.coming === next || now - item.failedAt < RETRY_MS) continue;
      need.push([(this.inView(item) ? 0 : 2) + (item.level === NONE ? 0 : 1), this.distance(item), item, next]);
    }
    need.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, , item, level] of need) {
      if (this.packs.size < this.maxPacks || this.packs.has(this.o.data.packOf(this.idOf(item, level))!)) void this.load(item, level);
    }
  }

  /** Each frame: where she is (x, z in the reference's space); `camera` (its matrices up to date, in the reference's space): what it sees is loaded first. */
  update(x: number, z: number, camera: THREE.Camera | null = null, force = false) {
    if (this.disposed) return;
    this.looking = Boolean(camera);
    if (camera) this.frustum.setFromProjectionMatrix(this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    if (!force && Math.hypot(x - this.at.x, z - this.at.z) < STEP) {
      if (performance.now() >= this.retryAt) {
        this.retryAt = Infinity;
        this.pump();
      }
      return;
    }
    this.at = { x, z };
    this.pump();
  }

  /** Before each picture: hides the details too small to see from `eye` (the reference's space) or too far away. */
  cull(eye: THREE.Vector3, fov: number) {
    if (this.disposed) return;
    const { x, y, z } = eye, focal = this.o.viewHeight() / Math.tan((fov * Math.PI) / 360); // (pixels across a sphere of radius 1 m, 1 m away)
    for (const item of this.items) {
      const o = item.mesh;
      if (!o || !item.isDetail || this.hidden.has(item.m.name)) continue;
      const flat = Math.hypot(x - item.x, z - item.z) - item.r, d = Math.hypot(x - item.x, y - item.y, z - item.z);
      const hidden = flat > this.cutoff + (item.culled ? 0 : 3) || (d > item.r && item.r * focal < (item.culled ? SHOW_PX : MIN_PX) * d);
      if (hidden) {
        if (o.visible) {
          o.visible = false;
          item.culled = true;
        }
      } else if (item.culled) { // (one that something else has hidden is left alone)
        o.visible = true;
        item.culled = false;
      }
    }
  }

  /**
   * A floor mesh's floor didn't build (its job failed): asked for again from its arrays (a new copy of its part), if it's
   * still there in full; else when it next comes in full.
   */
  refloor(i: number) {
    const item = this.items.find((it) => it.i === i);
    if (!item?.floored) return;
    item.floored = false;
    if (this.disposed || !item.mesh || item.level !== FULL) return;
    item.floored = true;
    this.o.data.part(item.m.geo).then((part) => {
      if (!this.disposed && item.floored && item.mesh) this.o.onFloor?.(item.i, part);
    }, () => {
      item.floored = false;
    });
  }

  /** The meshes of that name hidden, as they come too, or shown again (those cull() hides then shown as it sees fit). */
  setHidden(name: string, hide: boolean) {
    if (hide === this.hidden.has(name)) return;
    if (hide) this.hidden.add(name);
    else this.hidden.delete(name);
    for (const item of this.items) {
      if (item.m.name !== name || !item.mesh) continue;
      item.mesh.visible = !hide && !item.m.hidden;
      item.culled = false;
      this.tellSoon(item.mesh);
    }
  }

  /** Shows the details cull() hid again, for the shadow map that covers all of the campus. */
  uncull() {
    for (const item of this.items) {
      if (!item.culled || !item.mesh || this.hidden.has(item.m.name)) continue;
      item.mesh.visible = true;
      item.culled = false;
    }
  }

  /** Loads all that belongs around the first place (the reference's x, z), each model in the level it's to have; resolves when it's there (what failed is tried again later). */
  async loadInitial(x: number, z: number) {
    this.at = { x, z };
    this.starting = true;
    for (const item of this.items) {
      const want = this.wanted(item);
      if (want !== NONE) void this.load(item, want);
    }
    try {
      await Promise.all(this.loads);
    } finally {
      this.starting = false;
    }
    this.tell();
  }

  /** Resolves once nothing's on its way any more. */
  async settle() {
    while (this.loads.size) await Promise.all(this.loads);
  }

  /** The meshes in now (for warming their programs, or a floor built anew). */
  meshes(): THREE.Mesh[] {
    return this.items.flatMap((it) => (it.mesh ? [it.mesh] : []));
  }

  /** Models in, their triangles shown (lod0 in full, lod1 simplified), on their way. */
  stats() {
    const { items } = this, count = (test: (it: Item) => boolean) => items.filter(test).length;
    return {
      total: items.length, lod0: count((it) => it.level === FULL), lod1: count((it) => it.level === SIMPLE),
      loading: count((it) => it.coming !== NONE), culled: count((it) => it.culled),
      triangles: items.reduce((n, it) => n + (!it.mesh?.visible ? 0 : it.level === SIMPLE ? it.m.lod!.tris : this.o.data.index.geometries[it.m.geo].tris), 0),
    };
  }

  dispose() {
    if (this.disposed) return;
    for (const item of this.items) this.hide(item);
    this.disposed = true;
    this.gone.abort();
    if (this.timer) clearTimeout(this.timer);
  }
}

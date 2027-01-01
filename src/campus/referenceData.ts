import * as THREE from "three";
import { assetUrl } from "../remoteAssets";
import { MIRROR } from "./referenceRoom";
import type { PackArray, PackPart } from "./packCodec";
import { unpackLeafMips, unpackParts } from "./referenceJobs";
import { uploadTurn } from "./referenceTasks";

/**
 * The reference's outdoor scene (`live/campus-mirror/campus/`: its `?seamless` preview's `scene/campus/`, D2) read as its
 * viewer's `campus-data.js` reads it, ported: index.json lists everything, *.pack hold models, placements and data
 * pictures (packCodec.ts, unpacked in workers: referenceJobs.ts), *.webp the other pictures. Only what's asked for is
 * downloaded; models are there once for all who use them and go with the last, and their numbers and pixels leave the
 * page's memory once they're on the GPU.
 */

/** scene/campus/index.json (its tools/build-campus.mjs writes it). */
export interface OutdoorIndex {
  version: number;
  packs: [string, number][];
  /** file, bytes, width, height, … */
  pictures: [string, number, number, number, string, string][];
  textures: Record<string, OutdoorTexture>;
  uniforms: Record<string, unknown>;
  shaders: string[];
  materials: Record<string, OutdoorMaterial>;
  geometries: Record<string, { sphere: [number, number, number, number]; tris: number; pack: number; each?: string[] }>;
  meshes: OutdoorMesh[];
  panes: { geo: string; mat: string; matrix: number[] }[];
  /** Each kind of tree: its meshes (index numbers into `meshes`) for each of its four levels of detail. */
  trees: { name: string; levels: number[][] }[];
  /** Props drawn many times: [detailed mesh, simplified mesh] (index numbers into `meshes`). */
  crowds: [number, number][];
  parts: Record<string, number>;
  lawn: { width: number; height: number };
}
export interface OutdoorMesh {
  name: string;
  geo: string;
  mat: string;
  /** Where it stands (a sphere: x, y, z, r, in the reference's space): streamed by distance. None: always there. */
  where?: [number, number, number, number];
  /** A detail nobody misses from afar (hidden when small on the screen or far). */
  detail?: number;
  /** A simplified version: its triangles, and by how many metres it's off. */
  lod?: { tris: number; error: number };
  matrix?: number[];
  hidden?: number;
  never?: number;
  noShadow?: number;
  /** Drawn this many times, from its placements (`mesh-<i>`'s matrix and colour). */
  placed?: number;
  /** Flower beds: [count, box, sphere] of each group of neighbours. */
  groups?: [number, number[], number[]][];
  box?: number[];
  sphere?: number[];
}
export interface OutdoorTexture {
  same?: string;
  wrap: [number, number];
  mip?: number;
  width?: number;
  widths?: number[];
  pictures?: [number, number, number];
  /** A leaf cut-out: its width and height in each of the three sizes. */
  leaf?: [number, number][];
  format?: number;
  type?: number;
  size?: [number, number];
  srgb?: boolean;
}
export interface OutdoorMaterial {
  side: number;
  blending: number;
  transparent?: number;
  noDepth?: number;
  defines: Record<string, string | number>;
  uniforms: Record<string, unknown>;
  vert: number;
  frag: number;
}

const HOME = `${MIRROR}/campus`;

/** For an attribute's onUpload(): its numbers leave the page's memory once they're on the GPU (its geometry's box made before). */
export function freeOnUpload(this: THREE.BufferAttribute) {
  const a = this.array as unknown as { length: number; constructor: new (n: number) => THREE.TypedArray };
  if (a.length) this.array = new a.constructor(0);
}

/** One array of a part as an attribute (16-bit floats marked so). */
export function toAttribute({ data, size, normalised, half }: PackArray, Type: typeof THREE.BufferAttribute = THREE.BufferAttribute): THREE.BufferAttribute {
  const a = new Type(data, size, normalised);
  if (half) (a as unknown as { isFloat16BufferAttribute: boolean }).isFloat16BufferAttribute = true;
  return a;
}

/** Starts the work it's given when its turn comes, `most` at a time, and passes on what comes of it. */
function inTurn(most: number) {
  const queue: (() => Promise<void>)[] = [];
  let active = 0;
  const pump = () => {
    while (active < most && queue.length) {
      active++;
      void queue.shift()!().finally(() => {
        active--;
        pump();
      });
    }
  };
  return <T>(work: () => Promise<T>) => new Promise<T>((ok, fail) => {
    queue.push(() => work().then(ok, fail));
    pump();
  });
}

interface Wanted {
  promise: Promise<PackPart>;
  ok: (p: PackPart) => void;
  fail: (e: unknown) => void;
}

export class OutdoorData {
  private download: ReturnType<typeof inTurn>;
  private decoding: ReturnType<typeof inTurn>;
  private unpacking: ReturnType<typeof inTurn>;
  /** The packs on their way: number -> id -> who waits (another part of one on its way comes with it). */
  private under = new Map<number, Map<string, Wanted>>();
  private geometries = new Map<string, { uses: number; promise: Promise<THREE.BufferGeometry> }>();
  private textures = new Map<string, Promise<THREE.Texture>>();
  /** Which of a picture's three sizes: 0 phones, 1 computers (its 'low' on a phone, else 'mid'). */
  private size: number;
  private sharpness: number;

  private constructor(readonly index: OutdoorIndex, private renderer: THREE.WebGLRenderer, coarse: boolean, private signal: AbortSignal, private keep: boolean) {
    this.download = inTurn(coarse ? 8 : 16);
    this.decoding = inTurn(coarse ? 1 : 4);
    this.unpacking = inTurn(coarse ? 1 : 3);
    this.size = coarse ? 0 : 1;
    this.sharpness = coarse ? 2 : 4;
  }

  /** `keep`: models keep their numbers in the page once they're on the GPU (a place that's raycast: the lake's). */
  static async open(renderer: THREE.WebGLRenderer, coarse: boolean, signal: AbortSignal, keep = false): Promise<OutdoorData> {
    const r = await fetch(assetUrl(`${HOME}/index.json`), { signal });
    if (!r.ok) throw new Error(`campus-mirror campus/index.json: ${r.status}`);
    const index = (await r.json()) as OutdoorIndex;
    if (index.version !== 1) throw new Error(`campus-mirror campus/index.json has the unknown version ${index.version}`);
    return new OutdoorData(index, renderer, coarse, signal, keep);
  }

  /** A file of the scene, when its turn comes. */
  private get<T>(file: string, as: (r: Response) => Promise<T>): Promise<T> {
    return this.download(async () => {
      const r = await fetch(assetUrl(`${HOME}/${file}`), { signal: this.signal });
      if (!r.ok) throw new Error(`campus-mirror ${file}: ${r.status}`);
      return as(r);
    });
  }

  /** The number of the pack a model or part comes in. */
  packOf(id: string): number | undefined {
    return this.index.geometries[id]?.pack ?? this.index.parts[id];
  }

  /** A part (placements, heights, a data picture, a model's arrays): a new copy each time. */
  part(id: string): Promise<PackPart> {
    const k = this.packOf(id);
    if (k === undefined) return Promise.reject(new Error(`campus-mirror has no ${id}`));
    let wanted = this.under.get(k);
    if (!wanted) {
      wanted = new Map();
      this.under.set(k, wanted);
      void this.fetchPack(k, wanted);
    }
    let w = wanted.get(id);
    if (!w) {
      let ok!: Wanted["ok"], fail!: Wanted["fail"];
      const promise = new Promise<PackPart>((a, b) => { ok = a; fail = b; });
      w = { promise, ok, fail };
      wanted.set(id, w);
    }
    return w.promise;
  }

  private async fetchPack(k: number, wanted: Map<string, Wanted>) {
    try {
      const buffer = await this.get(this.index.packs[k][0], (r) => r.arrayBuffer());
      this.under.delete(k);
      const parts = await unpackParts(buffer, [...wanted.keys()]);
      for (const [id, w] of wanted) {
        const p = parts.get(id);
        if (p) w.ok(p);
        else w.fail(new Error(`${this.index.packs[k][0]} has no ${id}`));
      }
    } catch (e) {
      this.under.delete(k);
      for (const w of wanted.values()) w.fail(e);
    }
  }

  /**
   * A model (`lod-<mesh>`: a mesh's simplified one), there once for all who use it until the last releases it; `keep`
   * gets its arrays as they came, before they leave the page's memory (a piece's floor).
   */
  geometry(id: string, keep?: (part: PackPart) => void): Promise<THREE.BufferGeometry> {
    let entry = this.geometries.get(id);
    if (!entry) {
      const e = {
        uses: 0,
        promise: this.part(id).then((p) => {
          keep?.(p);
          return this.toGeometry(id, p);
        }),
      };
      e.promise.catch(() => this.geometries.get(id) === e && this.geometries.delete(id)); // (to be tried again)
      this.geometries.set(id, e);
      entry = e;
    } else if (keep) void entry.promise.then(() => this.part(id)).then(keep, () => {}); // (its arrays are gone: read again)
    entry.uses++;
    return entry.promise;
  }

  release(id: string) {
    const entry = this.geometries.get(id);
    if (!entry || --entry.uses > 0) return;
    this.geometries.delete(id);
    entry.promise.then((g) => g.dispose(), () => {});
  }

  private toGeometry(id: string, { index: corners, ...attributes }: PackPart): THREE.BufferGeometry {
    const { index } = this;
    // (a simplified model fits into the sphere of the full one)
    const { sphere, each = [] } = index.geometries[id] ?? index.geometries[index.meshes[Number(id.slice("lod-".length))].geo];
    const many = attributes[each[0]];
    const geo = each.length ? new THREE.InstancedBufferGeometry() : new THREE.BufferGeometry();
    if (many) (geo as THREE.InstancedBufferGeometry).instanceCount = many.data.length / many.size;
    const free = (a: THREE.BufferAttribute) => (this.keep ? a : a.onUpload(freeOnUpload));
    for (const [name, a] of Object.entries(attributes)) geo.setAttribute(name, free(toAttribute(a, each.includes(name) ? THREE.InstancedBufferAttribute : undefined)));
    geo.setIndex(free(toAttribute(corners)));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(sphere[0], sphere[1], sphere[2]), sphere[3]);
    // (its box while its numbers are here: one asked for once they're freed is NaN (#1016), as a door's leaves (outdoorDoors.ts) or a raycast asks)
    geo.computeBoundingBox();
    return geo;
  }

  /** A picture as a texture on the GPU (its pixels gone from the page); rejects when it doesn't come (ask again). */
  texture(id: string): Promise<THREE.Texture> {
    const t = this.index.textures[id];
    if (t.same) return this.texture(t.same);
    let p = this.textures.get(id);
    if (!p) {
      p = this.loadTexture(id, t);
      p.catch(() => this.textures.delete(id));
      this.textures.set(id, p);
    }
    return p;
  }

  /** How many halvings smaller than the captured one a picture is (its shaders' LESS_ levels). */
  lessOf(id: string): number {
    const { same, width, widths, pictures, leaf } = this.index.textures[id];
    if (same) return this.lessOf(same);
    return Math.log2(width! / (widths?.[this.size] ?? (pictures ? this.index.pictures[pictures[this.size]][2] : leaf![this.size][0])));
  }

  /** A picture decoded, shrunk to `most` pixels on its longer side (0: as it is). */
  private async decode(blob: Blob, most: number): Promise<ImageBitmap> {
    const opts: ImageBitmapOptions = { premultiplyAlpha: "none", colorSpaceConversion: "none" };
    const full = await createImageBitmap(blob, opts), k = most ? most / Math.max(full.width, full.height) : 1;
    if (k >= 1) return full;
    try {
      return await createImageBitmap(full, { ...opts, resizeWidth: Math.max(1, Math.round(full.width * k)), resizeHeight: Math.max(1, Math.round(full.height * k)), resizeQuality: "medium" });
    } finally {
      full.close();
    }
  }

  /** Onto the GPU when it's its turn, its pixels let go. */
  private async upload(id: string, t: OutdoorTexture, tex: THREE.Texture, bytes: number): Promise<THREE.Texture> {
    const smaller = Boolean(t.mip || t.leaf), { width, height } = tex.image as { width: number; height: number };
    [tex.wrapS, tex.wrapT] = t.wrap as [THREE.Wrapping, THREE.Wrapping];
    tex.name = id;
    tex.flipY = false;
    tex.colorSpace = t.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = smaller ? this.sharpness : 1;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = smaller ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    tex.needsUpdate = true;
    try {
      await uploadTurn(this.renderer, bytes, () => this.signal.aborted);
      this.signal.throwIfAborted();
      this.renderer.initTexture(tex);
    } catch (e) {
      tex.dispose();
      throw e;
    } finally {
      (tex.image as ImageBitmap).close?.();
      tex.image = { width, height };
      tex.mipmaps = [];
    }
    return tex;
  }

  private async loadTexture(id: string, t: OutdoorTexture): Promise<THREE.Texture> {
    if (t.pictures) {
      const blob = await this.get(this.index.pictures[t.pictures[this.size]][0], (r) => r.blob());
      return this.decoding(async () => {
        // (widths: the largest file is the smallest one, and every size is made from it)
        const image = await this.decode(blob, t.widths?.[this.size] ?? 0), tex = new THREE.Texture(image);
        tex.generateMipmaps = Boolean(t.mip);
        return this.upload(id, t, tex, image.width * image.height * 4);
      });
    }
    if (t.leaf) { // (with smaller versions that keep their coverage)
      const [w, h] = t.leaf[this.size], name = `${id}-${w}`;
      const pack = await this.get(this.index.packs[this.index.parts[name]][0], (r) => r.arrayBuffer());
      return this.unpacking(async () => {
        const levels = await unpackLeafMips(pack, name, w, h);
        const tex = new THREE.DataTexture(levels[0].data, w, h, THREE.RGBAFormat);
        tex.mipmaps = levels as unknown as THREE.Texture["mipmaps"];
        tex.generateMipmaps = false;
        return this.upload(id, t, tex, (w * h * 4 * 4) / 3);
      });
    }
    const { px } = await this.part(id);
    const tex = new THREE.DataTexture(px.data, t.size![0], t.size![1], t.format as THREE.PixelFormat, t.type as THREE.TextureDataType);
    tex.unpackAlignment = 1;
    return this.upload(id, t, tex, px.data.byteLength);
  }

  dispose() {
    for (const { promise } of this.geometries.values()) promise.then((g) => g.dispose(), () => {});
    for (const p of this.textures.values()) p.then((t) => t.dispose(), () => {});
    this.geometries.clear();
    this.textures.clear();
  }
}

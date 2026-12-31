import * as THREE from "three";
import { assetUrl } from "../remoteAssets";
import { MIRROR } from "./referenceRoom";
import { gunzip, readPack, type PackArray, type PackPart } from "./packCodec";
import { REF_TO_WALK } from "./referenceSpace";
import { Ground } from "./ground";
import { ReferenceShadows } from "./referenceShadows";
import type { Mood } from "./daylightLook";

/**
 * The reference's outdoor buildings where stage 38 has none (docs/campus.md "The reference's buildings"; the port plan's
 * D1, D2): hoo-knows' campus archive's outdoor scene (its `?seamless` preview's `scene/campus/`, served from
 * `live/campus-mirror/campus/`), read as its viewer reads it (`campus-data.js`, `pack-codec.js`: packCodec.ts) and drawn
 * with its own programs (`campus.js` makeMaterial), in the walk's space (referenceSpace.ts). First the club building and
 * the dorm, whose doors (O7, O6) stood on bare ground: their pieces (`club-details`, `dorm-details`, nine each in the
 * preview, split by region) and their doors' leaves and window panes.
 *
 * Its shadow maps are referenceShadows.ts's (castShadows()). What's left of its drawing, said where it's done: of its lens
 * pass only its tone curve (exposure, shoulder, gamma), as the walk's picture is gamma-space; its AO, bloom, veil and
 * grading aren't drawn.
 */

/** scene/campus/index.json, the parts of it read here (tools/build-campus.mjs writes it). */
interface OutdoorIndex {
  version: number;
  packs: [string, number][];
  pictures: [string, number, number, number, string, string][];
  textures: Record<string, OutdoorTexture>;
  uniforms: Record<string, unknown>;
  shaders: string[];
  materials: Record<string, OutdoorMaterial>;
  geometries: Record<string, { sphere: [number, number, number, number]; tris: number; pack: number; each?: string[] }>;
  meshes: OutdoorMesh[];
  panes: { geo: string; mat: string; matrix: number[] }[];
  parts: Record<string, number>;
}
interface OutdoorMesh {
  name: string;
  geo: string;
  mat: string;
  /** Where it stands (a sphere: x, y, z, r, in the reference's space); none: always there. */
  where?: [number, number, number, number];
  /** A detail nobody misses from afar (hidden when small on the screen or far). */
  detail?: number;
  matrix?: number[];
  hidden?: boolean;
  noShadow?: boolean;
}
interface OutdoorTexture {
  same?: string;
  wrap: [number, number];
  mip?: number;
  width?: number;
  widths?: number[];
  pictures?: [number, number, number];
  format?: number;
  type?: number;
  size?: [number, number];
  srgb?: boolean;
}
interface OutdoorMaterial {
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

/**
 * The pieces taken (the reference's names): the club building's own, and the dorm's (`dorm-details`, its forecourt, pool,
 * paving, kerbs, walls and its road, which leaves stage 38's outfield road at x −222) with the reference's ground under
 * them: of its terrain (`land`, 220 m cells), the two west of the campus the dorm and its road stand in, where stage 38
 * has only its far base plane, 6 m lower.
 */
const DORM_LAND = { minX: -440, maxX: -220, minZ: 0, maxZ: 440 };
const taken = (m: OutdoorMesh) =>
  m.name === "club-details" || m.name.startsWith("dorm-")
  || (m.name === "land" && !!m.where && m.where[0] > DORM_LAND.minX && m.where[0] < DORM_LAND.maxX && m.where[2] > DORM_LAND.minZ && m.where[2] < DORM_LAND.maxZ);
/** Their doors (O7, O6): the frames and leaves (`door-fix-`, `door-leaf-`); the dark panel behind (`door-back-`) the window pane stands in for. */
const DOORS = ["O6", "O7"];
const isDoorPiece = (name: string) => DOORS.some((d) => name === `door-fix-${d}` || name === `door-leaf-${d}L` || name === `door-leaf-${d}R`);

/**
 * Which of its meshes to load instead of the club building and the dorm (a minigame's place: the lake, hosts.ts's
 * fishing and rafting), by its name and where it stands, and what the console calls them. No doors' window panes.
 */
export interface OutdoorPick {
  name: string;
  meshes: (m: { name: string; where?: [number, number, number, number] }) => boolean;
}

/** Pieces that are neither floor nor wall: the dorm's grass tufts (upright blades, 44k triangles), which she walks through. */
const NOT_FLOOR = /^dorm-tufts$/;

/** outdoor-stream.js RANGES' detail cut-off (m from a detail's sphere, flat), phones and computers ('mid'); MIN_PX, SHOW_PX: details smaller on the screen are hidden. */
const DETAIL_CUTOFF = { coarse: 48 + 5, fine: 95 + 5 };
const MIN_PX = 6, SHOW_PX = 7;

// ---- its time of day (pipeline.js, copied from the site's page/app.js: Zl, and setMood's y(), p()) --------------------
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** A colour of the site's (`ye`): an sRGB hex, as three.js holds it (linear), as a vector. */
const hex = (h: string) => {
  const c = new THREE.Color(h);
  return v3(c.r, c.g, c.b);
};
interface MoodLight {
  dir?: [number, number, number];
  sun: THREE.Vector3; sky: THREE.Vector3; ground: THREE.Vector3; haze: THREE.Vector3; hazeK: number; glow: THREE.Vector3; glowK: number;
  night?: number; zenith: THREE.Vector3; mid: THREE.Vector3; horizon: THREE.Vector3; cloud: THREE.Vector3; cloudShade: THREE.Vector3;
  hillNear: THREE.Vector3; hillFar: THREE.Vector3; expo: number;
}
const MOODS: Record<"morning" | "dawnWalk" | "day" | "dusk" | "night", MoodLight> = {
  morning: { dir: [0.94, 0.5, -0.27], sun: v3(1.02, 0.86, 0.74), sky: v3(0.205, 0.178, 0.425), ground: v3(0.118, 0.088, 0.232), haze: hex("#b9a6ea"), hazeK: 0.0044, glow: v3(1, 0.9, 0.88), glowK: 0.24, night: 0, zenith: hex("#4538a8"), mid: hex("#8a74d6"), horizon: hex("#ecd6f0"), cloud: hex("#f6e6f6"), cloudShade: hex("#9c84d2"), hillNear: hex("#6f66ae"), hillFar: hex("#b0a3e2"), expo: 0.98 },
  dawnWalk: { sun: v3(0.34, 0.255, 0.47), sky: v3(0.15, 0.124, 0.395), ground: v3(0.084, 0.064, 0.195), haze: hex("#8a76d4"), hazeK: 0.004, glow: v3(0.86, 0.74, 1), glowK: 0.1, zenith: hex("#5446c0"), mid: hex("#8872da"), horizon: hex("#b7a0ee"), cloud: hex("#b9a5ee"), cloudShade: hex("#8f7ad8"), hillNear: hex("#4d4594"), hillFar: hex("#8171cc"), expo: 0.98 },
  day: { dir: [-0.62, 0.8, 0.44], sun: v3(0.86, 0.8, 0.66), sky: v3(0.325, 0.426, 0.57), ground: v3(0.25, 0.287, 0.263), haze: hex("#b2dbe0"), hazeK: 8e-4, glow: v3(1, 0.95, 0.8), glowK: 0.1, night: 0, zenith: hex("#2f7fd8"), mid: hex("#7cbcf0"), horizon: hex("#d9eefa"), cloud: hex("#ffffff"), cloudShade: hex("#b4cbe6"), hillNear: hex("#3f7d58"), hillFar: hex("#86bcc6"), expo: 1 },
  dusk: { dir: [-0.9, 0.3, 0.16], sun: v3(1.1, 0.61, 0.39), sky: v3(0.356, 0.184, 0.294), ground: v3(0.242, 0.104, 0.132), haze: hex("#ffa578"), hazeK: 0.00175, glow: v3(1, 0.73, 0.29), glowK: 0.32, night: 0.25, zenith: hex("#8a6fb0"), mid: hex("#ca819c"), horizon: hex("#ffca6f"), cloud: hex("#ffe6ac"), cloudShade: hex("#b57aa6"), hillNear: hex("#a05e4a"), hillFar: hex("#e3a067"), expo: 0.96 },
  night: { dir: [0.45, 0.78, 0.4], sun: v3(0.018, 0.033, 0.076), sky: v3(0.015, 0.031, 0.078), ground: v3(0.011, 0.018, 0.043), haze: hex("#16284e"), hazeK: 0.0014, glow: v3(0.3, 0.4, 0.8), glowK: 0.02, night: 1, zenith: hex("#081232"), mid: hex("#12224d"), horizon: hex("#2a3c66"), cloud: hex("#1d2f5c"), cloudShade: hex("#0f1c40"), hillNear: hex("#0f1c2c"), hillFar: hex("#16243f"), expo: 1.25 },
};
const COLOURS = [["uSun", "sun"], ["uSky", "sky"], ["uGround", "ground"], ["uHaze", "haze"], ["uGlow", "glow"], ["uZenith", "zenith"], ["uMid", "mid"], ["uHorizon", "horizon"], ["uCloud", "cloud"], ["uCloudShade", "cloudShade"], ["uHillNear", "hillNear"], ["uHillFar", "hillFar"]] as const;
/** campus.js setMood's window panes. */
const PANE = { day: "#7fa3be", morning: "#94a2c8", dusk: "#a07c6b", night: "#2f3d58" };
/** The walk's hour (daylightLook.ts) as the site's moods: Morning, Lunch and After school are its morning, day and dusk (as the walk's day already takes them), Night its night. */
const SITE_MOOD: Record<Mood, "morning" | "day" | "dusk" | "night"> = { Morning: "morning", Day: "day", Dusk: "dusk", Night: "night" };

/**
 * campus.js noiseTable(): what the programs' hash() gives for the whole numbers from −128 to 127 both ways, looked up
 * instead of computed (their NOISE_TABLE).
 */
function noiseTable(): THREE.DataTexture {
  const N = 256, data = new Uint8Array(N * N), f = Math.fround, fract = (x: number) => f(x - Math.floor(x)); // f: with the GPU's 32-bit floats
  const [xs, ys, zs] = [0.1031, 0.103, 0.0973].map((k) => Float32Array.from({ length: N }, (_, i) => fract(f((i < N / 2 ? i : i - N) * f(k)))));
  const more = f(33.33);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = xs[i], y = ys[j], z = zs[i], d = f(x * f(y + more) + y * f(z + more) + z * f(x + more));
    data[j * N + i] = Math.round(255 * fract(f(f(f(x + d) + f(y + d)) * f(z + d))));
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RedFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.name = "noise";
  tex.needsUpdate = true;
  return tex;
}

/** campus.js uniform(): a value of index.json as three.js wants it (a picture's is filled in later). */
function uniformValue(x: unknown): unknown {
  if (x === null || typeof x !== "object") return x;
  const o = x as { tex?: string; color?: [number, number, number]; m?: number[] };
  if (o.tex) return null;
  if (o.color) return new THREE.Color().setRGB(...o.color, THREE.LinearSRGBColorSpace);
  if (o.m) return new THREE.Matrix4().fromArray(o.m);
  if (Array.isArray(x)) {
    if (Array.isArray(x[0])) return x.map(uniformValue);
    const n = x as number[];
    return n.length === 2 ? new THREE.Vector2(n[0], n[1]) : n.length === 3 ? new THREE.Vector3(n[0], n[1], n[2]) : new THREE.Vector4(n[0], n[1], n[2], n[3]);
  }
  return x;
}

/**
 * Its programs in the walk's space. They take positions as the reference's world (most ignore modelMatrix), so the view
 * is moved instead: viewMatrix looks at the reference's space from where the walk's camera is in it, modelMatrix is the
 * reference's own placement (the walk's less the shift), and cameraPosition is the reference's (in both stages: the
 * dorm's cascade pushes its water towards the camera in its vertex program). Shading (its lamp map, its fog, its touches
 * by place) stays in its own space.
 */
const IN_REF_CAMERA = "uniform vec3 uRefShift;\n#define cameraPosition (cameraPosition - uRefShift)\n";
const IN_WALK_VERTEX = `uniform mat4 uRefShiftM, uRefUnshiftM;\n#define viewMatrix (viewMatrix * uRefShiftM)\n#define modelMatrix (uRefUnshiftM * modelMatrix)\n${IN_REF_CAMERA}`;
const IN_WALK_FRAGMENT = IN_REF_CAMERA;
/** pipeline.js's lens tone(): its exposure and soft shoulder, then gamma (the walk's picture holds gamma-space colour), kept to 1 so the walk's bloom leaves it. */
const TONE = `
uniform float uRefExpo;
void main() {
  refShade_();
  vec3 c = outColor.rgb * uRefExpo;
  c = mix(c, .78 + .30 * (1. - exp(-(c - .78) / .30)), step(.78, c));
  outColor = vec4(min(pow(max(c, 0.), vec3(1. / 2.2)), vec3(1.)), outColor.a);
}`;

function inWalkVertex(src: string): string {
  return IN_WALK_VERTEX + src;
}
function inWalkFragment(src: string): string {
  const main = /void\s+main\s*\(\s*\)/;
  if (!main.test(src) || !/\bout\s+vec4\s+outColor\b/.test(src)) throw new Error("a campus-mirror program without its main() or outColor");
  return IN_WALK_FRAGMENT + src.replace(main, "void refShade_()") + TONE;
}

/** The reference's files: the index, its packs (unpacked once each, kept only while asked for) and its pictures. */
class OutdoorFiles {
  private packs = new Map<number, Promise<Uint8Array>>();
  constructor(readonly index: OutdoorIndex, private signal: AbortSignal) {}

  static async open(signal: AbortSignal): Promise<OutdoorFiles> {
    const r = await fetch(assetUrl(`${HOME}/index.json`), { signal });
    if (!r.ok) throw new Error(`campus-mirror campus/index.json: ${r.status}`);
    const index = (await r.json()) as OutdoorIndex;
    if (index.version !== 1) throw new Error(`campus-mirror campus/index.json has the unknown version ${index.version}`);
    return new OutdoorFiles(index, signal);
  }

  private async fetch(file: string): Promise<Response> {
    const r = await fetch(assetUrl(`${HOME}/${file}`), { signal: this.signal });
    if (!r.ok) throw new Error(`campus-mirror ${file}: ${r.status}`);
    return r;
  }

  private pack(k: number): Promise<Uint8Array> {
    let p = this.packs.get(k);
    if (!p) {
      p = this.fetch(this.index.packs[k][0]).then((r) => r.arrayBuffer()).then(gunzip);
      this.packs.set(k, p);
    }
    return p;
  }

  /** The parts `ids` (models or data pictures, by their ids), from as few packs as they're in. */
  async parts(ids: readonly string[]): Promise<Map<string, PackPart>> {
    const by = new Map<number, string[]>();
    for (const id of ids) {
      const k = this.index.geometries[id]?.pack ?? this.index.parts[id];
      if (k === undefined) throw new Error(`campus-mirror has no ${id}`);
      by.set(k, [...(by.get(k) ?? []), id]);
    }
    const out = new Map<string, PackPart>();
    await Promise.all([...by].map(async ([k, want]) => {
      for (const [id, part] of readPack(await this.pack(k), want)) out.set(id, part);
    }));
    for (const id of ids) if (!out.has(id)) throw new Error(`campus-mirror's pack has no ${id}`);
    this.packs.clear(); // (each pack is read for all its parts at once)
    return out;
  }

  /** A picture's blob: the size wanted of its three (`SIZE`: 0 phones, 1 computers). */
  async picture(n: number): Promise<Blob> {
    return (await this.fetch(this.index.pictures[n][0])).blob();
  }
}

/** campus-data.js toAttribute(): one array of a part as an attribute (16-bit floats marked so). */
function toAttribute({ data, size, normalised, half }: PackArray): THREE.BufferAttribute {
  const a = new THREE.BufferAttribute(data, size, normalised);
  if (half) (a as unknown as { isFloat16BufferAttribute: boolean }).isFloat16BufferAttribute = true;
  return a;
}

/** A model: its arrays as attributes, its corners as the index; `sphere` (the reference's space), else measured. */
function toGeometry({ index: corners, ...attributes }: PackPart, sphere: [number, number, number, number] | null): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(attributes)) geo.setAttribute(name, toAttribute(a));
  geo.setIndex(toAttribute(corners));
  if (sphere) geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(sphere[0], sphere[1], sphere[2]), sphere[3]);
  else geo.computeBoundingSphere();
  return geo;
}

interface Detail {
  mesh: THREE.Mesh;
  x: number; y: number; z: number; r: number;
  culled: boolean;
}

export class ReferenceOutdoor {
  /** At the shift (the reference's space in the walk's); its meshes keep the reference's own placements. */
  readonly group = new THREE.Group();
  /** The uniforms all its programs share (campus.js `$t`), and the shift's. */
  private shared: Record<string, { value: unknown }> = {};
  private materials: THREE.ShaderMaterial[] = [];
  private textures: THREE.Texture[] = [];
  private paneMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, name: "door-window" });
  private details: Detail[] = [];
  private cutoff: number;
  private mood: Mood | null = null;
  private refEye = new THREE.Vector3();
  private shadows: ReferenceShadows | null = null;

  private constructor(private coarse: boolean) {
    this.group.name = "campus-mirror outdoors";
    this.group.position.set(REF_TO_WALK.x, REF_TO_WALK.y, REF_TO_WALK.z);
    this.group.updateMatrix();
    this.group.matrixAutoUpdate = false;
    this.cutoff = coarse ? DETAIL_CUTOFF.coarse : DETAIL_CUTOFF.fine;
  }

  /**
   * The club building and the dorm, with their doors, loaded and ready to add to the scene (their programs not compiled:
   * warm them as the walk's other things are). `coarse`: a phone (the smaller pictures, details hidden nearer). `pick`:
   * other pieces instead (OutdoorPick).
   */
  static async load(coarse: boolean, signal: AbortSignal, pick?: OutdoorPick): Promise<ReferenceOutdoor> {
    const files = await OutdoorFiles.open(signal);
    const out = new ReferenceOutdoor(coarse);
    try {
      await out.build(files, pick);
    } catch (e) {
      out.dispose();
      throw e;
    }
    return out;
  }

  private async build(files: OutdoorFiles, pick?: OutdoorPick) {
    const { index } = files;
    const meshes = index.meshes.filter((m) => !m.hidden && (pick ? m.geo && pick.meshes(m) : taken(m) || isDoorPiece(m.name)));
    if (pick ? !meshes.length : !meshes.some((m) => m.name === "club-details") || !meshes.some((m) => m.name === "dorm-details"))
      throw new Error(`campus-mirror has no ${pick?.name ?? "club building or dorm"}`);
    // the window panes in the doorways, in place of the dark panel behind each door (campus.js: a pane and its door-back
    // were made for the same door, in the same place)
    const backs = pick ? [] : index.meshes.filter((m) => DOORS.some((d) => m.name === `door-back-${d}`) && m.matrix);
    const panes = index.panes.filter((p) => backs.some((b) => [12, 13, 14].every((j) => Math.abs(b.matrix![j] - p.matrix[j]) < 0.01)));

    // the uniforms all of them share, their pictures, the noise table, the shift's
    const pictures: [{ value: unknown }, string][] = [];
    for (const [k, v] of Object.entries(index.uniforms)) {
      this.shared[k] = { value: uniformValue(v) };
      const tex = (v as { tex?: string } | null)?.tex;
      if (tex && index.textures[tex]) pictures.push([this.shared[k], tex]);
    }
    const noise = noiseTable();
    this.textures.push(noise);
    this.shared.uNoise = { value: noise };
    const shift = new THREE.Vector3(REF_TO_WALK.x, REF_TO_WALK.y, REF_TO_WALK.z);
    this.shared.uRefShift = { value: shift };
    this.shared.uRefShiftM = { value: new THREE.Matrix4().makeTranslation(shift) };
    this.shared.uRefUnshiftM = { value: new THREE.Matrix4().makeTranslation(shift.clone().negate()) };
    this.shared.uRefExpo = { value: 1 };
    // (until castShadows()' maps are drawn: their matrices put every point outside both, so its programs find it in the
    // sun, as the site's 8-bit path does with the near one; three binds an empty depth texture to the samplers)
    const outside = new THREE.Matrix4().set(0, 0, 0, 3, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 1);
    for (const k of ["uNearM", "uFarM"]) if (this.shared[k]) this.shared[k].value = outside;
    for (const k of ["uNear", "uFar"]) if (this.shared[k]) this.shared[k].value = null;

    // materials (campus.js makeMaterial), only those its pieces use
    const material = new Map<string, THREE.ShaderMaterial>();
    for (const id of new Set(meshes.map((m) => m.mat))) {
      const m = index.materials[id];
      if (!m) throw new Error(`campus-mirror has no material ${id}`);
      const uniforms: Record<string, { value: unknown }> = { ...this.shared };
      const defines: Record<string, string | number> = { ...m.defines, FEW: 1, NOISE_TABLE: 1 }; // (campus.js: below its high quality; FEW suits the texels of the shadow maps of that quality, referenceShadows.ts)
      for (const [k, v] of Object.entries(m.uniforms)) {
        uniforms[k] = { value: uniformValue(v) };
        const tex = (v as { tex?: string } | null)?.tex;
        if (tex) pictures.push([uniforms[k], tex]);
      }
      const mat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, uniforms, defines, side: m.side as THREE.Side,
        vertexShader: inWalkVertex(index.shaders[m.vert]), fragmentShader: inWalkFragment(index.shaders[m.frag]),
        transparent: Boolean(m.transparent), depthWrite: !m.noDepth, blending: m.blending as THREE.Blending,
      });
      mat.name = `campus-mirror ${id}`;
      material.set(id, mat);
      this.materials.push(mat);
    }

    // their models and data pictures from the packs, their other pictures: at once
    const geoIds = [...new Set([...meshes, ...panes].map((m) => m.geo))];
    const SIZE = this.coarse ? 0 : 1;
    const wanted = [...new Map(pictures.map(([, t]) => [t, index.textures[t].same ?? t])).values()];
    const dataIds = [...new Set(wanted)].filter((t) => !index.textures[t].pictures);
    const [parts, decoded] = await Promise.all([
      files.parts([...geoIds, ...dataIds]),
      Promise.all([...new Set(wanted)].filter((t) => index.textures[t].pictures).map(async (t) => {
        const tt = index.textures[t];
        const blob = await files.picture(tt.pictures![SIZE]);
        const w = tt.widths?.[SIZE];
        // (widths: the largest file is the smallest one, and every size is made from it)
        const image = await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none", ...(w ? { resizeWidth: w, resizeHeight: w, resizeQuality: "high" as const } : {}) });
        return [t, image] as const;
      })),
    ]);
    const textures = new Map<string, THREE.Texture>();
    for (const [t, image] of decoded) {
      const tt = index.textures[t], tex = new THREE.Texture(image);
      tex.generateMipmaps = Boolean(tt.mip);
      textures.set(t, this.dress(tex, t, tt));
    }
    for (const t of dataIds) {
      const tt = index.textures[t], { px } = parts.get(t)!;
      const tex = new THREE.DataTexture(px.data, tt.size![0], tt.size![1], tt.format as THREE.PixelFormat, tt.type as THREE.TextureDataType);
      tex.unpackAlignment = 1;
      textures.set(t, this.dress(tex, t, tt));
    }
    for (const [u, t] of pictures) u.value = textures.get(index.textures[t].same ?? t) ?? null;

    // the meshes, in the reference's space under the shifted group
    for (const m of meshes) {
      const g = index.geometries[m.geo];
      const mesh = new THREE.Mesh(toGeometry(parts.get(m.geo)!, m.matrix ? null : g.sphere), material.get(m.mat)!);
      mesh.name = m.name;
      if (m.matrix) mesh.matrix.fromArray(m.matrix);
      mesh.matrixAutoUpdate = false;
      if (m.noShadow || (m.detail && m.where && m.where[3] < 8)) mesh.userData.noShadow = true; // (outdoor-stream.js: small details cast none)
      this.group.add(mesh);
      if (m.detail && m.where) {
        const [x, y, z, r] = m.where;
        this.details.push({ mesh, x, y, z, r, culled: false });
      }
    }
    for (const p of panes) {
      const mesh = new THREE.Mesh(toGeometry(parts.get(p.geo)!, null), this.paneMat);
      mesh.name = "door-window";
      mesh.matrix.fromArray(p.matrix);
      mesh.matrixAutoUpdate = false;
      mesh.userData.noShadow = true;
      this.group.add(mesh);
    }
    this.group.updateMatrixWorld(true);
    console.info(`[campus] the reference's ${pick?.name ?? "club building and dorm"}: ${meshes.length} pieces, ${panes.length} windows, ${this.materials.length} programs, ${textures.size} pictures`);
  }

  private dress(tex: THREE.Texture, id: string, t: OutdoorTexture): THREE.Texture {
    const smaller = Boolean(t.mip);
    [tex.wrapS, tex.wrapT] = t.wrap as [THREE.Wrapping, THREE.Wrapping];
    tex.name = id;
    tex.flipY = false;
    tex.colorSpace = t.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = smaller ? 4 : 1;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = smaller ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    tex.needsUpdate = true;
    this.textures.push(tex);
    return tex;
  }

  /**
   * Its floor and walls (ground.ts) from its pieces as loaded, before update() first hides the far details: every piece
   * but its grass tufts (NOT_FLOOR). Built on the page, as the story ground's is (timed in the console).
   */
  floor(): Ground {
    const t0 = performance.now();
    const g = new Ground(this.group, null, (mesh) => NOT_FLOOR.test(mesh.name));
    console.info(`[campus] the reference's buildings' floor: ${g.triangleCount} triangles in ${Math.round(performance.now() - t0)} ms`);
    return g;
  }

  /**
   * Its shadow maps (referenceShadows.ts), drawn by `renderer` from the next update(); resolves once their programs are
   * compiled (`camera`: the walk's, as for its other warm-ups). Without them (its programs read no maps) it stays in the
   * sun, as before.
   */
  async castShadows(renderer: THREE.WebGLRenderer, camera: THREE.Camera, stop: () => boolean): Promise<void> {
    try {
      this.shadows ??= new ReferenceShadows(renderer, this.coarse, this.shared, this.group);
    } catch (e) {
      console.warn("[campus] the reference's shadows:", e);
      return;
    }
    await this.shadows.warm(camera, stop);
  }

  /** Its light for the walk's hour (pipeline.js setMood, and render()'s walking morning: the colours of `dawnWalk`). */
  setMood(mood: Mood) {
    if (mood === this.mood) return;
    this.mood = mood;
    const site = SITE_MOOD[mood], m = MOODS[site], u = this.shared;
    const set = (k: string, v: number) => u[k] && (u[k].value = v);
    (u.uSunDir.value as THREE.Vector3).set(...m.dir!).normalize();
    const colours = site === "morning" ? MOODS.dawnWalk : m;
    for (const [k, c] of COLOURS) if (u[k]) (u[k].value as THREE.Vector3).copy(colours[c]);
    set("uHazeK", colours.hazeK);
    set("uGlowK", colours.glowK);
    set("uNight", m.night ?? 0);
    set("uDusk", site === "dusk" ? 1 : 0);
    set("uDawn", site === "morning" ? 1 : 0);
    set("uPlan", 0);
    set("uLod", 0);
    u.uRefExpo.value = colours.expo;
    this.paneMat.color.set(PANE[site]);
    this.shadows?.sunMoved();
  }

  /**
   * Each frame, before the picture: where the camera is in the reference's space (its programs' eye, `uEye`), its clock
   * (`uTime`), its details hidden where they're small or far (outdoor-stream.js cull()), then its shadow maps as due.
   */
  update(camera: THREE.PerspectiveCamera, viewHeight: number) {
    const u = this.shared;
    this.refEye.copy(camera.position).sub(u.uRefShift.value as THREE.Vector3);
    if (u.uEye) (u.uEye.value as THREE.Vector3).copy(this.refEye);
    if (u.uTime) u.uTime.value = performance.now() / 1000;
    const { x, y, z } = this.refEye, focal = viewHeight / Math.tan((camera.fov * Math.PI) / 360); // pixels across a sphere of radius 1 m, 1 m away
    for (const d of this.details) {
      const flat = Math.hypot(x - d.x, z - d.z) - d.r, away = Math.hypot(x - d.x, y - d.y, z - d.z);
      const hidden = flat > this.cutoff + (d.culled ? 0 : 3) || (away > d.r && d.r * focal < (d.culled ? SHOW_PX : MIN_PX) * away);
      if (hidden !== d.culled) {
        d.culled = hidden;
        d.mesh.visible = !hidden;
      }
    }
    this.shadows?.update(camera);
  }

  dispose() {
    this.group.removeFromParent();
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) {
      (t.image as ImageBitmap | null)?.close?.();
      t.dispose();
    }
    this.paneMat.dispose();
    this.shadows?.dispose();
  }
}

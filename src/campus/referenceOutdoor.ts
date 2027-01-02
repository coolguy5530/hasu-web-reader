import * as THREE from "three";
import type { LiveVenue } from "../live/liveVenue";
import { warmUp } from "../engine/gpuWarmup";
import { REF_TO_WALK } from "./referenceSpace";
import { drawnOnTop, Ground, type JoinFilter } from "./ground";
import { Hides } from "./hides";
import type { Occluder } from "./occluders";
import { scenePath } from "./daylight";
import { listed, pieceOf, schoolShadow, UNDER_COURTYARD, UNDER_GATE } from "./storyGroundLook";
import type { Mood } from "./daylightLook";
import type { PackPart } from "./packCodec";
import { OutdoorData, type OutdoorMaterial, type OutdoorTexture } from "./referenceData";
import { OutdoorStream, type Tier } from "./referenceStream";
import { OutdoorFlora } from "./referenceFlora";
import { ReferenceShadows } from "./referenceShadows";
import { floorOf } from "./referenceJobs";
import { slices, uploadVertices } from "./referenceTasks";
import { drawn, FIELD_SET, hiddenUnder, IS_GROUND, IS_LOWEST, NOT_FLOOR, onFieldStage, STAGE38_KEPT } from "./referenceLook";
import { boxOver, GroundTop, LAWN_MAP, layGround, union, type Box } from "./referenceLawn";

/**
 * The reference's outdoor campus on stage 38's ground (docs/campus.md "The reference's buildings"; the port plan's D1,
 * D2): hoo-knows' campus archive's outdoor scene (its `?seamless` preview's `scene/campus/`, served from
 * `live/campus-mirror/campus/`), read as its viewer reads it (`campus-data.js`: referenceData.ts, `pack-codec.js`:
 * packCodec.ts), streamed by distance as it is (`outdoor-stream.js`: referenceStream.ts), its trees, props and grass
 * chosen for each view (`campus.js`, `outdoor-optimize.js`: referenceFlora.ts), and drawn with its own programs
 * (`campus.js` makeMaterial) in the walk's space (referenceSpace.ts). What of it is drawn and what of stage 38 it hides:
 * referenceLook.ts.
 *
 * Its shadow maps are referenceShadows.ts's (castShadows()). What's left of its drawing, said where it's done: its sky
 * (the walk keeps its own), and of its lens pass only its tone curve (exposure, shoulder, gamma), as the walk's picture is
 * gamma-space; its AO, bloom, veil and grading aren't drawn.
 *
 * A minigame's place takes some of its pieces instead (OutdoorPick: the lake's), streamed in the same way, without its
 * trees, props and grass, its doors, her floor or stage 38 under it.
 *
 * With the Bloom Garden Party switch on (`festival`) it draws its field stage and festival too (referenceLook.ts
 * FESTIVAL), as its viewer does; of the stage's three sets it has only the open one, hidden while fieldStage.ts puts up
 * one of the other two (setFieldSet). The switch turned is a new load (the Unity walk reloads the campus for it).
 */

/**
 * Which of its meshes to load instead of the campus (a minigame's place: the lake, hosts.ts's fishing and rafting), by
 * its name and where it stands, and what the console calls them. Its copies of stage 38's meshes come too if picked.
 */
export interface OutdoorPick {
  name: string;
  meshes: (m: { name: string; where?: [number, number, number, number] }) => boolean;
}

/** The reference's quality: a phone its lowest ('mobile'), a computer its 'mid'. */
const tierOf = (coarse: boolean): Tier => (coarse ? "mobile" : "mid");
/** Before a piece's floor that didn't build is tried again (ms; outdoor-stream.js RETRY_MS). */
const FLOOR_RETRY_MS = 5000;
/** How long the streaming is held at a spot she's to arrive at (ms), and within how far of it the camera lets it go (m). */
const HOLD_MS = 8000, HOLD_NEAR = 40;
/** Its far props' reaches (campus.js DETAIL_REACH, FAR_REACH: low, mid), for the draw order. */
const DETAIL_REACH = [16, 22], FAR_REACH = [40, 48];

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
/** campus.js setMood: what's lit only at night (the stalls' lamps, the festival's string lights). */
const AT_NIGHT = ["prop-lit", "fairy-lights"];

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

/** campus.js arrange()'s order: what stands about first, near to far, then the ground, then cut-outs, its hills last. */
const SOLID = 0, GROUND = 20, CUT = 40, GROUND_FROM_ABOVE = 60, HILLS = 80, STEPS = [4, 10, 20, 35, 55, 80, 120];
interface Turn {
  base?: number;
  x?: number; y?: number; z?: number; r?: number;
  /** How far from her the nearest of them can be (instanced trees and props: by their rings). */
  from?: number;
  /** Ground: 1 the lowest. */
  ground?: number;
}

type Uniform = { value: unknown };

/** A story ground (storyGround.ts), as fitGround asks it for its ground. */
export interface GroundLaid {
  groundPieces(): { mesh: THREE.Mesh; lawn: boolean }[];
}

/** A mesh's triangles, each corner's x, y, z in the space `to` takes its world to. */
function trianglesOf(mesh: THREE.Mesh, to: THREE.Matrix4): Float32Array {
  const g = mesh.geometry, pos = g.getAttribute("position"), index = g.getIndex();
  const n = index ? index.count : pos.count, out = new Float32Array(n * 3), v = new THREE.Vector3();
  mesh.updateWorldMatrix(true, false);
  const m = new THREE.Matrix4().multiplyMatrices(to, mesh.matrixWorld);
  for (let k = 0; k < n; k++) {
    v.fromBufferAttribute(pos, index ? index.getX(k) : k).applyMatrix4(m);
    out[k * 3] = v.x; out[k * 3 + 1] = v.y; out[k * 3 + 2] = v.z;
  }
  return out;
}

export class ReferenceOutdoor {
  /** At the shift (the reference's space in the walk's); its meshes keep the reference's own placements. */
  readonly group = new THREE.Group();
  /** The uniforms all its programs share (campus.js `$t`), and the shift's. */
  private shared: Record<string, Uniform> = {};
  private materials = new Map<string, THREE.ShaderMaterial>();
  /** Material id ('': all of them) -> [uniform, the texture it gets]; and those that have them (or are getting them). */
  private pictures = new Map<string, [Uniform, string][]>([["", []]]);
  private dressed = new Map<string, Promise<unknown>>();
  private noise = noiseTable();
  private paneMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, name: "door-window" });
  /** name -> meshes (the night's lamps, the doors' panels behind their panes). */
  private named: Record<string, THREE.Object3D[]> = {};
  /** Its meshes by name, as they've come in (the doors' leaves, panels and panes: outdoorDoors.ts). */
  get meshesByName(): Readonly<Record<string, THREE.Object3D[]>> { return this.named; }
  private data: OutdoorData | null = null;
  private stream: OutdoorStream | null = null;
  private flora: OutdoorFlora | null = null;
  private ridges: THREE.Object3D[] = [];
  /** Draw-order distances of the instanced meshes (trees by their rings, props by their reaches). */
  private from = new Map<THREE.Object3D, number>();
  private mood: Mood | null = null;
  /**
   * Where the streaming is held while what's round a spot comes in for her to arrive at (ready): the reference's x, z,
   * until the camera comes near it or HOLD_MS have gone by.
   */
  private hold: { x: number; z: number; until: number } | null = null;
  /** The walk's camera in the reference's space. */
  private refCamera = new THREE.PerspectiveCamera();
  private unshift = new THREE.Matrix4().makeTranslation(-REF_TO_WALK.x, -REF_TO_WALK.y, -REF_TO_WALK.z);
  private gone = new AbortController();
  // ---- her floor -----------------------------------------------------------------------------------------------------
  /** Each streamed piece's floor (by its mesh number), built off the page's thread; and its doors' (always there). */
  private floors = new Map<number, Ground>();
  private doorFloor: Ground | null = null;
  /** A piece's floor on its way: its number's try (a floor that comes after its piece went is dropped). */
  private floorTry = new Map<number, number>();
  /** The floors being built. */
  private floorsComing = new Set<Promise<void>>();
  /** The walk's own ground that shows (groundCover) as one floor (null while it's built), and the meshes it's made of. */
  private walkTop: { of: THREE.Mesh[]; ground: Ground | null } | null = null;
  /** Floors let go, freed once the walk no longer asks them (floorGrounds). */
  private retired: Ground[] = [];
  /** Told (once per batch) when a floor came or went. */
  onFloors: (() => void) | null = null;
  private floorsTimer: ReturnType<typeof setTimeout> | null = null;
  // ---- stage 38 under it ---------------------------------------------------------------------------------------------
  private hides = new Hides();
  private stage38: THREE.Object3D[] = [];
  private standing = true;
  private shadows: ReferenceShadows | null = null;
  /** The shadow maps' cameras in the reference's space (for its trees and props). */
  private shadowCamera = new THREE.OrthographicCamera();

  /** The open set hidden (setFieldSet): its floor left out too. */
  private fieldSetDown = false;
  // ---- its grass on the story ground (fitGround) -----------------------------------------------------------------------
  /** Stage 38's ground it keeps (its pieces by their names), and whether each is grass, as its copy is in its map. */
  private keptGround: { mesh: THREE.Mesh; lawn: boolean }[] = [];
  /** The story ground it's fitted to (or being fitted to), the texels that changed, and its fits asked for. */
  private fitFor: GroundLaid | null = null;
  private fitted: Box | null = null;
  private fits = 0;

  private constructor(private renderer: THREE.WebGLRenderer, private coarse: boolean, private pick: OutdoorPick | null = null, readonly festival = false) {
    this.group.name = "campus-mirror outdoors";
    this.group.position.set(REF_TO_WALK.x, REF_TO_WALK.y, REF_TO_WALK.z);
    this.group.updateMatrix();
    this.group.matrixAutoUpdate = false;
    for (const c of [this.refCamera, this.shadowCamera]) c.matrixAutoUpdate = c.matrixWorldAutoUpdate = false;
  }

  /**
   * Its campus around `at` (the walk's x, z) loaded and ready to add to the scene (its programs not compiled: warm()).
   * `coarse`: a phone (its lowest quality: the smaller pictures, nearer reaches); `festival`: the Bloom Garden Party switch
   * on (its field stage and festival too).
   */
  static async load(renderer: THREE.WebGLRenderer, coarse: boolean, at: { x: number; z: number }, signal: AbortSignal, festival = false): Promise<ReferenceOutdoor> {
    const out = new ReferenceOutdoor(renderer, coarse, null, festival);
    signal.addEventListener("abort", () => out.gone.abort(), { once: true });
    try {
      await out.build(at);
    } catch (e) {
      out.dispose();
      throw e;
    }
    return out;
  }

  /** The pieces `pick` takes (a minigame's place) loaded round their middle and ready to add to its scene, its programs not compiled (warm them). */
  static async loadPick(renderer: THREE.WebGLRenderer, coarse: boolean, signal: AbortSignal, pick: OutdoorPick): Promise<ReferenceOutdoor> {
    const out = new ReferenceOutdoor(renderer, coarse, pick);
    signal.addEventListener("abort", () => out.gone.abort(), { once: true });
    try {
      await out.build(null);
    } catch (e) {
      out.dispose();
      throw e;
    }
    return out;
  }

  /** Gets a material its pictures (campus.js dress): one that only stands far away has none until the first of its models comes. */
  private dress(id: string): Promise<unknown> {
    let p = this.dressed.get(id);
    if (!p) {
      const data = this.data!;
      p = Promise.all((this.pictures.get(id) ?? []).map(async ([u, tex]) => {
        u.value = await data.texture(tex);
      }));
      p.catch(() => this.dressed.delete(id)); // (to be tried again)
      this.dressed.set(id, p);
    }
    return p;
  }

  /** campus.js makeMaterial, below its high quality, in the walk's space. */
  private makeMaterial(id: string, m: OutdoorMaterial): THREE.ShaderMaterial {
    const data = this.data!, list: [Uniform, string][] = [];
    this.pictures.set(id, list);
    const vertexShader = data.index.shaders[m.vert], fragmentShader = data.index.shaders[m.frag];
    const uniforms: Record<string, Uniform> = { ...this.shared };
    // (FEW suits shadow maps' texels, which aren't drawn here; three defines HAS_NORMAL itself for a model with normals,
    // as its build gave it the models that have them)
    const { HAS_NORMAL, ...own } = m.defines;
    const defines: Record<string, string | number> = { ...own, FEW: 1, NOISE_TABLE: 1 };
    for (const [k, v] of Object.entries(m.uniforms)) {
      uniforms[k] = { value: uniformValue(v) };
      const tex = (v as { tex?: string } | null)?.tex;
      if (!tex) continue;
      list.push([uniforms[k], tex]);
      // (levels named in the shader stay the same detail in a smaller picture)
      if (`${vertexShader}${fragmentShader}`.includes(`LESS_${k}`)) defines[`LESS_${k}`] = data.lessOf(tex).toFixed(4);
    }
    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms, defines, side: m.side as THREE.Side,
      vertexShader: inWalkVertex(vertexShader), fragmentShader: inWalkFragment(fragmentShader),
      transparent: Boolean(m.transparent), depthWrite: !m.noDepth, blending: m.blending as THREE.Blending,
    });
    mat.name = `campus-mirror ${id}`;
    mat.userData.normals = HAS_NORMAL !== undefined;
    return mat;
  }

  private material(id: string): THREE.ShaderMaterial {
    const mat = this.materials.get(id);
    if (!mat) throw new Error(`campus-mirror has no material ${id}`);
    return mat;
  }

  /** `at`: the walk's x, z its streaming starts round; null: a pick's, round its pieces' middle. */
  private async build(at: { x: number; z: number } | null) {
    const signal = this.gone.signal, pick = this.pick;
    const data = (this.data = await OutdoorData.open(this.renderer, this.coarse, signal, Boolean(pick)));
    const { index } = data, { meshes } = index, rest = slices();
    const take = meshes.flatMap((m, i) => ((pick ? m.geo && !m.hidden && pick.meshes(m) : drawn(m, this.festival)) ? [i] : []));
    if (!take.length) throw new Error(`campus-mirror has no ${pick?.name ?? "outdoor campus"}`);

    // the uniforms all of them share, their pictures, the noise table, the shift's
    for (const [k, v] of Object.entries(index.uniforms)) {
      this.shared[k] = { value: uniformValue(v) };
      const tex = (v as { tex?: string } | null)?.tex;
      if (tex && index.textures[tex]) this.pictures.get("")!.push([this.shared[k], tex]); // (the shadow maps have no file)
    }
    this.shared.uNoise = { value: this.noise };
    const shift = new THREE.Vector3(REF_TO_WALK.x, REF_TO_WALK.y, REF_TO_WALK.z);
    this.shared.uRefShift = { value: shift };
    this.shared.uRefShiftM = { value: new THREE.Matrix4().makeTranslation(shift) };
    this.shared.uRefUnshiftM = { value: new THREE.Matrix4().makeTranslation(shift.clone().negate()) };
    this.shared.uRefExpo = { value: 1 };
    // (no shadow maps: their matrices put every point outside both, so its programs find it in the sun, as the site's
    // 8-bit path does with the near one; three binds an empty depth texture to the samplers)
    const outside = new THREE.Matrix4().set(0, 0, 0, 3, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 1);
    for (const k of ["uNearM", "uFarM"]) if (this.shared[k]) this.shared[k].value = outside;
    for (const k of ["uNear", "uFar"]) if (this.shared[k]) this.shared[k].value = null;

    // materials, those its drawn meshes use
    for (const id of new Set(take.map((i) => meshes[i].mat))) {
      if (rest.due()) await rest.pause();
      const m = index.materials[id];
      if (!m) throw new Error(`campus-mirror has no material ${id}`);
      const mat = this.makeMaterial(id, m);
      this.materials.set(id, mat);
      if ("ridgeMap" in m.uniforms) mat.userData.ridge = true;
    }

    // the streamed models around her, and all that's always there: models, placements, the grass
    const stream = (this.stream = new OutdoorStream({
      renderer: this.renderer, world: this.group, named: this.named, data, take,
      material: (id) => this.material(id), dress: (id) => this.dress(id), tier: tierOf(this.coarse), coarse: this.coarse,
      viewHeight: () => this.renderer.domElement.height,
      floor: (m) => !pick && this.isFloor(m), onFloor: (i, part) => this.floorOf(i, part),
      onChange: (changed) => this.shadows?.refresh(changed),
    }));
    const always = pick ? [] : take.filter((i) => !meshes[i].where);
    const geometry = new Map<string, THREE.BufferGeometry>(), parts = new Map<string, PackPart>();
    const taken = new Set(take), crowds = pick ? [] : index.crowds.flatMap(([near, low], k) => (taken.has(near) ? [{ k, low }] : []));
    const simpler = crowds.flatMap(({ low }) => (meshes[low].lod ? [`lod-${low}`] : []));
    const blades = this.coarse ? 1 : 2; // (of its three parts of grass: low 1, mid 2)
    const own = pick ? [] : Object.keys(index.parts).filter((id) => /^(trees|fill|mesh)-/.test(id) || id === "lawn" || (id.startsWith("blades-") && Number(id.slice(7)) < blades)
      || crowds.some(({ k }) => id === `crowd-${k}`));
    const middle = (k: 0 | 2) => take.reduce((sum, i) => sum + (meshes[i].where?.[k] ?? 0), 0) / take.length;
    const ref = at ? new THREE.Vector3(at.x, 0, at.z).sub(shift) : new THREE.Vector3(middle(0), 0, middle(2));
    await Promise.all([
      ...["", ...always.map((i) => meshes[i].mat)].map((id) => this.dress(id)),
      ...[...new Set([...always.map((i) => meshes[i].geo), ...(pick ? [] : index.panes.map((p) => p.geo))])].map(async (id) => void geometry.set(id, await data.geometry(id))),
      ...simpler.map(async (id) => void geometry.set(id, await data.geometry(id))),
      ...own.map(async (id) => void parts.set(id, await data.part(id))),
      stream.loadInitial(ref.x, ref.z),
    ]);
    signal.throwIfAborted();
    const flora = pick ? null : (this.flora = new OutdoorFlora(index, always, this.group, this.named, geometry, parts, (id) => this.material(id), this.shared.uRing as { value: number }, this.coarse, this.festival ? undefined : onFieldStage));
    parts.clear();
    for (const [i, o] of flora?.made ?? []) if (this.materials.get(meshes[i].mat)?.userData.ridge) this.ridges.push(o);
    // draw-order distances (campus.js `from`): the grass's, the trees' rings', the props' reaches
    const tier = this.coarse ? 0 : 1;
    for (const o of this.named.blades ?? []) this.from.set(o, 0);
    const made = flora?.made ?? new Map<number, THREE.Object3D>();
    index.trees.forEach(({ levels }) => levels.forEach((of, lod) => of.forEach((i) => made.has(i) && this.from.set(made.get(i)!, [0, 30, 78, 125][lod]))));
    for (const [near, low] of index.crowds) {
      if (made.has(near)) this.from.set(made.get(near)!, 0);
      if (made.has(low)) this.from.set(made.get(low)!, DETAIL_REACH[tier]);
    }
    for (const o of this.group.children) if (o.userData.simpler) this.from.set(o, FAR_REACH[tier]);

    // windows: a flat pane in every doorway, in place of the dark panel (door-back-*) right behind it
    for (const p of pick ? [] : index.panes) {
      const o = new THREE.Mesh(geometry.get(p.geo)!, this.paneMat);
      o.matrix.fromArray(p.matrix);
      o.matrixAutoUpdate = false;
      // (a pane and its door-back were made for the same door, in the same place)
      const back = Object.entries(this.named).find(([k, [b]]) => k.startsWith("door-back-") && [12, 13, 14].every((j) => Math.abs(b.matrix.elements[j] - p.matrix[j]) < 0.01));
      if (back) back[1][0].visible = false;
      o.name = `door-window-${back ? back[0].slice("door-back-".length) : p.mat}`;
      o.userData.noShadow = true;
      this.group.add(o);
    }
    for (const o of this.named["door-back-row"] ?? []) o.visible = false; // (the 2nd hall's eighteen doors once more, as one instanced mesh)
    this.group.updateMatrixWorld(true);
    // the doors' frames and leaves as walls (they're always there): the 2nd hall's eighteen, drawn as rows (instanced), a
    // copy for each, for the floor alone
    if (!pick) {
      const rows = new THREE.Group();
      for (const name of ["door-fix-row", "door-leaf-Lrow", "door-leaf-Rrow"]) {
        for (const o of (this.named[name] ?? []) as THREE.InstancedMesh[]) {
          if (!o.isInstancedMesh) continue;
          for (let k = 0; k < o.count; k++) {
            const copy = new THREE.Mesh(o.geometry, this.paneMat);
            o.getMatrixAt(k, copy.matrix);
            copy.matrix.premultiply(o.matrix);
            copy.matrixAutoUpdate = false;
            copy.name = "door-row-wall";
            rows.add(copy);
          }
        }
      }
      rows.matrixAutoUpdate = false;
      this.group.add(rows);
      this.group.updateMatrixWorld(true);
      this.doorFloor = new Ground(this.group, null, (mesh) => !/^door-((fix|leaf)-O|row-wall$)/.test(mesh.name) || (mesh as THREE.InstancedMesh).isInstancedMesh);
      this.group.remove(rows);
    }
    const s = stream.stats();
    console.info(`[campus] the reference's ${pick?.name ?? (this.festival ? "campus with its Bloom Garden Party" : "campus")}: ${s.lod0 + s.lod1} of its ${s.total} streamed pieces in (${s.triangles} triangles), ${always.length} always there, ${this.materials.size} programs`);
  }

  /**
   * What's round `at` (the walk's x, z: where she's to arrive) in and its floors built; the streaming held there until
   * the camera comes near it.
   */
  async ready(at: { x: number; z: number }) {
    const stream = this.stream;
    if (!stream) return;
    const x = at.x - REF_TO_WALK.x, z = at.z - REF_TO_WALK.z;
    this.hold = { x, z, until: performance.now() + HOLD_MS };
    stream.update(x, z, null, true);
    await stream.settle();
    while (this.floorsComing.size) await Promise.all(this.floorsComing);
  }

  /** Whether a streamed piece is part of her floor: not NOT_FLOOR's, not see-through or drawn without depth, not drawn as instances. */
  private isFloor(m: { name: string; mat: string; geo: string }): boolean {
    const mat = this.data!.index.materials[m.mat];
    return !NOT_FLOOR.test(m.name) && !mat.transparent && !mat.noDepth && !this.data!.index.geometries[m.geo].each;
  }

  /** A streamed piece's floor came in full (built in a worker), or it went. */
  private floorOf(i: number, part: PackPart | null) {
    const n = (this.floorTry.get(i) ?? 0) + 1;
    this.floorTry.set(i, n);
    const had = this.floors.get(i);
    if (had) {
      this.floors.delete(i);
      this.retired.push(had);
      this.floorsChanged();
    }
    if (!part) return;
    const m = this.data!.index.meshes[i], mat = this.data!.index.materials[m.mat];
    const coming: Promise<void> = floorOf(part.position.data as Float32Array, part.index.data, m.matrix ?? null, [REF_TO_WALK.x, REF_TO_WALK.y, REF_TO_WALK.z], mat.side === THREE.DoubleSide)
      .then((f) => {
        if (this.floorTry.get(i) !== n || this.gone.signal.aborted) return;
        this.floors.set(i, Ground.built(f));
        this.floorsChanged();
      }, (e) => {
        if (this.gone.signal.aborted || this.floorTry.get(i) !== n) return;
        console.warn(`[campus] the reference's ${m.name}'s floor (tried again in ${FLOOR_RETRY_MS / 1000} s):`, e);
        setTimeout(() => this.floorTry.get(i) === n && !this.gone.signal.aborted && this.stream?.refloor(i), FLOOR_RETRY_MS);
      })
      .finally(() => this.floorsComing.delete(coming));
    this.floorsComing.add(coming);
  }

  /** Several floors that came or went told at once. */
  private floorsChanged() {
    this.floorsTimer ??= setTimeout(() => {
      this.floorsTimer = null;
      if (!this.gone.signal.aborted) this.onFloors?.();
    }, 250);
  }

  /**
   * Its floors as they are now (her floor joins them to the walk's: Ground.join), none while it steps aside for a show;
   * the floors let go before are freed (the walk asks these instead).
   */
  floorGrounds(): Ground[] {
    for (const g of this.retired) g.dispose();
    this.retired = [];
    if (!this.standing) return [];
    const meshes = this.data?.index.meshes;
    const floors = [...this.floors].flatMap(([i, g]) => (this.fieldSetDown && meshes && FIELD_SET.includes(meshes[i].name) ? [] : [g]));
    return [...(this.doorFloor ? [this.doorFloor] : []), ...floors];
  }

  /**
   * Which of her floor's surfaces count where its ground and the walk's are drawn over each other (#1057): its terrain
   * lies under most of stage 38's ground it keeps (0.1-3 m down; its own copies of those pieces reach down to it at their
   * edges), and where it came out past an edge higher than her step she walked on under the ground drawn; in places
   * stage 38's ground runs on under its hills. So of its ground pieces (IS_GROUND) and the walk's ground that shows
   * (stage 38's it keeps, and the story ground's sets while they're up: `story`), the one under the other isn't floor
   * (drawnOnTop). Null while none of its ground is in.
   */
  groundCover(story: GroundLaid | null): JoinFilter | null {
    const meshes = this.data?.index.meshes;
    const mine = meshes ? [...this.floors].flatMap(([i, g]) => (IS_GROUND.test(meshes[i].name) ? [g] : [])) : [];
    if (!this.standing || !mine.length) return null;
    const shows = (o: THREE.Object3D | null): boolean => !o || (o.visible && shows(o.parent));
    const of = [...this.keptGround.map((k) => k.mesh).filter(shows), ...(story?.groundPieces().map((k) => k.mesh) ?? [])];
    if (!of.length) return null;
    // (made again only when what shows of it changed, the story ground up or down: off the page, 36-40 ms on it on a
    // computer; the walk asks again once it's in)
    if (!this.walkTop || this.walkTop.of.length !== of.length || this.walkTop.of.some((m, k) => m !== of[k])) {
      if (this.walkTop?.ground) this.retired.push(this.walkTop.ground); // (the walk's last floor may still ask it)
      const top: { of: THREE.Mesh[]; ground: Ground | null } = this.walkTop = { of, ground: null };
      const wanted = () => this.walkTop === top && !this.gone.signal.aborted;
      const done = (g: Ground | null) => {
        if (!g) return;
        if (!wanted()) return g.dispose();
        top.ground = g;
        this.floorsChanged();
      };
      void Ground.buildOffPage(of, { skip: null, wanted }).then(done, () => wanted() && done(new Ground(of, null)));
    }
    if (!this.walkTop.ground) return null;
    return drawnOnTop(Ground.join(mine), this.walkTop.ground);
  }

  /**
   * The field stage's open set up (`open`), or down while fieldStage.ts has one of the other two up: its meshes and its
   * floor (the walk asks floorGrounds() again).
   */
  setFieldSet(open: boolean) {
    this.fieldSetDown = !open;
    for (const name of FIELD_SET) this.stream?.setHidden(name, !open);
  }

  /**
   * Compile every program it can need (those of pieces that come later too, on stand-ins: which program a material gets
   * depends on whether it's drawn as instances and with colours of their own, not on the model), as the walk warms
   * anything else (gpuWarmup.ts), then move the vertex data of what's in to the GPU a batch per task (its viewer skips
   * that behind its loading screen; the walk's campus is up meanwhile).
   */
  async warm(camera: THREE.Camera, scene: THREE.Scene, stop: () => boolean) {
    const stand = new THREE.BufferGeometry(), standN = new THREE.BufferGeometry(), ins = new THREE.Group(), kinds = new Set<string>();
    stand.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3));
    standN.setAttribute("position", stand.getAttribute("position"));
    standN.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(9), 3));
    const index = this.data!.index;
    const crowd = new Set(index.crowds.flat()), tree = new Set(index.trees.flatMap((t) => t.levels.flat()));
    for (const [i, m] of index.meshes.entries()) {
      const mat = m.mat && this.materials.get(m.mat);
      if (!mat) continue;
      for (const kind of crowd.has(i) ? ["many", "tinted"] : tree.has(i) || m.groups ? ["tinted"] : m.placed ? ["many"] : ["plain"]) {
        if (kinds.has(`${m.mat} ${kind}`)) continue;
        kinds.add(`${m.mat} ${kind}`);
        const geo = mat.userData.normals ? standN : stand;
        const o = kind === "plain" ? new THREE.Mesh(geo, mat) : new THREE.InstancedMesh(geo, mat, 1);
        if (kind === "tinted") (o as THREE.InstancedMesh).instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3), 3);
        o.frustumCulled = false;
        o.userData.noShadow = true; // (not the shadow maps' casters, which castShadows may collect meanwhile)
        ins.add(o);
      }
    }
    const pane = new THREE.Mesh(stand, this.paneMat);
    pane.userData.noShadow = true;
    ins.add(pane);
    this.group.add(ins);
    try {
      await warmUp(this.renderer, this.group, camera, scene, { stop });
    } finally {
      this.group.remove(ins);
      for (const o of ins.children) (o as THREE.InstancedMesh).dispose?.();
      stand.dispose();
      standN.dispose();
    }
    const meshes: THREE.Mesh[] = [];
    this.group.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
    if (!stop()) await uploadVertices(this.renderer, meshes, stop);
  }

  /**
   * Its shadow maps (referenceShadows.ts), drawn from the next update(); resolves once their programs are compiled, those
   * of every material its pieces can have (`camera`: the walk's, as for its other warm-ups). Without them (its programs
   * read no maps) it stays in the sun.
   */
  async castShadows(camera: THREE.Camera, stop: () => boolean): Promise<void> {
    try {
      this.shadows ??= new ReferenceShadows(this.renderer, this.coarse, this.shared, this.group, !!this.mood && SITE_MOOD[this.mood] !== "night",
        (mode, cam) => this.chooseFor(mode, cam));
    } catch (e) {
      console.warn("[campus] the reference's shadows:", e);
      return;
    }
    await this.shadows.warm(camera, stop, [...this.materials.values()]);
  }

  /** Before a shadow map is drawn by `cam` (the walk's space): its details all in for the far one, its trees and props chosen for it. */
  private chooseFor(mode: "near" | "far", cam: THREE.Camera) {
    if (mode === "far") this.stream?.uncull();
    const c = this.shadowCamera;
    c.matrixWorld.multiplyMatrices(this.unshift, cam.matrixWorld);
    c.matrixWorldInverse.copy(c.matrixWorld).invert();
    c.projectionMatrix.copy(cam.projectionMatrix);
    this.flora?.choose(mode, c, this.refCamera.position, this.renderer);
  }

  /**
   * Stage 38's renderers it stands in for (referenceLook.ts hiddenUnder), hidden while it stands (standsOn): every piece
   * of its campus but the ground the reference keeps and what the story ground stands in for, and the show's stage.
   */
  coverStage38(venue: LiveVenue) {
    const root = venue.object;
    if (!root) return;
    const story = [...UNDER_COURTYARD, ...UNDER_GATE];
    this.stage38 = venue.meshes.filter((mesh) => {
      const path = scenePath(mesh, root), piece = pieceOf(path);
      return hiddenUnder(path, piece, listed(piece, story), schoolShadow(path));
    });
    this.keptGround = venue.meshes.flatMap((mesh) => {
      const name = pieceOf(scenePath(mesh, root))?.[1];
      return name?.startsWith("Ground_") && STAGE38_KEPT.includes(name) ? [{ mesh, lawn: name === "Ground_outfield_grass" }] : [];
    });
    console.info(`[campus] the reference's campus stands in for ${this.stage38.length} of stage 38's renderers`);
    this.apply();
  }

  /** Whether it stands (and stage 38's pieces it stands in for are hidden), or steps aside for a show on stage 38 as it was. */
  get standsOn(): boolean {
    return this.standing;
  }

  set standsOn(on: boolean) {
    if (on === this.standing) return;
    this.standing = on;
    this.apply();
  }

  /** Its trees for the cameras (occluders.ts) while it stands; null else. */
  get treeOccluders(): Occluder | null {
    return this.standing ? (this.flora?.occluders(this.group.position) ?? null) : null;
  }

  /** Its trees' trunks for the walk to stop her at (#1038) while it stands; null else. */
  get treeTrunks(): Occluder | null {
    return this.standing ? (this.flora?.trunks(this.group.position) ?? null) : null;
  }

  private apply() {
    this.group.visible = this.standing;
    this.hides.release();
    if (this.standing) this.hides.hide(this.stage38);
  }

  /**
   * Its grass blades on the story ground while both are up (`story`; null: its own map again), #1053
   * (referenceLawn.ts): its map over the sets made again from the ground drawn there (their ground and stage 38's that
   * shows round them; no lawn on stage 38's they hide, where they don't reach), on the GPU and for choosing the blades.
   */
  fitGround(story: GroundLaid | null) {
    if (story === this.fitFor || !this.flora?.lawnMap) return;
    this.fitFor = story;
    const n = ++this.fits;
    void this.fitGroundNow(story, () => n === this.fits && !this.gone.signal.aborted).catch((e) => {
      if (this.gone.signal.aborted) return;
      console.warn("[campus] the reference's grass on the story ground:", e);
      if (n === this.fits) this.fitFor = null; // (tried again when the walk's ground is next taken up)
    });
  }

  private async fitGroundNow(story: GroundLaid | null, still: () => boolean) {
    const flora = this.flora!, map = flora.lawnMap!, data = this.data!, rest = slices();
    const shows = (o: THREE.Object3D | null): boolean => !o || (o.visible && shows(o.parent));
    const pieces = story?.groundPieces() ?? [];
    let drawn: GroundTop | null = null;
    if (pieces.length) {
      const around = new THREE.Box3();
      for (const { mesh } of pieces) around.union(new THREE.Box3().setFromObject(mesh));
      const box = boxOver(around.min.x - REF_TO_WALK.x, around.max.x - REF_TO_WALK.x, around.min.z - REF_TO_WALK.z, around.max.z - REF_TO_WALK.z);
      if (box) {
        drawn = new GroundTop(box);
        // (stage 38's under the sets too, hidden: where nothing's drawn over it, its ground's gone)
        for (const { mesh, lawn } of [...pieces, ...this.keptGround]) {
          drawn.add(trianglesOf(mesh, this.unshift), lawn, !shows(mesh));
          if (rest.due()) await rest.pause();
          if (!still()) return;
        }
      }
    }
    // (over the sets, and where they lay before: those texels back as they were)
    const box = union(drawn?.box ?? null, this.fitted);
    if (!box) return;
    const src = (await data.part(map.name)).px.data as Uint16Array; // (its pixels left the page for the GPU)
    if (!still()) return;
    const at = (q: number) => ((box.j0 + Math.floor(q / box.w)) * LAWN_MAP.width + box.i0 + (q % box.w)) * 2;
    const r = new Float32Array(box.w * box.h);
    for (let q = 0; q < r.length; q++) r[q] = THREE.DataUtils.fromHalfFloat(src[at(q)]);
    const laid = layGround(box, r, drawn);
    const px = new Uint16Array(r.length * 2);
    for (let q = 0; q < r.length; q++) {
      const k = at(q), own = laid.lawn[q] < 0;
      px[q * 2] = own ? src[k] : THREE.DataUtils.toHalfFloat(laid.r[q]);
      px[q * 2 + 1] = own ? src[k + 1] : THREE.DataUtils.toHalfFloat(laid.lawn[q]);
    }
    const patch = new THREE.DataTexture(px, box.w, box.h, THREE.RGFormat, THREE.HalfFloatType);
    this.renderer.copyTextureToTexture(patch, map, null, new THREE.Vector2(box.i0, box.j0));
    patch.dispose();
    flora.fitGround(laid);
    this.fitted = drawn?.box ?? null;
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
    for (const k of AT_NIGHT) for (const o of this.named[k] ?? []) o.visible = site === "night";
    this.shadows?.sunMoved(site !== "night");
  }

  /** campus.js turnOf: where a mesh comes in the draw order (null: it keeps its place). */
  private turnOf(o: THREE.Object3D): Turn | null {
    const mesh = o as THREE.Mesh, mat = mesh.material as THREE.ShaderMaterial | undefined;
    if (!mesh.isMesh || !mat?.isShaderMaterial || mat.transparent) return null;
    if (this.ridges.includes(o)) return { base: HILLS + this.ridges.indexOf(o), from: 0 };
    if (IS_GROUND.test(o.name)) return { ground: IS_LOWEST.test(o.name) ? 1 : 0 };
    const base = ((mat.uniforms.cut?.value as number) ?? 0) > 0 ? CUT : SOLID;
    if (this.from.has(o)) return { base, from: this.from.get(o) };
    const s = ((mesh as THREE.InstancedMesh).boundingSphere ?? mesh.geometry.boundingSphere ?? (mesh.geometry.computeBoundingSphere(), mesh.geometry.boundingSphere))!;
    const w = new THREE.Sphere().copy(s).applyMatrix4(mesh.matrix);
    return { base, x: w.center.x, y: w.center.y, z: w.center.z, r: w.radius };
  }

  /**
   * campus.js arrange(): what ends up behind something already drawn is never shaded, so what stands about comes first,
   * near to far, then the ground most of it hides, then cut-outs, its hills last. `eye`: the reference's space.
   */
  private arrange({ x, y, z }: THREE.Vector3) {
    const ground = y > 18 ? GROUND_FROM_ABOVE : GROUND;
    for (const o of this.group.children) {
      const turn = (o.userData.turn === undefined ? (o.userData.turn = this.turnOf(o)) : o.userData.turn) as Turn | null;
      if (!turn) continue;
      if (turn.ground !== undefined) {
        o.renderOrder = ground + turn.ground;
        continue;
      }
      const d = turn.from ?? Math.hypot(turn.x! - x, turn.y! - y, turn.z! - z) - turn.r!;
      let k = 0;
      while (k < STEPS.length && d > STEPS[k]) k++;
      o.renderOrder = turn.base! + k;
    }
  }

  /**
   * Each frame: the walk's camera in the reference's space (its programs' eye, `uEye`), its clock (`uTime`); what's
   * streamed around her asked for (what the camera sees first), its details hidden where they're small or far, its trees,
   * props and grass chosen for the view, and the draw order.
   */
  update(camera: THREE.PerspectiveCamera, onCampus: boolean) {
    if (!this.standing || !this.stream) return;
    const c = this.refCamera, u = this.shared;
    camera.updateMatrixWorld();
    c.matrixWorld.multiplyMatrices(this.unshift, camera.matrixWorld);
    c.matrixWorldInverse.copy(c.matrixWorld).invert();
    c.position.setFromMatrixPosition(c.matrixWorld);
    c.projectionMatrix.copy(camera.projectionMatrix);
    c.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    c.fov = camera.fov;
    c.aspect = camera.aspect;
    if (u.uEye) (u.uEye.value as THREE.Vector3).copy(c.position);
    if (u.uTime) u.uTime.value = performance.now() / 1000;
    const hold = this.hold;
    if (hold && (performance.now() > hold.until || Math.hypot(c.position.x - hold.x, c.position.z - hold.z) < HOLD_NEAR)) this.hold = null;
    if (this.hold) this.stream.update(this.hold.x, this.hold.z, null);
    else this.stream.update(c.position.x, c.position.z, c);
    // (the shadow maps as due, before the view's details and trees are chosen: they choose their own)
    this.shadows?.update(camera, onCampus);
    this.stream.cull(c.position, c.fov);
    this.flora?.update(c, this.renderer, this.named);
    this.arrange(c.position);
  }

  /** What's streamed in now (the diagnostics). */
  stats() {
    return this.stream?.stats() ?? null;
  }

  dispose() {
    this.gone.abort();
    if (this.floorsTimer) clearTimeout(this.floorsTimer);
    this.hides.release();
    this.group.removeFromParent();
    this.stream?.dispose();
    this.flora?.dispose();
    this.shadows?.dispose();
    this.data?.dispose(); // (its jobs under way are let finish, their results dropped; the workers go once idle)
    for (const m of this.materials.values()) m.dispose();
    this.paneMat.dispose();
    this.noise.dispose();
    for (const g of [...this.floors.values(), ...this.retired, ...(this.doorFloor ? [this.doorFloor] : []), ...(this.walkTop?.ground ? [this.walkTop.ground] : [])]) g.dispose();
    this.floors.clear();
    this.retired = [];
    this.doorFloor = null;
  }
}

/**
 * The MV's effects (`pjsk-3d-effects/1`: effects/effects.json + effects.glb + textures, from the song's
 * live_pv/timeline effect bundle): the prefabs the timeline's Live Effect tracks instantiate, i.e. Unity
 * Shuriken particle systems and animated meshes, played as pjsk.cleista.cc plays them (its mv-effects.js and
 * mv-effects-math.js, which recover the game's and libunity's behaviour).
 *
 * Timeline: each entry is a clip that puts its prefab under its binding while it plays (the stage root for the
 * Live Effect tracks, a stage node such as StageDecoration0/L_More_01, the MV camera's `mainCam`, a dancer's
 * bone) and restarts it: clip time = (t − start) · timeScale + clipIn, pre/post-extrapolated within their windows
 * (effectTime; tracks.ts' clipTime holds unscheduled clips forever, an effect clip ends). Muted clips don't play.
 * Clips of one prefab that never overlap share one instance. The prefab's nodes play its animation (position,
 * rotation, scale, GameObject active, renderer enabled, material `_Color` / `_MainTex_ST` channels).
 *
 * Particles are evaluated statelessly from the clip time, so the page can scrub: the simulation clock is
 * (clip time − start delay) · simulation speed, plus one loop when the system prewarms; every particle is a birth
 * (rate-over-time births at the integer crossings of the cumulative emission, rate-over-distance ones at those of
 * the distance the emitter has moved × the rate, burst events per loop) whose
 * per-particle randoms are a hash of (seed, birth id, property). The game's LiveEffectBehaviour resets every
 * system's seed (`seedPolicy` liveEffectReset: seed 0), so sibling systems with the same settings emit the same
 * particles (the rings and glows layered on one another). Motion is analytic, in the system's own (Unity) space:
 * shape point (arc and edge modes: random, loop, ping-pong, burst spread) and direction × start speed, Velocity over
 * Lifetime integrated over the normalised age (world-space velocity mapped into the system's space), Force over Lifetime
 * integrated twice (likewise), gravity;
 * Limit Velocity (dampen, separate axes, drag × size / speed², as Unity 2022.3 measures) is stepped at 60 Hz on
 * the start velocity. Size, rotation (Randomize Rotation flipping the spin too) and colour over lifetime (gradients
 * blended, fixed or perceptual), texture-sheet frames, Birth and Death sub-emitters, chained (children start at the
 * parent particle, inheriting its colour / size / rotation / remaining lifetime). World-space systems keep a particle
 * where the prefab's animation had the emitter when it was born (the binding taken as now). Unity x is negated into glTF axes as the particles are written. Where the
 * Unity behaviour was measured in Unity 2022.3.62f2 (docs/pjsk-mv.md, "Unity's particle behaviours, measured"),
 * the comment says so.
 *
 * Drawn per system in one instanced draw: billboards (view and facing ones turned by the full 3D rotation, as
 * Align to Direction sets it; local-, world- or velocity-aligned, horizontal, vertical, stretched along the velocity),
 * mesh particles (the renderer's mesh from effects.glb, in each alignment's frame), the renderer's pivot on all of
 * them, Unity's min / max particle size (fractions of the view width), sort mode (distance, depth, age), sorting
 * fudge (the sort point moved along the view ray), per-renderer blend / depth / cull. Trails and ribbons: one strip
 * per particle (or ribbon) a frame, with the renderer's second material (drawTrails).
 * Shading is the game's effect shaders' product, gamma space like the stage (raw textures, no output conversion):
 * texture × particle colour × `_Color` (the shaders that read them; Brightness/Add premultiplies alpha,
 * Soft-Transparent fades near the floor, Uber-Opaque alpha-clips; the Brightness ones × the stage's glow × all-light
 * intensity, and colour × brightnessScale (`_Intensity` × .5, the particles' .5) into the bloom's brightness target). Not played: Noise, Inherit Velocity,
 * orbital / radial velocity, collision / trigger / manual sub-emitters, sprite-mode sheets, mesh emitter
 * shapes (they emit from the shape's centre), a world-space particle's or Rate over Distance's share of a moving
 * binding (a dancer, a stage node, the camera: its past isn't known statelessly), a stretched billboard's camera
 * velocity scale, particle-system animation channels.
 */
import * as THREE from "three";
import { GLTFLoader, type GLTFParser } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { sampleSpan } from "../schedule";
import { toonGlobals } from "../../engine/gameToonMaterial";
import { AUTO_DISABLE_ALPHA, aimLookAt } from "./controllers";
import { type AdoptedMonitor, brightnessScale, FOG_GLSL, fogKind, lightKind, stageLight, unityFiltering, type UnitySampler, unityWrap } from "./MvEnvironment";

// ---------------------------------------------------------------- data

interface Key { time: number; value: number; inSlope?: number; outSlope?: number; weightedMode?: number; inWeight?: number; outWeight?: number }
/** an AnimationCurve; m_PreInfinity / m_PostInfinity its wrap before / after its keys as Unity serializes them (0
 * PingPong, 1 Repeat, absent or 2 Clamp) */
interface AnimCurve { m_Curve?: Key[]; m_PreInfinity?: number; m_PostInfinity?: number }
interface MinMaxCurve { minMaxState?: number; scalar?: number | null; minScalar?: number; maxCurve?: AnimCurve; minCurve?: AnimCurve }
type Curve = MinMaxCurve | number | null | undefined;
interface Rgba { r: number; g: number; b: number; a: number }
export type Gradient = Record<string, number | Rgba | undefined>;
interface MinMaxGradient { minMaxState?: number; minColor?: Rgba; maxColor?: Rgba; minGradient?: Gradient; maxGradient?: Gradient }
interface Vec3 { x: number; y: number; z: number }
interface Burst { time?: number; countCurve?: Curve; cycleCount?: number; repeatInterval?: number; probability?: number }
interface Arc { value?: number; mode?: number; spread?: number; speed?: Curve }

interface SystemDef {
  id: string;
  node: string;
  name?: string;
  lengthInSec?: number;
  looping?: boolean;
  prewarm?: boolean;
  startDelay?: Curve;
  simulationSpeed?: number;
  scalingMode?: number;
  simulation?: { space?: number; scalingMode?: number; speed?: number };
  seedPolicy?: { kind?: string; value?: number };
  source?: { pathId?: string };
  InitialModule?: {
    startLifetime?: Curve; startSpeed?: Curve; startColor?: MinMaxGradient; startSize?: Curve; startSizeY?: Curve; startSizeZ?: Curve;
    startRotationX?: Curve; startRotationY?: Curve; startRotation?: Curve; randomizeRotationDirection?: number;
    maxNumParticles?: number; size3D?: boolean; rotation3D?: boolean; gravityModifier?: Curve;
  };
  EmissionModule?: { enabled?: boolean; rateOverTime?: Curve; rateOverDistance?: Curve; m_Bursts?: Burst[] };
  ShapeModule?: {
    enabled?: boolean; type?: number; angle?: number; length?: number; radius?: number | Arc; arc?: Arc; radiusThickness?: number;
    donutRadius?: number; m_Position?: Vec3; m_Rotation?: Vec3; m_Scale?: Vec3;
    randomDirectionAmount?: number; sphericalDirectionAmount?: number; randomPositionAmount?: number; alignToDirection?: boolean;
  };
  SizeModule?: { enabled?: boolean; curve?: Curve; x?: Curve; y?: Curve; z?: Curve; separateAxes?: boolean };
  RotationModule?: { enabled?: boolean; curve?: Curve; x?: Curve; y?: Curve; separateAxes?: boolean };
  VelocityModule?: { enabled?: boolean; x?: Curve; y?: Curve; z?: Curve; speedModifier?: Curve; inWorldSpace?: boolean };
  ForceModule?: { enabled?: boolean; x?: Curve; y?: Curve; z?: Curve; inWorldSpace?: boolean; randomizePerFrame?: boolean };
  ColorModule?: { enabled?: boolean; gradient?: MinMaxGradient };
  UVModule?: {
    enabled?: boolean; mode?: number; timeMode?: number; fps?: number; frameOverTime?: Curve; startFrame?: Curve; speedRange?: { x: number; y: number };
    tilesX?: number; tilesY?: number; animationType?: number; rowIndex?: number; rowMode?: number; cycles?: number; flipU?: number; flipV?: number;
  };
  /** the Trails module (mode 0 per particle, 1 ribbon; textureMode 0 stretch, 1 tile, 2 distribute per segment, 3 repeat per segment) */
  TrailModule?: TrailDef;
  unsupportedModules?: {
    ClampVelocityModule?: {
      enabled?: boolean; separateAxis?: boolean; magnitude?: Curve; x?: Curve; y?: Curve; z?: Curve; dampen?: number; drag?: Curve;
      multiplyDragByParticleSize?: boolean; multiplyDragByParticleVelocity?: boolean;
    };
    SubModule?: { enabled?: boolean; subEmitters?: { emitter?: { m_PathID?: string }; type?: number; properties?: number; emitProbability?: number }[] };
  };
  renderer: RendererDef;
}

interface TrailDef {
  enabled?: boolean; mode?: number; ratio?: number; lifetime?: Curve; minVertexDistance?: number; textureMode?: number;
  textureScale?: { x?: number; y?: number }; ribbonCount?: number; worldSpace?: boolean; dieWithParticles?: boolean;
  sizeAffectsWidth?: boolean; sizeAffectsLifetime?: boolean; inheritParticleColor?: boolean; splitSubEmitterRibbons?: boolean;
  colorOverLifetime?: MinMaxGradient; widthOverTrail?: Curve; colorOverTrail?: MinMaxGradient;
}

interface RenderState {
  side?: string; depthWrite?: boolean; depthTest?: boolean; transparent?: boolean;
  blend?: { src?: number; dst?: number; srcAlpha?: number; dstAlpha?: number };
}

interface RendererDef {
  /** its ParticleShaderSettings' mode (0 Additive, 1 AlphaBlend), where it has one */
  shaderMode?: number;
  enabled?: boolean;
  renderMode?: number;
  sortMode?: number;
  materials?: (string | null)[];
  materialSlots?: { index: number; material: string; renderQueue?: number; renderState?: RenderState }[];
  mesh?: string;
  m_RenderAlignment?: number;
  m_MinParticleSize?: number;
  m_MaxParticleSize?: number;
  m_Pivot?: Vec3;
  m_Flip?: Vec3;
  m_SortingFudge?: number;
  m_SortingOrder?: number;
  m_LengthScale?: number;
  m_VelocityScale?: number;
  /** its second material, the trails' (where the Trails module is on) */
  trailMaterial?: string;
}

/** stretched billboards and velocity-aligned billboards and meshes need each particle's velocity */
const needsVelocity = (rd: RendererDef) => rd.renderMode === 1 || (rd.m_RenderAlignment === 4 && ((rd.renderMode ?? 0) === 0 || rd.renderMode === 4));

interface TextureSpec { uri?: string; scale?: number[]; offset?: number[]; sampler?: UnitySampler; mipCount?: number }

interface MaterialDef {
  name: string;
  shader: string;
  color?: number[];
  renderQueue?: number;
  textures?: Record<string, TextureSpec>;
  floats?: Record<string, number>;
  colors?: Record<string, number[]>;
  shaderProperties?: Record<string, { default?: unknown }>;
  /** the shader keywords (m_ValidKeywords; effects exported before 2026-12-22 lack them) */
  keywords?: string[];
}

interface NodeDef {
  id: string;
  active?: boolean;
  rendererEnabled?: boolean;
  rendererMaterials?: { rendererType?: number; materials?: string[]; materialSlots?: { index: number; material: string; renderQueue?: number; renderState?: RenderState }[]; sorting?: { m_SortingOrder?: number } }[];
  /** its LiveMonitor (export_pjsk_mv_effects.py): the picture by imageType, as the stage's monitors */
  monitor?: { imageType?: number; controls?: Record<string, unknown> };
  /** its LookAtAxis: turned to the camera about one axis */
  lookAt?: { axis?: number; enabled?: boolean };
  /** its EffectDrawCameraSelectController's kind at Start (0 the MV camera only, 1 the sub camera only, 2 both) */
  cameraSelect?: { kind?: number };
  /** its BrightnessMaterial: its renderer's _Intensity and _MainTex_ST */
  brightnessMaterial?: { intensity?: number; mainTexST?: number[] };
  /** a boneless SkinnedMeshRenderer's blend shape weights (0–1), its mesh's morph targets */
  morphWeights?: number[];
  /** its ShaderProperty: its renderer's materials' `_Color` = color × intensity; autoDisableRenderer */
  shaderProperty?: { enabled?: boolean; color?: number[]; intensity?: number; autoDisableRenderer?: boolean };
}

interface Channel {
  node: string;
  property: string;
  values?: (number | number[])[];
  interpolation?: string;
  /** a material channel's property; a component channel's class and field ("color.r", "fade", …); a morph's target */
  target?: { property?: string; component?: string; materialName?: string; rendererType?: number; materialIndex?: number | null; class?: string; field?: string; index?: number };
  /** 199: the node's ParticleSystemRenderer (its material, its enabled), else its MeshRenderer */
  renderer?: number;
  curve?: { keys?: number[][]; stepped?: boolean; linear?: boolean; coefficients?: number[][] | Record<string, number[]> };
}

interface Animation { duration?: number; fps?: number; loop?: boolean; channels?: Channel[] }

interface Entry {
  id: string;
  binding?: string;
  parentNodeName?: string;
  muted?: boolean;
  start?: number;
  duration?: number;
  clipIn?: number;
  timeScale?: number;
  preExtrapolation?: number;
  postExtrapolation?: number;
  preExtrapolationTime?: number | null;
  postExtrapolationTime?: number | null;
  prefabKey?: string;
  animation?: string | null;
}

interface EffectsJson {
  format: "pjsk-3d-effects/1";
  geometry: string;
  entries: Entry[];
  prefabs: Record<string, { name: string; root: string; systems?: SystemDef[] }>;
  nodes: NodeDef[];
  materials: Record<string, MaterialDef>;
  animations: Record<string, Animation>;
}

/**
 * Where the bindings were at an earlier song time (MvStage): the MV camera then (null: not known, e.g. under the free
 * camera), and a stage node, the sub camera or a dancer's bone then, as an object whose matrixWorld is that pose. A
 * world-space particle stays where its emitter was at its birth, wherever the binding has moved since.
 */
export interface PastBindings {
  camera(t: number): THREE.PerspectiveCamera | null;
  resolve(binding: string, nodeName: string, t: number): THREE.Object3D | null;
  /** whether the binding can be somewhere else at another time (a stage node no track moves can't) */
  moves(binding: string, nodeName: string): boolean;
}

export interface MvEffects {
  root: THREE.Object3D;
  /**
   * Show the effects at song time t, `camera` being the camera drawn with (the MainCamera binding, billboards,
   * sorting); `resolveParent` finds a stage node (binding "StageDecoration0", node name) or a dancer's bone
   * ("Character<n>") for entries bound to one (null: not there, the entry isn't shown).
   */
  update(t: number, camera: THREE.PerspectiveCamera, resolveParent?: (binding: string, nodeName: string) => THREE.Object3D | null, past?: PastBindings): void;
  /**
   * The effect prefabs' LiveMonitor renderers (supernova's firework screens show the sub camera): the stage adopts them
   * (MvEnvironment.adoptMonitors), as its own monitors; `base` the folder their textures are in
   */
  monitors: AdoptedMonitor[];
  base: string;
  /** whether any draw has a distortion-pass twin (DISTORTION_LAYER): the stage then fills the distortion buffer */
  readonly hasDistortion: boolean;
  /**
   * The camera about to draw (true the sub camera, false the MV camera; null after): an effect its
   * EffectDrawCameraSelectController keeps to the other camera is hidden for the pass.
   */
  cameraPass(sub: boolean | null, camera?: THREE.Camera): void;
  dispose(): void;
}

// ---------------------------------------------------------------- curves, gradients, randoms

const STEPS = 64;
/** the most particles a system's buffers hold */
const MAX_ROOM = 4096;
/** Rate over Distance births' ids start here (apart from the rate's and the bursts') */
const RATE_OVER_DISTANCE_ID = 0x200000;
/** a parent particle's path: cumulative distance, position (its system's Unity space), size, every 1/60 s of its age */
const PATH_STRIDE = 5;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const mod = (v: number, n: number) => ((v % n) + n) % n;

/** pjsk.cleista.cc's per-particle random (mv-effects-math.js): a hash of seed, birth id and property salt in [0, 1). */
function rnd(seed: number, id: number, salt: number): number {
  let h = (seed ^ Math.imul(id, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** an AnimationCurve as Bézier segments (Unity's Hermite keys, weighted tangents where a key says so) */
interface CompiledCurve { times: number[]; values: number[]; seg: { step: boolean; weighted: boolean; inv: number; x1: number; x2: number; y0: number; y1: number; y2: number; y3: number }[] }
const compiledCurves = new WeakMap<AnimCurve, CompiledCurve>();

function compileCurve(c: AnimCurve): CompiledCurve {
  let out = compiledCurves.get(c);
  if (out) return out;
  const keys = c.m_Curve ?? [];
  out = { times: keys.map((k) => k.time), values: keys.map((k) => k.value), seg: [] };
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1];
    const b = keys[i];
    const span = b.time - a.time;
    const outSlope = a.outSlope ?? 0;
    const inSlope = b.inSlope ?? 0;
    const step = !Number.isFinite(outSlope) || !Number.isFinite(inSlope);
    const outW = ((a.weightedMode ?? 0) & 2) !== 0;
    const inW = ((b.weightedMode ?? 0) & 1) !== 0;
    const wa = outW ? clamp01(a.outWeight ?? 1 / 3) : 1 / 3;
    const wb = inW ? clamp01(b.inWeight ?? 1 / 3) : 1 / 3;
    const p = a.value + outSlope * span * wa;
    const q = b.value - inSlope * span * wb;
    out.seg.push({
      step, weighted: outW || inW, inv: span > 0 ? 1 / span : 0, x1: wa, x2: 1 - wb,
      y0: a.value, y1: p, y2: q, y3: b.value,
    });
  }
  compiledCurves.set(c, out);
  return out;
}

const bezier = (a: number, b: number, c: number, d: number, u: number) => {
  const v = 1 - u;
  return v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d;
};

/** a serialized wrap mode that repeats the curve: 0 PingPong, 1 Repeat (2 Clamp; 3 Default isn't in the MVs' data) */
const isWrap = (mode: number | undefined) => mode === 0 || mode === 1;

/**
 * t mapped into the keys' span [t0, t1] by a wrap mode: Repeat (1) and PingPong (0) over the span, as Unity 2022.3's
 * particle curves do (a 0.25-long curve repeats every 0.25 of a particle's life: the particle oracle, 2026-12-26);
 * anything else clamps.
 */
function wrapTime(t: number, t0: number, t1: number, mode: number | undefined): number {
  const span = t1 - t0;
  if (!isWrap(mode) || !(span > 0)) return t;
  const u = t - t0;
  if (mode === 1) return t0 + (u - span * Math.floor(u / span));
  const m = u - 2 * span * Math.floor(u / (2 * span));
  return t0 + (m <= span ? m : 2 * span - m);
}

/** An AnimationCurve at t, wrapped or clamped past its ends (an empty curve is `empty`: 1, as the particle modules read it). */
export function curveAt(c: AnimCurve | undefined, t: number, empty = 1): number {
  if (!c) return empty;
  const k = compileCurve(c);
  const n = k.times.length;
  if (!n) return empty;
  if (t < k.times[0]) t = wrapTime(t, k.times[0], k.times[n - 1], c.m_PreInfinity);
  else if (t > k.times[n - 1]) t = wrapTime(t, k.times[0], k.times[n - 1], c.m_PostInfinity);
  if (t <= k.times[0]) return k.values[0];
  if (t >= k.times[n - 1]) return k.values[n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (t < k.times[mid]) hi = mid;
    else lo = mid;
  }
  const s = k.seg[lo];
  if (s.step || !s.inv) return k.values[lo];
  const x = (t - k.times[lo]) * s.inv;
  let u = x;
  if (s.weighted) {
    // solve x(u) = x on the weighted Bézier's time axis (monotonic)
    let a = 0;
    let b = 1;
    for (let i = 0; i < 24; i++) {
      const xu = bezier(0, s.x1, s.x2, 1, u);
      if (Math.abs(xu - x) < 1e-7) break;
      if (xu < x) a = u;
      else b = u;
      u = (a + b) / 2;
    }
  }
  return bezier(s.y0, s.y1, s.y2, s.y3, u);
}

/** A MinMaxCurve at normalised time t (rand picks between its two curves / constants). */
function sample(c: Curve, t: number, rand: number, fallback = 0): number {
  if (typeof c === "number") return c;
  if (!c) return fallback;
  const high = c.scalar ?? 1;
  switch (c.minMaxState) {
    case 1:
      return curveAt(c.maxCurve, t) * high;
    case 2: {
      const a = curveAt(c.minCurve, t) * high;
      return a + (curveAt(c.maxCurve, t) * high - a) * rand;
    }
    case 3: {
      const low = c.minScalar ?? high;
      return low + (high - low) * rand;
    }
    default:
      return high;
  }
}

/** start lifetime: an unset constant is Unity's default of 60 s */
const startLifetime = (c: Curve, t: number, rand: number) =>
  c && typeof c === "object" && !c.minMaxState && c.scalar === null ? 60 : sample(c, t, rand, 5);

const integralTables = new WeakMap<MinMaxCurve, Float64Array[]>();

/**
 * Steps to tabulate a MinMaxCurve's integrals over 0–1 in: STEPS, or 32 to the period of its shortest wrapped curve, at
 * most 4,096. The integrated curves (Velocity, Speed Modifier, Rotation, Force over Lifetime) repeat every 0.045 of a
 * life at the shortest (Velocity; エンヴィーベイビー's balloons every 0.10), 711 steps (survey of the bundles, 2026-12-26).
 * (The emission rate's 64-step table is enough for its wrapped curves, 0.72 of the duration at the shortest; the size,
 * sheet and start curves are sampled, not tabulated.)
 */
function integralSteps(c: MinMaxCurve): number {
  let period = Infinity;
  for (const k of [c.maxCurve, c.minMaxState === 2 ? c.minCurve : undefined]) {
    const keys = k?.m_Curve;
    if (!keys?.length) continue;
    const span = keys[keys.length - 1].time - keys[0].time;
    if (span > 0 && ((isWrap(k!.m_PostInfinity) && keys[keys.length - 1].time < 1) || (isWrap(k!.m_PreInfinity) && keys[0].time > 0))) period = Math.min(period, span);
  }
  return Number.isFinite(period) ? Math.min(4096, Math.max(STEPS, Math.ceil(32 / period))) : STEPS;
}

/** ∫₀ˣ of a MinMaxCurve over normalised time (its min and max curves tabulated, rand between them). */
function integral(c: Curve, x: number, rand: number, fallback = 0): number {
  if (typeof c === "number") return c * x;
  if (!c) return fallback * x;
  if (c.minMaxState !== 1 && c.minMaxState !== 2) return sample(c, 0, rand, fallback) * x;
  let tables = integralTables.get(c);
  if (!tables) {
    const steps = integralSteps(c);
    tables = [0, 1].map((side) => {
      const t = new Float64Array(steps + 1);
      let prev = sample(c, 0, side);
      for (let i = 1; i <= steps; i++) {
        const v = sample(c, i / steps, side);
        t[i] = t[i - 1] + (prev + v) / (2 * steps);
        prev = v;
      }
      return t;
    });
    integralTables.set(c, tables);
  }
  const a = tableLerp(tables[0], x, 1, 0);
  return a + (tableLerp(tables[1], x, 1, 0) - a) * rand;
}

const integral2Tables = new WeakMap<MinMaxCurve, Float64Array[]>();

/** ∫₀ˣ∫₀ˢ of a MinMaxCurve over normalised time (an acceleration's travel; tabulated as integral's, rand between). */
function integral2(c: Curve, x: number, rand: number): number {
  if (typeof c === "number") return (c * x * x) / 2;
  if (!c) return 0;
  if (c.minMaxState !== 1 && c.minMaxState !== 2) return (sample(c, 0, rand) * x * x) / 2;
  let tables = integral2Tables.get(c);
  if (!tables) {
    const steps = integralSteps(c);
    tables = [0, 1].map((side) => {
      const t = new Float64Array(steps + 1);
      let prev = 0;
      for (let i = 1; i <= steps; i++) {
        const v = integral(c, i / steps, side);
        t[i] = t[i - 1] + (prev + v) / (2 * steps);
        prev = v;
      }
      return t;
    });
    integral2Tables.set(c, tables);
  }
  const a = tableLerp(tables[0], x, 1, 0);
  return a + (tableLerp(tables[1], x, 1, 0) - a) * rand;
}

/**
 * The gravity tables' steps: a star's modifier spikes within 0.8 % of its duration (Regulus), finer than the curve
 * integrals' tables (integral), so these are their own.
 */
const GRAVITY_STEPS = 2048;

/** a gravity-modifier curve over its system's normalised time: per side ∫₀ˣ m and ∫₀ˣ s · m, and m at the end */
interface GravityCurve { sides: { a: Float64Array; b: Float64Array; end: number }[]; random: boolean }

/** the tables for a curve modifier (null for a constant one), built with the emitter (prepareEmitter) */
function gravityCurve(c: Curve): GravityCurve | null {
  if (!c || typeof c !== "object" || (c.minMaxState !== 1 && c.minMaxState !== 2)) return null;
  const random = c.minMaxState === 2;
  // (side 1 only for random between two curves: a single curve reads the same either way)
  const sides = (random ? [0, 1] : [0]).map((side) => {
    const a = new Float64Array(GRAVITY_STEPS + 1), b = new Float64Array(GRAVITY_STEPS + 1);
    let pm = sample(c, 0, side);
    for (let i = 1; i <= GRAVITY_STEPS; i++) {
      const x = i / GRAVITY_STEPS, m = sample(c, x, side), x0 = (i - 1) / GRAVITY_STEPS;
      a[i] = a[i - 1] + (pm + m) / (2 * GRAVITY_STEPS);
      b[i] = b[i - 1] + (x0 * pm + x * m) / (2 * GRAVITY_STEPS);
      pm = m;
    }
    return { a, b, end: sample(c, 1, side) };
  });
  return { sides, random };
}

/** G₁ = ∫₀ᵀ m(τ / D) dτ and G₂ = ∫₀ᵀ τ m(τ / D) dτ at clock time T, into GRAVITY_G (no allocation: per particle) */
const GRAVITY_G = [0, 0];
function gravityIntegrals(side: GravityCurve["sides"][number], D: number, looping: boolean, T: number) {
  const A1 = side.a[GRAVITY_STEPS], B1 = side.b[GRAVITY_STEPS];
  if (looping) {
    // over the loops; the closed form holds before 0 too (a prewarmed system's births reach back past 0)
    const u = T / D, k = Math.floor(u), x = u - k, ax = tableLerp(side.a, x, 1, 0);
    GRAVITY_G[0] = D * (k * A1 + ax);
    GRAVITY_G[1] = D * D * ((A1 * (k * (k - 1))) / 2 + k * B1 + k * ax + tableLerp(side.b, x, 1, 0));
    return;
  }
  // (a stopped system's time holds at its end, and it doesn't run before its start)
  const u = Math.max(0, T) / D;
  if (u <= 1) {
    GRAVITY_G[0] = D * tableLerp(side.a, u, 1, 0);
    GRAVITY_G[1] = D * D * tableLerp(side.b, u, 1, 0);
  } else {
    GRAVITY_G[0] = D * (A1 + (u - 1) * side.end);
    GRAVITY_G[1] = D * D * (B1 + (side.end * (u * u - 1)) / 2);
  }
}

/**
 * How far gravity has pulled a particle (× 9.81 m/s², down) from its birth to now (clock times): Unity 2022.3 reads the
 * gravity modifier at the system's normalised time every step (measured 2026-12-26: a curve 0 at the start, 0.529 at
 * 2.7 %, 0 at the end, on a 5.5 s system; particles born at 0 and 1 s, living 2 or 5.5 s, all fell by the curve at the
 * system's time, not at their age or birth). So the travel is ∫ from birth to now of (now − τ) · modifier(τ / duration)
 * dτ = n (G₁(n) − G₁(b)) − (G₂(n) − G₂(b)). A constant modifier is the same as reading it at birth.
 */
function gravityTravel(em: Emitter, birth: number, now: number, rand: number): number {
  const g = em.gravityCurve;
  if (!g) {
    const age = now - birth;
    return (sample(em.def.InitialModule?.gravityModifier, 0, rand) * age * age) / 2;
  }
  const lo = gravitySideTravel(g.sides[0], em, birth, now);
  return g.random ? lo + (gravitySideTravel(g.sides[1], em, birth, now) - lo) * rand : lo;
}

function gravitySideTravel(side: GravityCurve["sides"][number], em: Emitter, birth: number, now: number): number {
  gravityIntegrals(side, em.duration, em.looping, now);
  const n1 = GRAVITY_G[0], n2 = GRAVITY_G[1];
  gravityIntegrals(side, em.duration, em.looping, birth);
  return now * (n1 - GRAVITY_G[0]) - (n2 - GRAVITY_G[1]);
}

/** smallest value a curve takes (both sides in random-between-curves mode, every key) */
function curveMin(c: Curve): number {
  if (typeof c === "number") return c;
  if (!c) return 0;
  const high = c.scalar ?? 1;
  if (c.minMaxState === 1 || c.minMaxState === 2) {
    const keys = [...(c.maxCurve?.m_Curve ?? []), ...(c.minMaxState === 2 ? c.minCurve?.m_Curve ?? [] : [])];
    return keys.length ? Math.min(...keys.map((k) => k.value * high)) : high;
  }
  if (c.minMaxState === 3) return Math.min(high, c.minScalar ?? high);
  return high;
}

/** a Gradient's keys (times 0–65535 → 0–1); a PerceptualBlend gradient's colour keys as Oklab */
interface CompiledGradient { blend: boolean; perceptual: boolean; ct: number[]; c: number[][]; at: number[]; a: number[] }
const compiledGradients = new WeakMap<Gradient, CompiledGradient>();

function compileGradient(g: Gradient): CompiledGradient {
  let out = compiledGradients.get(g);
  if (out) return out;
  const nc = Number(g.m_NumColorKeys ?? 0);
  const na = Number(g.m_NumAlphaKeys ?? 0);
  const key = (i: number) => (g[`key${i}`] as Rgba | undefined) ?? { r: 1, g: 1, b: 1, a: 1 };
  const perceptual = g.m_Mode === 2;
  out = {
    blend: g.m_Mode !== 1,
    perceptual,
    ct: Array.from({ length: nc }, (_, i) => Number(g[`ctime${i}`] ?? 0) / 65535),
    c: Array.from({ length: nc }, (_, i) => (perceptual ? toOklab : (c: number[]) => c)([key(i).r, key(i).g, key(i).b])),
    at: Array.from({ length: na }, (_, i) => Number(g[`atime${i}`] ?? 0) / 65535),
    a: Array.from({ length: na }, (_, i) => key(i).a),
  };
  compiledGradients.set(g, out);
  return out;
}

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linearToSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/**
 * GradientMode.PerceptualBlend (Unity 2022.2+): the keys blended in Oklab between their linear colours, the key
 * values being sRGB. Checked against Gradient.Evaluate in Unity 2022.3.62f2 (red → blue is (0.549, 0.325, 0.635)
 * halfway, white → black 0.389; 2026-12-22).
 */
function toOklab([r, g, b]: number[]): number[] {
  const R = srgbToLinear(r), G = srgbToLinear(g), B = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function fromOklab(out: number[], o: number) {
  const L = out[o], A = out[o + 1], B = out[o + 2];
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  out[o] = linearToSrgb(clamp01(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s));
  out[o + 1] = linearToSrgb(clamp01(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s));
  out[o + 2] = linearToSrgb(clamp01(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s));
}

/** keys at t: blended (or the first key past t in fixed mode), held beyond the ends */
function keysAt(times: number[], values: number[][], t: number, blend: boolean, out: number[], o: number) {
  const n = times.length;
  if (!n) return;
  let i = 0;
  if (!blend) {
    i = n - 1;
    for (let k = 0; k < n; k++) if (t < times[k]) { i = k; break; }
    for (let c = 0; c < values[i].length; c++) out[o + c] = values[i][c];
    return;
  }
  while (i < n - 1 && t > times[i + 1]) i++;
  const j = Math.min(i + 1, n - 1);
  const w = j === i || t <= times[i] ? 0 : clamp01((t - times[i]) / (times[j] - times[i] || 1));
  for (let c = 0; c < values[i].length; c++) out[o + c] = values[i][c] + (values[j][c] - values[i][c]) * w;
}

export function gradientAt(g: Gradient | undefined, t: number, out: number[]) {
  out[0] = out[1] = out[2] = out[3] = 1;
  if (!g) return out;
  const k = compileGradient(g);
  keysAt(k.ct, k.c, t, k.blend, out, 0);
  if (k.perceptual && k.ct.length) fromOklab(out, 0);
  keysAt(k.at, k.a.map((a) => [a]), t, k.blend, out, 3);
  return out;
}

const lowColor = [1, 1, 1, 1];
const highColor = [1, 1, 1, 1];

const rgbaOf = (x: Rgba | undefined, i: number) => (i === 0 ? x?.r : i === 1 ? x?.g : i === 2 ? x?.b : x?.a) ?? 1;

/** A MinMaxGradient at t (state 4, random colour: the gradient at rand). */
function colorAt(g: MinMaxGradient | undefined, t: number, rand: number, out: number[]) {
  switch (g?.minMaxState) {
    case 1:
      return gradientAt(g.maxGradient, t, out);
    case 4:
      return gradientAt(g.maxGradient, rand, out);
    case 3:
      gradientAt(g.minGradient, t, lowColor);
      gradientAt(g.maxGradient, t, highColor);
      for (let i = 0; i < 4; i++) out[i] = lowColor[i] + (highColor[i] - lowColor[i]) * rand;
      return out;
    case 2:
      for (let i = 0; i < 4; i++) out[i] = rgbaOf(g.minColor, i) + (rgbaOf(g.maxColor, i) - rgbaOf(g.minColor, i)) * rand;
      return out;
    default:
      for (let i = 0; i < 4; i++) out[i] = rgbaOf(g?.maxColor, i);
      return out;
  }
}

/** a curve or gradient over 0–1 in 1,024 steps (both its sides), for the trails' width and colour along each point */
const TABLE_STEPS = 1024;
const curveTables = new WeakMap<object, Float32Array[]>();

/** table t over 0–1 (stride values a step, as many steps as it holds) at x, component k: linear between the steps */
function tableLerp(t: Float32Array | Float64Array, x: number, stride: number, k: number): number {
  const steps = t.length / stride - 1;
  const f = clamp01(x) * steps;
  const i = Math.min(steps - 1, Math.floor(f));
  return t[i * stride + k] + (t[(i + 1) * stride + k] - t[i * stride + k]) * (f - i);
}

/** width over trail at x: its tables (a curve's min and max sides, random between) or, constant, the value */
function curveTableAt(c: Curve, x: number, rand: number): number {
  if (!c || typeof c !== "object" || (c.minMaxState !== 1 && c.minMaxState !== 2)) return sample(c, x, rand, 1);
  let t = curveTables.get(c);
  if (!t) {
    t = [0, 1].map((side) => Float32Array.from({ length: TABLE_STEPS + 1 }, (_, i) => sample(c, i / TABLE_STEPS, side, 1)));
    curveTables.set(c, t);
  }
  const a = tableLerp(t[0], x, 1, 0);
  return a + (tableLerp(t[1], x, 1, 0) - a) * rand;
}

/** colour over trail at x into out: its gradients' tables (state 1, or 3 random between) or, constant along, colorAt */
function gradientTableAt(g: MinMaxGradient | undefined, x: number, rand: number, out: number[]) {
  if (g?.minMaxState !== 1 && g?.minMaxState !== 3) return colorAt(g, x, rand, out);
  let t = curveTables.get(g);
  if (!t) {
    t = [g.minMaxState === 3 ? g.minGradient : g.maxGradient, g.maxGradient].map((side) => {
      const a = new Float32Array((TABLE_STEPS + 1) * 4);
      for (let i = 0; i <= TABLE_STEPS; i++) a.set(gradientAt(side, i / TABLE_STEPS, lowColor), i * 4);
      return a;
    });
    curveTables.set(g, t);
  }
  for (let k = 0; k < 4; k++) {
    const a = tableLerp(t[0], x, 4, k);
    out[k] = a + (tableLerp(t[1], x, 4, k) - a) * rand;
  }
  return out;
}

/** largest value a curve takes (both sides, every key) */
function curveMax(c: Curve): number {
  if (typeof c === "number") return c;
  if (!c) return 0;
  const high = c.scalar ?? 1;
  if (c.minMaxState === 1 || c.minMaxState === 2) {
    const keys = [...(c.maxCurve?.m_Curve ?? []), ...(c.minMaxState === 2 ? c.minCurve?.m_Curve ?? [] : [])];
    return keys.length ? Math.max(...keys.map((k) => k.value * high)) : high;
  }
  if (c.minMaxState === 3) return Math.max(high, c.minScalar ?? high);
  return high;
}

// ---------------------------------------------------------------- clip time

/** An entry's clip time at song time t (Unity Timeline: clip-in, time scale, extrapolation), null when it isn't playing. */
function effectTime(e: Entry, t: number): number | null {
  if (e.muted || !Number.isFinite(t)) return null;
  const start = e.start ?? 0;
  const duration = e.duration ?? 0;
  if (!(duration > 0)) return null;
  let local = t - start;
  if (local < 0 || local >= duration) {
    const pre = local < 0;
    const mode = (pre ? e.preExtrapolation : e.postExtrapolation) ?? 0;
    const raw = pre ? e.preExtrapolationTime : e.postExtrapolationTime;
    const window = raw === null ? Infinity : raw ?? 0;
    if (!mode || !(window > 0) || (pre ? local < -window : local >= duration + window)) return null;
    if (mode === 1) local = pre ? 0 : duration; // hold
    else if (mode === 2) local = mod(local, duration); // loop
    else if (mode === 3) {
      local = mod(local, 2 * duration); // ping-pong
      if (local > duration) local = 2 * duration - local;
    } // 4: continue
  }
  return local * (e.timeScale ?? 1) + (e.clipIn ?? 0);
}

/** the song-time span an entry has a say in */
function entrySpan(e: Entry): [number, number] {
  const start = e.start ?? 0;
  const end = start + (e.duration ?? 0);
  const pre = e.preExtrapolation ? (e.preExtrapolationTime === null ? Infinity : e.preExtrapolationTime ?? 0) : 0;
  const post = e.postExtrapolation ? (e.postExtrapolationTime === null ? Infinity : e.postExtrapolationTime ?? 0) : 0;
  return [start - pre, end + post];
}

// ---------------------------------------------------------------- emitters

/** sub-emitter link: the child system plays at each parent particle's birth (0) or death (2) */
interface SubLink { child: Emitter; type: number; inherit: number; probability: number }

/** a particle system's schedule and modules, prepared once per system definition */
interface Emitter {
  def: SystemDef;
  seed: number;
  duration: number;
  looping: boolean;
  maxLife: number;
  delay: number;
  speed: number;
  prewarm: number;
  floor: number;
  firstRateId: number;
  rate: Float64Array;
  rateTotal: number;
  /** the rate at the curve's start (a looping Birth sub-emitter's, all along) */
  rate0: number;
  /** Rate over Distance (particles per metre the emitter moves), when it emits any */
  rod: Curve | null;
  bursts: Burst[];
  maxParticles: number;
  /** most particles alive at once from its own emission */
  peak: number;
  capacity: number;
  shape: SystemDef["ShapeModule"] | null;
  shapeRot: number[];
  velocity: SystemDef["VelocityModule"] | null;
  force: SystemDef["ForceModule"] | null;
  size: SystemDef["SizeModule"] | null;
  rotation: SystemDef["RotationModule"] | null;
  color: SystemDef["ColorModule"] | null;
  uv: SystemDef["UVModule"] | null;
  clamp: NonNullable<SystemDef["unsupportedModules"]>["ClampVelocityModule"] | null;
  /** Limit Velocity's state after whole 60 Hz steps, per particle id (clampedTravel) */
  travel: Map<number, { v0: number; life: number; x0: number; y0: number; z0: number; k: number; v: number[]; d: number[]; pv: number[]; pd: number[] }>;
  flipU: number;
  flipV: number;
  gravity: boolean;
  /** a curve gravity modifier's tables (gravityTravel), null for a constant one */
  gravityCurve: GravityCurve | null;
  subs: SubLink[];
  /** started by a parent's sub-emitter module, not by itself */
  isSub: boolean;
  gate: RateGate | null;
  trail: TrailDef | null;
  /** how long a trail can outlive its particle (dieWithParticles off: its longest lifetime), 0 when it dies with it */
  trailReach: number;
}

/** births admitted under a binding max-particles limit (Unity doesn't emit while the system is full) */
interface RateGate { limit: number; next: number; births: number[]; ids: number[]; deaths: number[] }

const on = <T extends { enabled?: boolean }>(m: T | undefined) => (m?.enabled ? m : null);

/** Unity Euler degrees (applied z, x, y) as a 3×3 column matrix */
function eulerMatrix(r: Vec3 | undefined): number[] {
  const [z, x, y] = [r?.z ?? 0, r?.x ?? 0, r?.y ?? 0].map((d) => (d * Math.PI) / 180);
  const out: number[] = [];
  for (const [px, py, pz] of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
    const a = px * Math.cos(z) - py * Math.sin(z);
    const b = px * Math.sin(z) + py * Math.cos(z);
    const c = b * Math.cos(x) - pz * Math.sin(x);
    const d = b * Math.sin(x) + pz * Math.cos(x);
    out.push(a * Math.cos(y) + d * Math.sin(y), c, -a * Math.sin(y) + d * Math.cos(y));
  }
  return out;
}

/**
 * Where a start delay between two constants lands (minMaxState 3, 126 systems, all in 告白): the game sets every
 * system's randomSeed to 0 (LiveEffectBehaviour.OnPlayableCreate: Play, Stop, randomSeed = 0; PlayParticle:
 * Simulate(t, false, true) and Play), and with seed 0 Unity 2022.3.62f2 picks 58.5% of the way from min to max
 * whatever the range or the system's other randoms (0–1 s: 0.585, 0.39–2 s: 1.331; measured 2026-12-22).
 */
const START_DELAY_RANDOM = 0.585;

function prepareEmitter(def: SystemDef): Emitter {
  const init = def.InitialModule ?? {};
  const duration = Math.max(0.001, def.lengthInSec ?? 5);
  const looping = def.looping !== false;
  let maxLife = 0;
  for (let i = 0; i <= STEPS; i++) maxLife = Math.max(maxLife, startLifetime(init.startLifetime, i / STEPS, 0), startLifetime(init.startLifetime, i / STEPS, 1));
  maxLife = Math.min(60, maxLife);
  const prewarm = def.prewarm && looping ? duration : 0;
  // Unity's prewarm leaves the system as if it had played one loop: births back to (loop − lifetime)
  const prewarmStart = prewarm ? duration - maxLife : 0;
  const emission = on(def.EmissionModule);
  const rateCurve = emission?.rateOverTime;
  const rate = new Float64Array(STEPS + 1);
  let prev = Math.max(0, sample(rateCurve, 0, 0.5));
  for (let i = 1; i <= STEPS; i++) {
    const v = Math.max(0, sample(rateCurve, i / STEPS, 0.5));
    rate[i] = rate[i - 1] + ((prev + v) * duration) / (2 * STEPS);
    prev = v;
  }
  const bursts = emission?.m_Bursts ?? [];
  const maxParticles = Math.max(0, init.maxNumParticles ?? 1000);
  // room for the most particles alive at once: the peak rate over a lifetime and the bursts within one
  const loops = looping ? Math.ceil(maxLife / duration) + 1 : 1;
  let burstPeak = 0;
  for (const b of bursts) {
    const interval = Math.max(1 / 60, b.repeatInterval ?? 0.01);
    const cycles = (b.cycleCount ?? 0) > 0 ? b.cycleCount! : Math.ceil(duration / interval);
    burstPeak += Math.max(0, curveMax(b.countCurve)) * Math.min(cycles, Math.ceil(maxLife / interval) + 1) * loops;
  }
  const peak = Math.ceil(Math.max(0, curveMax(rateCurve)) * maxLife * 1.1 + burstPeak) + 4;
  const capacity = Math.max(0, Math.min(4096, maxParticles, peak));
  const shape = on(def.ShapeModule);
  const flip = def.renderer?.m_Flip;
  const uv = on(def.UVModule);
  const em: Emitter = {
    def,
    seed: def.seedPolicy?.kind === "liveEffectReset" ? 0 : (def.seedPolicy?.value ?? hashString(def.id)) >>> 0,
    duration, looping, maxLife,
    delay: sample(def.startDelay, 0, START_DELAY_RANDOM),
    speed: Math.max(0, def.simulation?.speed ?? def.simulationSpeed ?? 1),
    prewarm,
    floor: prewarmStart < 0 ? prewarmStart : 0,
    firstRateId: 1,
    rate, rateTotal: rate[STEPS], rate0: Math.max(0, sample(rateCurve, 0, 0.5)), rod: curveMax(emission?.rateOverDistance) > 0 ? emission!.rateOverDistance : null, bursts, maxParticles, peak, capacity,
    shape, shapeRot: eulerMatrix(shape?.m_Rotation),
    velocity: on(def.VelocityModule), force: on(def.ForceModule), size: on(def.SizeModule), rotation: on(def.RotationModule),
    color: on(def.ColorModule), uv,
    clamp: def.unsupportedModules?.ClampVelocityModule?.enabled ? def.unsupportedModules.ClampVelocityModule : null,
    travel: new Map(),
    flipU: clamp01(flip?.x || uv?.flipU || 0),
    flipV: clamp01(flip?.y || uv?.flipV || 0),
    // (any modifier that isn't 0 throughout: a curve can dip below 0, as the green star's does)
    // (any modifier that isn't 0 throughout: a curve can dip below 0, as the green star's does)
    gravity: curveMax(init.gravityModifier) !== 0 || curveMin(init.gravityModifier) !== 0,
    gravityCurve: gravityCurve(init.gravityModifier),
    subs: [], isSub: false, gate: null,
    trail: null, trailReach: 0,
  };
  const trail = on(def.TrailModule);
  if (trail) {
    em.trail = trail;
    if (trail.dieWithParticles === false) {
      const size = trail.sizeAffectsLifetime ? Math.max(1, curveMax(init.startSize) * (em.size ? curveMax(em.size.curve) : 1)) : 1;
      em.trailReach = Math.min(60, Math.max(0, curveMax(trail.lifetime ?? 1)) * maxLife * size);
    }
  }
  if (em.rateTotal > 0 && prewarmStart !== 0) em.firstRateId = prewarmStart > 0 ? Math.max(1, Math.ceil(rateAt(em, prewarmStart) - 1e-9)) : Math.ceil(rateAt(em, prewarmStart) - 1e-9);
  // a max-particles limit the rate would exceed: births are admitted in order (pjsk.cleista.cc's rate gate)
  if (em.rateTotal > 0 && !bursts.length && maxParticles < 1e6) {
    let binding = false;
    for (let i = 0; i <= 32 && !binding; i++) {
      const t = (i / 32) * duration;
      binding = rateAt(em, t + maxLife) - rateAt(em, t) >= maxParticles;
    }
    if (binding) em.gate = { limit: maxParticles, next: em.firstRateId, births: [], ids: [], deaths: [] };
  }
  return em;
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** cumulative rate-over-time emission at clock time t (the curve over each loop) */
function rateAt(em: Emitter, t: number): number {
  const cycle = Math.floor(t / em.duration);
  const f = (t / em.duration - cycle) * STEPS;
  const i = Math.min(STEPS - 1, Math.floor(f));
  return cycle * em.rateTotal + em.rate[i] + (em.rate[i + 1] - em.rate[i]) * (f - i);
}

/** the clock time the cumulative emission reaches `amount` */
function birthAt(em: Emitter, amount: number): number {
  const cycle = Math.floor(amount / em.rateTotal);
  const rest = amount - cycle * em.rateTotal;
  let lo = 0;
  let hi = STEPS;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (em.rate[mid] <= rest) lo = mid;
    else hi = mid;
  }
  const f = (rest - em.rate[lo]) / (em.rate[hi] - em.rate[lo] || 1);
  return (cycle + (lo + f) / STEPS) * em.duration;
}

function lifetimeOf(em: Emitter, birth: number, id: number): number {
  return Math.min(60, startLifetime(em.def.InitialModule?.startLifetime, mod(birth, em.duration) / em.duration, rnd(em.seed, id, 1)));
}

function extendGate(em: Emitter, g: RateGate, end: number) {
  for (const last = Math.floor(rateAt(em, end)); g.next <= last; g.next++) {
    const id = g.next;
    const birth = birthAt(em, id);
    let dead = 0;
    while (dead < g.deaths.length && g.deaths[dead] <= birth) dead++;
    if (dead) g.deaths.splice(0, dead);
    if (g.deaths.length >= g.limit) continue;
    const death = birth + lifetimeOf(em, birth, id);
    let at = g.deaths.length;
    while (at > 0 && g.deaths[at - 1] > death) at--;
    g.deaths.splice(at, 0, death);
    g.births.push(birth);
    g.ids.push(id);
  }
}

/** a reusable list of births: clock time, id, burst spread index and count */
class Births {
  n = 0;
  t = new Float64Array(64);
  id = new Float64Array(64);
  si = new Int32Array(64);
  sc = new Int32Array(64);
  order = new Uint32Array(64);
  push(t: number, id: number, si: number, sc: number) {
    if (this.n === this.t.length) {
      const grow = <A extends Float64Array | Int32Array | Uint32Array>(a: A) => {
        const b = new (a.constructor as new (n: number) => A)(a.length * 2);
        b.set(a);
        return b;
      };
      this.t = grow(this.t);
      this.id = grow(this.id);
      this.si = grow(this.si);
      this.sc = grow(this.sc);
      this.order = grow(this.order);
    }
    this.t[this.n] = t;
    this.id[this.n] = id;
    this.si[this.n] = si;
    this.sc[this.n] = sc;
    this.n++;
  }
  /** indices by birth time, oldest first */
  sorted(): Uint32Array {
    for (let i = 0; i < this.n; i++) this.order[i] = i;
    const o = this.order.subarray(0, this.n);
    const t = this.t;
    o.sort((a, b) => t[a] - t[b] || a - b);
    return o;
  }
}

/**
 * Every birth with clock time in [first, last]: burst events per loop, then the rate's integer crossings. For a Birth
 * sub-emitter's own clock (`sub`), as Unity 2022.3 runs one (measured 2026-12-22): its bursts fire in its first cycle
 * only, looping or not, and a looping one's rate holds the curve's value at 0 (a non-looping one's follows the curve).
 */
function collectBirths(em: Emitter, first: number, last: number, out: Births, bursts = true, rate = true, sub = false) {
  if (!em.looping) last = Math.min(last, em.duration - 1e-9);
  if (last < first) return;
  const { duration, seed } = em;
  if (bursts) {
    for (let bi = 0; bi < em.bursts.length; bi++) {
      const b = em.bursts[bi];
      const interval = Math.max(1 / 60, b.repeatInterval ?? 0.01);
      const cycles = (b.cycleCount ?? 0) > 0 ? b.cycleCount! : Math.ceil(duration / interval);
      const c0 = em.looping ? Math.floor(first / duration) : 0;
      const c1 = em.looping && !sub ? Math.floor(last / duration) : 0;
      for (let c = c0; c <= c1; c++) {
        const base = c * duration + (b.time ?? 0);
        const e0 = Math.max(0, Math.ceil((first - base) / interval - 1e-9));
        const e1 = Math.min(cycles - 1, Math.floor((last - base) / interval + 1e-9), Math.ceil((duration - (b.time ?? 0)) / interval) - 1);
        for (let e = e0; e <= e1; e++) {
          const eventId = Math.imul(c, 73856093) ^ Math.imul(bi + 1, 19349663) ^ Math.imul(e, 83492791);
          if (rnd(seed, eventId, 32) >= (b.probability ?? 1)) continue;
          const at = base + e * interval;
          const amount = Math.min(em.maxParticles, Math.max(0, Math.trunc(sample(b.countCurve, mod(at, duration) / duration, rnd(seed, eventId, 33)))));
          for (let i = 0; i < amount; i++) out.push(at, Math.imul(eventId, 31) + i, i, amount);
        }
      }
    }
  }
  if (rate && sub && em.looping) {
    if (em.rate0 > 0) for (let id = Math.max(1, Math.ceil(em.rate0 * first - 1e-9)), z = Math.floor(em.rate0 * last + 1e-9); id <= z; id++) out.push(id / em.rate0, id, -1, 0);
  } else if (rate && em.rateTotal > 0) {
    if (em.gate) {
      extendGate(em, em.gate, last);
      const g = em.gate;
      for (let i = 0; i < g.births.length; i++) if (g.births[i] >= first && g.births[i] <= last) out.push(g.births[i], g.ids[i], -1, 0);
    } else {
      const a = Math.max(em.firstRateId, Math.ceil(rateAt(em, first) - 1e-9));
      const z = Math.floor(rateAt(em, last) + 1e-9);
      for (let id = a; id <= z; id++) out.push(birthAt(em, id), id, -1, 0);
    }
  }
}

// ---------------------------------------------------------------- particle state

/** one particle at some clock time, in the system's Unity space */
interface Particle {
  pos: number[];
  /** velocity (per clock second), filled for renderers that need it */
  vel: number[];
  size: number[];
  rot: number[];
  color: number[];
  frame: number;
  flipU: boolean;
  flipV: boolean;
  life: number;
}

const newParticle = (): Particle => ({ pos: [0, 0, 0], vel: [0, 0, 0], size: [1, 1, 1], rot: [0, 0, 0], color: [1, 1, 1, 1], frame: 0, flipU: false, flipV: false, life: 0 });

/**
 * What a sub-emitter's particle takes from its parent: where it starts (child space) and, by the link's properties,
 * the parent's colour, size, rotation (added) and remaining lifetime (× its own lifetime: none left at death, so a
 * Death sub-emitter inheriting lifetime emits nothing). Inherit Duration changed nothing in Unity 2022.3's runs
 * (Birth and Death, looping or not, rate or bursts; 2026-12-22).
 */
interface SubStart { origin: number[]; color: number[] | null; size: number | null; rot: number[] | null; life: number | null }

const SHAPE = new Float64Array(6);

/**
 * Where along [0, range] a particle starts by Unity's arc / radius mode (the Shape module's MultiModeParameter: the
 * arc of spheres, hemispheres, cones, donuts and circles in degrees, an edge's radius). Measured in Unity 2022.3.62f2
 * (2026-12-22): Loop runs at speed × 360° a second round an arc (speed × 1 unit a second along an edge) through
 * [0, range) from the system's start, not restarting with its loops; Ping-Pong runs back and forth; Burst Spread
 * spaces a burst's particles evenly (n − 1 gaps, n round a full circle; a rate's particles are random); Random picks.
 * A spread snaps any of them down to a multiple of spread × range. Boxes and rectangles have no arc: their modes do
 * nothing.
 */
function multiMode(range: number, m: Arc, rand: number, si: number, sc: number, t: number, unit: number, full: boolean): number {
  let v: number;
  const speed = sample(m.speed, 0, 0.5, 1);
  if (m.mode === 1) v = mod(unit * speed * t, range);
  else if (m.mode === 2) {
    const q = mod(unit * speed * t, 2 * range);
    v = q <= range ? q : 2 * range - q;
  } else if (m.mode === 3 && sc > 0) v = (range * si) / (full ? sc : Math.max(sc - 1, 1));
  else v = rand * range;
  const step = range * (m.spread || 0);
  if (step > 0) v = Math.floor(v / step + 1e-9) * step;
  return v;
}

/** Emission point and direction from the Shape module (Unity local) for a particle born at clock time `t`, after pjsk.cleista.cc's shapePoint. */
function shapePoint(em: Emitter, id: number, si: number, sc: number, t: number, out: Float64Array) {
  const s = em.shape;
  const seed = em.seed;
  let x = 0, y = 0, z = 0, dx = 0, dy = 0, dz = 1;
  let coneDirection = false;
  if (s) {
    const a = rnd(seed, id, 20), b = rnd(seed, id, 21), c = rnd(seed, id, 22);
    const radius = typeof s.radius === "number" ? s.radius : s.radius?.value ?? 1;
    const arcDeg = s.arc?.value ?? 360;
    const angle = (multiMode(arcDeg, s.arc ?? {}, a, si, sc, t, 360, arcDeg === 360) * Math.PI) / 180;
    const thick = clamp01(s.radiusThickness ?? 1);
    const r = radius * Math.sqrt((1 - thick) ** 2 + b * (1 - (1 - thick) ** 2));
    switch (s.type) {
      case 0: case 1: case 2: case 3: { // sphere, hemisphere (and their shells): the arc round Z, a hemisphere towards +Z (Unity 2022.3)
        dz = 2 * b - 1;
        if (s.type >= 2) dz = Math.abs(dz);
        const ring = Math.sqrt(1 - dz * dz);
        dx = Math.cos(angle) * ring;
        dy = Math.sin(angle) * ring;
        const radial = radius * (s.type === 1 || s.type === 3 ? 1 : Math.cbrt((1 - thick) ** 3 + c * (1 - (1 - thick) ** 3)));
        x = dx * radial; y = dy * radial; z = dz * radial;
        break;
      }
      case 4: case 7: case 8: case 9: { // cone (base, base shell, volume, volume shell)
        const slope = Math.tan(((s.angle ?? 25) * Math.PI) / 180);
        const cr = s.type === 7 || s.type === 9 ? radius : r;
        x = cr * Math.cos(angle); y = cr * Math.sin(angle);
        // (the point's fraction of the base radius: r / radius, whatever the radius, which Unity keeps at 0.0001 or more)
        const k = s.type === 7 || s.type === 9 ? 1 : Math.sqrt((1 - thick) ** 2 + b * (1 - (1 - thick) ** 2));
        let kx = k * Math.cos(angle), ky = k * Math.sin(angle);
        // a cone's Randomize Direction stays inside the cone (StartCone, 0x102645568 in the 2022.3.62f2 editor, 2026-12-26,
        // passes 0 to EmitterStoreData): the direction's base offset is lerped towards a second random point on the base
        // (angle 2π · r × the arc, radius √(1 − 0.999 r)); the other shapes, cone volumes too (StartConeVolume passes the
        // amount on), lerp towards a random direction on the whole sphere (below)
        if ((s.type === 4 || s.type === 7) && s.randomDirectionAmount) {
          const a2 = rnd(seed, id, 64) * 2 * Math.PI * (arcDeg / 360);
          const k2 = Math.sqrt(1 - 0.999 * rnd(seed, id, 65));
          kx += (k2 * Math.cos(a2) - kx) * s.randomDirectionAmount;
          ky += (k2 * Math.sin(a2) - ky) * s.randomDirectionAmount;
          coneDirection = true;
        }
        dx = kx * slope; dy = ky * slope;
        const n = Math.hypot(dx, dy, 1);
        dx /= n; dy /= n; dz = 1 / n;
        if (s.type === 8 || s.type === 9) {
          z = c * (s.length ?? 1);
          x += z * slope * k * Math.cos(angle);
          y += z * slope * k * Math.sin(angle);
        }
        break;
      }
      case 5: case 15: case 16: // box volume, shell, edge
        x = a - 0.5; y = b - 0.5; z = c - 0.5;
        if (s.type !== 5) {
          const face = Math.floor(rnd(seed, id, 23) * 3);
          const side = rnd(seed, id, 24) < 0.5 ? -0.5 : 0.5;
          if (face === 0) x = side;
          else if (face === 1) y = side;
          else z = side;
        }
        break;
      case 10: case 11: // circle, circle edge: outwards in the XY plane
        x = (s.type === 11 ? radius : r) * Math.cos(angle);
        y = (s.type === 11 ? radius : r) * Math.sin(angle);
        dx = Math.cos(angle); dy = Math.sin(angle); dz = 0;
        break;
      case 12: { // single-sided edge along X, emitting up (Unity: the object's Y direction)
        x = 2 * multiMode(radius, typeof s.radius === "object" ? s.radius : {}, a, si, sc, t, 1, false) - radius;
        dx = 0; dy = 1; dz = 0;
        break;
      }
      case 17: { // donut
        const minorAngle = b * Math.PI * 2;
        const minor = (s.donutRadius ?? 0.2) * Math.sqrt(c);
        x = (radius + minor * Math.cos(minorAngle)) * Math.cos(angle);
        y = (radius + minor * Math.cos(minorAngle)) * Math.sin(angle);
        z = minor * Math.sin(minorAngle);
        dx = Math.cos(minorAngle) * Math.cos(angle); dy = Math.cos(minorAngle) * Math.sin(angle); dz = Math.sin(minorAngle);
        break;
      }
      case 18: // rectangle in XY
        x = a - 0.5; y = b - 0.5;
        break;
      // 6, 13, 14, 19, 20: mesh / renderer / sprite shapes, from the shape's centre
    }
    // randomise direction, spherize, randomise position, in EmitterStoreData's order (0x10264ac88: the random direction's
    // lerp, then the spherize lerp towards the normalised position, then the position's random offset)
    const sph = s.sphericalDirectionAmount || 0;
    const rdir = coneDirection ? 0 : s.randomDirectionAmount || 0;
    const rpos = s.randomPositionAmount || 0;
    if (sph || rdir || rpos) {
      const uz = rnd(seed, id, 60) * 2 - 1;
      const ua = rnd(seed, id, 61) * Math.PI * 2;
      const ring = Math.sqrt(1 - uz * uz);
      const ux = ring * Math.cos(ua);
      const uy = ring * Math.sin(ua);
      if (rdir) {
        dx += (ux - dx) * rdir; dy += (uy - dy) * rdir; dz += (uz - dz) * rdir;
      }
      if (sph) {
        const l = Math.hypot(x, y, z) || 1;
        dx += (x / l - dx) * sph; dy += (y / l - dy) * sph; dz += (z / l - dz) * sph;
      }
      const l = Math.hypot(dx, dy, dz);
      if (l > 1e-9) { dx /= l; dy /= l; dz /= l; }
      if (rpos) {
        // (its own random unit vector, × the amount: EmitterStoreData draws two more and adds it unscaled otherwise)
        const pz = rnd(seed, id, 66) * 2 - 1;
        const pa = rnd(seed, id, 67) * Math.PI * 2;
        const pr = Math.sqrt(1 - pz * pz);
        x += pr * Math.cos(pa) * rpos; y += pr * Math.sin(pa) * rpos; z += pz * rpos;
      }
    }
    const m = em.shapeRot;
    const sx = x * (s.m_Scale?.x ?? 1), sy = y * (s.m_Scale?.y ?? 1), sz = z * (s.m_Scale?.z ?? 1);
    x = m[0] * sx + m[3] * sy + m[6] * sz + (s.m_Position?.x ?? 0);
    y = m[1] * sx + m[4] * sy + m[7] * sz + (s.m_Position?.y ?? 0);
    z = m[2] * sx + m[5] * sy + m[8] * sz + (s.m_Position?.z ?? 0);
    const ex = m[0] * dx + m[3] * dy + m[6] * dz;
    const ey = m[1] * dx + m[4] * dy + m[7] * dz;
    const ez = m[2] * dx + m[5] * dy + m[8] * dz;
    dx = ex; dy = ey; dz = ez;
  }
  out[0] = x; out[1] = y; out[2] = z; out[3] = dx; out[4] = dy; out[5] = dz;
}

const AXES = ["x", "y", "z"] as const;

/** a particle's size on one axis: start size × size over lifetime at normalised age n */
function particleSize(em: Emitter, id: number, phase: number, n: number, a: number): number {
  const init = em.def.InitialModule ?? {};
  const sm = em.size;
  const start = init.size3D && a ? (a === 1 ? init.startSizeY : init.startSizeZ) : init.startSize;
  let v = sample(start, phase, rnd(em.seed, id, 9 + (init.size3D ? a : 0)), 1);
  if (sm) v *= sample(sm.separateAxes && a ? sm[AXES[a]] : sm.curve, n, rnd(em.seed, id, 12 + (sm.separateAxes ? a : 0)), 1);
  return Math.max(0, v);
}

const TRAVEL = [0, 0, 0];

/**
 * Limit Velocity over Lifetime on the start velocity (the shape direction `dir[3..5]` × v0), stepped at 60 Hz as Unity's update is
 * (Time.maximumParticleDeltaTime 0.03 splits a 30 fps frame in two) and a part-step to `age`, as a displacement into `out`. Measured in Unity
 * 2022.3.62f2 (2026-12-22): each step the speed over the limit (each axis's own with Separate Axes) keeps
 * (1 − dampen)^(30 dt) of its excess, then drag takes drag · dt off the speed (not a fraction of it: a constant
 * deceleration, clamped at 0), × π (size / 2)² of the particle's largest axis with Multiply by Size, × speed² with
 * Multiply by Velocity; then the particle moves by the new velocity.
 */
function clampedTravel(em: Emitter, dir: Float64Array, v0: number, age: number, life: number, id: number, phase: number, out: number[]) {
  const cv = em.clamp!;
  const dt = 1 / 60;
  const full = Math.min(3600, Math.floor(age / dt + 1e-9));
  const rest = Math.max(0, age - full * dt);
  const keep = (1 - clamp01(cv.dampen ?? 0)) ** (30 * dt);
  const seed = em.seed;
  // the state after whole steps is a function of the particle alone: carried on from an earlier evaluation of it
  // (the frame before, as the page plays) when its start is the same and it got no further than now
  let st = em.travel.get(id);
  if (!st || st.v0 !== v0 || st.life !== life || st.x0 !== dir[3] || st.y0 !== dir[4] || st.z0 !== dir[5] || st.k > full + 1 || (st.k === full + 1 && !full)) {
    if (em.travel.size > 8192) em.travel.clear();
    st = { v0, life, x0: dir[3], y0: dir[4], z0: dir[5], k: 0, v: [dir[3] * v0, dir[4] * v0, dir[5] * v0], d: [0, 0, 0], pv: [0, 0, 0], pd: [0, 0, 0] };
    em.travel.set(id, st);
  }
  // one step back (a velocity taken 1/240 s earlier): the state kept from the step before
  const back = st.k === full + 1;
  const v = back ? st.pv : st.v;
  const d = back ? st.pd : st.d;
  const step = (k: number, h: number, kh: number, vv: number[], dd: number[]) => {
    const n = Math.min(1, (k * dt) / life);
    if (cv.separateAxis) {
      const lx = sample(cv.x, n, rnd(seed, id, 40), Infinity);
      const ly = sample(cv.y, n, rnd(seed, id, 44), Infinity);
      const lz = sample(cv.z, n, rnd(seed, id, 45), Infinity);
      if (Math.abs(vv[0]) > lx) vv[0] = Math.sign(vv[0]) * (lx + (Math.abs(vv[0]) - lx) * kh);
      if (Math.abs(vv[1]) > ly) vv[1] = Math.sign(vv[1]) * (ly + (Math.abs(vv[1]) - ly) * kh);
      if (Math.abs(vv[2]) > lz) vv[2] = Math.sign(vv[2]) * (lz + (Math.abs(vv[2]) - lz) * kh);
    } else {
      const s = Math.hypot(vv[0], vv[1], vv[2]);
      const limit = sample(cv.magnitude, n, rnd(seed, id, 40), Infinity);
      if (s > limit) {
        const f = (limit + (s - limit) * kh) / s;
        vv[0] *= f; vv[1] *= f; vv[2] *= f;
      }
    }
    let drag = sample(cv.drag, n, rnd(seed, id, 41), 0);
    if (drag > 0) {
      const s = Math.hypot(vv[0], vv[1], vv[2]);
      if (cv.multiplyDragByParticleSize !== false) {
        const size = Math.max(particleSize(em, id, phase, n, 0), em.def.InitialModule?.size3D || em.size?.separateAxes ? Math.max(particleSize(em, id, phase, n, 1), particleSize(em, id, phase, n, 2)) : 0);
        drag *= Math.PI * (size / 2) ** 2;
      }
      if (cv.multiplyDragByParticleVelocity !== false) drag *= s * s;
      const f = s > 0 ? Math.max(0, s - drag * h) / s : 0;
      vv[0] *= f; vv[1] *= f; vv[2] *= f;
    }
    dd[0] += vv[0] * h; dd[1] += vv[1] * h; dd[2] += vv[2] * h;
  };
  if (!back) {
    for (let k = st.k + 1; k <= full; k++) {
      if (k === full) for (let a = 0; a < 3; a++) { st.pv[a] = v[a]; st.pd[a] = d[a]; }
      step(k, dt, keep, v, d);
    }
    st.k = full;
  }
  out[0] = d[0]; out[1] = d[1]; out[2] = d[2];
  if (rest > 1e-9) {
    // the part-step to now, not kept
    TAIL_V[0] = v[0]; TAIL_V[1] = v[1]; TAIL_V[2] = v[2];
    step(full + rest / dt, rest, (1 - clamp01(cv.dampen ?? 0)) ** (30 * rest), TAIL_V, out);
  }
}
const TAIL_V = [0, 0, 0];
const overLife = [1, 1, 1, 1];
const VEL = [0, 0, 0];
const FORCE = [0, 0, 0];

/**
 * a system's simulation frame this frame: world up, the world → simulation map for world-space velocity (Unity axes),
 * and for a world-space system that its prefab's animation moves, the map from its simulation space when a particle
 * was born to now's (Unity axes, column-major 4 × 4; null: the same)
 */
interface SimFrame { up: number[]; velW: number[]; toNow?: (birth: number) => Float64Array | null }

/**
 * Particle (birth, id) at clock time `now`, in the system's Unity space; false when it isn't alive then.
 * Property salts follow pjsk.cleista.cc's (1 lifetime, 2 speed, 3 speed modifier, 5–7 velocity, 8 gravity,
 * 9–11 start size, 12–14 size curve, 15–17 start rotation, 18–19 rotation curve x / y, 25 start colour, 26 colour
 * curve, 27–29 sheet, 30 / 34 flips), and ours: 20–24 shape point, 32–33 bursts, 40–45 Limit Velocity, 46–48 force,
 * 60–61 random direction, 62 (unused since 2026-12-26), 63 Randomize Rotation, 64–65 a cone's in-cone direction,
 * 66–67 random position, 68 rotation curve z, 70 sub-emitter probability, 71–75 trails.
 */
function evaluate(em: Emitter, birth: number, id: number, si: number, sc: number, now: number, frame: SimFrame, p: Particle, sub: SubStart | null = null): boolean {
  const { def, seed } = em;
  const init = def.InitialModule ?? {};
  const phase = mod(birth, em.duration) / em.duration;
  const life = Math.min(60, startLifetime(init.startLifetime, phase, rnd(seed, id, 1))) * (sub?.life ?? 1);
  const age = now - birth;
  if (!(life > 0) || age < 0 || age >= life) return false;
  const norm = age / life;
  p.life = life;
  shapePoint(em, id, si, sc, birth, SHAPE);
  const speed = sample(init.startSpeed, phase, rnd(seed, id, 2));
  const vel = em.velocity;
  const r3 = rnd(seed, id, 3);
  // travel along the start direction: speed × ∫ speed modifier (Velocity over Lifetime) or × age, or as Limit Velocity leaves it
  if (em.clamp) clampedTravel(em, SHAPE, speed, age, life, id, phase, TRAVEL);
  else {
    const along = speed * (vel ? life * integral(vel.speedModifier, norm, r3, 1) : age);
    for (let a = 0; a < 3; a++) TRAVEL[a] = SHAPE[a + 3] * along;
  }
  const modifier = vel ? sample(vel.speedModifier, norm, r3, 1) : 1;
  // (gravity read at the system's time as it plays: gravityTravel)
  const g = em.gravity ? 9.81 * gravityTravel(em, birth, now, rnd(seed, id, 8)) : 0;
  // Velocity over Lifetime, in world axes when it says so (mapped into the simulation space, × the system's scale as
  // Unity 2022.3 does: a world velocity (1, 0.5, 0) moves a particle (2, 0.5, 0) a second under a scale of (2, 1, 0.5))
  if (vel) {
    for (let a = 0; a < 3; a++) VEL[a] = life * integral(vel[AXES[a]], norm, rnd(seed, id, 5 + a)) * modifier;
    if (vel.inWorldSpace) {
      const w = frame.velW, x = VEL[0], y = VEL[1], z = VEL[2];
      for (let a = 0; a < 3; a++) VEL[a] = w[a] * x + w[a + 3] * y + w[a + 6] * z;
    }
  }
  // Force over Lifetime: its acceleration integrated twice over the age (life² ∫∫ over the normalised age), world axes
  // mapped like Velocity over Lifetime's
  const force = em.force;
  if (force) {
    for (let a = 0; a < 3; a++) FORCE[a] = life * life * integral2(force[AXES[a]], norm, rnd(seed, id, 46 + a));
    if (force.inWorldSpace) {
      const w = frame.velW, x = FORCE[0], y = FORCE[1], z = FORCE[2];
      for (let a = 0; a < 3; a++) FORCE[a] = w[a] * x + w[a + 3] * y + w[a + 6] * z;
    }
  }
  const up = frame.up;
  // world-space simulation: where the particle started and its start velocity are where the emitter was at its birth
  const d = frame.toNow?.(birth);
  if (d) {
    const x = SHAPE[0] + TRAVEL[0], y = SHAPE[1] + TRAVEL[1], z = SHAPE[2] + TRAVEL[2];
    for (let a = 0; a < 3; a++) TRAVEL[a] = d[a] * x + d[a + 4] * y + d[a + 8] * z + d[a + 12] - SHAPE[a];
  }
  for (let a = 0; a < 3; a++) {
    let x = SHAPE[a] + TRAVEL[a];
    if (vel) x += VEL[a];
    if (force) x += FORCE[a];
    if (g) x -= up[a] * g;
    if (sub) x += sub.origin[a];
    p.pos[a] = x;
  }
  // size: start size × size over lifetime
  for (let a = 0; a < 3; a++) p.size[a] = particleSize(em, id, phase, norm, a) * (sub?.size != null ? Math.max(0, sub.size) : 1);
  // rotation (radians): start rotation (z, or all three) + ∫ rotation over lifetime
  const flip = init.randomizeRotationDirection && rnd(seed, id, 63) <= init.randomizeRotationDirection ? -1 : 1;
  const rm = em.rotation;
  for (let a = 0; a < 3; a++) {
    const startCurve = a === 0 ? init.startRotationX : a === 1 ? init.startRotationY : init.startRotation;
    let r = a === 2 || init.rotation3D ? flip * sample(startCurve, phase, rnd(seed, id, 15 + a)) : 0;
    // (Randomize Rotation flips the spin too: Unity 2022.3, 2026-12-22)
    if (rm && (a === 2 || rm.separateAxes)) r += flip * life * integral(a === 2 ? rm.curve : a === 0 ? rm.x : rm.y, norm, rnd(seed, id, a === 2 ? 68 : 18 + a));
    p.rot[a] = r + (sub?.rot ? sub.rot[a] : 0);
  }
  // Align to Direction: the start direction (the shape's, in the system's own space whatever the simulation space)
  // turned into Euler x and y on top of the rotation, the particle's +Z then pointing along (dx, dy, −dz) (Unity
  // 2022.3, 2026-12-22)
  if (em.shape?.alignToDirection) {
    const dx = SHAPE[3], dy = SHAPE[4], dz = SHAPE[5];
    const l = Math.hypot(dx, dy, dz) || 1;
    p.rot[0] += Math.asin(Math.max(-1, Math.min(1, -dy / l)));
    p.rot[1] += Math.atan2(dx, -dz);
  }
  // colour: start colour × colour over lifetime (× the parent's, inherited)
  colorAt(init.startColor, phase, rnd(seed, id, 25), p.color);
  if (em.color) {
    colorAt(em.color.gradient, norm, rnd(seed, id, 26), overLife);
    for (let i = 0; i < 4; i++) p.color[i] *= overLife[i];
  }
  if (sub?.color) for (let i = 0; i < 4; i++) p.color[i] *= sub.color[i];
  // texture sheet frame
  p.frame = 0;
  const uv = em.uv;
  if (uv) {
    const cols = Math.max(1, uv.tilesX ?? 1);
    const rows = Math.max(1, uv.tilesY ?? 1);
    const rowAnim = uv.animationType === 1;
    const frames = rowAnim ? cols : cols * rows;
    const start = sample(uv.startFrame, phase, rnd(seed, id, 27));
    let t: number;
    if (uv.timeMode === 1) {
      const v = Math.abs(speed * modifier);
      t = clamp01((v - (uv.speedRange?.x ?? 0)) / ((uv.speedRange?.y ?? 1) - (uv.speedRange?.x ?? 0) || 1));
    } else t = mod(norm * (uv.cycles ?? 1), 1);
    const anim = uv.timeMode === 2 ? (age * (uv.fps ?? 30)) / frames : sample(uv.frameOverTime, t, rnd(seed, id, 28));
    const row = uv.rowMode === 1 ? Math.floor(rnd(seed, id, 29) * rows) : Math.min(Math.max(uv.rowIndex ?? 0, 0), rows - 1);
    p.frame = Math.floor(mod(start + anim, 1) * frames) + (rowAnim ? row * cols : 0);
  }
  p.flipU = em.flipU > 0 && (em.flipU >= 1 || rnd(seed, id, 30) < em.flipU);
  p.flipV = em.flipV > 0 && (em.flipV >= 1 || rnd(seed, id, 34) < em.flipV);
  return true;
}

// ---------------------------------------------------------------- materials

/** the game's effect shaders that multiply in the particle / vertex colour, and the ones that read `_Color` */
// (from their GLES3 programs, 2026-12-22: not Default/Add or Default/ColorMap-Add, which read none)
const VERTEX_COLOR = /\/(Default\/(Transparent|Soft-Transparent)|Particle\/(Uber-Transparent|ColorMap-Transparent|Uber-Brightness|Mesh\/Brightness\/Add)|Brightness\/(Add|Transparent|Billboard-Transparent)|Particles\/Unlit|Particles\/(Additive(\+AlphaBlend)?|AlphaBlended)|Specular\/Transparent|Stage\/LightMap(-Cutout|-Transparent|-Emission)?|Default\/ColorMap-Mask-Distortion)$|^Mobile\/Particles\/(Multiply|Alpha Blended)$/;
// (and _Color on Specular/Transparent and CameraProp/Transparent, _BaseColor on URP Lit: their albedo, no URP light here)
const USES_COLOR = /\/(Default\/(Transparent|Soft-Transparent)|Particle\/(Uber-Transparent|ColorMap-Transparent)|Brightness\/(Transparent|Billboard-Add|Billboard-Transparent)|Particles\/Unlit|Specular\/Transparent|CameraProp\/Transparent)$|^Universal Render Pipeline\/Lit$|^Sprites\/Default$|^Sekai\/Unlit\/TextureColor$/;

/** UnityEngine.Rendering.BlendMode -> three blend factor */
const BLEND = [
  THREE.ZeroFactor, THREE.OneFactor, THREE.DstColorFactor, THREE.SrcColorFactor, THREE.OneMinusDstColorFactor,
  THREE.SrcAlphaFactor, THREE.OneMinusSrcColorFactor, THREE.DstAlphaFactor, THREE.OneMinusDstAlphaFactor,
  THREE.SrcAlphaSaturateFactor, THREE.OneMinusSrcAlphaFactor,
] as const;

const PARTICLE_VERTEX = /* glsl */ `
attribute vec3 iPos;
attribute vec3 iSize;
attribute vec3 iRot;
attribute vec4 iColor;
attribute vec4 iUv;
#ifdef PARTICLE_VELOCITY
attribute vec3 iVel;
#endif
uniform vec4 texST;
uniform vec2 sizeLimit;
uniform vec3 pivot;
uniform vec2 scaleSign;
#ifdef SPECULAR
varying vec3 vViewPos, vViewNormal;
#endif
uniform vec2 stretch;
#ifdef UBER_COLOR_MAP
uniform sampler2D colorMap;
uniform vec4 colorST;
#endif
varying vec4 vColor;
varying vec2 vUv;
varying float vWorldY;
#if defined(SMOKE) || defined(MASK_DIST)
varying vec2 vSmokeUv;
#endif
#ifdef MASK_DIST
varying vec2 vMaskUv1, vMaskUv2;
#endif
#ifdef SEKAI_FOG
uniform vec2 sekaiFogFactor;
varying float vSekaiFog;
#endif

// rotate by z, then x, then y (glTF axes)
vec3 turn(vec3 p, vec3 r) {
  vec3 c = cos(r), s = sin(r);
  p = vec3(c.z * p.x - s.z * p.y, s.z * p.x + c.z * p.y, p.z);
  p = vec3(p.x, c.x * p.y - s.x * p.z, s.x * p.y + c.x * p.z);
  return vec3(c.y * p.x + s.y * p.z, p.y, -s.y * p.x + c.y * p.z);
}

// Unity's min / max particle size: fractions of the view width at the particle's depth
float sizeFactor(vec3 center, float size) {
  float width = max(-center.z, 0.0) * 2.0 / projectionMatrix[0][0];
  float s = max(size, sizeLimit.x * width);
  if (sizeLimit.y >= 0.0) s = min(s, sizeLimit.y * width);
  return size > 1e-6 ? s / size : 0.0;
}

void main() {
  vec2 uv0 = uv;
  vec3 scale = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
  vec4 mv;
#ifdef MESH_PARTICLE
  uv0.y = 1.0 - uv0.y;
  // the mesh offset by the renderer's pivot (Unity mesh space (x, y, −z), glTF's (−x, y, −z)), sized and turned
  vec3 o = turn((position + pivot) * iSize, iRot);
  #if defined(MESH_LOCAL)
  mv = modelViewMatrix * vec4(iPos + o, 1.0);
  #else
  // the other alignments (Unity 2022.3 BakeMesh, 2026-12-22): the system's scale on the mesh's axes, then the frame's
  // rotation (view: the camera's; world: none; facing: towards the particle from the camera, the camera's up;
  // velocity: along the particle's world velocity, world up), in glTF axes
  o *= scale;
  vec3 wc = (modelMatrix * vec4(iPos, 1.0)).xyz;
    #if defined(MESH_VIEW)
  mv = viewMatrix * vec4(wc, 1.0) + vec4(-o.x, o.y, -o.z, 0.0);
    #elif defined(MESH_WORLD)
  mv = viewMatrix * vec4(wc + o, 1.0);
    #else
      #if defined(MESH_FACING)
  vec3 fz = normalize(wc - cameraPosition);
  vec3 fx = normalize(cross(vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]), fz));
      #else
  vec3 fv = mat3(modelMatrix) * iVel;
  vec3 fz = length(fv) > 1e-9 ? normalize(fv) : vec3(0.0, 0.0, 1.0);
  vec3 fx = cross(vec3(0.0, 1.0, 0.0), fz);
  fx = length(fx) > 1e-6 ? normalize(fx) : vec3(1.0, 0.0, 0.0);
      #endif
  mv = viewMatrix * vec4(wc + mat3(fx, cross(fz, fx), fz) * o, 1.0);
    #endif
  #endif
#else
  vec4 center = modelViewMatrix * vec4(iPos, 1.0);
  #if defined(HORIZONTAL) || defined(VERTICAL) || defined(STRETCH)
  vec2 corner = position.xy * iSize.xy;
  #else
  vec2 corner = (position.xy + pivot.xy) * iSize.xy;
  #endif
  float limit = sizeFactor(center.xyz, max(iSize.x, iSize.y) * scale.x);
  corner *= limit;
  #if defined(LOCAL_ALIGN)
  mv = modelViewMatrix * vec4(iPos + turn(vec3(-corner.x, corner.y, 0.0), -iRot), 1.0);
  #elif defined(WORLD_ALIGN)
  vec3 wc = (modelMatrix * vec4(iPos, 1.0)).xyz;
  mv = viewMatrix * vec4(wc + turn(vec3(-corner.x, corner.y, 0.0), -iRot) * scale.x, 1.0);
  #elif defined(HORIZONTAL) || defined(VERTICAL)
  // libunity's horizontal and vertical billboards (Unity 2022.3 BakeMesh, 2026-12-22): corners on a circle of
  // radius size / 2, turned clockwise by the rotation; the pivot moves the quad by size × (x cos(45° + θ), y sin(45° +
  // θ)) along its own axes, unturned, and z along the normal (up for a horizontal one, towards the camera for a
  // vertical one)
  float th = -iRot.z;
  vec2 hxy = mat2(cos(iRot.z), sin(iRot.z), -sin(iRot.z), cos(iRot.z)) * corner * 0.7071067811865476;
  vec3 pv = pivot * iSize.x * limit * vec3(cos(0.7853981633974483 + th), sin(0.7853981633974483 + th), 1.0);
  vec3 hw = (modelMatrix * vec4(iPos, 1.0)).xyz;
    #ifdef HORIZONTAL
  mv = viewMatrix * vec4(hw + vec3(-(hxy.x + pv.x) * scale.x, pv.z * scale.y, (hxy.y + pv.y) * scale.z), 1.0);
    #else
  // facing the camera's plane: its right and forward flattened onto the ground
  vec3 right = vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]);
  right = length(right) > 1e-6 ? normalize(right) : vec3(1.0, 0.0, 0.0);
  vec3 toCam = vec3(viewMatrix[0][2], 0.0, viewMatrix[2][2]);
  toCam = length(toCam) > 1e-6 ? normalize(toCam) : vec3(0.0, 0.0, 1.0);
  mv = viewMatrix * vec4(hw + right * (hxy.x + pv.x) * scale.x + vec3(0.0, (hxy.y + pv.y) * scale.y, 0.0) + toCam * pv.z * scale.x, 1.0);
    #endif
  #elif defined(STRETCH)
  // a stretched billboard (Unity 2022.3 BakeMesh, 2026-12-22): its head edge through the particle, its tail
  // size · lengthScale + speed · velocityScale back along the velocity (in 3D), its width size across the velocity's
  // direction on screen; u runs head → tail, v towards (m.y, −m.x) of the screen motion m. The pivot moves it by
  // x × size across and y × size · lengthScale along; rotation doesn't turn it.
  vec3 vv = (modelViewMatrix * vec4(iVel, 0.0)).xyz;
  float speed = length(vv);
  vec3 vdir = speed > 1e-9 ? vv / speed : vec3(0.0);
  vec2 m = center.xy * vv.z - vv.xy * center.z;
  m = length(m) > 1e-12 ? normalize(m) : vec2(1.0, 0.0);
  vec3 across = vec3(m.y, -m.x, 0.0);
  float sz = iSize.x * limit * scale.x;
  float len = sz * stretch.x + speed * stretch.y;
  mv = center + vec4(across * (position.y + pivot.x) * sz - vdir * (len * (position.x + 0.5) - pivot.y * sz * stretch.x), 0.0);
  #elif defined(VELOCITY_ALIGN)
  // a billboard facing along its velocity (Unity 2022.3 BakeMesh, 2026-12-22): the frame looks along the world
  // velocity with world Z as its up, the quad turned clockwise in it and scaled on its axes
  vec3 bw = (modelMatrix * vec4(iPos, 1.0)).xyz;
  vec3 bv = mat3(modelMatrix) * iVel;
  vec3 bz = length(bv) > 1e-9 ? normalize(bv) : vec3(0.0, 0.0, 1.0);
  vec3 bx = cross(vec3(0.0, 0.0, 1.0), bz);
  bx = length(bx) > 1e-6 ? normalize(bx) : vec3(1.0, 0.0, 0.0);
  vec3 bo = vec3(mat2(cos(iRot.z), sin(iRot.z), -sin(iRot.z), cos(iRot.z)) * corner, pivot.z * iSize.x) * scale;
  mv = viewMatrix * vec4(bw + mat3(bx, cross(bz, bx), bz) * vec3(-bo.x, bo.y, bo.z), 1.0);
  #else
  // the quad turned in the camera's frame by the particle's Euler angles, Unity's (x, y, −z) (a 3D start rotation or
  // Align to Direction tilts it; Unity 2022.3 BakeMesh, 2026-12-22), then into view space (Unity's camera looks along +z)
  vec3 o = turn(vec3(corner * scaleSign, 0.0), vec3(iRot.x, -iRot.y, iRot.z));
  vec2 xy = o.xy * scale.xy;
  float oz = -o.z * scale.x;
    #ifdef FACING
  // facing the camera's position rather than its plane
  vec3 f = normalize(-center.xyz);
  vec3 r = normalize(cross(vec3(0.0, 1.0, 0.0), f));
  mv = center + vec4(r * xy.x + cross(f, r) * xy.y + f * oz, 0.0);
    #else
  mv = center;
  mv.xyz += vec3(xy, oz);
    #endif
  mv.z -= pivot.z * iSize.x * scale.x;
  #endif
#endif
  gl_Position = projectionMatrix * mv;
#ifdef SPECULAR
  // Specular/Transparent's normal: a mesh particle's own, turned with it; a billboard's, facing the camera
  vViewPos = mv.xyz;
#ifdef MESH_PARTICLE
  vViewNormal = normalize(mat3(modelViewMatrix) * turn(normal, iRot));
#else
  vViewNormal = vec3(0.0, 0.0, 1.0);
#endif
#endif
  // the sheet cell (Unity uv, v up), then the material's _MainTex_ST, sampled from an unflipped texture
  vec2 su = iUv.zw + uv0 * iUv.xy;
#if defined(SMOKE) || defined(MASK_DIST)
  vSmokeUv = su;
#endif
#ifdef MASK_DIST
  // (a particle's other uv sets: none in its renderer's streams (position, normal, colour, uv), read as 0)
  vMaskUv1 = vec2(0.0);
  vMaskUv2 = vec2(0.0);
#endif
  su = su * texST.xy + texST.zw;
  vUv = vec2(su.x, 1.0 - su.y);
#ifdef UBER_COLOR_MAP
  // Particle/Uber-*'s COLORMAP: the colour from _ColorTex at the particle colour's red and green (× _ColorTex_ST)
  vec2 cm = iColor.rg * colorST.xy + colorST.zw;
  vColor = textureLod(colorMap, vec2(cm.x, 1.0 - cm.y), 0.0);
#else
  vColor = iColor;
#endif
#ifdef SOFT_FLOOR
  vWorldY = (inverse(viewMatrix) * mv).y;
#endif
#ifdef SEKAI_FOG
  // sekai fog vertex
#endif
}`;

const MESH_VERTEX = /* glsl */ `
#include <morphtarget_pars_vertex>
#ifdef MASK_DIST
#ifndef STAGE_LIT
attribute vec2 uv1;
#endif
attribute vec2 uv2;
#endif
#include <skinning_pars_vertex>
uniform vec4 texST;
#ifdef STAGE_LIT
attribute vec2 uv1;
uniform vec4 lightST;
varying vec2 vLightUv;
#endif
#ifdef SPECULAR
varying vec3 vViewPos, vViewNormal;
#endif
#ifdef UBER_COLOR_MAP
uniform sampler2D colorMap;
uniform vec4 colorST;
#endif
varying vec4 vColor;
varying vec2 vUv;
varying float vWorldY;
#if defined(SMOKE) || defined(MASK_DIST)
varying vec2 vSmokeUv;
#endif
#ifdef MASK_DIST
varying vec2 vMaskUv1, vMaskUv2;
#endif
#ifdef SEKAI_FOG
uniform vec2 sekaiFogFactor;
varying float vSekaiFog;
#endif
void main() {
  // (a SkinnedMeshRenderer's mesh on its bones, which the clip moves: three's skinning, its USE_SKINNING on a skinned mesh)
#include <morphinstance_vertex>
  vec3 transformed = position;
#include <morphtarget_vertex>
#include <skinbase_vertex>
#include <skinning_vertex>
  vec4 world = modelMatrix * vec4(transformed, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
#if defined(SMOKE) || defined(MASK_DIST)
  vSmokeUv = vec2(uv.x, 1.0 - uv.y);
#endif
#ifdef MASK_DIST
  vMaskUv1 = vec2(uv1.x, 1.0 - uv1.y);
  vMaskUv2 = vec2(uv2.x, 1.0 - uv2.y);
#endif
  vec2 su = vec2(uv.x, 1.0 - uv.y) * texST.xy + texST.zw;
  vUv = vec2(su.x, 1.0 - su.y);
#ifdef STAGE_LIT
  vec2 lu = vec2(uv1.x, 1.0 - uv1.y) * lightST.xy + lightST.zw;
  vLightUv = vec2(lu.x, 1.0 - lu.y);
#endif
#ifdef SPECULAR
  vec4 viewPos = viewMatrix * world;
  vViewPos = viewPos.xyz;
  vViewNormal = normalize(normalMatrix * normal);
#endif
#if defined(USE_COLOR_ALPHA)
  vColor = color;
#elif defined(USE_COLOR)
  vColor = vec4(color, 1.0);
#else
  vColor = vec4(1.0);
#endif
#ifdef UBER_COLOR_MAP
  vec2 cm = vColor.rg * colorST.xy + colorST.zw;
  vColor = textureLod(colorMap, vec2(cm.x, 1.0 - cm.y), 0.0);
#endif
  vWorldY = world.y;
#ifdef SEKAI_FOG
  // sekai fog vertex
#endif
}`;

/**
 * A particle trail or ribbon (Unity 2022.3 BakeTrailsMesh, 2026-12-26): two vertices per point, its width across the
 * trail in the view plane (Unity's cross(segment, camera forward)), at a join along the two segments' mean normal,
 * widened by 1 / cos of half the turn up to 3×, × the cube root of the system's scale volume (a (2, 1, 1) scale makes a
 * 0.4 trail 0.504 wide); tSide = (side ±1, width), the +1 side at v's top.
 */
const TRAIL_VERTEX = /* glsl */ `
attribute vec3 tPrev;
attribute vec3 tNext;
attribute vec2 tSide;
attribute vec2 tUv;
attribute vec4 tColor;
uniform vec4 texST;
#ifdef SPECULAR
varying vec3 vViewPos, vViewNormal;
#endif
#ifdef UBER_COLOR_MAP
uniform sampler2D colorMap;
uniform vec4 colorST;
#endif
varying vec4 vColor;
varying vec2 vUv;
varying float vWorldY;
#if defined(SMOKE) || defined(MASK_DIST)
varying vec2 vSmokeUv;
#endif
#ifdef MASK_DIST
varying vec2 vMaskUv1, vMaskUv2;
#endif
#ifdef SEKAI_FOG
uniform vec2 sekaiFogFactor;
varying float vSekaiFog;
#endif
// a segment's normal in the view plane, the segment running towards the head (view x and y are Unity's)
vec2 across(vec2 d) { return vec2(d.y, -d.x) / length(d); }
void main() {
  vec4 c = modelViewMatrix * vec4(position, 1.0);
  vec2 toHead = (modelViewMatrix * vec4(tPrev, 1.0)).xy - c.xy;
  vec2 fromTail = c.xy - (modelViewMatrix * vec4(tNext, 1.0)).xy;
  bool a = dot(toHead, toHead) > 1e-14, b = dot(fromTail, fromTail) > 1e-14;
  vec2 n1 = a ? across(toHead) : b ? across(fromTail) : vec2(0.0, 1.0);
  vec2 n2 = b ? across(fromTail) : n1;
  vec2 n = n1 + n2;
  n = dot(n, n) > 1e-12 ? normalize(n) : n1;
  float miter = 1.0 / max(dot(n, n1), 1.0 / 3.0);
  float scale = pow(abs(determinant(mat3(modelMatrix))), 1.0 / 3.0);
  vec4 mv = c + vec4(n * (tSide.x * 0.5 * tSide.y * miter * scale), 0.0, 0.0);
  gl_Position = projectionMatrix * mv;
#ifdef SPECULAR
  vViewPos = mv.xyz;
  vViewNormal = vec3(0.0, 0.0, 1.0);
#endif
  vec2 su = tUv;
#if defined(SMOKE) || defined(MASK_DIST)
  vSmokeUv = su;
#endif
#ifdef MASK_DIST
  vMaskUv1 = vec2(0.0);
  vMaskUv2 = vec2(0.0);
#endif
  su = su * texST.xy + texST.zw;
  vUv = vec2(su.x, 1.0 - su.y);
#ifdef UBER_COLOR_MAP
  vec2 cm = tColor.rg * colorST.xy + colorST.zw;
  vColor = textureLod(colorMap, vec2(cm.x, 1.0 - cm.y), 0.0);
#else
  vColor = tColor;
#endif
#ifdef SOFT_FLOOR
  vWorldY = (inverse(viewMatrix) * mv).y;
#endif
#ifdef SEKAI_FOG
  // sekai fog vertex
#endif
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D map;
uniform vec4 tint;
#ifdef STAGE_LIT
uniform sampler2D lightMap;
uniform vec3 sekaiAmbient;
uniform float sekaiLight;
varying vec2 vLightUv;
#endif
#ifdef SPECULAR
uniform vec4 specLight;
uniform float specPower;
varying vec3 vViewPos, vViewNormal;
#endif
#ifdef SEKAI_FOG
uniform vec4 sekaiFogColor;
varying float vSekaiFog;
#endif
uniform vec2 soft;
uniform float softRgb, alphaClip;
uniform float sekaiGlow, sekaiAll, sekaiBright, sekaiIntensity;
varying vec4 vColor;
varying vec2 vUv;
varying float vWorldY;
#ifdef SMOKE
uniform sampler2D subMap, colorMap;
uniform vec4 subST, colorST;
uniform vec2 moveVector;
uniform float smokeTime;
varying vec2 vSmokeUv;
#endif
#ifdef MASK_DIST
// Sekai/Live/Default/ColorMap-Mask-Distortion (shader/live's GLES3 programs, both passes): _MaskTex on uv0 pushed by
// (_MaskDistortionTex − uv) × amount, × _NoiseTex on uv2 pushed by _NoiseDistortionTex × amount, both scrolled by
// time × .05 × their speeds; × _Intensity, × the vertex colour × _MainColor. Unity uv sets, their own _STs; a texture is
// sampled at (u, 1 − v) (raw, unflipped)
uniform sampler2D maskTex, maskDistTex, noiseTex, noiseDistTex;
uniform vec4 maskST, maskDistST, noiseST, noiseDistST, maskSpeeds, maskColor;
uniform vec2 noiseSpeed;
uniform vec3 maskAmounts; // _MaskDistortionAmount, _NoiseDistortionAmount, _Intensity
uniform float maskDistIntensity, smokeTime;
varying vec2 vSmokeUv, vMaskUv1, vMaskUv2;
#ifdef DISTORTION_PASS
uniform sampler2D distortionDepth; // the scene's depth (DistortedUvBufferPass draws against the camera's depth target)
uniform vec2 distortionSize; // the distortion buffer's size in pixels
#endif
vec4 maskSample(sampler2D t, vec2 u) { return texture2D(t, vec2(u.x, 1.0 - u.y)); }
vec4 maskNoise() {
  float tt = smokeTime * 0.05;
  vec2 m = vSmokeUv * maskST.xy + maskST.zw;
  float md = maskSample(maskDistTex, tt * maskSpeeds.xy + vMaskUv1 * maskDistST.xy + maskDistST.zw).x;
  vec4 mask = maskSample(maskTex, maskAmounts.x * (vec2(md) - m) + m);
  float nd = maskSample(noiseDistTex, tt * maskSpeeds.zw + noiseDistST.zw).x; // (uv3: not in the export, 0)
  vec4 noise = maskSample(noiseTex, vec2(nd) * maskAmounts.y + tt * noiseSpeed + vMaskUv2 * noiseST.xy + noiseST.zw);
  return noise * mask;
}
#endif
void main() {
#ifdef UI_CLIP_RECT
  // Sekai/RankLive/UI/AlphaClip: alpha × (object position inside _ClipRect), a global only the UI sets, zero for an
  // effect: nothing drawn (0471's ULTRA C white cards aren't in its official video)
  discard;
#endif
#ifdef DISTORTION_PASS
  { // its DistortedUvBuffer pass, added up (One / One) in the effect distortion buffer: xy (noise × mask).x ×
    // _EffectDistortionIntensity, z the colour pass's alpha weight (Hidden/Sekai/Live/ApplyDistortion reads both)
    if (gl_FragCoord.z > texture2D(distortionDepth, gl_FragCoord.xy / distortionSize).r + 1e-5) discard;
    vec4 nm = maskNoise();
    float w = nm.w * maskAmounts.z * vColor.a * maskColor.a;
    if (softRgb < 0.5) w *= clamp(vWorldY * soft.y + soft.x, 0.0, 1.0);
    gl_FragColor = vec4(vec2(nm.x * maskDistIntensity), w * sekaiGlow * sekaiAll, 1.0);
    return;
  }
#endif
#ifdef SMOKE
  { // (a block of its own: the path below declares its own c)
  // Default/ColorMap(-Add)-Smoke (shader/live, extend_live GLES programs): _MainTex × _ColorTex × _SubTex (its uv
  // scrolled by time × _MoveVector × .05), × the vertex colour, × glow × all-light; rgb × the vertex alpha. Unset
  // slots are the shader's default white. (_ColorTex reads the second uv set; ours have one: the first.)
  vec4 c = vec4(1.0);
  #ifdef USE_MAP
  c *= texture2D(map, vUv);
  #endif
  #ifdef USE_COLOR_MAP
  vec2 cu = vSmokeUv * colorST.xy + colorST.zw;
  c *= texture2D(colorMap, vec2(cu.x, 1.0 - cu.y));
  #endif
  #ifdef USE_SUB_MAP
  vec2 sm = vSmokeUv * subST.xy + subST.zw + smokeTime * moveVector * 0.05;
  c *= texture2D(subMap, vec2(sm.x, 1.0 - sm.y));
  #endif
  c.rgb *= vColor.rgb;
  c *= sekaiGlow * sekaiAll; // alpha too, as the program does

  c.rgb *= vColor.a;
#ifdef SEKAI_FOG
  // sekai fog fragment
#endif
  if (sekaiBright > 0.5) c.rgb = vec3(0.0);
  gl_FragColor = c;
  return;
  }
#endif
  vec4 c = tint;
#ifdef PARTICLE_COLOR
  c *= vColor;
#endif
#ifdef MASK_DIST
  c *= maskNoise() * maskAmounts.z * maskColor;
#endif
#ifdef USE_MAP
  vec4 tex = texture2D(map, vUv);
  #ifdef ALPHA_CLIP
  if (tex.a < alphaClip) discard;
  #endif
  c *= tex;
#endif
#ifdef STAGE_LIT
  // the stage's lit programs (Stage/LightMap, -Cutout, …) on an effect mesh: × the lightmap, doubled, overlay-blended
  // with the ambient colour, × light × all-light (MvEnvironment's "lit"); alpha doubled
  c *= texture2D(lightMap, vLightUv);
  c.a = min(c.a * 2.0, 1.0);
  vec3 y = c.rgb * 2.0;
  c.rgb = mix(2.0 * y * sekaiAmbient, 1.0 - 2.0 * (1.0 - y) * (1.0 - sekaiAmbient), step(vec3(0.5), y)) * sekaiLight * sekaiAll;
#endif
#ifdef SPECULAR
  // Specular/Transparent: + pow(max(R · V, 0), _SpecularPower), R the main light reflected about the normal
  vec3 sn = normalize(vViewNormal), sl = normalize((viewMatrix * vec4(specLight.xyz, 0.0)).xyz), sv = normalize(-vViewPos);
  c.rgb += pow(max(dot(reflect(-sl, sn), sv), 0.0), specPower);
#endif
#ifdef PREMULT_ALL
  c *= c.a; // CameraProp/Transparent: rgba × its alpha
#endif
#ifdef SOFT_FLOOR
  // the fade near the floor: of the colour for an additive material (_BlendMode 1), else of its alpha
  float fade = clamp(vWorldY * soft.y + soft.x, 0.0, 1.0);
  if (softRgb > 0.5) c.rgb *= fade;
  else c.a *= fade;
#endif
#ifdef PREMULTIPLY
  c.rgb *= c.a;
#endif
#ifdef SEKAI_LIGHT
  c *= sekaiGlow * sekaiAll; // rgba, as the programs do
#endif
  // the fog after the light, the brightness target taking the fogged colour (as the programs do)
#ifdef SEKAI_FOG
  // sekai fog fragment
#endif
#ifdef GLOW
  // the brightness target (the bloom's source, SV_Target2): colour × sekaiIntensity (MvEnvironment's
  // brightnessScale), the others black
  if (sekaiBright > 0.5) c *= sekaiIntensity;
#else
  if (sekaiBright > 0.5) c.rgb = vec3(0.0);
#endif
#ifdef ALPHA_ZERO
  c.a = 0.0; // (Additive+AlphaBlend with its ParticleShaderSettings on Additive: the custom stream 1 zeroes the alpha)
#endif
#ifdef MULTIPLY_LERP
  // Mobile/Particles/Multiply (its program): mix(white, texture × vertex colour, their alpha), blended Zero / SrcColor;
  // nothing on the brightness target (white multiplies nothing)
  c = sekaiBright > 0.5 ? vec4(1.0) : mix(vec4(1.0), c, c.a);
#endif
  gl_FragColor = c;
}`;

type DrawKind = "billboard" | "mesh-particle" | "mesh" | "trail";

/** an effect material's animatable state (Unity's per-renderer material copy) */
/**
 * an effect material's animatable state (Unity's per-renderer material copy): the tint, _MainTex_ST, and the other
 * vectors / floats a clip sets this frame (`_SubTex_ST`, `_ColorTex_ST`, `_Soft`, `_MoveVector`; `_Intensity`, …)
 */
interface MaterialState { material: THREE.ShaderMaterial; def: MaterialDef; color: number[]; st: number[]; vectors: Record<string, number[]>; floats: Record<string, number> }

/** a material's own value of a vector, colour or texture _ST property (the identity _ST, zeros, where it has none) */
function defaultVector(def: MaterialDef, prop: string): number[] {
  if (prop.endsWith("_ST")) {
    const t = def.textures?.[prop.slice(0, -3)];
    return [...(t?.scale ?? [1, 1]), ...(t?.offset ?? [0, 0])];
  }
  const c = def.colors?.[prop];
  return c ? [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0, c[3] ?? 0] : prop === "_Soft" ? [0, 0, 0, 1] : [0, 0, 0, 0];
}

function tintOf(def: MaterialDef): number[] {
  if (!USES_COLOR.test(def.shader)) return [1, 1, 1, 1];
  const key = def.shaderProperties?._BaseColor && !def.shaderProperties?._Color ? "_BaseColor" : "_Color";
  const c = def.colors?.[key] ?? def.color ?? [1, 1, 1, 1];
  return [c[0] ?? 1, c[1] ?? 1, c[2] ?? 1, c[3] ?? 1];
}

function mainTexture(def: MaterialDef): TextureSpec | undefined {
  return def.textures?._MainTex ?? def.textures?._BaseMap;
}

/** a material's textures beside its main one: the smoke's mask and colour strip, an Uber COLORMAP's, a lit stage shader's lightmap */
interface ExtraTextures {
  sub: THREE.Texture | null; color: THREE.Texture | null; light?: THREE.Texture | null;
  /** ColorMap-Mask-Distortion's four */
  mask?: { mask: THREE.Texture | null; maskDist: THREE.Texture | null; noise: THREE.Texture | null; noiseDist: THREE.Texture | null };
}
/** the stage's lit programs, on effect meshes (Stage/LightMap: 3,157 uses in 9 MVs' effects, 2026-12-22) */
const STAGE_LIT = /\/Stage\/LightMap(-Cutout|-Transparent|-Emission)?$/;
const MASK_DISTORTION = /\/Default\/ColorMap-Mask-Distortion$/;
/** the layer of ColorMap-Mask-Distortion's distortion-pass twins: drawn only into the effect distortion buffer */
export const DISTORTION_LAYER = 30;
/** the distortion pass's scene depth and buffer size (set by MvStage before it draws the buffer) */
export const distortionUniforms = { distortionDepth: { value: null as THREE.Texture | null }, distortionSize: { value: new THREE.Vector2(1, 1) } };

/** the particle Uber shaders that switch parts of their program on the material's keywords */
const UBER = /\/Particle\/Uber-(Transparent|Brightness)$/;
/** an Uber material with COLORMAP: its vertex colour looked up in _ColorTex (the program replaces the particle colour,
 * its alpha too, with the texel: `vs_COLOR0 = textureLod(_ColorTex, in_COLOR0.xy · ST)`) */
const uberColorMapped = (def: MaterialDef) => UBER.test(def.shader ?? "") && !!def.keywords?.includes("COLORMAP");

/** the smoke shaders: three textures, the mask scrolled by `_MoveVector` (effectMaterial) */
const SMOKE = /\/Default\/ColorMap(-Add)?-Smoke$/;
/** song time for the smoke shaders' scroll (_PerformanceElapsedTime), shared by their materials */
const smokeTime = { value: 0 };

/** The game's effect shader as a gamma-space ShaderMaterial for a particle draw or an effect mesh. */
function effectMaterial(def: MaterialDef, state: RenderState | undefined, kind: DrawKind, map: THREE.Texture | null, rd?: RendererDef, vertexColors = false, smoke?: ExtraTextures, distortionPass = false): THREE.ShaderMaterial {
  const shader = def.shader ?? "";
  const defines: Record<string, string> = {};
  const maskDist = MASK_DISTORTION.test(shader) && !!smoke?.mask;
  if (maskDist) defines.MASK_DIST = "";
  if (maskDist && distortionPass) defines.DISTORTION_PASS = "";
  if (map) defines.USE_MAP = "";
  const isSmoke = SMOKE.test(shader);
  if (isSmoke) {
    defines.SMOKE = "";
    if (smoke?.sub) defines.USE_SUB_MAP = "";
    if (smoke?.color) defines.USE_COLOR_MAP = "";
  }
  // Particle/Uber-Transparent and -Brightness switch parts of their program on the material's keywords
  const keywords = def.keywords ?? [];
  const uber = UBER.test(shader);
  const colorMapped = uberColorMapped(def) && !!smoke?.color;
  if (colorMapped) defines.UBER_COLOR_MAP = "";
  if ((VERTEX_COLOR.test(shader) || isSmoke || colorMapped) && (kind !== "mesh" || vertexColors || colorMapped)) defines.PARTICLE_COLOR = "";
  // (Sekai/Particles/Additive+AlphaBlend (shader/particles) too: rgb × alpha under One / OneMinusSrcAlpha; its alpha kept
  // where the particle's custom stream uv0.z is ≤ .5: 0 without a ParticleShaderSettings or with it on AlphaBlend, 1 on
  // Additive (its UpdateMode, 0x564A834), which zeroes the alpha: the colour adds)
  if (/Particles\/Additive\+AlphaBlend$/.test(shader) && rd?.shaderMode === 0) defines.ALPHA_ZERO = "";
  if (shader === "Mobile/Particles/Multiply") defines.MULTIPLY_LERP = "";
  if (shader === "Sekai/RankLive/UI/AlphaClip") defines.UI_CLIP_RECT = "";
  // (Unity's Sprites/Default too: texture × the renderer's colour, rgb × alpha, One / OneMinusSrcAlpha; supernova's sky card)
  if (/(Brightness\/Add|Uber-Brightness|Particles\/Additive\+AlphaBlend|^Sprites\/Default)$/.test(shader)) defines.PREMULTIPLY = "";
  if (/Soft-Transparent$/.test(shader) || (uber && keywords.includes("SOFT")) || maskDist) defines.SOFT_FLOOR = "";
  if (/Uber-Opaque$/.test(shader)) defines.ALPHA_CLIP = "";
  // the stage's lit shaders on an effect mesh (their lightmap on the second uv set), Cutout's texture-alpha test
  // (mesh particles only: the billboards' and instanced quads' vertex programs have no second uv set)
  const stageLit = STAGE_LIT.test(shader) && kind === "mesh" && !!smoke?.light;
  if (stageLit) defines.STAGE_LIT = "";
  if (/\/Stage\/LightMap-Cutout$/.test(shader)) defines.ALPHA_CLIP = "";
  if (/\/Specular\/Transparent$/.test(shader)) defines.SPECULAR = "";
  if (/\/CameraProp\/Transparent$/.test(shader)) defines.PREMULT_ALL = "";
  // glow × all-light intensity, on every Sekai effect shader but the camera props' (2026-12-22, their GLES3 programs)
  if (lightKind(shader) === "glow") defines.SEKAI_LIGHT = "";
  // the brightness target (the bloom's source): the Brightness shaders, and Uber-Transparent with BRIGHTNESS
  const bright = /\/Brightness\/|Uber-Brightness$/.test(shader) || (uber && keywords.includes("BRIGHTNESS"));
  if (bright) defines.GLOW = "";
  // SekaiGlobalSettings' fog (MvEnvironment's fogKind; the particle Uber shaders' with APPLY_FOG)
  const fog = fogKind(shader, keywords);
  // what its bloom output is scaled by: × _Intensity (Uber-Transparent's BRIGHTNESS too) and/or × .5
  const bs = uber && !/Brightness$/.test(shader) ? { intensity: true, half: true } : brightnessScale(shader);
  if (fog) defines.SEKAI_FOG = "";
  const align = rd?.m_RenderAlignment ?? 0;
  if (kind === "mesh-particle") {
    defines.MESH_PARTICLE = "";
    defines[["MESH_VIEW", "MESH_WORLD", "MESH_LOCAL", "MESH_FACING", "MESH_VELOCITY"][align] ?? "MESH_VIEW"] = "";
  }
  if (kind === "billboard") {
    const mode = rd?.renderMode ?? 0;
    if (mode === 2) defines.HORIZONTAL = "";
    else if (mode === 3) defines.VERTICAL = "";
    else if (mode === 1) defines.STRETCH = "";
    else if (align === 2) defines.LOCAL_ALIGN = "";
    else if (align === 1) defines.WORLD_ALIGN = "";
    else if (align === 3) defines.FACING = "";
    else if (align === 4) defines.VELOCITY_ALIGN = "";
  }
  if (rd && needsVelocity(rd)) defines.PARTICLE_VELOCITY = "";
  const spec = mainTexture(def);
  const st = [...(spec?.scale ?? [1, 1]), ...(spec?.offset ?? [0, 0])];
  const soft = def.colors?._Soft ?? [0, 0, 0, 1];
  // the renderer's pivot (a mesh's in glTF mesh axes: Unity's (x, y, −z) with x mirrored)
  const p = rd?.m_Pivot;
  const pivot = p && kind === "mesh-particle" ? { x: -(p.x ?? 0), y: p.y ?? 0, z: -(p.z ?? 0) } : p;
  const m = new THREE.ShaderMaterial({
    name: def.name,
    defines,
    uniforms: {
      map: { value: map },
      tint: { value: new THREE.Vector4().fromArray(tintOf(def)) },
      texST: { value: new THREE.Vector4().fromArray(st) },
      soft: { value: new THREE.Vector2(soft[2] ?? 0, soft[3] ?? 1) },
      softRgb: { value: def.floats?._BlendMode === 1 ? 1 : 0 },
      alphaClip: { value: /\/Stage\/LightMap-Cutout$/.test(shader) ? def.floats?._Cutoff ?? 0.5 : def.floats?._AlphaClip ?? 0 },
      ...(stageLit
        ? {
          lightMap: { value: smoke?.light ?? null },
          lightST: { value: new THREE.Vector4(...(def.textures?._LightMapTex?.scale ?? [1, 1]), ...(def.textures?._LightMapTex?.offset ?? [0, 0])) },
          sekaiAmbient: stageLight.sekaiAmbient, sekaiLight: stageLight.sekaiLight,
        }
        : {}),
      ...(/\/Specular\/Transparent$/.test(shader) ? { specLight: toonGlobals._MainLightPosition, specPower: { value: def.floats?._SpecularPower ?? 1 } } : {}),
      sizeLimit: { value: new THREE.Vector2(rd?.m_MinParticleSize ?? 0, rd?.m_MaxParticleSize ?? -1) },
      pivot: { value: new THREE.Vector3(pivot?.x ?? 0, pivot?.y ?? 0, pivot?.z ?? 0) },
      scaleSign: { value: new THREE.Vector2(1, 1) },
      stretch: { value: new THREE.Vector2(rd?.m_LengthScale ?? 2, rd?.m_VelocityScale ?? 0) },
      sekaiGlow: stageLight.sekaiGlow,
      sekaiAll: stageLight.sekaiAll,
      sekaiBright: stageLight.sekaiBright,
      sekaiFogColor: stageLight.sekaiFogColor,
      sekaiFogFactor: stageLight.sekaiFogFactor,
      // (Uber-Transparent's BRIGHTNESS writes × _Intensity × .5, as the Brightness shaders)
      sekaiIntensity: { value: (bs.intensity ? def.floats?._Intensity ?? 1 : 1) * (bs.half ? 0.5 : 1) },
      ...(colorMapped
        ? {
          colorMap: { value: smoke?.color ?? null },
          colorST: { value: new THREE.Vector4(...(def.textures?._ColorTex?.scale ?? [1, 1]), ...(def.textures?._ColorTex?.offset ?? [0, 0])) },
        }
        : {}),
      ...(maskDist
        ? (() => {
          const st = (k: string) => new THREE.Vector4(...(def.textures?.[k]?.scale ?? [1, 1]), ...(def.textures?.[k]?.offset ?? [0, 0]));
          const v = (k: string) => def.colors?.[k] ?? [0, 0, 0, 0];
          const f = def.floats ?? {};
          return {
            maskTex: { value: smoke!.mask!.mask }, maskDistTex: { value: smoke!.mask!.maskDist },
            noiseTex: { value: smoke!.mask!.noise }, noiseDistTex: { value: smoke!.mask!.noiseDist },
            maskST: { value: st("_MaskTex") }, maskDistST: { value: st("_MaskDistortionTex") },
            noiseST: { value: st("_NoiseTex") }, noiseDistST: { value: st("_NoiseDistortionTex") },
            maskSpeeds: { value: new THREE.Vector4(v("_MaskDistortionSpeed")[0], v("_MaskDistortionSpeed")[1], v("_NoiseDistortionSpeed")[0], v("_NoiseDistortionSpeed")[1]) },
            noiseSpeed: { value: new THREE.Vector2(v("_NoiseSpeed")[0], v("_NoiseSpeed")[1]) },
            maskColor: { value: new THREE.Vector4(...(def.colors?._MainColor ?? [1, 1, 1, 1])) },
            maskAmounts: { value: new THREE.Vector3(f._MaskDistortionAmount ?? 0, f._NoiseDistortionAmount ?? 0, f._Intensity ?? 1) },
            maskDistIntensity: { value: f._EffectDistortionIntensity ?? 0 },
            smokeTime,
          };
        })()
        : {}),
      ...(isSmoke
        ? {
          subMap: { value: smoke?.sub ?? null }, colorMap: { value: smoke?.color ?? null },
          subST: { value: new THREE.Vector4(...(def.textures?._SubTex?.scale ?? [1, 1]), ...(def.textures?._SubTex?.offset ?? [0, 0])) },
          colorST: { value: new THREE.Vector4(...(def.textures?._ColorTex?.scale ?? [1, 1]), ...(def.textures?._ColorTex?.offset ?? [0, 0])) },
          moveVector: { value: new THREE.Vector2(def.colors?._MoveVector?.[0] ?? 0, def.colors?._MoveVector?.[1] ?? 0) },
          smokeTime,
        }
        : {}),
    },
    vertexShader: (kind === "mesh" ? MESH_VERTEX : kind === "trail" ? TRAIL_VERTEX : PARTICLE_VERTEX).replace("// sekai fog vertex", FOG_GLSL.vertex),
    fragmentShader: fog ? FRAGMENT.replaceAll("// sekai fog fragment", FOG_GLSL.fragment(fog, "c.rgb", "c.a")) : FRAGMENT,
    vertexColors: kind === "mesh" && vertexColors,
    toneMapped: false,
  });
  // blend, depth and culling from the renderer's resolved pass state
  const blend = state?.blend;
  const src = blend?.src !== undefined ? BLEND[blend.src] : THREE.OneFactor;
  const dst = blend?.dst !== undefined ? BLEND[blend.dst] : THREE.ZeroFactor;
  const opaque = src === THREE.OneFactor && dst === THREE.ZeroFactor;
  m.transparent = state?.transparent ?? !opaque;
  if (!opaque) {
    m.blending = THREE.CustomBlending;
    m.blendSrc = src as THREE.BlendingSrcFactor;
    m.blendDst = dst as THREE.BlendingDstFactor;
    if (blend?.srcAlpha !== undefined) m.blendSrcAlpha = BLEND[blend.srcAlpha] as THREE.BlendingSrcFactor;
    if (blend?.dstAlpha !== undefined) m.blendDstAlpha = BLEND[blend.dstAlpha] as THREE.BlendingDstFactor;
  } else m.blending = THREE.NoBlending;
  m.depthWrite = state?.depthWrite ?? opaque;
  m.depthTest = state?.depthTest !== false;
  // billboards face the camera (a local-aligned one is mirrored into glTF axes, which flips its winding)
  m.side = kind === "billboard" || kind === "trail" || state?.side === "double" ? THREE.DoubleSide : state?.side === "back" ? THREE.BackSide : THREE.FrontSide;
  m.userData.bloomScale = bs;
  if (distortionPass) {
    // the DistortedUvBuffer pass: added up in the distortion buffer (no depth attachment: the shader tests the scene's)
    m.transparent = true;
    m.blending = THREE.CustomBlending;
    m.blendSrc = THREE.OneFactor;
    m.blendDst = THREE.OneFactor;
    m.blendSrcAlpha = THREE.OneFactor;
    m.blendDstAlpha = THREE.OneFactor;
    m.depthWrite = false;
    m.depthTest = false;
  }
  return m;
}

// ---------------------------------------------------------------- instances

/**
 * A particle somewhere in a chain of sub-emitters, to evaluate at any time: its system, its birth on its own clock
 * (which starts at `offset` of the chain's top system's clock: its parent particle's birth or death), its id and
 * what it took from its parent (null for a top system's).
 */
interface Handle { draw: SystemDraw; birth: number; id: number; si: number; sc: number; offset: number; sub: SubStart | null; life: number; key: string; now: number }

/** a particle's trail points as far as worked out: the 60 Hz steps' positions (a window, `lo` on), the dropped steps */
interface TrailPath { used: number; lo: number; pos: number[]; walked: number; drops: number[]; dpos: number[] }

/** a system's trails: one strip per particle (or ribbon), rebuilt each frame */
interface TrailDraw {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** vertices the buffers hold */
  room: number;
  /** the particles with trails this frame (and, with dieWithParticles off, those dead within a trail's lifetime) */
  sources: Handle[];
  cache: Map<string, TrailPath>;
}

/** one particle system in an instance: its node and its draws */
interface SystemDraw {
  em: Emitter;
  node: THREE.Object3D;
  /** its renderer draws (none for a system that only feeds sub-emitters, or draws only trails) */
  meshes: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>[];
  trail: TrailDraw | null;
  attrs: { pos: THREE.InstancedBufferAttribute; size: THREE.InstancedBufferAttribute; rot: THREE.InstancedBufferAttribute; color: THREE.InstancedBufferAttribute; uv: THREE.InstancedBufferAttribute; vel: THREE.InstancedBufferAttribute } | null;
  /** its renderer needs the particles' velocities (stretched, velocity-aligned) */
  vel: boolean;
  /** each written particle's birth (clock time), for the renderer's age sorting */
  birth: Float64Array;
  /** room for particles: its capacity, grown for a Rate over Distance system (or one fed by one) as it needs */
  room: number;
  /** a world-space system's birth → now maps this frame (by birth clip time, 1/240 s), and the function evaluate calls */
  toNowCache: Map<number, Float64Array>;
  toNow?: (birth: number) => Float64Array | null;
  /** a local-space system's world-space trail: the map from its simulation space at a point's step to now's */
  trailToNow?: (clock: number) => Float64Array | null;
  /** a Rate over Distance parent's particle paths (cumulative distance in metres every 1/60 s of its age), by id */
  paths: Map<string, Float64Array>;
  /** simulation space → effects root, this frame */
  sim: THREE.Matrix4;
  up: number[];
  /** world → simulation space for Velocity over Lifetime in world space (Unity axes, column-major 3 × 3) */
  velW: number[];
  /** shown this frame (its node chain is active) */
  live: boolean;
  parents: { draw: SystemDraw; link: SubLink }[];
}

/** the most vertices a system's trails hold */
const MAX_TRAIL_VERTS = 1 << 18;

/** room for `need` trail vertices (two a point): a new geometry, doubling, its index three per vertex */
function growTrail(td: TrailDraw, need: number) {
  const room = Math.min(MAX_TRAIL_VERTS, Math.max(need, td.room * 2));
  if (room <= td.room) return;
  const g = new THREE.BufferGeometry();
  const old = td.mesh.geometry;
  // (what this frame has written so far comes along)
  const attr = (name: string, n: number) => {
    const a = new THREE.BufferAttribute(new Float32Array(room * n), n).setUsage(THREE.DynamicDrawUsage);
    const was = old.getAttribute(name);
    if (was) (a.array as Float32Array).set(was.array as Float32Array);
    g.setAttribute(name, a);
  };
  attr("position", 3);
  attr("tPrev", 3);
  attr("tNext", 3);
  attr("tSide", 2);
  attr("tUv", 2);
  attr("tColor", 4);
  const index = new Uint32Array(room * 3);
  if (old.index) index.set(old.index.array as Uint32Array);
  g.setIndex(new THREE.BufferAttribute(index, 1).setUsage(THREE.DynamicDrawUsage));
  g.boundingSphere = new THREE.Sphere(td.mesh.geometry.boundingSphere?.center.clone() ?? new THREE.Vector3(), 1e6);
  old.dispose();
  td.mesh.geometry = g;
  for (const c of td.mesh.children) if ((c as THREE.Mesh).isMesh) (c as THREE.Mesh).geometry = g; // (its distortion twin)
  td.room = room;
}

interface Instance {
  object: THREE.Object3D;
  authored: THREE.Matrix4;
  /** its binding's world matrix this frame */
  bind: THREE.Matrix4;
  /** this frame's song time, its entry's clip time and time scale (a past clip time's song time) */
  song: number;
  local: number;
  scale: number;
  /** each node's rest transform */
  restOf: Map<THREE.Object3D, Instance["rest"][number]>;
  nodes: Map<string, THREE.Object3D>;
  rest: { node: THREE.Object3D; p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3; visible: boolean }[];
  /** the renderers' materials, the effect meshes' and (particles) the particle systems' */
  materials: { node: string; name: string; state: MaterialState; mesh: THREE.Mesh; particles: boolean }[];
  /** its ShaderProperty components (by node) as their clips leave them this frame */
  shaderProps: Map<string, { color: number[]; intensity: number; enabled: boolean }>;
  /** each node's own meshes with morph targets (a boneless SkinnedMeshRenderer's) */
  morphs: Map<string, THREE.Mesh[]>;
  /** its LookAtAxis nodes, parents first */
  looks: { node: THREE.Object3D; axis: number }[];
  /** its camera-select nodes: the meshes under each and the kind this frame (2 both until the clip changes it) */
  selects: { id: string; meshes: THREE.Mesh[]; kind: number }[];
  /** its monitors' controls (by node): the prefab's, and the object the stage reads, which their clips change */
  monitorControls: Map<string, { base: Record<string, unknown>; live: Record<string, unknown> }>;
  systems: SystemDraw[];
}

interface Lane { prefabKey: string; entries: Entry[]; instance: Instance | null }

const Y180 = new THREE.Matrix4().makeRotationY(Math.PI);
const LIVE_EFFECT = /^(|Effect|Live Effect Track(?: \(\d+\))?)$/;
/** Sekai.CameraDecoration.Distance (m) */
const DECORATION_DISTANCE = 0.15;

export async function loadMvEffects(base: string, signal?: AbortSignal): Promise<MvEffects | null> {
  const r = await fetch(`${base}/effects.json`, { signal });
  if (r.status === 404 || r.status === 403) return null;
  if (!r.ok) throw new Error(`effects.json: HTTP ${r.status}`);
  const data = (await r.json()) as EffectsJson;
  if (data.format !== "pjsk-3d-effects/1") throw new Error(`effects.json: unknown format ${data.format}`);
  const entries = data.entries.filter((e) => !e.muted && data.prefabs[e.prefabKey ?? ""]);
  if (!entries.length) return null;

  // the geometry; its own materials and images are replaced by ours
  const loader = new GLTFLoader().setResourcePath(`${base}/`);
  loader.register((parser: GLTFParser) => {
    parser.loadTextureImage = () => Promise.resolve(null as unknown as THREE.Texture);
    return { name: "pjsk_effects_no_textures" };
  });
  const gltf = await loader.loadAsync(`${base}/${data.geometry}`);
  if (signal?.aborted) throw new DOMException("aborted", "AbortError");
  const templates = new Map<string, THREE.Object3D>();
  const meshTemplates = new Map<string, THREE.Object3D>();
  const sourceMaterials = new Set<THREE.Material>();
  gltf.scene.traverse((o) => {
    if (o.userData.stageId) templates.set(String(o.userData.stageId), o);
    if (o.userData.effectsMesh) meshTemplates.set(String(o.userData.effectsMesh), o);
    const m = (o as THREE.Mesh).material;
    for (const x of Array.isArray(m) ? m : m ? [m] : []) sourceMaterials.add(x);
  });

  // textures, raw (the game multiplies texels as stored)
  const textures = new Map<string, Promise<THREE.Texture | null>>();
  const texLoader = new THREE.TextureLoader();
  const loadTexture = (spec: TextureSpec | undefined): Promise<THREE.Texture | null> => {
    if (!spec?.uri) return Promise.resolve(null);
    // Unity's wrap modes (a quarter ring tiled 2 x 2 and mirrored is a whole ring: cir_07_rap, Lens flare_03)
    const wrapS = unityWrap(spec.sampler?.m_WrapU);
    const wrapT = unityWrap(spec.sampler?.m_WrapV);
    const key = `${spec.uri}|${wrapS}|${wrapT}|${spec.sampler?.m_FilterMode ?? 1}|${spec.mipCount ?? 0}`;
    let p = textures.get(key);
    if (!p) {
      p = texLoader.loadAsync(`${base}/${spec.uri}`).then(
        (tex) => {
          tex.flipY = false;
          tex.colorSpace = THREE.NoColorSpace;
          tex.wrapS = wrapS;
          tex.wrapT = wrapT;
          unityFiltering(tex, spec);
          return tex;
        },
        (e) => {
          console.warn("[mv] effect texture:", spec.uri, e);
          return null;
        },
      );
      textures.set(key, p);
    }
    return p;
  };
  const usedMaterials = new Set<string>();
  for (const e of entries) {
    const prefab = data.prefabs[e.prefabKey!];
    for (const s of prefab.systems ?? []) for (const m of s.renderer?.materials ?? []) if (m) usedMaterials.add(m);
  }
  for (const n of data.nodes) for (const rm of n.rendererMaterials ?? []) for (const m of rm.materials ?? []) usedMaterials.add(m);
  const texOf = new Map<string, THREE.Texture | null>();
  // the smoke shaders' mask and colour strip (and the particle Uber shaders' colour map), loaded with the main textures
  const smokeOf = new Map<string, ExtraTextures>();
  await Promise.all([
    ...[...usedMaterials].map(async (name) => texOf.set(name, await loadTexture(data.materials[name] ? mainTexture(data.materials[name]) : undefined))),
    ...[...usedMaterials].filter((n) => SMOKE.test(data.materials[n]?.shader ?? "")).map(async (name) => {
      const t = data.materials[name].textures;
      const [sub, color] = await Promise.all([loadTexture(t?._SubTex), loadTexture(t?._ColorTex)]);
      smokeOf.set(name, { sub, color });
    }),
    // the lit stage shaders' lightmaps
    ...[...usedMaterials].filter((n) => STAGE_LIT.test(data.materials[n]?.shader ?? "")).map(async (name) => {
      smokeOf.set(name, { sub: null, color: null, light: await loadTexture(data.materials[name].textures?._LightMapTex) });
    }),
    // ColorMap-Mask-Distortion's mask, noise and their distortion textures
    ...[...usedMaterials].filter((n) => MASK_DISTORTION.test(data.materials[n]?.shader ?? "")).map(async (name) => {
      const t = data.materials[name].textures;
      const [mask, maskDist, noise, noiseDist] = await Promise.all(["_MaskTex", "_MaskDistortionTex", "_NoiseTex", "_NoiseDistortionTex"].map((k) => loadTexture(t?.[k])));
      smokeOf.set(name, { sub: null, color: null, mask: { mask, maskDist, noise, noiseDist } });
    }),
    // and the particle Uber shaders' colour map (COLORMAP)
    ...[...usedMaterials].filter((n) => data.materials[n] && uberColorMapped(data.materials[n])).map(async (name) => {
      smokeOf.set(name, { sub: null, color: await loadTexture(data.materials[name].textures?._ColorTex) });
    }),
  ]);
  if (signal?.aborted) throw new DOMException("aborted", "AbortError");

  const nodeDefs = new Map(data.nodes.map((n) => [n.id, n]));
  const emitters = new Map<string, Emitter[]>();
  /** a prefab's emitters, sub-emitter links resolved by the systems' source path ids */
  const prefabEmitters = (key: string): Emitter[] => {
    let list = emitters.get(key);
    if (list) return list;
    list = (data.prefabs[key].systems ?? []).map(prepareEmitter);
    emitters.set(key, list);
    const byPath = new Map(list.map((em) => [em.def.source?.pathId, em]));
    for (const em of list) {
      const sm = em.def.unsupportedModules?.SubModule;
      if (!sm?.enabled) continue;
      for (const s of sm.subEmitters ?? []) {
        const child = byPath.get(s.emitter?.m_PathID);
        if (!child || child === em || (s.type !== 0 && s.type !== 2)) continue;
        child.isSub = true;
        em.subs.push({ child, type: s.type, inherit: s.properties ?? 0, probability: s.emitProbability ?? 1 });
      }
    }
    // a sub-emitter's particles: its own peak for every parent particle alive
    for (const child of list) {
      if (!child.isSub) continue;
      const parents = list.filter((em) => em.subs.some((l) => l.child === child));
      const total = parents.reduce((n, em) => n + Math.min(em.maxParticles, em.peak) * child.peak, 0);
      child.capacity = Math.max(0, Math.min(4096, child.maxParticles, total));
    }
    return list;
  };

  const root = new THREE.Group();
  root.name = "mv-effects";
  const ownedMaterials = new Set<THREE.Material>();
  const ownedGeometries = new Set<THREE.BufferGeometry>();
  const plane = new THREE.PlaneGeometry(1, 1);
  ownedGeometries.add(plane);

  /**
   * ColorMap-Mask-Distortion's DistortedUvBuffer pass: a twin of the draw on DISTORTION_LAYER (which no camera draws but
   * the distortion buffer's), the same geometry and uniforms, its material on and off with the colour pass's
   */
  let distortionTwins = 0;
  const addDistortionTwin = (mesh: THREE.Mesh, def: MaterialDef, state: RenderState | undefined, kind: DrawKind, rd: RendererDef | undefined, name: string, color?: THREE.ShaderMaterial) => {
    const colour = color ?? (mesh.material as THREE.ShaderMaterial);
    if (colour.defines?.MASK_DIST === undefined) return;
    const twin = effectMaterial(def, state, kind, null, rd, colour.vertexColors, smokeOf.get(name), true);
    twin.uniforms = { ...colour.uniforms, ...distortionUniforms };
    ownedMaterials.add(twin);
    colour.userData.distortionTwin = twin;
    // (the same kind of mesh: a skinned one on the same skeleton, a morphed one on the same weights)
    const skinned = mesh as THREE.SkinnedMesh;
    const t = skinned.isSkinnedMesh ? new THREE.SkinnedMesh(mesh.geometry, twin) : new THREE.Mesh(mesh.geometry, twin);
    if (skinned.isSkinnedMesh) (t as unknown as THREE.SkinnedMesh).bind(skinned.skeleton, skinned.bindMatrix);
    if (mesh.morphTargetInfluences) {
      t.morphTargetInfluences = mesh.morphTargetInfluences;
      t.morphTargetDictionary = mesh.morphTargetDictionary;
    }
    t.frustumCulled = false;
    t.layers.set(DISTORTION_LAYER);
    t.userData.distortionTwin = true; // (skipped by the walks over the instance's meshes)
    mesh.add(t);
    distortionTwins++;
  };
  const monitors: AdoptedMonitor[] = [];
  // the imageTypes the clips switch each monitor to
  const monitorModes = new Map<string, number[]>();
  for (const a of Object.values(data.animations ?? {})) {
    for (const ch of a.channels ?? []) {
      if (ch.property !== "component" || ch.target?.class !== "LiveMonitor" || ch.target.field !== "imageType") continue;
      const vs = (ch.values ?? []).filter((v): v is number => typeof v === "number").map(Math.round);
      monitorModes.set(ch.node, [...new Set([...(monitorModes.get(ch.node) ?? []), ...vs])]);
    }
  }
  const buildInstance = (prefabKey: string): Instance | null => {
    const prefab = data.prefabs[prefabKey];
    const template = templates.get(prefab.root);
    if (!template) return null;
    const object = cloneSkinned(template);
    const authored = new THREE.Matrix4().compose(object.position, object.quaternion, object.scale);
    object.matrixAutoUpdate = false;
    const monitorControls: Instance["monitorControls"] = new Map();
    const nodes = new Map<string, THREE.Object3D>();
    const rest: Instance["rest"] = [];
    const materials: Instance["materials"] = [];
    object.traverse((o) => {
      if (o.userData.distortionTwin) return;
      const id = o.userData.stageId ? String(o.userData.stageId) : null;
      if (id) {
        nodes.set(id, o);
        o.visible = nodeDefs.get(id)?.active !== false;
        rest.push({ node: o, p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone(), visible: o.visible });
      }
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      // the effect's own meshes: the renderer's slot state and our material
      const ownerId = id ?? (o.parent?.userData.stageId ? String(o.parent.userData.stageId) : "");
      const nodeDef = nodeDefs.get(ownerId);
      const renderer = nodeDef?.rendererMaterials?.find((x) => x.rendererType !== 199);
      const swap = (src: THREE.Material, index: number | null) => {
        const def = data.materials[src.name];
        if (!def) return src;
        // a LiveMonitor's screen: drawn with its texture until the stage adopts it (the camera pictures)
        if (nodeDef?.monitor && /\/Brightness\/Monitor$/.test(def.shader)) {
          let mc = monitorControls.get(ownerId);
          if (!mc) monitorControls.set(ownerId, (mc = { base: nodeDef.monitor.controls ?? {}, live: { ...(nodeDef.monitor.controls ?? {}) } }));
          monitors.push({ mesh, slot: index, def: def as unknown as AdoptedMonitor["def"], imageType: nodeDef.monitor.imageType ?? 0, controls: mc.live as AdoptedMonitor["controls"], modes: monitorModes.get(ownerId) });
        }
        const slot = renderer?.materialSlots?.find((x) => x.material === src.name);
        const m = effectMaterial(def, slot?.renderState, "mesh", texOf.get(src.name) ?? null, undefined, !!mesh.geometry.getAttribute("color"), smokeOf.get(src.name));
        ownedMaterials.add(m);
        if (!Array.isArray(mesh.material)) addDistortionTwin(mesh, def, slot?.renderState, "mesh", undefined, src.name, m);
        materials.push({ node: ownerId, name: src.name, mesh, particles: false, state: { material: m, def, color: tintOf(def), st: [...(m.uniforms.texST.value as THREE.Vector4).toArray()], vectors: {}, floats: {} } });
        mesh.renderOrder = (slot?.renderQueue ?? def.renderQueue ?? 3000) + (renderer?.sorting?.m_SortingOrder ?? 0) / 65536;
        if (nodeDef?.rendererEnabled === false) m.visible = false;
        return m;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m, i) => swap(m, i)) : swap(mesh.material, null);
      mesh.frustumCulled = false;
    });
    // the particle systems: one instanced draw per renderer mesh
    const systems: SystemDraw[] = [];
    const ems = prefabEmitters(prefabKey);
    for (const em of ems) {
      const def = em.def;
      const node = nodes.get(def.node);
      if (!node || !on(def.EmissionModule)) continue;
      const rd = def.renderer ?? {};
      // (its particles draw with the first slot; the second is the trails'. Exports before 2026-12-19 lack the slots)
      const first = rd.materialSlots ? rd.materialSlots.find((x) => x.index === 0)?.material ?? null : rd.materials?.find((m) => m) ?? null;
      const drawn = rd.enabled !== false && rd.renderMode !== 5 && em.capacity > 0 && !!first;
      const feeds = em.subs.length > 0;
      // (the trails draw with the renderer's second material, whatever its render mode: 29 trail-only systems have None)
      const trailMat = em.trail && rd.enabled !== false && em.capacity > 0 && rd.trailMaterial && data.materials[rd.trailMaterial] ? rd.trailMaterial : null;
      if (!drawn && !feeds && !trailMat) continue;
      const sd: SystemDraw = {
        em, node, meshes: [], trail: null, attrs: null, vel: needsVelocity(rd), birth: new Float64Array(drawn ? em.capacity : 0), room: em.capacity,
        toNowCache: new Map(), paths: new Map(),
        sim: new THREE.Matrix4(), up: [0, 1, 0], velW: [1, 0, 0, 0, 1, 0, 0, 0, 1], live: false, parents: [],
      };
      if (drawn) {
        const cap = em.capacity;
        const attr = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(cap * n), n).setUsage(THREE.DynamicDrawUsage);
        sd.attrs = { pos: attr(3), size: attr(3), rot: attr(3), color: attr(4), uv: attr(4), vel: attr(sd.vel ? 3 : 1) };
        const sources: { geometry: THREE.BufferGeometry; material: string | null }[] = [];
        if (rd.renderMode === 4) {
          meshTemplates.get(rd.mesh ?? "")?.traverse((o) => {
            const m = o as THREE.Mesh;
            if (m.isMesh) sources.push({ geometry: m.geometry, material: (Array.isArray(m.material) ? m.material[0] : m.material)?.name || null });
          });
        } else sources.push({ geometry: plane, material: null });
        for (const src of sources) {
          const matName = (src.material && data.materials[src.material] ? src.material : null) ?? first;
          const mdef = matName ? data.materials[matName] : undefined;
          if (!matName || !mdef) continue;
          const slot = rd.materialSlots?.find((x) => x.material === matName) ?? rd.materialSlots?.[0];
          const geometry = new THREE.InstancedBufferGeometry();
          geometry.index = src.geometry.index;
          geometry.setAttribute("position", src.geometry.getAttribute("position"));
          geometry.setAttribute("uv", src.geometry.getAttribute("uv") ?? new THREE.BufferAttribute(new Float32Array(src.geometry.getAttribute("position").count * 2), 2));
          const normal = src.geometry.getAttribute("normal");
          if (normal) geometry.setAttribute("normal", normal); // (Specular/Transparent's mesh particles light by it)
          geometry.setAttribute("iPos", sd.attrs.pos);
          geometry.setAttribute("iSize", sd.attrs.size);
          geometry.setAttribute("iRot", sd.attrs.rot);
          geometry.setAttribute("iColor", sd.attrs.color);
          geometry.setAttribute("iUv", sd.attrs.uv);
          if (sd.vel) geometry.setAttribute("iVel", sd.attrs.vel);
          geometry.instanceCount = 0;
          geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
          ownedGeometries.add(geometry);
          const material = effectMaterial(mdef, slot?.renderState, rd.renderMode === 4 ? "mesh-particle" : "billboard", texOf.get(matName) ?? null, rd, false, smokeOf.get(matName));
          ownedMaterials.add(material);
          const mesh = new THREE.Mesh(geometry, material);
          mesh.name = `mv-particles ${def.name ?? def.id}`;
          mesh.frustumCulled = false;
          mesh.matrixAutoUpdate = false;
          mesh.renderOrder = (slot?.renderQueue ?? mdef.renderQueue ?? 3000) + (rd.m_SortingOrder ?? 0) / 65536;
          root.add(mesh);
          sd.meshes.push(mesh);
          addDistortionTwin(mesh, mdef, slot?.renderState, rd.renderMode === 4 ? "mesh-particle" : "billboard", rd, matName);
          // (its clips' channels on the ParticleSystemRenderer: renderer 199)
          materials.push({ node: def.node, name: matName, mesh, particles: true, state: { material, def: mdef, color: tintOf(mdef), st: [...(material.uniforms.texST.value as THREE.Vector4).toArray()], vectors: {}, floats: {} } });
        }
      }
      if (trailMat) {
        const mdef = data.materials[trailMat];
        const slot = rd.materialSlots?.find((x) => x.index === 1);
        const material = effectMaterial(mdef, slot?.renderState, "trail", texOf.get(trailMat) ?? null, undefined, false, smokeOf.get(trailMat));
        ownedMaterials.add(material);
        const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
        mesh.name = `mv-trails ${def.name ?? def.id}`;
        mesh.frustumCulled = false;
        mesh.matrixAutoUpdate = false;
        mesh.visible = false;
        // (under the particles of the same renderer: not measured, the head reads as on top)
        mesh.renderOrder = (slot?.renderQueue ?? mdef.renderQueue ?? 3000) + (rd.m_SortingOrder ?? 0) / 65536 - 1e-7;
        root.add(mesh);
        sd.trail = { mesh, room: 0, sources: [], cache: new Map() };
        growTrail(sd.trail, 512);
        addDistortionTwin(mesh, mdef, slot?.renderState, "trail", undefined, trailMat);
        // (the renderer's clip channels and m_Enabled reach its trails too)
        materials.push({ node: def.node, name: trailMat, mesh, particles: true, state: { material, def: mdef, color: tintOf(mdef), st: [...(material.uniforms.texST.value as THREE.Vector4).toArray()], vectors: {}, floats: {} } });
      }
      systems.push(sd);
    }
    for (const sd of systems) {
      for (const link of sd.em.subs) {
        const child = systems.find((x) => x.em === link.child);
        if (child) child.parents.push({ draw: sd, link });
      }
    }
    root.add(object);
    const shaderProps: Instance["shaderProps"] = new Map();
    const morphs: Instance["morphs"] = new Map();
    for (const [id, node] of nodes) {
      const sp = nodeDefs.get(id)?.shaderProperty;
      if (sp) shaderProps.set(id, { color: [...(sp.color ?? [1, 1, 1, 1])], intensity: sp.intensity ?? 1, enabled: sp.enabled !== false });
      const own = morphMeshes(node);
      if (own.length) morphs.set(id, own);
    }
    const depth = (n: THREE.Object3D) => { let k = 0; for (let q = n.parent; q; q = q.parent) k++; return k; };
    const looks = [...nodes].filter(([id]) => { const l = nodeDefs.get(id)?.lookAt; return l && l.enabled !== false; })
      .map(([id, node]) => ({ node, axis: nodeDefs.get(id)!.lookAt!.axis ?? 0 })).sort((a, b) => depth(a.node) - depth(b.node));
    const selects = [...nodes].filter(([id]) => nodeDefs.get(id)?.cameraSelect).sort((a, b) => depth(a[1]) - depth(b[1])).map(([id, node]) => {
      const meshes: THREE.Mesh[] = [];
      node.traverse((o) => (o as THREE.Mesh).isMesh && meshes.push(o as THREE.Mesh));
      // (and its subtree's particle draws, which sit under the effects root: Unity's SetLayer takes the whole subtree)
      const under = new Set<THREE.Object3D>();
      node.traverse((o) => under.add(o));
      for (const sd of systems) if (under.has(sd.node)) meshes.push(...sd.meshes, ...(sd.trail ? [sd.trail.mesh] : []));
      return { id, meshes, kind: 2 };
    });
    return { object, authored, bind: new THREE.Matrix4(), song: 0, local: 0, scale: 1, restOf: new Map(rest.map((r) => [r.node, r])), nodes, rest, materials, systems, shaderProps, monitorControls, morphs, looks, selects };
  };

  // clips of a prefab that never overlap share an instance
  const lanes: Lane[] = [];
  for (const e of [...entries].sort((a, b) => (a.start ?? 0) - (b.start ?? 0))) {
    const [from] = entrySpan(e);
    const lane = lanes.find((l) => l.prefabKey === e.prefabKey && l.entries.every((x) => entrySpan(x)[1] <= from));
    if (lane) lane.entries.push(e);
    else lanes.push({ prefabKey: e.prefabKey!, entries: [e], instance: null });
  }
  for (const lane of lanes) lane.instance = buildInstance(lane.prefabKey);
  // the GLB's materials we replaced (any we couldn't stay, and are freed with the rest)
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    for (const x of Array.isArray(m) ? m : m ? [m] : []) if (sourceMaterials.delete(x)) ownedMaterials.add(x);
  });
  for (const m of sourceMaterials) m.dispose();

  // ---------------------------------------------------------------- per frame

  const births = new Births();
  const subBirths = new Births();
  const particle = newParticle();
  const parentState = newParticle();
  const velScratch = newParticle();
  let sortKeys = new Float64Array(64);
  const rootInv = new THREE.Matrix4();
  const parentWorld = new THREE.Matrix4();
  const m4 = new THREE.Matrix4();
  const m3 = new THREE.Matrix3();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  const sgn = new THREE.Vector3();
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const qA = new THREE.Quaternion();
  const qB = new THREE.Quaternion();
  const viewFromSim = new THREE.Matrix4();
  const simFromView = new THREE.Matrix4();

  /** where an entry's prefab goes: its binding's world matrix (null: not there now) */
  const bindingMatrix = (e: Entry, camera: THREE.PerspectiveCamera, resolve?: (b: string, n: string) => THREE.Object3D | null): THREE.Matrix4 | null => {
    const binding = e.binding ?? "";
    const name = e.parentNodeName ?? "";
    if (LIVE_EFFECT.test(binding) && !name) return parentWorld.identity();
    if (binding === "MainCamera" || binding.startsWith("SubCamera")) {
      // (the sub camera's rig: the host's posed sub camera, none without one)
      const cam = binding === "MainCamera" ? camera : resolve?.(binding, name) ?? null;
      if (!cam) return null;
      // Unity's camera looks along its +Z; three's along −Z
      cam.updateMatrixWorld();
      parentWorld.copy(cam.matrixWorld).multiply(Y180);
      if (name === "CameraDecoration") {
        // Sekai.CameraDecoration: 0.15 m ahead of the lens, scaled by 0.15 · tan(vfov / 2)
        // of the FOV at 16:9, as MvEnvironment's decoration (CameraDecoration.LateUpdate undoes the narrow-screen widening)
        const v = (camera.fov * Math.PI) / 180;
        const fov16x9 = camera.aspect >= 16 / 9 ? v : 2 * Math.atan((Math.tan(v / 2) * camera.aspect) / (16 / 9));
        const k = DECORATION_DISTANCE * Math.tan(fov16x9 / 2);
        parentWorld.multiply(m4.makeTranslation(0, 0, DECORATION_DISTANCE)).multiply(m4.makeScale(k, k, k));
      }
      return parentWorld;
    }
    const node = resolve?.(binding, name) ?? null;
    if (!node) return null;
    for (let n: THREE.Object3D | null = node; n; n = n.parent) if (!n.visible) return null;
    node.updateWorldMatrix(true, false);
    return parentWorld.copy(node.matrixWorld);
  };

  /** the entry's animation at clip time `local`: node transforms, activity, material channels */
  const animate = (inst: Instance, e: Entry, local: number) => {
    for (const r of inst.rest) {
      r.node.position.copy(r.p);
      r.node.quaternion.copy(r.q);
      r.node.scale.copy(r.s);
      r.node.visible = r.visible;
    }
    for (const m of inst.materials) {
      m.state.color = tintOf(m.state.def);
      const spec = mainTexture(m.state.def);
      m.state.st = [...(spec?.scale ?? [1, 1]), ...(spec?.offset ?? [0, 0])];
      m.state.vectors = {};
      m.state.floats = {};
      if (!m.particles) m.state.material.visible = nodeDefs.get(m.node)?.rendererEnabled !== false;
      else m.state.material.visible = true;
    }
    const anim = e.animation ? data.animations[e.animation] : undefined;
    const fps = anim?.fps ?? 30;
    const time = anim?.loop && (anim.duration ?? 0) > 0 ? mod(local, anim.duration!) : local;
    // the components' fields at the prefab's values, then as the clip sets them (ShaderProperty, LiveMonitor)
    for (const [id, sp] of inst.shaderProps) {
      const d = nodeDefs.get(id)!.shaderProperty!;
      for (let k = 0; k < 4; k++) sp.color[k] = d.color?.[k] ?? 1;
      sp.intensity = d.intensity ?? 1;
      sp.enabled = d.enabled !== false;
    }
    for (const mc of inst.monitorControls.values()) {
      for (const k of Object.keys(mc.live)) delete mc.live[k];
      Object.assign(mc.live, structuredClone(mc.base));
    }
    // blend shape weights: the renderer's, then the clip's (a boneless SkinnedMeshRenderer's mesh, its morph targets)
    for (const [id, own] of inst.morphs) {
      const w = nodeDefs.get(id)?.morphWeights ?? [];
      for (const m of own) m.morphTargetInfluences!.forEach((_, k) => (m.morphTargetInfluences![k] = w[k] ?? 0));
    }
    // EffectDrawCameraSelectController.Update (0x56A9A18): the layer follows _displayCameraLayerKind only once it has
    // differed from its value at Start; until then the instance's own LiveMV layer (both cameras)
    for (const sel of inst.selects) {
      const start = nodeDefs.get(sel.id)!.cameraSelect!.kind ?? 2;
      sel.kind = 2;
      const ch = anim?.channels?.find((c) => c.node === sel.id && c.property === "component" && c.target?.field === "_displayCameraLayerKind");
      const values = ch?.values as number[] | undefined;
      if (!values?.length) continue;
      const f = Math.min(values.length - 1, Math.max(0, Math.floor(time * fps + 1e-4)));
      const first = (ch as Channel & { firstChange?: number }).firstChange ??= ((i) => (i < 0 ? Infinity : i))(values.findIndex((v) => Math.round(v) !== start));
      if (f >= first) sel.kind = Math.round(values[f]);
    }
    // BrightnessMaterial.Update (0x56BCF78): its renderer's _Intensity and _MainTex_ST (a property block; the clip's own
    // material channels go after)
    for (const m of inst.materials) {
      const bm = nodeDefs.get(m.node)?.brightnessMaterial;
      if (!bm) continue;
      m.state.floats._Intensity = bm.intensity ?? 1;
      if (bm.mainTexST) m.state.st = [...bm.mainTexST];
    }
    for (const ch of anim?.channels ?? []) {
      if (ch.property === "morph" && ch.target?.index !== undefined) {
        const v = materialChannel(ch, time, fps);
        if (v !== undefined) for (const m of inst.morphs.get(ch.node) ?? []) m.morphTargetInfluences![ch.target.index] = v;
        continue;
      }
      if (ch.property !== "component" || !ch.target?.field) continue;
      const v = materialChannel(ch, time, fps);
      if (v === undefined) continue;
      const path = ch.target.field.split(".");
      if (ch.target.class === "ShaderProperty") {
        const sp = inst.shaderProps.get(ch.node);
        if (!sp) continue;
        if (path[0] === "intensity") sp.intensity = v;
        else if (path[0] === "m_Enabled") sp.enabled = v > 0.5;
        else if (path[0] === "color" && "rgba".includes(path[1])) sp.color["rgba".indexOf(path[1])] = v;
      } else if (ch.target.class === "LiveMonitor") {
        const live = inst.monitorControls.get(ch.node)?.live;
        if (live) setPath(live, path, v);
      }
    }
    // ShaderProperty.OnUpdate (0x56194AC), while enabled: its renderer's materials' _Color = color × intensity (a
    // clip's own _Color, written through the renderer's property block, wins after)
    for (const [id, sp] of inst.shaderProps) {
      if (!sp.enabled) continue;
      for (const m of inst.materials) if (m.node === id && USES_COLOR.test(m.state.def.shader)) for (let k = 0; k < 4; k++) m.state.color[k] = sp.color[k] * sp.intensity;
    }
    if (anim?.channels?.length) {
      for (const ch of anim.channels) {
        const node = inst.nodes.get(ch.node);
        if (ch.property === "material") {
          const v = materialChannel(ch, time, fps);
          if (v === undefined) continue;
          const prop = ch.target?.property ?? "";
          const comp = ch.target?.component ?? "";
          for (const m of inst.materials) {
            if (m.node !== ch.node || m.particles !== (ch.renderer === 199) || (ch.target?.materialName && m.name !== ch.target.materialName)) continue;
            if (prop === "_Color" || prop === "_BaseColor") {
              const i = "rgba".indexOf(comp);
              if (i >= 0 && USES_COLOR.test(m.state.def.shader)) m.state.color[i] = v;
            } else if (prop === "_MainTex_ST" || prop === "_BaseMap_ST") {
              const i = "xyzw".indexOf(comp);
              if (i >= 0) m.state.st[i] = v;
            } else if (!comp) m.state.floats[prop] = v;
            else {
              // another vector, colour or _ST: from the material's own value
              const vec = (m.state.vectors[prop] ??= defaultVector(m.state.def, prop));
              const i = (prop.endsWith("Color") ? "rgba" : "xyzw").indexOf(comp);
              if (i >= 0) vec[i] = v;
            }
          }
          continue;
        }
        const values = ch.values;
        if (!node || !values?.length) continue;
        if (ch.property === "position" || ch.property === "scale") {
          const { i, j, w } = sampleSpan(values.length, time, fps);
          const a = values[i] as number[];
          const b = values[j] as number[];
          (ch.property === "position" ? node.position : node.scale).set(a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w);
        } else if (ch.property === "quaternion") {
          const { i, j, w } = sampleSpan(values.length, time, fps);
          node.quaternion.copy(qA.fromArray(values[i] as number[]).slerp(qB.fromArray(values[j] as number[]), w));
        } else if (ch.property === "m_IsActive" || ch.property === "m_Enabled") {
          const active = !!values[Math.min(Math.max(Math.floor(time * fps + 1e-4), 0), values.length - 1)];
          if (ch.property === "m_IsActive") node.visible = active;
          else for (const m of inst.materials) if (m.node === ch.node && m.particles === (ch.renderer === 199)) m.state.material.visible = active;
        }
      }
    }
    // its autoDisableRenderer after the clip (OnUpdate runs after the animation): the renderer on only while alpha ×
    // intensity is above AUTO_DISABLE_ALPHA, whatever the clip's m_Enabled says
    for (const [id, sp] of inst.shaderProps) {
      if (!sp.enabled || !nodeDefs.get(id)!.shaderProperty!.autoDisableRenderer || sp.color[3] * sp.intensity > AUTO_DISABLE_ALPHA) continue;
      for (const m of inst.materials) if (m.node === id) m.state.material.visible = false;
    }
    for (const m of inst.materials) {
      // (UI AlphaClip draws nothing in an effect, whatever its clip says: skip the draw)
      if (m.state.material.defines?.UI_CLIP_RECT !== undefined) m.state.material.visible = false;
      // (a monitor the stage adopted draws its own material: it follows this one's on / off)
      const drawn = Array.isArray(m.mesh.material) ? null : m.mesh.material;
      if (drawn && drawn !== m.state.material) drawn.visible = m.state.material.visible;
      const twin = m.state.material.userData.distortionTwin as THREE.Material | undefined;
      if (twin) twin.visible = m.state.material.visible;
      const u = m.state.material.uniforms;
      (u.tint.value as THREE.Vector4).fromArray(m.state.color);
      (u.texST.value as THREE.Vector4).fromArray(m.state.st);
      // the other channels, each back at the material's value when no clip sets it
      const def = m.state.def, vec = m.state.vectors, fl = m.state.floats;
      if (u.subST) (u.subST.value as THREE.Vector4).fromArray(vec._SubTex_ST ?? defaultVector(def, "_SubTex_ST"));
      if (u.colorST) (u.colorST.value as THREE.Vector4).fromArray(vec._ColorTex_ST ?? defaultVector(def, "_ColorTex_ST"));
      if (u.moveVector) {
        const mv = vec._MoveVector ?? defaultVector(def, "_MoveVector");
        (u.moveVector.value as THREE.Vector2).set(mv[0], mv[1]);
      }
      const soft = vec._Soft ?? defaultVector(def, "_Soft");
      (u.soft.value as THREE.Vector2).set(soft[2] ?? 0, soft[3] ?? 1);
      const clip = /\/Stage\/LightMap-Cutout$/.test(def.shader) ? "_Cutoff" : "_AlphaClip";
      u.alphaClip.value = fl[clip] ?? def.floats?.[clip] ?? (clip === "_Cutoff" ? 0.5 : 0);
      const bs = m.state.material.userData.bloomScale as { intensity: boolean; half: boolean } | undefined;
      if (bs?.intensity) u.sekaiIntensity.value = (fl._Intensity ?? def.floats?._Intensity ?? 1) * (bs.half ? 0.5 : 1);
      if (u.maskAmounts) {
        // ColorMap-Mask-Distortion's own channels (no clip animates them in 7.2.0, 2026-12-24)
        const num = (k: string, d: number) => fl[k] ?? def.floats?.[k] ?? d;
        (u.maskAmounts.value as THREE.Vector3).set(num("_MaskDistortionAmount", 0), num("_NoiseDistortionAmount", 0), num("_Intensity", 1));
        u.maskDistIntensity.value = num("_EffectDistortionIntensity", 0);
        (u.maskColor.value as THREE.Vector4).fromArray(vec._MainColor ?? def.colors?._MainColor ?? [1, 1, 1, 1]);
      }
    }
  };

  /**
   * A system's simulation space: its node, with the scale its scaling mode keeps (Hierarchy: all of it;
   * Local: its own; Shape: none, the shape is scaled instead).
   */
  const simulationMatrix = (sd: SystemDraw, out: THREE.Matrix4) => simFromWorld(sd, sd.node.matrixWorld, sd.node.scale, out);

  const simFromWorld = (sd: SystemDraw, world: THREE.Matrix4, own: THREE.Vector3, out: THREE.Matrix4) => {
    const mode = sd.em.def.simulation?.scalingMode ?? sd.em.def.scalingMode ?? 0;
    if (mode !== 1 && mode !== 2) return out.copy(world);
    m4.copy(world);
    if (own.x * own.y * own.z < 0) m4.scale(sgn.set(Math.sign(own.x) || 1, Math.sign(own.y) || 1, Math.sign(own.z) || 1));
    m4.decompose(pos, quat, scl);
    return out.compose(pos, quat, mode === 2 ? scl.set(1, 1, 1) : own);
  };

  // ---------------------------------------------------------------- the emitter's past (world space, Rate over Distance)

  /** an animation's transform channels by node */
  const animNodes = new Map<string, Map<string, Channel[]>>();
  const channelsOf = (id: string) => {
    let m = animNodes.get(id);
    if (!m) {
      m = new Map();
      for (const ch of data.animations[id]?.channels ?? []) {
        if (ch.property !== "position" && ch.property !== "quaternion" && ch.property !== "scale") continue;
        if (!m.has(ch.node)) m.set(ch.node, []);
        m.get(ch.node)!.push(ch);
      }
      animNodes.set(id, m);
    }
    return m;
  };
  /** the nodes from a system's node up to its prefab's root, root first */
  const chainOf = (inst: Instance, node: THREE.Object3D) => {
    const out: THREE.Object3D[] = [];
    for (let n: THREE.Object3D | null = node; n; n = n.parent) {
      out.unshift(n);
      if (n === inst.object) break;
    }
    return out;
  };
  const moving = new Map<string, boolean>();
  /** whether the entry's animation moves the system's node or any node above it (cached per entry and node) */
  const chainMoves = (inst: Instance, e: Entry, node: THREE.Object3D) => {
    const key = `${e.id}|${node.id}`;
    let v = moving.get(key);
    if (v === undefined) {
      const byNode = e.animation ? channelsOf(e.animation) : null;
      v = !!byNode && chainOf(inst, node).some((n) => byNode.get(String(n.userData.stageId))?.some((ch) => (ch.values?.length ?? 0) > 1));
      moving.set(key, v);
    }
    return v;
  };
  const pastP = new THREE.Vector3();
  const pastQ = new THREE.Quaternion();
  const pastS = new THREE.Vector3();
  const pastM = new THREE.Matrix4();
  const pastW = new THREE.Matrix4();
  /** this frame's past bindings (update's `past`) and the camera drawn with */
  let pastNow: PastBindings | undefined;
  let cameraNow: THREE.PerspectiveCamera | null = null;
  /** whether an entry's binding can move (a dancer, a camera, a stage node a track moves), so its past pose counts */
  const movesOf = new Map<string, boolean>();
  const bindingMoves = (e: Entry) => {
    if (!pastNow || (LIVE_EFFECT.test(e.binding ?? "") && !e.parentNodeName)) return false;
    let v = movesOf.get(e.id);
    if (v === undefined) movesOf.set(e.id, (v = pastNow.moves(e.binding ?? "", e.parentNodeName ?? "")));
    return v;
  };
  /** the bindings' past world matrices this frame, by entry and 1/240 s of song time (shared by the entry's systems) */
  const pastBinds = new Map<string, THREE.Matrix4 | null>();
  /** the entry's binding at clip time `local` (its song time from this frame's): where it was then, else as now */
  const bindAt = (inst: Instance, e: Entry, local: number, out: THREE.Matrix4) => {
    if (!bindingMoves(e) || Math.abs(local - inst.local) < 1e-9) return out.copy(inst.bind);
    const song = Math.round((inst.song - (inst.local - local) / (inst.scale || 1)) * 240);
    const key = `${e.id}|${song}`;
    let m = pastBinds.get(key);
    if (m === undefined) {
      const at = song / 240;
      // (the MV camera then only where it's what places the entry: MainCamera, a camera decoration's size)
      const cam = e.binding === "MainCamera" || e.parentNodeName === "CameraDecoration" ? pastNow!.camera(at) : null;
      const found = bindingMatrix(e, cam ?? cameraNow!, (b, n) => pastNow!.resolve(b, n, at));
      m = found ? found.clone() : null;
      pastBinds.set(key, m);
    }
    return out.copy(m ?? inst.bind);
  };
  /**
   * A system's simulation space at clip time `local` of the entry (its prefab's animation then, its binding then),
   * as the animate pass would have left it.
   */
  const simAt = (inst: Instance, e: Entry, sd: SystemDraw, local: number, out: THREE.Matrix4) => {
    const anim = e.animation ? data.animations[e.animation] : undefined;
    const byNode = e.animation ? channelsOf(e.animation) : null;
    const fps = anim?.fps ?? 30;
    const time = anim?.loop && (anim.duration ?? 0) > 0 ? mod(local, anim.duration!) : local;
    bindAt(inst, e, local, pastW);
    for (const n of chainOf(inst, sd.node)) {
      const rest = inst.restOf.get(n);
      pastP.copy(rest?.p ?? n.position);
      pastQ.copy(rest?.q ?? n.quaternion);
      pastS.copy(rest?.s ?? n.scale);
      for (const ch of byNode?.get(String(n.userData.stageId)) ?? []) {
        const values = ch.values;
        if (!values?.length) continue;
        const { i, j, w } = sampleSpan(values.length, time, fps);
        const a = values[i] as number[];
        const b = values[j] as number[];
        if (ch.property === "quaternion") pastQ.copy(qA.fromArray(a).slerp(qB.fromArray(b), w));
        else (ch.property === "position" ? pastP : pastS).set(a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w);
      }
      pastW.multiply(pastM.compose(pastP, pastQ, pastS));
    }
    return simFromWorld(sd, pastW, pastS, out);
  };
  const simNowInv = new THREE.Matrix4();
  const simThen = new THREE.Matrix4();
  /** a particle clock time as the entry's clip time (before the clip, its start) */
  const clipTimeOf = (em: Emitter, clock: number, local: number) =>
    Math.min(local, Math.max(0, em.speed > 0 ? (clock - em.prewarm) / em.speed + em.delay : local));
  /**
   * A world-space system's birth → now map (Unity axes): Unity keeps a world-space particle where it was born, so
   * where the emitter has moved since (its prefab's animation, its binding: a dancer's bone, a camera, a stage node, at
   * their past poses from `past`), the particle stays behind.
   */
  const setToNow = (inst: Instance, e: Entry, sd: SystemDraw, local: number) => {
    sd.toNowCache.clear();
    sd.toNow = sd.trailToNow = undefined;
    if (sd.em.isSub || (!chainMoves(inst, e, sd.node) && !bindingMoves(e))) return;
    // (a local-space system's world-space trail keeps its points where the system was at their steps: the same map)
    if (sd.em.def.simulation?.space === 1) sd.toNow = pastMap(inst, e, sd, local);
    else if (sd.em.trail?.worldSpace) sd.trailToNow = pastMap(inst, e, sd, local);
  };
  /** the map from the system's simulation space at a clock time (its clip time then) to now's (Unity axes) */
  const pastMap = (inst: Instance, e: Entry, sd: SystemDraw, local: number) => {
    const inv = new THREE.Matrix4().copy(sd.sim).invert();
    return (clock: number) => {
      const t = clipTimeOf(sd.em, clock, local);
      const key = Math.round(t * 240);
      let d = sd.toNowCache.get(key);
      if (!d) {
        simNowInv.multiplyMatrices(inv, simAt(inst, e, sd, key / 240, simThen));
        const el = simNowInv.elements;
        d = new Float64Array(16);
        // X · M · X, X the x mirror (glTF <-> Unity)
        for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) d[c * 4 + r] = el[c * 4 + r] * (r === 0 ? -1 : 1) * (c === 0 ? -1 : 1);
        sd.toNowCache.set(key, d);
      }
      return d;
    };
  };

  /** an own emitter's Rate over Distance births: the cumulative emission every 1/60 s of clip time (per entry and system) */
  const rodTables = new Map<string, number[]>();
  const rodBirths = (inst: Instance, e: Entry, sd: SystemDraw, local: number, first: number, last: number, out: Births) => {
    const em = sd.em;
    if (!em.rod || em.speed <= 0 || (!chainMoves(inst, e, sd.node) && !bindingMoves(e))) return;
    // (a camera-bound one's table under the free camera, its past unknown, apart from the MV camera's)
    const free = e.binding === "MainCamera" && !!pastNow && !pastNow.camera(inst.song);
    const key = `${e.id}|${sd.node.id}${free ? "|free" : ""}`;
    let table = rodTables.get(key);
    if (!table) rodTables.set(key, (table = [0]));
    const h = 1 / 60;
    // extend the table to now: the emitter's world path (the simulation space's origin) x the rate at that time
    const need = Math.ceil(local / h) + 1;
    if (table.length <= need) {
      simAt(inst, e, sd, (table.length - 1) * h, simThen);
      vA.setFromMatrixPosition(simThen);
      while (table.length <= need) {
        const t = table.length * h;
        simAt(inst, e, sd, t, simThen);
        vB.setFromMatrixPosition(simThen);
        const clock = (t - em.delay) * em.speed + em.prewarm;
        // (none before its start delay, nor after a non-looping system's duration)
        const on = clock >= 0 && (em.looping || clock < em.duration);
        table.push(table[table.length - 1] + (on ? vB.distanceTo(vA) * Math.max(0, sample(em.rod, mod(clock, em.duration) / em.duration, 0.5)) : 0));
        vA.copy(vB);
      }
    }
    const tAt = (clock: number) => Math.min(local, Math.max(0, (clock - em.prewarm) / em.speed + em.delay));
    const emitted = (t: number) => {
      const f = Math.min(table!.length - 1, t / h);
      const i = Math.min(table!.length - 2, Math.floor(f));
      return i < 0 ? 0 : table![i] + (table![i + 1] - table![i]) * (f - i);
    };
    const a = Math.max(1, Math.ceil(emitted(tAt(first)) - 1e-9));
    const z = Math.floor(emitted(tAt(last)) + 1e-9);
    for (let k = a, i = 0; k <= z; k++) {
      while (i < table.length - 2 && table[i + 1] < k) i++;
      const span = table[i + 1] - table[i];
      const t = (i + (span > 0 ? (k - table[i]) / span : 0)) * h;
      out.push((t - em.delay) * em.speed + em.prewarm, RATE_OVER_DISTANCE_ID + k, -1, 0);
    }
  };

  /**
   * A Birth sub-emitter's Rate over Distance births along one parent particle: at each multiple of 1 / rate of the
   * world distance the parent has moved (Unity 2022.3, 2026-12-22: a parent at 3 m/s and a child at 4 per metre leave a
   * child every 0.25 m, born when the parent passes there), its path sampled every 1/60 s of its age.
   */
  const pathScratch = newParticle();
  const subRodBirths = (parent: SystemDraw, h: Handle, link: SubLink, first: number, last: number, out: Births) => {
    const ce = link.child;
    const hstep = 1 / 60;
    let path = parent.paths.get(h.key);
    if (!path) {
      if (parent.paths.size > 4096) parent.paths.clear();
      const pl = h.life;
      const steps = Math.max(1, Math.ceil(pl / hstep));
      path = new Float64Array((steps + 1) * PATH_STRIDE);
      m3.setFromMatrix4(parent.sim);
      let px = 0, py = 0, pz = 0;
      for (let k = 0; k <= steps; k++) {
        evaluateHandle(h, h.offset + h.birth + Math.min(k * hstep, pl - 1e-6), pathScratch);
        vB.set(-pathScratch.pos[0], pathScratch.pos[1], pathScratch.pos[2]).applyMatrix3(m3);
        const o = k * PATH_STRIDE;
        path[o] = k ? path[o - PATH_STRIDE] + Math.hypot(vB.x - px, vB.y - py, vB.z - pz) : 0;
        path[o + 1] = pathScratch.pos[0]; path[o + 2] = pathScratch.pos[1]; path[o + 3] = pathScratch.pos[2];
        path[o + 4] = pathScratch.size[0];
        px = vB.x; py = vB.y; pz = vB.z;
      }
      parent.paths.set(h.key, path);
    }
    // the child's emission: distance × its rate (over its own clock: the parent's age)
    let emitted = 0;
    let k = 1;
    for (let i = 1; i < path.length / PATH_STRIDE; i++) {
      const t0 = (i - 1) * hstep;
      if (t0 > last || (!ce.looping && t0 >= ce.duration)) break;
      const rate = Math.max(0, sample(ce.rod, Math.min(1, t0 / ce.duration), 0.5));
      const next = emitted + (path[i * PATH_STRIDE] - path[(i - 1) * PATH_STRIDE]) * rate;
      while (k <= next) {
        const t = t0 + (next > emitted ? ((k - emitted) / (next - emitted)) * hstep : 0);
        if (t > last) break;
        if (t >= first) out.push(t, RATE_OVER_DISTANCE_ID + k, -1, 0);
        k++;
      }
      emitted = next;
    }
  };

  /** room for `need` particles: a Rate over Distance system's buffers grow (doubling, up to MAX_ROOM) */
  const grow = (sd: SystemDraw, need: number) => {
    const room = Math.min(MAX_ROOM, Math.max(need, sd.room * 2));
    if (room <= sd.room || !sd.attrs) return;
    const names = { pos: "iPos", size: "iSize", rot: "iRot", color: "iColor", uv: "iUv", vel: "iVel" } as const;
    for (const k of Object.keys(names) as (keyof typeof names)[]) {
      const attr = sd.attrs[k];
      const next = new THREE.InstancedBufferAttribute(new Float32Array(room * attr.itemSize), attr.itemSize).setUsage(THREE.DynamicDrawUsage);
      (next.array as Float32Array).set(attr.array as Float32Array);
      sd.attrs[k] = next;
      for (const m of sd.meshes) if (m.geometry.getAttribute(names[k])) m.geometry.setAttribute(names[k], next);
    }
    const birth = new Float64Array(room);
    birth.set(sd.birth);
    sd.birth = birth;
    sd.room = room;
  };

  /**
   * Unity world → the system's simulation space for world-space Velocity over Lifetime: X · L⁻¹ · X · diag(scale), L
   * the simulation space's linear part in the effects root (glTF axes), X the x mirror; the scale its columns' lengths.
   */
  const worldToSim = (sd: SystemDraw) => {
    m4.multiplyMatrices(rootInv, sd.sim);
    const e = m4.elements;
    const scale = [Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10])];
    m3.setFromMatrix4(m4).invert();
    const inv = m3.elements;
    const w = sd.velW;
    for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) w[c * 3 + r] = inv[c * 3 + r] * (r === 0 ? -1 : 1) * (c === 0 ? -1 : 1) * scale[c];
  };

  /** One instance from a particle: Unity x negated into glTF axes (and the y / z rotations with it). */
  const writeParticle = (sd: SystemDraw, k: number, p: Particle, birth: number) => {
    if (k >= sd.room) grow(sd, k + 1);
    const a = sd.attrs!;
    sd.birth[k] = birth;
    if (sd.vel) {
      const V = a.vel.array as Float32Array;
      V[k * 3] = -p.vel[0]; V[k * 3 + 1] = p.vel[1]; V[k * 3 + 2] = p.vel[2];
    }
    const P = a.pos.array as Float32Array;
    const S = a.size.array as Float32Array;
    const R = a.rot.array as Float32Array;
    const C = a.color.array as Float32Array;
    const U = a.uv.array as Float32Array;
    const i3 = k * 3;
    const i4 = k * 4;
    P[i3] = -p.pos[0]; P[i3 + 1] = p.pos[1]; P[i3 + 2] = p.pos[2];
    S[i3] = p.size[0]; S[i3 + 1] = p.size[1]; S[i3 + 2] = p.size[2];
    R[i3] = p.rot[0]; R[i3 + 1] = -p.rot[1]; R[i3 + 2] = -p.rot[2];
    C[i4] = p.color[0]; C[i4 + 1] = p.color[1]; C[i4 + 2] = p.color[2]; C[i4 + 3] = p.color[3];
    // the sheet cell in Unity uv (row 0 at the top), mirrored for a flipped particle
    const uv = sd.em.uv;
    const cols = uv ? Math.max(1, uv.tilesX ?? 1) : 1;
    const rows = uv ? Math.max(1, uv.tilesY ?? 1) : 1;
    const w = 1 / cols;
    const h = 1 / rows;
    const u0 = (p.frame % cols) * w;
    const v0 = 1 - ((Math.floor(p.frame / cols) % rows) + 1) * h;
    U[i4] = p.flipU ? -w : w;
    U[i4 + 1] = p.flipV ? -h : h;
    U[i4 + 2] = p.flipU ? u0 + w : u0;
    U[i4 + 3] = p.flipV ? v0 + h : v0;
  };

  /** a particle's velocity, by evaluating it again 1/240 s earlier (or later, just born) */
  const velocityOf = (em: Emitter, birth: number, id: number, si: number, sc: number, now: number, frame: SimFrame, p: Particle, sub: SubStart | null) => {
    const h = 1 / 240;
    const back = now - birth > h;
    const ok = evaluate(em, birth, id, si, sc, back ? now - h : now + h, frame, velScratch, sub);
    for (let a = 0; a < 3; a++) p.vel[a] = ok ? ((p.pos[a] - velScratch.pos[a]) / h) * (back ? 1 : -1) : 0;
  };

  /**
   * The renderer's sort mode (Unity's ParticleSystemSortMode): by distance from the camera or by view depth (back to
   * front), oldest in front (the youngest drawn first) or youngest in front (the order the particles are written in).
   */
  const sortParticles = (sd: SystemDraw, count: number, camera: THREE.PerspectiveCamera) => {
    const mode = sd.em.def.renderer?.sortMode ?? 0;
    if (count < 2 || (mode !== 1 && mode !== 2 && mode !== 4)) return;
    const a = sd.attrs!;
    const P = a.pos.array as Float32Array;
    const keys = sortKeys.length >= count ? sortKeys : (sortKeys = new Float64Array(count * 2));
    const order = Array.from({ length: count }, (_, i) => i);
    viewFromSim.multiplyMatrices(camera.matrixWorldInverse, sd.sim);
    for (let i = 0; i < count; i++) {
      if (mode === 2) keys[i] = -sd.birth[i];
      else {
        vA.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).applyMatrix4(viewFromSim);
        keys[i] = mode === 1 ? -vA.length() : vA.z;
      }
    }
    order.sort((x, y) => keys[x] - keys[y] || x - y);
    for (const attr of Object.values(a)) {
      const n = attr.itemSize;
      const src = attr.array as Float32Array;
      const copy = src.slice(0, count * n);
      for (let i = 0; i < count; i++) for (let c = 0; c < n; c++) src[i * n + c] = copy[order[i] * n + c];
    }
  };

  /** a negative scale on the system mirrors its view billboards (pjsk.cleista.cc's particleScaleSign) */
  const scaleSign = (sd: SystemDraw, out: THREE.Vector2) => {
    const mode = sd.em.def.simulation?.scalingMode ?? sd.em.def.scalingMode ?? 0;
    if (mode === 2) return out.set(1, 1);
    let x = sd.node.scale.x;
    let y = sd.node.scale.y;
    if (mode === 0) for (let n = sd.node.parent; n; n = n.parent) { x *= n.scale.x; y *= n.scale.y; }
    return out.set(x < 0 ? -1 : 1, y < 0 ? -1 : 1);
  };

  /** Every particle of a system alive at clip time `local` (its clock: delay, speed, prewarm), oldest first, up to its capacity. */
  const gather = (inst: Instance, e: Entry, sd: SystemDraw, local: number): number => {
    const em = sd.em;
    if (em.isSub) return gatherSub(inst, e, sd, local);
    const clock = (local - em.delay) * em.speed + em.prewarm;
    const sources = sd.trail?.sources;
    if (clock < 0) return 0;
    // (a trail that outlives its particle: the particles dead within its lifetime too)
    const reach = sources ? em.trailReach : 0;
    const from = Math.max(em.floor, clock - em.maxLife - reach);
    births.n = 0;
    collectBirths(em, from, clock, births);
    if (em.rod) rodBirths(inst, e, sd, local, from, clock, births);
    const order = births.sorted();
    let n = 0;
    const cap = em.rod ? Math.min(MAX_ROOM, em.maxParticles) : em.capacity;
    for (let k = 0; k < order.length && n < cap; k++) {
      const i = order[k];
      const birth = births.t[i], id = births.id[i];
      if (!evaluate(em, birth, id, births.si[i], births.sc[i], clock, sd, particle)) {
        if (reach > 0 && birth <= clock) {
          // (dead: its trail stays while its points last)
          const life = lifetimeOf(em, birth, id);
          if (life > 0 && clock - birth - life < reach) sources!.push({ draw: sd, birth, id, si: births.si[i], sc: births.sc[i], offset: 0, sub: null, life, key: String(id), now: clock });
        }
        continue;
      }
      if (sd.vel) velocityOf(em, birth, id, births.si[i], births.sc[i], clock, sd, particle, null);
      if (sd.attrs) writeParticle(sd, n, particle, birth);
      n++;
      sources?.push({ draw: sd, birth, id, si: births.si[i], sc: births.sc[i], offset: 0, sub: null, life: particle.life, key: String(id), now: clock });
    }
    return n;
  };

  /** a handle at time `at` of its chain's clock */
  const evaluateHandle = (h: Handle, at: number, out: Particle) => evaluate(h.draw.em, h.birth, h.id, h.si, h.sc, at - h.offset, h.draw, out, h.sub);

  /**
   * The particles of a system born at most `age` before `now` of its chain's top clock (as handles, alive or not),
   * and that clock's now (null: not started). A sub-emitter's come from its parents' (theirs from their parents', a
   * firework's sparks from its rocket's death and their trails from the sparks): each parent particle starts the child
   * system's own clock at its birth (playing while it lives) or its death, each child particle starting where the
   * parent particle was then.
   */
  const collectHandles = (sd: SystemDraw, inst: Instance, e: Entry, local: number, age: number, out: Handle[]): number | null => {
    const em = sd.em;
    if (!em.isSub) {
      const clock = (local - em.delay) * em.speed + em.prewarm;
      if (clock < 0) return null;
      const list = new Births();
      collectBirths(em, Math.max(em.floor, clock - age), clock, list);
      if (em.rod) rodBirths(inst, e, sd, local, Math.max(em.floor, clock - age), clock, list);
      for (let i = 0; i < list.n; i++) {
        const id = list.id[i];
        out.push({ draw: sd, birth: list.t[i], id, si: list.si[i], sc: list.sc[i], offset: 0, sub: null, life: lifetimeOf(em, list.t[i], id), key: String(id), now: clock });
      }
      return clock;
    }
    let now: number | null = null;
    for (const { draw: parent, link } of sd.parents) {
      const pe = parent.em;
      const parents: Handle[] = [];
      const reach = age + pe.maxLife + (link.type === 0 ? 0 : em.duration);
      const clock = collectHandles(parent, inst, e, local, reach, parents);
      if (clock === null) continue;
      now = clock;
      // parent space → child space (both Unity local: mirror, map, mirror back)
      const toChild = new THREE.Matrix4().copy(sd.sim).invert().multiply(parent.sim);
      for (const h of parents) {
        if (link.probability < 1 && rnd(pe.seed, h.id, 70) >= link.probability) continue;
        const pb = h.offset + h.birth;
        const pl = h.life;
        // the child's own clock starts at the trigger
        const trigger = link.type === 0 ? pb : pb + pl;
        const childClock = h.now - trigger;
        if (childClock < 0) continue;
        subBirths.n = 0;
        const last = link.type === 0 ? Math.min(childClock, pl) : childClock;
        // (an inherited lifetime is the parent's remaining one × the child's own: as long as the parent's at most)
        const reachBack = age * (link.inherit & 8 ? Math.max(1, pe.maxLife) : 1);
        collectBirths(em, Math.max(0, childClock - reachBack), last, subBirths, true, link.type === 0, link.type === 0);
        if (em.rod && link.type === 0) subRodBirths(parent, h, link, Math.max(0, childClock - reachBack), last, subBirths);
        // a Rate over Distance child starts on its parent's sampled path (position and size), the rest by evaluating it
        const path = em.rod && link.type === 0 && !(link.inherit & 13) ? parent.paths.get(h.key) : undefined;
        for (let c = 0; c < subBirths.n; c++) {
          const tb = subBirths.t[c];
          const at = trigger + tb;
          if (path && subBirths.id[c] >= RATE_OVER_DISTANCE_ID) {
            const f = Math.min(path.length / PATH_STRIDE - 1, tb * 60);
            const i = Math.min(path.length / PATH_STRIDE - 2, Math.floor(f));
            const w = f - i;
            for (let a = 0; a < 3; a++) parentState.pos[a] = path[i * PATH_STRIDE + 1 + a] + (path[(i + 1) * PATH_STRIDE + 1 + a] - path[i * PATH_STRIDE + 1 + a]) * w;
            parentState.size[0] = path[i * PATH_STRIDE + 4] + (path[(i + 1) * PATH_STRIDE + 4] - path[i * PATH_STRIDE + 4]) * w;
          } else if (!evaluateHandle(h, link.type === 0 ? at : Math.min(at, pb + pl - 1e-6), parentState)) continue;
          vA.set(-parentState.pos[0], parentState.pos[1], parentState.pos[2]).applyMatrix4(toChild);
          const sub: SubStart = {
            origin: [-vA.x, vA.y, vA.z],
            color: link.inherit & 1 ? [...parentState.color] : null,
            size: link.inherit & 2 ? parentState.size[0] : null,
            rot: link.inherit & 4 ? [...parentState.rot] : null,
            life: link.inherit & 8 ? Math.max(0, pl - (Math.min(at, pb + pl) - pb)) : null,
          };
          const cid = (Math.imul(h.id | 0, 0x2c1b3c6d) ^ (subBirths.id[c] | 0)) | 0;
          out.push({ draw: sd, birth: tb, id: cid, si: subBirths.si[c], sc: subBirths.sc[c], offset: trigger, sub, life: lifetimeOf(em, tb, cid) * (sub.life ?? 1), key: `${h.key}/${cid}`, now: h.now });
        }
      }
    }
    return now;
  };

  /** A sub-emitter's particles alive now, oldest first, up to its room. */
  const gatherSub = (inst: Instance, e: Entry, sd: SystemDraw, local: number): number => {
    const em = sd.em;
    const handles: Handle[] = [];
    const sources = sd.trail?.sources;
    const lifeScale = sd.parents.some((p) => p.link.inherit & 8) ? Math.max(1, ...sd.parents.map((p) => p.draw.em.maxLife)) : 1;
    // (an inherited lifetime stretches the trail's too)
    const reach = sources ? em.trailReach * lifeScale : 0;
    // (each handle at its own chain's clock: a sub-emitter under parents with different delays or speeds)
    if (collectHandles(sd, inst, e, local, em.maxLife * lifeScale + reach, handles) === null) return 0;
    handles.sort((a, b) => b.now - b.offset - b.birth - (a.now - a.offset - a.birth));
    const cap = Math.min(MAX_ROOM, em.maxParticles);
    let n = 0;
    for (let k = 0; k < handles.length && n < cap; k++) {
      const h = handles[k];
      if (!evaluateHandle(h, h.now, particle)) {
        const dead = h.now - h.offset - h.birth - h.life;
        if (reach > 0 && dead >= 0 && dead < reach) sources!.push(h);
        continue;
      }
      if (sd.vel) velocityOf(em, h.birth, h.id, h.si, h.sc, h.now - h.offset, sd, particle, h.sub);
      if (sd.attrs) writeParticle(sd, n, particle, h.offset + h.birth);
      n++;
      sources?.push(h);
    }
    return n;
  };


  // ---------------------------------------------------------------- trails

  /**
   * The Trails module (1,444 systems in 54 MVs; Unity 2022.3 BakeTrailsMesh, 2026-12-26, docs/pjsk-mv.md "Particle
   * trails"). A per-particle trail is the particle's own path: a point at each 60 Hz step after its birth (none at the
   * birth), every step or, with a minimum vertex distance, the first and then each farther than that from the last
   * kept, plus the head at the particle. A point stays while its age at the step before is under the trail's lifetime:
   * the lifetime curve at the particle's age then (for every point) × its lifetime (× its size now). Its colour is colour
   * over trail (along it) × colour over lifetime (at the particle's age now) × the particle's colour now (inherited); its
   * width the particle's size now (√(x · y)) × width over trail. Along it: the distance fraction (stretch, tile) or the
   * point's index fraction (per segment). A local trail moves with its system; a world-space one stays where it was
   * dropped. With dieWithParticles off it outlives the particle, its points expiring. A ribbon joins the particles
   * oldest first (into ribbonCount ribbons in turn), each point its particle's colour and size.
   */
  const TRAIL_STEP = 1 / 60;
  const trailHead = newParticle();
  const trailAt = newParticle();
  const trailColor = [1, 1, 1, 1];
  const trailOver = [1, 1, 1, 1];
  const STEP3 = [0, 0, 0];
  /** a strip's points (Unity, the system's space), each point's base colour and width, the distance along it */
  let tp = new Float64Array(3 * 256);
  let tpc = new Float64Array(4 * 256);
  let tpw = new Float64Array(256);
  let tpd = new Float64Array(256);
  const room = (n: number) => {
    if (tpw.length >= n) return;
    const m = Math.max(n, tpw.length * 2);
    const keep = <A extends Float64Array>(a: A, k: number) => { const b = new Float64Array(m * k); b.set(a); return b as A; };
    tp = keep(tp, 3); tpc = keep(tpc, 4); tpw = keep(tpw, 1); tpd = keep(tpd, 1);
  };

  /** where a particle was at step k (its chain's clock), into STEP3 */
  const stepAt = (h: Handle, k: number, step: number): boolean => {
    if (!evaluateHandle(h, Math.min(k * step, h.offset + h.birth + h.life - 1e-6), trailAt)) return false;
    STEP3[0] = trailAt.pos[0]; STEP3[1] = trailAt.pos[1]; STEP3[2] = trailAt.pos[2];
    return true;
  };

  /** a per-particle trail's points into tp, newest first (the head, if alive, then the kept steps); their count */
  const trailPoints = (sd: SystemDraw, td: TrailDraw, h: Handle, head: Particle | null, life: number, step: number, frame: number): number => {
    const birth = h.offset + h.birth;
    const kFirst = Math.floor(birth / step + 1e-9) + 1;
    const kLast = head ? Math.floor(h.now / step + 1e-9) : Math.ceil((birth + h.life) / step - 1e-9) - 1;
    const kMin = Math.max(kFirst, Math.floor((h.now - step - life) / step + 1e-9) + 1);
    let n = 0;
    room(kLast - kMin + 2);
    if (head) {
      tp[0] = head.pos[0]; tp[1] = head.pos[1]; tp[2] = head.pos[2];
      n = 1;
    }
    if (kLast < kMin) return n;
    let c = td.cache.get(h.key);
    if (!c) td.cache.set(h.key, (c = { used: 0, lo: 0, pos: [], walked: kFirst - 1, drops: [], dpos: [] }));
    c.used = frame;
    // (a world-space system that moves: its points' positions in now's space change each frame, so every kept step is
    // evaluated again each frame; their steps don't change. 10 trail systems, 2026-12-26)
    const cacheable = !sd.toNow;
    const map = sd.trailToNow;
    const put = (x: number, y: number, z: number, k: number) => {
      const d = map?.(k * step);
      if (d) {
        tp[n * 3] = d[0] * x + d[4] * y + d[8] * z + d[12];
        tp[n * 3 + 1] = d[1] * x + d[5] * y + d[9] * z + d[13];
        tp[n * 3 + 2] = d[2] * x + d[6] * y + d[10] * z + d[14];
      } else {
        tp[n * 3] = x; tp[n * 3 + 1] = y; tp[n * 3 + 2] = z;
      }
      n++;
    };
    const minDistance = sd.em.trail!.minVertexDistance ?? 0;
    if (minDistance > 0) {
      // the kept steps, walked from the birth once (a seek back drops those after now)
      if (c.walked > kLast) {
        while (c.drops.length && c.drops[c.drops.length - 1] > kLast) {
          c.drops.pop();
          c.dpos.length -= 3;
        }
        c.walked = kLast;
      }
      for (let k = c.walked + 1; k <= kLast; k++) {
        if (!stepAt(h, k, step)) break;
        const m = c.dpos.length;
        if (!m || Math.hypot(STEP3[0] - c.dpos[m - 3], STEP3[1] - c.dpos[m - 2], STEP3[2] - c.dpos[m - 1]) > minDistance) {
          c.drops.push(k);
          c.dpos.push(STEP3[0], STEP3[1], STEP3[2]);
        }
        c.walked = k;
      }
      for (let i = c.drops.length - 1; i >= 0 && c.drops[i] >= kMin; i--) {
        if (cacheable) put(c.dpos[i * 3], c.dpos[i * 3 + 1], c.dpos[i * 3 + 2], c.drops[i]);
        else if (stepAt(h, c.drops[i], step)) put(STEP3[0], STEP3[1], STEP3[2], c.drops[i]);
      }
      return n;
    }
    // every step from kMin to kLast: the window kept from the frame before, moved on
    const have = c.pos.length / 3;
    if (!cacheable || !have || c.lo > kMin || c.lo + have - 1 > kLast) {
      c.lo = kMin;
      c.pos.length = 0;
    } else if (c.lo < kMin) {
      c.pos.splice(0, (kMin - c.lo) * 3);
      c.lo = kMin;
    }
    for (let k = c.lo + c.pos.length / 3; k <= kLast; k++) {
      if (!stepAt(h, k, step)) break;
      c.pos.push(STEP3[0], STEP3[1], STEP3[2]);
    }
    for (let k = c.lo + c.pos.length / 3 - 1; k >= kMin; k--) {
      const o = (k - c.lo) * 3;
      put(c.pos[o], c.pos[o + 1], c.pos[o + 2], k);
    }
    return n;
  };

  /**
   * One strip from tp's n points (tpc, tpw their base colour and width), u from the first: two vertices a point at
   * `verts`, the index at `indices`. Repeated points are dropped (a zero-length segment has no direction). Returns
   * [vertices, indices] written.
   */
  const writeStrip = (sd: SystemDraw, td: TrailDraw, n: number, verts: number, indices: number, randW: number, randC: number): [number, number] => {
    let m = 0;
    for (let i = 0; i < n; i++) {
      if (m && tp[i * 3] === tp[m * 3 - 3] && tp[i * 3 + 1] === tp[m * 3 - 2] && tp[i * 3 + 2] === tp[m * 3 - 1]) continue;
      if (i !== m) {
        for (let a = 0; a < 3; a++) tp[m * 3 + a] = tp[i * 3 + a];
        for (let a = 0; a < 4; a++) tpc[m * 4 + a] = tpc[i * 4 + a];
        tpw[m] = tpw[i];
      }
      m++;
    }
    n = m;
    if (n < 2 || verts + 2 * n > MAX_TRAIL_VERTS) return [0, 0];
    tpd[0] = 0;
    for (let i = 1; i < n; i++) tpd[i] = tpd[i - 1] + Math.hypot(tp[i * 3] - tp[i * 3 - 3], tp[i * 3 + 1] - tp[i * 3 - 2], tp[i * 3 + 2] - tp[i * 3 - 1]);
    const total = tpd[n - 1] || 1;
    const tm = sd.em.trail!;
    const mode = tm.textureMode ?? 0;
    const sx = tm.textureScale?.x ?? 1;
    const sy = tm.textureScale?.y ?? 1;
    if (verts + 2 * n > td.room) growTrail(td, verts + 2 * n);
    const g = td.mesh.geometry;
    const P = g.getAttribute("position").array as Float32Array;
    const A = g.getAttribute("tPrev").array as Float32Array;
    const B = g.getAttribute("tNext").array as Float32Array;
    const S = g.getAttribute("tSide").array as Float32Array;
    const U = g.getAttribute("tUv").array as Float32Array;
    const C = g.getAttribute("tColor").array as Float32Array;
    const I = g.index!.array as Uint32Array;
    for (let i = 0; i < n; i++) {
      // along the trail: the distance fraction (stretch, tile) or the index fraction (per segment), as u by the mode
      const x = mode >= 2 ? i / (n - 1) : tpd[i] / total;
      const u = (mode === 0 || mode === 2 ? x : mode === 1 ? tpd[i] : i) * sx;
      const w = tpw[i] * curveTableAt(tm.widthOverTrail, x, randW);
      gradientTableAt(tm.colorOverTrail, x, randC, trailOver);
      const j = i ? i - 1 : i;
      const k = i < n - 1 ? i + 1 : i;
      for (let side = 0; side < 2; side++) {
        const v = verts + i * 2 + side;
        // (Unity x negated into glTF axes)
        P[v * 3] = -tp[i * 3]; P[v * 3 + 1] = tp[i * 3 + 1]; P[v * 3 + 2] = tp[i * 3 + 2];
        A[v * 3] = -tp[j * 3]; A[v * 3 + 1] = tp[j * 3 + 1]; A[v * 3 + 2] = tp[j * 3 + 2];
        B[v * 3] = -tp[k * 3]; B[v * 3 + 1] = tp[k * 3 + 1]; B[v * 3 + 2] = tp[k * 3 + 2];
        S[v * 2] = side ? -1 : 1;
        S[v * 2 + 1] = w;
        U[v * 2] = u;
        U[v * 2 + 1] = 0.5 + (side ? -0.5 : 0.5) * sy;
        for (let a = 0; a < 4; a++) C[v * 4 + a] = tpc[i * 4 + a] * trailOver[a];
      }
    }
    for (let i = 0; i < n - 1; i++) {
      const a = verts + i * 2;
      const o = indices + i * 6;
      I[o] = a; I[o + 1] = a + 2; I[o + 2] = a + 1;
      I[o + 3] = a + 1; I[o + 4] = a + 2; I[o + 5] = a + 3;
    }
    return [2 * n, 6 * (n - 1)];
  };

  /** a particle's base trail colour into tpc[o] (colour over lifetime at age `norm`, × its colour if inherited) and width */
  const baseOf = (tm: TrailDef, p: Particle, norm: number, rand: number, i: number) => {
    colorAt(tm.colorOverLifetime, norm, rand, trailColor);
    for (let a = 0; a < 4; a++) tpc[i * 4 + a] = trailColor[a] * (tm.inheritParticleColor ? p.color[a] : 1);
    tpw[i] = tm.sizeAffectsWidth === false ? 1 : Math.sqrt(Math.max(0, p.size[0] * p.size[1]));
  };

  let trailFrame = 0;
  /** a system's trails this frame, from the particles gather left in its sources */
  const drawTrails = (sd: SystemDraw, camera: THREE.PerspectiveCamera) => {
    const td = sd.trail!;
    const tm = sd.em.trail!;
    const em = sd.em;
    const frame = ++trailFrame;
    // (a 60 Hz step on the clock the handles run on: the chain's top system's, a sub-emitter's parents' speed)
    let top = sd;
    while (top.em.isSub && top.parents.length) top = top.parents[0].draw;
    const step = TRAIL_STEP * (top.em.speed || 1);
    let verts = 0;
    let indices = 0;
    if (tm.mode === 1) {
      // ribbons: the living particles oldest first, in turn into ribbonCount ribbons (per parent particle when split)
      const count = Math.max(1, tm.ribbonCount ?? 1);
      const groups = new Map<string, number[]>();
      const seen = new Map<string, number>();
      const P: number[] = [], Cc: number[] = [], W: number[] = [];
      let j = 0;
      for (const h of td.sources) {
        if (h.now >= h.offset + h.birth + h.life || !evaluateHandle(h, h.now, trailHead)) continue;
        const parent = tm.splitSubEmitterRibbons && em.isSub ? h.key.slice(0, h.key.lastIndexOf("/")) : "";
        const nth = seen.get(parent) ?? 0;
        seen.set(parent, nth + 1);
        const key = `${parent}#${nth % count}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(j++);
        room(j);
        baseOf(tm, trailHead, (h.now - h.offset - h.birth) / h.life, rnd(em.seed, h.id, 74), 0);
        P.push(trailHead.pos[0], trailHead.pos[1], trailHead.pos[2]);
        Cc.push(tpc[0], tpc[1], tpc[2], tpc[3]);
        W.push(tpw[0]);
      }
      for (const list of groups.values()) {
        room(list.length);
        list.forEach((q, i) => {
          for (let a = 0; a < 3; a++) tp[i * 3 + a] = P[q * 3 + a];
          for (let a = 0; a < 4; a++) tpc[i * 4 + a] = Cc[q * 4 + a];
          tpw[i] = W[q];
        });
        const [v, x] = writeStrip(sd, td, list.length, verts, indices, rnd(em.seed, 0, 73), rnd(em.seed, 0, 75));
        verts += v;
        indices += x;
      }
    } else {
      const ratio = tm.ratio ?? 1;
      for (const h of td.sources) {
        if (ratio < 1 && rnd(em.seed, h.id, 71) >= ratio) continue;
        const birth = h.offset + h.birth;
        const alive = h.now < birth + h.life;
        // a dead particle's trail (dieWithParticles off) keeps its last state
        if (!evaluateHandle(h, alive ? h.now : birth + h.life - 1e-6, trailHead)) continue;
        const end = alive ? h.now : birth + h.life;
        const life = sample(tm.lifetime ?? 1, clamp01((end - step - birth) / h.life), rnd(em.seed, h.id, 72), 1) * h.life * (tm.sizeAffectsLifetime ? trailHead.size[0] : 1);
        if (!(life > 0)) continue;
        baseOf(tm, trailHead, (end - birth) / h.life, rnd(em.seed, h.id, 74), 0);
        const color0 = tpc[0], color1 = tpc[1], color2 = tpc[2], color3 = tpc[3], width = tpw[0];
        const n = trailPoints(sd, td, h, alive ? trailHead : null, life, step, frame);
        if (n < 2) continue;
        room(n);
        for (let i = 0; i < n; i++) {
          tpc[i * 4] = color0; tpc[i * 4 + 1] = color1; tpc[i * 4 + 2] = color2; tpc[i * 4 + 3] = color3;
          tpw[i] = width;
        }
        const [v, x] = writeStrip(sd, td, n, verts, indices, rnd(em.seed, h.id, 73), rnd(em.seed, h.id, 75));
        verts += v;
        indices += x;
      }
      for (const [key, c] of td.cache) if (c.used !== frame) td.cache.delete(key);
    }
    const mesh = td.mesh;
    mesh.matrix.multiplyMatrices(rootInv, sd.sim);
    mesh.visible = indices > 0;
    mesh.geometry.setDrawRange(0, indices);
    if (!indices) return;
    const g = mesh.geometry;
    for (const name of ["position", "tPrev", "tNext", "tSide", "tUv", "tColor"]) {
      const a = g.getAttribute(name) as THREE.BufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, verts * a.itemSize);
      a.needsUpdate = true;
    }
    g.index!.clearUpdateRanges();
    g.index!.addUpdateRange(0, indices);
    g.index!.needsUpdate = true;
    placeSortPoint(sd, verts, camera, g.getAttribute("position").array as Float32Array, [mesh]);
  };

  /** the draws' sort point: the particles' centre pushed along the view ray by the sorting fudge (Unity's sort) */
  const placeSortPoint = (sd: SystemDraw, count: number, camera: THREE.PerspectiveCamera, a = sd.attrs!.pos.array as Float32Array, meshes: THREE.Mesh[] = sd.meshes) => {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < count; i++) {
      const x = a[i * 3], y = a[i * 3 + 1], z = a[i * 3 + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    viewFromSim.multiplyMatrices(camera.matrixWorldInverse, sd.sim);
    vA.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2).applyMatrix4(viewFromSim);
    const depth = -vA.z;
    const near = Math.max(camera.near, 1e-6);
    const key = depth + (sd.em.def.renderer?.m_SortingFudge ?? 0);
    const knee = 2 * near;
    const target = key >= knee ? key : near + (near * knee) / (2 * knee - key);
    if (depth > 1e-9) vA.multiplyScalar(target / depth);
    else vA.set(0, 0, -target);
    simFromView.copy(viewFromSim).invert();
    vA.applyMatrix4(simFromView);
    for (const m of meshes) m.geometry.boundingSphere!.center.copy(vA);
  };

  const hide = (inst: Instance) => {
    inst.object.visible = false;
    for (const sd of inst.systems) {
      for (const m of sd.meshes) m.visible = false;
      if (sd.trail) sd.trail.mesh.visible = false;
    }
  };

  let disposed = false;
  const hiddenForPass: THREE.Object3D[] = [];
  return {
    root,
    monitors,
    base,
    get hasDistortion() {
      return distortionTwins > 0;
    },
    cameraPass(sub, camera) {
      for (const o of hiddenForPass) o.visible = true;
      hiddenForPass.length = 0;
      if (sub === null) return;
      // (LookAtAxis.UpdateCamera runs for each camera's render: the nodes face the camera drawing them)
      if (camera) for (const lane of lanes) if (lane.instance?.looks.length) aimLookAt(lane.instance.looks, camera);
      for (const lane of lanes) {
        for (const sel of lane.instance?.selects ?? []) {
          if (sel.kind === 2 || (sel.kind === 1) === sub) continue;
          for (const m of sel.meshes) if (m.visible) (m.visible = false), hiddenForPass.push(m);
        }
      }
    },
    update(t, camera, resolveParent, past) {
      if (disposed) return;
      pastNow = past;
      cameraNow = camera;
      pastBinds.clear();
      smokeTime.value = t;
      camera.updateMatrixWorld();
      root.updateWorldMatrix(true, false);
      rootInv.copy(root.matrixWorld).invert();
      for (const lane of lanes) {
        const inst = lane.instance;
        if (!inst) continue;
        let entry: Entry | null = null;
        let local: number | null = null;
        for (const e of lane.entries) {
          local = effectTime(e, t);
          if (local !== null) {
            entry = e;
            break;
          }
        }
        const parent = entry ? bindingMatrix(entry, camera, resolveParent) : null;
        if (!entry || local === null || !parent) {
          hide(inst);
          continue;
        }
        animate(inst, entry, local);
        // the prefab root's own (possibly animated) transform, under its binding
        inst.authored.compose(inst.object.position, inst.object.quaternion, inst.object.scale);
        inst.bind.copy(parent);
        inst.song = t;
        inst.local = local;
        inst.scale = entry.timeScale ?? 1;
        inst.object.matrix.copy(rootInv).multiply(parent).multiply(inst.authored);
        inst.object.visible = true;
        inst.object.updateMatrixWorld(true);
        // LookAtAxis, to the camera drawn with (RenderConfig.lookAtTargetCamera, as the stage's controllers do)
        if (inst.looks.length) aimLookAt(inst.looks, camera);
        // systems: their space this frame, then their particles
        for (const sd of inst.systems) {
          let live = true;
          for (let n: THREE.Object3D | null = sd.node; n && live; n = n.parent) {
            if (!n.visible) live = false;
            if (n === inst.object) break;
          }
          sd.live = live;
          simulationMatrix(sd, sd.sim);
          setToNow(inst, entry, sd, local);
          if (sd.em.gravity) {
            sd.node.getWorldQuaternion(qA);
            vA.set(0, 1, 0).applyQuaternion(qA.invert());
            sd.up[0] = -vA.x;
            sd.up[1] = vA.y;
            sd.up[2] = vA.z;
          }
          if (sd.em.velocity?.inWorldSpace) worldToSim(sd);
        }
        for (const sd of inst.systems) {
          if (!sd.meshes.length && !sd.trail) continue;
          // (gather fills the trail's particles: none when the system doesn't show)
          if (sd.trail) sd.trail.sources.length = 0;
          const count = sd.live ? gather(inst, entry, sd, local) : 0;
          if (sd.trail) drawTrails(sd, camera);
          if (!sd.meshes.length) continue;
          if (count) sortParticles(sd, count, camera);
          for (const m of sd.meshes) {
            m.matrix.multiplyMatrices(rootInv, sd.sim);
            m.geometry.instanceCount = count;
            m.visible = count > 0;
            scaleSign(sd, m.material.uniforms.scaleSign.value as THREE.Vector2);
          }
          if (!count) continue;
          for (const attr of Object.values(sd.attrs!)) {
            attr.clearUpdateRanges();
            attr.addUpdateRange(0, count * attr.itemSize);
            attr.needsUpdate = true;
          }
          placeSortPoint(sd, count, camera);
        }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      root.removeFromParent();
      for (const m of ownedMaterials) m.dispose();
      for (const g of ownedGeometries) g.dispose();
      for (const lane of lanes) for (const sd of lane.instance?.systems ?? []) sd.trail?.mesh.geometry.dispose();
      gltf.scene.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      for (const p of textures.values()) p.then((tex) => tex?.dispose());
    },
  };
}

/** A node's own meshes with morph targets (GLTFLoader makes the node the mesh, or a group of one per primitive). */
function morphMeshes(node: THREE.Object3D): THREE.Mesh[] {
  const own = (node as THREE.Mesh).isMesh ? [node as THREE.Mesh] : (node.children.filter((c) => (c as THREE.Mesh).isMesh && !c.userData.stageId) as THREE.Mesh[]);
  return own.filter((m) => m.morphTargetInfluences?.length);
}

/** Set a field path ("fadeColor.r", "a.b.x") on a component's controls, copying the objects along it. */
function setPath(o: Record<string, unknown>, path: string[], v: number) {
  if (path.length === 1) {
    o[path[0]] = v;
    return;
  }
  const next = { ...((o[path[0]] as Record<string, unknown>) ?? {}) };
  setPath(next, path.slice(1), v);
  o[path[0]] = next;
}

/** a material channel at clip time: its curve (stepped / linear / cubic coefficients) or its frames */
function materialChannel(ch: Channel, time: number, fps: number): number | undefined {
  const curve = ch.curve;
  if (curve?.keys?.length) {
    const keys = curve.keys;
    let lo = 0;
    let hi = keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (keys[mid][0] <= time) lo = mid + 1;
      else hi = mid;
    }
    const i = Math.max(0, lo - 1);
    const [start, value] = keys[i];
    if (i + 1 === keys.length || time <= start || curve.stepped) return value;
    const [end, next] = keys[i + 1];
    const d = time - start;
    if (curve.linear) return value + ((next - value) * d) / (end - start);
    const c = Array.isArray(curve.coefficients) ? curve.coefficients[i] : curve.coefficients?.[String(start)];
    return c ? ((c[0] * d + c[1]) * d + c[2]) * d + value : value;
  }
  const values = ch.values as number[] | undefined;
  if (!values?.length) return undefined;
  const f = Math.max(0, Math.min(values.length - 1, time * fps));
  const i = Math.floor(f);
  const a = values[i];
  const b = values[Math.min(i + 1, values.length - 1)];
  return ch.interpolation === "step" ? a : a + (b - a) * (f - i);
}

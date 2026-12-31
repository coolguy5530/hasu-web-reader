/**
 * Unity's Shuriken particle simulation, for the effects the live timelines switch on (confetti, ribbons,
 * sparks, floor gobos; scripts/export_live_effects.py exports them, timelineEffects.ts plays and draws them).
 * It covers what those 62 systems use, with the update rules measured from Unity 2022.3 itself (single-particle
 * runs and ParticleSystemRenderer.BakeMesh in .inspect-tmp/unity-bundles; docs/live-viewer.md, "Timeline
 * particle effects"):
 * - a step ages the particle first (it dies once age >= lifetime), then velocity += (gravity + force) × dt,
 *   orbital velocity turns the position about the orbital offset (the centre), the speed limit works on the
 *   total velocity (own + over-lifetime): the excess over the limit shrinks by (1 - dampen)^(30 dt), then drag
 *   takes drag × π(size/2)² × speed² × dt off the speed (with both multipliers on), the result is written back
 *   as total - animated, and position += total × dt (semi-implicit Euler); rotation += angular velocity × dt;
 * - rate and burst emission happen at their exact times; a newborn particle is advanced by the rest of its step;
 *   looping systems repeat their bursts every cycle;
 * - texture sheets: frame = floor(frac(startFrame + frameOverTime(frac(age × cycles))) × frames).
 * Everything runs in the system's own space (all 62 simulate in Local space) at a fixed 1/60 s step, with a
 * seeded generator, so the same moment always shows the same particles however it was reached. Unity's random
 * streams aren't reproduced, only their distributions. The story's tears simulate in World space on a moving face
 * (`new SystemSim(sys, seed, true)` + setEmitter each step), with Inherit Velocity's Current mode.
 */

export type Key = [number, number, number | null, number | null];
export interface Curve { s: number; k: number; kmin: number; max: Key[]; min: Key[] }
export type MinMax = Curve | number;
export interface Gradient { c: number[][]; a: number[][]; mode: number }
export interface MinMaxColor { s: number; max: number[]; min: number[]; gmax: Gradient; gmin: Gradient }
type V3 = [number, number, number];

export interface SystemJson {
  path: string;
  /** Venue systems (stage-fx): the objects above it the scene stores inactive, which a timeline has to switch on. */
  inactive?: string[];
  windows: [number, number][];
  pos: V3; rot: [number, number, number, number]; scale: V3;
  duration: number; looping: boolean; prewarm: boolean; delay: MinMax; sim: number; scaling: number;
  life: MinMax; speed: MinMax; size: MinMax; size3D: boolean; sizeY: MinMax; sizeZ: MinMax;
  rotation: MinMax; rotation3D: boolean;
  /** 3D start rotation's other two angles (radians, Unity's Euler order), where rotation3D is on; exports before 2026-12-26
   * leave them out. */
  rotationX?: MinMax; rotationY?: MinMax;
  flip: number; color: MinMaxColor; gravity: MinMax; max: number;
  emission: { on: boolean; rate: MinMax; bursts: [number, MinMax, number, number, number][]; far?: MinMax };
  shape: {
    type: number; angle: number; radius: number; thickness: number; arc: number; length: number;
    pos: V3; rot: V3; scale: V3;
    /** Donut: the tube's radius */
    donut?: number;
    /** The rest of the module, for School Idol Stage's cut-ins. The live exports have some of it by other names, unused: honouring it
     * there would change lives already checked against their videos.
     * arc, radius: 3 Burst Spread, a burst's particles evenly round the arc or along the edge (the other modes are random here);
     * random, out: how far directions lean to a random one, and to straight out from the shape's middle;
     * off: how far away particles may start */
    how?: { arc: number; radius: number; random: number; out: number; off: number };
    /** MeshRenderer shape (13), Triangle placement: the renderer's mesh in the simulation's space, 9 floats a triangle */
    meshTris?: number[];
    /** Use Mesh Colors without vertex colours: the renderer material's colour, on every particle's start colour */
    meshColor?: number[];
  } | null;
  /** Unity's Noise module: the turbulence's strength per axis (units/s), frequency, octaves, scroll speed. */
  noise?: {
    x: MinMax; y: MinMax; z: MinMax; sep: boolean; freq: number; damping: boolean; octaves: number; octaveMul: number;
    octaveScale: number; scroll: MinMax; remap: MinMax | null; pos: MinMax;
  };
  velocity?: { x: MinMax; y: MinMax; z: MinMax; orbital: MinMax[]; offset: MinMax[]; radial: MinMax; world: boolean };
  limit?: { mag: MinMax; x: MinMax; y: MinMax; z: MinMax; sep: boolean; dampen: number; drag: MinMax; mulSize: boolean; mulVel: boolean };
  force?: { x: MinMax; y: MinMax; z: MinMax; world: boolean; perFrame: boolean };
  /** Inherit Velocity, Current mode (World space only): the emitter's velocity × curve(age) on every particle each step */
  inherit?: { mode: number; curve: MinMax };
  colorOverLife?: MinMaxColor;
  sizeOverLife?: { x: MinMax; y: MinMax; z: MinMax; sep: boolean };
  rotationOverLife?: { x: MinMax; y: MinMax; z: MinMax; sep: boolean };
  uv?: { tilesX: number; tilesY: number; anim: number; rowMode: number; row: number; frame: MinMax; start: MinMax; cycles: number };
  renderer: { mode: number; align: number; lenScale: number; velScale: number; maxSize?: number; minSize?: number; mesh: string | null };
  material: {
    name: string; tex: string; emissionTex: string | null; st: number[]; base: number[]; emission: number[] | null;
    src: number; dst: number; cutoff: number | null; cull: number;
  };
}

export const STEP = 1 / 60;

const quintic = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerpN = (a: number, b: number, t: number) => a + (b - a) * t;
function latticeHash(i: number, j: number, k: number, seed: number): number {
  let n = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 2147483647) ^ Math.imul(seed, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

/** Smooth 3D value noise in [-1, 1] (quintic interpolation of hashed lattice values). */
function valueNoise(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const ux = quintic(x - xi), uy = quintic(y - yi), uz = quintic(z - zi);
  const h = latticeHash;
  const v = lerpN(
    lerpN(lerpN(h(xi, yi, zi, seed), h(xi + 1, yi, zi, seed), ux), lerpN(h(xi, yi + 1, zi, seed), h(xi + 1, yi + 1, zi, seed), ux), uy),
    lerpN(lerpN(h(xi, yi, zi + 1, seed), h(xi + 1, yi, zi + 1, seed), ux), lerpN(h(xi, yi + 1, zi + 1, seed), h(xi + 1, yi + 1, zi + 1, seed), ux), uy),
    uz,
  );
  return v * 2 - 1;
}

const NOISE_OUT: V3 = [0, 0, 0];
/** Three decorrelated octave sums of valueNoise (one per axis), each about in [-1, 1], written into `out`. */
function turbulence(x: number, y: number, z: number, octaves: number, mul: number, scale: number, out: V3): V3 {
  out[0] = out[1] = out[2] = 0;
  let amp = 1, f = 1, norm = 0;
  for (let o = 0; o < Math.max(1, octaves); o++) {
    for (let k = 0; k < 3; k++) out[k] += valueNoise(x * f, y * f, z * f, k + 1) * amp;
    norm += amp;
    amp *= mul;
    f *= scale;
  }
  out[0] /= norm; out[1] /= norm; out[2] /= norm;
  return out;
}
const GRAVITY = 9.81;

/** mulberry32 */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A string's FNV-1a hash, for per-system seeds. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** AnimationCurve.Evaluate: unweighted Hermite keys, a null (infinite) slope holds the left key. */
export function evalKeys(keys: Key[], t: number): number {
  const n = keys.length;
  if (!n) return 0;
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys[n - 1][0]) return keys[n - 1][1];
  let i = 0;
  while (i < n - 2 && t > keys[i + 1][0]) i++;
  const [t0, v0, , o0] = keys[i];
  const [t1, v1, i1] = keys[i + 1];
  const dt = t1 - t0;
  if (dt <= 0 || o0 === null || i1 === null) return v0;
  const s = (t - t0) / dt, s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * v0 + (s3 - 2 * s2 + s) * o0 * dt + (s3 - s2) * i1 * dt + (-2 * s3 + 3 * s2) * v1;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const frac = (x: number) => x - Math.floor(x);

/** MinMaxCurve at t (0..1) with this particle's random r: constant, curve, two curves, two constants. */
export function mm(c: MinMax, t: number, r: number): number {
  if (typeof c === "number") return c;
  switch (c.s) {
    case 0: return c.k;
    case 1: return c.k * evalKeys(c.max, t);
    case 2: return c.k * lerp(evalKeys(c.min, t), evalKeys(c.max, t), r);
    case 3: return lerp(c.kmin, c.k, r);
  }
  return c.k;
}

/** The largest value a MinMaxCurve takes (sampled over its time and random range). */
export function maxOf(c: MinMax): number {
  let m = 0;
  for (let i = 0; i <= 10; i++) for (const r of [0, 1]) m = Math.max(m, mm(c, i / 10, r));
  return m;
}

/** True when a MinMaxCurve is anywhere other than 0 (sampled over its time and random range). */
function nonZero(c: MinMax): boolean {
  for (let i = 0; i <= 10; i++) for (const r of [0, 1]) if (mm(c, i / 10, r) !== 0) return true;
  return false;
}

/** True when a MinMaxCurve doesn't change over its time (a particle can keep its value). */
const constant = (c: MinMax) => typeof c === "number" || c.s === 0 || c.s === 3;

function gradient(g: Gradient, t: number, out: number[]) {
  const pick = (keys: number[][], n: number, o: number) => {
    if (!keys.length) {
      for (let k = 0; k < n; k++) out[o + k] = 1;
      return;
    }
    if (t <= keys[0][0]) {
      for (let k = 0; k < n; k++) out[o + k] = keys[0][k + 1];
      return;
    }
    for (let i = 1; i < keys.length; i++) {
      if (t <= keys[i][0]) {
        const a = keys[i - 1], b = keys[i];
        const u = g.mode === 1 ? 1 : (t - a[0]) / Math.max(1e-6, b[0] - a[0]); // 1 Fixed: the next key's
        for (let k = 0; k < n; k++) out[o + k] = lerp(a[k + 1], b[k + 1], u);
        return;
      }
    }
    for (let k = 0; k < n; k++) out[o + k] = keys[keys.length - 1][k + 1];
  };
  pick(g.c, 3, 0);
  pick(g.a, 1, 3);
}

const tmpA = [0, 0, 0, 0], tmpB = [0, 0, 0, 0];
/** MinMaxGradient at t into out (rgba): colour, gradient, two colours, two gradients, random colour of a gradient. */
export function mmc(c: MinMaxColor, t: number, r: number, out: number[]) {
  switch (c.s) {
    case 1: gradient(c.gmax, t, out); return;
    case 2: for (let k = 0; k < 4; k++) out[k] = lerp(c.min[k], c.max[k], r); return;
    case 3:
      gradient(c.gmin, t, tmpA);
      gradient(c.gmax, t, tmpB);
      for (let k = 0; k < 4; k++) out[k] = lerp(tmpA[k], tmpB[k], r);
      return;
    case 4: gradient(c.gmax, r, out); return;
  }
  for (let k = 0; k < 4; k++) out[k] = c.max[k];
}

/** Quaternion.Euler (Unity applies z, then x, then y) as a 3×3 row-major matrix. */
function eulerMatrix(e: V3): number[] {
  const [x, y, z] = e.map((d) => (d * Math.PI) / 180);
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  // Ry · Rx · Rz
  return [
    cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx,
    cx * sz, cx * cz, -sx,
    -sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx,
  ];
}

export function quatMatrix(q: [number, number, number, number]): number[] {
  const [x, y, z, w] = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}

function mulV(m: number[], v: V3): V3 {
  return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
}

/** Rotate v about the axis-angle vector w (radians), Rodrigues; standard rotation matrices in Unity's axes. */
function rotateBy(v: V3, w: V3): V3 {
  const a = Math.hypot(w[0], w[1], w[2]);
  if (a < 1e-12) return v;
  const k: V3 = [w[0] / a, w[1] / a, w[2] / a];
  const c = Math.cos(a), s = Math.sin(a);
  const d = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  const x: V3 = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
  return [v[0] * c + x[0] * s + k[0] * d * (1 - c), v[1] * c + x[1] * s + k[1] * d * (1 - c), v[2] * c + x[2] * s + k[2] * d * (1 - c)];
}

export interface Particle {
  pos: V3; vel: V3; anim: V3; total: V3;
  age: number; life: number; rot: number; angVel: number;
  /** -1 for the share of particles Flip Rotation turns the other way */
  spin: number;
  size0: V3; color0: number[]; force: V3;
  /** 3D start rotation about x and y, where the system has one, plus Rotation over Lifetime's spin on those axes so far */
  rotXY?: [number, number];
  /** its sub-emitters: the age they've been played to, where it was then, how far it's gone */
  carried?: { age: number; at: V3; far: number };
  /** its trail's points, the newest last: place and time */
  trail?: { p: V3; t: number }[];
  /** this particle's randoms for the over-lifetime curves */
  r: Float32Array; row: number;
}

/**
 * Module values a timeline's AnimationTrack sets on a system (stageLighting.ts particleValues), by Unity's property path:
 * [value, weight], what the weight leaves being the system's own.
 */
export type SimMods = Map<string, [number, number]>;

/**
 * A MinMaxCurve with the track's values in: `<prefix>.scalar` is a constant's value or the upper of two random constants,
 * `<prefix>.minScalar` the lower (Unity's animation bindings). Curves (whose scalar multiplies them) are left as they are:
 * none of the animated systems has one.
 */
function modded(c: MinMax, mods: SimMods | null, prefix: string): MinMax {
  if (!mods || typeof c === "number" || (c.s !== 0 && c.s !== 3)) return c;
  const hi = mods.get(`${prefix}.scalar`), lo = mods.get(`${prefix}.minScalar`);
  if (!hi && !lo) return c;
  const mix = (m: [number, number] | undefined, own: number) => (m ? m[0] * m[1] + own * (1 - m[1]) : own);
  return { ...c, k: mix(hi, c.k), kmin: mix(lo, c.kmin) };
}

/** One ParticleSystem, simulated in its own space from Play() on. */
export class SystemSim {
  readonly sys: SystemJson;
  particles: Particle[] = [];
  /** The timeline's values for this step (VenueEffects sets them before each step), or null. */
  mods: SimMods | null = null;
  /** This step's curves with the mods in (step() works them out once). */
  private cur!: { base: boolean; rate: MinMax; life: MinMax; gravity: MinMax; noise: MinMax | null; shapePos: V3 | null };
  /** seconds since Play() */
  time = 0;
  private rand: () => number;
  private delay = 0;
  private rateAcc = 0;
  private bursts: number[] = [];
  private loops = 0;
  /** local ↔ world: rotation × scale, and the inverse rotation (world vectors into the simulation space) */
  readonly R: number[];
  private invR!: number[];
  private gravityLocal!: V3;
  private shapeR: number[] | null;
  /** the mesh shape's cumulative triangle areas (a triangle is picked in proportion to its area) */
  private triCdf: Float64Array | null = null;
  scaleMag = 1;
  /** Rotation over Lifetime spins particles on x or y (separate axes) */
  readonly spinsXY: boolean;

  private seed: number;
  /**
   * World simulation space (the story's tears): the particles live in Unity world coordinates where they were born;
   * the emitter's pose now (setEmitter) places the new ones, turns its local-space vectors, and its velocity feeds
   * Inherit Velocity. The Velocity module's orbit and radial aren't placed on the moving emitter (no World system
   * uses them). The live viewer's World systems (stage 38's snow) still run as Local, on emitters that don't move.
   */
  private emitter: { pos: V3; R: number[]; vel: V3 } | null = null;
  /** Systems each particle carries from its birth on (Sub Emitters, Birth: School Idol Stage's cut-ins). */
  subs: SystemSim[] = [];
  /** one that's carried: it emits only where its carriers are */
  carriedOnly = false;
  private origin: V3 | null = null;
  /** Trails (Particles mode): how far a point must be from the last */
  trailStep: number | null = null;

  /** Steps of the prewarm still to play (reset("later"), warm()), and the start delay held back until it's done. */
  private prewarmLeft = 0;
  private heldDelay = 0;

  /** `prewarm`: as reset()'s. */
  constructor(sys: SystemJson, seed: number, world = false, prewarm: boolean | "later" = true) {
    this.sys = sys;
    this.seed = seed;
    if (world) this.emitter = { pos: [...sys.pos], R: quatMatrix(sys.rot), vel: [0, 0, 0] };
    this.R = world ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : quatMatrix(sys.rot);
    this.turned();
    this.shapeR = sys.shape ? eulerMatrix(sys.shape.rot) : null;
    const tris = sys.shape?.meshTris;
    if (tris?.length) {
      this.triCdf = new Float64Array(tris.length / 9);
      let acc = 0;
      for (let i = 0; i < this.triCdf.length; i++) {
        const o = i * 9;
        const n = cross([tris[o + 3] - tris[o], tris[o + 4] - tris[o + 1], tris[o + 5] - tris[o + 2]],
          [tris[o + 6] - tris[o], tris[o + 7] - tris[o + 1], tris[o + 8] - tris[o + 2]]);
        acc += Math.hypot(n[0], n[1], n[2]) / 2;
        this.triCdf[i] = acc;
      }
    }
    const ro = sys.rotationOverLife;
    this.spinsXY = !!ro?.sep && (nonZero(ro.x) || nonZero(ro.y));
    this.rand = rng(seed);
    this.reset(prewarm);
  }

  /** What goes by the placement: world vectors (gravity, world-space forces) enter the simulation space through the inverse rotation and scale. */
  private turned() {
    const R = this.R, s = this.emitter ? [1, 1, 1] : this.sys.scale;
    this.invR = [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
    const g = mulV(this.invR, [0, -GRAVITY, 0]);
    this.gravityLocal = [g[0] / (s[0] || 1), g[1] / (s[1] || 1), g[2] / (s[2] || 1)];
    this.scaleMag = Math.abs(this.sys.scale[0]);
  }
  /** Local space: the system is somewhere else now, and its particles with it. */
  place(pos: V3, rot: [number, number, number, number], scale: V3) {
    Object.assign(this.sys, { pos, rot, scale });
    const r = quatMatrix(rot);
    for (let i = 0; i < 9; i++) this.R[i] = r[i];
    this.turned();
  }

  /**
   * How long Play's prewarm runs (seconds; 0 without one): as many whole cycles as its longest-lived particle needs
   * (Unity 2022.3, 2026-12-26: duration 5, lifetime 12, 4 a second starts with 48 particles, the oldest 11.8 s old).
   */
  get prewarmTime(): number {
    const s = this.sys;
    if (!s.prewarm || !s.looping) return 0;
    const d = Math.max(1e-6, s.duration);
    return Math.max(1, Math.ceil(maxOf(s.life) / d - 1e-6)) * d;
  }

  /**
   * Back to Play(); `prewarm` false skips the prewarm (a caller about to play a whole lifetime in anyway), "later" leaves
   * it to warm() (a caller spreading it over frames), which has to finish before step().
   */
  reset(prewarm: boolean | "later" = true) {
    this.particles = [];
    this.time = 0;
    this.rand = rng(this.seed);
    this.delay = mm(this.sys.delay, 0, this.rand());
    this.rateAcc = 0;
    this.bursts = this.sys.emission.bursts.map(() => 0);
    this.loops = 0;
    this.prewarmLeft = 0;
    if (prewarm && this.sys.prewarm && this.sys.looping) {
      // Prewarm: start as if it had already played for prewarmTime
      this.heldDelay = this.delay;
      this.delay = 0;
      this.prewarmLeft = Math.ceil(this.prewarmTime / STEP - 1e-6);
      if (prewarm === true) this.warm(Infinity);
    }
  }

  /** Plays the prewarm on until it's done (true) or performance.now() reaches `deadline`. */
  warm(deadline: number): boolean {
    while (this.prewarmLeft > 0) {
      if (deadline !== Infinity && performance.now() >= deadline) return false;
      this.step(STEP);
      if (--this.prewarmLeft > 0) continue;
      this.time = 0;
      this.delay = this.heldDelay;
      this.loops = 0;
      this.bursts = this.sys.emission.bursts.map(() => 0);
    }
    return true;
  }

  /** World space: the emitter's pose (Unity world) for the next step, and its velocity over that step (units/s). */
  setEmitter(pos: V3, rot: [number, number, number, number], vel: V3) {
    if (!this.emitter) return;
    this.emitter.pos = pos;
    this.emitter.R = quatMatrix(rot);
    this.emitter.vel = vel;
  }

  /** The system's rotation in the world now (a Local-aligned renderer's axes). */
  get systemRotation(): number[] {
    return this.emitter?.R ?? this.R;
  }

  /** World space: a vector in the emitter's space (its rotation and scale now) into the world. */
  private emitterToWorld(v: V3): V3 {
    const s = this.sys.scale;
    return mulV(this.emitter!.R, [v[0] * s[0], v[1] * s[1], v[2] * s[2]]);
  }

  private toLocal(v: V3, world: boolean): V3 {
    if (this.emitter) return world ? v : this.emitterToWorld(v);
    if (!world) return v;
    const l = mulV(this.invR, v), s = this.sys.scale;
    return [l[0] / s[0], l[1] / s[1], l[2] / s[2]];
  }

  /** Emission time (seconds since the delay ended) -> normalized system time for the main and emission curves. */
  private norm(tau: number) {
    const d = Math.max(1e-6, this.sys.duration);
    return this.sys.looping ? frac(tau / d) : Math.min(1, tau / d);
  }

  private applyMods() {
    const s = this.sys, m = this.mods;
    if (!m && this.cur?.base) return; // no track values: the system's own curves, worked out once
    this.cur = {
      base: !m,
      rate: modded(s.emission.rate, m, "EmissionModule.rateOverTime"),
      life: modded(s.life, m, "InitialModule.startLifetime"),
      gravity: modded(s.gravity, m, "InitialModule.gravityModifier"),
      noise: s.noise ? modded(s.noise.x, m, "NoiseModule.strength") : null,
      shapePos: s.shape && m ? s.shape.pos.map((v, k) => {
        const x = m.get(`ShapeModule.m_Position.${"xyz"[k]}`);
        return x ? x[0] * x[1] + v * (1 - x[1]) : v;
      }) as V3 : s.shape?.pos ?? null,
    };
  }

  step(dt: number) {
    const s = this.sys;
    this.applyMods();
    const t0 = this.time - this.delay, t1 = t0 + dt;
    this.time += dt;
    // step and drop the dead in place (no new array per step: catching up after a seek runs thousands)
    const ps = this.particles;
    let live = 0;
    for (let i = 0; i < ps.length; i++) {
      this.stepParticle(ps[i], dt);
      if (ps[i].age < ps[i].life - 1e-6) ps[live++] = ps[i];
    }
    ps.length = live;
    this.emit(t0, t1);
    if (this.subs.length) for (const p of this.particles) this.carry(p);
    if (this.trailStep !== null) {
      for (const p of this.particles) {
        const line = (p.trail ??= []);
        const last = line[line.length - 1];
        if (!last || Math.hypot(p.pos[0] - last.p[0], p.pos[1] - last.p[1], p.pos[2] - last.p[2]) >= this.trailStep) line.push({ p: [p.pos[0], p.pos[1], p.pos[2]], t: this.time });
      }
    }
  }

  /** What `p` carries, played from where it was last to its age now, at its place. */
  private carry(p: Particle) {
    const c = (p.carried ??= { age: 0, at: [...p.pos], far: 0 });
    const [a, b] = [c.age, p.age];
    const at = this.toWorld(p.pos);
    const moved = Math.hypot(p.pos[0] - c.at[0], p.pos[1] - c.at[1], p.pos[2] - c.at[2]) * this.scaleMag;
    for (const sub of this.subs) sub.emitAt(at, a, b, c.far, c.far + moved);
    c.age = b;
    c.at = [...p.pos];
    c.far += moved;
  }
  /** As a carried system: what one carrier of this age (from `a` to `b`, having gone `far0` to `far1`) gives off, at `at` in the world. */
  private emitAt(at: V3, a: number, b: number, far0: number, far1: number) {
    const s = this.sys, d = s.duration;
    const end = s.looping ? b : Math.min(b, d);
    if (!s.emission.on || end <= a) return;
    this.applyMods();
    if (this.emitter) this.emitter.pos = at;
    else {
      const l = mulV(this.invR, [at[0] - s.pos[0], at[1] - s.pos[1], at[2] - s.pos[2]]);
      this.origin = [l[0] / s.scale[0], l[1] / s.scale[1], l[2] / s.scale[2]];
    }
    for (const [bt, count, cycles, interval, prob] of s.emission.bursts) {
      for (let c = Math.floor(a / d) * d; c < end; c += d) {
        for (let n = 0; cycles <= 0 || n < cycles; n++) {
          const when = c + bt + n * Math.max(interval, 1e-4);
          if (when >= end || when - c >= d) break;
          if (when < a || this.rand() > prob) continue;
          const all = Math.round(mm(count, this.norm(when), this.rand()));
          for (let k = 0; k < all; k++) this.spawn(when, b, k, all);
        }
        if (!s.looping) break;
      }
    }
    const rate = mm(this.cur.rate, this.norm(a), 0.5);
    for (let k = Math.floor(rate * a) + 1; rate > 0 && k <= rate * end; k++) this.spawn(k / rate, b);
    const each = s.emission.far ? mm(s.emission.far, this.norm(a), 0.5) : 0;
    for (let k = Math.floor(each * far0) + 1; each > 0 && k <= each * far1; k++) this.spawn(b, b);
    this.origin = null;
  }

  private emit(t0: number, t1: number) {
    const s = this.sys;
    if (t1 <= 0 || !s.emission.on || this.carriedOnly) return;
    const a = Math.max(0, t0);
    const d = s.duration;
    const end = s.looping ? t1 : Math.min(t1, d);
    if (end <= a) return;
    // bursts: every cycle of a looping system, in [a, end)
    for (;;) {
      const cycle = this.loops * d;
      if (cycle >= end) break;
      s.emission.bursts.forEach((b, i) => {
        const [bt, count, cycles, interval, prob] = b;
        for (;;) {
          const n = this.bursts[i];
          if (cycles > 0 && n >= cycles) break;
          const at = cycle + bt + n * Math.max(interval, 1e-4);
          if (at >= end || (at - cycle >= d && s.looping)) break;
          if (at >= a - 1e-9 && this.rand() <= prob) {
            const c = Math.round(mm(count, this.norm(at), this.rand()));
            for (let k = 0; k < c; k++) this.spawn(at, t1, k, c);
          }
          this.bursts[i]++;
        }
      });
      if (!s.looping || cycle + d >= end) break;
      this.loops++;
      this.bursts = this.bursts.map(() => 0);
    }
    // rate: births where the running count crosses a whole number
    const rate = mm(this.cur.rate, this.norm(a), this.rand());
    if (rate > 0) {
      const acc0 = this.rateAcc, acc1 = acc0 + rate * (end - a);
      for (let k = Math.floor(acc0) + 1; k <= acc1; k++) this.spawn(a + (k - acc0) / rate, t1);
      this.rateAcc = acc1;
    }
  }

  /** a direction, any as likely */
  private anywhere(): V3 {
    const z = this.rand() * 2 - 1, a = this.rand() * Math.PI * 2, r = Math.sqrt(1 - z * z);
    return [r * Math.cos(a), r * Math.sin(a), z];
  }

  /** A particle born at emission time `at`, advanced to the end of the step (`until`); `nth` of the `among` its burst has. */
  private spawn(at: number, until: number, nth = 0, among = 0) {
    const s = this.sys;
    if (this.particles.length >= s.max) return;
    const R = this.rand, t = this.norm(at);
    let lp: V3 = [0, 0, 0], ld: V3 = [0, 0, 1];
    const sh = s.shape;
    if (sh) {
      const arc = (sh.how?.arc === 3 && among ? nth / (sh.arc < 360 ? Math.max(1, among - 1) : among) : R()) * (sh.arc / 360) * Math.PI * 2;
      const tan = Math.tan((sh.angle * Math.PI) / 180);
      if (sh.type === 0 || sh.type === 1 || sh.type === 2 || sh.type === 3) {
        // sphere / hemisphere (+z), shells on the surface
        const z = sh.type >= 2 ? R() : R() * 2 - 1, ph = R() * Math.PI * 2, rx = Math.sqrt(Math.max(0, 1 - z * z));
        ld = [rx * Math.cos(ph), rx * Math.sin(ph), z];
        const inner = (1 - sh.thickness) ** 3;
        const r = sh.type === 1 || sh.type === 3 ? sh.radius : sh.radius * Math.cbrt(lerp(inner, 1, R()));
        lp = [ld[0] * r, ld[1] * r, ld[2] * r];
      } else if (sh.type === 4 || sh.type === 7 || sh.type === 8 || sh.type === 9) {
        // cone: uniform over its base disc (4, 7 the rim; r = R √lerp(1 - thickness, 1, u)), the direction leaning
        // out in proportion to the radius; the volume (8, 9) adds a uniform distance along that direction
        const shell = sh.type === 7 || sh.type === 9;
        const f = shell ? 1 : Math.sqrt(lerp(1 - sh.thickness, 1, R()));
        const q = [Math.cos(arc), Math.sin(arc)];
        lp = [q[0] * f * sh.radius, q[1] * f * sh.radius, 0];
        const dir: V3 = [q[0] * f * tan, q[1] * f * tan, 1];
        if (sh.type >= 8) {
          const h = (R() * sh.length) / Math.hypot(dir[0], dir[1], 1);
          lp = [lp[0] + dir[0] * h, lp[1] + dir[1] * h, h];
        }
        ld = dir;
      } else if (sh.type === 5 || sh.type === 15 || sh.type === 16) {
        lp = [R() - 0.5, R() - 0.5, R() - 0.5];
        if (sh.type === 15) lp[Math.floor(R() * 3)] = R() < 0.5 ? -0.5 : 0.5;
        // box edges: one of the three ways, as often each, whatever their lengths (Unity 2022.3, 2026-12-24)
        if (sh.type === 16) {
          const along = Math.floor(R() * 3);
          for (let k = 0; k < 3; k++) if (k !== along) lp[k] = R() < 0.5 ? -0.5 : 0.5;
        }
      } else if (sh.type === 10 || sh.type === 11) {
        const r = sh.type === 11 ? sh.radius : sh.radius * Math.sqrt(lerp(1 - sh.thickness, 1, R()));
        ld = [Math.cos(arc), Math.sin(arc), 0];
        lp = [ld[0] * r, ld[1] * r, 0];
      } else if (sh.type === 12) {
        // single-sided edge: along x, heading up
        lp = [((sh.how?.radius === 3 && among ? nth / Math.max(1, among - 1) : R()) * 2 - 1) * sh.radius, 0, 0];
        ld = [0, 1, 0];
      } else if (sh.type === 18) {
        // rectangle in the xy plane, heading along z (Unity 2022.3, 2026-12-24: its thickness changes nothing)
        lp = [R() - 0.5, R() - 0.5, 0];
      } else if (sh.type === 17) {
        // donut: a ring of `radius` in the xy plane, the tube of `donut` round it (filled by thickness); out from the tube's centre
        const q: V3 = [Math.cos(arc), Math.sin(arc), 0];
        const ph = R() * Math.PI * 2, tr = (sh.donut ?? 0) * Math.sqrt(lerp(1 - sh.thickness, 1, R()));
        ld = [q[0] * Math.cos(ph), q[1] * Math.cos(ph), Math.sin(ph)];
        lp = [q[0] * sh.radius + ld[0] * tr, q[1] * sh.radius + ld[1] * tr, ld[2] * tr];
      } else if (sh.type === 13 && this.triCdf && sh.meshTris) {
        // mesh renderer, Triangle placement: a point uniform over the surface, along the triangle's normal
        const cdf = this.triCdf, u = R() * cdf[cdf.length - 1];
        let lo = 0, hi = cdf.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (cdf[mid] < u) lo = mid + 1;
          else hi = mid;
        }
        const t = sh.meshTris, o = lo * 9;
        let b1 = R(), b2 = R();
        if (b1 + b2 > 1) { b1 = 1 - b1; b2 = 1 - b2; }
        const e1: V3 = [t[o + 3] - t[o], t[o + 4] - t[o + 1], t[o + 5] - t[o + 2]];
        const e2: V3 = [t[o + 6] - t[o], t[o + 7] - t[o + 1], t[o + 8] - t[o + 2]];
        lp = [t[o] + e1[0] * b1 + e2[0] * b2, t[o + 1] + e1[1] * b1 + e2[1] * b2, t[o + 2] + e1[2] * b1 + e2[2] * b2];
        ld = cross(e1, e2);
      }
      if (sh.how?.out) {
        const [l, k] = [Math.hypot(lp[0], lp[1], lp[2]), Math.hypot(ld[0], ld[1], ld[2]) || 1];
        if (l > 1e-9) ld = [0, 1, 2].map((i) => lerp(ld[i] / k, lp[i] / l, sh.how!.out)) as V3;
      }
      if (sh.how?.off) {
        const d = this.anywhere(), far = sh.how.off * Math.cbrt(R());
        lp = [lp[0] + d[0] * far, lp[1] + d[1] * far, lp[2] + d[2] * far];
      }
      // the shape's own transform, T(pos) · R(rot) · S(scale), on the position and the direction alike (a
      // flattened cone fans out wider); a box's scale is its size
      lp = mulV(this.shapeR!, [lp[0] * sh.scale[0], lp[1] * sh.scale[1], lp[2] * sh.scale[2]]);
      const pos = this.cur.shapePos ?? sh.pos;
      lp = [lp[0] + pos[0], lp[1] + pos[1], lp[2] + pos[2]];
      ld = mulV(this.shapeR!, [ld[0] * sh.scale[0], ld[1] * sh.scale[1], ld[2] * sh.scale[2]]);
    }
    if (sh?.how?.random && !(sh.type === 4 && !sh.angle)) { // (a cone without an angle stays straight: Unity 2022.3, 2026-12-24)
      const d = this.anywhere(), k = Math.hypot(ld[0], ld[1], ld[2]) || 1;
      ld = [0, 1, 2].map((i) => lerp(ld[i] / k, d[i], sh.how!.random)) as V3;
    }
    if (this.origin) lp = [lp[0] + this.origin[0], lp[1] + this.origin[1], lp[2] + this.origin[2]];
    const dl = Math.hypot(ld[0], ld[1], ld[2]) || 1;
    const speed = mm(s.speed, t, R());
    const size = mm(s.size, t, R());
    const sizeY = s.size3D ? mm(s.sizeY, t, R()) : size;
    const sizeZ = s.size3D ? mm(s.sizeZ, t, R()) : size;
    const color = [1, 1, 1, 1];
    mmc(s.color, t, R(), color);
    const mc = sh?.type === 13 ? sh.meshColor : undefined;
    if (mc) for (let k = 0; k < 4; k++) color[k] *= mc[k];
    const spin = s.flip > 0 && R() < s.flip ? -1 : 1; // Flip Rotation: this share spins the other way
    const rot = mm(s.rotation, t, R()) * spin;
    const r = new Float32Array(10);
    for (let i = 0; i < r.length; i++) r[i] = R();
    const f = s.force;
    const force: V3 = f
      ? this.toLocal([mm(f.x, 0, r[6]), mm(f.y, 0, r[7]), mm(f.z, 0, r[8])], f.world)
      : [0, 0, 0];
    const ro = s.rotationOverLife;
    let vel: V3 = [(ld[0] / dl) * speed, (ld[1] / dl) * speed, (ld[2] / dl) * speed];
    const em = this.emitter;
    if (em) {
      // World space: born where the emitter is now, and keeps that place and heading in the world
      const w = this.emitterToWorld(lp);
      lp = [w[0] + em.pos[0], w[1] + em.pos[1], w[2] + em.pos[2]];
      vel = this.emitterToWorld(vel);
    }
    const p: Particle = {
      pos: lp, vel, anim: [0, 0, 0], total: [0, 0, 0],
      age: 0, life: mm(this.cur.life, t, R()), rot, angVel: ro && constant(ro.z) ? mm(ro.z, 0, r[9]) * spin : 0, spin,
      size0: [size, sizeY, sizeZ], color0: color, force, r,
      // (Flip Rotation isn't applied to these, though it is to their spin: none of the systems turned in 3D flips, so how
      // Unity does it wasn't measured); without a
      // 3D start rotation, separate-axis spin on x or y still turns it in 3D, from 0 (Unity 2022.3, 2026-12-26, #615)
      rotXY: s.rotationX !== undefined && s.rotationY !== undefined ? [mm(s.rotationX, t, R()), mm(s.rotationY, t, R())]
        : this.spinsXY ? [0, 0] : undefined,
      row: s.uv && s.uv.anim === 1 ? (s.uv.rowMode === 1 ? Math.floor(R() * s.uv.tilesY) : s.uv.row) : 0,
    };
    p.total = [...p.vel];
    this.stepParticle(p, Math.max(0, until - at));
    if (p.age < p.life - 1e-6) this.particles.push(p);
  }

  /** Current size of a particle at normalized age a: [x, y, z]. */
  size(p: Particle, a: number): V3 {
    const so = this.sys.sizeOverLife;
    if (!so) return p.size0;
    const kx = mm(so.x, a, p.r[1]);
    return [p.size0[0] * kx, p.size0[1] * (so.sep ? mm(so.y, a, p.r[1]) : kx), p.size0[2] * (so.sep ? mm(so.z, a, p.r[1]) : kx)];
  }

  private stepParticle(p: Particle, dt: number) {
    const s = this.sys;
    p.age += dt;
    if (p.age >= p.life - 1e-6) return;
    const a = p.age / p.life;
    const g = mm(this.cur.gravity, this.norm(Math.max(0, this.time - this.delay)), p.r[4]);
    let fx = 0, fy = 0, fz = 0;
    if (s.force) {
      const f = s.force;
      // (a World system's local-space force turns with the emitter as it is now)
      const v = f.perFrame || !(constant(f.x) && constant(f.y) && constant(f.z)) || (this.emitter && !f.world)
        ? this.toLocal([mm(f.x, a, f.perFrame ? this.rand() : p.r[6]), mm(f.y, a, f.perFrame ? this.rand() : p.r[7]), mm(f.z, a, f.perFrame ? this.rand() : p.r[8])], f.world)
        : p.force;
      fx = v[0]; fy = v[1]; fz = v[2];
    }
    const gl = this.gravityLocal;
    p.vel[0] += (gl[0] * g + fx) * dt;
    p.vel[1] += (gl[1] * g + fy) * dt;
    p.vel[2] += (gl[2] * g + fz) * dt;
    // animated velocity: linear + radial, and the orbit's tangential velocity, which the speed limit counts
    // (so a limited particle barely orbits); the orbit itself turns the position about the offset centre
    let ax = 0, ay = 0, az = 0, ox = 0, oy = 0, oz = 0;
    const v = s.velocity;
    if (v) {
      const c: V3 = [mm(v.offset[0], a, p.r[0]), mm(v.offset[1], a, p.r[1]), mm(v.offset[2], a, p.r[2])];
      const w: V3 = [mm(v.orbital[0], a, p.r[0]), mm(v.orbital[1], a, p.r[1]), mm(v.orbital[2], a, p.r[2])];
      const d: V3 = [p.pos[0] - c[0], p.pos[1] - c[1], p.pos[2] - c[2]];
      if (w[0] || w[1] || w[2]) {
        ox = w[1] * d[2] - w[2] * d[1]; oy = w[2] * d[0] - w[0] * d[2]; oz = w[0] * d[1] - w[1] * d[0];
        const q = rotateBy(d, [w[0] * dt, w[1] * dt, w[2] * dt]);
        p.pos[0] = q[0] + c[0]; p.pos[1] = q[1] + c[1]; p.pos[2] = q[2] + c[2];
      }
      const lin = this.toLocal([mm(v.x, a, p.r[0]), mm(v.y, a, p.r[1]), mm(v.z, a, p.r[2])], v.world);
      ax = lin[0]; ay = lin[1]; az = lin[2];
      const rad = mm(v.radial, a, p.r[3]);
      if (rad) {
        const l = Math.hypot(d[0], d[1], d[2]);
        if (l > 1e-9) { ax += (d[0] / l) * rad; ay += (d[1] / l) * rad; az += (d[2] / l) * rad; }
      }
    }
    const iv = s.inherit;
    if (iv?.mode === 1 && this.emitter) {
      // Inherit Velocity, Current: the emitter's velocity this step × the curve, animated velocity (gone the step the
      // emitter stops) that the speed limit counts in the total (Unity 2022.3, the tears' chin splash moved on a path)
      // its own random, decorrelated from the velocity module's slot it's derived from (as the noise module's)
      const k = mm(iv.curve, a, frac(p.r[0] * 15485.863)), ev = this.emitter.vel;
      ax += ev[0] * k; ay += ev[1] * k; az += ev[2] * k;
    }
    let tx = p.vel[0] + ax + ox, ty = p.vel[1] + ay + oy, tz = p.vel[2] + az + oz;
    const lim = s.limit;
    if (lim) {
      const keep = Math.pow(1 - lim.dampen, dt * 30); // the excess over the limit left after this step
      if (lim.sep) {
        // Separate Axes: each component against its own limit
        const clamp = (x: number, m: number) => (Math.abs(x) > m ? Math.sign(x) * (m + (Math.abs(x) - m) * keep) : x);
        tx = clamp(tx, mm(lim.x, a, p.r[5])); ty = clamp(ty, mm(lim.y, a, p.r[5])); tz = clamp(tz, mm(lim.z, a, p.r[5]));
      }
      let sp = Math.hypot(tx, ty, tz);
      const m = mm(lim.mag, a, p.r[5]);
      if (!lim.sep && sp > m && sp > 1e-9) {
        const ns = m + (sp - m) * keep;
        tx *= ns / sp; ty *= ns / sp; tz *= ns / sp;
        sp = ns;
      }
      let drag = mm(lim.drag, a, p.r[5]);
      if (drag > 0 && sp > 1e-9) {
        if (lim.mulSize) drag *= Math.PI * (this.size(p, a)[0] / 2) ** 2;
        if (lim.mulVel) drag *= sp * sp;
        const k = Math.max(0, sp - drag * dt) / sp;
        tx *= k; ty *= k; tz *= k;
      }
      p.vel[0] = tx - ax - ox; p.vel[1] = ty - ay - oy; p.vel[2] = tz - az - oz;
    }
    p.anim[0] = ax + ox; p.anim[1] = ay + oy; p.anim[2] = az + oz;
    p.total[0] = tx; p.total[1] = ty; p.total[2] = tz;
    // the orbit already moved the position: the rest of the velocity carries it on
    p.pos[0] += (tx - ox) * dt; p.pos[1] += (ty - oy) * dt; p.pos[2] += (tz - oz) * dt;
    const nz = s.noise;
    if (nz) {
      // Noise module (approximated: smooth value noise, not Unity's own): a drift by the field at the particle's
      // place, on top of its velocity; the strength curves by age, picked per particle
      // its own random picks, decorrelated from the force module's slots they're derived from (adding slots would
      // shift every later draw of every system)
      const rs = frac(p.r[7] * 7919.123), ra = frac(p.r[8] * 104729.71);
      const amt = mm(nz.pos, a, ra);
      const kx = mm(this.cur.noise ?? nz.x, a, rs);
      const ky = nz.sep ? mm(nz.y, a, rs) : kx, kz = nz.sep ? mm(nz.z, a, rs) : kx;
      const sc = mm(nz.scroll, a, 0) * this.time;
      const n = turbulence(p.pos[0] * nz.freq + sc, p.pos[1] * nz.freq, p.pos[2] * nz.freq, nz.octaves, nz.octaveMul, nz.octaveScale, NOISE_OUT);
      if (nz.remap) for (let k = 0; k < 3; k++) n[k] = mm(nz.remap, (n[k] + 1) / 2, 0);
      p.pos[0] += n[0] * kx * amt * dt; p.pos[1] += n[1] * ky * amt * dt; p.pos[2] += n[2] * kz * amt * dt;
    }
    const ro = s.rotationOverLife;
    if (ro) p.rot += (constant(ro.z) ? p.angVel : mm(ro.z, a, p.r[9]) * p.spin) * dt;
    if (ro?.sep && p.rotXY) {
      // separate axes on a 3D rotation: each axis's spin adds to its Euler angle (Unity 2022.3, 2026-12-26), with randoms
      // of its own (decorrelated from z's slot, as the noise module's)
      p.rotXY[0] += mm(ro.x, a, frac(p.r[9] * 7919.123)) * p.spin * dt;
      p.rotXY[1] += mm(ro.y, a, frac(p.r[9] * 104729.71)) * p.spin * dt;
    }
  }

  /** Texture-sheet frame of a particle at normalized age a: [column, row from the top]. */
  frame(p: Particle, a: number): [number, number] {
    const uv = this.sys.uv;
    if (!uv) return [0, 0];
    const v = frac(mm(uv.start, 0, p.r[2]) + mm(uv.frame, frac(a * uv.cycles), p.r[3]));
    if (uv.anim === 1) return [Math.min(uv.tilesX - 1, Math.floor(v * uv.tilesX)), p.row];
    const n = uv.tilesX * uv.tilesY;
    const f = Math.min(n - 1, Math.floor(v * n));
    return [f % uv.tilesX, Math.floor(f / uv.tilesX)];
  }

  /** Simulation space -> Unity world: pos + R × (scale ⊙ p). */
  toWorld(p: V3): V3 {
    if (this.emitter) return [p[0], p[1], p[2]];
    const s = this.sys.scale, o = this.sys.pos;
    const w = mulV(this.R, [p[0] * s[0], p[1] * s[1], p[2] * s[2]]);
    return [w[0] + o[0], w[1] + o[1], w[2] + o[2]];
  }

  vectorToWorld(v: V3): V3 {
    if (this.emitter) return [v[0], v[1], v[2]];
    const s = this.sys.scale;
    return mulV(this.R, [v[0] * s[0], v[1] * s[1], v[2] * s[2]]);
  }
}

/** A camera in Unity world space: position, its right / up / forward axes, and tan(vertical fov / 2). */
export interface CameraBasis { pos: V3; right: V3; up: V3; fwd: V3; tanHalfFov?: number;
  /** width / height; with it a particle's size limits go by the view's width (capSize) */
  aspect?: number }

/**
 * The renderer's Min / Max Particle Size: a billboard's size at least / at most this fraction of the view's width at the
 * particle's depth (along the camera's forward axis, not its distance). Measured with ParticleSystemRenderer.BakeMesh,
 * Unity 2022.3, 2026-12-26, at 450 × 800, 1000 × 800 and 1600 × 900: the camera's aspect decides, a particle at (6, 0, 8)
 * is limited as one 8 ahead, horizontal and vertical billboards are then drawn at size / √2, stretched ones are limited
 * across and keep their length, and mesh particles aren't limited at all. Without an aspect it's the view's height.
 */
function capSize(sim: SystemSim, c: V3, cam: CameraBasis, size: number): number {
  const { maxSize: max, minSize: min = 0 } = sim.sys.renderer;
  if (!cam.tanHalfFov) return size;
  const depth = (c[0] - cam.pos[0]) * cam.fwd[0] + (c[1] - cam.pos[1]) * cam.fwd[1] + (c[2] - cam.pos[2]) * cam.fwd[2];
  const view = 2 * Math.max(0, depth) * cam.tanHalfFov * (cam.aspect ?? 1);
  return Math.max(max === undefined ? size : Math.min(size, max * view), min * view);
}

const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const scaleV = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function norm(a: V3): V3 {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}

/**
 * The quad Unity draws for a billboard-type particle (render modes 0-3), in Unity world space: the corner at
 * uv (0, 0) and the vectors to uv (1, 0) and (0, 1). Measured with ParticleSystemRenderer.BakeMesh:
 * - 0 Billboard: in the camera plane, u along the camera's right, turned clockwise on screen by the rotation (a 3D
 *   rotation tilts it out of that plane);
 * - 1 Stretched: from the particle (u = 0) back along its velocity (in 3D) for size y × lengthScale + speed ×
 *   velocityScale, size x wide across the view; the rotation doesn't apply;
 * - 2 Horizontal: in the world XZ plane (u along +x, v along +z), 3 Vertical: upright (v along +y) facing the
 *   camera, u along its right flattened; both turned by the rotation and drawn at size / √2.
 */
export function particleQuad(sim: SystemSim, p: Particle, cam: CameraBasis, out: { o: V3; u: V3; v: V3 }) {
  const r = sim.sys.renderer;
  const a = p.age / p.life;
  const [sx, sy] = sim.size(p, a);
  const k = sim.scaleMag;
  const c = sim.toWorld(p.pos);
  if (r.mode === 1) {
    const vel = sim.vectorToWorld(p.total);
    const speed = Math.hypot(vel[0], vel[1], vel[2]);
    const dir = speed > 1e-9 ? scaleV(vel, 1 / speed) : cam.up;
    // size x across, size y along (separate-axis size curves give ribbons their own length), as BakeMesh shows
    const len = sy * k * r.lenScale + speed * r.velScale;
    const width = capSize(sim, c, cam, sx * k);
    // across the motion as it looks on screen (perspective included), in the camera plane
    const rel = add(c, cam.pos, -1);
    const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const z = dot(rel, cam.fwd) || 1e-6, nz = dot(dir, cam.fwd);
    const dx = dot(dir, cam.right) - (dot(rel, cam.right) * nz) / z;
    const dy = dot(dir, cam.up) - (dot(rel, cam.up) * nz) / z;
    const side = norm(add(scaleV(cam.right, dy), cam.up, -dx));
    out.u = scaleV(dir, -len);
    out.v = scaleV(side, width);
    out.o = add(c, out.v, -0.5);
    return;
  }
  let right = cam.right, up = cam.up, w = capSize(sim, c, cam, sx * k), h = capSize(sim, c, cam, sy * k);
  if (r.mode === 0 && r.align === 0 && p.rotXY) {
    // a 3D rotation turns the quad in the camera's frame by Euler(x, y, -z) (BakeMesh, 2026-12-26: Shape scaling, or a
    // uniform scale)
    const E = eulerMatrix([(p.rotXY[0] * 180) / Math.PI, (p.rotXY[1] * 180) / Math.PI, (-p.rot * 180) / Math.PI]);
    const axis = (i: number, size: number): V3 => scaleV(add(add(scaleV(cam.right, E[i]), cam.up, E[i + 3]), cam.fwd, E[i + 6]), size);
    out.u = axis(0, w);
    out.v = axis(1, h);
    out.o = add(add(c, out.u, -0.5), out.v, -0.5);
    return;
  }
  if (r.mode === 2) {
    right = [1, 0, 0]; up = [0, 0, 1]; w *= Math.SQRT1_2; h *= Math.SQRT1_2;
  } else if (r.mode === 3) {
    right = norm([cam.right[0], 0, cam.right[2]]); up = [0, 1, 0]; w *= Math.SQRT1_2; h *= Math.SQRT1_2;
  }
  const cs = Math.cos(p.rot), sn = Math.sin(p.rot);
  out.u = scaleV(add(scaleV(right, cs), up, -sn), w);
  out.v = scaleV(add(scaleV(right, sn), up, cs), h);
  out.o = add(add(c, out.u, -0.5), out.v, -0.5);
}

/**
 * A mesh particle's placement (render mode 4), Unity world space: centre and the mesh's x / y / z axes (size
 * included). Alignment 2 Local: the system's axes; 3 Facing: turned to the camera's position (LookRotation with
 * the camera's up); 0 View: the camera's axes; 1 World: the world's; then the rotation about the mesh's z,
 * counter-clockwise (the other way from billboards, as BakeMesh shows).
 */
export function particleMesh(sim: SystemSim, p: Particle, cam: CameraBasis, out: { c: V3; x: V3; y: V3; z: V3 }) {
  const r = sim.sys.renderer;
  const a = p.age / p.life;
  const [sx, sy, sz] = sim.size(p, a);
  const k = sim.scaleMag;
  out.c = sim.toWorld(p.pos);
  let bx: V3, by: V3, bz: V3;
  if (r.align === 2) {
    const R = sim.systemRotation;
    bx = [R[0], R[3], R[6]]; by = [R[1], R[4], R[7]]; bz = [R[2], R[5], R[8]];
  } else if (r.align === 3) {
    bz = norm(add(out.c, cam.pos, -1));
    bx = norm(cross(cam.up, bz));
    by = cross(bz, bx);
  } else if (r.align === 0) {
    bx = cam.right; by = cam.up; bz = cam.fwd;
  } else {
    bx = [1, 0, 0]; by = [0, 1, 0]; bz = [0, 0, 1];
  }
  if (p.rotXY) {
    // 3D rotation: the alignment's axes × the system's scale on each × Euler(x, y, z) × the size, in every alignment and
    // scaling mode (BakeMesh, Unity 2022.3, 2026-12-26)
    const E = eulerMatrix([(p.rotXY[0] * 180) / Math.PI, (p.rotXY[1] * 180) / Math.PI, (p.rot * 180) / Math.PI]);
    const s = sim.sys.scale;
    const axis = (i: number, size: number): V3 =>
      scaleV(add(add(scaleV(bx, E[i] * s[0]), by, E[i + 3] * s[1]), bz, E[i + 6] * s[2]), size);
    out.x = axis(0, sx);
    out.y = axis(1, sy);
    out.z = axis(2, sz);
    return;
  }
  const cs = Math.cos(p.rot), sn = Math.sin(p.rot);
  out.x = scaleV(add(scaleV(bx, cs), by, sn), sx * k);
  out.y = scaleV(add(scaleV(bx, -sn), by, cs), sy * k);
  out.z = scaleV(bz, sz * k);
}

/** The texture-sheet frame's uv rectangle: [u0, v0, du, dv] (row 0 at the top, like Unity's). */
export function frameRect(sim: SystemSim, p: Particle, out: number[]) {
  const uv = sim.sys.uv;
  if (!uv) {
    out[0] = 0; out[1] = 0; out[2] = 1; out[3] = 1;
    return;
  }
  const [col, row] = sim.frame(p, p.age / p.life);
  out[2] = 1 / uv.tilesX;
  out[3] = 1 / uv.tilesY;
  out[0] = col * out[2];
  out[1] = 1 - (row + 1) * out[3];
}

/**
 * The venue's moving lights: a port of the game's Inspix.Dmx lighting console (data from
 * scripts/export_live_dmx.py, live/<live>/dmx.json and dmx/<timeline>.json). This module only plays
 * the cues and keeps each fixture's state; dmxRender.ts draws it. It doesn't use three, so the data
 * checks can run it under node (`node --experimental-strip-types`).
 *
 * How the game plays a segment (RVAs in the 5.1.0 libil2cpp.so):
 * - Each FixtureSequenceTrack's mixer (FixtureSequenceMixerBehaviour.ProcessFrame, 0x4FCBA28) takes
 *   every clip with input weight > 0.001, in clip order: cue = cues[clamp(cueIndex - 1)] (the
 *   FixtureCues under the track's bound GameObject, GetComponentsInChildren order), time =
 *   syncEffectTime + clip time, weight = WeightData.Create (0x4FB69B8), and the previous cue in that
 *   list supplies "LightOnFixtures" (its fixtures with a Dim value > 0). With two clips the earlier
 *   one is marked fading out (SetCueFadeInOutFlag). Then FixtureCue.PlayCues (0x4FB1850).
 * - PlayCues: value layer of every cue (AddValueLayer + flush), then the effect layer (init, add,
 *   flush), then the shader globals global_BeamIntensity / global_GoboIntensity = Σ cue intensity ×
 *   clip weight (set by every track, so the last track evaluated wins).
 * - Value layer (AddValueLayerData, 0x4FB2810; Fixture.AddProgrammerValue, 0x4FB0254): weight w from
 *   WeightData.GetWeight (0x4FB2BB0: delays, then gobo props snap, then individual fades, then the
 *   position/colour/focus category fades, else the clip weight, each scaled by its delay); a fading-in
 *   cue snaps non-dim properties of fixtures that were dark in the previous cue; programmer value =
 *   lerp(current programmer value, cue value, w), clamped to the property's range
 *   (FixturePropertyLayer.SetValue, 0x4FBF524). Values persist between frames and cues.
 * - Effect layer (AddEffectLayerData, 0x4FB2934; EffectLayerData.GetValue, 0x4FB29DC): effect value
 *   reset to the programmer value, then += (form(t) remapped to low..high - programmer value) × w.
 * - Flushing calls the setter (FixturePropertyLayer.InitPropertySetters, 0x4FBEBE4), whose state is
 *   what is drawn: FixturePropertySetter caches it and applies it in LateUpdate (0x4FC3C30).
 * - LightLookAtTracks turn some lights onto members over the cues' pan/tilt (lightLookAt.ts, aim()).
 */
import { LightLookAt, type LookAtEnv, type LookAtTrackJson, type PanTilt } from "./lightLookAt.ts";
import { resolveSegments } from "./segments.ts";

export type Ranged = [number, number, number]; // [normalized value, min, length]

export interface DmxMaterialJson {
  shader?: string;
  floats: Record<string, number>;
  colors: Record<string, number[]>;
  textures: Record<string, [string, number, number, number, number]>;
}

export interface DmxFixtureJson {
  id: number;
  path: string;
  kind: "beam" | "color" | "laser" | "other";
  ranges: Record<string, Ranged>;
  color: number[];
  beamBaseMapFactor: number;
  expAtten: number;
  tex: Record<"beamTextures" | "goboTextures" | "gobo1Textures" | "gobo1BeamTextures", (string | null)[]>;
  vlb?: boolean;
  pan?: [number, number[]];
  tilt?: [number, number[]];
  beam?: number;
  gobo?: number;
  beamRenderer?: number;
  goboRenderer?: number;
  minimumDim: number;
  alwaysShowBeam: number;
  beamMaterial?: DmxMaterialJson;
  goboMaterial?: DmxMaterialJson;
  /** the moving head's lens flare (export_live_dmx.py flares(); dmxRender.ts draws it) */
  flare?: { node: number; offset: number[]; scaleOffset: number; minLimit: number; tex: string | null };
  /** its VolumetricLightBeam variant (export_live_dmx.py vlb_beam(); dmxRender.ts draws it while a clip has it on) */
  vlbBeam?: {
    parent: number;
    matrix: number[];
    hide: number | null;
    minimumDim: number;
    depthBlendDistance: number;
    cameraClippingDistance: number;
    geomCap: number;
    tiltFactor: number[];
  };
}

/** A VolumetricLightBeamSwitchingClip's VolumetricLightBeamClipData (export_live_dmx.py vlb_track). */
export interface VlbClipData {
  intensityInside: number;
  intensityOutside: number;
  blendingMode: number;
  glareFrontal: number;
  glareBehind: number;
  overrideFresnelPow: number;
  fresnelPow: number;
  overrideSpotAngle: number;
  spotAngle: number;
  overrideConeRadiusStart: number;
  coneRadiusStart: number;
  fallOffStart: number;
  overrideFallOffEnd: number;
  fallOffEnd: number;
  noiseMode: number;
  noiseIntensity: number;
  noiseScaleUseGlobal: number;
  noiseScaleLocal: number;
  noiseVelocityUseGlobal: number;
  noiseVelocityLocal: number[];
  attenuationEquation: number;
  attenuationCustomBlending: number;
  /** exports before 2026-12-13 have none: (0, 0, 1) */
  skewingLocalForwardDirection?: number[];
}

/**
 * A VolumetricLightBeamSwitchingTrack's clip data at segment time t, or null when no clip has weight.
 * Timeline weighs a clip by its mix-in × mix-out (RuntimeClip.EvaluateAt): where two clips partly overlap,
 * Unity gives the later one a blend-in and the earlier one a blend-out of the overlap's length, weighted
 * with the default EaseInOut curves. Checked against the timelines (2026-12-20): of the 161 overlapping
 * pairs in the four lives' VLB tracks, the 156 partial ones have exactly that, no clip has an ease or a
 * custom mix curve, and the 5 pairs that start together have no blend, so both weigh 1.
 * ProcessFrame (0x4FCD018) then folds the clips with weight ≥ 0.001 in its input order: the first as it is, then
 * Blend(this, other) (0x4F8D6A4) with each clip's weight; the blend it returns has weight -1, so a third clip would
 * change nothing (no instant in the dump has three). The inputs follow m_Clips, which the export sorts by start: the
 * order only decides a mode or flag where the two weigh exactly the same, and the 5 pairs that start together agree
 * on all of them.
 */
export function vlbMix(clips: [number, number, VlbClipData][], t: number): VlbClipData | null {
  let acc: VlbClipData | null = null, accWeight = 0, blended = false;
  for (let i = 0; i < clips.length; i++) {
    const [s0, s1, data] = clips[i];
    if (s0 > t) break; // sorted by start
    if (t >= s1) continue;
    let w = 1;
    for (let k = 0; k < clips.length; k++) {
      if (k === i) continue;
      const [o0, o1] = clips[k];
      // blend-in: an earlier clip runs into this one's start; blend-out: a later one starts before this one ends
      if (o0 < s0 && s0 < o1 && o1 <= s1) w *= easeIn(Math.min(1, Math.max(0, (t - s0) / (o1 - s0))));
      if (s0 < o0 && o0 < s1 && s1 <= o1) w *= 1 - easeIn(Math.min(1, Math.max(0, (t - o0) / (s1 - o0))));
    }
    if (w < 0.001) continue;
    if (!acc) [acc, accWeight] = [data, w];
    else if (!blended) [acc, blended] = [blendVlb(acc, accWeight, data, w), true];
  }
  return acc;
}

/**
 * VolumetricLightBeamClipData.Blend (0x4F8D6C8): numbers are w1·a + w2·b (not normalized), modes and flags
 * come from the clip with the larger weight (the first on a tie), an overridable value is the weighted sum
 * where both override, the overriding clip's where one does, and the first's where neither (overriding if
 * either does). The skew direction isn't blended: the constructor's default, left out here (the viewer's (0, 0, 1),
 * which every exported clip has).
 */
function blendVlb(a: VlbClipData, w1: number, b: VlbClipData, w2: number): VlbClipData {
  const f = (x: number, y: number) => x * w1 + y * w2;
  const pick = <T,>(x: T, y: T) => (w1 < w2 ? y : x);
  const over = (oa: number, ob: number, x: number, y: number): [number, number] =>
    [oa || ob ? 1 : 0, oa ? (ob ? f(x, y) : x) : ob ? y : x];
  const [overrideFresnelPow, fresnelPow] = over(a.overrideFresnelPow, b.overrideFresnelPow, a.fresnelPow, b.fresnelPow);
  const [overrideSpotAngle, spotAngle] = over(a.overrideSpotAngle, b.overrideSpotAngle, a.spotAngle, b.spotAngle);
  const [overrideConeRadiusStart, coneRadiusStart] = over(a.overrideConeRadiusStart, b.overrideConeRadiusStart, a.coneRadiusStart, b.coneRadiusStart);
  const [overrideFallOffEnd, fallOffEnd] = over(a.overrideFallOffEnd, b.overrideFallOffEnd, a.fallOffEnd, b.fallOffEnd);
  return {
    intensityInside: f(a.intensityInside, b.intensityInside),
    intensityOutside: f(a.intensityOutside, b.intensityOutside),
    blendingMode: pick(a.blendingMode, b.blendingMode),
    glareFrontal: f(a.glareFrontal, b.glareFrontal),
    glareBehind: f(a.glareBehind, b.glareBehind),
    overrideFresnelPow, fresnelPow, overrideSpotAngle, spotAngle, overrideConeRadiusStart, coneRadiusStart,
    fallOffStart: f(a.fallOffStart, b.fallOffStart),
    overrideFallOffEnd, fallOffEnd,
    noiseMode: pick(a.noiseMode, b.noiseMode),
    noiseIntensity: f(a.noiseIntensity, b.noiseIntensity),
    noiseScaleUseGlobal: pick(a.noiseScaleUseGlobal, b.noiseScaleUseGlobal),
    noiseScaleLocal: f(a.noiseScaleLocal, b.noiseScaleLocal),
    noiseVelocityUseGlobal: pick(a.noiseVelocityUseGlobal, b.noiseVelocityUseGlobal),
    noiseVelocityLocal: a.noiseVelocityLocal.map((x, k) => f(x, b.noiseVelocityLocal[k])),
    attenuationEquation: pick(a.attenuationEquation, b.attenuationEquation),
    attenuationCustomBlending: f(a.attenuationCustomBlending, b.attenuationCustomBlending),
  };
}

export interface DmxJson {
  format: string;
  stage: string;
  forms: Record<string, { name: string; subforms: Record<string, number[][]> }>;
  fixtures: DmxFixtureJson[];
  textures: Record<string, string>;
  /** Renderers on layer 25 (CoreLayerDefine.IgnoreBeamDecal), which the floor pools don't light. */
  ignoreDecal?: { pids: number[]; paths: string[] };
  timelines: Record<string, string | null>;
  /** Timelines read from another hall stage (export_live_dmx.py --stand-in-stages): name -> source. */
  standIns?: Record<string, string>;
  /** The timeline whose cues segments without their own play (export_live_dmx.py --fallback). */
  fallback?: string;
  /** VLB's 3D noise texture, 64³ bytes (exports with VLB beams). */
  vlbNoise?: string;
  /** 3D textures among `textures` (8-bit .bin, x fastest): [width, height, depth, Unity wrap mode, channels] (the lasers' noise). */
  textures3d?: Record<string, number[]>;
}

/** [fixtureId, property, seconds] */
type Fade = [number, number, number];
/** [start, end, clipIn, timeScale, mixIn, mixOut, cue, speedScale, syncEffectTime, fadePosition,
 *  fadeColor, fadeFocus, individualFade, individualDelay] */
type ClipJson = [number, number, number, number, number, number, number, number, number, number, number, number, Fade[], Fade[]];
/** [prop, form, subform, speed, direction, low, high, phase, width, flipWing, shots] */
type EffectJson = [number, number, number, number, number, number, number, number, number, number, number];

interface CueJson {
  name: string;
  beam: number;
  gobo: number;
  values: Record<string, [number, number][]>;
  effects: Record<string, EffectJson[]>;
}

export interface DmxTimelineJson {
  tracks: { name: string; start: number; end: number | null; clips: ClipJson[]; cues: CueJson[] }[];
  /** Lights aimed at members (exports before these have none). */
  lookAts?: LookAtTrackJson[];
  /** VolumetricLightBeamSwitchingTracks: [start, end, data] clips per fixture group (exports before these have none). */
  vlb?: { fixtures: number[]; clips: [number, number, VlbClipData][] }[];
  /** BeamRootBoostTracks: [start, end, mixIn, mixOut, power, range, atten] clips per fixture group (exports before
   * 2026-12-20 have none; one in the dump, The Buds' Vital Sign). */
  rootBoost?: { fixtures: number[]; clips: [number, number, number, number, number, number, number][] }[];
  /** ActivationTracks on a fixture's objects (bound by name): its `parts` are drawn only inside the clips while
   * the segment plays (exports before 2026-12-14 have none). */
  activations?: { name: string; fixture: number; parts: DmxPart[]; clips: [number, number][]; window?: DmxWindow }[];
  /** AnimationTracks on a laser's LaserLightQuad: material floats per clip, a value or samples every 1/30 s of
   * the clip; `post` 1 (Hold) keeps a clip's last values until the next (exports before 2026-12-14 have none). */
  materials?: {
    name: string;
    fixture: number;
    window?: DmxWindow;
    clips: { start: number; end: number; post: number; rate?: number; floats: Record<string, number | number[]> }[];
  }[];
}

/** [start, end (null: the segment's end)]: the segment span a sub-timeline plays in; its tracks act only inside. */
type DmxWindow = [number, number | null];
const inWindow = (w: DmxWindow | undefined, t: number) => !w || (w[0] <= t && (w[1] === null || t < w[1]));

/** The parts dmxRender.ts draws for a fixture (export_live_dmx.py part_paths). */
export type DmxPart = "beam" | "gobo" | "laser" | "color" | "flare" | "vlb";

const N_PROPS = 77; // FixtureEnums.CategoryCount (7) × PropertyCountPerCategory (11)
/** FixturePropertyLayer.GetIndex (0x4FBF4F4) */
const pidx = (p: number) => Math.floor(p / 100) * 11 + (p % 100) - 12;
const FLT_EPSILON = 1.1920929e-7;
const clamp01 = (x: number) => (x > 1 ? 1 : x >= 0 ? x : 0); // NaN -> 0, like Mathf.Clamp01 in the game
/** C fmodf: the result has the sign of x. */
const fmod1 = (x: number) => x % 1;
/** System.Math.Round (to even). */
const roundEven = (x: number) => {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
};
/** Unity AnimationCurve.EaseInOut(0, 0, 1, 1): Timeline's default mix-in curve. */
const easeIn = (x: number) => x * x * (3 - 2 * x);

/** Unity AnimationCurve.Evaluate for unweighted Hermite keys [time, value, inSlope, outSlope]. */
export function evalCurve(keys: number[][], t: number): number {
  const n = keys.length;
  if (!n) return 0;
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys[n - 1][0]) return keys[n - 1][1];
  let i = 0;
  while (i < n - 2 && t > keys[i + 1][0]) i++;
  const [t0, v0, , o0] = keys[i];
  const [t1, v1, i1] = keys[i + 1];
  const dt = t1 - t0;
  if (dt <= 0) return v1;
  const s = (t - t0) / dt;
  const s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * v0 + (s3 - 2 * s2 + s) * o0 * dt + (s3 - s2) * i1 * dt + (-2 * s3 + 3 * s2) * v1;
}

/** One FixturePropertyLayer: values clamped to the fixture's ranges, lazily initialized. */
class Layer {
  v = new Float32Array(N_PROPS);
  init = new Uint8Array(N_PROPS);
  fx: Fixture;
  initGetter: (p: number) => number;
  constructor(fx: Fixture, initGetter: (p: number) => number) {
    this.fx = fx;
    this.initGetter = initGetter;
  }
  get(p: number): number {
    const i = pidx(p);
    if (!this.init[i]) {
      this.v[i] = this.initGetter(p);
      this.init[i] = 1;
    }
    return this.v[i];
  }
  set(p: number, value: number) {
    const i = pidx(p);
    const min = this.fx.rMin[i], len = this.fx.rLen[i];
    const n = Math.abs(len) < FLT_EPSILON ? 0 : clamp01((value - min) / len);
    this.v[i] = min + len * n;
    this.init[i] = 1;
  }
  reset(p: number) {
    const i = pidx(p);
    this.v[i] = this.initGetter(p);
    this.init[i] = 1;
  }
  /** FlushValue reads the stored value as is (no lazy init). */
  flush(p: number) {
    this.fx.apply(p, this.v[pidx(p)], this);
  }
}

/** What the setter holds (FixturePropertySetter.PropertyCache + its own fields): what gets drawn. */
export interface SetterState {
  pan: number;
  tilt: number;
  roll: number;
  r: number;
  g: number;
  b: number;
  dim: number;
  /** SetBeamScale(sourceDiameterWS, shaperX, shaperY, beamZoom, beamRange) */
  beamScale: [number, number, number, number, number];
  /** SetGoboScale(sourceDiameterWS, shaperX, shaperY, beamZoom, goboZoom, goboRangeMin, goboRangeMax, goboAttenuation) */
  goboScale: [number, number, number, number, number, number, number, number];
  beamBaseMapFactor: number;
  goboBaseMapFactor: number;
  strobeSwitch: number;
  strobeSpeed: number;
  fresnel: number;
  zoomAtten: number;
  rangeAtten: number;
  rootBoost: [number, number, number];
  goboAlpha: number;
  goboSrcBlend: number;
  /** Texture indices: beam gobo1 / gobo2, gobo gobo1 / gobo2 (cache 0x40, 0x44, 0x80, 0x84). */
  beamTexG1: number;
  beamTexG2: number;
  goboTex1: number;
  goboTex2: number;
  /** _BaseScroll: InternalSetBeamRotateSpeed integrates speed × 0.3 × deltaTime once per frame. */
  rollAngle: number;
  rotateFrame: number;
  /** The textures LateUpdate last assigned (it re-assigns only the indices that changed, in order). */
  beamTex: string | null;
  goboTex: string | null;
  last: [number, number, number, number];
}

export class Fixture {
  readonly j: DmxFixtureJson;
  readonly prog: Layer;
  readonly eff: Layer;
  /** Fixture.effectFadeStartCache / changedEffectPropsThisFrame / ...PrevFrame */
  fadeStart = new Map<number, number>();
  changedThis = new Set<number>();
  changedPrev = new Set<number>();
  s!: SetterState;
  /** Property ranges and defaults by property index (FixturePropertyLayer.GetIndex). */
  readonly rMin = new Float32Array(N_PROPS);
  readonly rLen = new Float32Array(N_PROPS);
  readonly def = new Float32Array(N_PROPS);
  /** Frame counter of the engine, for once-per-frame setters. */
  frame = 0;
  dt = 0;
  /** Pan/tilt writes by the cues so far: an aimed light holds its last aim until the next one (lightLookAt.ts). */
  aimWrites = 0;

  constructor(j: DmxFixtureJson) {
    this.j = j;
    for (let c = 1; c <= 6; c++) {
      for (let k = 1; k <= 11; k++) {
        const p = c * 100 + k, i = pidx(p), r = this.range(p);
        this.rMin[i] = r[1];
        this.rLen[i] = r[2];
        this.def[i] = this.defaultValue(p);
      }
    }
    this.prog = new Layer(this, (p) => this.def[pidx(p)]);
    this.eff = new Layer(this, (p) => this.prog.get(p));
    this.resetSetter();
  }

  /** Fixture.GetDefaultPropertyRange: the RangedFloat of the property (colours 0..1). */
  range(p: number): Ranged {
    if (p >= 301 && p <= 303) return [0, 0, 1];
    return this.j.ranges[p] ?? [0, 0, 0];
  }

  /** Fixture.GetDefaultProperty (0x4FAF478): the field's remapped value, colours as stored. */
  defaultValue(p: number): number {
    if (p >= 301 && p <= 303) return this.j.color[p - 301];
    const r = this.j.ranges[p];
    return r ? r[1] + r[0] * r[2] : 0;
  }

  private rangedValue(key: string): number {
    const r = this.j.ranges[key];
    return r ? r[1] + r[0] * r[2] : 0;
  }

  private index(count: number, key: string, value: number): number {
    // FixturePropertySetter.GetArrayIndex (0x4FC26F8)
    if (!count) return 0;
    const r = this.j.ranges[key] ?? [0, 0, 0];
    const n = Math.abs(r[2]) < FLT_EPSILON ? 0 : clamp01((value - r[1]) / r[2]);
    return Math.max(0, Math.min(count - 1, Math.floor(n * count)));
  }

  /** Fixture.Start -> ApplyAllDefaultValues: every property's default sent to the setter. */
  resetSetter() {
    const d = (p: number) => this.defaultValue(p);
    this.s = {
      pan: d(201), tilt: d(202), roll: d(203), r: d(301), g: d(302), b: d(303), dim: d(101),
      beamScale: [d(403), d(404), d(405), d(401), d(402)],
      goboScale: [d(403), d(404), d(405), d(401), d(602), d(603), d(604), d(605)],
      beamBaseMapFactor: this.j.beamBaseMapFactor,
      goboBaseMapFactor: d(606),
      strobeSwitch: d(502), strobeSpeed: d(503),
      fresnel: d(505), zoomAtten: d(506), rangeAtten: d(507),
      rootBoost: [d(509), d(510), d(511)],
      goboAlpha: d(607), goboSrcBlend: roundEven(d(609)),
      beamTexG1: this.index(this.j.tex.gobo1BeamTextures.length, "gobo1BeamBaseTexture", d(608)),
      beamTexG2: this.index(this.j.tex.beamTextures.length, "501", d(601)),
      goboTex1: this.index(this.j.tex.gobo1Textures.length, "608", d(608)),
      goboTex2: this.index(this.j.tex.goboTextures.length, "601", d(601)),
      rollAngle: 0, rotateFrame: -1,
      beamTex: null, goboTex: null, last: [-1, -1, -1, -1],
    };
    this.lateUpdate();
  }

  /** Segment start (FixtureCue.Prepare, 0x4FB243C): programmer values back to the defaults. */
  prepare() {
    this.prog.init.fill(0); // ClearLayersInitializedFlags: both layers
    this.eff.init.fill(0);
    for (let c = 1; c <= 6; c++) for (let k = 1; k <= 11; k++) this.prog.reset(c * 100 + k);
    this.fadeStart.clear();
    this.changedThis.clear();
    this.changedPrev.clear();
  }

  /** The setter call a flush makes (FixturePropertyLayer.InitPropertySetters). */
  apply(p: number, v: number, layer: Layer) {
    const s = this.s;
    switch (p) {
      case 101: s.dim = v; break;
      case 201: s.pan = v; this.aimWrites++; break;
      case 202: s.tilt = v; this.aimWrites++; break;
      case 203: s.roll = v; break;
      case 301: s.r = v; break;
      case 302: s.g = v; break;
      case 303: s.b = v; break;
      case 401: {
        // FixturePropertyLayer.SetBeamZoom (0x4FC0154)
        this.setBeamRange(layer);
        this.setGoboZoom(layer);
        const z = this.range(401), m = this.range(606);
        const n = Math.abs(z[2]) < FLT_EPSILON ? 0 : clamp01((v - z[1]) / z[2]);
        s.goboBaseMapFactor = m[1] + m[2] * (1 - n);
        break;
      }
      case 402: case 403: case 404: case 405: this.setBeamRange(layer); break;
      case 501: s.beamTexG2 = this.index(this.j.tex.beamTextures.length, "501", v); break;
      case 502: s.strobeSwitch = v; break;
      case 503: s.strobeSpeed = v; break;
      case 504:
        // InternalSetBeamRotateSpeed (0x4FC32F8): once per frame
        if (s.rotateFrame !== this.frame) s.rollAngle += this.dt * v * 0.3;
        s.rotateFrame = this.frame;
        break;
      case 505: s.fresnel = v; break;
      case 506: s.zoomAtten = v; break;
      case 507: s.rangeAtten = v; break;
      case 509: s.rootBoost[0] = v; break;
      case 510: s.rootBoost[1] = v; break;
      case 511: s.rootBoost[2] = v; break;
      case 601:
        // SetGobo2BaseTexture (0x4FBFECC): gobo texture, beam mesh and beam texture of the gobo2 wheel
        s.goboTex2 = this.index(this.j.tex.goboTextures.length, "601", v);
        s.beamTexG2 = this.index(this.j.tex.beamTextures.length, "501", v);
        break;
      case 602: case 603: case 604: case 605: this.setGoboZoom(layer); break;
      case 607: s.goboAlpha = v; break;
      case 608:
        // SetGobo1BaseTexture (0x4FBFC40)
        s.goboTex1 = this.index(this.j.tex.gobo1Textures.length, "608", v);
        s.beamTexG1 = this.index(this.j.tex.gobo1BeamTextures.length, "gobo1BeamBaseTexture", v);
        break;
      case 609: s.goboSrcBlend = roundEven(v); break; // InternalSetGoboSrcColorBlendMode -> _SrcBlend
      default: break;
    }
  }

  private setBeamRange(l: Layer) {
    // FixturePropertyLayer.SetBeamRange (0x4FC0240)
    this.s.beamScale = [l.get(403), l.get(404), l.get(405), l.get(401), l.get(402)];
  }

  private setGoboZoom(l: Layer) {
    // FixturePropertyLayer.SetGoboZoom (0x4FC02E0)
    this.s.goboScale = [l.get(403), l.get(404), l.get(405), l.get(401), l.get(602), l.get(603), l.get(604), l.get(605)];
  }

  /**
   * The texture part of FixturePropertySetter.LateUpdate: re-assign changed indices, gobo1 then gobo2.
   * UpdateTextures (0x4FC4C00) does nothing for an empty list and assigns the slot as is otherwise,
   * so a null slot means a null texture (the shader then samples its default, "white").
   */
  lateUpdate() {
    const s = this.s, t = this.j.tex;
    const pick = (list: (string | null)[], i: number, cur: string | null) => (list.length ? (list[i] ?? null) : cur);
    if (s.beamTexG1 !== s.last[0]) s.beamTex = pick(t.gobo1BeamTextures, s.beamTexG1, s.beamTex);
    if (s.beamTexG2 !== s.last[1]) s.beamTex = pick(t.beamTextures, s.beamTexG2, s.beamTex);
    if (s.goboTex1 !== s.last[2]) s.goboTex = pick(t.gobo1Textures, s.goboTex1, s.goboTex);
    if (s.goboTex2 !== s.last[3]) s.goboTex = pick(t.goboTextures, s.goboTex2, s.goboTex);
    s.last = [s.beamTexG1, s.beamTexG2, s.goboTex1, s.goboTex2];
  }

  /** Fixture.AddProgrammerValue (0x4FB0254) */
  addProgrammerValue(p: number, value: number, weight: number, categoryOrIndividual: boolean) {
    let base: number, cache = false;
    if (categoryOrIndividual && this.changedPrev.has(p)) {
      base = this.fadeStart.get(p) ?? 0;
      cache = true;
    } else base = this.prog.get(p);
    const w = weight >= 0 ? Math.min(weight, 1) : 0;
    const nv = base + w * (value - base);
    this.prog.set(p, nv);
    if (cache) this.setFadeStart(p, nv);
  }

  /** Fixture.AddEffectValue (0x4FB0E2C) */
  addEffectValue(p: number, value: number, weight: number) {
    const nv = this.eff.get(p) + (value - this.prog.get(p)) * weight;
    this.eff.set(p, nv);
    this.setFadeStart(p, nv);
  }

  private setFadeStart(p: number, v: number) {
    this.fadeStart.set(p, v);
    this.changedThis.add(p);
  }

  /** Fixture.UpdateFrameChangesEffectProps (0x4FB0C88) */
  swapEffectChanges() {
    const t = this.changedPrev;
    this.changedPrev = this.changedThis;
    this.changedThis = t;
    this.changedThis.clear();
  }
}

/** WeightData (0x4FB69B8 Create, 0x4FB2BB0 GetWeight) */
class Weight {
  def: number;
  pos: number;
  col: number;
  foc: number;
  ind: Fade[]; // [fixture, prop, weight]
  delays: Fade[];
  cur: number;
  fadeIn = true;
  constructor(time: number, c: ClipJson, w: number) {
    this.def = w;
    this.pos = c[9] > 0 ? time / c[9] : 0;
    this.col = c[10] > 0 ? time / c[10] : 0;
    this.foc = c[11] > 0 ? time / c[11] : 0;
    this.ind = c[12].filter((f) => f[2] !== 0).map((f) => [f[0], f[1], time / f[2]] as Fade);
    this.delays = c[13];
    this.cur = time;
    this.simple = !this.delays.length && !this.ind.length && !(this.pos > 0) && !(this.col > 0) && !(this.foc > 0);
  }
  private convert(w: number, delay: number) {
    // ConvertWeightWithDelay (0x4FB68A4)
    if (delay === 0 || w === 0) return w;
    return w - delay / (this.cur / w);
  }
  /** Whether the last get() came from a category or individual fade. */
  ci = false;
  /** No delays, individual or category fades: every property gets the clip weight. */
  private simple: boolean;
  /** -> weight (and this.ci = isCategoryOrIndividualFade) */
  get(fx: number, p: number): number {
    this.ci = false;
    if (this.simple) return p === 601 || p === 607 || p === 608 ? 1 : Math.min(this.def, 1);
    let delay = 0;
    for (const d of this.delays) {
      if (d[0] === fx && d[1] === p) {
        if (this.cur < d[2]) return 0;
        delay = d[2];
        break;
      }
    }
    if (p === 601 || p === 607 || p === 608) return 1;
    for (const e of this.ind) {
      if (e[0] === fx && e[1] === p) {
        this.ci = true;
        return Math.min(this.convert(e[2], delay), 1);
      }
    }
    let s = this.pos;
    if (this.pos > 0) {
      if (p >= 200 && p < 300) {
        this.ci = true;
        return Math.min(this.convert(s, delay), 1);
      }
      s = this.col;
    } else {
      s = this.col;
      if (!(s > 0) && !(this.foc > 0)) return Math.min(this.convert(this.def, delay), 1);
    }
    if (p >= 300 && p < 400 && s > 0) {
      this.ci = true;
      return Math.min(this.convert(s, delay), 1);
    }
    if (p >= 400 && p < 500 && this.foc > 0) {
      this.ci = true;
      return Math.min(this.convert(this.foc, delay), 1);
    }
    return Math.min(this.convert(this.def, delay), 1);
  }
  /** Last time at which this clip's fades or delays still change its weights. */
  static settleTime(c: ClipJson): number {
    let t = Math.max(c[9], c[10], c[11], 0);
    for (const f of c[12]) t = Math.max(t, f[2]);
    for (const f of c[13]) t = Math.max(t, f[2]);
    return t;
  }
}

class Cue {
  readonly j: CueJson;
  /** Value layer, flattened in data order: fixture, property, value. */
  readonly vFx: Fixture[] = [];
  readonly vP: number[] = [];
  readonly vV: number[] = [];
  /** Effect layer, flattened: fixture, data. */
  readonly eFx: Fixture[] = [];
  readonly eD: EffectJson[] = [];
  readonly lightOn = new Set<number>();
  constructor(j: CueJson, fixtures: Map<number, Fixture>) {
    this.j = j;
    for (const [id, data] of Object.entries(j.values)) {
      const fx = fixtures.get(+id);
      if (!fx) continue;
      for (const [p, v] of data) {
        this.vFx.push(fx);
        this.vP.push(p);
        this.vV.push(v);
        if (p === 101 && v > 0) this.lightOn.add(+id);
      }
    }
    for (const [id, data] of Object.entries(j.effects)) {
      const fx = fixtures.get(+id);
      if (!fx) continue;
      for (const d of data) {
        this.eFx.push(fx);
        this.eD.push(d);
      }
    }
  }
}

interface Play {
  cue: Cue;
  time: number;
  speedScale: number;
  w: Weight;
  prevLightOn: Set<number> | null;
}

class Track {
  readonly clips: ClipJson[];
  readonly cues: Cue[];
  readonly fixtures: Fixture[];
  constructor(j: DmxTimelineJson["tracks"][number], fixtures: Map<number, Fixture>) {
    this.clips = j.clips;
    this.cues = j.cues.map((c) => new Cue(c, fixtures));
    const set = new Set<Fixture>();
    for (const c of this.cues) {
      for (const f of c.vFx) set.add(f);
      for (const f of c.eFx) set.add(f);
    }
    this.fixtures = [...set];
  }

  /** Timeline's input weight of a clip: mix-in × mix-out (default EaseInOut curves). */
  static weight(c: ClipJson, t: number): number {
    if (t < c[0] || t > c[1]) return 0;
    let w = 1;
    if (c[4] > 1e-6) w *= easeIn(Math.min(1, Math.max(0, (t - c[0]) / c[4])));
    if (c[5] > 1e-6) w *= 1 - easeIn(Math.min(1, Math.max(0, (t - (c[1] - c[5])) / c[5])));
    return w;
  }

  plays(t: number): Play[] {
    const out: Play[] = [];
    for (const c of this.clips) {
      if (c[0] > t) break;
      const w = Track.weight(c, t);
      if (!(w > 0.001)) continue;
      const i = Math.max(0, Math.min(this.cues.length - 1, c[6] - 1));
      const time = c[8] + (t - c[0]) * c[3] + c[2];
      out.push({ cue: this.cues[i], time, speedScale: c[7], w: new Weight(time, c, w), prevLightOn: i >= 1 ? this.cues[i - 1].lightOn : null });
    }
    if (out.length >= 2) out[0].w.fadeIn = false;
    return out;
  }

  /** Is every active clip at full weight with its fades and delays done (the frame then doesn't depend
   *  on the previous one), and when does that stop being true? -> next event time, or null if not steady. */
  steadyUntil(t: number): number | null {
    let next = Infinity;
    for (const c of this.clips) {
      if (c[0] > t) {
        next = Math.min(next, c[0]);
        break;
      }
      if (t > c[1]) continue;
      if (Track.weight(c, t) < 1) return null;
      const local = c[8] + (t - c[0]) * c[3] + c[2];
      const settle = Weight.settleTime(c);
      if (local < settle) return null;
      next = Math.min(next, c[1], c[5] > 1e-6 ? c[1] - c[5] : c[1]);
    }
    return next;
  }
}

/** EffectLayerData.GetValue (0x4FB29DC) */
function effectValue(forms: DmxJson["forms"], d: EffectJson, time: number, speedScale: number): number {
  const [, form, sub, speed, dir, low, high, phase, width, flip, shots] = d;
  let s = (time / 60) * speed * speedScale;
  if (s >= shots && shots > 0) s = shots;
  // FixtureCueUtility.GetDirectionedTime (0x4FB6234)
  let f = fmod1(s);
  if (dir === 1) f = 1 - f;
  else if (dir === 2 || dir === 3) {
    const n = roundEven(s - f);
    const even = n % 2 === 0;
    if (dir === 2) f = even ? f : 1 - f;
    else f = even ? 1 - f : f;
  }
  const p = f + phase;
  let m = fmod1(p);
  let x = 1;
  if (width >= FLT_EPSILON) {
    if (p < 0) m += 1;
    x = clamp01(m / width);
  }
  const keys = forms[form]?.subforms[sub];
  const c = keys ? clamp01(evalCurve(keys, x)) : 0;
  return flip ? low + (1 - c) * (high - low) : low + c * (high - low);
}

const FRAME = 1 / 60;
/** Frame step when catching up more than CATCH_UP_SECONDS behind a seek target. */
const COARSE_FRAME = 1 / 15;
const CATCH_UP_SECONDS = 2;
/** Segment-time spacing of the state snapshots seeks restart from. */
const SNAPSHOT_SECONDS = 4;

interface FixtureSnapshot {
  prog: Float32Array;
  progInit: Uint8Array;
  eff: Float32Array;
  effInit: Uint8Array;
  fadeStart: Map<number, number>;
  changedThis: Set<number>;
  changedPrev: Set<number>;
  s: SetterState;
}

/** Plays one segment's fixture sequences on the fixtures. */
class SegmentPlayer {
  readonly tracks: Track[];
  readonly fixtures: Fixture[];
  readonly forms: DmxJson["forms"];
  time = -Infinity;
  frame = 0;
  beamIntensity = 0;
  goboIntensity = 0;
  private snapshots: { time: number; frame: number; beam: number; gobo: number; fx: FixtureSnapshot[] }[] = [];

  /** BeamRootBoostTracks, with their fixtures. */
  private rootBoosts: { fixtures: Fixture[]; clips: NonNullable<DmxTimelineJson["rootBoost"]>[number]["clips"] }[];

  constructor(data: DmxTimelineJson, fixtures: Map<number, Fixture>, forms: DmxJson["forms"]) {
    this.tracks = data.tracks.map((t) => new Track(t, fixtures));
    this.fixtures = [...fixtures.values()];
    this.forms = forms;
    this.rootBoosts = (data.rootBoost ?? []).map((r) => ({
      fixtures: r.fixtures.map((id) => fixtures.get(id)).filter((f): f is Fixture => !!f), clips: r.clips,
    }));
  }

  /**
   * BeamRootBoostMixerBehaviour.ProcessFrame (0x4FCA4F8): with any clip at weight > 0, Σ value × weight of
   * RootBoostPower / Range / AttenPower goes on the fixtures as programmer values at weight 1, flushed (SetValues,
   * 0x4FCA728). No cue in the dump sets these properties, so where this runs among the cue tracks doesn't matter.
   */
  private rootBoost(t: number) {
    for (const r of this.rootBoosts) {
      let any = false, power = 0, range = 0, atten = 0;
      for (const c of r.clips) {
        if (c[0] > t) break; // sorted by start
        if (t >= c[1]) continue; // Timeline's intervals end before their end: back-to-back clips don't both count
        let w = 1;
        if (c[2] > 1e-6) w *= easeIn(Math.min(1, Math.max(0, (t - c[0]) / c[2])));
        if (c[3] > 1e-6) w *= 1 - easeIn(Math.min(1, Math.max(0, (t - (c[1] - c[3])) / c[3])));
        if (!(w > 0)) continue;
        any = true;
        power += c[4] * w;
        range += c[5] * w;
        atten += c[6] * w;
      }
      if (any) for (const f of r.fixtures) setRootBoost(f, power, range, atten);
    }
  }

  /** Segment start: setters as the scene starts them, programmer values reset (Prepare). */
  start(t0: number) {
    for (const f of this.fixtures) {
      f.resetSetter();
      f.prepare();
    }
    // one frame before t0, so that the frame at t0 itself is played (also after a rewind to here)
    this.time = t0 - FRAME;
    this.frame = 0;
    this.snapshots = [];
    this.snapshot();
  }

  private snapshot() {
    this.snapshots.push({
      time: this.time, frame: this.frame, beam: this.beamIntensity, gobo: this.goboIntensity,
      fx: this.fixtures.map((f) => ({
        prog: f.prog.v.slice(), progInit: f.prog.init.slice(), eff: f.eff.v.slice(), effInit: f.eff.init.slice(),
        fadeStart: new Map(f.fadeStart), changedThis: new Set(f.changedThis), changedPrev: new Set(f.changedPrev),
        s: cloneState(f.s),
      })),
    });
  }

  /** Go back to the latest snapshot at or before t (for a seek backwards). */
  rewind(t: number) {
    let snap = this.snapshots[0];
    for (const s of this.snapshots) if (s.time <= t) snap = s;
    this.snapshots = this.snapshots.filter((s) => s.time <= snap.time);
    this.fixtures.forEach((f, i) => {
      const x = snap.fx[i];
      f.prog.v.set(x.prog);
      f.prog.init.set(x.progInit);
      f.eff.v.set(x.eff);
      f.eff.init.set(x.effInit);
      f.fadeStart = new Map(x.fadeStart);
      f.changedThis = new Set(x.changedThis);
      f.changedPrev = new Set(x.changedPrev);
      f.s = cloneState(x.s);
    });
    this.time = snap.time;
    this.frame = snap.frame;
    this.beamIntensity = snap.beam;
    this.goboIntensity = snap.gobo;
  }

  /** One game frame at segment time t, dt after the previous one. */
  private processFrame(t: number, dt: number) {
    this.frame++;
    for (const f of this.fixtures) {
      f.frame = this.frame;
      f.dt = dt;
    }
    for (const track of this.tracks) {
      const plays = track.plays(t);
      for (const f of track.fixtures) f.swapEffectChanges();
      this.playCues(plays);
    }
    this.rootBoost(t);
    for (const f of this.fixtures) f.lateUpdate();
  }

  private playCues(plays: Play[]) {
    for (const play of plays) {
      const { vFx, vP, vV } = play.cue, w = play.w;
      for (let k = 0; k < vP.length; k++) {
        const fx = vFx[k], p = vP[k];
        let wt = w.get(fx.j.id, p);
        const ci = w.ci;
        if (wt < 1 && !ci && w.fadeIn && p !== 101 && !play.prevLightOn?.has(fx.j.id)) wt = 1;
        fx.addProgrammerValue(p, vV[k], wt, ci);
      }
    }
    for (const play of plays) {
      const { vFx, vP } = play.cue;
      for (let k = 0; k < vP.length; k++) vFx[k].prog.flush(vP[k]);
    }
    for (const play of plays) {
      const { eFx, eD } = play.cue;
      for (let k = 0; k < eD.length; k++) eFx[k].eff.reset(eD[k][0]);
    }
    for (const play of plays) {
      const { eFx, eD } = play.cue;
      for (let k = 0; k < eD.length; k++) {
        const fx = eFx[k], d = eD[k];
        fx.addEffectValue(d[0], effectValue(this.forms, d, play.time, play.speedScale), play.w.get(fx.j.id, d[0]));
      }
    }
    for (const play of plays) {
      const { eFx, eD } = play.cue;
      for (let k = 0; k < eD.length; k++) eFx[k].eff.flush(eD[k][0]);
    }
    let beam = 0, gobo = 0;
    for (const play of plays) {
      beam += play.cue.j.beam * play.w.def;
      gobo += play.cue.j.gobo * play.w.def;
    }
    this.beamIntensity = beam;
    this.goboIntensity = gobo;
  }

  /**
   * Advance towards segment time t: game frames on a fixed 1/60 s grid (whatever the display rate;
   * the state shown is the last frame at or before t), skipping ahead through stretches where every
   * clip is at full weight (each frame there only depends on its own time), and with coarser frames
   * while catching up from further than CATCH_UP_SECONDS (a seek). False if the deadline hit first.
   */
  advance(t: number, deadline = Infinity): boolean {
    while (this.time + FRAME <= t + 1e-9) {
      if (performance.now() > deadline) return false;
      const last = this.snapshots[this.snapshots.length - 1];
      if (this.time >= last.time + SNAPSHOT_SECONDS) this.snapshot();
      const remaining = t - this.time;
      let until = Infinity;
      for (const tr of this.tracks) {
        const u = tr.steadyUntil(this.time);
        if (u === null) {
          until = -1;
          break;
        }
        until = Math.min(until, u);
      }
      let next: number;
      if (until > this.time + FRAME * 2) next = this.time + FRAME * Math.max(1, Math.floor((Math.min(t, until - FRAME * 0.5) - this.time) / FRAME));
      else next = this.time + (remaining > CATCH_UP_SECONDS ? COARSE_FRAME : FRAME);
      this.processFrame(next, next - this.time);
      this.time = next;
    }
    return true;
  }

  /** Graph stop (FixtureSequenceMixerBehaviour.OnGraphStop -> FixtureCue.Stop for every cue): effect
   *  properties flushed back to the programmer values, globals 0. */
  stop() {
    for (const tr of this.tracks) {
      for (const cue of tr.cues) {
        for (let k = 0; k < cue.eD.length; k++) cue.eFx[k].eff.reset(cue.eD[k][0]);
        for (let k = 0; k < cue.eD.length; k++) cue.eFx[k].eff.flush(cue.eD[k][0]);
      }
    }
    // BeamRootBoostMixerBehaviour.OnGraphStop -> SetDefaultValues: the fixtures' own root boost again
    for (const r of this.rootBoosts) for (const f of r.fixtures) setRootBoost(f, f.defaultValue(509), f.defaultValue(510), f.defaultValue(511));
    for (const f of this.fixtures) f.lateUpdate();
    this.beamIntensity = 0;
    this.goboIntensity = 0;
  }
}

/** BeamRootBoostMixerBehaviour.SetValues (0x4FCA728): RootBoostPower / Range / AttenPower at weight 1, then flushed. */
function setRootBoost(f: Fixture, power: number, range: number, atten: number) {
  f.addProgrammerValue(509, power, 1, false);
  f.addProgrammerValue(510, range, 1, false);
  f.addProgrammerValue(511, atten, 1, false);
  f.prog.flush(509);
  f.prog.flush(510);
  f.prog.flush(511);
}

/** Snapshot of every fixture's setter state, to carry over into a segment without fixture sequences. */
type Snapshot = Map<number, SetterState>;
const cloneState = (s: SetterState): SetterState => ({
  ...s, beamScale: [...s.beamScale] as SetterState["beamScale"], goboScale: [...s.goboScale] as SetterState["goboScale"],
  rootBoost: [...s.rootBoost] as SetterState["rootBoost"], last: [...s.last] as SetterState["last"],
});

export interface DmxSegment {
  start: number;
  timeline: string;
}

/**
 * Plays the live's fixture sequences for any video time. Timelines load on demand; until a
 * segment's data is in, the fixtures keep their state.
 */
export class DmxEngine {
  readonly data: DmxJson;
  readonly fixtures = new Map<number, Fixture>();
  beamIntensity = 0;
  goboIntensity = 0;
  /** Bumped whenever the fixture state changes (renderers can skip work otherwise). */
  version = 0;
  /** False while still catching up with a seek (the state is somewhere before the requested time). */
  ready = false;
  /** Main-thread time per update() for catching up after a seek, in ms. */
  budgetMs = 12;
  private segments: DmxSegment[];
  private load: (path: string) => Promise<DmxTimelineJson | null>;
  private timelines = new Map<string, DmxTimelineJson | null | "loading">();
  private player: SegmentPlayer | null = null;
  private playerSeg = -1;
  private endStates = new Map<number, Snapshot>();
  /** A replay of a segment to its end, for the carried-over state (see carriedState). */
  private endJob: { seg: number; player: SegmentPlayer } | null = null;
  /** Segment time of the last update(), and the current segment's look-at tracks. */
  private local = 0;
  private lookAt: LightLookAt | null = null;
  private aims = new Map<number, PanTilt>();
  private vlbs = new Map<number, VlbClipData>();
  private inactive = new Map<number, Set<DmxPart>>();
  private floats = new Map<number, Record<string, number>>();

  constructor(data: DmxJson, segments: DmxSegment[], load: (path: string) => Promise<DmxTimelineJson | null>) {
    this.data = data;
    // a timeline absent from dmx.json (not in the dump) plays the fallback; null = exported, no sequences
    this.segments = resolveSegments(segments, (tl) => tl in data.timelines, data.fallback);
    this.load = load;
    for (const f of data.fixtures) if (f.kind !== "other") this.fixtures.set(f.id, new Fixture(f));
  }

  private segmentAt(t: number): number {
    let s = -1;
    for (let i = 0; i < this.segments.length; i++) if (this.segments[i].start <= t) s = i;
    return s;
  }

  /** The timeline data of segment i: loaded, null (none), or undefined while loading. */
  private timeline(i: number): DmxTimelineJson | null | undefined {
    const name = this.segments[i]?.timeline;
    if (!name) return null;
    const path = this.data.timelines[name];
    if (!path) return null;
    const cached = this.timelines.get(name);
    if (cached === "loading") return undefined;
    if (cached !== undefined) return cached;
    this.timelines.set(name, "loading");
    this.load(path)
      .then((d) => this.timelines.set(name, d))
      .catch(() => this.timelines.set(name, null));
    return undefined;
  }

  private restore(snap: Snapshot) {
    for (const [id, s] of snap) {
      const f = this.fixtures.get(id);
      if (f) f.s = cloneState(s);
    }
  }

  private snapshot(): Snapshot {
    const m: Snapshot = new Map();
    for (const [id, f] of this.fixtures) m.set(id, cloneState(f.s));
    return m;
  }

  /** Segment i's length in segment time (to the next segment, or its last clip). */
  private segmentEnd(i: number, tl: DmxTimelineJson): number {
    return this.segments[i + 1] ? this.segments[i + 1].start - this.segments[i].start : this.lastClipEnd(tl);
  }

  /** The scene's start state (Fixture.Start -> ApplyAllDefaultValues). */
  private defaults(): Snapshot {
    for (const f of this.fixtures.values()) f.resetSetter();
    return this.snapshot();
  }

  /**
   * The state the fixtures have entering segment i when it has no fixture sequences: they stay as the
   * last segment with sequences before it left them (its end state, after FixtureCue.Stop), or the
   * scene defaults if there is none. That end state is cached; computing it replays the segment in
   * slices of the budget (undefined until done or while timelines load).
   */
  private carriedState(i: number, deadline: number): Snapshot | undefined {
    let k = i - 1;
    for (; k >= 0; k--) {
      const tl = this.timeline(k);
      if (tl === undefined) return undefined;
      if (tl) break;
    }
    if (k < 0) return this.defaults();
    const cached = this.endStates.get(k);
    if (cached) return cached;
    const tl = this.timeline(k)!;
    if (!this.endJob || this.endJob.seg !== k) {
      const player = new SegmentPlayer(tl, this.fixtures, this.data.forms);
      player.start(0);
      this.endJob = { seg: k, player };
      this.player = null; // the fixtures now belong to the replay
      this.playerSeg = -1;
    }
    if (!this.endJob.player.advance(this.segmentEnd(k, tl), deadline)) return undefined;
    return this.finishSegment(k, this.endJob.player);
  }

  /** Stop a segment's player at its end and cache the state it leaves. */
  private finishSegment(k: number, player: SegmentPlayer): Snapshot {
    player.stop();
    const snap = this.snapshot();
    this.endStates.set(k, snap);
    if (this.endJob?.seg === k) this.endJob = null;
    return snap;
  }

  private lastClipEnd(tl: DmxTimelineJson): number {
    let e = 0;
    for (const tr of tl.tracks) for (const c of tr.clips) e = Math.max(e, c[1]);
    return e;
  }

  /** Bring the fixtures to video time t (in slices of budgetMs after a seek: see ready). */
  update(t: number) {
    const i = this.segmentAt(t);
    this.ready = false;
    if (i < 0) return;
    const deadline = performance.now() + this.budgetMs;
    // Playback crossing out of a segment: its player is (nearly) at the end, so finish it there and
    // keep its end state instead of replaying the whole segment later.
    if (this.player && this.playerSeg >= 0 && this.playerSeg !== i && !this.endStates.has(this.playerSeg)) {
      const k = this.playerSeg, tl = this.timeline(k);
      if (tl && this.segmentEnd(k, tl) - this.player.time < 1) {
        this.player.advance(this.segmentEnd(k, tl));
        this.finishSegment(k, this.player);
      }
    }
    const local = t - this.segments[i].start;
    this.local = local;
    const tl = this.timeline(i);
    if (tl === undefined) return; // loading: keep the current state
    if (!tl) {
      if (this.playerSeg !== i) {
        const snap = this.carriedState(i, deadline);
        if (!snap) return;
        this.restore(snap);
        this.player = null;
        this.playerSeg = i;
        this.beamIntensity = 0;
        this.goboIntensity = 0;
        this.version++;
      }
      this.ready = true;
      return;
    }
    if (this.playerSeg !== i || !this.player) {
      this.endJob = null; // a replay for a carried state shares the fixtures: drop it
      this.player = new SegmentPlayer(tl, this.fixtures, this.data.forms);
      this.player.start(0);
      this.playerSeg = i;
    } else if (local < this.player.time - 1e-6) this.player.rewind(local);
    if (this.player.time + FRAME <= local + 1e-9) {
      this.ready = this.player.advance(local, deadline);
      this.version++;
    } else this.ready = true;
    this.beamIntensity = this.player.beamIntensity;
    this.goboIntensity = this.player.goboIntensity;
  }

  /**
   * The lights the current segment turns onto members (lightLookAt.ts) at the last update's time: fixture id
   * -> [pan, tilt] to draw instead of the cues' values. Call once per drawn frame, after update().
   */
  aim(env: LookAtEnv): Map<number, PanTilt> {
    this.aims.clear();
    const tl = this.ready && this.player ? this.timeline(this.playerSeg) : null;
    if (!tl?.lookAts?.length) return this.aims;
    if (this.lookAt?.tracks !== tl.lookAts) this.lookAt = new LightLookAt(tl.lookAts);
    return this.lookAt.aim(this.local, this.segments[this.playerSeg].start, this.fixtures, env, this.aims);
  }

  /**
   * The fixtures showing their VolumetricLightBeam at the last update's time, with the clip data the beam
   * takes (VolumetricLightBeamSwitchingMixerBehaviour.ProcessFrame, 0x4FCD018: while a clip has weight it
   * requests the switch and calls SetVlbParam; otherwise the switcher goes back to the BeamCylinder).
   * Overlapping clips blend: the mixer takes the clips with weight ≥ 0.001 in order and folds them with
   * VolumetricLightBeamClipData.Blend (vlbMix).
   */
  vlbBeams(): Map<number, VlbClipData> {
    this.vlbs.clear();
    const tl = this.ready && this.player ? this.timeline(this.playerSeg) : null;
    for (const tr of tl?.vlb ?? []) {
      const data = vlbMix(tr.clips, this.local);
      if (data) for (const id of tr.fixtures) this.vlbs.set(id, data);
    }
    return this.vlbs;
  }

  /**
   * The fixture parts whose object an ActivationTrack has switched off at the last update's time: while the
   * segment plays, the object is active only inside its clips (ActivationMixerPlayable). Outside the segment the
   * parts show again (the tracks revert or end active).
   */
  inactiveParts(): Map<number, Set<DmxPart>> {
    this.inactive.clear();
    const tl = this.ready && this.player ? this.timeline(this.playerSeg) : null;
    for (const a of tl?.activations ?? []) {
      if (!inWindow(a.window, this.local) || a.clips.some(([s0, s1]) => s0 <= this.local && this.local < s1)) continue;
      let set = this.inactive.get(a.fixture);
      if (!set) this.inactive.set(a.fixture, (set = new Set()));
      for (const p of a.parts) set.add(p);
    }
    return this.inactive;
  }

  /**
   * The laser material floats a timeline's AnimationTrack sets at the last update's time (by fixture). Inside a
   * clip its values (sampled ones at the clip time); after a Hold clip until the next one starts, its last values
   * (Extrapolation.CalculateExtrapolationTimes); elsewhere, and outside the sub-timeline's window, none: the
   * material's own.
   */
  materialFloats(): Map<number, Record<string, number>> {
    this.floats.clear();
    const tl = this.ready && this.player ? this.timeline(this.playerSeg) : null;
    for (const m of tl?.materials ?? []) {
      if (!inWindow(m.window, this.local)) continue;
      let clip: (typeof m.clips)[number] | undefined;
      let at = 0;
      for (let i = 0; i < m.clips.length; i++) {
        const c = m.clips[i]; // sorted by start
        if (c.start <= this.local && this.local < c.end) {
          clip = c;
          at = this.local - c.start;
          break;
        }
        const next = m.clips[i + 1];
        if (c.end <= this.local && c.post === 1 && (!next || this.local < next.start)) {
          clip = c;
          at = c.end - c.start;
          break;
        }
      }
      if (!clip) continue;
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(clip.floats)) {
        out[k] = typeof v === "number" ? v : v[Math.min(v.length - 1, Math.round(at * (clip.rate ?? 30)))];
      }
      this.floats.set(m.fixture, out);
    }
    return this.floats;
  }
}

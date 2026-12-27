/**
 * The stage's light controllers (stage.json `controllers`, the game's components on stage nodes), as
 * pjsk.cleista.cc's mv-stage-controllers.js plays them:
 * - ShaderProperty: its renderer's `_Color` = colour × intensity (both animated by `color.r/g/b/a` and `intensity`
 *   tracks on its node: the spotlights', downlights' and beams' colours); `autoDisableRenderer` hides the renderer
 *   while that alpha is ~0. Only shaders that read `_Color` show it (the beams' Brightness/Transparent), as in the game.
 * - ShaderPropertyGroup: while its `overrideColor` / `overrideIntensity` switches are on (parameters, animated by
 *   tracks), its colour / intensity replace its properties'; once a switch is off, a property without tracks of its own
 *   keeps the group's value from the last override.
 * - LookAtAxis: the node turned to the camera about one axis (in Unity space, its ZXY Euler angles with the others
 *   zeroed), so flat beam cards keep facing the camera.
 * A controller's `behaviourEnabled` track switches it on and off (a ShaderProperty off leaves its renderer's colour).
 * - ShaderPropertyControlGroup / ShaderPropertyMetaControlGroup: the stage timeline's ColorTrack / IntensityTrack (and
 *   Meta*) set their members' colour or intensity (stage.json `controlGroupTracks`, `controlGroupTrack` below), after
 *   the members' own tracks and before the ShaderPropertyGroups (no member of a control group has colour or intensity
 *   tracks of its own or sits in a ShaderPropertyGroup in the 7.2.0 MVs, 2026-12-26).
 */
import * as THREE from "three";
import { gradientAt, type Gradient } from "./MvEffects";
import { animatedBool, clipWeight, groupTracks, sampleGroup, type Track } from "./tracks";

export interface ControllerDef {
  node: string;
  name?: string;
  class: string;
  enabled?: boolean;
  parameters?: {
    color?: { r: number; g: number; b: number; a: number };
    intensity?: number;
    autoDisableRenderer?: number;
    overrideColor?: number;
    overrideIntensity?: number;
    axis?: number;
  };
  references?: { properties?: string[]; groupTargets?: (string | null)[] };
}

/** A control-group clip's sequence (ControlGroupSingleLayerSequence: its processor's layer type, range and process). */
interface ControlGroupSequence {
  duration: number;
  layerType: number;
  range: { rangeType?: number; offsetIndex?: number };
  process: {
    colorType?: number;
    color?: { r: number; g: number; b: number; a: number };
    /** a UnityEngine.Gradient as serialized (MvEffects' gradientAt) */
    gradient?: Gradient;
    valueType?: number;
    value?: number;
    isInverse?: number;
    offset?: number;
  };
}

/** stage.json `controlGroupTracks` (export_pjsk_mv_stage.py control_group_tracks). */
export interface ControlGroupTrack {
  name: string;
  property: "color" | "intensity";
  meta: boolean;
  muted?: boolean;
  /** the node of the control group the track binds; null: none */
  target: string | null;
  applyDefault?: boolean;
  default: number | number[];
  clips: {
    start: number;
    duration: number;
    easeIn?: number;
    easeOut?: number;
    blendIn?: number;
    blendOut?: number;
    applyDefault?: boolean;
    default: number | number[];
    sequences: ControlGroupSequence[];
    /** what of the clip the player doesn't play (the exporter's reasons): such a clip is left out */
    unplayed?: string[];
  }[];
}

/** A controller's own animated values: its colour, intensity and on / off. */
interface Animated {
  def: ControllerDef;
  initialColor: number[];
  initialIntensity: number;
  colorTracks: { g: Track[]; channel: number }[];
  intensityTracks: Track[][];
  enabledTracks: Track[][];
}

interface PropertyState extends Animated {
  color: number[];
  intensity: number;
  enabled: boolean;
  /** color × intensity: the renderer's `_Color` */
  output: number[];
  autoDisable: boolean;
}

interface GroupState extends Animated {
  targets: PropertyState[];
  switches: { g: Track[]; key: "overrideColor" | "overrideIntensity" }[];
  /** when each override was on (for the hold) */
  intervals: { color: [number, number][]; intensity: [number, number][] };
}

export interface StageControllers {
  /** the nodes whose renderer takes a ShaderProperty's colour */
  propertyIds: string[];
  /** whether there are LookAtAxis nodes to aim */
  hasLook: boolean;
  /** Controller values at song time t. */
  update(t: number): void;
  /** A ShaderProperty's `_Color` now (after update), or null while it's off. */
  colorOf(id: string): number[] | null;
  /** A ShaderProperty's colour and intensity now (after update; while it's off, its sampled values), or null without one. */
  valuesOf(id: string): { color: number[]; intensity: number } | null;
  /** Whether autoDisableRenderer hides a ShaderProperty's renderer now. */
  hidden(id: string): boolean;
  /** Turn the LookAtAxis nodes to the camera (the stage's matrices current). */
  aim(camera: THREE.Camera): void;
}

const STEP = 1 / 60;
/** ShaderProperty.OnUpdate's autoDisableRenderer: the renderer on while alpha × intensity is above this (7.2.0 rodata) */
export const AUTO_DISABLE_ALPHA = 0.009999999776482582;
const rgba = (c?: { r: number; g: number; b: number; a: number }) => (c ? [c.r, c.g, c.b, c.a] : [1, 1, 1, 1]);
const CHANNEL: Record<string, number> = { "color.r": 0, "color.g": 1, "color.b": 2, "color.a": 3 };

/** The controller's colour (into `color`) and intensity at t: its own tracks over its parameters. */
function sampleValues(a: Animated, t: number, color: number[]): number {
  for (let c = 0; c < 4; c++) color[c] = a.initialColor[c];
  let intensity = a.initialIntensity;
  for (const { g, channel } of a.colorTracks) {
    const r = sampleGroup(g, t);
    if (r && typeof r.value === "number") color[channel] = r.value;
  }
  for (const g of a.intensityTracks) {
    const r = sampleGroup(g, t);
    if (r && typeof r.value === "number") intensity = r.value;
  }
  return intensity;
}

function sampleEnabled(a: Animated, t: number): boolean {
  let on = a.def.enabled !== false;
  for (const g of a.enabledTracks) {
    const r = sampleGroup(g, t);
    if (r && typeof r.value === "number") on = animatedBool(r.value);
  }
  return on;
}

type Value = number | number[];
const LAYER_OVERRIDE = 0, LAYER_MULTIPLE = 1, LAYER_ADD = 2;
/** where no clip plays and the track has no default, the members hold what the last frame of the clip before set */
const HOLD_EPSILON = 1e-4;

/**
 * A control-group track's mixer (7.2.0, Sekai.Timeline.Common.ShaderProperty; ShaderPropertyControlGroupMixerBehaviourBase
 * .ProcessFrame 0x94039E0 / 0x94047C8, the Meta ones 0x94067DC / 0x940770C).
 * - No clip with start ≤ t < end (ControlGroupMixerBehaviourBase.PrepareFrame, 0xA1DF4A8): the track's default onto every
 *   member if isApplyDefault, else nothing, so the members keep what the last frame set (`when`: the mix just before the
 *   end of the latest clip that ended).
 * - Each clip playing, in clip order: its default onto every member if isApplyDefault (ApplyAll, Override); the range's
 *   indexes (DefaultRange.GetTargetIndexesAll, 0xA7F5A48: every member, rotated by offsetIndex, so every member gets every
 *   clip); the process's value (FloatProcess / ColorProcess.GetProcessResult, 0x518642C / 0x5186A54: the constant, or the
 *   gradient at fmodf(offset + 1, 1), 1 − that when isInverse; no moving offset, so not the sequence time); × the clip's
 *   weight, summed over the clips.
 * - The sum goes onto the members (ApplyRange, ApplyValue 0x518484C / 0x5183D44) by the first playing clip's layer type:
 *   Override sets the field, Multiple multiplies it, Add adds to it.
 * A member is the ShaderProperty on the index-th group target (ShaderPropertyControlGroup.GetProperty, 0x5619D4C); a meta
 * group's index k is the k-th member of each of its control groups, up to the smallest group's size, missing groups
 * skipped (GetSubGroupMinCount 0x9408014, MetaIntensityMixerBehaviour.ApplyValue 0x5185980).
 */
function controlGroupTrack(track: ControlGroupTrack, subgroups: (PropertyState | null)[][]) {
  const isColor = track.property === "color";
  const f = Math.fround;
  const processValue = (s: ControlGroupSequence): Value => {
    const pr = s.process;
    if (!isColor) return pr.value ?? 0;
    if (pr.colorType !== 1 || !pr.gradient) return rgba(pr.color);
    let x = f(f(f(pr.offset ?? 0) + 1) % 1);
    if (pr.isInverse) x = f(1 - x);
    return gradientAt(pr.gradient, x, [1, 1, 1, 1]);
  };
  const clips = track.clips
    .filter((c) => !c.unplayed?.length && c.sequences.length === 1)
    .map((c) => ({ ...c, end: c.start + c.duration, value: processValue(c.sequences[0]), layer: c.sequences[0].layerType ?? LAYER_OVERRIDE }));
  const groupCount = subgroups.length ? Math.min(...subgroups.map((g) => g.length)) : 0;
  const isPlaying = (c: (typeof clips)[number], t: number) => c.start <= t && t < c.end;

  const applyAll = (v: Value, layer: number) => {
    for (const g of subgroups) {
      for (let k = 0; k < groupCount; k++) {
        const p = g[k];
        if (!p) continue;
        if (isColor) {
          const c = v as number[];
          for (let i = 0; i < 4; i++) p.color[i] = layer === LAYER_ADD ? p.color[i] + c[i] : layer === LAYER_MULTIPLE ? p.color[i] * c[i] : c[i];
        } else {
          const x = v as number;
          p.intensity = layer === LAYER_ADD ? p.intensity + x : layer === LAYER_MULTIPLE ? p.intensity * x : x;
        }
      }
    }
  };
  const sum: number[] = [0, 0, 0, 0];

  return {
    /** the time whose frame last wrote the members by t (t itself, or just before the end of the latest clip), or null */
    when(t: number): number | null {
      if (track.muted || !groupCount || !clips.length) return null;
      if (track.applyDefault || clips.some((c) => isPlaying(c, t))) return t;
      let last = -Infinity;
      for (const c of clips) if (c.end <= t && c.end > last) last = c.end;
      return last === -Infinity ? null : last - HOLD_EPSILON;
    },
    /** the track's frame at time te (from `when`) onto its members */
    apply(te: number) {
      let any = false, layer = LAYER_OVERRIDE;
      sum.fill(0);
      for (const c of clips) {
        if (!isPlaying(c, te)) continue;
        if (c.applyDefault) applyAll(c.default, LAYER_OVERRIDE);
        if (!any) layer = c.layer;
        any = true;
        const w = clipWeight(c, te);
        if (Array.isArray(c.value)) for (let i = 0; i < 4; i++) sum[i] += c.value[i] * w;
        else sum[0] += c.value * w;
      }
      if (any) applyAll(isColor ? sum : sum[0], layer);
      else if (track.applyDefault) applyAll(track.default, LAYER_OVERRIDE);
    },
  };
}

export function createStageControllers(
  defs: ControllerDef[], tracks: Track[] | undefined, nodeOf: (id: string) => THREE.Object3D | undefined,
  cgTracks: ControlGroupTrack[] = [],
): StageControllers {
  const byTarget = new Map<string, Track[][]>();
  for (const g of groupTracks(tracks)) {
    const id = String(g[0].target);
    if (!byTarget.has(id)) byTarget.set(id, []);
    byTarget.get(id)!.push(g);
  }
  const animated = (d: ControllerDef): Animated => {
    const own = byTarget.get(String(d.node)) ?? [];
    return {
      def: d,
      initialColor: rgba(d.parameters?.color),
      initialIntensity: d.parameters?.intensity ?? 1,
      colorTracks: own.filter((g) => CHANNEL[g[0].property] !== undefined).map((g) => ({ g, channel: CHANNEL[g[0].property] })),
      intensityTracks: own.filter((g) => g[0].property === "intensity"),
      enabledTracks: own.filter((g) => g[0].property === "behaviourEnabled"),
    };
  };

  const properties = new Map<string, PropertyState>();
  for (const d of defs) {
    if (d.class !== "ShaderProperty" || !nodeOf(String(d.node))) continue;
    const a = animated(d);
    properties.set(String(d.node), {
      ...a, color: [...a.initialColor], intensity: a.initialIntensity, enabled: d.enabled !== false, output: [0, 0, 0, 0],
      autoDisable: !!d.parameters?.autoDisableRenderer,
    });
  }

  // the control-group tracks, each on the members of the group it binds (a ColorTrack / IntensityTrack on a
  // ShaderPropertyControlGroup, a Meta* one on a ShaderPropertyMetaControlGroup: the mixer's Target cast, OnSetup)
  const groupOn = (node: string | null | undefined, cls: string) => (node ? defs.find((d) => String(d.node) === node && d.class === cls) : undefined);
  const membersOf = (g: ControllerDef | undefined) => (g?.references?.groupTargets ?? []).map((id) => (id ? properties.get(String(id)) ?? null : null));
  const controlGroupTracks = cgTracks
    .filter((tr) => tr.target && tr.clips.length)
    .map((tr) => {
      const g = groupOn(tr.target, tr.meta ? "ShaderPropertyMetaControlGroup" : "ShaderPropertyControlGroup");
      const subgroups = !g ? [] : tr.meta
        ? (g.references?.groupTargets ?? []).map((id) => groupOn(id, "ShaderPropertyControlGroup")).filter((x) => !!x).map(membersOf)
        : [membersOf(g)];
      return controlGroupTrack(tr, subgroups);
    });

  const switchesAt = (g: GroupState, t: number) => {
    const on = { overrideColor: !!g.def.parameters?.overrideColor, overrideIntensity: !!g.def.parameters?.overrideIntensity };
    for (const { g: tr, key } of g.switches) {
      const r = sampleGroup(tr, t);
      if (r && typeof r.value === "number") on[key] = animatedBool(r.value);
    }
    return on;
  };
  const groups: GroupState[] = [];
  for (const d of defs) {
    if (d.class !== "ShaderPropertyGroup") continue;
    const own = byTarget.get(String(d.node)) ?? [];
    const g: GroupState = {
      ...animated(d),
      targets: (d.references?.properties ?? []).map((x) => properties.get(String(x))).filter((x): x is PropertyState => !!x),
      switches: own
        .filter((x) => x[0].property === "overrideColor" || x[0].property === "overrideIntensity")
        .map((x) => ({ g: x, key: x[0].property as "overrideColor" | "overrideIntensity" })),
      intervals: { color: [], intensity: [] },
    };
    if (g.switches.length || g.enabledTracks.length) {
      // the override intervals, stepped at 60 Hz over the switch tracks' span
      let end = 0;
      for (const tr of [...g.switches.map((x) => x.g), ...g.enabledTracks]) for (const x of tr) end = Math.max(end, (x.start ?? 0) + (x.duration ?? 0));
      const open: { color: number | null; intensity: number | null } = { color: null, intensity: null };
      for (let i = 0, n = Math.ceil(end / STEP) + 1; i <= n; i++) {
        const t = Math.min(i * STEP, end + STEP);
        const on = switchesAt(g, t);
        const enabled = sampleEnabled(g, t);
        for (const [field, flag] of [["color", "overrideColor"], ["intensity", "overrideIntensity"]] as const) {
          const live = enabled && on[flag];
          if (live && open[field] === null) open[field] = t;
          else if (!live && open[field] !== null) {
            g.intervals[field].push([open[field]!, t]);
            open[field] = null;
          }
        }
      }
      for (const field of ["color", "intensity"] as const) if (open[field] !== null) g.intervals[field].push([open[field]!, Infinity]);
    }
    groups.push(g);
  }
  /** the last moment an override was on, up to t (its value then is held) */
  const lastOverride = (intervals: [number, number][], t: number) => {
    let last: number | null = null;
    for (const [start, end] of intervals) {
      if (start > t) break;
      last = Math.min(t, end - STEP / 2);
    }
    return last;
  };

  const look = defs
    .filter((d) => d.class === "LookAtAxis" && d.enabled !== false && nodeOf(String(d.node)))
    .map((d) => ({ node: nodeOf(String(d.node))!, axis: d.parameters?.axis ?? 1 }));
  const depth = (n: THREE.Object3D) => {
    let k = 0;
    for (let p: THREE.Object3D | null = n; p; p = p.parent) k++;
    return k;
  };
  look.sort((a, b) => depth(a.node) - depth(b.node));
  const groupColor = [0, 0, 0, 0];

  return {
    propertyIds: [...properties.keys()],
    hasLook: look.length > 0,
    update(t) {
      for (const p of properties.values()) {
        p.intensity = sampleValues(p, t, p.color);
        p.enabled = sampleEnabled(p, t);
      }
      // each track's last frame by t, the oldest first, so a member shows the last write (a holding track wrote before
      // one that's playing now); equal times in timeline order
      const due: { track: (typeof controlGroupTracks)[number]; te: number }[] = [];
      for (const track of controlGroupTracks) {
        const te = track.when(t);
        if (te !== null) due.push({ track, te });
      }
      due.sort((a, b) => a.te - b.te);
      for (const { track, te } of due) track.apply(te);
      for (const g of groups) {
        const live = sampleEnabled(g, t);
        const on = switchesAt(g, t);
        const intensityNow = sampleValues(g, t, groupColor);
        const colorNow = [...groupColor];
        for (const target of g.targets) {
          // on now: the group's values; off: a target without its own tracks keeps the last override's
          if (live && on.overrideColor) target.color = [...colorNow];
          else if (!target.colorTracks.length) {
            const last = lastOverride(g.intervals.color, t);
            if (last !== null) {
              sampleValues(g, last, groupColor);
              target.color = [...groupColor];
            }
          }
          if (live && on.overrideIntensity) target.intensity = intensityNow;
          else if (!target.intensityTracks.length) {
            const last = lastOverride(g.intervals.intensity, t);
            if (last !== null) target.intensity = sampleValues(g, last, groupColor);
          }
        }
      }
      for (const p of properties.values()) for (let c = 0; c < 4; c++) p.output[c] = p.color[c] * p.intensity;
    },
    colorOf(id) {
      const p = properties.get(id);
      return p && p.enabled ? p.output : null;
    },
    valuesOf(id) {
      const p = properties.get(id);
      return p ? { color: p.color, intensity: p.intensity } : null;
    },
    hidden(id) {
      const p = properties.get(id);
      return !!p && p.enabled && p.autoDisable && !(p.output[3] > AUTO_DISABLE_ALPHA);
    },
    aim(camera) {
      aimLookAt(look, camera);
    },
  };
}

const _cam = new THREE.Vector3(), _pos = new THREE.Vector3(), _dir = new THREE.Vector3(), _right = new THREE.Vector3(), _up = new THREE.Vector3();
const _q = new THREE.Quaternion(), _parent = new THREE.Quaternion(), _basis = new THREE.Matrix4(), _euler = new THREE.Euler();

/**
 * LookAtAxis (7.2.0, UpdateCamera 0x562B0C4, at each camera's render): the node's rotation = LookRotation(node − camera)
 * in its parent's space, its Unity Euler angles kept on `axis` only (0 x, 1 y, 2 z, else all). The stage's and the
 * effects' (their matrices current).
 */
export function aimLookAt(look: readonly { node: THREE.Object3D; axis: number }[], camera: THREE.Camera) {
  camera.getWorldPosition(_cam);
  for (const { node, axis } of look) {
    node.getWorldPosition(_pos);
    // in Unity space (x negated): the node's +z away from the camera, kept to the one axis
    _dir.set(-(_pos.x - _cam.x), _pos.y - _cam.y, _pos.z - _cam.z);
    if (_dir.lengthSq() < 1e-12) continue;
    _dir.normalize();
    _right.crossVectors(_up.set(0, 1, 0), _dir);
    if (_right.lengthSq() < 1e-12) _right.set(1, 0, 0);
    _right.normalize();
    _up.crossVectors(_dir, _right).normalize();
    _q.setFromRotationMatrix(_basis.makeBasis(_right, _up, _dir));
    if (node.parent) {
      node.parent.getWorldQuaternion(_parent);
      _parent.set(_parent.x, -_parent.y, -_parent.z, _parent.w);
    } else _parent.identity();
    _q.premultiply(_parent.invert());
    // Unity's ZXY Euler (its eulerAngles), three's "YXZ"
    _euler.setFromQuaternion(_q, "YXZ");
    const all = axis !== 0 && axis !== 1 && axis !== 2;
    _euler.set(all || axis === 0 ? _euler.x : 0, all || axis === 1 ? _euler.y : 0, all || axis === 2 ? _euler.z : 0, "YXZ");
    _q.setFromEuler(_euler);
    node.quaternion.set(_q.x, -_q.y, -_q.z, _q.w);
    node.updateMatrixWorld(true);
  }
}

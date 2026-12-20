/**
 * The gacha pull animation's data and its evaluation (#156, docs/gacha.md): the GetCardAnimation scene (the client's
 * level51) as scripts/export_gacha_anim.py writes it to gacha/anim/scene.json, and Unity Timeline's rules for what an
 * AnimationTrack, ActivationTrack or ControlTrack does to the scene at a time. Pure functions, so the tests can run
 * them in Node (src/gacha/anim/timeline.test.mjs).
 */

export type V3 = [number, number, number];

export interface Director {
  timeline: string;
  playOnAwake: boolean;
  /** DirectorWrapMode: 0 Hold, 1 Loop, 2 None */
  wrapMode: number;
}

export interface SceneNode {
  director?: Director | null;
  id: number;
  path: string;
  name: string;
  parent: number;
  active: boolean;
  pos: V3;
  euler: V3;
  scale: V3;
  sprite: string | null;
  color: [number, number, number, number];
  sortingLayerValue?: number;
  order?: number;
  blend?: string;
  particle?: string | null;
  script?: string;
  /** a SpriteMask on the object (its sprite set at run time) */
  spriteMask?: { sprite: string | null; alphaCutoff: number; enabled: boolean } | null;
  /** SpriteRenderer.maskInteraction: 0 none, 1 visible inside masks, 2 visible outside */
  maskInteraction?: number;
}

export interface SpriteInfo {
  file: string;
  w: number;
  h: number;
  pivot: [number, number];
  ppu: number;
}

/** [time, value, inSlope, outSlope] as Unity keeps a keyframe; an infinite slope is a step. */
export type Key = [number, number, number, number];

export interface ClipCurve {
  path: string;
  node: number | null;
  prop: string;
  type: "float" | "bool" | "int";
  keys: Key[];
}

export interface Clip {
  length: number;
  loop: boolean;
  curves: ClipCurve[];
}

export interface TimelineClip {
  start: number;
  duration: number;
  clipIn: number;
  timeScale: number;
  asset: string;
  fields?: Record<string, unknown>;
  /** TimelineClip.ClipExtrapolation: 0 None, 1 Hold, 2 Loop, 3 PingPong, 4 Continue */
  preExtrapolation?: number;
  postExtrapolation?: number;
  easeIn?: number;
  easeOut?: number;
}

export interface Marker {
  time: number;
  type: string;
  fields?: Record<string, unknown>;
}

export interface Track {
  name: string;
  type: string;
  group: string | null;
  muted: boolean;
  binding: number | null;
  clips: TimelineClip[];
  markers: Marker[];
  /** AnimationTrack: m_InfiniteClip ({clip}: a recorded clip the track plays over the whole timeline) and its
   * m_InfiniteClipPre/PostExtrapolation */
  fields?: { m_InfiniteClip?: { clip: string } | null; m_InfiniteClipPreExtrapolation?: number; m_InfiniteClipPostExtrapolation?: number };
}

export interface Timeline {
  duration: number;
  tracks: Track[];
}

export interface SceneJson {
  fps: number;
  camera: { size: number; pos: V3; near?: number; far?: number };
  nodes: SceneNode[];
  sprites: Record<string, SpriteInfo>;
  clips: Record<string, Clip>;
  timelines: Record<string, Timeline>;
}

/** A curve's value at t: Unity's cubic Hermite between keys, steps where a slope is infinite, held past the ends. */
export function evalCurve(keys: Key[], t: number, stepped = false): number {
  const n = keys.length;
  if (n === 0) return 0;
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys[n - 1][0]) return keys[n - 1][1];
  let i = 0;
  // binary search for the segment
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  i = lo;
  const [t0, v0, , out0] = keys[i];
  const [t1, v1, in1] = keys[i + 1];
  if (stepped || !Number.isFinite(out0) || !Number.isFinite(in1)) return v0;
  const dt = t1 - t0;
  if (dt <= 0) return v1;
  const s = (t - t0) / dt;
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = s3 - s2;
  return h00 * v0 + h10 * out0 * dt + h01 * v1 + h11 * in1 * dt;
}

/**
 * The clip's own time for timeline time t, or null when the clip doesn't apply (TimelineClip extrapolation: before
 * its start, after its end).
 */
export function clipTime(c: TimelineClip, t: number, clipLength: number): number | null {
  const end = c.start + c.duration;
  const scale = c.timeScale || 1;
  let local: number;
  if (t < c.start) {
    const pre = c.preExtrapolation ?? 0;
    if (pre === 0) return null;
    local = pre === 1 ? 0 : (t - c.start) * scale;
  } else if (t >= end) {
    const post = c.postExtrapolation ?? 0;
    if (post === 0) return null;
    local = post === 1 ? c.duration * scale : (t - c.start) * scale;
    if (post === 2 && clipLength > 0) local = ((local % clipLength) + clipLength) % clipLength;
    if (post === 3 && clipLength > 0) {
      const p = local % (2 * clipLength);
      local = p > clipLength ? 2 * clipLength - p : p;
    }
    return local + c.clipIn;
  } else {
    local = (t - c.start) * scale;
  }
  return local + c.clipIn;
}

/** A clip's weight at timeline time t from its ease in / out (linear, Timeline's default mix curves are linear). */
export function clipWeight(c: TimelineClip, t: number): number {
  const into = t - c.start;
  const left = c.start + c.duration - t;
  let w = 1;
  if (c.easeIn && into < c.easeIn) w = Math.min(w, Math.max(0, into / c.easeIn));
  if (c.easeOut && left < c.easeOut) w = Math.min(w, Math.max(0, left / c.easeOut));
  return w;
}

/**
 * The clips of one track that apply at t: those playing (several where they overlap and blend); else, in a gap,
 * only the clip before it holding past its end (post-extrapolation fills the gap up to the next clip), or before the
 * first clip that one's pre-extrapolation. (Timeline keeps an extrapolation per clip, but it only ever covers a gap.)
 */
export function applying(clips: TimelineClip[], t: number): TimelineClip[] {
  const sorted = [...clips].sort((a, b) => a.start - b.start);
  const playing = sorted.filter((c) => t >= c.start && t < c.start + c.duration);
  if (playing.length) return playing;
  if (!sorted.length) return [];
  if (t < sorted[0].start) return (sorted[0].preExtrapolation ?? 0) ? [sorted[0]] : [];
  const before = sorted.filter((c) => c.start + c.duration <= t).pop();
  return before && (before.postExtrapolation ?? 0) ? [before] : [];
}

/** What a frame sets: per node, property → value; and which nodes the activation tracks turn on or off. */
export interface Pose {
  props: Map<number, Map<string, number>>;
  active: Map<number, boolean>;
}

export function emptyPose(): Pose {
  return { props: new Map(), active: new Map() };
}

function setProp(pose: Pose, node: number, prop: string, value: number, weight: number) {
  let m = pose.props.get(node);
  if (!m) pose.props.set(node, (m = new Map()));
  const prev = m.get(prop);
  m.set(prop, weight >= 1 || prev === undefined ? value : prev + (value - prev) * weight);
}

/**
 * Evaluate a timeline's AnimationTracks and ActivationTracks at time t into `pose` (later tracks override earlier
 * ones). `muted` decides which group tracks are muted (the players mute all groups but the one the pull needs).
 */
export function evaluate(scene: SceneJson, tl: Timeline, t: number, pose: Pose, muted: (group: string | null) => boolean) {
  for (const track of tl.tracks) {
    if (track.muted || muted(track.group)) continue;
    if (track.type === "ActivationTrack" || track.type === "OneshotActivationTrack") {
      if (track.binding === null) continue;
      const on = track.clips.some((c) => t >= c.start && t < c.start + c.duration);
      if (track.type === "ActivationTrack" || on) pose.active.set(track.binding, on);
      continue;
    }
    if (track.type === "ControlTrack") {
      // ControlPlayableAsset: its source object is on while the clip plays
      for (const c of track.clips) {
        const src = (c.fields?.sourceGameObject as { node?: number } | undefined)?.node;
        if (src !== undefined && t >= c.start && t < c.start + c.duration) pose.active.set(src, true);
      }
      continue;
    }
    if (track.type !== "AnimationTrack") continue;
    const infinite = track.fields?.m_InfiniteClip?.clip;
    if (infinite && !track.clips.length) {
      const clip = scene.clips[infinite];
      if (clip) {
        // an infinite clip runs on timeline time; Hold (1) past its ends
        const local = Math.max(0, Math.min(t, clip.length));
        for (const curve of clip.curves) {
          const node = curve.node ?? track.binding;
          if (node === null) continue;
          const v = evalCurve(curve.keys, local, curve.type !== "float");
          if (curve.prop === "m_IsActive") pose.active.set(node, v >= 0.5);
          else setProp(pose, node, curve.prop, v, 1);
        }
      }
      continue;
    }
    const now = applying(track.clips, t);
    // what the clips playing now animate; a property only an earlier clip on the track animated keeps the value that
    // clip left it at, on / off states included (the game's pack: pack_entry fades pack_01_sprite_full in from a stored
    // alpha 0 and pack_entry_loop doesn't animate the alpha, yet the footage shows the pack through the tap wait; and
    // pack_open switches pack_01 off, which card_set doesn't animate, and the footage shows it gone once it's opened)
    const animated = new Set<string>();
    for (const c of now) {
      const clip = scene.clips[c.asset];
      if (!clip) continue;
      const local = clipTime(c, t, clip.length);
      if (local === null) continue;
      const w = t >= c.start && t < c.start + c.duration ? clipWeight(c, t) : 1;
      for (const curve of clip.curves) {
        const node = curve.node ?? track.binding;
        if (node === null) continue;
        animated.add(`${node}|${curve.prop}`);
        const v = evalCurve(curve.keys, local, curve.type !== "float");
        if (curve.prop === "m_IsActive") pose.active.set(node, v >= 0.5);
        else setProp(pose, node, curve.prop, v, w);
      }
    }
    const earlier = track.clips.filter((c) => !now.includes(c) && c.start + c.duration <= t).sort((a, b) => b.start - a.start);
    for (const c of earlier) {
      const clip = scene.clips[c.asset];
      if (!clip) continue;
      const local = clipTime(c, c.start + c.duration - 1e-6, clip.length);
      if (local === null) continue;
      for (const curve of clip.curves) {
        const node = curve.node ?? track.binding;
        if (node === null || animated.has(`${node}|${curve.prop}`)) continue;
        animated.add(`${node}|${curve.prop}`);
        const v = evalCurve(curve.keys, local, curve.type !== "float");
        if (curve.prop === "m_IsActive") pose.active.set(node, v >= 0.5);
        else setProp(pose, node, curve.prop, v, 1);
      }
    }
  }
}

/** The markers of the unmuted tracks crossed going from `from` (exclusive) to `to` (inclusive). */
export function markersBetween(tl: Timeline, from: number, to: number, muted: (group: string | null) => boolean): { track: Track; marker: Marker }[] {
  const out: { track: Track; marker: Marker }[] = [];
  for (const track of tl.tracks) {
    if (track.muted || muted(track.group)) continue;
    for (const marker of track.markers) if (marker.time > from && marker.time <= to) out.push({ track, marker });
  }
  return out.sort((a, b) => a.marker.time - b.marker.time);
}

/** A sequence track's state clips (PackSequenceTrack / CardSequenceTrack): [state, start, end], in time order. */
export function sequenceStates(tl: Timeline, trackType: string, muted: (group: string | null) => boolean): { state: number; start: number; end: number; clip: TimelineClip }[] {
  const track = tl.tracks.find((tr) => tr.type === trackType && !tr.muted && !muted(tr.group));
  if (!track) return [];
  return track.clips
    .map((c) => ({ state: Number(c.fields?._state ?? -1), start: c.start, end: c.start + c.duration, clip: c }))
    .sort((a, b) => a.start - b.start);
}

/**
 * The effect sub-timelines a timeline starts (OneshotActivationTrack: it switches an object on, whose PlayableDirector
 * plays its own timeline on awake), evaluated at their own time into `pose`. Wrap mode None: a sub-timeline stops at
 * its end (the object stays on).
 */
export function evaluateOneshots(scene: SceneJson, tl: Timeline, t: number, pose: Pose, muted: (group: string | null) => boolean, depth = 0) {
  if (depth > 3) return;
  const nodes = new Map(scene.nodes.map((n) => [n.id, n]));
  for (const track of tl.tracks) {
    if (track.type !== "OneshotActivationTrack" || track.muted || muted(track.group) || track.binding === null) continue;
    const started = track.clips.filter((c) => t >= c.start).pop();
    if (!started) continue;
    const dir = nodes.get(track.binding)?.director;
    const sub = dir && scene.timelines[dir.timeline];
    if (!sub) continue;
    const local = t - started.start;
    if (dir.wrapMode === 2 && local > sub.duration) continue;
    const lt = dir.wrapMode === 1 && sub.duration > 0 ? local % sub.duration : Math.min(local, sub.duration);
    evaluate(scene, sub, lt, pose, () => false);
    evaluateOneshots(scene, sub, lt, pose, () => false, depth + 1);
  }
}

/**
 * My camera: camera work someone makes for a live (docs/live-viewer.md, "My camera"; #187). Recorded free-camera
 * moves and ready-made moves (push in / pull back, orbit, cut to a fixed camera) are clips on one track, compiled
 * into the song cameras' own shape (TimelineCameraJson: rigs animated by clips, ActiveCameraTrack clips that put
 * them on air), so TimelineCameraPlayer plays them as it plays the songs' cameras. Unity space throughout.
 *
 * Pure (no DOM, no stage): the file and link formats, the edits, the recorder and the compiler. Unit tests in
 * myCamera.test.mjs.
 */
import type { Quat, Vec3 } from "./humanoid.ts";
import { unityEuler, type CameraPose } from "./broadcastCamera.ts";
import { easeInOut, type ActiveClip, type CameraClip, type Pose7, type TimelineCam, type TimelineCameraJson } from "./timelineCamera.ts";
import { deltaAngle } from "./unityMath.ts";

export type Shot = "face" | "bust" | "full" | "wide";
export const SHOTS: Shot[] = ["face", "bust", "full", "wide"];

/**
 * A shot, as the song timelines' cameras set one up round a member's base point (her hips on the floor,
 * `ignoreHeight`): how tall the frame is at her (metres at DISTANCE: the fov), the pivot's height above the floor
 * (Cam_Move y, the frame's centre) and Cam_RotX (degrees; positive puts the camera below the pivot, looking up).
 * Within what the song timelines use: over fes-20260330's and fes-20251031's 14 timelines (1,672 rig clips), 80% have
 * Cam_Move y 0.8–1.4 m (median 1.2), Cam_RotX −3.5° to 7.6° (median 0.8°) and 8–44° of fov (median 18°); their
 * ActiveCameraTrack clips track the hips alone in 926 of 1,177 and ignore height in 1,071.
 */
export const SHOT_FRAME: Record<Shot, { height: number; y: number; pitch: number }> = {
  face: { height: 0.45, y: 1.42, pitch: 2 },
  bust: { height: 1.1, y: 1.2, pitch: 3 },
  full: { height: 2.3, y: 0.85, pitch: 0 },
  wide: { height: 5, y: 1.0, pitch: -4 },
};

/** Cam_PosZ and smoothTimeSec of the song timelines' near cameras (fes-20260330 Cam_Near_*: 5.5–5.76 m, 0.8–1.0 s). */
export const DISTANCE = 5.5;
export const SMOOTH = 0.8;
/** HumanBodyBones.Hips: the near cameras' tracking point. */
export const HIPS = 0;
/** The song cameras' clip rate: a path or move is baked into frames at this rate. */
export const RATE = 30;
/** Shorter clips are dropped (an edit that leaves a sliver). */
export const MIN_CLIP = 0.2;
/** A gap this long between two drawn frames while recording is a jump (a seek): the recording ends there. */
const MAX_GAP = 0.5;

interface ClipBase {
  /** Video seconds. */
  start: number;
  duration: number;
}
/** [t from the clip's start, x, y, z, euler x, y, z (degrees, Unity ZXY), vertical fov]; Unity world space. */
export type PathKey = [number, number, number, number, number, number, number, number];
export interface PathClip extends ClipBase {
  kind: "path";
  keys: PathKey[];
}
export interface ZoomClip extends ClipBase {
  kind: "zoom";
  member: number;
  from: Shot;
  to: Shot;
}
export interface OrbitClip extends ClipBase {
  kind: "orbit";
  member: number;
  /** Cam_RotY's turn from the audience side: positive is clockwise seen from above. */
  degrees: number;
  shot: Shot;
}
export interface CutClip extends ClipBase {
  kind: "cut";
  /** "arena", "stand" (the venue's views) or "f<index>" (a stream fixed camera, index.json cameras). */
  camera: string;
}
export type MyClip = PathClip | ZoomClip | OrbitClip | CutClip;
export type MoveClip = ZoomClip | OrbitClip | CutClip;

export const clipEnd = (c: MyClip) => c.start + c.duration;

/** A fixed camera a cut can name: a pose in Unity world space and its vertical fov. */
export interface FixedCam {
  position: Vec3;
  euler: Vec3;
  fov: number;
}

export interface CompileEnv {
  /** Members the live has (a clip on anyone else is left out). */
  members: number[];
  /** Fixed cameras by id ("arena", "stand", "f<index>"). */
  fixed: Record<string, FixedCam>;
}

// ---------------------------------------------------------------------------------------------- compiling

const I7: Pose7 = [0, 0, 0, 0, 0, 0, 1];
const pose7 = (p: Vec3, q: Quat): Pose7 => [p[0], p[1], p[2], q[0], q[1], q[2], q[3]];

/** The song cameras' rig chain below Cam_X (the root, ""). */
const MOVE = "Cam_Move";
const ROT_Y = `${MOVE}/Cam_RotY`;
const ROT_X = `${ROT_Y}/Cam_RotX`;
const POS_Z = `${ROT_X}/Cam_PosZ`;
const OFFSET = `${POS_Z}/Cam_Offset`;
const ROT = `${OFFSET}/Cam_Rot`;
const CAM = `${ROT}/Cam`;
/** A recorded path or a fixed camera: the Camera straight under Cam_Move. */
const PLAIN_CAM = `${MOVE}/Cam`;

/** The vertical fov that shows `height` metres at DISTANCE. */
export const shotFov = (height: number) => (2 * Math.atan(height / 2 / DISTANCE) * 180) / Math.PI;

function chainRig(clip: CameraClip): TimelineCam {
  return {
    parent: I7,
    rest: {
      "": I7,
      [MOVE]: I7,
      [ROT_Y]: I7,
      [ROT_X]: I7,
      [POS_Z]: pose7([0, 0, DISTANCE], [0, 0, 0, 1]),
      [OFFSET]: pose7([0, 0, 0], [0, 1, 0, 0]), // 180° about y: the camera faces back at the pivot
      [ROT]: I7,
      [CAM]: I7,
    },
    fov: 30,
    clips: [clip],
  };
}

const frameCount = (duration: number) => Math.max(2, Math.round(duration * RATE) + 1);

/** Values of f(k) (k = eased 0..1 over the clip) at every frame, n numbers a frame. */
function bake(duration: number, n: number, f: (k: number) => number[]): number[] {
  const frames = frameCount(duration);
  const out: number[] = [];
  for (let i = 0; i < frames; i++) out.push(...f(easeInOut(Math.min(1, i / RATE / duration))).slice(0, n));
  return out;
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/** A path's value at time s from its start (linear between keys, held past the ends). */
export function samplePath(keys: PathKey[], s: number): PathKey {
  if (s <= keys[0][0]) return [s, ...keys[0].slice(1)] as PathKey;
  const last = keys[keys.length - 1];
  if (s >= last[0]) return [s, ...last.slice(1)] as PathKey;
  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid][0] <= s) lo = mid;
    else hi = mid;
  }
  const a = keys[lo];
  const b = keys[hi];
  const k = (s - a[0]) / Math.max(1e-9, b[0] - a[0]);
  return a.map((v, i) => (i === 0 ? s : lerp(v, b[i], k))) as PathKey;
}

function cameraClip(c: MyClip, frames: number, channels: Record<string, number[]>): CameraClip {
  return { start: c.start, end: clipEnd(c), clipIn: 0, scale: 1, rate: RATE, t0: 0, frames, channels };
}

function activeClip(c: MyClip, camera: string, member: number | null): ActiveClip {
  return {
    start: c.start,
    end: clipEnd(c),
    camera,
    mode: 0, // base point tracking
    points: member === null ? [] : [[member, HIPS, 1]],
    complex: member !== null,
    ignoreHeight: member !== null,
    smooth: member === null ? 0 : SMOOTH,
    update: member !== null,
    aimRoot: "",
    aim: "",
  };
}

/** One clip's rig and its ActiveCameraTrack clip, or null if it names a member or camera the live doesn't have. */
function compileClip(c: MyClip, key: string, env: CompileEnv): { rig: TimelineCam; active: ActiveClip } | null {
  if (c.kind === "path") {
    if (!c.keys.length) return null;
    const frames = frameCount(c.duration);
    const p: number[] = [];
    const e: number[] = [];
    const fov: number[] = [];
    for (let i = 0; i < frames; i++) {
      const k = samplePath(c.keys, Math.min(c.duration, i / RATE));
      p.push(k[1], k[2], k[3]);
      e.push(k[4], k[5], k[6]);
      fov.push(k[7]);
    }
    const rig: TimelineCam = {
      parent: I7,
      rest: { "": I7, [MOVE]: I7, [PLAIN_CAM]: I7 },
      fov: c.keys[0][7],
      clips: [cameraClip(c, frames, { [`${PLAIN_CAM}/p`]: p, [`${PLAIN_CAM}/e`]: e, [`${PLAIN_CAM}/fov`]: fov })],
    };
    return { rig, active: activeClip(c, key, null) };
  }
  if (c.kind === "cut") {
    const f = env.fixed[c.camera];
    if (!f) return null;
    const rig: TimelineCam = {
      parent: I7,
      rest: { "": I7, [MOVE]: I7, [PLAIN_CAM]: pose7(f.position, unityEuler(f.euler)) },
      fov: f.fov,
      clips: [cameraClip(c, 1, {})],
    };
    return { rig, active: activeClip(c, key, null) };
  }
  if (!env.members.includes(c.member)) return null;
  if (c.kind === "zoom") {
    const a = SHOT_FRAME[c.from];
    const b = SHOT_FRAME[c.to];
    const channels = {
      [`${MOVE}/p`]: bake(c.duration, 3, (k) => [0, lerp(a.y, b.y, k), 0]),
      [`${ROT_X}/e`]: bake(c.duration, 3, (k) => [lerp(a.pitch, b.pitch, k), 0, 0]),
      [`${CAM}/fov`]: bake(c.duration, 1, (k) => [shotFov(lerp(a.height, b.height, k))]),
    };
    return { rig: chainRig(cameraClip(c, frameCount(c.duration), channels)), active: activeClip(c, key, c.member) };
  }
  const s = SHOT_FRAME[c.shot];
  const channels = {
    [`${MOVE}/p`]: [0, s.y, 0],
    [`${ROT_Y}/e`]: bake(c.duration, 3, (k) => [0, c.degrees * k, 0]),
    [`${ROT_X}/e`]: [s.pitch, 0, 0],
    [`${CAM}/fov`]: [shotFov(s.height)],
  };
  return { rig: chainRig(cameraClip(c, frameCount(c.duration), channels)), active: activeClip(c, key, c.member) };
}

/** The work as a song camera timeline (video time = timeline time), or null if no clip in it can play here. */
export function compileWork(clips: MyClip[], env: CompileEnv): TimelineCameraJson | null {
  const cameras: Record<string, TimelineCam> = {};
  const active: ActiveClip[] = [];
  sortClips(clips).forEach((c, i) => {
    const key = `My/${i}`;
    const r = compileClip(c, key, env);
    if (!r) return;
    cameras[key] = r.rig;
    active.push(r.active);
  });
  return active.length ? { format: "my-camera", cameras, active } : null;
}

// ---------------------------------------------------------------------------------------------- recording

/** Unity's quaternion.eulerAngles (degrees, ZXY: q = qy · qx · qz), the inverse of unityEuler. */
export function unityEulerAngles(q: Quat): Vec3 {
  const [x, y, z, w] = q;
  const m13 = 2 * (x * z + w * y);
  const m21 = 2 * (x * y + w * z);
  const m22 = 1 - 2 * (x * x + z * z);
  const m23 = 2 * (y * z - w * x);
  const m31 = 2 * (x * z - w * y);
  const m11 = 1 - 2 * (y * y + z * z);
  const m33 = 1 - 2 * (x * x + y * y);
  const ex = Math.asin(Math.max(-1, Math.min(1, -m23)));
  let ey: number;
  let ez: number;
  if (Math.abs(m23) < 0.9999999) {
    ey = Math.atan2(m13, m33);
    ez = Math.atan2(m21, m22);
  } else {
    ey = Math.atan2(-m31, m11);
    ez = 0;
  }
  const d = 180 / Math.PI;
  return [ex * d, ey * d, ez * d];
}

/**
 * Unity's Quaternion.LookRotation(forward, up): the rotation whose +z is `forward` and whose +y is as close to `up`
 * as it can be. Componentwise, so it holds in Unity's left-handed space (right = up × forward).
 */
export function basisRotation(forward: Vec3, up: Vec3): Quat {
  const norm = (v: Vec3): Vec3 => {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const f = norm(forward);
  let r = cross(up, f);
  if (Math.hypot(r[0], r[1], r[2]) < 1e-9) r = Math.abs(f[1]) < 0.9 ? cross([0, 1, 0], f) : cross([1, 0, 0], f);
  r = norm(r);
  const u = cross(f, r);
  // the rotation matrix with columns r, u, f, as a quaternion
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = [r[0], u[0], f[0], r[1], u[1], f[1], r[2], u[2], f[2]];
  const tr = m00 + m11 + m22;
  let q: Quat;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4];
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = [s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = [(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = [(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s];
  }
  return q;
}

const round = (v: number, places: number) => {
  const k = 10 ** places;
  return Math.round(v * k) / k || 0; // no -0 in the file
};
const roundKey = (k: PathKey): PathKey =>
  k.map((v, i) => round(v, i === 0 ? 3 : i <= 3 ? 4 : 3)) as PathKey;

/** Tolerances of the path simplification: metres, degrees, degrees of fov. */
export const SIMPLIFY_TOLERANCE = { position: 0.005, angle: 0.1, fov: 0.1 };

/**
 * Ramer–Douglas–Peucker over time: keeps the keys whose position, angles or fov stray more than the tolerance from
 * the straight line between the keys kept around them (what playback interpolates), always the first and last.
 */
export function simplifyPath(keys: PathKey[], tol = SIMPLIFY_TOLERANCE): PathKey[] {
  if (keys.length <= 2) return keys.slice();
  const keep = new Uint8Array(keys.length);
  keep[0] = keep[keys.length - 1] = 1;
  const stack: [number, number][] = [[0, keys.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    if (b - a < 2) continue;
    const ka = keys[a];
    const kb = keys[b];
    let worst = 1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const k = keys[i];
      const u = (k[0] - ka[0]) / Math.max(1e-9, kb[0] - ka[0]);
      const dp = Math.hypot(k[1] - lerp(ka[1], kb[1], u), k[2] - lerp(ka[2], kb[2], u), k[3] - lerp(ka[3], kb[3], u)) / tol.position;
      const de = Math.max(Math.abs(k[4] - lerp(ka[4], kb[4], u)), Math.abs(k[5] - lerp(ka[5], kb[5], u)), Math.abs(k[6] - lerp(ka[6], kb[6], u))) / tol.angle;
      const df = Math.abs(k[7] - lerp(ka[7], kb[7], u)) / tol.fov;
      const err = Math.max(dp, de, df);
      if (err > worst) {
        worst = err;
        at = i;
      }
    }
    if (at >= 0) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return keys.filter((_, i) => keep[i]);
}

/**
 * Records the free camera while the live plays: a sample per drawn frame at least 1/RATE s after the last (video
 * time), euler angles unwrapped so they stay continuous. A step back in time or a gap over MAX_GAP (a seek) ends it.
 */
export class PathRecorder {
  private keys: PathKey[] = [];
  private start = NaN;
  private last = NaN;
  /** Time jumped: nothing more is recorded (finish it). */
  broken = false;

  add(t: number, pose: CameraPose) {
    if (this.broken) return;
    const e = unityEulerAngles(pose.rotation);
    if (!this.keys.length) {
      this.start = this.last = t;
      this.keys.push([0, ...pose.position, ...e, pose.fov]);
      return;
    }
    const dt = t - this.last;
    // the clock may settle a few milliseconds back when the audio starts: only a real step back ends it
    if (dt < -0.1 || dt > MAX_GAP) {
      this.broken = true;
      return;
    }
    if (dt < 1 / RATE - 1e-4) return;
    this.last = t;
    const prev = this.keys[this.keys.length - 1];
    const ue: Vec3 = [prev[4] + deltaAngle(prev[4], e[0]), prev[5] + deltaAngle(prev[5], e[1]), prev[6] + deltaAngle(prev[6], e[2])];
    this.keys.push([t - this.start, ...pose.position, ...ue, pose.fov]);
  }

  get recording(): { start: number; duration: number } | null {
    return this.keys.length ? { start: this.start, duration: this.last - this.start } : null;
  }

  /** The recording as a path clip (simplified), or null if it's shorter than MIN_CLIP. */
  finish(): PathClip | null {
    const duration = this.last - this.start;
    if (this.keys.length < 2 || !(duration >= MIN_CLIP)) return null;
    return { kind: "path", start: round(this.start, 3), duration: round(duration, 3), keys: simplifyPath(this.keys).map(roundKey) };
  }
}

// ---------------------------------------------------------------------------------------------- editing

export const sortClips = (clips: MyClip[]) => clips.slice().sort((a, b) => a.start - b.start);

/** The part of a clip within [from, to], or null if under MIN_CLIP. A path keeps its keys there; a move plays whole in what's left. */
export function trimClip(c: MyClip, from: number, to: number): MyClip | null {
  const start = Math.max(c.start, from);
  const end = Math.min(clipEnd(c), to);
  if (end - start < MIN_CLIP) return null;
  if (c.kind !== "path") return { ...c, start, duration: end - start };
  const a = start - c.start;
  const b = end - c.start;
  const inner = c.keys.filter((k) => k[0] > a && k[0] < b);
  const keys = [samplePath(c.keys, a), ...inner, samplePath(c.keys, b)].map((k) => roundKey([k[0] - a, ...k.slice(1)] as PathKey));
  return { ...c, start, duration: end - start, keys };
}

/**
 * Add a clip, trimming what it lands on: a clip it covers goes, one it overlaps keeps the part outside it (a path
 * both parts, a move the part before it, or the part after if nothing's left before).
 */
export function insertClip(clips: MyClip[], clip: MyClip): MyClip[] {
  const out: MyClip[] = [];
  const s = clip.start;
  const e = clipEnd(clip);
  for (const o of clips) {
    if (clipEnd(o) <= s || o.start >= e) {
      out.push(o);
      continue;
    }
    const before = o.start < s ? trimClip(o, o.start, s) : null;
    const after = clipEnd(o) > e ? trimClip(o, e, clipEnd(o)) : null;
    if (o.kind === "path") out.push(...[before, after].filter((x): x is MyClip => !!x));
    else if (before ?? after) out.push((before ?? after)!);
  }
  out.push(clip);
  return sortClips(out);
}

/** The room clip i of a sorted list has: from the end of the one before to the start of the one after. */
function room(clips: MyClip[], i: number, liveEnd: number): [number, number] {
  const lo = i > 0 ? clipEnd(clips[i - 1]) : 0;
  const hi = i < clips.length - 1 ? clips[i + 1].start : liveEnd;
  return [lo, hi];
}

/** Move clip i (of a sorted list) to start at `start`, kept between its neighbours and within the live. */
export function moveClip(clips: MyClip[], i: number, start: number, liveEnd = Infinity): MyClip[] {
  const c = clips[i];
  const [lo, hi] = room(clips, i, liveEnd);
  if (hi - lo < c.duration) return clips;
  const s = Math.min(Math.max(start, lo), hi - c.duration);
  const out = clips.slice();
  out[i] = { ...c, start: round(s, 3) };
  return out;
}

/** Replace clip i (of a sorted list) with an edited one, its start and end kept between its neighbours. */
export function replaceClip(clips: MyClip[], i: number, edited: MyClip, liveEnd = Infinity): MyClip[] {
  const [lo, hi] = room(clips, i, liveEnd);
  const start = Math.min(Math.max(edited.start, lo), Math.max(lo, hi - MIN_CLIP));
  const duration = Math.max(MIN_CLIP, Math.min(edited.duration, hi - start));
  const c = { ...edited, start: round(start, 3), duration: round(duration, 3) } as MyClip;
  const out = clips.slice();
  out[i] = c.kind === "path" && duration < edited.duration ? trimClip(c, start, start + duration)! : c;
  return out;
}

// ---------------------------------------------------------------------------------------------- the file

export const FILE_FORMAT = "hasu-my-camera";
export const FILE_VERSION = 1;

export interface MyCameraFile {
  format: typeof FILE_FORMAT;
  version: number;
  live: string;
  clips: MyClip[];
}

export function toFile(live: string, clips: MyClip[]): MyCameraFile {
  return { format: FILE_FORMAT, version: FILE_VERSION, live, clips: sortClips(clips) };
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isShot = (v: unknown): v is Shot => SHOTS.includes(v as Shot);
export const isCameraId = (v: unknown): v is string => typeof v === "string" && /^(arena|stand|f\d{1,4})$/.test(v);

/** One clip from a file, checked and copied with only its own fields, or null if it isn't one. */
function readClip(raw: unknown): MyClip | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!num(r.start) || !num(r.duration) || r.start < 0 || r.duration < MIN_CLIP || r.duration > 36000) return null;
  const base = { start: r.start, duration: r.duration };
  const member = num(r.member) && Number.isInteger(r.member) ? r.member : null;
  switch (r.kind) {
    case "zoom":
      return member !== null && isShot(r.from) && isShot(r.to) ? { kind: "zoom", ...base, member, from: r.from, to: r.to } : null;
    case "orbit":
      return member !== null && num(r.degrees) && Math.abs(r.degrees) <= 3600 && isShot(r.shot)
        ? { kind: "orbit", ...base, member, degrees: r.degrees, shot: r.shot }
        : null;
    case "cut":
      return isCameraId(r.camera) ? { kind: "cut", ...base, camera: r.camera } : null;
    case "path": {
      if (!Array.isArray(r.keys) || r.keys.length < 1) return null;
      const keys = r.keys as unknown[];
      let t = -Infinity;
      for (const k of keys) {
        if (!Array.isArray(k) || k.length !== 8 || !k.every(num) || k[0] < t) return null;
        t = k[0];
      }
      return { kind: "path", ...base, keys: (keys as PathKey[]).map((k) => k.slice() as PathKey) };
    }
  }
  return null;
}

/**
 * Read a My camera file (parsed JSON). Throws with a short message if it isn't one or is from a newer version;
 * clips it can't read are skipped (and counted), overlapping ones trimmed as if added in turn.
 */
export function parseFile(data: unknown): { live: string; clips: MyClip[]; skipped: number } {
  const d = data as Partial<MyCameraFile> | null;
  if (!d || typeof d !== "object" || d.format !== FILE_FORMAT) throw new Error("Not a My camera file");
  if (!num(d.version) || d.version > FILE_VERSION) throw new Error("Made by a newer version of the site");
  if (!Array.isArray(d.clips)) throw new Error("No clips in the file");
  let clips: MyClip[] = [];
  let skipped = 0;
  for (const raw of d.clips) {
    const c = readClip(raw);
    if (c) clips = insertClip(clips, c);
    else skipped++;
  }
  return { live: typeof d.live === "string" ? d.live : "", clips, skipped };
}

// ---------------------------------------------------------------------------------------------- links

const b36 = (n: number) => Math.round(n).toString(36);
const cs = (s: number) => b36(s * 100);
function int36(s: string | undefined): number | null {
  if (!s || !/^-?[0-9a-z]{1,9}$/.test(s)) return null;
  const n = parseInt(s, 36);
  return Number.isFinite(n) ? n : null;
}

/** The ready-made moves of the work for a link's `mycam` ("" if there are none); recorded paths are file-only. */
export function encodeMoves(clips: MyClip[]): string {
  const items = sortClips(clips).flatMap((c): string[] => {
    const head = `${cs(c.start)}.${cs(c.duration)}`;
    if (c.kind === "zoom") return [`z.${head}.${b36(c.member)}.${SHOTS.indexOf(c.from)}${SHOTS.indexOf(c.to)}`];
    if (c.kind === "orbit") return [`o.${head}.${b36(c.member)}.${b36(c.degrees)}.${SHOTS.indexOf(c.shot)}`];
    if (c.kind === "cut") return [`c.${head}.${c.camera === "arena" ? "a" : c.camera === "stand" ? "s" : c.camera}`];
    return [];
  });
  return items.length ? ["1", ...items].join("_") : "";
}

/** A link's `mycam` back into moves, or null if it isn't one (a newer version, garbled); bad items are skipped. */
export function decodeMoves(s: string | null): MoveClip[] | null {
  if (!s) return null;
  const [version, ...items] = s.split("_");
  if (version !== "1") return null;
  let clips: MyClip[] = [];
  for (const item of items) {
    const f = item.split(".");
    const start = int36(f[1]);
    const duration = int36(f[2]);
    if (start === null || duration === null || start < 0) continue;
    const base = { start: start / 100, duration: duration / 100 };
    if (base.duration < MIN_CLIP) continue;
    let c: MoveClip | null = null;
    if (f[0] === "z" && f.length === 5 && /^[0-3]{2}$/.test(f[4])) {
      const member = int36(f[3]);
      if (member !== null) c = { kind: "zoom", ...base, member, from: SHOTS[+f[4][0]], to: SHOTS[+f[4][1]] };
    } else if (f[0] === "o" && f.length === 6 && /^[0-3]$/.test(f[5])) {
      const member = int36(f[3]);
      const degrees = int36(f[4]);
      if (member !== null && degrees !== null && Math.abs(degrees) <= 3600) c = { kind: "orbit", ...base, member, degrees, shot: SHOTS[+f[5]] };
    } else if (f[0] === "c" && f.length === 4) {
      const camera = f[3] === "a" ? "arena" : f[3] === "s" ? "stand" : f[3];
      if (isCameraId(camera)) c = { kind: "cut", ...base, camera };
    }
    if (c) clips = insertClip(clips, c);
  }
  return clips as MoveClip[];
}

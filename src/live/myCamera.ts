/**
 * My camera: camera work someone makes for a live (docs/live-viewer.md, "My camera"; #187), as a list of actions on
 * one camera, the way the game's camera switcher and a video editor's keyframes work:
 *
 * - KEY sets the camera's values (position, angles, fov) at a time; between two keys they interpolate: linear (the
 *   default), ease (in and out) or hold (stay, then jump at the next key). Angles go the shortest way.
 * - SWITCH puts the camera on one of the venue's fixed cameras at a time (it jumps there and stays).
 * - PUSH (push in / pull back between two shot sizes) and ORBIT (round a member) are the ready-made shots: for their
 *   duration they follow a member, as the song cameras do.
 * - A recording is KEY actions: the recorded samples simplified into linear keys, sharing a group.
 *
 * The list compiles into the song cameras' own shape (TimelineCameraJson: rigs animated by clips, ActiveCameraTrack
 * clips that put them on air), so TimelineCameraPlayer plays it as it plays the songs' cameras. Unity space
 * throughout. Pure (no DOM, no stage): the CSV file and link formats, the edits, the recorder and the compiler.
 * Unit tests in myCamera.test.mjs.
 */
import * as THREE from "three";
import type { Quat, Vec3 } from "./humanoid.ts";
import { unityEuler, type CameraPose } from "./broadcastCamera.ts";
import { easeInOut, type ActiveClip, type CameraClip, type Pose7, type TimelineCam, type TimelineCameraJson } from "./timelineCamera.ts";
import { deltaAngle } from "./unityMath.ts";

export type Shot = "face" | "bust" | "full" | "wide";
export const SHOTS: Shot[] = ["face", "bust", "full", "wide"];

/**
 * A shot round a member, as the song timelines' face-following cameras and the game's fan cam set one up: the base
 * point is her Head bone, following its height. How tall the frame is at her (metres at DISTANCE: the fov), the pivot's
 * height above her Head bone (Cam_Move y, the frame's centre) and Cam_RotX (degrees; positive puts the camera below the
 * pivot, looking up).
 *
 * Why the head (2026-12-18): with the hips on the floor (`ignoreHeight`, what most song-camera clips do) a push-in
 * lost Ceras's face in 25 of 150 frames of its tight part in fes-20250629 (the head past the frame's edge as she
 * moved). The song timelines go face-tight only when tracking higher: over fes-20260330's and fes-20251031's 14
 * timelines, their 15 single-member clips looking at the Head (following its height) have a median fov of 8.2°, their
 * 418 on the hips at a fixed height 14° (only 10% under 8.6°). Face was 0.45 m (4.7°, tighter than 99.3% of the
 * timelines' frames); now 0.77 m (8.0°). The pivot heights keep the framing the floor-based numbers gave a member
 * whose head stands at 1.29 m (Ceras's median; Izumi's is 1.44 m, which the head now follows).
 */
export const SHOT_FRAME: Record<Shot, { height: number; y: number; pitch: number }> = {
  face: { height: 0.77, y: 0.13, pitch: 2 },
  bust: { height: 1.1, y: -0.09, pitch: 3 },
  full: { height: 2.3, y: -0.44, pitch: 0 },
  wide: { height: 5, y: -0.29, pitch: -4 },
};

/** Cam_PosZ of the song timelines' near cameras (fes-20260330 Cam_Near_*: 5.5–5.76 m). */
export const DISTANCE = 5.5;
/** smoothTimeSec of the base point: the game's fan cam's follow (IdolCamera followSpeed, 0.25 s). */
export const SMOOTH = 0.25;
/** HumanBodyBones.Head: the fan cam's tracked point, and the song timelines' face-tight clips'. */
export const HEAD = 10;
/** HumanBodyBones.Hips. */
export const HIPS = 0;
/** The song cameras' clip rate: keys and shots are baked into frames at this rate. */
export const RATE = 30;
/** Shorter shots are dropped (an edit that leaves a sliver). */
export const MIN_CLIP = 0.2;
/**
 * A gap this long between two drawn frames while recording ends it (the viewer ends it on a seek or a loop's wrap
 * itself; a stall on a slow phone, a costume loading, runs shorter and is recorded across).
 */
const MAX_GAP = 5;

/** How a key's values go to the next key's. */
export type Interp = "linear" | "ease" | "hold";
export const INTERPS: Interp[] = ["linear", "ease", "hold"];
/** The camera's values at a key: [x, y, z, euler x, y, z (degrees, Unity ZXY), vertical fov], Unity world space. */
export type KeyPose = [number, number, number, number, number, number, number];

export interface KeyClip {
  kind: "key";
  /** Video seconds. */
  start: number;
  duration: 0;
  pose: KeyPose;
  /** Towards the next key. */
  interp: Interp;
  /** Keys taken together (a recording's: "r1", …); shown and edited as one row. */
  group?: string;
}
export interface SwitchClip {
  kind: "switch";
  start: number;
  duration: 0;
  /** "arena", "stand" (the venue's views) or "f<index>" (a stream fixed camera, index.json cameras). */
  camera: string;
}
export interface PushClip {
  kind: "push";
  start: number;
  duration: number;
  member: number;
  from: Shot;
  to: Shot;
}
export interface OrbitClip {
  kind: "orbit";
  start: number;
  duration: number;
  member: number;
  /** Cam_RotY's turn from the audience side: positive is clockwise seen from above. */
  degrees: number;
  shot: Shot;
}
export type MyClip = KeyClip | SwitchClip | PushClip | OrbitClip;
/** The ready-made shots ("Add shot"). */
export type MoveClip = PushClip | OrbitClip | SwitchClip;
/** Actions at a moment (no duration). */
export const isPoint = (c: MyClip): c is KeyClip | SwitchClip => c.kind === "key" || c.kind === "switch";

export const clipEnd = (c: MyClip) => c.start + c.duration;

/** A fixed camera a switch can name: a pose in Unity world space and its vertical fov. */
export interface FixedCam {
  position: Vec3;
  euler: Vec3;
  fov: number;
}

export interface CompileEnv {
  /** Members the live has (a shot on anyone else is left out). */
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
/** Keys and switches: the Camera straight under Cam_Move, its own values animated. */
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

/** About RATE frames a second, the last exactly on the clip's end (its rate is then (frames − 1) / duration). */
const frameCount = (duration: number) => Math.max(2, Math.round(duration * RATE) + 1);

/** Values of f(k) (k = eased 0..1 over the clip) at every frame, n numbers a frame. */
function bake(duration: number, n: number, f: (k: number) => number[]): number[] {
  const frames = frameCount(duration);
  const out: number[] = [];
  for (let i = 0; i < frames; i++) out.push(...f(easeInOut(i / (frames - 1))).slice(0, n));
  return out;
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

function cameraClip(start: number, duration: number, frames: number, channels: Record<string, number[]>): CameraClip {
  return { start, end: start + duration, clipIn: 0, scale: 1, rate: frames > 1 ? (frames - 1) / duration : RATE, t0: 0, frames, channels };
}

function activeClip(start: number, end: number, camera: string, member: number | null): ActiveClip {
  return {
    start,
    end,
    camera,
    mode: 0, // base point tracking
    points: member === null ? [] : [[member, HEAD, 1]],
    complex: member !== null,
    ignoreHeight: false, // follows her head up and down (SHOT_FRAME)
    smooth: member === null ? 0 : SMOOTH,
    update: member !== null,
    aimRoot: "",
    aim: "",
  };
}

type Compiled = { rig: TimelineCam; active: ActiveClip };

/** A push or orbit: the song cameras' rig chain round the member's base point, or null if the live hasn't her. */
function compileShot(c: PushClip | OrbitClip, key: string, env: CompileEnv): Compiled | null {
  if (!env.members.includes(c.member)) return null;
  let channels: Record<string, number[]>;
  if (c.kind === "push") {
    const a = SHOT_FRAME[c.from];
    const b = SHOT_FRAME[c.to];
    channels = {
      [`${MOVE}/p`]: bake(c.duration, 3, (k) => [0, lerp(a.y, b.y, k), 0]),
      [`${ROT_X}/e`]: bake(c.duration, 3, (k) => [lerp(a.pitch, b.pitch, k), 0, 0]),
      [`${CAM}/fov`]: bake(c.duration, 1, (k) => [shotFov(lerp(a.height, b.height, k))]),
    };
  } else {
    const s = SHOT_FRAME[c.shot];
    channels = {
      [`${MOVE}/p`]: [0, s.y, 0],
      [`${ROT_Y}/e`]: bake(c.duration, 3, (k) => [0, c.degrees * k, 0]),
      [`${ROT_X}/e`]: [s.pitch, 0, 0],
      [`${CAM}/fov`]: [shotFov(s.height)],
    };
  }
  return { rig: chainRig(cameraClip(c.start, c.duration, frameCount(c.duration), channels)), active: activeClip(c.start, clipEnd(c), key, c.member) };
}

/** A key's values at a moment, for keySampler. */
export interface Knot {
  t: number;
  pose: KeyPose;
  interp: Interp;
}

/**
 * A run of keys at time t: between two keys their values interpolate as the earlier one says (linear, or ease:
 * 3k² − 2k³, Timeline's default mix curve; a hold ends a run, see compileWork), each key's angles unwrapped to the
 * nearest turn of the one before so they go the shortest way. Held before the first key and after the last.
 */
export function keySampler(run: Knot[]): (t: number) => KeyPose {
  const ps: KeyPose[] = [];
  for (const k of run) {
    const prev = ps[ps.length - 1];
    const e = prev ? [3, 4, 5].map((i) => prev[i] + deltaAngle(prev[i], k.pose[i])) : k.pose.slice(3, 6);
    ps.push([k.pose[0], k.pose[1], k.pose[2], e[0], e[1], e[2], k.pose[6]]);
  }
  const n = run.length;
  let i = 0; // where the last sample was (they mostly come in order)
  return (t) => {
    if (n === 1 || t <= run[0].t) return ps[0].slice() as KeyPose;
    if (t >= run[n - 1].t) return ps[n - 1].slice() as KeyPose;
    if (run[i].t > t) i = 0;
    while (i < n - 2 && run[i + 1].t <= t) i++;
    const u = (t - run[i].t) / Math.max(1e-9, run[i + 1].t - run[i].t);
    const k = run[i].interp === "hold" ? 0 : run[i].interp === "ease" ? easeInOut(u) : u;
    return ps[i].map((a, c) => lerp(a, ps[i + 1][c], k)) as KeyPose;
  };
}

/** An eased segment is baked at RATE, but at most this many frames (a long ease needs no more). */
const MAX_EASE_FRAMES = 600;

/**
 * A run of keys as an animated rig (base point at the origin; the Camera's own position, euler and fov animated) with
 * one clip per segment between two keys: a linear one is its two ends (the player interpolates between frames, as
 * the key does), an eased one baked at RATE. The ActiveCameraTrack clip spans the run. `fromZero`: the work's first
 * item, whose first key also holds before it (on air from 0 s).
 */
function compileRun(run: Knot[], key: string, fromZero: boolean): Compiled {
  const start = run[0].t;
  const end = run[run.length - 1].t;
  const at = keySampler(run);
  const channels = (ts: number[]) => {
    const p: number[] = [];
    const e: number[] = [];
    const fov: number[] = [];
    for (const t of ts) {
      const k = at(t);
      p.push(k[0], k[1], k[2]);
      e.push(k[3], k[4], k[5]);
      fov.push(k[6]);
    }
    return { [`${PLAIN_CAM}/p`]: p, [`${PLAIN_CAM}/e`]: e, [`${PLAIN_CAM}/fov`]: fov };
  };
  const clips: CameraClip[] = [];
  for (let i = 0; i < run.length - 1; i++) {
    const a = run[i].t;
    const d = run[i + 1].t - a;
    if (d <= 1e-6) continue;
    const frames = run[i].interp === "ease" ? Math.min(MAX_EASE_FRAMES, frameCount(d)) : 2;
    clips.push(cameraClip(a, d, frames, channels(Array.from({ length: frames }, (_, f) => a + (d * f) / (frames - 1)))));
  }
  if (!clips.length) clips.push(cameraClip(start, 0, 1, channels([start])));
  const rig: TimelineCam = { parent: I7, rest: { "": I7, [MOVE]: I7, [PLAIN_CAM]: I7 }, fov: run[0].pose[6], clips };
  return { rig, active: activeClip(fromZero ? 0 : start, end, key, null) };
}

/**
 * The work as a song camera timeline (video time = timeline time), or null if nothing in it can play here. Keys in a
 * row make runs, each one clip; a hold ends its run at that key (the game holds a clip past its end, so the camera
 * stays, then the next run jumps in). A switch is a run of its own, one frame; a push or orbit is a clip of the rig
 * chain. Between and after clips the last one holds, as in the game.
 */
export function compileWork(clips: MyClip[], env: CompileEnv): TimelineCameraJson | null {
  const cameras: Record<string, TimelineCam> = {};
  const active: ActiveClip[] = [];
  let n = 0;
  let run: Knot[] = [];
  const add = (r: Compiled | null) => {
    if (!r) return;
    cameras[r.active.camera] = r.rig;
    active.push(r.active);
  };
  const flush = () => {
    if (run.length) add(compileRun(run, `My/${n++}`, active.length === 0));
    run = [];
  };
  for (const c of sortClips(clips)) {
    if (c.kind === "key") {
      run.push({ t: c.start, pose: c.pose, interp: c.interp });
      if (c.interp === "hold") flush();
    } else if (c.kind === "switch") {
      flush();
      const f = env.fixed[c.camera];
      if (f) run.push({ t: c.start, pose: [...f.position, ...f.euler, f.fov], interp: "hold" });
      flush();
    } else {
      flush();
      add(compileShot(c, `My/${n++}`, env));
    }
  }
  flush();
  return active.length ? { format: "my-camera", cameras, active } : null;
}

// ---------------------------------------------------------------------------------------------- recording

const _euler = new THREE.Euler();
const _quat = new THREE.Quaternion();

/**
 * Unity's quaternion.eulerAngles in degrees, the inverse of unityEuler: Unity's ZXY order (q = qy · qx · qz) is
 * three's "YXZ", componentwise.
 */
export function unityEulerAngles(q: Quat): Vec3 {
  _euler.setFromQuaternion(_quat.set(q[0], q[1], q[2], q[3]), "YXZ");
  const d = 180 / Math.PI;
  return [_euler.x * d, _euler.y * d, _euler.z * d];
}

const round = (v: number, places: number) => {
  const k = 10 ** places;
  return Math.round(v * k) / k || 0; // no -0 in the file
};
const roundPose = (p: number[]): KeyPose => p.map((v, i) => round(v, i < 3 ? 4 : 3)) as KeyPose;

/** A key's values from a camera pose. */
export function keyPose(pose: CameraPose): KeyPose {
  return roundPose([...pose.position, ...unityEulerAngles(pose.rotation), pose.fov]);
}

/** A recorded sample: [t from the recording's start, x, y, z, euler x, y, z, fov]. */
export type Sample = [number, number, number, number, number, number, number, number];

/** Tolerances of the recording's simplification: metres, degrees, degrees of fov. */
export const SIMPLIFY_TOLERANCE = { position: 0.005, angle: 0.1, fov: 0.1 };

/**
 * Ramer–Douglas–Peucker over time: keeps the samples whose position, angles or fov stray more than the tolerance from
 * the straight line between the samples kept around them (what linear keys interpolate), always the first and last.
 */
export function simplifyPath(samples: Sample[], tol = SIMPLIFY_TOLERANCE): Sample[] {
  if (samples.length <= 2) return samples.slice();
  const keep = new Uint8Array(samples.length);
  keep[0] = keep[samples.length - 1] = 1;
  const stack: [number, number][] = [[0, samples.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    if (b - a < 2) continue;
    const ka = samples[a];
    const kb = samples[b];
    let worst = 1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const k = samples[i];
      const u = (k[0] - ka[0]) / Math.max(1e-9, kb[0] - ka[0]);
      const dp = Math.hypot(k[1] - lerp(ka[1], kb[1], u), k[2] - lerp(ka[2], kb[2], u), k[3] - lerp(ka[3], kb[3], u)) / tol.position;
      const de = Math.max(Math.abs(k[4] - lerp(ka[4], kb[4], u)), Math.abs(k[5] - lerp(ka[5], kb[5], u)), Math.abs(k[6] - lerp(ka[6], kb[6], u))) / tol.angle;
      const df = Math.abs(k[7] - lerp(ka[7], kb[7], u)) / tol.fov;
      // keys go the shortest way between angles: a kept pair must stay under 90° apart on every axis
      const turn = Math.max(Math.abs(kb[4] - ka[4]), Math.abs(kb[5] - ka[5]), Math.abs(kb[6] - ka[6])) > 90 ? Infinity : 0;
      const err = Math.max(dp, de, df, turn);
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
  return samples.filter((_, i) => keep[i]);
}

/**
 * Records the free camera while the live plays: a sample per drawn frame at least 1/RATE s after the last (video
 * time), euler angles unwrapped so they stay continuous. A step back in time or a gap over MAX_GAP (a seek) ends it.
 */
export class PathRecorder {
  private samples: Sample[] = [];
  private start = NaN;
  private last = NaN;
  /** Time jumped: nothing more is recorded (finish it). */
  broken = false;

  add(t: number, pose: CameraPose) {
    if (this.broken) return;
    const e = unityEulerAngles(pose.rotation);
    if (!this.samples.length) {
      this.start = this.last = t;
      this.samples.push([0, ...pose.position, ...e, pose.fov]);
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
    const prev = this.samples[this.samples.length - 1];
    const ue: Vec3 = [prev[4] + deltaAngle(prev[4], e[0]), prev[5] + deltaAngle(prev[5], e[1]), prev[6] + deltaAngle(prev[6], e[2])];
    this.samples.push([t - this.start, ...pose.position, ...ue, pose.fov]);
  }

  get recording(): { start: number; duration: number } | null {
    return this.samples.length ? { start: this.start, duration: this.last - this.start } : null;
  }

  /** The recording as linear keys sharing `group` (simplified), or null if it's shorter than MIN_CLIP. */
  finish(group: string): KeyClip[] | null {
    const duration = this.last - this.start;
    if (this.samples.length < 2 || !(duration >= MIN_CLIP)) return null;
    return simplifyPath(this.samples).map((s) => ({ kind: "key", start: round(this.start + s[0], 3), duration: 0, pose: roundPose(s.slice(1)), interp: "linear", group }));
  }
}

// ---------------------------------------------------------------------------------------------- editing

/** In time order; an action at a moment and a shot starting then: the moment first (it ends its run as the shot starts). */
export const sortClips = (clips: MyClip[]) => clips.slice().sort((a, b) => a.start - b.start || Number(isPoint(b)) - Number(isPoint(a)));

/** The part of a shot within [from, to], or null if under MIN_CLIP: the shot plays whole in what's left. */
function trimShot(c: PushClip | OrbitClip, from: number, to: number): PushClip | OrbitClip | null {
  const start = Math.max(c.start, from);
  const end = Math.min(clipEnd(c), to);
  if (end - start < MIN_CLIP - 1e-6) return null; // (a room of exactly MIN_CLIP computes a hair under it)
  return { ...c, start, duration: end - start };
}

/**
 * Clear room for new actions over [s, e] (a moment when s = e): actions at a moment inside it go (at its ends too
 * when `inclusive`); a shot it overlaps keeps the part before it, or the part after if nothing's left before; one
 * it covers goes.
 */
function clear(clips: MyClip[], s: number, e: number, inclusive: boolean): MyClip[] {
  const out: MyClip[] = [];
  for (const o of clips) {
    if (isPoint(o)) {
      if (inclusive ? o.start < s - 0.005 || o.start > e + 0.005 : o.start <= s || o.start >= e) out.push(o);
      continue;
    }
    if (clipEnd(o) <= s || o.start >= Math.max(e, s)) {
      out.push(o);
      continue;
    }
    const before = o.start < s ? trimShot(o, o.start, s) : null;
    const after = e > s && clipEnd(o) > e ? trimShot(o, e, clipEnd(o)) : null;
    if (before ?? after) out.push((before ?? after)!);
  }
  return out;
}

/**
 * A group split by another action between its keys (a key or shot added inside a recording) goes on as a new group
 * after it, so each group is one unbroken run of keys: one row, moved and deleted as one.
 */
function splitGroups(clips: MyClip[]): MyClip[] {
  const sorted = sortClips(clips);
  const used = new Set(sorted.flatMap((c) => (c.kind === "key" && c.group ? [c.group] : [])));
  const rename = new Map<string, string>(); // a group's name from here on
  const broken = new Set<string>(); // groups something else came after since their last key
  let fresh = 1;
  const out = sorted.map((c) => {
    if (c.kind !== "key" || !c.group) {
      for (const g of used) broken.add(g);
      return c;
    }
    const g = c.group;
    if (broken.has(g) && rename.has(g)) {
      while (used.has(`r${fresh}`)) fresh++;
      used.add(`r${fresh}`);
      rename.set(g, `r${fresh}`);
    }
    broken.delete(g);
    if (!rename.has(g)) rename.set(g, g);
    const name = rename.get(g)!;
    return name === g ? c : { ...c, group: name };
  });
  return out;
}

/**
 * Add an action, trimming what it lands on (the new one wins): a key or switch replaces another at the same moment
 * and cuts a shot it lands in short there; a shot removes the keys and switches inside it and trims shots it
 * overlaps (the part before stays, else the part after).
 */
export function insertClip(clips: MyClip[], clip: MyClip): MyClip[] {
  const out = isPoint(clip) ? clear(clips, clip.start, clip.start, true) : clear(clips, clip.start, clipEnd(clip), false);
  out.push(clip);
  return splitGroups(out);
}

/** Add a group of keys (a recording, or a group moved): what's inside their span goes, as for a shot. */
export function insertKeys(clips: MyClip[], keys: KeyClip[]): MyClip[] {
  if (!keys.length) return clips;
  const s = Math.min(...keys.map((k) => k.start));
  const e = Math.max(...keys.map((k) => k.start));
  return splitGroups([...clear(clips, s, e, true), ...keys]);
}

/** The room action i of a sorted list has: from the end of the one before to the start of the one after. */
function room(clips: MyClip[], i: number, liveEnd: number): [number, number] {
  const lo = i > 0 ? clipEnd(clips[i - 1]) : 0;
  const hi = i < clips.length - 1 ? clips[i + 1].start : liveEnd;
  return [lo, hi];
}

/** Replace action i (of a sorted list) with an edited one at the same time; a shot's end stays before the next action. */
export function replaceClip(clips: MyClip[], i: number, edited: MyClip, liveEnd = Infinity): MyClip[] {
  const out = clips.slice();
  if (isPoint(edited)) {
    out[i] = edited;
    return out;
  }
  const [lo, hi] = room(clips, i, liveEnd);
  const start = Math.min(Math.max(edited.start, lo), Math.max(lo, hi - MIN_CLIP));
  const duration = Math.max(MIN_CLIP, Math.min(edited.duration, hi - start));
  out[i] = { ...edited, start: round(start, 3), duration: round(duration, 3) };
  return out;
}

/** Save action i (of a sorted list) as edited: a new time moves it there (taken out, added as new); else it's replaced in place. */
export function editClip(clips: MyClip[], i: number, edited: MyClip, liveEnd = Infinity): MyClip[] {
  if (edited.start === clips[i].start) return replaceClip(clips, i, edited, liveEnd);
  return insertClip(clips.filter((_, k) => k !== i), edited);
}

/** Move a group of keys so its first key is at `start`. */
export function moveGroup(clips: MyClip[], group: string, start: number): MyClip[] {
  const keys = clips.filter((c): c is KeyClip => c.kind === "key" && c.group === group);
  if (!keys.length) return clips;
  const d = start - keys[0].start;
  return insertKeys(clips.filter((c) => !(c.kind === "key" && c.group === group)), keys.map((k) => ({ ...k, start: round(k.start + d, 3) })));
}

/** A name for a new recording's group: r1, r2, … */
export function nextGroup(clips: MyClip[]): string {
  const used = new Set(clips.map((c) => (c.kind === "key" ? c.group : undefined)));
  let n = 1;
  while (used.has(`r${n}`)) n++;
  return `r${n}`;
}

// ---------------------------------------------------------------------------------------------- the file (CSV)

export const FILE_FORMAT = "hasu-my-camera";
/** 2 (2026-12-18): the CSV action list. Version 1 was a JSON file (shots and recorded paths); it still loads. */
export const FILE_VERSION = 2;
export const CSV_HEADER = "time,action,a,b,c,d,e,f,g,h,i";

export const isCameraId = (v: unknown): v is string => typeof v === "string" && /^(arena|stand|f\d{1,4})$/.test(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isShot = (v: unknown): v is Shot => SHOTS.includes(v as Shot);

/** A member in a file or link: her id, or her English given name (any case). */
export interface MemberName {
  characterId: number;
  name: string;
}

const str = (v: number, places: number) => String(round(v, places));

/**
 * The work as the CSV instructions file: a `#` line naming the format, version and live, the header, then one action
 * per line, time in seconds first. Members by their given name (`members`; their id when not there), cameras by id.
 */
export function toCsv(live: string, clips: MyClip[], members: MemberName[] = []): string {
  const who = (cid: number) => members.find((m) => m.characterId === cid)?.name.toLowerCase() ?? String(cid);
  const lines = [`# ${FILE_FORMAT} ${FILE_VERSION}, live ${live}`, CSV_HEADER];
  for (const c of sortClips(clips)) {
    const t = str(c.start, 3);
    if (c.kind === "key") lines.push([t, "KEY", ...c.pose.map((v, i) => str(v, i < 3 ? 4 : 3)), c.interp, c.group ?? ""].join(","));
    else if (c.kind === "switch") lines.push([t, "SWITCH", c.camera].join(","));
    else if (c.kind === "push") lines.push([t, "PUSH", who(c.member), c.from, c.to, str(c.duration, 3)].join(","));
    else lines.push([t, "ORBIT", who(c.member), str(c.degrees, 3), c.shot, str(c.duration, 3)].join(","));
  }
  return `${lines.join("\n")}\n`;
}

export interface ParseResult {
  live: string;
  clips: MyClip[];
  /** Lines left out: 1-based line number and why. */
  errors: { line: number; why: string }[];
}

/** One CSV line's action, or why it isn't one. */
function readAction(f: string[], members: MemberName[]): MyClip | string {
  const t = Number(f[0]);
  if (!f[0] || !Number.isFinite(t) || t < 0) return `time "${f[0] ?? ""}" isn't a number of seconds`;
  const action = (f[1] ?? "").toUpperCase();
  const member = (s: string | undefined) => {
    const v = (s ?? "").trim().toLowerCase();
    const m = members.find((x) => x.name.toLowerCase() === v || String(x.characterId) === v);
    return m ? m.characterId : /^\d{3,5}$/.test(v) ? Number(v) : null;
  };
  const shot = (s: string | undefined) => {
    const v = (s ?? "").trim().toLowerCase();
    return isShot(v) ? v : null;
  };
  const dur = (s: string | undefined) => {
    const d = Number(s);
    return s && Number.isFinite(d) && d >= MIN_CLIP && d <= 3600 ? d : null;
  };
  switch (action) {
    case "KEY": {
      const v = f.slice(2, 9).map((x) => (x === "" ? NaN : Number(x)));
      if (v.length < 7 || v.some((x) => !Number.isFinite(x))) return "KEY needs x, y, z, three angles and a fov";
      if (!(v[6] > 0 && v[6] < 180)) return `fov ${v[6]} isn't between 0 and 180`;
      const interp = (f[9] || "linear").toLowerCase();
      if (!INTERPS.includes(interp as Interp)) return `"${f[9]}" isn't linear, ease or hold`;
      const group = (f[10] ?? "").trim();
      return { kind: "key", start: t, duration: 0, pose: v as KeyPose, interp: interp as Interp, ...(group ? { group } : {}) };
    }
    case "SWITCH": {
      const camera = (f[2] ?? "").trim().toLowerCase();
      return isCameraId(camera) ? { kind: "switch", start: t, duration: 0, camera } : `camera "${f[2] ?? ""}" isn't arena, stand or f<number>`;
    }
    case "PUSH":
    case "ORBIT": {
      const m = member(f[2]);
      if (m === null) return `member "${f[2] ?? ""}" isn't a name or id`;
      const d = dur(f[5]);
      if (action === "PUSH") {
        const from = shot(f[3]);
        const to = shot(f[4]);
        if (!from || !to) return "PUSH shots are face, bust, full or wide";
        if (d === null) return `duration "${f[5] ?? ""}" isn't 0.2 to 3600 s`;
        return { kind: "push", start: t, duration: d, member: m, from, to };
      }
      const deg = Number(f[3]);
      const s = shot(f[4]);
      if (!f[3] || !Number.isFinite(deg) || Math.abs(deg) > 3600) return `degrees "${f[3] ?? ""}" isn't a number up to 3600`;
      if (!s) return "ORBIT's shot is face, bust, full or wide";
      if (d === null) return `duration "${f[5] ?? ""}" isn't 0.2 to 3600 s`;
      return { kind: "orbit", start: t, duration: d, member: m, degrees: deg, shot: s };
    }
  }
  return `unknown action "${f[1] ?? ""}"`;
}

/**
 * Read the CSV instructions file. Lines it can't read are skipped and reported (line number, why); a header line,
 * blank lines and `#` comments are fine; commas, tabs or semicolons separate. Throws only if the `#` line says it's
 * from a newer version.
 */
export function parseCsv(text: string, members: MemberName[] = []): ParseResult {
  let live = "";
  let clips: MyClip[] = [];
  const errors: ParseResult["errors"] = [];
  const read: MyClip[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    if (line.startsWith("#")) {
      const m = line.match(new RegExp(`^#\\s*${FILE_FORMAT}\\s+(\\d+)(?:,\\s*live\\s+(\\S+))?`));
      if (m && Number(m[1]) > FILE_VERSION) throw new Error("Made by a newer version of the site");
      if (m?.[2]) live = m[2];
      return;
    }
    const f = line.split(/[,\t;]/).map((x) => x.trim());
    if (f[0].toLowerCase() === "time") return; // the header
    const c = readAction(f, members);
    if (typeof c === "string") errors.push({ line: i + 1, why: c });
    else read.push(c);
  });
  // in time order, one by one: a list saved from the panel (already free of clashes) loads back as it was, and a
  // hand-edited one is settled as if added in that order
  for (const c of sortClips(read)) clips = insertClip(clips, c);
  return { live, clips, errors };
}

/**
 * The version 1 JSON file (2026-12-18, before the action list): zoom → PUSH, cut → SWITCH, a recorded path → its
 * keys (linear, the path's own interpolation), grouped.
 */
export function parseV1Json(data: unknown): ParseResult {
  const d = data as { format?: unknown; version?: unknown; live?: unknown; clips?: unknown } | null;
  if (!d || typeof d !== "object" || d.format !== FILE_FORMAT) throw new Error("Not a My camera file");
  if (!num(d.version) || d.version > 1) throw new Error("Made by a newer version of the site");
  if (!Array.isArray(d.clips)) throw new Error("No clips in the file");
  let clips: MyClip[] = [];
  const errors: ParseResult["errors"] = [];
  d.clips.forEach((raw: unknown, i: number) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const ok = num(r.start) && r.start >= 0 && num(r.duration) && r.duration >= MIN_CLIP;
    const member = num(r.member) && Number.isInteger(r.member) ? r.member : null;
    const start = r.start as number;
    const duration = r.duration as number;
    if (ok && r.kind === "zoom" && member !== null && isShot(r.from) && isShot(r.to)) clips = insertClip(clips, { kind: "push", start, duration, member, from: r.from, to: r.to });
    else if (ok && r.kind === "orbit" && member !== null && num(r.degrees) && Math.abs(r.degrees) <= 3600 && isShot(r.shot)) clips = insertClip(clips, { kind: "orbit", start, duration, member, degrees: r.degrees, shot: r.shot });
    else if (ok && r.kind === "cut" && isCameraId(r.camera)) clips = insertClip(clips, { kind: "switch", start, duration: 0, camera: r.camera });
    else if (ok && r.kind === "path" && Array.isArray(r.keys) && r.keys.length && r.keys.every((k: unknown) => Array.isArray(k) && k.length === 8 && k.every(num))) {
      const group = nextGroup(clips);
      clips = insertKeys(clips, (r.keys as number[][]).map((k): KeyClip => ({ kind: "key", start: round(start + k[0], 3), duration: 0, pose: k.slice(1) as KeyPose, interp: "linear", group })));
    } else errors.push({ line: i + 1, why: `clip ${i + 1} isn't one this version reads` });
  });
  return { live: typeof d.live === "string" ? d.live : "", clips, errors };
}

/** A file the visitor loads: the CSV, or a version 1 JSON file. */
export function parseFile(text: string, members: MemberName[] = []): ParseResult {
  return text.trimStart().startsWith("{") ? parseV1Json(JSON.parse(text)) : parseCsv(text, members);
}

// ---------------------------------------------------------------------------------------------- the seek bar

/** What the seek bar spans, in video seconds. */
export interface BarRange {
  start: number;
  end: number;
}

/** My camera's seek bar: zoomed to the song the playhead is in (`zoom`), else the whole live (between songs too). */
export function barRange(songs: { start: number; end: number }[], t: number, duration: number, zoom: boolean): BarRange {
  const song = zoom ? songs.find((s) => t >= s.start && t < s.end && s.end > s.start) : undefined;
  return song ? { start: song.start, end: song.end } : { start: 0, end: duration };
}

/** Where time t falls on the bar, 0 to 1 (clamped: what's outside the range sits at its ends). */
export const barFrac = (r: BarRange, t: number) => (r.end > r.start ? Math.min(1, Math.max(0, (t - r.start) / (r.end - r.start))) : 0);

/** The time at a point on the bar, 0 to 1 (a tap or a drag). */
export const barTime = (r: BarRange, frac: number) => r.start + Math.min(1, Math.max(0, frac)) * (r.end - r.start);

// ---------------------------------------------------------------------------------------------- links

/** Links carry the keys only when there are at most this many (about 36 characters each). */
export const MAX_LINK_KEYS = 8;

/** Whether a link to the work leaves its keys out (more than MAX_LINK_KEYS of them: a recording, say). */
export const linkLeavesOutKeys = (clips: MyClip[]) => clips.filter((c) => c.kind === "key").length > MAX_LINK_KEYS;

const b36 = (n: number) => Math.round(n).toString(36);
const cs = (s: number) => b36(s * 100);
function int36(s: string | undefined): number | null {
  if (!s || !/^-?[0-9a-z]{1,9}$/.test(s)) return null;
  const n = parseInt(s, 36);
  return Number.isFinite(n) ? n : null;
}

/**
 * The work for a link's `mycam` ("" if nothing in it fits): `2`, then one `_`-separated item per action, fields
 * `.`-separated, numbers in base 36. The keys go in only when there are at most MAX_LINK_KEYS.
 */
export function encodeMoves(clips: MyClip[]): string {
  const withKeys = !linkLeavesOutKeys(clips);
  const items = sortClips(clips).flatMap((c): string[] => {
    if (c.kind === "key") {
      if (!withKeys) return [];
      const [x, y, z, ex, ey, ez, fov] = c.pose;
      const flag = c.interp === "ease" ? ["e"] : c.interp === "hold" ? ["h"] : [];
      return [["k", cs(c.start), ...[x, y, z].map((v) => b36(v * 100)), ...[ex, ey, ez, fov].map((v) => b36(v * 10)), ...flag].join(".")];
    }
    if (c.kind === "switch") return [`s.${cs(c.start)}.${c.camera === "arena" ? "a" : c.camera === "stand" ? "s" : c.camera}`];
    const head = `${cs(c.start)}.${cs(c.duration)}`;
    if (c.kind === "push") return [`p.${head}.${b36(c.member)}.${SHOTS.indexOf(c.from)}${SHOTS.indexOf(c.to)}`];
    return [`o.${head}.${b36(c.member)}.${b36(c.degrees * 10)}.${SHOTS.indexOf(c.shot)}`];
  });
  return items.length ? ["2", ...items].join("_") : "";
}

const cameraOf = (s: string) => (s === "a" ? "arena" : s === "s" ? "stand" : s);

/**
 * A link's `mycam` back into actions, or null if it isn't one (a newer version, garbled); bad items are skipped.
 * Version 1 links (z: zoom, c: cut, with durations) still open.
 */
export function decodeMoves(s: string | null): MyClip[] | null {
  if (!s) return null;
  const [version, ...items] = s.split("_");
  if (version !== "1" && version !== "2") return null;
  let clips: MyClip[] = [];
  for (const item of items) {
    const f = item.split(".");
    let c: MyClip | null = null;
    if (f[0] === "k" && (f.length === 9 || (f.length === 10 && (f[9] === "e" || f[9] === "h")))) {
      const v = f.slice(1, 9).map(int36);
      if (v.some((x) => x === null)) continue;
      const [t, x, y, z, ex, ey, ez, fov] = v as number[];
      if (t < 0 || !(fov > 0 && fov < 1800)) continue;
      c = { kind: "key", start: t / 100, duration: 0, pose: [x / 100, y / 100, z / 100, ex / 10, ey / 10, ez / 10, fov / 10], interp: f[9] === "e" ? "ease" : f[9] === "h" ? "hold" : "linear" };
    } else if (f[0] === "s" && f.length === 3) {
      const t = int36(f[1]);
      const camera = cameraOf(f[2]);
      if (t !== null && t >= 0 && isCameraId(camera)) c = { kind: "switch", start: t / 100, duration: 0, camera };
    } else {
      const start = int36(f[1]);
      const duration = int36(f[2]);
      if (start === null || duration === null || start < 0 || duration / 100 < MIN_CLIP) continue;
      const base = { start: start / 100, duration: duration / 100 };
      if ((f[0] === "p" || f[0] === "z") && f.length === 5 && /^[0-3]{2}$/.test(f[4])) {
        const member = int36(f[3]);
        if (member !== null) c = { kind: "push", ...base, member, from: SHOTS[+f[4][0]], to: SHOTS[+f[4][1]] };
      } else if (f[0] === "o" && f.length === 6 && /^[0-3]$/.test(f[5])) {
        const member = int36(f[3]);
        const raw = int36(f[4]);
        const degrees = raw === null ? null : version === "1" ? raw : raw / 10; // tenths of a degree from version 2
        if (member !== null && degrees !== null && Math.abs(degrees) <= 3600) c = { kind: "orbit", ...base, member, degrees, shot: SHOTS[+f[5]] };
      } else if (f[0] === "c" && f.length === 4 && isCameraId(cameraOf(f[3]))) {
        c = { kind: "switch", start: base.start, duration: 0, camera: cameraOf(f[3]) };
      }
    }
    if (c) clips = insertClip(clips, c);
  }
  return clips;
}

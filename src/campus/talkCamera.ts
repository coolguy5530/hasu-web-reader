import * as THREE from "three";
import { slerp } from "../engine/subBoneController.ts";
import type { CampusShot, CampusShotEvent, CampusTalk } from "./npcs";

/**
 * A talk with you seen through the story's own cameras (the Unity walk's TalkCamera.cs, the three.js port's item 33; its
 * hasu-campus M13, #15): the follow camera blends into each line's story camera, its cuts, pans and zooms, and back to
 * the follow camera after.
 *
 * The game (docs/story-reader.md): StoryModelSpace holds the story camera (vertical FOV 10°), the cast and the sets in one
 * frame; [カメラ移動] tweens the camera's localPosition, [カメラ回転] its localEulerAngles, [カメラズーム] its FOV, each
 * Linear where the command's easing is 1 and OutQuad else, a cut with no time, and a move still running at a line's
 * message is sought into (CameraMoveCommand.ReStart). `StoryCamera` plays a line's shot that way.
 *
 * So one rigid transform per talk takes the story's frame onto the campus: her story feet onto where she stands, turned
 * about y. Which turn (composed: rows in docs/data-not-from-the-dump.md, the user's pick 2026-12-28): the one that keeps
 * you on the side you came from (the story's line from her to you along the campus's), unless a line's camera wouldn't
 * see the two of you (something solid between it and a framed head, or within its near clip; or what the walk doesn't
 * walk into that's drawn, the light strings and leaves: occluders.ts) or your story place isn't
 * floor beside her; then the nearest of 15° steps that clears every line. She stays where she is; you step to your story
 * place during the blend in, or where the story doesn't show you, to a spot beside her outside every shot. Where she's
 * never shown, the talk is placed on you; where neither of you is, the walk's own talk view plays (begin's false).
 * Positions stay where the talk's first line (each one's first showing) puts them; turns between and during lines
 * ([キャラ向き変更]) play in place. The blends: 1 s, smoothstep, swinging round the two of you (`arc`: a straight line
 * from behind you to a shot in front would pass through you), the rotation slerped (Unity's) and the FOV even in
 * tan(FOV/2).
 *
 * All in Unity's space, as the story's shots are and as TalkCamera reckons (no three.js scene here: `talkCamera.test.mjs`);
 * the walk's own space is glTF's, Unity's with x negated (npcs.ts), and the stage converts at its edge (`toUnity`,
 * `cameraFromThree`, `cameraToThree`). Unity's rotations are three's YXZ Euler and its quaternions, number for number.
 */

type V3 = THREE.Vector3;

export const BLEND_S = 1;
export const TURN_STEP = 15;
/** A member's head and chest above her feet, for what a shot must see, and the story camera's near clip (m). */
export const HEAD = 1.42;
export const CHEST = 1.12;
export const NEAR = 0.3;
/** The ball round a head that must be clear of what's drawn but not walked into (the occluders' `before`, m). */
export const FACE_RADIUS = 0.12;
/** How short of what's in the way the pull-in stops, and the nearest to her head it comes (m). */
const PULL_SHORT = 0.15;
const PULL_NEAR = NEAR + 0.05;
/**
 * URP's DepthOfField defaults (focus distance m, focal length mm, aperture), which a volume's weight blends the story's
 * values in from: the talk's depth of field fades with the blends as Unity's volume does.
 */
export const DOF_DEFAULT: readonly [number, number, number] = [10, 50, 5.6];
/** How far from her you stand off-shot where the story doesn't show you (the story's median, m). */
export const BESIDE_M = 1.1;
/** How far you step aside at most, watching a chat, to be out of every shot (m). */
export const ASIDE_M = 4;

const D = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, 1);

// ------------------------------------------------------------------ Unity's math, and the walk's space

/** Unity's Quaternion.Euler (degrees: Z, then X, then Y). */
export const euler = (deg: readonly number[]) => new THREE.Quaternion().setFromEuler(new THREE.Euler(deg[0] * D, deg[1] * D, deg[2] * D, "YXZ"));
const yawQ = (deg: number) => euler([0, deg, 0]);
/** Mathf.Repeat(x, 360), Mathf.DeltaAngle. */
const repeat360 = (x: number) => ((x % 360) + 360) % 360;
const deltaAngle = (a: number, b: number) => {
  const d = repeat360(b - a);
  return d > 180 ? d - 360 : d;
};
const flat = (v: V3) => new THREE.Vector3(v.x, 0, v.z);
const yawOf = (d: V3) => Math.atan2(d.x, d.z) / D;
/** Unity's Quaternion.Slerp (a normalized lerp within about 36°: subBoneController.ts). */
export const unitySlerp = (a: THREE.Quaternion, b: THREE.Quaternion, t: number) => {
  const [x, y, z, w] = slerp([a.x, a.y, a.z, a.w], [b.x, b.y, b.z, b.w], t);
  return new THREE.Quaternion(x, y, z, w);
};

/** A point of the walk's space in Unity's, or back (x negated either way). */
export const toUnity = (v: V3) => new THREE.Vector3(-v.x, v.y, v.z);
/** A yaw of the walk's (radians, 0 facing +z) in Unity's degrees, and back. */
export const yawToUnity = (rad: number) => -rad / D;
export const yawFromUnity = (deg: number) => -deg * D;
/** Unity cameras look down their +z, three's down their −z. */
const BACK = new THREE.Quaternion().setFromAxisAngle(UP, Math.PI);
/** A Unity camera's rotation as a three camera's in the walk's space (x mirrored, turned to look down −z). */
export const cameraToThree = (q: THREE.Quaternion) => new THREE.Quaternion(q.x, -q.y, -q.z, q.w).multiply(BACK);
/** A three camera's rotation in the walk's space as a Unity camera's. */
export const cameraFromThree = (q: THREE.Quaternion) => {
  const m = q.clone().multiply(BACK.clone().invert());
  return new THREE.Quaternion(m.x, -m.y, -m.z, m.w);
};

// ------------------------------------------------------------------ TalkCamera's statics

/** A story point on the campus: turned about the anchor by `turn` degrees, the anchor onto `campus`. */
export const toCampus = (story: V3, storyAnchor: V3, campus: V3, turn: number) =>
  story.clone().sub(storyAnchor).applyQuaternion(yawQ(turn)).add(campus);

/**
 * The turn that points the story's line from her to you (or, without you, her facing) where you came from: `toYou` is
 * the campus direction from her to you (degrees about y, 0 = +z).
 */
export function turnTowardYou(storyHer: V3, storyHerYaw: number, storyYou: V3 | null, toYou: number): number {
  if (storyYou && flat(storyYou.clone().sub(storyHer)).lengthSq() > 1e-4) return repeat360(toYou - yawOf(storyYou.clone().sub(storyHer)));
  return repeat360(toYou - storyHerYaw);
}

/** The turns to try, nearest first: the first choice, then ±15°, ±30° … round to 180°. */
export function* turnsFrom(first: number): Generator<number> {
  yield first;
  for (let k = 1; k * TURN_STEP <= 180; k++) {
    yield repeat360(first + k * TURN_STEP);
    if (k * TURN_STEP < 180) yield repeat360(first - k * TURN_STEP);
  }
}

/** DOTween's eases as the game picks them: Linear where the command's easing is 1, else OutQuad. */
export const ease = (k: number, linear: boolean) => (linear ? k : 1 - (1 - k) * (1 - k));
/** The blends' ease. */
export const smooth = (k: number) => k * k * (3 - 2 * k);

/**
 * A point k of the way from a to b round a pivot (the blends' path: the two of you between the follow camera behind you
 * and a story camera in front, a straight line would pass through you): the bearing turned the short way, the flat
 * distance and the height eased.
 */
export function arc(a: V3, b: V3, pivot: V3, k: number): V3 {
  const fa = flat(a.clone().sub(pivot)), fb = flat(b.clone().sub(pivot));
  const ya = yawOf(fa), yb = yawOf(fb);
  const r = THREE.MathUtils.lerp(fa.length(), fb.length(), k);
  return FORWARD.clone().applyQuaternion(yawQ(ya + deltaAngle(ya, yb) * k)).multiplyScalar(r).add(pivot)
    .add(new THREE.Vector3(0, THREE.MathUtils.lerp(a.y - pivot.y, b.y - pivot.y, k), 0));
}

/** A FOV between two, even in tan(FOV/2) (the picture's size), k of the way. */
export const fovBetween = (a: number, b: number, k: number) =>
  (2 * Math.atan(THREE.MathUtils.lerp(Math.tan(a * 0.5 * D), Math.tan(b * 0.5 * D), k))) / D;

/** Whether a point is in a camera's picture (at aspect, a little margin). */
export function inFrame(camPos: V3, camRot: THREE.Quaternion, fov: number, aspect: number, p: V3): boolean {
  const d = p.clone().sub(camPos).applyQuaternion(camRot.clone().invert());
  if (d.z < NEAR) return false;
  const t = Math.tan(fov * 0.5 * D) * 1.05;
  return Math.abs(d.y) / d.z <= t && Math.abs(d.x) / d.z <= t * aspect;
}

/**
 * Where a segment from `from` to `to` first enters an upright cylinder (feet at `base`, `height` tall, `radius` round): its
 * distance from `from`, or null (a member's body, for the pull-in: Unity's CharacterController capsule, its ends flat).
 */
export function segmentHitsBody(from: V3, to: V3, base: V3, height: number, radius: number): number | null {
  const dx = to.x - from.x, dz = to.z - from.z, len = from.distanceTo(to);
  const fx = from.x - base.x, fz = from.z - base.z;
  const a = dx * dx + dz * dz, b = 2 * (fx * dx + fz * dz), c = fx * fx + fz * fz - radius * radius;
  let t: number;
  if (c <= 0) t = 0; // (starting inside it)
  else {
    const disc = b * b - 4 * a * c;
    if (a < 1e-12 || disc < 0) return null;
    t = (-b - Math.sqrt(disc)) / (2 * a);
    if (t < 0 || t > 1) return null;
  }
  const y = from.y + (to.y - from.y) * t;
  return y >= base.y && y <= base.y + height ? t * len : null;
}

/** A story pose: where one stands (story space) and her yaw (degrees). */
export interface Pose {
  at: V3;
  yaw: number;
}

const v3 = (a: readonly number[]) => new THREE.Vector3(a[0], a[1], a[2]);

/** Where the story first shows each of two in a talk (each one's first pose in its lines' shots), by cid: one never shown left out. */
export function firstPoses(talk: CampusTalk, cidA: number, cidB: number): Map<number, Pose> {
  const first = new Map<number, Pose>();
  for (const l of talk.lines) {
    for (const [k, p] of Object.entries(l[6]?.p ?? {})) {
      const cid = Number(k);
      if ((cid === cidA || cid === cidB) && !first.has(cid)) first.set(cid, { at: v3(p), yaw: p[3] });
    }
  }
  return first;
}

// ------------------------------------------------------------------ the story camera through a line

interface Tween<T> {
  from: T;
  to: T;
  start: number;
  dur: number;
  linear: boolean;
}

/**
 * The story camera through a line, as the game plays its commands (story space, TalkCamera.Story): a shot's camera and
 * depth of field as its message appears, then its moves, turns and zooms tweened with the game's eases (a move the game
 * seeks into starting `elapsed` s before its command, from where it began), its depth-of-field changes, and its
 * characters' turns (`onTurn`).
 */
export class StoryCamera {
  position = new THREE.Vector3();
  rotation = new THREE.Quaternion();
  fov = 10;
  /** Seconds since the line's start. */
  clock = 0;
  /** The depth of field (focus m, focal length mm, aperture), where it's on. */
  dofOn = false;
  dof: [number, number, number] = [0, 0, 0];
  onTurn: ((cid: number, yaw: number) => void) | null = null;
  private pos: Tween<V3> | null = null;
  private rot: Tween<THREE.Quaternion> | null = null;
  private zoom: Tween<number> | null = null;
  private dofTween: Tween<[number, number, number]> | null = null;
  private pending: CampusShotEvent[] = [];

  /** A line's shot from its start (its commands at 0 run on the next advance; advance(0) for at once). */
  cut(s: CampusShot) {
    this.clock = 0;
    this.position = v3(s.c);
    this.rotation = euler(s.c.slice(3, 6));
    this.fov = s.c[6];
    this.pos = this.rot = this.zoom = null;
    this.setDof(s.d || null);
    // (stable: commands at the same time keep their order)
    this.pending = (s.ev ?? []).map((e, i) => [e, i] as const).sort((a, b) => a[0][0] - b[0][0] || a[1] - b[1]).map(([e]) => e);
  }

  advance(dt: number) {
    this.clock += dt;
    this.fire();
    if (this.pos) {
      const k = this.progress(this.pos);
      this.position = this.pos.from.clone().lerp(this.pos.to, k);
      if (k >= 1) this.pos = null;
    }
    if (this.rot) {
      const k = this.progress(this.rot);
      this.rotation = unitySlerp(this.rot.from, this.rot.to, k);
      if (k >= 1) this.rot = null;
    }
    if (this.zoom) {
      const k = this.progress(this.zoom);
      this.fov = THREE.MathUtils.lerp(this.zoom.from, this.zoom.to, k);
      if (k >= 1) this.zoom = null;
    }
    if (this.dofTween) {
      const { from, to } = this.dofTween, k = this.progress(this.dofTween);
      this.dof = [0, 1, 2].map((i) => THREE.MathUtils.lerp(from[i], to[i], k)) as [number, number, number];
      if (k >= 1) this.dofTween = null;
    }
  }

  private progress<T>(t: Tween<T>) {
    return t.dur <= 0.001 ? 1 : ease(THREE.MathUtils.clamp((this.clock - t.start) / t.dur, 0, 1), t.linear);
  }

  private fire() {
    while (this.pending.length && this.pending[0][0] <= this.clock) {
      const e = this.pending.shift()!;
      switch (e[1]) {
        case "m":
        case "r": {
          const [at, kind, to, sec, easing, from, elapsed] = e;
          const start = at - (elapsed ?? 0), linear = easing === 1;
          if (kind === "m") {
            if (sec <= 0.001) [this.position, this.pos] = [v3(to), null];
            else this.pos = { from: from ? v3(from) : this.position.clone(), to: v3(to), start, dur: sec, linear };
          } else if (sec <= 0.001) [this.rotation, this.rot] = [euler(to), null];
          else this.rot = { from: from ? euler(from) : this.rotation.clone(), to: euler(to), start, dur: sec, linear };
          break;
        }
        case "z": {
          const [at, , fov, sec, linear] = e;
          if (sec <= 0.001) [this.fov, this.zoom] = [fov, null];
          else this.zoom = { from: this.fov, to: fov, start: at, dur: sec, linear: linear === 1 };
          break;
        }
        case "d": {
          // (DepthOfFieldStartCommand / EndCommand add and remove the volume; a change tweens it, OutQuad)
          const [at, , dof, sec] = e;
          if (dof && this.dofOn && sec > 0.001) this.dofTween = { from: [...this.dof], to: [dof[0], dof[1], dof[2]], start: at, dur: sec, linear: false };
          else this.setDof(dof || null);
          break;
        }
        case "t":
          this.onTurn?.(e[2], e[3]);
          break;
      }
    }
  }

  private setDof(d: readonly number[] | null) {
    this.dofOn = d !== null;
    if (d) this.dof = [d[0], d[1], d[2]];
    this.dofTween = null;
  }
}

// ------------------------------------------------------------------ the talk camera

/** One of a talk on the walk, as the talk camera moves her (in Unity's space: the stage converts). */
export interface Actor {
  /** Where she stands, and her yaw (degrees). */
  at(): V3;
  yaw(): number;
  /** Turn her towards a yaw (she turns at her own rate). */
  face(yaw: number): void;
  /** Stand her at a point, facing a yaw, at once. */
  put(at: V3, yaw: number): void;
  /** Where her head is now. */
  head(): V3;
  /** Whether she's setting off (walking off ends a step back). */
  moving(): boolean;
}

/** A members' chat watched through the story's cameras (#164): its exchange, the line it's on and its clock (living.ts). */
export interface WatchedChat {
  readonly talk: CampusTalk;
  readonly line: number;
  /** How long its line has been up (s): the reader's auto mode's clock, which waits while its line loads. */
  readonly timer: number;
  /** Whether it's still on (and its two in it). */
  readonly on: boolean;
}

/** Whether a chat can be watched from the line it's on (CanWatch): every line left with its shot, showing one of the two. */
export function canWatch(talk: CampusTalk, line: number, cidA: number, cidB: number): boolean {
  if (line < 0 || line >= talk.lines.length) return false;
  let shown = false;
  for (let i = line; i < talk.lines.length; i++) {
    const s = talk.lines[i][6];
    if (!s) return false;
    shown ||= !!(s.p?.[cidA] || s.p?.[cidB]);
  }
  return shown;
}

/** How far p is from the segment a–b, on the level. */
const flatToSegment = (p: V3, a: V3, b: V3) => {
  const ab = flat(b.clone().sub(a)), ap = flat(p.clone().sub(a));
  const k = ab.lengthSq() < 1e-6 ? 0 : THREE.MathUtils.clamp(ap.dot(ab) / ab.lengthSq(), 0, 1);
  return ap.sub(ab.multiplyScalar(k)).length();
};

/** What the talk camera asks of the walk (in Unity's space: the stage converts). */
export interface TalkCameraHost {
  /** Whether something solid (not one of the cast) stands between a and b. */
  blocked(a: V3, b: V3): boolean;
  /** Whether something solid, or drawn (an occluder), is within `r` of `p` (a camera's near clip in a wall or the leaves). */
  crowded(p: V3, r: number): boolean;
  /** The drawn thing the walk doesn't walk into (occluders.ts) nearest a face in front of it, seen from an eye: its distance, or null. */
  occluded(face: V3, eye: V3, r: number): number | null;
  /** The floor at a point (within 0.6 m up or down), or null. */
  floor(at: V3): V3 | null;
  /** The picture's width over its height. */
  aspect(): number;
  /** The first thing solid (the walk's ground, or another member: not `pair`) from a head toward a camera: its distance from the head, or null. */
  firstHit(head: V3, cam: V3, pair: readonly Actor[]): number | null;
}

/** A camera pose in Unity's space (the stage's camera converted), read and written each frame. */
export interface CameraPose {
  position: V3;
  rotation: THREE.Quaternion;
  fov: number;
}

type Phase = "off" | "in" | "playing" | "out";

export class TalkCamera {
  private host: TalkCameraHost;
  private talk: CampusTalk | null = null;
  private her: Actor | null = null;
  private you: Actor | null = null;
  private herCid = 0;
  private youCid = 0;
  /** The transform: story space to the campus's (turned by `turn` degrees about y, storyAnchor onto campusAnchor). */
  private storyAnchor = new THREE.Vector3();
  private campusAnchor = new THREE.Vector3();
  /** Each one's story pose (held for the talk), her yaw by the line or a turn. */
  private stage = new Map<number, Pose>();
  /** The story camera on the line's clock, in story space. */
  readonly story = new StoryCamera();
  private phase: Phase = "off";
  private blend = 0;
  private fromPos = new THREE.Vector3();
  private fromRot = new THREE.Quaternion();
  private fromFov = 45;
  private followFov = 45;
  private youFrom = new THREE.Vector3();
  private youTo = new THREE.Vector3();
  private moveYou = false;
  /** What the blends swing round: between your heads. */
  private pivot = new THREE.Vector3();
  /**
   * A chat watched (#164): it, the line it was on when watching began and the line the camera has; you, who watch it:
   * where you stood (kept through a watch begun while stepping back), where you step aside from and to, whether you
   * step back at the end, whether no spot out of every shot was found.
   */
  private chat: WatchedChat | null = null;
  private chatTalk: CampusTalk | null = null;
  private chatFrom = 0;
  private chatLine = 0;
  private watcher: Actor | null = null;
  private watcherHome = new THREE.Vector3();
  private watcherFrom = new THREE.Vector3();
  private watcherTo = new THREE.Vector3();
  private moveWatcher = false;
  private stepBack = false;
  watcherSeen = false;
  /** The follow camera's yaw (Unity degrees) an end inside a frame asked for (a watched chat over), for the stage to take; null: none. */
  followYaw: number | null = null;
  /** The talk's turn (degrees about y), whether the first choice (you on your side) was blocked, and the lines whose shot sees you both. */
  turn = 0;
  turned = false;
  clearLines = 0;
  /** Whether the camera was pulled in front of something this frame. */
  pulledIn = false;
  /** The depth of field now: its weight (0 off) and the story's values (focus m, focal length mm, aperture). */
  dofWeight = 0;
  private dofFrom = 0;

  constructor(host: TalkCameraHost) {
    this.host = host;
    this.story.onTurn = (cid, yaw) => this.faceStory(cid, yaw);
  }

  /** Whether the story's camera has the view (blending in, playing, or blending out). */
  get active(): boolean {
    return this.phase !== "off";
  }
  /** Whether it holds where the two of you stand and face (from the start until `end`). */
  get holds(): boolean {
    return this.phase === "in" || this.phase === "playing";
  }
  get lines(): number {
    return this.talk?.lines.length ?? 0;
  }
  /** Whether a chat is watched (from the start until it blends back). */
  get watching(): boolean {
    return this.chat !== null && this.holds;
  }
  /** Watching: where you step aside to (null: you stay). */
  get watcherAt(): V3 | null {
    return this.moveWatcher ? this.watcherTo.clone() : null;
  }
  /** Where the talk puts you, or null where you stay. */
  get youAt(): V3 | null {
    return this.moveYou ? this.youTo.clone() : null;
  }

  /** The depth of field as Unity's volume blends it at its weight: the story's values from URP's defaults (null: off). */
  get dof(): [number, number, number] | null {
    const w = this.dofWeight;
    if (w <= 0) return null;
    const d = this.story.dof;
    return [0, 1, 2].map((i) => THREE.MathUtils.lerp(DOF_DEFAULT[i], d[i], w)) as [number, number, number];
  }

  /**
   * A talk starts, before its first line is shown: placed on the campus, the blend in from `camera` (the follow camera
   * now) begun. False where it can't be (a line without its shot, or neither of you shown in the story): the walk's talk
   * view plays.
   */
  begin(her: Actor, herCid: number, you: Actor, youCid: number, talk: CampusTalk, camera: CameraPose): boolean {
    if (this.holds) this.end(camera);
    // (a talk, whether or not the story's cameras take it, stops you stepping back from a chat you watched)
    this.stepBack = false;
    return this.place(her, herCid, you, youCid, talk, null, camera);
  }

  /**
   * A chat watched through the story's cameras from the line it's on (Watch, #164): the one of the two nearer you holds
   * her place and the other steps to her story place, you out of every shot; its lines follow the chat's own clock. False
   * where it can't be (`canWatch`).
   */
  watch(a: Actor, aCid: number, b: Actor, bCid: number, watcher: Actor, chat: WatchedChat, camera: CameraPose): boolean {
    if (this.holds || !chat.on || !canWatch(chat.talk, chat.line, aCid, bCid)) return false;
    const youNow = watcher.at();
    const [hold, holdCid, other, otherCid] = flat(a.at().sub(youNow)).length() <= flat(b.at().sub(youNow)).length() ? [a, aCid, b, bCid] : [b, bCid, a, aCid];
    const rest: CampusTalk = { ...chat.talk, lines: chat.talk.lines.slice(chat.line) };
    // (watching again while stepping back from the last: where you stood before that one)
    const home = this.phase === "out" && this.stepBack && this.watcher === watcher ? this.watcherHome.clone() : youNow;
    [this.chat, this.chatTalk, this.chatFrom, this.chatLine] = [chat, chat.talk, chat.line, chat.line];
    if (this.place(hold, holdCid, other, otherCid, rest, watcher, camera)) {
      this.watcherHome.copy(home);
      return true;
    }
    [this.chat, this.chatTalk] = [null, null];
    return false;
  }

  /**
   * A talk placed on the campus, `her` holding her place and `you` (you, or the chat's other member) stepping to her
   * story place; `watcher` (you, watching a chat) out of every shot. The blend in from `camera` begun.
   */
  private place(her: Actor, herCid: number, you: Actor, youCid: number, talk: CampusTalk, watcher: Actor | null, camera: CameraPose): boolean {
    if (!talk.lines.length || talk.lines.some((l) => !l[6])) return false;
    const first = firstPoses(talk, herCid, youCid);
    const onHer = first.has(herCid);
    if (!onHer && !first.has(youCid)) return false;
    [this.talk, this.her, this.you, this.herCid, this.youCid, this.watcher] = [talk, her, you, herCid, youCid, watcher];
    this.moveWatcher = this.stepBack = this.watcherSeen = false;
    this.stage = first;
    const herAt = her.at(), youNow = you.at();
    if (onHer) {
      this.storyAnchor = first.get(herCid)!.at.clone();
      this.campusAnchor = herAt.clone();
      this.turn = turnTowardYou(this.storyAnchor, first.get(herCid)!.yaw, first.get(youCid)?.at ?? null, yawOf(flat(youNow.clone().sub(herAt))));
    } else {
      // (she's never shown: the talk on you, facing her)
      this.storyAnchor = first.get(youCid)!.at.clone();
      this.campusAnchor = youNow.clone();
      this.turn = repeat360(yawOf(flat(herAt.clone().sub(youNow))) - first.get(youCid)!.yaw);
    }
    const t0 = performance.now();
    this.choose();
    this.placeYou(onHer);
    if (watcher) this.placeWatcher();
    const ms = performance.now() - t0;
    // the blend in, from where the follow camera is (or, coming back in as it blends out, where it's got to)
    this.fromPos.copy(camera.position);
    this.fromRot.copy(camera.rotation);
    if (this.phase !== "out") this.followFov = camera.fov;
    this.fromFov = camera.fov;
    this.youFrom.copy(youNow);
    this.blend = 0;
    this.phase = "in";
    this.cut(talk.lines[0][6]!);
    console.info(watcher
      ? `[campus] watching a chat through the story's cameras from its line ${this.chatFrom + 1}: turn ${this.turn.toFixed(0)}°${this.turned ? " (turned)" : ""}, ` +
        `${this.clearLines} of ${talk.lines.length} lines see them both, ${herCid} holds her place${this.moveYou ? `, ${youCid} ${youNow.distanceTo(this.youTo).toFixed(2)} m to her story place` : ""}, ` +
        `${this.moveWatcher ? `you ${this.watcherFrom.distanceTo(this.watcherTo).toFixed(2)} m aside out of every shot` : this.watcherSeen ? "you in a shot or in their way (nowhere clear within reach)" : "you out of every shot"} (${ms.toFixed(0)} ms)`
      : `[campus] the talk through the story's cameras: turn ${this.turn.toFixed(0)}°${this.turned ? " (turned: you on your side was blocked)" : ""}, ` +
        `${this.clearLines} of ${talk.lines.length} lines see you both${this.moveYou ? `, you ${youNow.distanceTo(this.youTo).toFixed(2)} m to your place` : ""} (${ms.toFixed(0)} ms)`);
    return true;
  }

  /** A line is shown: its shot from its start. */
  line(index: number) {
    const shot = this.holds && !this.chat ? this.talk?.lines[index]?.[6] : undefined;
    if (shot) this.cut(shot);
  }

  /**
   * Bye: the blend back to the follow camera from `camera` (where the story left it). The follow camera's yaw for it
   * (also `followYaw`): from you to her; watching a chat, to the two of them, with `stepBack` you back to where you stood
   * (unless you walk off).
   */
  end(camera: CameraPose, stepBack = true): number | null {
    if (!this.holds) return null;
    this.fromPos.copy(camera.position);
    this.fromRot.copy(camera.rotation);
    this.fromFov = camera.fov;
    this.pivot = this.pivotNow();
    // (the depth of field fades from where it is: none where the talk ended without one)
    this.dofFrom = this.dofWeight;
    if (this.moveYou && this.phase === "in") this.you!.put(this.youTo, this.you!.yaw());
    let yaw: number;
    if (this.watcher) {
      this.watcherTo = this.watcher.at();
      this.stepBack = stepBack && flat(this.watcherHome.clone().sub(this.watcherTo)).length() > 0.01;
      const from = this.stepBack ? this.watcherHome : this.watcherTo;
      yaw = yawOf(flat(this.her!.at().add(this.you!.at()).multiplyScalar(0.5).sub(from)));
    } else yaw = yawOf(flat(this.her!.at().sub(this.you!.at())));
    this.blend = 0;
    this.phase = "out";
    this.talk = null;
    [this.chat, this.chatTalk] = [null, null];
    this.followYaw = yaw;
    return yaw;
  }

  /** Drop it at once (the page or the place going). */
  stop() {
    this.phase = "off";
    this.talk = null;
    this.dofWeight = 0;
    [this.chat, this.chatTalk, this.watcher] = [null, null, null];
    this.stepBack = false;
  }

  /**
   * The turn: you on your side, else the nearest that clears every line (else the one that clears most, your place
   * counting half a line).
   */
  private choose() {
    const talk = this.talk!, first = this.turn;
    let best = { turn: first, clear: -1, ok: false };
    let clears: number | null = null;
    for (const turn of turnsFrom(first)) {
      const clear = talk.lines.filter((l) => this.sees(l[6]!, turn)).length;
      const ok = this.yourPlaceOk(turn);
      if (clear === talk.lines.length && ok) {
        clears ??= turn;
        // (watching a chat, the nearest that also keeps you out of every shot)
        if (!this.watcher || !this.seenAt(this.watcher.at(), turn)) {
          clears = turn;
          break;
        }
        continue;
      }
      if (clear + (ok ? 0.5 : 0) > best.clear + (best.ok ? 0.5 : 0)) best = { turn, clear, ok };
    }
    if (clears !== null) best = { turn: clears, clear: talk.lines.length, ok: true };
    this.turn = best.turn;
    this.turned = Math.abs(deltaAngle(this.turn, first)) > 1e-3;
    this.clearLines = best.clear;
  }

  private onCampus(story: V3, turn = this.turn) {
    return toCampus(story, this.storyAnchor, this.campusAnchor, turn);
  }

  /** Whether a line's camera at `turn` sees every framed one of you (and isn't in a wall), from where it starts and where it moves. */
  private sees(s: CampusShot, turn: number): boolean {
    const rot = yawQ(turn).multiply(euler(s.c.slice(3, 6)));
    const cams = [this.onCampus(v3(s.c), turn), ...(s.ev ?? []).filter((e) => e[1] === "m").map((e) => this.onCampus(v3(e[2] as number[]), turn))];
    if (this.host.crowded(cams[0], NEAR)) return false;
    const aspect = this.host.aspect();
    for (const [cid, pose] of this.stage) {
      // (one the story doesn't show on the line needn't be seen)
      if (!s.p?.[cid]) continue;
      const feet = this.onCampus(pose.at, turn);
      const head = feet.clone().addScaledVector(UP, HEAD);
      if (!inFrame(cams[0], rot, s.c[6], aspect, head) && !inFrame(cams[0], rot, s.c[6], aspect, feet.clone().addScaledVector(UP, CHEST))) continue;
      if (cams.some((c) => this.host.blocked(c, head) || this.host.occluded(head, c, FACE_RADIUS) !== null)) return false;
    }
    return true;
  }

  /** Your story place at `turn`: floor within 0.6 m of it, nothing between you (where the story shows you both). */
  private yourPlaceOk(turn: number): boolean {
    const y = this.stage.get(this.youCid);
    if (!this.stage.has(this.herCid) || !y) return true;
    const f = this.host.floor(this.onCampus(y.at, turn));
    return !!f && !this.host.blocked(this.campusAnchor.clone().addScaledVector(UP, CHEST), f.clone().addScaledVector(UP, CHEST));
  }

  /** Where you stand for the talk: your story place, or (the story doesn't show you) beside her outside every shot. */
  private placeYou(onHer: boolean) {
    this.moveYou = false;
    if (!onHer) return;
    const y = this.stage.get(this.youCid);
    if (y) {
      const f = this.host.floor(this.onCampus(y.at));
      if (f) [this.moveYou, this.youTo] = [true, f];
      return;
    }
    // off every shot: of the spots BESIDE_M from her that are floor with nothing between, the nearest to you
    const youNow = this.you!.at();
    let best: V3 | null = null;
    for (let a = 0; a < 360; a += TURN_STEP) {
      const f = this.host.floor(FORWARD.clone().applyQuaternion(yawQ(a)).multiplyScalar(BESIDE_M).add(this.campusAnchor));
      if (!f || this.host.blocked(this.campusAnchor.clone().addScaledVector(UP, CHEST), f.clone().addScaledVector(UP, CHEST))) continue;
      if (!this.seenAt(f, this.turn) && (!best || f.distanceTo(youNow) < best.distanceTo(youNow))) best = f;
    }
    if (best) [this.moveYou, this.youTo] = [true, best];
  }

  /**
   * Where you stand to watch a chat (PlaceWatcher): where you are where no shot shows you and you're clear of the two of
   * them, else the nearest spot (in rings of 0.5 m out to ASIDE_M) that's floor you can walk to, outside every shot, clear
   * of them and with neither on the way there; of a ring's, the one farthest from them. Where there's none, you stay.
   */
  private placeWatcher() {
    const at = this.watcher!.at();
    this.watcherFrom.copy(at);
    // (she holds her place; the other at her story place)
    const pair = [this.her!.at(), this.moveYou ? this.youTo.clone() : this.you!.at()];
    const clear = BESIDE_M / 2;
    this.watcherSeen = this.seenAt(at, this.turn) || pair.some((p) => flat(p.clone().sub(at)).length() < clear);
    if (!this.watcherSeen) return;
    const mid = pair[0].clone().add(pair[1]).multiplyScalar(0.5);
    for (let r = 0.5; r <= ASIDE_M + 1e-3; r += 0.5) {
      let best: V3 | null = null;
      for (let a = 0; a < 360; a += TURN_STEP) {
        const f = this.host.floor(FORWARD.clone().applyQuaternion(yawQ(a)).multiplyScalar(r).add(at));
        if (!f || this.host.blocked(at.clone().addScaledVector(UP, CHEST), f.clone().addScaledVector(UP, CHEST))
          || pair.some((p) => flatToSegment(p, at, f) < clear) || this.seenAt(f, this.turn)) continue;
        if (!best || flat(f.clone().sub(mid)).length() > flat(best.clone().sub(mid)).length()) best = f;
      }
      if (best) {
        [this.moveWatcher, this.watcherSeen] = [true, false];
        this.watcherTo.copy(best);
        return;
      }
    }
  }

  /**
   * Whether one standing at `feet` shows in a line's shot at `turn`: her head or chest in its picture (where it starts and
   * where its moves take it, turned as it starts and as its turns leave it, at its widest zoom) with nothing between, or
   * she stands where it is.
   */
  private seenAt(feet: V3, turn: number): boolean {
    const spin = yawQ(turn), aspect = this.host.aspect();
    const points = [feet.clone().addScaledVector(UP, HEAD), feet.clone().addScaledVector(UP, CHEST)];
    for (const l of this.talk!.lines) {
      const s = l[6]!;
      const ev = s.ev ?? [];
      const fov = Math.max(s.c[6], ...ev.filter((e) => e[1] === "z").map((e) => e[2] as number));
      const rot = spin.clone().multiply(euler(s.c.slice(3, 6)));
      const turned = ev.filter((e) => e[1] === "r").at(-1);
      const rots = turned ? [rot, spin.clone().multiply(euler(turned[2] as number[]))] : [rot];
      const cams = [this.onCampus(v3(s.c), turn), ...ev.filter((e) => e[1] === "m").map((e) => this.onCampus(v3(e[2] as number[]), turn))];
      for (const c of cams) {
        if (flat(c.clone().sub(feet)).length() < 2 * NEAR) return true;
        if (rots.some((r) => points.some((p) => inFrame(c, r, fov, aspect, p) && !this.host.blocked(c, p)))) return true;
      }
    }
    return false;
  }

  /** A line's shot from its start: the camera, the faces' yaws as its message appears. */
  private cut(s: CampusShot) {
    this.story.cut(s);
    for (const [k, p] of Object.entries(s.p ?? {})) this.faceStory(Number(k), p[3]);
    this.story.advance(0);
  }

  /** One of you facing a story yaw: turning during the blend in, at once after (as the reader's キャラ向き変更). */
  private faceStory(cid: number, storyYaw: number) {
    const s = this.stage.get(cid);
    if (!s) return;
    s.yaw = storyYaw;
    const m = cid === this.herCid ? this.her : cid === this.youCid ? this.you : null;
    if (!m) return;
    const yaw = storyYaw + this.turn;
    if (this.phase === "playing") m.put(m.at(), yaw);
    else m.face(yaw);
  }

  private pivotNow(): V3 {
    const p = this.her && this.you ? this.her.at().add(this.you.at()).multiplyScalar(0.5) : this.campusAnchor.clone();
    return p.addScaledVector(UP, HEAD);
  }

  /**
   * A frame, after the follow camera has placed `camera` (TalkCamera.LateUpdate): the story's camera on the line's clock
   * through the talk's transform, blended in from where the follow camera was; blending out, from where the story left it
   * to where the follow camera puts it now.
   */
  frame(dt: number, camera: CameraPose): void {
    if (this.phase === "off") return;
    if (this.phase === "out") {
      this.blend += dt / BLEND_S;
      const k = smooth(Math.min(1, this.blend));
      camera.position.copy(arc(this.fromPos, camera.position, this.pivot, k));
      camera.rotation.copy(unitySlerp(this.fromRot, camera.rotation, k));
      camera.fov = fovBetween(this.fromFov, this.followFov, k);
      this.dofWeight = this.dofFrom * (1 - k);
      // (you, who watched a chat, back to where you stood, unless you set off)
      if (this.stepBack && this.watcher) {
        if (this.watcher.moving()) this.stepBack = false;
        else this.watcher.put(this.watcherTo.clone().lerp(this.watcherHome, k), this.watcher.yaw());
      }
      if (this.blend >= 1) {
        this.phase = "off";
        camera.fov = this.followFov;
        this.dofWeight = 0;
      }
      return;
    }
    const her = this.her!, you = this.you!;
    const chat = this.chat;
    if (chat) {
      // (the watched chat's line, from its own clock, which waits while its line's voice and motions load; over, back)
      if (!chat.on || chat.talk !== this.chatTalk) {
        this.end(camera);
        return this.frame(0, camera);
      }
      if (chat.line !== this.chatLine) {
        this.chatLine = chat.line;
        const shot = this.talk!.lines[chat.line - this.chatFrom]?.[6];
        if (shot) this.cut(shot);
      }
      this.story.advance(Math.max(0, chat.timer - this.story.clock));
    } else this.story.advance(dt);
    let rot = yawQ(this.turn).multiply(this.story.rotation);
    let pos = this.onCampus(this.story.position);
    let fov = this.story.fov;
    ({ pos, fov } = this.pullIn(pos, rot, fov));
    let w = 1;
    if (this.phase === "in") {
      this.blend += dt / BLEND_S;
      const k = smooth(Math.min(1, this.blend));
      if (this.moveYou) you.put(this.youFrom.clone().lerp(this.youTo, k), you.yaw());
      if (this.moveWatcher) this.watcher!.put(this.watcherFrom.clone().lerp(this.watcherTo, k), this.watcher!.yaw());
      const ys = this.stage.get(this.youCid);
      you.face(ys ? ys.yaw + this.turn : yawOf(flat(her.at().sub(you.at()))));
      this.pivot = this.pivotNow();
      pos = arc(this.fromPos, pos, this.pivot, k);
      rot = unitySlerp(this.fromRot, rot, k);
      fov = fovBetween(this.fromFov, fov, k);
      w = k;
      if (this.blend >= 1) {
        this.phase = "playing";
        // (the turns the blend was easing them into, now theirs)
        for (const [cid, p] of [...this.stage]) this.faceStory(cid, p.yaw);
        if (!ys) you.face(yawOf(flat(her.at().sub(you.at()))));
      }
    }
    // (where the story never shows her, nothing of its turns her: she faces you, as the walk's talk has her)
    if (!this.stage.has(this.herCid)) her.face(yawOf(flat(you.at().sub(her.at()))));
    camera.position.copy(pos);
    camera.rotation.copy(rot);
    camera.fov = fov;
    this.dofWeight = this.story.dofOn ? w : 0;
  }

  /**
   * The fallback (composed: a row): where something stands between the camera and a framed one's head (another member,
   * something the turn missed, or over her face an occluder far enough from it to come in front of), the camera comes in
   * front of it along the line to her head, the FOV widened to keep her the size the story framed her.
   */
  private pullIn(pos: V3, rot: THREE.Quaternion, fov: number): { pos: V3; fov: number } {
    this.pulledIn = false;
    let scale = 1, pulled = pos;
    const pair = [this.her!, this.you!];
    const aspect = this.host.aspect();
    for (const m of pair) {
      const head = m.head();
      if (!inFrame(pos, rot, fov, aspect, head)) continue;
      const d = pos.distanceTo(head);
      let h = this.host.firstHit(head, pos, pair);
      // (an occluder too near her face to come in front of is left: pulled to NEAR, the shot would be lost and it'd still be there)
      const o = this.host.occluded(head, pos, FACE_RADIUS);
      if (o !== null && o - PULL_SHORT >= PULL_NEAR && (h === null || o < h)) h = o;
      if (h === null || d < 0.01) continue;
      const dn = Math.max(PULL_NEAR, h - PULL_SHORT);
      if (dn / d < scale) {
        scale = dn / d;
        pulled = pos.clone().sub(head).multiplyScalar(scale).add(head);
      }
    }
    if (scale >= 1) return { pos, fov };
    this.pulledIn = true;
    return { pos: pulled, fov: Math.min(120, (2 * Math.atan(Math.tan(fov * 0.5 * D) / scale)) / D) };
  }
}

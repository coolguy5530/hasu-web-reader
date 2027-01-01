import * as THREE from "three";
import { BLEND_S, DOF_DEFAULT, HEAD, StoryCamera, arc, euler, fovBetween, smooth, toCampus, unitySlerp, type CameraPose } from "../talkCamera.ts";
import type { CampusShot, CampusTalk } from "../npcs.ts";
import type { SceneFrame } from "./sceneFrame.ts";
import { isOffScreenPosition } from "./model.ts";

/**
 * A quest step's scene played where it happens (M8 PR 4; the roadmap's "arriving plays the scene", M13's scenes in place):
 * the step's cast stand where each line's snapshot has them and the story's camera plays each line's shot, both through
 * the step's frame (sceneFrame.ts: exact, the place being the story's set), blended in from the follow camera and back
 * out to it, as the talk camera blends (talkCamera.ts: BLEND_S, the arc round the cast, Unity's slerp, the FOV even in
 * tan). The cast's motions, faces, voices and tears are the talk staging's (TalkStaging.beginScene). Everything here is
 * Unity's space, as the talk camera's; the stage converts at its edge. Turns during a line ([キャラ向き変更]) turn them
 * at once; moves during a line ([キャラ移動]) aren't played: the next line puts them where its snapshot has them. On a page
 * narrower than the game's 16:9 (a phone held upright) the shot keeps its width (`fitWidth`): the lens widened so all the
 * game's picture shows, more above and below it, as the reader fits its 16:9 stage into a phone.
 */

/** One of the cast, as the scene moves her (Unity's space: the stage converts). */
export interface SceneActor {
  /** Stand her at a point facing a yaw (degrees), at once. */
  put(at: THREE.Vector3, yaw: number): void;
  /** Shown or not (the story shows her on the line, or doesn't). */
  show(on: boolean): void;
}

const UP = new THREE.Vector3(0, 1, 0);
/** The game's picture: 16:9. */
const GAME_ASPECT = 16 / 9;

/** A vertical FOV (degrees) that shows a 16:9 shot's whole width at `aspect` (narrower pages only: else as it is). */
export function fitWidth(fov: number, aspect: number): number {
  if (aspect >= GAME_ASPECT) return fov;
  const t = Math.tan(THREE.MathUtils.degToRad(fov / 2)) * (GAME_ASPECT / aspect);
  return THREE.MathUtils.radToDeg(2 * Math.atan(t));
}
const v3 = (a: readonly number[]) => new THREE.Vector3(a[0], a[1], a[2]);

/**
 * Where a line's shot has each of its cast, on the walk (Unity's space): her feet and yaw (degrees), by cid. One the story
 * keeps shown but parked off stage (model.ts isOffScreenPosition: [100, 0, 0], [1000, 1000, 1000]) isn't there.
 */
export function linePoses(shot: CampusShot | undefined, frame: SceneFrame): Map<number, { at: THREE.Vector3; yaw: number }> {
  const out = new Map<number, { at: THREE.Vector3; yaw: number }>();
  for (const [k, p] of Object.entries(shot?.p ?? {})) {
    if (isOffScreenPosition(p)) continue;
    out.set(Number(k), { at: toCampus(v3(p), frame.storyAnchor, frame.campusAnchor, frame.turn), yaw: p[3] + frame.turn });
  }
  return out;
}

/** A line's lift from `at` s into it (m). */
export interface LiftStep {
  at: number;
  lift: number;
}

/** How long a lift change eases over (s): the story's switch blend, as her motion changes (storyMotion.ts). */
export const LIFT_BLEND_S = 0.5;

/**
 * How far each line's shot is lifted (m), through the line, in a scene placed where the story has a 2D picture (the user,
 * 2026-12-31: she stands, the shot on her face). The member it's for: the line's speaker where the shot shows her, else
 * the most lowered of those shown seated. Her lift: how much lower her seated motion has her hips (`drops`,
 * CampusMember.hipsDrop; 0 standing: `plays`, standing.ts) and how far the walk's floor stands her over her story place
 * (`floorOffset`, by line). From the line's start, then again as a motion of hers during the line changes it.
 */
export function lineLifts(
  talk: CampusTalk,
  drops: ReadonlyMap<number, ReadonlyMap<string, number>>,
  plays: (id: string) => boolean,
  floorOffset: (cid: number, line: number) => number = () => 0,
): LiftStep[][] {
  return talk.lines.map((l, i) => {
    const shown = Object.entries(l[6]?.p ?? {}).filter(([, p]) => !isOffScreenPosition(p)).map(([k]) => Number(k));
    const motion = new Map(shown.map((cid) => [cid, l[4]?.[String(cid)]?.m]));
    const drop = (cid: number) => {
      const m = motion.get(cid);
      return m && !plays(m) ? drops.get(cid)?.get(m) ?? 0 : 0;
    };
    const liftNow = () => {
      let cid = l[3] !== undefined && motion.has(l[3]) ? l[3] : undefined;
      if (cid === undefined) {
        const seated = shown.filter((c) => drop(c) > 0).sort((x, y) => drop(y) - drop(x));
        cid = seated[0];
      }
      return cid === undefined ? 0 : drop(cid) + floorOffset(cid, i);
    };
    const steps: LiftStep[] = [{ at: 0, lift: liftNow() }];
    const changes = Object.entries(l[4] ?? {}).flatMap(([k, cue]) =>
      (cue.ev ?? []).filter((e) => e[1] === "m").map((e) => ({ at: e[0], cid: Number(k), m: e[2] as string })));
    for (const c of changes.sort((x, y) => x.at - y.at)) {
      if (!motion.has(c.cid)) continue;
      motion.set(c.cid, c.m);
      const lift = liftNow();
      if (Math.abs(lift - steps[steps.length - 1].lift) > 1e-4) steps.push({ at: c.at, lift });
    }
    return steps;
  });
}

/** A line's lift `t` s into it: each change eased in over LIFT_BLEND_S from the lift before it. */
export function liftAt(steps: readonly LiftStep[] | undefined, t: number): number {
  if (!steps?.length) return 0;
  let lift = steps[0].lift;
  for (let k = 1; k < steps.length && steps[k].at <= t; k++) {
    const kf = Math.min(1, (t - steps[k].at) / LIFT_BLEND_S);
    lift += (steps[k].lift - lift) * kf;
  }
  return lift;
}

type Phase = "off" | "in" | "playing" | "out";

export class QuestScene {
  readonly story = new StoryCamera();
  private phase: Phase = "off";
  private blend = 0;
  private fromPos = new THREE.Vector3();
  private fromRot = new THREE.Quaternion();
  private fromFov = 45;
  private followFov = 45;
  private pivot = new THREE.Vector3();
  private dofFrom = 0;
  /** The depth of field's weight now (0 off), as the talk camera's. */
  dofWeight = 0;
  /** The page's width over its height (the stage's camera's, each frame). */
  aspect = GAME_ASPECT;
  /** Each one's place on the line shown (Unity's space), by cid. */
  poses = new Map<number, { at: THREE.Vector3; yaw: number }>();

  readonly talk: CampusTalk;
  private frameOf: SceneFrame;
  private cast: Map<number, SceneActor>;
  /** Each line's lift of its shot through it (lineLifts), and the line shown. */
  private lifts: readonly (readonly LiftStep[])[];
  private lineIndex = 0;

  constructor(talk: CampusTalk, frame: SceneFrame, cast: Map<number, SceneActor>, lifts: readonly (readonly LiftStep[])[] = []) {
    [this.talk, this.frameOf, this.cast, this.lifts] = [talk, frame, cast, lifts];
    this.story.onTurn = (cid, yaw) => {
      const p = this.poses.get(cid);
      if (!p) return;
      p.yaw = yaw + this.frameOf.turn;
      this.cast.get(cid)?.put(p.at, p.yaw);
    };
  }

  get active(): boolean {
    return this.phase !== "off";
  }
  /** Whether it holds the camera (from the start until `end`). */
  get holds(): boolean {
    return this.phase === "in" || this.phase === "playing";
  }
  /** The depth of field at its weight, from URP's defaults (null: off). */
  get dof(): [number, number, number] | null {
    const w = this.dofWeight;
    if (w <= 0) return null;
    const d = this.story.dof;
    return [0, 1, 2].map((i) => THREE.MathUtils.lerp(DOF_DEFAULT[i], d[i], w)) as [number, number, number];
  }

  /** It starts from where the follow camera is: the blend in begun, line `index` shown. */
  begin(camera: CameraPose, index = 0) {
    this.fromPos.copy(camera.position);
    this.fromRot.copy(camera.rotation);
    this.fromFov = this.followFov = camera.fov;
    this.blend = 0;
    this.phase = "in";
    this.line(index);
  }

  /** Line `index` shown: everyone where its snapshot has them (shown or not), its shot from its start. */
  line(index: number) {
    const shot = this.talk.lines[index]?.[6];
    if (!shot || !this.holds) return;
    this.lineIndex = index;
    this.poses = linePoses(shot, this.frameOf);
    for (const [cid, a] of this.cast) {
      const p = this.poses.get(cid);
      a.show(!!p);
      if (p) a.put(p.at, p.yaw);
    }
    this.story.cut(shot);
    this.story.advance(0);
  }

  /** It's over: the blend back to the follow camera from where the story left `camera`. */
  end(camera: CameraPose) {
    if (!this.holds) return;
    this.fromPos.copy(camera.position);
    this.fromRot.copy(camera.rotation);
    this.fromFov = camera.fov;
    this.dofFrom = this.dofWeight;
    this.blend = 0;
    this.phase = "out";
  }

  /** Drop it at once (the page or the place going). */
  stop() {
    this.phase = "off";
    this.dofWeight = 0;
  }

  /** What the blends swing round: the middle of the cast on the line, at head height. */
  private pivotNow(): THREE.Vector3 {
    const at = [...this.poses.values()].map((p) => p.at);
    const mid = at.length ? at.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / at.length) : toCampus(this.story.position, this.frameOf.storyAnchor, this.frameOf.campusAnchor, this.frameOf.turn);
    return mid.addScaledVector(UP, HEAD);
  }

  /** A frame, after the follow camera has placed `camera`: the story's camera through the frame, or a blend. */
  frame(dt: number, camera: CameraPose) {
    if (this.phase === "off") return;
    if (this.phase === "out") {
      this.blend += dt / BLEND_S;
      const k = smooth(Math.min(1, this.blend));
      camera.position.copy(arc(this.fromPos, camera.position, this.pivot, k));
      camera.rotation.copy(unitySlerp(this.fromRot, camera.rotation, k));
      camera.fov = fovBetween(this.fromFov, this.followFov, k);
      this.dofWeight = this.dofFrom * (1 - k);
      if (this.blend >= 1) this.stop();
      return;
    }
    this.story.advance(dt);
    const f = this.frameOf;
    let pos = toCampus(this.story.position, f.storyAnchor, f.campusAnchor, f.turn);
    pos.y += liftAt(this.lifts[this.lineIndex], this.story.clock);
    let rot = euler([0, f.turn, 0]).multiply(this.story.rotation);
    let fov = fitWidth(this.story.fov, this.aspect);
    let w = 1;
    this.pivot = this.pivotNow();
    if (this.phase === "in") {
      this.blend += dt / BLEND_S;
      const k = smooth(Math.min(1, this.blend));
      pos = arc(this.fromPos, pos, this.pivot, k);
      rot = unitySlerp(this.fromRot, rot, k);
      fov = fovBetween(this.fromFov, fov, k);
      w = k;
      if (this.blend >= 1) this.phase = "playing";
    }
    camera.position.copy(pos);
    camera.rotation.copy(rot);
    camera.fov = fov;
    this.dofWeight = this.story.dofOn ? w : 0;
  }
}

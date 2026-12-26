/**
 * A song's dance: which animation each dancer plays when, where they stand and who is in front, from the song's own
 * timeline (public/assets/live/idol-stage/dance/<music>.json, scripts/export_stage_spine.py).
 *
 * The clip rules are SpineAnimationStateMixerBehaviour.ProcessFrame's (client 5.1.0, RVA 0x82F6ED4).
 */
import * as THREE from "three";
import { SpineMesh } from "./spine";

/**
 * [start, length, clip in, speed, animation, loops, mix seconds (null: the skeleton's default), holds the one before, alpha].
 * No animation: nothing plays from there on, faded out over the mix or stopped still when that's below 0 (HandleClipEnd).
 */
export type DanceClip = [number, number, number, number, string | null, 0 | 1, number | null, (0 | 1)?, number?];
type Keys = [number, number][];
export interface Dance {
  positions: { x: Keys; y: Keys; z: Keys; order: Keys; sx?: Keys; sy?: Keys; clips: DanceClip[] }[];
}

/** The game's threshold for attachment, event and draw-order changes while two clips mix (every clip has 0.5). */
const THRESHOLD = 0.5;
/** The dancers' sorting layer, QuestLiveStage: over everything on Default (the background). */
const STAGE_LAYER = 100_000;

function sample(keys: Keys, t: number): number {
  let lo = 0;
  let hi = keys.length - 1;
  if (t <= keys[0][0]) return keys[0][1];
  if (t >= keys[hi][0]) return keys[hi][1];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  const [t0, v0] = keys[lo];
  const [t1, v1] = keys[hi];
  return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
}

/** Start the clips from `next` on that `t` has reached, on a track of the model's; the first one still to come. */
export function startClips({ state }: SpineMesh, clips: DanceClip[], next: number, t: number, track: number): number {
  for (; next < clips.length && clips[next][0] <= t; next++) {
    const [start, , clipIn, speed, name, loops, mix, hold = 0, alpha = 1] = clips[next];
    const current = state.getCurrent(track);
    if (name === null) {
      if (mix! >= 0) state.setEmptyAnimation(track, mix!);
      else if (current) current.timeScale = 0;
      continue;
    }
    // one that eases in with nothing before it eases in from the setup pose
    const e = !current && mix ? (state.setEmptyAnimation(track, 0), state.addAnimation(track, name, !!loops, 0)) : state.setAnimation(track, name, !!loops);
    e.trackTime = Math.fround((t - start) * speed + clipIn);
    e.timeScale = speed;
    e.eventThreshold = e.mixDrawOrderThreshold = e.mixAttachmentThreshold = THRESHOLD;
    e.holdPrevious = !!hold;
    e.alpha = alpha;
    if (mix !== null) e.mixDuration = mix;
  }
  return next;
}

/** GameDefine.eCharacterState, and the animation each has besides the dance (CharacterAnimationContainer's constructor 0x42E23F8) */
export type DancerState = "ready" | "playing" | "mentalDown" | "finish";
const ALONE: Record<Exclude<DancerState, "playing">, string> = { ready: "quest_dance_general01", mentalDown: "quest_dance_mentaldown", finish: "quest_dance_general01" };

/** One dancer on the song's timeline. Times are the song's, in seconds. */
export class Dancer {
  readonly object = new THREE.Group();
  private next = 0;
  private time = 0;
  /** the one that stands in while it isn't dancing (QuestLiveCharacterSpine's sub, 0x4322F68): the dance goes on unseen */
  private readonly alone: SpineMesh;
  private state: DancerState = "playing";

  constructor(
    readonly spine: SpineMesh,
    private readonly part: Dance["positions"][number],
  ) {
    for (const c of part.clips) {
      if (c[4] !== null && !spine.skeleton.data.findAnimation(c[4])) throw new Error(`the dance needs ${c[4]}, which the model doesn't have`);
    }
    this.alone = new SpineMesh(spine.model);
    this.object.add(spine.mesh, this.alone.mesh);
    this.seek(0);
    this.show("ready");
  }

  /** ChangeAnimation: the state's own animation from its start, where the dancer is now. */
  show(state: DancerState): void {
    const before = this.state;
    this.state = state;
    const { spine, alone } = this;
    spine.mesh.visible = state === "playing";
    alone.mesh.visible = !spine.mesh.visible;
    if (state === "playing") return;
    if (state === "finish" && before !== "mentalDown") {
      alone.state.clearTracks(); // ForceResetSub (ClearWait 0x433F264): not while mental is down
      alone.skeleton.setToSetupPose();
    }
    const e = alone.state.setAnimation(0, ALONE[state], true);
    if (state !== "finish") e.mixDuration = 0;
    alone.mesh.position.copy(spine.mesh.position);
    alone.mesh.scale.copy(spine.mesh.scale);
    alone.mesh.renderOrder = spine.mesh.renderOrder;
    alone.update(0);
  }
  /** the one standing in moves on by itself */
  stand(dt: number): void {
    if (this.state !== "playing") this.alone.update(dt);
  }
  dispose(): void {
    this.spine.dispose();
    this.alone.dispose();
  }

  /** Jump: play from a little before, so the pose at `t` has the mix it would have had. */
  seek(t: number): void {
    const { clips } = this.part;
    this.spine.state.clearTracks();
    this.spine.skeleton.setToSetupPose();
    let k = clips.findIndex((c) => c[0] > t);
    if (k < 0) k = clips.length;
    this.next = Math.max(0, k - 3);
    this.time = clips[this.next]?.[0] ?? 0;
    for (const at of clips.slice(this.next, k).map((c) => c[0])) this.step(at);
    this.step(t);
  }

  /** Move on to song time `t`. */
  advance(t: number): void {
    if (t < this.time) this.seek(t);
    else this.step(t);
  }

  private step(t: number): void {
    const { state } = this.spine;
    const { clips } = this.part;
    const dt = t - this.time;
    this.time = t;
    if (!clips.length || clips[this.next]?.[0] > t || this.next >= clips.length) {
      this.spine.update(dt);
    } else {
      state.update(dt);
      this.next = startClips(this.spine, clips, this.next, t, 0);
      this.spine.update(0);
    }
    const { mesh } = this.spine;
    mesh.position.set(sample(this.part.x, t), sample(this.part.y, t), -sample(this.part.z, t)); // -z: camera.ts
    if (this.part.sx) mesh.scale.x = sample(this.part.sx, t);
    if (this.part.sy) mesh.scale.y = sample(this.part.sy, t);
    // SortingGroupControl.OrderInLayer is an int the timeline animates
    mesh.renderOrder = STAGE_LAYER + Math.round(sample(this.part.order, t));
  }
}

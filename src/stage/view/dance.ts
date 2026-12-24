/**
 * A song's dance: which animation each dancer plays when, where they stand and who is in front, from the song's own
 * timeline (public/data/idol-stage/dance/<music>.json, scripts/export_stage_spine.py).
 *
 * The clip rules are SpineAnimationStateMixerBehaviour.ProcessFrame's (client 5.1.0, RVA 0x82F6ED4).
 */
import type * as THREE from "three";
import type { SpineMesh } from "./spine";

/** [start, length, clip in, speed, animation, loops, mix seconds (null: the skeleton's default)] */
export type DanceClip = [number, number, number, number, string, 0 | 1, number | null];
type Keys = [number, number][];
export interface Dance {
  positions: { x: Keys; y: Keys; z: Keys; order: Keys; clips: DanceClip[] }[];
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

/** One dancer on the song's timeline. Times are the song's, in seconds. */
export class Dancer {
  private next = 0;
  private time = 0;

  constructor(
    readonly spine: SpineMesh,
    private readonly part: Dance["positions"][number],
  ) {
    for (const c of part.clips) {
      if (!spine.skeleton.data.findAnimation(c[4])) throw new Error(`the dance needs ${c[4]}, which the model doesn't have`);
    }
    this.seek(0);
  }

  get object(): THREE.Object3D {
    return this.spine.mesh;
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
      for (; this.next < clips.length && clips[this.next][0] <= t; this.next++) {
        const [start, , clipIn, speed, name, loops, mix] = clips[this.next];
        const e = state.setAnimation(0, name, !!loops);
        e.trackTime = Math.fround((t - start) * speed + clipIn);
        e.timeScale = speed;
        e.eventThreshold = e.mixDrawOrderThreshold = e.mixAttachmentThreshold = THRESHOLD;
        if (mix !== null) e.mixDuration = mix;
      }
      this.spine.update(0);
    }
    const { mesh } = this.spine;
    mesh.position.set(sample(this.part.x, t), sample(this.part.y, t), -sample(this.part.z, t)); // -z: camera.ts
    // SortingGroupControl.OrderInLayer is an int the timeline animates
    mesh.renderOrder = STAGE_LAYER + Math.round(sample(this.part.order, t));
  }
}

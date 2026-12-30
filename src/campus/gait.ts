import * as THREE from "three";

/**
 * The campus walk's gaits: a walk and a run looped out of the game's own story motions, which have none of their own
 * (5.1.0's code has no looping 3D walk: its only "Walk" is the grade live's 2D Spine track; the story's walk motions
 * walk in or out of shot once). Each loop is one stride from the steady middle of a motion's @a, picked where the pose
 * at its end matches the one at its start best (the legs', arms', spine's and hips' rotations and the hips' height;
 * docs/campus.md, "Gaits"). The motion's own travel (the hips going forward) is taken out of the clip and becomes the
 * speed she's moved at, measured on her body (retargetMotionClips scales the hips by her height), so her feet keep
 * the steps the game's motion takes.
 */
export interface GaitSpec {
  /** The story motion and its clip. */
  motion: string;
  clip: string;
  /** The stride, seconds into the clip. */
  from: number;
  to: number;
}

/** 前に歩き出る長尺 (walk out forward, long): the 1.40 s stride at 6.77 s, of 2-9 s at a steady pace. */
export const WALK: GaitSpec = { motion: "mot_00_40004", clip: "m_00_40004@a", from: 6.77, to: 8.17 };
/** 前に走り出る (run out forward): the 0.70 s stride at 1.20 s, of the run's steady second. */
export const RUN: GaitSpec = { motion: "mot_00_40002", clip: "m_00_40002@a", from: 1.2, to: 1.9 };

export interface Gait {
  clip: THREE.AnimationClip;
  /** m/s along her facing: the motion's own travel over the stride. */
  speed: number;
}

/**
 * The stride cut out of a retargeted clip, its hips' travel taken out: forward (z) and across (x) go back over where the
 * motion began and lose their straight line from the stride's start to its end, keeping the sway round it, so the loop
 * closes in place; the hips' height is kept.
 */
export function makeGait(clips: THREE.AnimationClip[], spec: GaitSpec): Gait | null {
  const src = clips.find((c) => c.name === spec.clip);
  if (!src) return null;
  const tracks: THREE.KeyframeTrack[] = [];
  let speed = 0;
  const span = spec.to - spec.from;
  for (const track of src.tracks) {
    const t = track.times;
    const n = track.getValueSize();
    // the keys inside the stride, with the values at its two ends interpolated in
    // (set by setInterpolation at run time; r187's types leave it out)
    const interp = (track as THREE.KeyframeTrack & { createInterpolant(): THREE.Interpolant }).createInterpolant();
    const at = (time: number) => Array.from(interp.evaluate(time) as ArrayLike<number>);
    const times: number[] = [0];
    const values: number[] = [...at(spec.from)];
    for (let i = 0; i < t.length; i++) {
      if (t[i] <= spec.from + 1e-4 || t[i] >= spec.to - 1e-4) continue;
      times.push(t[i] - spec.from);
      for (let k = 0; k < n; k++) values.push(track.values[i * n + k]);
    }
    times.push(span);
    // the loop's last key is its first, so it wraps without a jump (the poses match closely there, by choice)
    const end = at(spec.to);
    if (track.name.endsWith("_Hips.position")) {
      const first = values.slice(0, 3);
      speed = (end[2] - first[2]) / span;
      // across and forward over where the motion began (its frame 0, where a standing motion has her hips too: the
      // stride itself is metres out, 4.5 m into the walk), less the travel along the stride; up as it is
      const origin = at(0);
      for (let i = 0; i < times.length - 1; i++) {
        const f = times[i] / span;
        values[i * 3] += origin[0] - first[0] - (end[0] - first[0]) * f;
        values[i * 3 + 2] += origin[2] - first[2] - (end[2] - first[2]) * f;
      }
      values.push(values[0], values[1], values[2]);
    } else values.push(...values.slice(0, n));
    const Ctor = track.constructor as new (name: string, times: number[], values: number[]) => THREE.KeyframeTrack;
    tracks.push(new Ctor(track.name, times, values));
  }
  if (speed <= 0) return null;
  return { clip: new THREE.AnimationClip(`${spec.clip}#${spec.from}-${spec.to}`, span, tracks), speed };
}

/**
 * Timeline sampling with Unity's TimelineClip semantics: clip time = (t − start) · timeScale + clipIn, held at the
 * edges (the MVs' clips all hold: pre and post extrapolation 1). After pjsk-hasu's schedule.ts.
 */
import type { MvTrack, TimelineClip } from "./format";

/** The clip playing at t: the last one starting at or before t (the first one before any starts). */
export function activeClip(clips: TimelineClip[], t: number): TimelineClip | null {
  let best: TimelineClip | null = null;
  for (const c of clips) if (c.start <= t && (!best || c.start >= best.start)) best = c;
  return best ?? clips[0] ?? null;
}

/**
 * The clip's own time at song time t: held at its first frame before it starts and at its last after it ends (the MVs'
 * clips all hold), i.e. within [clipIn, clipIn + duration · timeScale], not the whole asset; then within the asset,
 * held at its end, or wrapped for a clip set to loop (AnimationPlayableAsset.m_Loop On: the clip playable's loop time
 * overridden; one insert clip in 0682 あなたしか見えないの, 2026-12-22).
 */
export function clipTimeOf(c: Pick<TimelineClip, "start" | "duration" | "timeScale" | "clipIn" | "loop">, length: number, t: number): number {
  const local = Math.min(Math.max(t - c.start, 0), c.duration);
  const time = Math.max(local * (c.timeScale || 1) + (c.clipIn || 0), 0);
  return c.loop && length > 0 ? time % length : Math.min(time, length);
}

/** The frames around clip time t: indices i, j and the weight of j. */
export function sampleSpan(frames: number, t: number, fps: number): { i: number; j: number; w: number } {
  const f = t * fps;
  const i = Math.min(Math.max(Math.floor(f), 0), frames - 1);
  return { i, j: Math.min(i + 1, frames - 1), w: Math.min(Math.max(f - i, 0), 1) };
}

/**
 * A position's track of a kind for a dancer: Character<n>_Female / _Male by gender, else the plain Character<n>. The
 * first such track (a second one on the same position is a layer, as MV 0060's bone-scale clip).
 */
export function trackFor(tracks: MvTrack[], position: number, kind: "motion" | "face", gender: "female" | "male"): MvTrack | null {
  const own = tracks.filter((t) => t.position === position && (t.kind === kind || t.kind === "mixed"));
  return own.find((t) => t.variant === gender) ?? own.find((t) => t.variant === null) ?? own[0] ?? null;
}

import { assetUrl } from "../remoteAssets";

/**
 * The sound effects story motions play: claps, footsteps, cloth, a boat (CLAUDE.md, "Story motions"; read from the
 * game's code, Tecotec.MotionEventDispatcher and CharaShowCommand.SetupPlaySEEvent, 5.1.0).
 *
 * 45 of the story's motions carry Unity animation events `PlaySe$<cue>[:stop[:fade]]` on their clips
 * (scripts/export_motion_se.py writes them to 3d/metadata/motion_se.json). They fire as the clip's time passes them,
 * every time round a loop (storyMotion.ts finds them). Each character's MotionEventDispatcher then:
 *  - swaps the cue through [SE環境設定]'s map (which footsteps a walk plays) and drops a cue the sheet doesn't have;
 *  - PlaySe: during a motion blend, skips a cue it played since the last motion change; else notes the cue and plays it
 *    (SoundManager.Play(SE, cue, 1), on the cue's SE bus, so with the bus snapshot's reverb);
 *  - on a motion change (MotionHandler.Blend -> MotionChangeStart): every cue played since the last change is banned
 *    for the coming blend, and one whose event said "stop" fades out over its fade (SoundManager.SetVolume(SE, cue, 0,
 *    fade): every playback of that cue, whoever played it); the blend's end (EndBlend) lifts the ban. A skip
 *    (SetMotionImmediately) jumps the motion without any of it, and fires no event it jumps over.
 * The cue plays the way CRI plays it (measured from the game's runtime, scripts/capture_cri_cues.py): one of its waves
 * at random but never the one before, at the cue's volume and pitch, plus a random pitch within ±pitchRandomCents. The
 * scripts' [SE再生] plays the same cues (#331): its one-shots pick their wave and pitch here too, and AudioMixer gives
 * every SE track its cue's volume.
 */

/** A clip's events: [time in the Unity clip (s), cue, stop on a motion change (0/1), its fade-out (s)] */
type ClipEvents = { length: number; events: [number, string, number, number][] };

interface CueSpec {
  waves: number;
  volume: number;
  pitchCents: number;
  pitchRandomCents: number;
}

interface MotionSeData {
  motions: Record<string, Record<string, ClipEvents>>;
  cues: Record<string, CueSpec>;
}

export interface MotionSeEvent {
  /** seconds into the GLB's clip */
  t: number;
  cue: string;
  stop: boolean;
  fadeSec: number;
}

const DATA_URL = "/assets/3d/metadata/motion_se.json";
const SE_DIR = "/assets/sound/effects";

let data: MotionSeData | null = null;
const tableListeners = new Set<() => void>();

/** Call `cb` once the cue table is in (at once if it is, and after a later load that succeeds); returns the unsubscribe. */
export function onCueTable(cb: () => void): () => void {
  tableListeners.add(cb);
  if (data) cb();
  return () => tableListeners.delete(cb);
}
let loading: Promise<void> | null = null;
/** when the last load failed: no new request for a minute (every line gate and preloader task asks) */
let failedAt = -Infinity;
const RETRY_MS = 60_000;

/** Fetch the events once (26 KB); motions started before they're in play without sound. */
export function loadMotionSe(): Promise<void> {
  if (!loading && performance.now() - failedAt < RETRY_MS) return Promise.resolve();
  loading ??= fetch(assetUrl(DATA_URL))
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json() as Promise<MotionSeData>;
    })
    .then(
      (d) => {
        data = d;
        for (const cb of tableListeners) cb();
      },
      (e: unknown) => {
        console.warn("[motionSe] events didn't load:", e);
        loading = null; // (try again in a while)
        failedAt = performance.now();
      }
    );
  return loading;
}

/** Whether a motion has any sound events. */
export function motionHasSe(motionId: string): boolean {
  return Boolean(data?.motions[motionId]);
}

const eventsByClip = new Map<string, MotionSeEvent[]>();

/** A motion clip's sound events, their times put onto the GLB clip's `duration` (empty for most). */
export function motionSeEvents(motionId: string, clipName: string, duration: number): MotionSeEvent[] {
  const clip = data?.motions[motionId]?.[clipName];
  if (!clip) return [];
  const key = `${motionId}/${clipName}/${duration}`;
  let events = eventsByClip.get(key);
  if (!events) {
    const scale = clip.length > 0 ? duration / clip.length : 1;
    events = clip.events.map(([t, cue, stop, fadeSec]) => ({ t: Math.min(duration, t * scale), cue, stop: stop !== 0, fadeSec }));
    eventsByClip.set(key, events);
  }
  return events;
}

/** The wave files a motion SE can play, e.g. to prefetch. */
export function motionSeUrls(cue: string): string[] {
  const spec = data?.cues[cue];
  if (!spec) return [];
  return spec.waves === 1
    ? [`${SE_DIR}/${cue}.webm`]
    : Array.from({ length: spec.waves }, (_, k) => `${SE_DIR}/${cue}-${k}.webm`);
}

/** The waves a motion's events play (from its GLB's URL), to prefetch with it; `mapCue`: [SE環境設定]'s swap. */
export function motionSeUrlsFor(motionUrl: string, mapCue: (cue: string) => string = (cue) => cue): string[] {
  const id = /(mot_[0-9_]+)\.glb/.exec(motionUrl)?.[1];
  const clips = id ? data?.motions[id] : undefined;
  if (!clips) return [];
  const cues = new Set(Object.values(clips).flatMap((c) => c.events.map((e) => mapCue(e[1]))));
  return [...cues].flatMap((cue) => motionSeUrls(cue).map((u) => assetUrl(u)));
}

/** Whether a cue doesn't play as its one wave at rate 1 (several waves or a pitch): pickCuePlay picks how. */
export function cueVaries(cue: string): boolean {
  const spec = data?.cues[cue];
  return Boolean(spec && (spec.waves > 1 || spec.pitchCents || spec.pitchRandomCents));
}

/** A cue's waves when it has several (an [SE再生] of it plays any of them), to prefetch. */
export function cueWaveUrls(cue: string): string[] {
  return (data?.cues[cue]?.waves ?? 0) > 1 ? motionSeUrls(cue).map((u) => assetUrl(u)) : [];
}

/** A cue's own volume (1 for one not listed: one wave at its level), which AudioMixer applies to every track of that id. */
export function cueVolume(cue: string): number {
  return data?.cues[cue]?.volume ?? 1;
}

export interface CuePlay {
  url: string;
  /** playback rate for the cue's pitch (CRI resamples: a higher pitch plays shorter) */
  rate: number;
}

/** CRI's "random no repeat": the wave each cue played last */
const lastWave = new Map<string, number>();

/** Which wave and pitch the cue plays this time (null: not listed, its one wave as it is); its volume is cueVolume's. */
export function pickCuePlay(cue: string, random: () => number = Math.random): CuePlay | null {
  const spec = data?.cues[cue];
  if (!spec) return null;
  let k = 0;
  if (spec.waves > 1) {
    const last = lastWave.get(cue);
    k = Math.floor(random() * (last === undefined ? spec.waves : spec.waves - 1));
    if (last !== undefined && k >= last) k++;
  }
  lastWave.set(cue, k);
  const cents = spec.pitchCents + (random() * 2 - 1) * spec.pitchRandomCents;
  return { url: assetUrl(motionSeUrls(cue)[k]), rate: 2 ** (cents / 1200) };
}

export interface MotionSeOutput {
  /** [SE環境設定]: the cue to play instead */
  mapCue(cue: string): string;
  play(cue: string): void;
  /** fade out every playback of the cue */
  stop(cue: string, fadeSec: number): void;
}

/** One character's Tecotec.MotionEventDispatcher. */
export class MotionSeDispatcher {
  /** cues played since the last motion change, and whether a change stops them (playingSeInfoList) */
  private playing = new Map<string, { stop: boolean; fadeSec: number }>();
  /** cues not to play again during this blend (playBanCueNameList) */
  private banned = new Set<string>();
  private blending = false;

  constructor(private readonly out: MotionSeOutput) {}

  /** An event's PlaySe (CharaShowCommand.<SetupPlaySEEvent>b__0, then PlaySe). */
  dispatch(ev: MotionSeEvent) {
    const cue = this.out.mapCue(ev.cue);
    if (!data?.cues[cue]) return; // SoundManager.IsExistCue: not in the store's cue table
    if (this.blending && this.banned.has(cue)) return;
    this.playing.set(cue, { stop: ev.stop, fadeSec: ev.fadeSec });
    this.out.play(cue);
  }

  /** MotionHandler.Blend: a new motion was asked for (MotionChangeStart). */
  changeStart() {
    this.blending = false;
    this.banned = new Set(this.playing.keys());
    for (const [cue, info] of this.playing) if (info.stop) this.out.stop(cue, info.fadeSec);
    this.playing.clear();
  }

  /** DoBlend: the crossfade into it starts. */
  blendStart() {
    this.blending = true;
  }

  /** EndBlend */
  blendEnd() {
    this.banned.clear();
    this.blending = false;
  }

  /** A jump to another line: start clean. */
  reset() {
    this.playing.clear();
    this.banned.clear();
    this.blending = false;
  }
}

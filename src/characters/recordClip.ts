import * as THREE from "three";
import type { CharacterStage } from "./characterStage";
import type { ShotRegion } from "../live/screenshot";
import {
  AUDIO_BITRATE, SIZE_TARGET_BYTES, defaultBitrate, exportLiveVideo, targetVideoBitrate, videoExportSupport, type VideoExportStage,
} from "../live/videoExport";

/**
 * A clip of the character viewer's stage, as an MP4 or a GIF:
 *
 * - `motion`: her motion's loop (a story motion's @l from the end of its @a, the part Repeat goes round, so the file
 *   loops seamlessly), or for a performance `seconds` of the song from the playhead, with its sound (MP4).
 * - `turn`: one full turn of the camera round her in TURN_SECONDS (as the view's target is, at its distance and
 *   height), her motion going on if the stage is playing.
 *
 * MP4 goes through the choreo viewer's offline export (videoExport.ts: WebCodecs + mediabunny, the live's audio decoded
 * and muxed locally) at 30 fps, its short side 1080 px, always under its Discord size (SIZE_TARGET_BYTES). GIF is
 * encoded here with gifenc (a palette per frame), its short side 360 px at 20 fps. Both are of the picture's shape
 * (Save → Shape) and drawn as Save draws a picture: no ring, handles or grid.
 */

export type ClipKind = "motion" | "turn";
export type ClipFormat = "mp4" | "gif";

/** One full turn round her (s): 60° a second. */
export const TURN_SECONDS = 6;
/** A performance's clip lengths to pick from (s). */
export const LIVE_SECONDS = [5, 10, 20];
const MP4_FPS = 30;
const GIF_FPS = 20;
const PREROLL_S = 1;

export interface ClipProgress {
  done: number;
  total: number;
}

export interface ClipResult {
  blob: Blob;
  width: number;
  height: number;
  seconds: number;
  hasAudio: boolean;
}

export const clipSupport = (format: ClipFormat): boolean => format === "gif" || videoExportSupport().ok;

/** The clip's size: the region's shape with its short side `short` px, its long side at most `long` px, both even. */
function clipSize(region: ShotRegion, short: number, long: number): { width: number; height: number } {
  const k = Math.min(short / Math.min(region.w, region.h), long / Math.max(region.w, region.h));
  return { width: Math.max(2, Math.round((region.w * k) / 2) * 2), height: Math.max(2, Math.round((region.h * k) / 2) * 2) };
}

/** What the clip is of: its time range, the clock and camera turn at each time, and the song's sound. */
function plan(stage: CharacterStage, kind: ClipKind, seconds: number) {
  const src = stage.clipSource;
  if (!src) return null;
  const playing = !stage.paused;
  if (src.kind === "live") {
    const perf = stage.performance!;
    // the exporter's time is the audio file's: the song's start in it plus song time
    const off = perf.song.start;
    const moving = kind === "motion" || playing;
    const len = kind === "turn" ? TURN_SECONDS : Math.min(seconds, Math.max(0.5, src.length - src.at));
    const t0 = moving ? off + src.at : 0;
    return {
      t0, t1: t0 + len,
      at: (t: number) => (moving ? Math.max(0, t - off) : src.at),
      turn: (t: number) => (kind === "turn" ? (2 * Math.PI * (t - t0)) / len : null),
      play: moving,
      audioUrl: moving ? perf.audioUrl : null,
    };
  }
  if (kind === "motion") {
    const t0 = src.start;
    return { t0, t1: t0 + src.length, at: (t: number) => t, turn: (): number | null => null, play: true, audioUrl: null };
  }
  return { t0: 0, t1: TURN_SECONDS, at: (): number | null => null, turn: (t: number): number | null => (2 * Math.PI * t) / TURN_SECONDS, play: playing, audioUrl: null };
}

/**
 * Record the clip and return it (null if there's nothing to record: no motion yet). The stage is paused meanwhile
 * (the live's sound with it) and put back as it was after.
 */
export async function recordClip(
  stage: CharacterStage,
  opts: { kind: ClipKind; format: ClipFormat; seconds: number; region: ShotRegion; signal?: AbortSignal; onProgress?: (p: ClipProgress) => void },
): Promise<ClipResult | null> {
  const p = plan(stage, opts.kind, opts.seconds);
  if (!p) return null;
  const wasPaused = stage.paused;
  stage.setPaused(true);
  stage.beginClip(p.play);
  try {
    return opts.format === "mp4" ? await recordMp4(stage, p, opts) : await recordGif(stage, p, opts);
  } finally {
    stage.endClip();
    if (!wasPaused) stage.setPaused(false);
  }
}

type Plan = NonNullable<ReturnType<typeof plan>>;
type Opts = Parameters<typeof recordClip>[1];

async function recordMp4(stage: CharacterStage, p: Plan, opts: Opts): Promise<ClipResult> {
  const { width, height } = clipSize(opts.region, 1080, 1920);
  const seconds = p.t1 - p.t0;
  const audio = !!p.audioUrl;
  const target: VideoExportStage = {
    renderer: stage.renderer,
    camera: stage.camera,
    resize: () => stage.resize(),
    getCameraSnapshot: () => ({ fov: stage.camera.fov }),
    update: (t, dt) => stage.clipFrame(p.at(t), dt ?? 0, p.turn(t), opts.region),
  };
  // under the Discord size: the size's usual bitrate, or less where the clip is long
  const bitrate = Math.min(defaultBitrate(width, height, MP4_FPS, "high"), targetVideoBitrate(SIZE_TARGET_BYTES, seconds, audio ? AUDIO_BITRATE : 0));
  const res = await exportLiveVideo(target, {
    start: p.t0,
    end: p.t1,
    width,
    height,
    fps: MP4_FPS,
    codec: "avc",
    quality: "high",
    videoBitrate: bitrate,
    audioUrl: p.audioUrl,
    includeAudio: audio,
    preroll: PREROLL_S,
    ready: (t) => {
      const at = p.at(t);
      return at === null || stage.clipReady(at);
    },
    onProgress: (q) => q.phase === "video" && opts.onProgress?.({ done: q.done, total: q.total }),
    signal: opts.signal,
  });
  if (!res.blob) throw new Error("The video came out empty");
  return { blob: res.blob, width: res.width, height: res.height, seconds, hasAudio: res.hasAudio };
}

async function recordGif(stage: CharacterStage, p: Plan, opts: Opts): Promise<ClipResult> {
  const { GIFEncoder, quantize, applyPalette } = await import("gifenc");
  const { width, height } = clipSize(opts.region, 360, 640);
  const seconds = p.t1 - p.t0;
  const total = Math.max(1, Math.round(seconds * GIF_FPS));
  const r = stage.renderer;
  const saved = { ratio: r.getPixelRatio(), size: r.getSize(new THREE.Vector2()) };
  const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  pen.canvas.width = width;
  pen.canvas.height = height;
  const gif = GIFEncoder();
  const check = () => {
    if (opts.signal?.aborted) throw opts.signal.reason ?? new DOMException("Canceled", "AbortError");
  };
  const ready = async (t: number) => {
    const at = p.at(t);
    const deadline = performance.now() + 15_000;
    while (at !== null && !stage.clipReady(at) && performance.now() < deadline) {
      check();
      await new Promise((res) => setTimeout(res, 50));
    }
  };
  try {
    r.setPixelRatio(1);
    r.setSize(width, height, false);
    const dt = 1 / GIF_FPS;
    // the cloth run up from a second before, as the MP4's preroll
    const warm = Math.round(Math.min(p.t0, PREROLL_S) * GIF_FPS);
    for (let k = warm; k >= 1; k--) {
      await ready(p.t0 - k * dt);
      stage.clipFrame(p.at(p.t0 - k * dt), k === warm ? 0 : dt, p.turn(p.t0 - k * dt), opts.region);
    }
    for (let i = 0; i < total; i++) {
      check();
      const t = p.t0 + i * dt;
      await ready(t);
      stage.clipFrame(p.at(t), i === 0 && warm === 0 ? 0 : dt, p.turn(t), opts.region);
      pen.drawImage(r.domElement, 0, 0, width, height);
      const { data } = pen.getImageData(0, 0, width, height);
      const palette = quantize(data, 256);
      gif.writeFrame(applyPalette(data, palette), width, height, { palette, delay: 1000 / GIF_FPS });
      if (i % 5 === 0 || i === total - 1) {
        opts.onProgress?.({ done: i + 1, total });
        await new Promise((res) => setTimeout(res, 0));
      }
    }
    gif.finish();
    return { blob: new Blob([gif.bytes() as BlobPart], { type: "image/gif" }), width, height, seconds, hasAudio: false };
  } finally {
    r.setPixelRatio(saved.ratio);
    r.setSize(saved.size.x, saved.size.y, false);
  }
}

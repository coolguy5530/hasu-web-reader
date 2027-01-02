import * as THREE from "three";
import type { StreamTargetChunk } from "mediabunny";
import type { ExportStage } from "./captureStage";
import { MEMBER_COLORS } from "./memberColors";
import { MAX_SUB_CUES, activeCues, type SubMode, type Subtitles } from "./subtitles";
import { drawKaraoke, loadKaraokeFonts } from "./karaokeCanvas";
import { preloadMemberSymbols } from "./memberSymbols";
import { lastKaraokeMode, type KaraokeFile, type KaraokeMode } from "./karaoke";
import { activeMix, allMixText, type MixMode } from "./mix";
import { drawMix, loadMixFonts } from "./mixCanvas";
import { MIX_DATA } from "./mixData";

export type VideoCodecId = "avc" | "hevc" | "av1";
export type ExportQuality = "ultra" | "high" | "balanced";

export interface CodecOption {
  id: VideoCodecId;
  label: string;
}

const VIDEO_CODECS: CodecOption[] = [
  { id: "avc", label: "H.264" },
  { id: "hevc", label: "HEVC" },
  { id: "av1", label: "AV1" },
];

const QUALITY_MULT: Record<ExportQuality, number> = {
  balanced: 0.7,
  high: 1.0,
  ultra: 1.45,
};

const AUDIO_RATE = 48_000;
export const AUDIO_BITRATE = 192_000;

/** The size the dialog's "Under 20 MB (Discord)" option keeps an export under, so it posts without re-encoding.
 *  Discord's upload limit, 20 MB as of 2026-12-19 (it was 10 MB). Decimal MB, under 20 MiB too. */
export const SIZE_TARGET_MB = 20;
export const SIZE_TARGET_BYTES = SIZE_TARGET_MB * 1e6;
// share of the target the encoder is asked for: its one-pass rate control overshoots (docs/asset-server.md,
// "Local capture & offline MP4 export")
const SIZE_TARGET_MARGIN = 0.9;
// the MP4's moov, sample tables and chunk headers
const MP4_OVERHEAD_BYTES = 64_000;

/** The video bitrate that keeps `seconds` of video (plus `audioBitrate` of audio) under `bytes`. */
export function targetVideoBitrate(bytes: number, seconds: number, audioBitrate: number): number {
  if (seconds <= 0) return 0;
  const bits = (bytes * SIZE_TARGET_MARGIN - MP4_OVERHEAD_BYTES) * 8 - audioBitrate * seconds;
  return Math.max(0, Math.floor(bits / seconds / 1e4) * 1e4);
}

export function videoExportSupport(): { ok: boolean; missing: string[] } {
  const required = ["VideoEncoder", "VideoFrame", "AudioEncoder", "AudioData", "OfflineAudioContext"] as const;
  const missing = required.filter((name) => typeof (globalThis as Record<string, unknown>)[name] !== "function");
  return { ok: missing.length === 0, missing: [...missing] };
}

export function defaultBitrate(width: number, height: number, fps: number, quality: ExportQuality = "high"): number {
  const base = width * height * Math.min(fps, 30) * 0.2 * Math.sqrt(Math.max(1, fps / 30));
  return Math.max(1_000_000, Math.round((base * QUALITY_MULT[quality]) / 1e5) * 1e5);
}

export async function supportedVideoCodecs(width: number, height: number, fps: number, quality: ExportQuality = "high"): Promise<CodecOption[]> {
  if (!videoExportSupport().ok) return [];
  const { canEncodeVideo } = await import("mediabunny");
  const bitrate = defaultBitrate(width, height, fps, quality);
  const out: CodecOption[] = [];
  for (const c of VIDEO_CODECS) {
    try {
      if (await canEncodeVideo(c.id, { width: width & ~1, height: height & ~1, bitrate })) out.push(c);
    } catch {}
  }
  return out;
}

const yieldChannel = typeof MessageChannel !== "undefined" ? new MessageChannel() : null;
const yieldQueue: (() => void)[] = [];
if (yieldChannel) yieldChannel.port1.onmessage = () => yieldQueue.shift()?.();
const yieldTask = () =>
  yieldChannel
    ? new Promise<void>((r) => {
        yieldQueue.push(r);
        yieldChannel.port2.postMessage(0);
      })
    : new Promise<void>((r) => setTimeout(r, 0));

/** Range-fetch and decode only `[start, end)` via mediabunny + WebCodecs AudioDecoder. */
async function decodeAudioSliceRange(
  mb: typeof import("mediabunny"),
  audioUrl: string,
  start: number,
  end: number,
  signal?: AbortSignal,
): Promise<AudioBuffer> {
  const source = new mb.UrlSource(audioUrl, {
    maxCacheSize: 8 * 1024 * 1024,
    getRetryDelay: (attempts) => (attempts < 2 ? 0.5 : null),
  });
  const input = new mb.Input({
    formats: mb.ALL_FORMATS,
    source,
  });
  const onAbort = () => input.dispose();
  if (signal?.aborted) {
    input.dispose();
    throw signal.reason ?? new DOMException("Canceled", "AbortError");
  }
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error("No audio track found");
    if (!(await track.canDecode())) throw new Error("Audio track codec is not decodable via WebCodecs");

    const duration = Math.max(0.05, end - start);
    const frameCount = Math.max(1, Math.round(duration * AUDIO_RATE));
    const offline = new OfflineAudioContext(2, frameCount, AUDIO_RATE);
    const sink = new mb.AudioBufferSink(track);

    // Start slightly early so the packet overlapping `start` is included, then trim sample-accurately
    for await (const wrapped of sink.buffers(Math.max(0, start - 0.1), end + 0.05)) {
      if (signal?.aborted) throw signal.reason ?? new DOMException("Canceled", "AbortError");
      const buf = wrapped.buffer;
      const relStart = wrapped.timestamp - start;
      const relEnd = relStart + buf.duration;
      if (relEnd <= 0 || relStart >= duration) continue;
      const src = offline.createBufferSource();
      src.buffer = buf;
      src.connect(offline.destination);
      if (relStart < 0) {
        const offset = -relStart;
        src.start(0, offset, Math.min(duration, buf.duration - offset));
      } else {
        src.start(relStart, 0, Math.min(duration - relStart, buf.duration));
      }
    }
    if (signal?.aborted) throw signal.reason ?? new DOMException("Canceled", "AbortError");
    return await offline.startRendering();
  } catch (e) {
    if (signal?.aborted || e instanceof mb.InputDisposedError) {
      throw signal?.reason ?? new DOMException("Canceled", "AbortError");
    }
    throw e;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    input.dispose();
  }
}

/** Fallback: fetch full `audioUrl` and decode with Web Audio if range-based decoding fails. */
async function decodeAudioSliceFull(audioUrl: string, start: number, end: number, signal?: AbortSignal): Promise<AudioBuffer> {
  const res = await fetch(audioUrl, { signal });
  if (!res.ok) throw new Error(`audio fetch HTTP ${res.status}`);
  const arr = await res.arrayBuffer();
  if (signal?.aborted) throw new DOMException("Canceled", "AbortError");
  const decodeCtx = new OfflineAudioContext(2, 1, AUDIO_RATE);
  const decoded = await decodeCtx.decodeAudioData(arr);
  if (signal?.aborted) throw new DOMException("Canceled", "AbortError");
  const duration = Math.max(0.05, end - start);
  const frameCount = Math.max(1, Math.round(duration * AUDIO_RATE));
  const offline = new OfflineAudioContext(2, frameCount, AUDIO_RATE);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  if (start < decoded.duration) {
    src.start(0, Math.max(0, start), Math.min(duration, decoded.duration - Math.max(0, start)));
  }
  return offline.startRendering();
}

/** Extract the exact stereo `[start, end)` audio slice at 48 kHz, preferring HTTP Range decoding. */
async function decodeAudioSlice(
  mb: typeof import("mediabunny"),
  audioUrl: string,
  start: number,
  end: number,
  signal?: AbortSignal,
): Promise<AudioBuffer> {
  try {
    return await decodeAudioSliceRange(mb, audioUrl, start, end, signal);
  } catch (e) {
    if (signal?.aborted || (e as { name?: string })?.name === "AbortError") throw e;
    console.warn("[live] range audio decode failed, falling back to full fetch:", e);
    return decodeAudioSliceFull(audioUrl, start, end, signal);
  }
}

/** Draws the subtitles at `t`; returns the top of the topmost box (null when nothing is drawn), so the lyrics
 *  can sit above it. */
function drawSubtitles(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  subs: Subtitles,
  mode: SubMode,
  t: number,
): number | null {
  if (mode === "off") return null;
  const cues = activeCues(subs.cues, t, MAX_SUB_CUES, subs.maxDur);
  if (cues.length === 0) return null;

  const baseSize = Math.round(Math.min(width, height) * 0.038);
  const fontFamily = getComputedStyle(document.body).fontFamily || "sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin = "round";

  const rows: { text: string; size: number; color: string }[] = [];
  for (const c of cues) {
    const color = c.c !== null ? (MEMBER_COLORS[c.c] ?? "#ffffff") : "#ffffff";
    if (mode !== "ja" && c.en) rows.push({ text: c.en, size: baseSize, color });
    if (mode !== "en" && c.ja) rows.push({ text: c.ja, size: mode === "both" ? Math.round(baseSize * 0.8) : baseSize, color: mode === "both" ? "#f1f5f9" : color });
  }
  if (rows.length === 0) return null;

  // the last line's baseline at 94% of the height, counting the lines a "\n" adds
  const lines = rows.flatMap((row) => row.text.split("\n").map(() => row.size * 1.3));
  let y = height * 0.94 - (lines.reduce((sum, h) => sum + h, 0) - lines[lines.length - 1]);
  const top = y - rows[0].size * 0.92;
  for (const row of rows) {
    for (const line of row.text.split("\n")) {
      // Medium, as the subtitles on the page (docs/ui.md "Type")
      ctx.font = `500 ${row.size}px ${fontFamily}`;
      const measured = ctx.measureText(line).width;
      const fit = Math.min(1, (width * 0.9) / Math.max(1, measured));
      ctx.save();
      ctx.translate(width / 2, y);
      ctx.scale(fit, fit);
      const padX = row.size * 0.35;
      const padY = row.size * 0.2;
      ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
      ctx.beginPath();
      ctx.roundRect(-measured / 2 - padX, -row.size + padY * 0.4, measured + padX * 2, row.size * 1.25, row.size * 0.2);
      ctx.fill();
      ctx.fillStyle = row.color;
      ctx.fillText(line, 0, 0);
      ctx.restore();
      y += row.size * 1.3;
    }
  }
  return top;
}

export interface VideoExportProgress {
  phase: "audio" | "warmup" | "video" | "flush";
  done: number;
  total: number;
  fps?: number;
  bytes?: number;
}

export interface VideoExportOptions {
  start: number;
  end: number;
  width: number;
  height: number;
  fps: number;
  codec: VideoCodecId;
  quality: ExportQuality;
  /** overrides `quality`'s bitrate (a size target) */
  videoBitrate?: number;
  audioUrl?: string | null;
  includeAudio: boolean;
  subs?: Subtitles | null;
  subMode?: SubMode;
  karaoke?: KaraokeFile | null;
  karaokeMode?: KaraokeMode;
  mixMode?: MixMode;
  preroll?: number;
  ready: (t: number) => boolean;
  previewCanvas?: HTMLCanvasElement | (() => HTMLCanvasElement | null) | null;
  fileHandle?: FileSystemFileHandle | null;
  onProgress?: (p: VideoExportProgress) => void;
  signal?: AbortSignal;
}

export interface VideoExportResult {
  blob: Blob | null;
  streamed: boolean;
  width: number;
  height: number;
  fps: number;
  frames: number;
  hasAudio: boolean;
  audioError?: string;
  totalMs: number;
}

/**
 * What exportLiveVideo draws from: the live viewer's stage (ExportStage), or the character viewer's clip recorder
 * (recordClip.ts): only what it uses of either.
 */
export type VideoExportStage = Pick<ExportStage, "renderer" | "camera" | "update" | "resize" | "offline"> & { getCameraSnapshot(): { fov: number } };

export async function exportLiveVideo(stage: VideoExportStage, opts: VideoExportOptions): Promise<VideoExportResult> {
  // the player character runs on wall-clock time, not stage time: it would race or crawl in a render
  stage.offline = true;
  try {
    return await render(stage, opts);
  } finally {
    stage.offline = false;
  }
}

async function render(stage: VideoExportStage, opts: VideoExportOptions): Promise<VideoExportResult> {
  const support = videoExportSupport();
  if (!support.ok) throw new Error(`This browser lacks ${support.missing.join(", ")}`);

  const fps = Math.max(1, Math.round(opts.fps));
  const width = Math.max(2, opts.width & ~1);
  const height = Math.max(2, opts.height & ~1);
  const start = Math.max(0, opts.start);
  const end = Math.max(start + 1 / fps, opts.end);
  const total = Math.max(1, Math.round((end - start) * fps));
  const bitrate = opts.videoBitrate ?? defaultBitrate(width, height, fps, opts.quality);
  const tStart = performance.now();

  const checkAbort = () => {
    if (opts.signal?.aborted) throw opts.signal.reason ?? new DOMException("Canceled", "AbortError");
  };

  const mb = await import("mediabunny");
  if (!(await mb.canEncodeVideo(opts.codec, { width, height, bitrate }))) {
    throw new Error(`${opts.codec.toUpperCase()} at ${width}×${height} ${fps} fps is not supported in this browser`);
  }

  // Decode audio slice up front (so an audio failure or abort doesn't waste a full GPU render)
  let audioBuffer: AudioBuffer | null = null;
  let audioCodec: "aac" | "opus" | null = null;
  let audioError: string | undefined;
  if (opts.includeAudio && opts.audioUrl) {
    opts.onProgress?.({ phase: "audio", done: 0, total });
    try {
      for (const candidate of ["aac", "opus"] as const) {
        if (await mb.canEncodeAudio(candidate, { bitrate: AUDIO_BITRATE, numberOfChannels: 2, sampleRate: AUDIO_RATE })) {
          audioCodec = candidate;
          break;
        }
      }
      if (audioCodec) {
        audioBuffer = await decodeAudioSlice(mb, opts.audioUrl, start, end, opts.signal);
      } else {
        audioError = "No WebCodecs audio encoder available (exported video only)";
      }
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") throw e;
      audioError = `Audio decode failed (${e instanceof Error ? e.message : String(e)}); exported video only`;
    }
    checkAbort();
  }

  const { renderer, camera } = stage;
  const glCanvas = renderer.domElement;
  const saved = {
    dpr: renderer.getPixelRatio(),
    size: renderer.getSize(new THREE.Vector2()),
    aspect: camera.aspect,
    cam: stage.getCameraSnapshot(),
  };

  let fileWriter: WritableStreamDefaultWriter<FileSystemWriteChunkType> | null = null;
  let output: InstanceType<typeof mb.Output> | null = null;

  try {
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();

    const bufSize = renderer.getDrawingBufferSize(new THREE.Vector2());
    if (bufSize.x !== width || bufSize.y !== height) {
      throw new Error(`GPU allows at most ${bufSize.x}×${bufSize.y} here`);
    }

    const burnSubs = !!(opts.subs && opts.subMode && opts.subMode !== "off");
    const burnKaraoke = !!(opts.karaoke && opts.karaokeMode && opts.karaokeMode !== "off");
    if (burnKaraoke && opts.karaoke && opts.karaokeMode && opts.karaokeMode !== "off") {
      const cids = opts.karaoke.songs.flatMap((s) => s.lines.flatMap((l) => l.c));
      // the karaoke's faces too: frames burned in a fallback can't be redrawn (kana: every slice the lyrics touch)
      const text =
        opts.karaokeMode === "kana"
          ? opts.karaoke.songs
              .flatMap((s) => s.lines.flatMap((l) => l.runs.map((r) => r.k + (r.m ?? []).map((m) => m.y ?? "").join(""))))
              .join("")
          : undefined;
      await Promise.all([preloadMemberSymbols(cids), loadKaraokeFonts(opts.karaokeMode, text)]);
    }
    const burnMix = !!(opts.karaoke && opts.mixMode && opts.mixMode !== "off");
    // the calls' face first too, with every glyph they use: frames burned in a fallback can't be redrawn
    if (burnMix) await loadMixFonts(allMixText(MIX_DATA));
    const burnLyrics = burnKaraoke && !!opts.karaokeMode && opts.karaokeMode !== "off";
    const mixScript = burnLyrics ? (opts.karaokeMode as Exclude<KaraokeMode, "off">) : lastKaraokeMode();
    const compose = document.createElement("canvas");
    compose.width = width;
    compose.height = height;
    const composeCtx = compose.getContext("2d", { alpha: false })!;
    const getPreview = () => (typeof opts.previewCanvas === "function" ? opts.previewCanvas() : opts.previewCanvas ?? null);

    let target: InstanceType<typeof mb.BufferTarget> | InstanceType<typeof mb.StreamTarget>;
    if (opts.fileHandle) {
      // mediabunny locks the stream it's given and closes it (which saves the file) on finalize and on cancel
      // alike, so it gets a pass-through: we close the file after a finished export and abort it (nothing partial
      // is saved) after a failed or canceled one
      const writer = (await opts.fileHandle.createWritable()).getWriter();
      fileWriter = writer;
      target = new mb.StreamTarget(new WritableStream<StreamTargetChunk>({ write: (chunk) => writer.write(chunk) }), {
        chunked: true,
      });
    } else {
      target = new mb.BufferTarget();
    }

    output = new mb.Output({
      format: new mb.Mp4OutputFormat({ fastStart: opts.fileHandle ? false : "in-memory" }),
      target,
    });

    const videoSource = new mb.CanvasSource(compose, {
      codec: opts.codec,
      bitrate,
      keyFrameInterval: 2,
    });
    output.addVideoTrack(videoSource, { frameRate: fps });

    let audioSource: InstanceType<typeof mb.AudioBufferSource> | null = null;
    if (audioBuffer && audioCodec) {
      audioSource = new mb.AudioBufferSource({ codec: audioCodec, bitrate: AUDIO_BITRATE });
      output.addAudioTrack(audioSource);
    }

    await output.start();

    // Helper: wait briefly for chunks/models at t so frames aren't missing motion or costumes
    const ensureReady = async (t: number) => {
      if (opts.ready(t)) return;
      const deadline = performance.now() + 15_000;
      while (!opts.ready(t) && performance.now() < deadline) {
        checkAbort();
        await new Promise((r) => setTimeout(r, 50));
      }
    };

    // Preroll cloth physics and smoothing cameras before frame 0
    const prerollSec = Math.min(start, opts.preroll ?? 1.0);
    const warmFrames = Math.round(prerollSec * fps);
    if (warmFrames > 0) {
      opts.onProgress?.({ phase: "warmup", done: 0, total });
      const t0 = start - warmFrames / fps;
      await ensureReady(t0);
      stage.update(t0, 0);
      for (let k = warmFrames - 1; k >= 1; k--) {
        checkAbort();
        const tk = start - k / fps;
        await ensureReady(tk);
        stage.update(tk, 1 / fps);
        if (k % 15 === 0) await yieldTask();
      }
    }

    // Main offline render & encode loop
    const renderT0 = performance.now();
    let lastReport = 0;
    const frameDur = 1 / fps;

    for (let i = 0; i < total; i++) {
      checkAbort();
      const t = start + i * frameDur;
      await ensureReady(t);
      stage.update(t, i === 0 && warmFrames === 0 ? 0 : frameDur);

      composeCtx.drawImage(glCanvas, 0, 0, width, height);
      const subTop = burnSubs && opts.subs && opts.subMode ? drawSubtitles(composeCtx, width, height, opts.subs, opts.subMode, t) : null;
      // above a subtitle box, as on screen: the lyrics' baseline 3% of the height over the box (lift counts
      // from their own bottom margin, 4.2% of the height); the calls row sits on top of the lyrics
      const lift = subTop === null ? 0 : Math.max(0, Math.round(height - subTop - height * 0.042 + height * 0.03));
      if (burnKaraoke && opts.karaoke && opts.karaokeMode) {
        drawKaraoke(composeCtx, width, height, opts.karaoke, opts.karaokeMode, t, { lift, maxFontSize: Infinity });
      }
      if (burnMix && opts.karaoke && opts.mixMode) {
        const d = activeMix(MIX_DATA, opts.karaoke, t, opts.mixMode);
        drawMix(composeCtx, width, height, d, mixScript, t, { lyrics: burnLyrics, lift, maxFontSize: Infinity });
      }
      if (i % 4 === 0 || i === total - 1) {
        const prev = getPreview();
        const prevCtx = prev?.getContext("2d");
        if (prev && prevCtx) prevCtx.drawImage(compose, 0, 0, prev.width, prev.height);
      }

      await videoSource.add(i * frameDur, frameDur);

      const now = performance.now();
      if (now - lastReport > 180 || i === total - 1) {
        lastReport = now;
        opts.onProgress?.({
          phase: "video",
          done: i + 1,
          total,
          fps: (i + 1) / Math.max(0.001, (now - renderT0) / 1000),
        });
      }
      await yieldTask();
    }

    // Encode audio buffer and finalize MP4 container
    opts.onProgress?.({ phase: "flush", done: total, total });
    if (audioSource && audioBuffer) {
      await audioSource.add(audioBuffer);
    }
    await output.finalize();
    output = null;

    if (fileWriter) {
      await fileWriter.close();
      fileWriter = null;
      return {
        blob: null,
        streamed: true,
        width,
        height,
        fps,
        frames: total,
        hasAudio: !!audioBuffer,
        audioError,
        totalMs: performance.now() - tStart,
      };
    }

    const buf = (target as InstanceType<typeof mb.BufferTarget>).buffer;
    const blob = buf ? new Blob([buf], { type: "video/mp4" }) : null;
    return {
      blob,
      streamed: false,
      width,
      height,
      fps,
      frames: total,
      hasAudio: !!audioBuffer,
      audioError,
      totalMs: performance.now() - tStart,
    };
  } catch (e) {
    // the file first, so mediabunny's queued chunks fail at once instead of being written out and then discarded
    if (fileWriter) await fileWriter.abort().catch(() => {});
    if (output) await output.cancel().catch(() => {});
    throw e;
  } finally {
    renderer.setPixelRatio(saved.dpr);
    renderer.setSize(saved.size.x, saved.size.y, false);
    camera.aspect = saved.aspect;
    camera.fov = saved.cam.fov;
    camera.updateProjectionMatrix();
    stage.resize();
  }
}

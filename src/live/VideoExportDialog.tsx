import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Film, X } from "lucide-react";
import type { ExportStage } from "./captureStage";
import { fmtSec , parseTimeInput } from "./format";
import { downloadBlob } from "./screenshot";
import { lastSubMode, type SubMode, type Subtitles } from "./subtitles";
import { lastKaraokeMode, type KaraokeFile, type KaraokeMode } from "./karaoke";
import type { MixMode } from "./mix";
import {
  AUDIO_BITRATE,
  SIZE_TARGET_BYTES,
  SIZE_TARGET_MB,
  defaultBitrate,
  exportLiveVideo,
  supportedVideoCodecs,
  targetVideoBitrate,
  videoExportSupport,
  type CodecOption,
  type ExportQuality,
  type VideoCodecId,
  type VideoExportProgress,
} from "./videoExport";

const LANDSCAPE_SIZES: [number, number, string][] = [
  [1280, 720, "720p"],
  [1920, 1080, "1080p"],
  [2560, 1440, "1440p"],
  [3840, 2160, "4K"],
];

const FRAME_RATES = [30, 60, 120];

const STREAM_ABOVE_BYTES = 400e6;
const IN_MEMORY_LIMIT_BYTES = 1.5e9;

// Under the size target, as shares of a size's High bitrate: below FLOOR_SHARE the encoder won't go that low (its
// files came out up to 63% over) and the range is too long for that size; below SOFT_SHARE it looks soft. Either
// way a smaller size or frame rate is suggested (docs/asset-server.md, "Local capture & offline MP4 export").
const FLOOR_SHARE = 0.28;
const SOFT_SHARE = 0.35;

function formatTimeInput(sec: number): string {
  const s = Math.max(0, Math.round(sec * 10) / 10);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const remStr = Number.isInteger(rem) ? String(rem).padStart(2, "0") : rem.toFixed(1).padStart(4, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${remStr}` : `${m}:${remStr}`;
}

export default function VideoExportDialog({
  open,
  onClose,
  stage,
  portrait,
  phone,
  duration,
  currentTime,
  loopA,
  loopB,
  currentSong,
  audioUrl,
  subs,
  subMode,
  karaoke,
  karaokeMode,
  mixMode,
  fileName,
  ready,
  onBeginExport,
  onEndExport,
  onStatus,
  myCamera = null,
}: {
  open: boolean;
  onClose: () => void;
  stage: ExportStage | null;
  portrait: boolean;
  phone: boolean;
  duration: number;
  currentTime: number;
  loopA: number | null;
  loopB: number | null;
  currentSong: { start: number; end: number; label: string } | null;
  audioUrl: string | null;
  /** My camera is the view: the span of its clips (the render films through them). */
  myCamera?: { start: number; end: number } | null;
  subs: Subtitles | null;
  subMode: SubMode;
  karaoke?: KaraokeFile | null;
  karaokeMode?: KaraokeMode;
  mixMode?: MixMode;
  fileName: (from: number, to: number) => string;
  ready: (t: number) => boolean;
  onBeginExport: () => void;
  onEndExport: (restoreTime: number) => void;
  onStatus: (msg: string, isError?: boolean) => void;
}) {
  const sizes = useMemo(() => {
    const base = phone ? LANDSCAPE_SIZES.slice(0, 2) : LANDSCAPE_SIZES;
    return portrait ? base.map(([w, h, label]): [number, number, string] => [h, w, label]) : base;
  }, [portrait, phone]);

  const [sizeIdx, setSizeIdx] = useState(1);
  const [fps, setFps] = useState(60);
  const [quality, setQuality] = useState<ExportQuality>("high");
  const [codecs, setCodecs] = useState<CodecOption[]>([]);
  const [codec, setCodec] = useState<VideoCodecId>("avc");
  const [probeState, setProbeState] = useState<"loading" | "ready" | "error">("loading");
  const [probeRetry, setProbeRetry] = useState(0);
  const [startText, setStartText] = useState("0:00");
  const [endText, setEndText] = useState("0:15");
  const [includeAudio, setIncludeAudio] = useState(true);
  const [fitTarget, setFitTarget] = useState(false);
  const [burnSubs, setBurnSubs] = useState(false);
  const [burnKaraoke, setBurnKaraoke] = useState(false);
  const [burnMix, setBurnMix] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<VideoExportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const support = useMemo(() => videoExportSupport(), []);

  // Initialize sensible default range when dialog opens
  useEffect(() => {
    if (!open) return;
    setError(null);
    setProgress(null);
    setBurnSubs(!!subs && subMode !== "off");
    setBurnKaraoke(!!karaoke && !!karaokeMode && karaokeMode !== "off");
    setBurnMix(!!karaoke && !!mixMode && mixMode !== "off");
    const maxEnd = duration > 0 ? duration : currentTime + 15;
    if (loopA !== null && loopB !== null && loopB > loopA) {
      setStartText(formatTimeInput(loopA));
      setEndText(formatTimeInput(loopB));
    } else if (currentSong && currentSong.end > currentSong.start) {
      setStartText(formatTimeInput(currentSong.start));
      setEndText(formatTimeInput(currentSong.end));
    } else {
      const s = Math.max(0, currentTime);
      setStartText(formatTimeInput(s));
      setEndText(formatTimeInput(Math.min(maxEnd, s + 15)));
    }
  }, [open, loopA, loopB, currentSong, currentTime, duration, subs, subMode, karaoke, karaokeMode, mixMode]);

  const [width, height] = sizes[Math.min(sizeIdx, sizes.length - 1)];

  // Probe WebCodecs support whenever dimensions/fps/quality change
  useEffect(() => {
    if (!open || !support.ok) return;
    let cancelled = false;
    setProbeState("loading");
    supportedVideoCodecs(width, height, fps, quality)
      .then((list) => {
        if (cancelled) return;
        setCodecs(list);
        setProbeState("ready");
        if (list.length > 0 && !list.some((c) => c.id === codec)) setCodec(list[0].id);
      })
      .catch(() => {
        if (cancelled) return;
        setCodecs([]);
        setProbeState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [open, support.ok, width, height, fps, quality, codec, probeRetry]);

  // Esc closes dialog (or aborts if not running)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (running) abortRef.current?.abort();
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, running, onClose]);

  if (!open) return null;

  const startSec = parseTimeInput(startText);
  const endSec = parseTimeInput(endText);
  const seconds = Number.isFinite(startSec) && Number.isFinite(endSec) ? endSec - startSec : 0;
  const audioBitrate = includeAudio && audioUrl ? AUDIO_BITRATE : 0;
  const fitBitrate = targetVideoBitrate(SIZE_TARGET_BYTES, seconds, audioBitrate);
  const videoBitrate = fitTarget
    ? Math.min(fitBitrate, defaultBitrate(width, height, fps, quality))
    : defaultBitrate(width, height, fps, quality);
  const estBytes = seconds > 0 ? ((videoBitrate + audioBitrate) * seconds) / 8 : 0;
  const canStreamFile = typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === "function";
  const tooLarge = estBytes > IN_MEMORY_LIMIT_BYTES && !canStreamFile;
  // the size target at a size and frame rate: whether the encoder can go that low, and whether it looks sharp there
  const fitFloorAt = (w: number, h: number, f: number) => seconds > 0 && fitBitrate >= FLOOR_SHARE * defaultBitrate(w, h, f);
  const fitsAt = (w: number, h: number, f: number) =>
    fitBitrate >= (fitTarget ? SOFT_SHARE * defaultBitrate(w, h, f) : defaultBitrate(w, h, f, quality));
  const smallerSizes = sizes
    .flatMap(([w, h, label], idx) => FRAME_RATES.map((f) => ({ w, h, f, label, idx })))
    .filter((c) => c.w * c.h <= width * height && c.f <= fps && !(c.w === width && c.f === fps))
    .sort((a, b) => defaultBitrate(b.w, b.h, b.f) - defaultBitrate(a.w, a.h, a.f));
  const reachable = fitFloorAt(width, height, fps) || smallerSizes.some((c) => fitFloorAt(c.w, c.h, c.f));
  const tooLong = fitTarget && seconds > 0 && !fitFloorAt(width, height, fps);
  const fitHint = reachable && !fitsAt(width, height, fps);
  // the largest smaller size and frame rate that fits, else the largest the encoder can go that low at
  const smaller = fitHint
    ? (smallerSizes.find((c) => fitsAt(c.w, c.h, c.f)) ?? smallerSizes.find((c) => fitFloorAt(c.w, c.h, c.f)))
    : undefined;
  const canStart = support.ok && !!stage && codecs.length > 0 && seconds > 0 && !tooLarge && !tooLong && !running;

  const startExport = async () => {
    if (!canStart || !stage) return;
    setError(null);
    const outName = `${fileName(startSec, endSec)}-${width}x${height}-${fps}fps.mp4`;
    let fileHandle: FileSystemFileHandle | null = null;
    if (estBytes > STREAM_ABOVE_BYTES && canStreamFile) {
      try {
        const picker = (window as unknown as {
          showSaveFilePicker: (opts: unknown) => Promise<FileSystemFileHandle>;
        }).showSaveFilePicker;
        fileHandle = await picker({
          suggestedName: outName,
          types: [{ description: "MP4 video", accept: { "video/mp4": [".mp4"] } }],
        });
      } catch (e) {
        if ((e as { name?: string })?.name === "AbortError") return;
      }
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    onBeginExport();
    try {
      const res = await exportLiveVideo(stage, {
        start: startSec,
        end: endSec,
        width,
        height,
        fps,
        codec,
        quality,
        videoBitrate,
        audioUrl,
        includeAudio,
        subs,
        // subtitles off on screen: the language they come back in
        subMode: burnSubs ? (subMode !== "off" ? subMode : lastSubMode()) : "off",
        karaoke,
        karaokeMode: burnKaraoke ? (karaokeMode && karaokeMode !== "off" ? karaokeMode : lastKaraokeMode()) : "off",
        // calls off on screen: calls and MIX both
        mixMode: burnMix ? (mixMode && mixMode !== "off" ? mixMode : "mix") : "off",
        ready,
        previewCanvas: () => previewRef.current,
        fileHandle,
        onProgress: setProgress,
        signal: controller.signal,
      });
      if (res.blob) downloadBlob(res.blob, outName);
      const mb = res.blob ? ` (${(res.blob.size / 1e6).toFixed(1)} MB)` : "";
      // an encoder that overshoots more than the margin allows (measured on one Mac's)
      const over = fitTarget && res.blob && res.blob.size > SIZE_TARGET_BYTES;
      const note = res.audioError ? ` — ${res.audioError}` : over ? ` — over ${SIZE_TARGET_MB} MB, try a smaller size` : "";
      onStatus(`Exported ${res.width}×${res.height} ${res.fps} fps MP4${mb}${note}`, !!over);
      onClose();
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") {
        setError("Export canceled.");
      } else {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      abortRef.current = null;
      setRunning(false);
      onEndExport(currentTime);
    }
  };

  const progressRatio = progress && progress.total > 0 ? Math.min(1, progress.done / progress.total) : 0;
  const statusLine = !progress
    ? ""
    : progress.phase === "audio"
      ? "Decoding audio…"
      : progress.phase === "warmup"
        ? "Warming up camera and cloth…"
        : progress.phase === "flush"
          ? "Finalizing MP4…"
          : `Frame ${progress.done} / ${progress.total}${progress.fps ? ` · ${progress.fps.toFixed(1)} fps` : ""}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Export video"
      onClick={(e) => {
        if (e.target === e.currentTarget && !running) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 p-4 text-xs text-slate-200 shadow-2xl">
        <div className="mb-3 flex items-center gap-2">
          <Film size={15} className="text-action" />
          <h3 className="mr-auto text-sm font-medium text-white">Export video (MP4)</h3>
          <button
            type="button"
            onClick={() => (running ? abortRef.current?.abort() : onClose())}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        {!support.ok ? (
          <p className="rounded bg-rose-950/60 p-3 text-rose-200">
            Offline MP4 export requires WebCodecs (Chrome, Edge, or Safari 16.4+). Missing: {support.missing.join(", ")}.
          </p>
        ) : !running ? (
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="block text-slate-400">Size</span>
                <select
                  value={Math.min(sizeIdx, sizes.length - 1)}
                  onChange={(e) => setSizeIdx(Number(e.target.value))}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-200"
                >
                  {sizes.map(([w, h, lbl], i) => (
                    <option key={lbl} value={i}>
                      {lbl} ({w}×{h})
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="block text-slate-400">Frame rate</span>
                <select
                  value={fps}
                  onChange={(e) => setFps(Number(e.target.value))}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-200"
                >
                  {FRAME_RATES.map((f) => (
                    <option key={f} value={f}>
                      {f} fps
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="block text-slate-400">Quality</span>
                <select
                  value={quality}
                  onChange={(e) => setQuality(e.target.value as ExportQuality)}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-200"
                >
                  <option value="ultra">Ultra</option>
                  <option value="high">High</option>
                  <option value="balanced">Balanced</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="block text-slate-400">Codec</span>
                <select
                  value={codec}
                  onChange={(e) => setCodec(e.target.value as VideoCodecId)}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-slate-200"
                >
                  {codecs.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="block text-slate-400">From</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={startText}
                  onChange={(e) => setStartText(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-slate-200"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-slate-400">To</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={endText}
                  onChange={(e) => setEndText(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-slate-200"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {loopA !== null && loopB !== null && loopB > loopA && (
                <button
                  type="button"
                  onClick={() => {
                    setStartText(formatTimeInput(loopA));
                    setEndText(formatTimeInput(loopB));
                  }}
                  className="rounded bg-emerald-900/50 px-2 py-1 text-[11px] text-emerald-200 ring-1 ring-emerald-700/60 hover:bg-emerald-800/60"
                >
                  A–B loop ({fmtSec(loopB - loopA)})
                </button>
              )}
              {currentSong && (
                <button
                  type="button"
                  onClick={() => {
                    setStartText(formatTimeInput(currentSong.start));
                    setEndText(formatTimeInput(currentSong.end));
                  }}
                  className="rounded bg-action/15 px-2 py-1 text-[11px] text-action ring-1 ring-action/40 hover:bg-action/25"
                >
                  Current song · {currentSong.label}
                </button>
              )}
              {myCamera && (
                <button
                  type="button"
                  onClick={() => {
                    setStartText(formatTimeInput(myCamera.start));
                    setEndText(formatTimeInput(myCamera.end));
                  }}
                  className="rounded bg-action/15 px-2 py-1 text-[11px] text-action ring-1 ring-action/40 hover:bg-action/25"
                >
                  My camera · {fmtSec(myCamera.end - myCamera.start)}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const s = Math.max(0, currentTime);
                  setStartText(formatTimeInput(s));
                  setEndText(formatTimeInput(Math.min(duration || s + 15, s + 15)));
                }}
                className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
              >
                15 s from here
              </button>
            </div>

            <div className="flex flex-wrap gap-4 pt-1">
              {audioUrl && (
                <label className="flex cursor-pointer items-center gap-1.5 text-slate-300">
                  <input
                    type="checkbox"
                    checked={includeAudio}
                    onChange={(e) => setIncludeAudio(e.target.checked)}
                    className="game-check"
                  />
                  Include audio
                </label>
              )}
              {subs && (
                <label className="flex cursor-pointer items-center gap-1.5 text-slate-300">
                  <input
                    type="checkbox"
                    checked={burnSubs}
                    onChange={(e) => setBurnSubs(e.target.checked)}
                    className="game-check"
                  />
                  Burn subtitles
                </label>
              )}
              {karaoke && (
                <label className="flex cursor-pointer items-center gap-1.5 text-slate-300">
                  <input
                    type="checkbox"
                    checked={burnKaraoke}
                    onChange={(e) => setBurnKaraoke(e.target.checked)}
                    className="game-check"
                  />
                  Burn lyrics
                </label>
              )}
              {karaoke && (
                <label className="flex cursor-pointer items-center gap-1.5 text-slate-300">
                  <input
                    type="checkbox"
                    checked={burnMix}
                    onChange={(e) => setBurnMix(e.target.checked)}
                    className="game-check"
                  />
                  Burn calls
                </label>
              )}
              <label className="flex cursor-pointer items-center gap-1.5 text-slate-300">
                <input
                  type="checkbox"
                  checked={fitTarget}
                  onChange={(e) => setFitTarget(e.target.checked)}
                  className="game-check"
                />
                Under {SIZE_TARGET_MB} MB (Discord)
              </label>
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>
                {probeState === "loading"
                  ? "Checking available video encoders…"
                  : probeState === "error"
                    ? "Could not load the video exporter. Reload the page or retry."
                    : codecs.length === 0
                      ? "No hardware/software encoder available for this resolution and frame rate."
                      : tooLarge
                        ? "Too large to buffer in memory in this browser. Pick a shorter range or smaller size."
                        : seconds <= 0
                          ? "End time must be after start time."
                          : tooLong
                            ? smaller
                              ? `Too long for ${SIZE_TARGET_MB} MB at this size.`
                              : `Too long for ${SIZE_TARGET_MB} MB. Pick a shorter range.`
                            : `Duration ${fmtSec(seconds)} · About ${Math.max(1, Math.round(estBytes / 1e6))} MB${estBytes > STREAM_ABOVE_BYTES && canStreamFile ? " (streams directly to disk)" : ""}`}
              </span>
              {probeState === "error" && (
                <button
                  type="button"
                  onClick={() => setProbeRetry((n) => n + 1)}
                  className="shrink-0 rounded bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
                >
                  Retry
                </button>
              )}
            </div>

            {fitHint && (smaller || !tooLong) && probeState === "ready" && codecs.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-amber-200">
                <span className="mr-0.5">
                  {tooLong
                    ? "Try"
                    : fitTarget
                      ? `Soft at ${SIZE_TARGET_MB} MB${smaller ? ". Try" : ". A shorter range looks sharper."}`
                      : `${estBytes > SIZE_TARGET_BYTES ? "Over" : "Close to"} ${SIZE_TARGET_MB} MB for Discord. Try`}
                </span>
                {smaller && (
                  <button
                    type="button"
                    onClick={() => {
                      setSizeIdx(smaller.idx);
                      setFps(smaller.f);
                      // too big there at this quality too: under the target
                      if (!fitsAt(smaller.w, smaller.h, smaller.f)) setFitTarget(true);
                    }}
                    className="rounded bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
                  >
                    {smaller.label} {smaller.f} fps
                  </button>
                )}
                {!fitTarget && fitFloorAt(width, height, fps) && (
                  <button
                    type="button"
                    onClick={() => setFitTarget(true)}
                    className="rounded bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700"
                  >
                    Lower bitrate
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <canvas
              ref={previewRef}
              width={portrait ? 180 : 320}
              height={portrait ? 320 : 180}
              className="mx-auto max-h-48 rounded border border-slate-700 bg-black"
            />
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-action-gradient transition-[width] duration-150"
                style={{ width: `${Math.round(progressRatio * 100)}%` }}
              />
            </div>
            <p className="text-center font-mono text-[11px] text-slate-300" role="status">
              {statusLine || "Starting…"}
            </p>
          </div>
        )}

        {error && <p className="mt-2 rounded bg-rose-950/60 px-2.5 py-1.5 text-rose-200">{error}</p>}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => (running ? abortRef.current?.abort() : onClose())}
            className="rounded border border-slate-700 px-3 py-2 text-slate-300 hover:bg-slate-800 sm:py-1.5"
          >
            {running ? "Cancel" : "Close"}
          </button>
          {!running && (
            <button
              type="button"
              onClick={() => void startExport()}
              disabled={!canStart}
              className="flex items-center gap-1.5 rounded bg-action-gradient px-3.5 py-2 font-medium text-white hover:brightness-110 disabled:opacity-40 sm:py-1.5"
            >
              <Download size={13} /> Export MP4
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

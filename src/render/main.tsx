import React, { useEffect, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import "../index.css";
import { StageCanvas, openingSeconds, startTieredEpisodePreloader, type OfflineStage } from "../components/StageCanvas";
import { DEFAULT_VOLUMES, type StageAudio } from "../engine/AudioMixer";
import { dataUrl, installRemoteAssets, rewriteAssetUrls } from "../remoteAssets";
import { computeStorySchedule, sharesVoiceWithNext, type ScheduledLine } from "../storySchedule";
import type { DialogueTurn, ScenarioData } from "../types/scenario";
import { DialogueOverlay, revealedCharsAt, TYPEWRITER_TICK_SEC } from "../components/DialogueOverlay";
import { OfflineStoryAudio, encodeWav } from "./offlineAudio";

/**
 * Offline story render (dev only; scripts/render_story.ts drives it in headless Chromium). The real
 * <StageCanvas /> plays a part on auto mode, but on a clock the render loop owns: each video frame
 * steps the stage by exactly 1/fps, so nothing stutters however long a frame takes to draw or encode.
 * The line timing is the reader's auto mode (src/storySchedule.ts), the audio is AudioMixer's rules
 * mixed offline (offlineAudio.ts), and frames are encoded in the page with WebCodecs.
 *
 * URL: render.html?slug=103-ep1-part1&cast=1031:05minori,1032:06haruka (the cast swap reads ?cast=),
 * optional &w=1920&h=1080.
 *
 * The page exposes `window.__render` (prepare, run) and sends its output through
 * `window.__sink(kind, base64)`, a function the driver exposes.
 *
 * Subtitles: with &mode=subs the page shows only the reader's own subtitle overlay
 * (DialogueOverlay) on a transparent page, and the driver screenshots every typewriter state
 * (`subtitleStates`, `showSubtitle`), then overlays them on the video with ffmpeg: the reader's
 * fonts, furigana and typing, timed to the same frames.
 */

declare global {
  interface Window {
    __render: RenderApi;
    __sink?: (kind: string, data: string) => Promise<void>;
  }
}

interface RenderApi {
  prepare(): Promise<{ totalSec: number; lines: number; undecoded: string[] }>;
  run(opts: RunOptions): Promise<RunResult>;
  /** every typewriter state of every line, with the video frame it appears on */
  subtitleStates(fps: number): SubtitleStates;
  /** show one state (subs mode; null: none); resolves once it's painted */
  showSubtitle(turnIndex: number | null, revealed: number): Promise<void>;
}

interface SubtitleStates {
  /** turnIndex null: no subtitle (a movie is up) */
  states: { turnIndex: number | null; revealed: number; frame: number }[];
  /** the frame after the last line ends */
  endFrame: number;
  translation: { id: string; attribution: string } | null;
}

interface RunOptions {
  fps: number;
  /** encode only [fromSec, toSec) (the stage still plays from the start) */
  fromSec?: number;
  toSec?: number;
  /** take PNG stills at these times instead of encoding video */
  stills?: number[];
  bitrate?: number;
}

interface SubtitleLine {
  turnIndex: number;
  start: number;
  end: number;
  speakerJp: string;
  speakerEn: string;
  color: string | null;
  textJp: string;
  textEn: string;
}

interface RunResult {
  frames: number;
  lines: SubtitleLine[];
  translation: { id: string; attribution: string } | null;
  stillCount: number;
}

const params = new URLSearchParams(window.location.search);
const WIDTH = Number(params.get("w") || 1920);
const HEIGHT = Number(params.get("h") || 1080);
// the reader's default (App.tsx DEFAULT_TRANSLATION_ORDER): the first one the part has
const TRANSLATION_ORDER = ["en_riimuda", "en_idolst", "en_hasuko"];
const SUBS_MODE = params.get("mode") === "subs";
// the reader's defaults (App.tsx settings): side-by-side with the Japanese, furigana, text speed 3
const TEXT_SPEED = 3;

function translationOf(sc: ScenarioData) {
  const id = TRANSLATION_ORDER.find((t) => sc.translationSources.some((s) => s.id === t)) ?? null;
  return id ? sc.translationSources.find((s) => s.id === id)! : null;
}

function lineTranslation(t: DialogueTurn, id: string | null) {
  return (
    (id && t.translations[id]) ||
    Object.values(t.translations)[0] || { speaker: t.speakerEn, text: "(Translation unavailable for this line)" }
  );
}

/** two animation frames: React has committed and the browser has painted */
const painted = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

function audioUrls(scenario: ScenarioData): string[] {
  const out = new Set<string>();
  const walk = (o: unknown) => {
    if (typeof o === "string") {
      // (a movie's soundtrack too: .mp4)
      if (/^(\/|https?:).*\.(webm|mp3|m4a|ogg|wav|mp4)(\?|$)/.test(o)) out.add(o);
    } else if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === "object") Object.values(o).forEach(walk);
  };
  walk(scenario.turns);
  walk(scenario.assetManifest?.audio);
  return [...out];
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** a macrotask: lets resolved loads and their continuations run between frames */
const yieldTask = () =>
  new Promise<void>((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => resolve();
    ch.port2.postMessage(0);
  });

const RenderPage: React.FC = () => {
  const [scenario, setScenario] = useState<ScenarioData | null>(null);
  const [turn, setTurn] = useState<DialogueTurn | null>(null);
  const [obscured, setObscured] = useState(false);
  const [subtitle, setSubtitle] = useState<{ turn: DialogueTurn; revealed: number } | null>(null);
  const offline = useRef<OfflineStage>({}).current;
  const readyWaiters = useRef(new Map<DialogueTurn, () => void>());
  const readyTurns = useRef(new WeakSet<DialogueTurn>());
  // the stage clock until the canvas mounts (the audio reads it through this)
  const now = () => offline.now?.() ?? 0;
  const state = useRef<{
    scenario: ScenarioData;
    schedule: ScheduledLine[];
    audio: OfflineStoryAudio;
    totalSec: number;
    openingSec: number;
  } | null>(null);
  const audioProxy = useRef<OfflineStoryAudio | null>(null);
  // StageCanvas wants its mixer at mount; it's created in prepare(), so hand it a forwarding object
  const stageAudio = useRef(
    new Proxy({} as StageAudio, {
      get: (_t, key: keyof StageAudio) => {
        if (key === "muted") return false;
        if (key === "masterVolume") return DEFAULT_VOLUMES.master;
        if (key === "onVolumesChanged") return () => () => {};
        if (key === "getLipSync") return () => audioProxy.current?.getLipSync() ?? { level: 0, vowel: "A" };
        return (...args: unknown[]) => {
          const a = audioProxy.current as unknown as Record<string, (...x: unknown[]) => unknown> | null;
          return a ? a[key](...args) : key === "busSnapshotsReady" || key === "prefetchBgm" ? Promise.resolve() : undefined;
        };
      },
    })
  ).current;
  const fadeRef = useRef<HTMLDivElement | null>(null);
  // the part's opening (turn 0's preEvents) plays before line 1, as the reader's does when a part starts
  const openingWaiter = useRef<(() => void) | null>(null);

  const waitReady = (t: DialogueTurn) =>
    readyTurns.current.has(t) ? Promise.resolve() : new Promise<void>((r) => readyWaiters.current.set(t, r));

  useEffect(() => {
    window.__render = {
      async prepare() {
        const slug = params.get("slug") || "103-ep1-part1";
        const r = await fetch(dataUrl(`scenarios/${slug}.json`));
        if (!r.ok) throw new Error(`scenario ${slug}: HTTP ${r.status}`);
        const sc = rewriteAssetUrls((await r.json()) as ScenarioData);
        const urls = audioUrls(sc);
        const buffers = await OfflineStoryAudio.decode(urls);
        // line 1 starts once the opening has played
        const openingSec = openingSeconds(sc.turns[0]);
        const shift = (x: { start: number; end: number }) => ({ start: x.start + openingSec, end: x.end + openingSec });
        const schedule = computeStorySchedule(sc, (url) => buffers.get(url)?.duration ?? null).map((l) => ({
          ...l,
          ...shift(l),
          voice: l.voice && shift(l.voice),
        }));
        const totalSec = schedule[schedule.length - 1].end;
        const audio = new OfflineStoryAudio(totalSec + 2, now, buffers);
        audioProxy.current = audio;
        state.current = { scenario: sc, schedule, audio, totalSec, openingSec };
        // every model, motion, prop and background before the first frame (mid-line motions load async)
        if (!SUBS_MODE) await new Promise<void>((resolve) => {
          startTieredEpisodePreloader(sc, 0, "all", true, (p) => {
            if (p.tier === "done") resolve();
          });
        });
        setScenario(sc);
        return { totalSec, lines: schedule.length, undecoded: urls.filter((u) => !buffers.has(u)) };
      },

      subtitleStates(fps) {
        const st = state.current;
        if (!st) throw new Error("prepare() first");
        const tr = translationOf(st.scenario);
        const states: SubtitleStates["states"] = [];
        for (const line of st.schedule) {
          const t = st.scenario.turns[line.turnIndex];
          const len = Math.max(lineTranslation(t, tr?.id ?? null).text.length, t.textJp.length);
          // the render loop starts a line on the first frame at or after its scheduled start, and the
          // reader's typewriter starts with it (stage ready = line start)
          const startSec = Math.ceil(line.start * fps - 1e-9) / fps;
          for (let k = 0; ; k++) {
            const revealed = revealedCharsAt(k * TYPEWRITER_TICK_SEC, TEXT_SPEED);
            states.push({ turnIndex: t.index, revealed, frame: Math.round((startSec + k * TYPEWRITER_TICK_SEC) * fps) });
            if (revealed >= len) break;
          }
          // a movie ([動画表示]) covers the message window: the reader hides the subtitles until it comes down
          const show = t.intraEvents.find((e) => e.type === "video_show" && e.video);
          if (show) {
            const showF = Math.round((startSec + show.turnOffsetSec) * fps);
            const hide = t.intraEvents.find((e) => e.type === "video_hide" && e.turnOffsetSec > show.turnOffsetSec);
            const hideF = hide ? Math.round((startSec + hide.turnOffsetSec) * fps) : Infinity;
            const lineStates = states.filter((x) => x.turnIndex === t.index);
            const lastState = lineStates[lineStates.length - 1];
            for (let i = states.length - 1; i >= 0; i--) {
              if (states[i].turnIndex === t.index && states[i].frame >= showF && states[i].frame < hideF) states.splice(i, 1);
            }
            states.push({ turnIndex: null, revealed: 0, frame: showF });
            if (Number.isFinite(hideF) && lastState) states.push({ ...lastState, frame: hideF });
          }
        }
        // a state that another replaces on the same frame never shows
        states.sort((a, b) => a.frame - b.frame); // (stable: a movie's states land in order)
        const shown = states.filter((s, i) => i === states.length - 1 || states[i + 1].frame > s.frame);
        return {
          states: shown,
          endFrame: Math.ceil(st.totalSec * fps),
          translation: tr ? { id: tr.id, attribution: tr.attribution } : null,
        };
      },

      async showSubtitle(turnIndex, revealed) {
        const st = state.current;
        if (!st) throw new Error("prepare() first");
        setSubtitle(turnIndex === null ? null : { turn: st.scenario.turns[turnIndex], revealed });
        await document.fonts.ready;
        await painted();
      },

      async run(opts) {
        const st = state.current;
        if (!st) throw new Error("prepare() first");
        const { scenario: sc, schedule, audio, totalSec, openingSec } = st;
        const turns = sc.turns;
        const fps = opts.fps;
        const fromSec = Math.max(0, opts.fromSec ?? 0);
        const toSec = Math.min(totalSec, opts.toSec ?? totalSec);
        const stills = [...(opts.stills ?? [])].sort((a, b) => a - b);
        const endSec = stills.length ? stills[stills.length - 1] + 1 / fps : toSec;
        const translationId = TRANSLATION_ORDER.find((id) => sc.translationSources.some((s) => s.id === id)) ?? null;
        const translation = translationId ? sc.translationSources.find((s) => s.id === translationId)! : null;
        const sink = window.__sink!;
        const lines: SubtitleLine[] = [];

        // App.tsx's turn change, then its line start once the stage is ready
        let prev: DialogueTurn | null = null;
        const startLine = async (t: DialogueTurn) => {
          const kind = prev && prev.index === t.index - 1 ? "advance" : "seek";
          // after the opening, line 1 goes on with the sound its commands brought in (App's turn effect returns early)
          if (t.index === 0 && openingSec > 0) {
            await waitReady(t);
            startVoice(t);
            return;
          }
          if (!prev || kind === "seek" || !sharesVoiceWithNext(turns, prev)) audio.stopVoice();
          // App's syncTurnAudio
          const snap = t.stateBefore;
          const readingOn = kind === "advance";
          audio.syncBgm(snap.audio.bgmUrl, snap.audio.bgmVolume, snap.audio.bgmLoop ?? null, snap.audio.bgmFallbackUrl ?? null, readingOn);
          const openingBeds = readingOn
            ? new Set(
                t.intraEvents
                  .filter((e) => e.turnOffsetSec === 0 && (e.type === "se_stop" || (e.type === "se_play" && e.loop)))
                  .map((e) => String(e.seId))
              )
            : undefined;
          audio.syncAmbience(snap.audio.ambience ?? [], undefined, openingBeds, readingOn);
          const openingSnapshot = readingOn && t.intraEvents.some((e) => e.turnOffsetSec === 0 && e.type === "bus_snapshot");
          if (!openingSnapshot) audio.setBusSnapshot(snap.audio.busSnapshot ?? null);
          setTurn(t);
          await waitReady(t);
          startVoice(t);
        };
        const startVoice = (t: DialogueTurn) => {
          if (t.voiceUrl) {
            audio.playVoice(t.voiceUrl, {
              startSec: t.voiceStartSec || 0,
              endSec: t.voiceEndSec ?? null,
              autoContinue: sharesVoiceWithNext(turns, t),
            });
          } else {
            audio.stopVoice();
          }
          const tl = (translationId && t.translations[translationId]) || Object.values(t.translations)[0];
          if (lines.length) lines[lines.length - 1].end = now();
          lines.push({
            turnIndex: t.index,
            start: now(),
            end: totalSec,
            speakerJp: t.speakerJp,
            speakerEn: tl?.speaker || t.speakerEn,
            color: t.characterColor ?? null,
            textJp: t.textJp,
            textEn: tl?.text ?? "",
          });
          prev = t;
        };
        if (openingSec > 0) {
          // App's start of a part with its opening: in silence, its own commands bring the sound in
          audio.syncBgm(null);
          audio.syncAmbience([]);
          audio.setBusSnapshot(null);
          const started = new Promise<void>((r) => (openingWaiter.current = r));
          setTurn(turns[0]);
          await started;
        }

        let encoder: VideoEncoder | null = null;
        let pending: Uint8Array[] = [];
        let pendingBytes = 0;
        const flush = async () => {
          if (!pending.length) return;
          const all = new Uint8Array(pendingBytes);
          let o = 0;
          for (const c of pending) {
            all.set(c, o);
            o += c.length;
          }
          pending = [];
          pendingBytes = 0;
          await sink("video", toBase64(all));
        };
        if (!stills.length) {
          encoder = new VideoEncoder({
            output: (chunk) => {
              const b = new Uint8Array(chunk.byteLength);
              chunk.copyTo(b);
              pending.push(b);
              pendingBytes += b.length;
            },
            error: (e) => console.error("[render] encoder", e),
          });
          encoder.configure({
            codec: "avc1.640028",
            width: WIDTH,
            height: HEIGHT,
            framerate: fps,
            bitrate: opts.bitrate ?? 40_000_000,
            latencyMode: "quality",
            avc: { format: "annexb" },
          });
        }

        let next = 0;
        let movieSoundAt: number | null = null;
        let frames = 0;
        let stillCount = 0;
        const total = Math.ceil(endSec * fps);
        for (let f = 0; f < total; f++) {
          const t = f / fps;
          while (next < schedule.length && schedule[next].start <= t + 1e-9) await startLine(turns[schedule[next++].turnIndex]);
          const capture = stills.length ? stills.some((s) => Math.abs(s - t) < 0.5 / fps) : t >= fromSec - 1e-9 && t < toSec;
          // before the encoded range the timeline runs without drawing (stills draw every frame)
          const skip = !stills.length && !capture;
          if (obscuredRef.current !== skip) {
            setObscuredNow(skip);
            await yieldTask();
            await yieldTask();
          }
          // the movie's frame for the time this step draws, and its sound from where it started
          const movie = offline.movieAt?.(t + 1 / fps);
          if (movie) {
            if (movie.startedAt !== null && movieSoundAt !== movie.startedAt) {
              movieSoundAt = movie.startedAt;
              audio.playMovie(movie.url, movie.startedAt);
            }
            if (capture && Math.abs(movie.el.currentTime - movie.sec) > 1e-4) {
              const seeked = new Promise<void>((r) => movie.el.addEventListener("seeked", () => r(), { once: true }));
              movie.el.currentTime = movie.sec;
              await seeked;
            }
          }
          offline.step!(1 / fps);
          const canvas = document.querySelector("canvas")!;
          if (capture && encoder) {
            const frame = new VideoFrame(canvas, { timestamp: Math.round(((f - Math.round(fromSec * fps)) * 1e6) / fps) });
            encoder.encode(frame, { keyFrame: frames % (fps * 2) === 0 });
            frame.close();
            frames++;
            while (encoder.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 1));
            if (pendingBytes > 4_000_000) await flush();
          } else if (capture) {
            await sink(`still:${t.toFixed(3)}`, canvas.toDataURL("image/png").split(",")[1]);
            stillCount++;
          }
          await yieldTask();
          if (f % (fps * 10) === 0) await sink("log", `${t.toFixed(1)} / ${endSec.toFixed(1)} s, line ${next}/${schedule.length}, stage ${now().toFixed(2)}`);
        }
        if (encoder) {
          await encoder.flush();
          await flush();
          encoder.close();
        }
        if (lines.length) lines[lines.length - 1].end = Math.min(totalSec, endSec);

        if (!stills.length) {
          const mixed = await audio.render();
          const wav = new Uint8Array(encodeWav(mixed, totalSec));
          // WAV of the encoded range only: cut [fromSec, toSec) out of the full mix
          const bytesPerSec = mixed.sampleRate * mixed.numberOfChannels * 2;
          const align = mixed.numberOfChannels * 2;
          const a = 44 + Math.floor((fromSec * bytesPerSec) / align) * align;
          const b = 44 + Math.floor((toSec * bytesPerSec) / align) * align;
          const header = new Uint8Array(wav.subarray(0, 44));
          const dv = new DataView(header.buffer);
          dv.setUint32(4, 36 + (b - a), true);
          dv.setUint32(40, b - a, true);
          await sink("audio", toBase64(header));
          for (let i = a; i < b; i += 4_000_000) await sink("audio", toBase64(wav.subarray(i, Math.min(b, i + 4_000_000))));
        }
        return {
          frames,
          lines,
          translation: translation ? { id: translation.id, attribution: translation.attribution } : null,
          stillCount,
        };
      },
    };
  }, []);

  // skip drawing (the timeline still runs) before the encoded range
  const obscuredRef = useRef(obscured);
  obscuredRef.current = obscured;
  const setObscuredNow = (v: boolean) => {
    obscuredRef.current = v;
    setObscured(v);
  };

  if (SUBS_MODE) {
    const tr = scenario ? translationOf(scenario) : null;
    return (
      <div className="cleista-stage" style={{ position: "relative", width: WIDTH, height: HEIGHT }}>
        {scenario && subtitle && (
          <DialogueOverlay
            turn={subtitle.turn}
            scenario={scenario}
            translation={lineTranslation(subtitle.turn, tr?.id ?? null)}
            revealedChars={subtitle.revealed}
            dual
            sideBySide
            showFurigana
          />
        )}
      </div>
    );
  }
  if (!scenario || !turn) return <div style={{ width: WIDTH, height: HEIGHT }} />;
  return (
    <div style={{ width: WIDTH, height: HEIGHT, position: "relative" }}>
      <StageCanvas
        turn={turn}
        cameraMode="adv"
        enable3D
        resolution="medium"
        obscured={obscured}
        audioMixer={stageAudio}
        offline={offline}
        fadeRef={fadeRef}
        playOpening={turn.index === 0 && (state.current?.openingSec ?? 0) > 0}
        onOpeningChange={(playing) => {
          if (playing) {
            openingWaiter.current?.();
            openingWaiter.current = null;
          }
        }}
        onAdvance={() => {}}
        onStageReady={(t) => {
          readyTurns.current.add(t);
          readyWaiters.current.get(t)?.();
          readyWaiters.current.delete(t);
        }}
      />
    </div>
  );
};

installRemoteAssets();
if (SUBS_MODE) document.documentElement.style.background = document.body.style.background = "transparent";
ReactDOM.createRoot(document.getElementById("root")!).render(<RenderPage />);

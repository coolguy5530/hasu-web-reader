/**
 * live.html?mv=<id>: Hasu members dancing a Project Sekai 3D MV (docs/pjsk-mv.md). The player is the Fes×LIVE viewer's
 * (LiveViewer.tsx), with the shared pieces from playerChrome.tsx: the same layout (wide screens: header, the stage beside
 * the side panel, the play bar along the bottom; phones: the controls over the picture, play and the skips in its
 * middle, the scrub bar on its bottom edge), the same gestures (a tap shows or hides the controls, a double tap on a
 * side skips 5 s), keys (the ? dialog), speed, loop, Hide UI and full screen.
 *
 * The page's audio element is the clock. After the song ends the MV's timeline can run on a few seconds (its camera
 * does), and some browsers can't play the vocal at all (the VS Code browser has no AAC), so then the clock runs on wall
 * time instead, to the timeline's end.
 */
// the MV folders' versions first, before any module asks for a file (src/mv/versions.ts)
import "./versions";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Download, EyeOff, Film, FlipHorizontal2, Gauge, Keyboard, LayoutGrid, Maximize2, Minimize2, Pause, Play, Repeat, Settings, StepBack, StepForward, Volume2, VolumeX, X } from "lucide-react";
import { Keycap } from "../components/Keycap";
import { ReloadLatestFilesButton } from "../components/ReloadLatestFilesButton";
import { assetUrl } from "../remoteAssets";
import ScreenshotPopover from "../live/ScreenshotPopover";
import VideoExportDialog from "../live/VideoExportDialog";
import type { ExportStage } from "../live/captureStage";
import { exportLiveVideo } from "../live/videoExport";
import { LookTip, lookTipDue, noteLookTipShown, noteLookedAround } from "../live/LookTip";
import { CrashGuard, type CrashReport } from "../live/diagnostics";
import { isTouch } from "../live/touch";
import { FrameStats } from "../engine/perfInfo";
import { MvDiagnostics } from "./MvDiagnostics";
import { MvBrowser } from "./MvBrowser";
import { loadMvIndex } from "./mvIndex";
import { HomeLink } from "../components/HomeLink";
import { TAP_MIN_44 } from "../components/tapArea";
import { GameRange } from "../components/GameRange";
import { loadCostumeCatalog, type CostumeCatalog } from "../live/wardrobe";
import { StageTaps } from "../live/stageTaps";
import ShareButton from "../live/ShareButton";
import { ShortcutsDialog, type MouseHint, type ShortcutGroup } from "../live/ShortcutsDialog";
import { fmt, fmtClock } from "../live/format";
import {
  DOUBLE_TAP_MS,
  RATES,
  SAFE_BOTTOM,
  SAFE_TOP_LEFT,
  SAFE_TOP_RIGHT,
  SeekFlash,
  SkipButton,
  SpeedSlider,
  skipFor,
  useAutoHideChrome,
  useFullscreen,
  usePhone,
  useSeekFlash,
  LabeledCheckbox,
  LabeledSelect,
} from "../live/playerChrome";
import { DancersPanel } from "./DancersPanel";
import { MvSource } from "./source";
import { MvStage } from "./MvStage";
import { castToken, dancingPositions, defaultCast, parseCast } from "./cast";
import { vocalSingers, vocalTypeLabel } from "./pjskNames";
import type { MvJson } from "./format";

const BASE = import.meta.env.BASE_URL;
const FRAME = 1 / 30;
const SETTINGS_KEY = "mv-viewer:settings";
/** Kept between visits, as the live viewer's settings: playback, and the View panel's switches. */
type Settings = {
  rate: number; volume: number; muted: boolean; mirror: boolean;
  /** the MV's stage, its effects and post effects, the skirts' and hair's motion, the free camera's glide */
  stage: boolean; effects: boolean; post: boolean; cloth: boolean; glide: boolean;
  /** the render resolution (a fraction of the screen's) and the frame-rate cap (0: none) */
  resolution: number; fps: number;
  /** the "Up next" card near the end (its X turns it off, View turns it back on) */
  upNext: boolean;
  /** the MV's cut-ins played in their windows (MvStage.cutIns) */
  cutIns: boolean;
};
const DEFAULTS: Settings = {
  rate: 1, volume: 1, muted: false, mirror: false,
  stage: true, effects: true, post: true, cloth: true, glide: true,
  resolution: 1, fps: 0,
  upNext: true,
  cutIns: true,
};
type Preset = "front" | "back" | "left" | "right" | "top";
const PRESETS: Preset[] = ["front", "back", "left", "right", "top"];
/** The first load's cover fades out over this (LiveViewer's GATE_FADE_MS). */
const GATE_FADE_MS = 700;
/** Say the audio is loading only once the clock has waited this long (LiveViewer's AUDIO_WAIT_GRACE_MS). */
const AUDIO_WAIT_GRACE_MS = 800;
/** Then offer to play without it (LiveViewer's slow-audio note). */
const AUDIO_SLOW_MS = 5000;
const LOOK_TIP_DELAY_MS = 800;
const LOOK_TIP_MS = 5000;

/** Where playback was, kept in the page's history entry (LiveViewer's position memory, #283): a reload, Back or Forward
 *  comes back to it instead of the link's `t`. */
function restoredPosition(mv: string, duration: number): number | null {
  const saved = (history.state as { mvPosition?: { mv: string; t: number } } | null)?.mvPosition;
  if (!saved || saved.mv !== mv || !Number.isFinite(saved.t)) return null;
  return saved.t >= 0 && saved.t < duration - 1 ? saved.t : null;
}
function savePosition(mv: string, t: number) {
  try {
    history.replaceState({ ...(history.state as object | null), mvPosition: { mv, t: Math.round(t * 100) / 100 } }, "");
  } catch {
    // Safari limits replaceState calls; skip this one
  }
}

function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") ?? {};
    return Object.fromEntries(Object.entries(DEFAULTS).map(([k, d]) => [k, typeof saved[k] === typeof d ? saved[k] : d])) as Settings;
  } catch {
    return DEFAULTS;
  }
}

/** The link's parameters. Never throws: Safari refuses replaceState past about 100 calls in 10 s (SecurityError). */
function setQuery(patch: Record<string, string | null>) {
  const q = new URLSearchParams(window.location.search);
  for (const [k, v] of Object.entries(patch)) (v === null ? q.delete(k) : q.set(k, v));
  try {
    history.replaceState(history.state, "", `${window.location.pathname}?${q}`); // keeps savePosition's mvPosition
  } catch (e) {
    console.warn("MV player: the link wasn't updated", e);
  }
}

export default function MvViewer({ mvId }: { mvId: string }) {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const rootRef = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const stageRef = useRef<MvStage | null>(null);
  const source = useMemo(() => new MvSource(mvId.padStart(4, "0")), [mvId]);
  const [meta, setMeta] = useState<MvJson | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vocal, setVocal] = useState<string | null>(params.get("vocal"));
  const [playing, setPlaying] = useState(false);
  /** the MV's own camera, or a free camera preset (cameraMoved: dragged away from it since) */
  const [camera, setCameraState] = useState<"mv" | Preset>("mv");
  const [cameraMoved, setCameraMoved] = useState(false);
  /** the MVs list (MvBrowser), over the player as the live viewer's Archive */
  const [browserOpen, setBrowserOpen] = useState(false);
  /** bumped for each MvStage made, so what holds the stage (screenshots, export) follows a new one */
  const [stageGen, setStageGen] = useState(0);
  const mode = camera === "mv" ? "mv" : "free";
  /** positions hidden (the eye, S), and the one the camera follows */
  const [hidden, setHiddenState] = useState<number[]>([]);
  const [follow, setFollowState] = useState<number | null>(null);
  /** the first load: its progress, then its cover fading out */
  const [progress, setProgress] = useState({ done: 0, total: 0, waiting: "" });
  const [gatePhase, setGatePhase] = useState<"open" | "fading" | "done">("open");
  /** dancers loaded, of those cast (the header's count) */
  const [dancersReady, setDancersReady] = useState(0);
  /** the play waits on the audio: "slow" once it's taken long enough to offer playing without it */
  const [audioWait, setAudioWait] = useState<false | "waiting" | "slow">(false);
  const [crashNote, setCrashNote] = useState<CrashReport | null>(null);
  const crashGuardRef = useRef<CrashGuard | null>(null);
  const [showDiag, setShowDiag] = useState(() => params.get("debug") === "1");
  const framesRef = useRef(new FrameStats());
  const [captureNote, setCaptureNote] = useState<{ text: string; error: boolean } | null>(null);
  const [videoExportOpen, setVideoExportOpen] = useState(false);
  const exportingRef = useRef(false);
  const [lookTip, setLookTip] = useState<"no" | "due" | "shown" | "leaving">(() => (lookTipDue() ? "due" : "no"));
  /** the song list's next MV, for the "Up next" link at the end */
  const [upNext, setUpNext] = useState<{ id: number; title: string } | null>(null);
  const [nearEnd, setNearEnd] = useState(false);
  const nearEndRef = useRef(false);
  const notesKey = `mv-viewer:notes-dismissed:${mvId}`;
  const [notesDismissed, setNotesDismissed] = useState(() => localStorage.getItem(notesKey) === "1");
  const [loading, setLoading] = useState(true);
  const [cast, setCast] = useState<(string | null)[]>([]);
  const [defaults, setDefaults] = useState<(string | null)[]>([]);
  const [catalog, setCatalog] = useState<CostumeCatalog | null>(null);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const update = useCallback((p: Partial<Settings>) => setSettings((s) => ({ ...s, ...p })), []);
  useEffect(() => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)), [settings]);
  const { rate, volume, muted, mirror } = settings;
  // the View panel's switches, onto the stage (and again once it has loaded: the stage, effects and post come with it)
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.setShowStage(settings.stage);
    stage.showEffects = settings.effects;
    stage.showPost = settings.post;
    stage.cloth = settings.cloth;
    stage.controls.enableDamping = settings.glide;
    stage.cutIns = settings.cutIns;
  }, [settings.stage, settings.effects, settings.post, settings.cloth, settings.glide, settings.cutIns, loading]);
  // (on its own: it reallocates the drawing buffer)
  useEffect(() => {
    stageRef.current?.setResolution(settings.resolution);
  }, [settings.resolution, stageGen]);
  const fpsCapRef = useRef(settings.fps);
  fpsCapRef.current = settings.fps;
  // a dance mirror: the picture flipped left-right (the live viewer renders a mirrored scene; a flipped canvas is the
  // same picture, and leaves the MV's post effects and sub-camera feeds alone)
  useEffect(() => {
    const canvas = stageRef.current?.renderer.domElement;
    if (canvas) canvas.style.transform = mirror ? "scaleX(-1)" : "";
  }, [mirror, loading]);
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [loopOn, setLoopOn] = useState(false);
  // playing on wall time: past the end of the audio, or with no audio that plays
  const wall = useRef<{ from: number; at: number } | null>(null);
  // the time while paused on wall time, or asked for before the audio could seek (the URL's t=, a seek while it loads)
  const pending = useRef<number | null>(Number(params.get("t") ?? 0) || null);
  // the vocal can't be played here (an unsupported codec or a failed load)
  const noAudio = useRef(false);
  const [silent, setSilent] = useState(false);
  // the clock's time and play state for the frame loop (React state would re-render the page every frame), the play
  // bar's thumb and time it updates, and whether to resume once a new vocal has loaded
  const timeRef = useRef(Number(params.get("t") ?? 0) || 0);
  const playingRef = useRef(false);
  const thumbRef = useRef<HTMLDivElement>(null);
  const scrubRef = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const resumeAfterLoad = useRef(false);
  const setPlay = (on: boolean) => {
    playingRef.current = on;
    setPlaying(on);
  };

  // ── the player chrome, as LiveViewer's ──
  const phone = usePhone();
  const phoneRef = useRef(phone);
  phoneRef.current = phone;
  const { fs, toggleFullscreen, homeTip, dismissHomeTip } = useFullscreen(rootRef);
  /** Hide UI: just the picture, until a tap, H or Escape */
  const [cleanView, setCleanView] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [gearOpen, setGearOpen] = useState(false);
  const gearRef = useRef<HTMLDivElement>(null);
  const overlay = fs !== null || phone;
  const { chromeShown, pokeChrome, hideChrome } = useAutoHideChrome();
  const hideUi = useCallback(() => {
    setGearOpen(false);
    setCleanView(true);
  }, []);
  const showControls = useCallback(() => {
    setCleanView(false);
    pokeChrome();
  }, [pokeChrome]);
  const chromeHidden = overlay && !chromeShown && playing && !gearOpen;
  const [seekFlash, flashSeek] = useSeekFlash();
  /** Shift is held: the skips are 1 s, and the buttons say so */
  const [shiftHeld, setShiftHeld] = useState(false);
  const skipStep = skipFor(shiftHeld);
  /** Z held: half speed (Shift+Z a quarter), playing meanwhile */
  const slowRef = useRef<{ wasPlaying: boolean } | null>(null);
  const [slowHeld, setSlowHeld] = useState(false);
  const playRate = slowHeld ? Math.min(rate, shiftHeld ? 0.25 : 0.5) : rate;
  const rateRef = useRef(playRate);

  useEffect(() => {
    if (overlay) pokeChrome();
  }, [fs, overlay, playing, pokeChrome]);
  // the gear panel closes on a tap or click outside it (a tap on the stage closes it through tapRef) and on Escape
  useEffect(() => {
    if (!gearOpen) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (t === stageRef.current?.renderer.domElement) return;
      if (!gearRef.current?.contains(t)) setGearOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setGearOpen(false);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [gearOpen]);

  // ── the clock ──
  const stageMeta = useRef<MvJson | null>(null);
  stageMeta.current = meta;
  const duration = meta?.duration ?? 0;
  const linkTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(linkTimer.current), []);
  const clockTime = () => {
    const w = wall.current;
    if (w) return w.from + ((performance.now() - w.at) / 1000) * rateRef.current;
    if (pending.current !== null) return pending.current;
    return audio.current?.currentTime ?? 0;
  };
  const audioCovers = (t: number) => {
    const a = audio.current;
    return !!a && !noAudio.current && !(Number.isFinite(a.duration) && t >= a.duration);
  };
  const startWall = (t: number) => {
    pending.current = null;
    wall.current = { from: t, at: performance.now() };
    setPlay(true);
  };
  const play = (t: number) => {
    crashGuardRef.current?.note("play");
    const a = audio.current;
    if (!a || !audioCovers(t)) return startWall(t);
    wall.current = null;
    void a.play().then(() => setPlay(true)).catch(() => {
      noAudio.current = true; // play silently rather than not at all
      setSilent(true);
      startWall(t);
    });
  };
  const pause = () => {
    crashGuardRef.current?.note("pause");
    const t = timeRef.current;
    audio.current?.pause();
    if (wall.current) pending.current = t;
    wall.current = null;
    setPlay(false);
  };
  const seek = (to: number) => {
    const t = Math.min(Math.max(0, to), duration || to);
    crashGuardRef.current?.note(`seek ${fmt(t)}`);
    const a = audio.current;
    timeRef.current = t;
    if (audioCovers(t)) {
      // back into the song (from the tail on wall time too): the audio is the clock again
      const resume = playingRef.current && !!wall.current;
      wall.current = null;
      if (a && a.readyState >= 1) {
        a.currentTime = t;
        pending.current = null;
      } else pending.current = t;
      if (resume) play(t);
    } else {
      a?.pause();
      if (playingRef.current) wall.current = { from: t, at: performance.now() };
      else pending.current = t;
    }
    window.clearTimeout(linkTimer.current);
    linkTimer.current = window.setTimeout(() => setQuery({ t: t > 0 ? t.toFixed(1) : null }), 400);
  };
  const seekRef = useRef(seek);
  seekRef.current = seek;
  const togglePlay = () => {
    if (loading) return;
    const t = timeRef.current;
    if (playingRef.current) pause();
    else if (t >= duration - 0.05 || (loopOn && loopA !== null && loopB !== null && (t >= loopB || t < loopA))) {
      const from = loopOn && loopA !== null && loopB !== null ? loopA : 0;
      seek(from);
      play(from);
    } else play(t);
  };
  const seekBy = (delta: number, repeat = false) => {
    const from = timeRef.current;
    seek(from + delta);
    flashSeek(timeRef.current - from, repeat); // less than delta at either end
  };
  const step = (dir: 1 | -1) => {
    if (playingRef.current) pause();
    seek(timeRef.current + dir * FRAME);
  };
  const changeVocal = (v: string) => {
    if (v === vocal) return;
    // the new vocal picks up where this one is, playing if it was
    resumeAfterLoad.current = playingRef.current;
    pending.current = timeRef.current;
    wall.current = null;
    noAudio.current = false;
    setSilent(false);
    audio.current?.pause();
    setPlay(false);
    setVocal(v);
  };
  /** The MV's own camera, or a free camera preset (around the followed dancer, when there is one). */
  const setCamera = (c: "mv" | Preset) => {
    setCameraState(c);
    setCameraMoved(false);
    const stage = stageRef.current;
    if (!stage) return;
    if (c === "mv") stage.setCameraMode("mv");
    else stage.setPreset(c);
  };
  const setMode = (m: "mv" | "free") => setCamera(m === "mv" ? "mv" : camera === "mv" ? "front" : camera);
  /** Follow position n with the camera (the MV's camera hands over to the free one around her), or nobody. */
  const setFollow = (n: number | null) => {
    setFollowState(n);
    stageRef.current?.setFollow(n);
    if (n !== null) setCamera(camera === "mv" ? "front" : camera);
  };
  const setHidden = (h: number[]) => {
    setHiddenState(h);
    stageRef.current?.setHidden(h);
  };
  const toggleHidden = (n: number) => setHidden(hidden.includes(n) ? hidden.filter((x) => x !== n) : [...hidden, n]);
  const solo = (n: number) => {
    const all = cast.map((_, i) => i).filter((i) => cast[i]);
    const isSolo = hidden.length === all.length - 1 && !hidden.includes(n);
    setHidden(isSolo ? [] : all.filter((i) => i !== n));
  };

  // speed: the audio's rate, and wall time's (rebased so it doesn't jump)
  useEffect(() => {
    if (wall.current) wall.current = { from: clockTime(), at: performance.now() };
    rateRef.current = playRate;
    const a = audio.current;
    if (a) a.playbackRate = a.defaultPlaybackRate = playRate;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playRate]);
  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    a.muted = muted; // iOS Safari ignores volume
    a.volume = volume;
  }, [volume, muted, vocal]);

  // loop points, read by the frame loop
  const loopRef = useRef({ on: false, a: null as number | null, b: null as number | null });
  loopRef.current = { on: loopOn, a: loopA, b: loopB };
  const setPoint = (which: "A" | "B") => {
    const t = timeRef.current;
    if (which === "A") {
      setLoopA(t);
      if (loopB !== null && loopB <= t) setLoopB(null);
    } else {
      setLoopB(t);
      if (loopA !== null && loopA >= t) setLoopA(null);
    }
  };
  useEffect(() => {
    if (loopA !== null && loopB !== null && loopB > loopA) setLoopOn(true);
  }, [loopA, loopB]);
  const clearLoop = () => {
    setLoopA(null);
    setLoopB(null);
    setLoopOn(false);
  };

  // ── taps on the stage, as LiveViewer's (stageTaps.ts) ──
  const tapRef = useRef<(x: number, y: number, t: number) => void>(() => {});
  const clickRef = useRef(() => {});
  const lastTapRef = useRef<{ t: number; side: -1 | 0 | 1; wasHidden: boolean; clean: boolean; skipped: boolean } | null>(null);
  const cleanTapRef = useRef(0);
  clickRef.current = () => {
    if (gearOpen) setGearOpen(false);
    else if (cleanView) showControls();
  };
  tapRef.current = (x, _y, now) => {
    if (gearOpen) return setGearOpen(false);
    const r = holder.current?.getBoundingClientRect();
    if (!r) return;
    const f = (x - r.left) / r.width;
    const side = f < 1 / 3 ? -1 : f > 2 / 3 ? 1 : 0;
    const last = lastTapRef.current;
    if (side && last && last.side === side && now - last.t < DOUBLE_TAP_MS) {
      lastTapRef.current = { ...last, t: now, skipped: true };
      window.clearTimeout(cleanTapRef.current);
      if (last.clean) setCleanView(true);
      else if (!last.skipped && overlay) (last.wasHidden ? hideChrome : pokeChrome)();
      seekBy(side * skipFor(false));
      return;
    }
    lastTapRef.current = { t: now, side, wasHidden: chromeHidden, clean: cleanView, skipped: false };
    window.clearTimeout(cleanTapRef.current);
    if (cleanView) {
      // not straight away on the sides: undoing it for a double tap would lay the page out twice
      if (side) cleanTapRef.current = window.setTimeout(showControls, DOUBLE_TAP_MS);
      else showControls();
    } else if (overlay) (chromeHidden ? pokeChrome : hideChrome)();
  };

  useEffect(() => {
    const stage = new MvStage(holder.current!, source);
    stageRef.current = stage;
    setStageGen((n) => n + 1);
    const taps = new StageTaps(holder.current!, stage.renderer.domElement, stage.controls, (x, y, t) => tapRef.current(x, y, t), () => clickRef.current());
    stage.onProgress = (done, total, waiting) => setProgress({ done, total, waiting });
    const ready = new Set<number>();
    stage.onSlotChange = (position, state) => {
      // ("empty": a position emptied, no longer counted)
      if (state === "ready") ready.add(position);
      else ready.delete(position);
      setDancersReady(ready.size);
    };
    // a drag on the free camera: off its preset, and the look-around tip has done its job
    const onDrag = () => {
      setCameraMoved(true);
      noteLookedAround();
      setLookTip((v) => (v === "shown" ? "leaving" : v === "due" ? "no" : v));
    };
    stage.controls.addEventListener("start", onDrag);
    let cancelled = false;
    (async () => {
      try {
        const [m, catalog] = await Promise.all([source.meta(), loadCostumeCatalog()]);
        if (cancelled) return;
        const v = m.vocals.find((x) => x.assetbundleName === params.get("vocal")) ?? m.vocals.find((x) => x.type === "sekai") ?? m.vocals[0] ?? null;
        setVocal(v?.assetbundleName ?? null);
        const defaults = defaultCast(m, v, catalog);
        const dancing = dancingPositions(m);
        const cast = (parseCast(params.get("cast"), m.positions.length) ?? defaults).map((c, i) => (dancing[i] ? c : null));
        setQuery({ cast: castToken(cast) });
        setCatalog(catalog);
        setDefaults(defaults);
        setCast(cast);
        // a reload, Back or Forward comes back to where it was
        const back = restoredPosition(mvId, m.duration);
        if (back !== null) {
          pending.current = back;
          timeRef.current = back;
        }
        setMeta(m);
        document.title = `${m.title ?? m.name} — Project Sekai MV — Hasunosora Archive`;
        await stage.load(cast, timeRef.current);
        if (!cancelled) setLoading(false);
      } catch (e) {
        if (!cancelled) setError(String(e));
      }
    })();
    let raf = 0;
    let lastDraw = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const tickStart = performance.now();
      const a = audio.current;
      const w = wall.current;
      let t = w ? w.from + ((performance.now() - w.at) / 1000) * rateRef.current : pending.current ?? (a ? a.currentTime : 0);
      const end = stageMeta.current?.duration ?? 0;
      const loop = loopRef.current;
      if (playingRef.current && loop.on && loop.a !== null && loop.b !== null && t >= loop.b) {
        seekRef.current(loop.a);
        t = loop.a;
      } else if (w && t >= end) {
        wall.current = null;
        pending.current = end;
        playingRef.current = false;
        setPlaying(false);
        t = end;
      }
      timeRef.current = t;
      // the frame-rate setting: skip frames that come too soon (a 1 ms allowance for the display's jitter)
      const cap = fpsCapRef.current;
      const draw = !exportingRef.current && !(cap && now - lastDraw < 1000 / cap - 1);
      if (draw) {
        lastDraw = now;
        stage.update(t);
        stage.render();
        if (playingRef.current) framesRef.current.record(now, performance.now() - tickStart);
        else framesRef.current.gap();
      }
      const near = end > 0 && t >= end - 15;
      if (near !== nearEndRef.current) {
        nearEndRef.current = near;
        setNearEnd(near);
      }
      if (thumbRef.current && end) thumbRef.current.style.left = `${(Math.min(t, end) / end) * 100}%`;
      if (label.current) {
        label.current.textContent = phoneRef.current ? fmtClock(t, end) : fmt(t);
      }
    };
    raf = requestAnimationFrame(tick);
    // the position, kept in the history entry every 2 s and when the page goes away
    const keep = () => stageMeta.current && savePosition(mvId, timeRef.current);
    const keeper = window.setInterval(keep, 2000);
    const onHide = () => document.visibilityState === "hidden" && keep();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", keep);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      window.clearInterval(keeper);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", keep);
      stage.controls.removeEventListener("start", onDrag);
      taps.dispose();
      stage.dispose();
    };
  }, [source, params, mvId]);

  // the first load's cover fades out once everything's in (or it failed)
  useEffect(() => {
    if (loading && !error) return;
    setGatePhase("fading");
    const id = window.setTimeout(() => setGatePhase("done"), GATE_FADE_MS);
    return () => window.clearTimeout(id);
  }, [loading, error]);

  // the crash guard (diagnostics.ts): a visit that died on screen last time (an iPhone out of memory) is said here
  useEffect(() => {
    const guard = new CrashGuard(`mv ${mvId}`, "mv", (report) => setCrashNote(report));
    crashGuardRef.current = guard;
    return () => {
      guard.stop();
      crashGuardRef.current = null;
    };
  }, [mvId]);

  // the audio holding playback up: "Loading audio" after a moment, then the offer to play without it
  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    let grace = 0, slow = 0;
    const waiting = () => {
      if (!playingRef.current || wall.current) return;
      window.clearTimeout(grace);
      window.clearTimeout(slow);
      grace = window.setTimeout(() => setAudioWait("waiting"), AUDIO_WAIT_GRACE_MS);
      slow = window.setTimeout(() => setAudioWait("slow"), AUDIO_SLOW_MS);
    };
    const going = () => {
      window.clearTimeout(grace);
      window.clearTimeout(slow);
      setAudioWait(false);
    };
    a.addEventListener("waiting", waiting);
    for (const ev of ["playing", "pause", "emptied", "error"]) a.addEventListener(ev, going);
    return () => {
      going();
      a.removeEventListener("waiting", waiting);
      for (const ev of ["playing", "pause", "emptied", "error"]) a.removeEventListener(ev, going);
    };
  }, [vocal]);
  const playSilently = () => {
    noAudio.current = true;
    setSilent(true);
    setAudioWait(false);
    audio.current?.pause();
    startWall(timeRef.current);
  };

  // the look-around tip: a moment after the view goes to a free camera, once per few visits (LookTip.tsx)
  useEffect(() => {
    if (lookTip !== "due" || mode !== "free" || gatePhase !== "done") return;
    const id = window.setTimeout(() => {
      noteLookTipShown();
      setLookTip("shown");
    }, LOOK_TIP_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [lookTip, mode, gatePhase]);
  useEffect(() => {
    if (lookTip === "shown") {
      const id = window.setTimeout(() => setLookTip("leaving"), LOOK_TIP_MS);
      return () => window.clearTimeout(id);
    }
    if (lookTip === "leaving") {
      const id = window.setTimeout(() => setLookTip("no"), 300);
      return () => window.clearTimeout(id);
    }
  }, [lookTip]);

  // "Up next": the song list's next MV (pjsk_mv_index.json, the front page's Project SEKAI tab), near the end
  useEffect(() => {
    if (!nearEnd || upNext) return;
    let live = true;
    loadMvIndex()
      .then((d) => {
        const mvs = d.mvs;
        const i = mvs.findIndex((m) => m[0] === Number(mvId));
        const next = i >= 0 ? mvs[(i + 1) % mvs.length] : null;
        if (live && next && next[0] !== Number(mvId)) setUpNext({ id: next[0], title: next[2] ?? next[1] });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [nearEnd, upNext, mvId]);

  const showCaptureStatus = useCallback((text: string, error = false) => setCaptureNote({ text, error }), []);
  useEffect(() => {
    if (!captureNote) return;
    const id = window.setTimeout(() => setCaptureNote(null), captureNote.error ? 8000 : 4000);
    return () => window.clearTimeout(id);
  }, [captureNote]);
  /** The MV stage as screenshots and MP4 export see a stage (captureStage.ts): update poses and draws. */
  const exportStage = useMemo<ExportStage | null>(() => {
    const stage = stageRef.current;
    if (!stage || loading) return null;
    return {
      renderer: stage.renderer,
      camera: stage.camera,
      renderOnce: (opts) => stage.renderOnce(opts),
      resize: () => stage.resize(),
      getCameraSnapshot: () => stage.getCameraSnapshot(),
      update: (t) => {
        stage.update(t);
        stage.render();
      },
    };
  }, [loading, stageGen]);
  // the Export dialog's render without the dialog, as the live viewer's __liveExport (scripts, headless checks): a silent
  // H.264 MP4 of [start, end] as base64
  useEffect(() => {
    const w = window as unknown as { __mvExport?: (o: { start: number; end: number; width: number; height: number; fps: number }) => Promise<string> };
    if (!exportStage) return;
    w.__mvExport = async (o) => {
      const restore = timeRef.current;
      if (playingRef.current) pause();
      exportingRef.current = true;
      try {
        const res = await exportLiveVideo(exportStage, { ...o, codec: "avc", quality: "high", includeAudio: false, ready: (t) => stageRef.current?.readyAt(t) ?? true });
        const bytes = new Uint8Array(await res.blob!.arrayBuffer());
        let bin = "";
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(bin);
      } finally {
        exportingRef.current = false;
        seek(restore);
      }
    };
    return () => {
      delete w.__mvExport;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exportStage]);
  const captureFileName = (from: number, to?: number) =>
    [`pjsk-mv-${mvId}`, (meta?.title ?? meta?.name ?? "").replace(/[\\/:*?"<>|\s]+/g, "_"), to !== undefined ? `${fmtClock(from, duration)}-${fmtClock(to, duration)}` : fmtClock(from, duration)]
      .filter(Boolean)
      .join("-")
      .replace(/:/g, "m");
  const openExport = () => {
    if (playingRef.current) pause();
    setGearOpen(false);
    setVideoExportOpen(true);
  };
  const openDiag = (on: boolean) => setShowDiag(on);
  /** What the MV has that isn't played yet, said once per MV (CLAUDE.md: leave it out and say so). */
  // (an mv.json packaged before its cut-ins' windows were exported has children but no `cutins`)
  const dataNotes = meta && meta.cutin.children.length > 0 && !meta.cutins?.length && !notesDismissed
    ? [`This MV's ${meta.cutin.children.length === 1 ? "cut-in isn't" : `${meta.cutin.children.length} cut-ins aren't`} played yet.`]
    : [];
  const dismissNotes = () => {
    setNotesDismissed(true);
    localStorage.setItem(notesKey, "1");
  };

  useEffect(() => {
    if (vocal) setQuery({ vocal });
  }, [vocal]);

  // ── keys, as LiveViewer's (the ? dialog lists them) ──
  const startSlow = () => {
    if (slowRef.current || loading) return;
    slowRef.current = { wasPlaying: playingRef.current };
    setSlowHeld(true);
    if (!playingRef.current) togglePlay();
  };
  const stopSlowRef = useRef(() => {});
  stopSlowRef.current = () => {
    const s = slowRef.current;
    if (!s) return;
    slowRef.current = null;
    setSlowHeld(false);
    if (!s.wasPlaying && playingRef.current) pause();
  };
  useEffect(() => {
    const onUp = (e: KeyboardEvent) => {
      if (e.key === "Shift") setShiftHeld(false);
      if (e.key.toLowerCase() === "z") stopSlowRef.current();
    };
    const onDown = (e: KeyboardEvent) => {
      if (e.key === "Shift") setShiftHeld(true);
      // on macOS a key held with Cmd never gets its keyup
      if (e.key === "Meta" || e.key === "Control") stopSlowRef.current();
    };
    const release = () => {
      setShiftHeld(false);
      stopSlowRef.current();
    };
    window.addEventListener("keyup", onUp);
    window.addEventListener("keydown", onDown);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("blur", release);
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (browserOpen) return; // the MVs list has the keyboard
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "?") {
        e.preventDefault();
        if (!e.repeat && (shortcutsOpen || !document.querySelector('[aria-modal="true"]'))) setShortcutsOpen((v) => !v);
        return;
      }
      if (shortcutsOpen) return;
      let handled = true;
      if (k === " ") togglePlay();
      else if (k === ",") step(-1);
      else if (k === ".") step(1);
      else if (k === "arrowleft") seekBy(-skipFor(e.shiftKey), e.repeat);
      else if (k === "arrowright") seekBy(skipFor(e.shiftKey), e.repeat);
      else if (k === "[" || k === "]") {
        const i = RATES.findIndex((r) => r >= rate - 1e-6);
        const j = Math.min(Math.max((i < 0 ? RATES.length - 1 : i) + (k === "]" ? 1 : -1), 0), RATES.length - 1);
        update({ rate: RATES[j] });
      } else if (k === "a") setPoint("A");
      else if (k === "b") setPoint("B");
      else if (k === "l") loopA !== null && loopB !== null && setLoopOn((v) => !v);
      else if (k === "c") clearLoop();
      else if (k === "m") update({ mirror: !mirror });
      else if (/^[1-5]$/.test(k)) setCamera(PRESETS[Number(k) - 1]);
      else if (k === "6") setCamera("mv");
      else if (k === "f") setFollow(null);
      else if (k === "t") update({ stage: !settings.stage });
      else if (k === "r" && !loading) openExport();
      else if (k === "g" && !e.repeat) openDiag(!showDiag);
      else if (k === "escape" && cleanView) showControls();
      else if (k === "h" && meta && !document.querySelector('[aria-modal="true"]')) {
        if (!e.repeat) (cleanView ? showControls : hideUi)();
      } else if (k === "z") {
        if (!e.repeat) startSlow();
      } else handled = false;
      if (handled) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const shortcutGroups = (): ShortcutGroup[] => [
    {
      title: "Playback",
      rows: [
        { what: "Play / pause", keys: [["Space"]] },
        { what: "Back / forward 5 s", keys: [["←"], ["→"]] },
        { what: "Back / forward 1 s", keys: [["Shift", "←"], ["Shift", "→"]] },
        { what: "Previous / next frame", keys: [[","], ["."]] },
        { what: "Slower / faster", keys: [["["], ["]"]] },
        { what: "Half speed while held", keys: [["Z"]] },
        { what: "Quarter speed while held", keys: [["Shift", "Z"]] },
      ],
    },
    {
      title: "Loop",
      rows: [
        { what: "Set loop start", keys: [["A"]] },
        { what: "Set loop end", keys: [["B"]] },
        { what: "Loop on / off", keys: [["L"]] },
        { what: "Clear the loop", keys: [["C"]] },
      ],
    },
    {
      title: "Camera",
      rows: [
        { what: "Front, back, left, right, top", keys: [["1"], ["5"]], range: true },
        { what: "The MV's own camera", keys: [["6"]] },
        { what: "Stop following", keys: [["F"]] },
      ],
    },
    {
      title: "View",
      rows: [
        { what: "Mirror", keys: [["M"]] },
        { what: "3D stage", keys: [["T"]] },
        { what: "Hide UI / show it again", keys: [["H"]] },
      ],
    },
    {
      title: "General",
      rows: [
        { what: "Export video (MP4)", keys: [["R"]] },
        { what: "Performance & diagnostics", keys: [["G"]] },
        { what: "Keyboard shortcuts", keys: [["?"]] },
      ],
    },
  ];
  const mouseHints = (): MouseHint[] => [{ view: "Camera presets", gestures: "Drag to orbit, right-drag to pan, wheel to zoom" }];
  const openShortcuts = (e: ReactMouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur(); // Space next is play/pause, not this button
    setShortcutsOpen(true);
  };

  const pct = (t: number) => `${duration ? (Math.max(0, t) / duration) * 100 : 0}%`;
  const scrubTo = (x: number) => {
    const el = scrubRef.current;
    if (!el || !duration) return;
    const r = el.getBoundingClientRect();
    seek(((x - r.left) / r.width) * duration);
  };
  const playLabel = playing ? "Pause (Space)" : "Play (Space)";
  const title = meta ? meta.title ?? meta.name : "";


  const label_ = (text: string, inPanel: boolean) => <span className={inPanel ? "" : "hidden wide:inline"}>{text}</span>;
  const speedButtons = RATES.map((r) => (
    <button
      key={r}
      onClick={() => update({ rate: r })}
      className={`rounded px-1.5 py-0.5 text-xs touch:px-3 touch:py-2 ${Math.abs(rate - r) < 1e-6 ? "bg-action-gradient text-white" : "bg-slate-800 text-slate-300 hover:bg-slate-700"}`}
    >
      {r}×
    </button>
  ));
  const loopControls = (inPanel: boolean) => (
    <>
      <button onClick={() => setPoint("A")} className="rounded bg-slate-800 px-1.5 py-0.5 hover:bg-slate-700 touch:min-h-9 touch:px-3 touch:py-2" aria-label={`Set loop start A (${fmt(loopA)})`}>
        A<span className={inPanel ? "" : "hidden wide:inline"}> {fmt(loopA)}</span>
      </button>
      <button onClick={() => setPoint("B")} className="rounded bg-slate-800 px-1.5 py-0.5 hover:bg-slate-700 touch:min-h-9 touch:px-3 touch:py-2" aria-label={`Set loop end B (${fmt(loopB)})`}>
        B<span className={inPanel ? "" : "hidden wide:inline"}> {fmt(loopB)}</span>
      </button>
      <button
        onClick={() => setLoopOn((v) => !v)}
        disabled={loopA === null || loopB === null}
        aria-label="Loop"
        className={`flex items-center gap-1 rounded px-1.5 py-0.5 disabled:opacity-40 touch:min-h-9 touch:px-3 touch:py-2 ${loopOn ? "bg-emerald-600 text-white" : "bg-slate-800 hover:bg-slate-700"}`}
      >
        <Repeat size={12} />
        {label_("Loop", inPanel)}
      </button>
      {(loopA !== null || loopB !== null) && (
        <button onClick={clearLoop} className="flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 hover:bg-slate-700 touch:min-h-9 touch:px-3 touch:py-2" title="Clear A, B and the loop (C)" aria-label="Clear loop">
          <X size={12} />
          {label_("Clear", inPanel)}
        </button>
      )}
    </>
  );

  const mirrorButton = (inPanel: boolean) => (
    <button
      onClick={() => update({ mirror: !mirror })}
      aria-label="Mirror"
      aria-pressed={mirror}
      className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-xs touch:min-h-9 touch:px-3 touch:py-2 ${mirror ? "bg-action-gradient text-white" : "bg-slate-800 hover:bg-slate-700"}`}
      title="Mirror (M)"
    >
      <FlipHorizontal2 size={12} />
      {label_("Mirror", inPanel)}
    </button>
  );

  return (
    // Wide screens: header, stage beside the side panel, transport along the bottom (a grid). Phones: the stage full
    // width at the top with the controls over it, then the side panel, and the page scrolls (LiveViewer's layout)
    <div
      ref={rootRef}
      className={
        fs || cleanView
          ? `fixed inset-0 z-50 bg-black ${chromeHidden && !cleanView ? "cursor-none" : ""}`
          : "min-h-dvh bg-[#0b0e14] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] text-slate-200 wide:grid wide:h-dvh wide:grid-cols-[minmax(0,1fr)_18rem] wide:grid-rows-[auto_minmax(0,1fr)_auto] wide:[grid-template-areas:'header_header'_'stage_panel'_'transport_transport']"
      }
    >
      <header className={`${fs || cleanView ? "hidden" : "flex"} min-w-0 items-center gap-2 border-b border-slate-800 px-3 py-2 text-sm wide:px-4 wide:[grid-area:header]`}>
        <HomeLink className={`relative -ml-1 rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white touch:p-2 ${TAP_MIN_44}`} />
        <span className="hidden shrink-0 font-medium text-action wide:inline">Project SEKAI MV</span>
        <button
          type="button"
          onClick={() => {
            if (playingRef.current) pause();
            setBrowserOpen(true);
          }}
          className={`relative flex shrink-0 items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-200 hover:bg-slate-700 touch:px-3 touch:py-2 ${TAP_MIN_44}`}
          title="Choose another MV"
        >
          <LayoutGrid size={12} /> MVs
        </button>
        <span className="min-w-0 truncate text-slate-400">
          {meta ? title : "Loading…"}
          {meta?.title && meta.title !== meta.name && <span className="ml-1.5 hidden font-jp text-slate-500 sm:inline">{meta.name}</span>}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={hideUi}
            disabled={!meta}
            className={`relative flex shrink-0 items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40 touch:px-3 touch:py-2 ${TAP_MIN_44}`}
            title="Hide UI for a clean view (H)"
            aria-label="Hide UI"
          >
            <EyeOff size={12} />
            <span className="hidden md:inline">Hide UI</span>
          </button>
          <ScreenshotPopover stage={exportStage} fileName={() => captureFileName(timeRef.current)} onStatus={showCaptureStatus} />
          <button
            type="button"
            onClick={openExport}
            disabled={loading}
            className={`relative flex shrink-0 items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40 touch:px-3 touch:py-2 ${TAP_MIN_44}`}
            title="Export offline MP4 video with audio (R)"
          >
            <Film size={12} />
            <span className="hidden sm:inline">Export MP4</span>
          </button>
          <ShareButton liveId={String(Number(mvId))} param="mv" what="MV" title={title || undefined} getTime={() => timeRef.current} />
        </div>
        {cast.length > 0 && (
          <span className="hidden shrink-0 text-xs text-slate-500 wide:inline">
            dancers {dancersReady}/{cast.filter(Boolean).length}
          </span>
        )}
      </header>

      <div
        onPointerDown={overlay ? (e) => (e.pointerType !== "touch" || e.target !== stageRef.current?.renderer.domElement) && pokeChrome() : undefined}
        onPointerMove={overlay ? (e) => e.pointerType === "mouse" && pokeChrome() : undefined}
        className={fs || cleanView ? "absolute inset-0" : `sticky top-0 z-20 bg-[#0b0e14] ${phone ? "short:relative" : "short:static wide:contents"}`}
      >
        <div
          // a click on the black bars round the picture ends Hide UI, and a tap there shows or hides the controls
          onClick={(e) => {
            if (e.target !== e.currentTarget) return;
            if (cleanView) return showControls();
            if (!overlay || gearOpen) return;
            (chromeHidden ? pokeChrome : hideChrome)();
          }}
          className={
            fs || cleanView
              ? "absolute inset-0 bg-black"
              : `relative aspect-video max-h-[75dvh] w-full bg-black ${phone ? "short:max-h-[calc(100dvh-3.5rem)]" : "short:max-h-[calc(100dvh-9.5rem)]"} wide:aspect-auto wide:max-h-none wide:min-w-0 wide:[grid-area:stage]`
          }
        >
          <div ref={holder} className="absolute inset-0" />
          {error && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 p-6 text-center text-sm text-red-300">
              <p>
                Couldn't load this MV: {error}{" "}
                <a href={`${BASE}?tab=sekai`} className="text-action underline hover:text-fg">
                  All Project SEKAI MVs
                </a>
              </p>
            </div>
          )}
          {gatePhase !== "done" && (
            // the first load, as the live viewer's: black until everything's in, a bar of what's done and what it's
            // waiting for, then a fade into the MV
            <div
              className={`absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-black transition-opacity ${gatePhase === "fading" ? "pointer-events-none opacity-0" : ""}`}
              style={{ transitionDuration: `${GATE_FADE_MS}ms` }}
              role="progressbar"
              aria-label="Loading the MV"
              aria-valuemin={0}
              aria-valuemax={progress.total || 1}
              aria-valuenow={progress.done}
              aria-valuetext={progress.waiting ? `Loading ${progress.waiting}` : "Loading"}
            >
              <div className="max-w-[80%] truncate px-3 text-sm text-slate-300">{title}</div>
              <div className="h-1.5 w-[min(18rem,70%)] overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full bg-action-gradient transition-[width] duration-300"
                  style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }}
                />
              </div>
              <div className="flex w-[min(18rem,70%)] justify-between gap-3 text-xs text-slate-400">
                <span className="truncate">{meta ? `Loading ${progress.waiting || "the MV"}…` : "Loading the MV…"}</span>
                {progress.total > 0 && <span className="shrink-0 tabular-nums">{progress.done} / {progress.total}</span>}
              </div>
            </div>
          )}
          {/* top left: the keyboard shortcuts (?), then what's on (speed, loop, no audio) */}
          <div className={`pointer-events-none absolute flex flex-wrap gap-1.5 text-xs ${cleanView ? "hidden" : ""} ${fs ? SAFE_TOP_LEFT : phone ? "left-3 top-12 max-w-[55%]" : "left-3 top-3"}`}>
            <button
              onClick={openShortcuts}
              className={`rounded bg-black/60 px-1.5 py-0.5 text-slate-200 transition-opacity duration-300 hover:bg-black/80 touch:hidden ${chromeHidden ? "opacity-0" : "pointer-events-auto"}`}
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
            >
              <Keyboard size={14} />
            </button>
            {playRate !== 1 && (
              <span className="rounded bg-black/70 px-1.5 py-0.5 text-action">
                {playRate}×{slowHeld && " (holding Z)"}
              </span>
            )}
            {mirror && <span className="rounded bg-black/70 px-1.5 py-0.5 text-action">Mirrored</span>}
            {loopOn && <span className="rounded bg-black/70 px-1.5 py-0.5 text-emerald-300">Loop</span>}
            {follow !== null && <span className="rounded bg-black/70 px-1.5 py-0.5 text-action">Following dancer {follow + 1}</span>}
            {audioWait && !phone && <span className="rounded bg-black/70 px-1.5 py-0.5 text-slate-300">Loading audio…</span>}
            {silent && playing && <span className="rounded bg-black/70 px-1.5 py-0.5 text-rose-300">No audio (playing silently)</span>}
          </div>
          <SeekFlash flash={seekFlash} />
          {/* top right: the cameras, as the live viewer's camera row (and full screen, off phones) */}
          <div className={`pointer-events-none absolute flex flex-wrap justify-end gap-1 text-xs transition-opacity duration-300 ${cleanView ? "hidden" : ""} ${fs ? SAFE_TOP_RIGHT : "left-3 right-3 top-3"} ${chromeHidden ? "opacity-0" : "[&>*]:pointer-events-auto"}`}>
            {PRESETS.map((c, i) => (
              <button
                key={c}
                onClick={() => setCamera(c)}
                aria-pressed={camera === c && !cameraMoved}
                className={`relative rounded px-2 py-0.5 capitalize touch:py-2 ${TAP_MIN_44} ${phone ? "" : "touch:px-3"} ${camera === c && !cameraMoved ? "bg-action-gradient text-white" : "bg-black/60 text-slate-200 hover:bg-black/80"}`}
                title={`Camera: ${c} (${i + 1})`}
              >
                {c}
              </button>
            ))}
            <button
              onClick={() => setCamera("mv")}
              aria-pressed={camera === "mv"}
              className={`relative rounded px-2 py-0.5 touch:py-2 ${TAP_MIN_44} ${phone ? "" : "touch:px-3"} ${camera === "mv" ? "bg-action-gradient text-white" : "bg-black/60 text-slate-200 hover:bg-black/80"}`}
              title="The MV's own camera (6)"
            >
              MV
            </button>
            {!phone && (
              <button
                onClick={toggleFullscreen}
                className="rounded bg-black/60 px-2 text-slate-200 hover:bg-black/80 touch:px-3"
                title={fs ? "Exit full screen" : "Full screen"}
                aria-label={fs ? "Exit full screen" : "Full screen"}
              >
                {fs ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            )}
          </div>
          {phone && !cleanView && (
            // phones: back, play / pause and forward in the middle of the picture, as in the YouTube app
            <div className={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-8 ${chromeHidden ? "[&>button]:opacity-0" : "[&>*]:pointer-events-auto"} [&>button]:transition-opacity [&>button]:duration-300`}>
              <SkipButton large seconds={-skipStep} onClick={(e) => seekBy(-skipFor(e.shiftKey || shiftHeld))} />
              {loading ? (
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/35" role="status" aria-label="Loading MV">
                  <span className="h-7 w-7 animate-spin rounded-full border-[3px] border-action border-t-transparent" />
                </span>
              ) : (
                <button
                  onClick={togglePlay}
                  className="relative flex h-14 w-14 items-center justify-center rounded-full bg-black/35 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]"
                  aria-label={playLabel}
                >
                  {audioWait && <span className="pointer-events-none absolute inset-0 animate-spin rounded-full border-[3px] border-action border-t-transparent" />}
                  {playing ? <Pause size={30} fill="currentColor" /> : <Play size={30} fill="currentColor" className="translate-x-0.5" />}
                </button>
              )}
              <SkipButton large seconds={skipStep} onClick={(e) => seekBy(skipFor(e.shiftKey || shiftHeld))} />
            </div>
          )}
          {(lookTip === "shown" || lookTip === "leaving") && <LookTip touch={isTouch()} leaving={lookTip === "leaving"} />}
          {upNext && nearEnd && settings.upNext && !cleanView && (
            // the next song's jacket and title; X turns the card off (View's Up next turns it back on)
            <div
              className={`absolute z-20 flex max-w-[min(22rem,calc(100%-1.5rem))] items-center gap-1 rounded-lg bg-black/75 p-1.5 text-xs text-slate-200 shadow-lg backdrop-blur transition-opacity duration-300 ${
                fs ? "left-[max(0.75rem,env(safe-area-inset-left))] top-[calc(max(0.75rem,env(safe-area-inset-top))+3.25rem)]" : phone ? "left-3 top-24" : "left-3 top-12"
              } ${chromeHidden ? "pointer-events-none opacity-0" : ""}`}
            >
              <a href={`${BASE}live.html?mv=${upNext.id}`} className="group flex min-w-0 items-center gap-2.5 pr-1">
                <img
                  src={assetUrl(`/assets/pjsk/jacket/${upNext.id}.webp`)}
                  alt=""
                  width={256}
                  height={256}
                  className="h-12 w-12 shrink-0 rounded bg-slate-800 object-cover"
                  onError={(e) => (e.currentTarget.style.visibility = "hidden")}
                />
                <span className="min-w-0">
                  <span className="block text-[11px] font-medium uppercase tracking-wide text-action">Up next</span>
                  <span className="block truncate text-sm font-medium text-white group-hover:underline group-hover:underline-offset-4">{upNext.title}</span>
                </span>
              </a>
              <button
                type="button"
                onClick={() => update({ upNext: false })}
                className={`relative shrink-0 self-start rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white ${TAP_MIN_44}`}
                aria-label="Turn off Up next"
                title="Turn off Up next (View: Up next turns it back on)"
              >
                <X size={14} />
              </button>
            </div>
          )}
          {showDiag && (
            <MvDiagnostics
              stage={stageRef.current}
              frames={framesRef.current}
              fpsCap={settings.fps}
              extra={() => ({ mv: mvId, vocal, cast, t: timeRef.current, settings, camera, follow, hidden })}
              onClose={() => setShowDiag(false)}
            />
          )}
          {(crashNote || audioWait === "slow" || (dataNotes.length > 0 && gatePhase === "done")) && !cleanView && (
            <div className={`absolute left-1/2 z-10 flex w-max max-w-[90%] -translate-x-1/2 flex-col items-center gap-2 text-xs ${fs ? "top-[calc(env(safe-area-inset-top)+3.5rem)]" : "top-14"}`}>
              {crashNote && (
                <div className="flex items-center gap-2 rounded-lg bg-slate-900/95 py-1 pl-3 pr-1 text-slate-200 shadow-lg ring-1 ring-slate-700">
                  <span>The viewer closed unexpectedly last time (probably out of memory).</span>
                  <button onClick={() => setShowDiag(true)} className="rounded px-2 py-1 font-medium text-action hover:bg-slate-800 touch:py-2">
                    Details
                  </button>
                  <button onClick={() => setCrashNote(null)} className="p-1.5 text-slate-500 hover:text-slate-200" aria-label="Dismiss">
                    <X size={13} />
                  </button>
                </div>
              )}
              {audioWait === "slow" && (
                // the picture waits for the sound, as a video player does; going on without it is the viewer's choice
                <div className="flex items-center gap-2 rounded-lg bg-slate-900/95 py-1 pl-3 pr-1 text-slate-200 shadow-lg ring-1 ring-slate-700">
                  <span>The audio is taking a while to load</span>
                  <button onClick={playSilently} className="rounded px-2 py-1 font-medium text-action hover:bg-slate-800 touch:py-2">
                    Play without sound
                  </button>
                </div>
              )}
              {dataNotes.length > 0 && gatePhase === "done" && (
                <div className="flex items-center gap-2 rounded-lg bg-slate-900/95 py-1 pl-3 pr-1 text-slate-200 shadow-lg ring-1 ring-slate-700">
                  <div className="py-0.5">
                    {dataNotes.map((n) => (
                      <p key={n}>{n}</p>
                    ))}
                  </div>
                  <button onClick={dismissNotes} className="ml-auto p-1.5 text-slate-500 hover:text-slate-200" aria-label="Dismiss">
                    <X size={13} />
                  </button>
                </div>
              )}
            </div>
          )}
          {homeTip && fs === "fake" && (
            <div className="absolute left-1/2 top-[calc(env(safe-area-inset-top)+3.5rem)] z-10 flex w-max max-w-[90%] -translate-x-1/2 items-center gap-2 rounded-lg bg-slate-900/95 py-1 pl-3 pr-1 text-xs text-slate-200 shadow-lg ring-1 ring-slate-700">
              <span>For true full screen, add this page to your Home Screen (Share → Add to Home Screen).</span>
              <button
                onClick={dismissHomeTip}
                className="p-1.5 text-slate-500 hover:text-slate-200"
                aria-label="Dismiss"
              >
                <X size={13} />
              </button>
            </div>
          )}
        </div>

        <footer
          className={`${cleanView ? "hidden" : ""} ${
            overlay
              ? `absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t to-transparent transition-opacity duration-300 ${
                  phone ? "flex flex-col from-black/80 via-black/45 pt-5" : "from-black/90 via-black/60 pt-10"
                } ${fs ? SAFE_BOTTOM : "px-3"} ${chromeHidden ? "pointer-events-none opacity-0" : ""}`
              : "border-t border-slate-800 px-3 py-2 wide:px-4 wide:[grid-area:transport]"
          }`}
        >
          <div
            ref={scrubRef}
            className={`relative cursor-pointer touch-none ${phone ? "order-last h-7" : "h-7 touch:h-10"}`}
            onPointerDown={(e) => {
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              scrubTo(e.clientX);
            }}
            onPointerMove={(e) => e.buttons & 1 && scrubTo(e.clientX)}
            role="slider"
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(timeRef.current)}
          >
            <div className={`absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded ${phone ? "bg-white/30" : "bg-slate-800"}`} />
            {loopA !== null && loopB !== null && (
              <div
                className={`absolute top-1/2 h-3 -translate-y-1/2 rounded ${loopOn ? "bg-emerald-500/50" : "bg-emerald-500/20"}`}
                style={{ left: pct(loopA), width: `calc(${pct(loopB)} - ${pct(loopA)})` }}
              />
            )}
            <div ref={thumbRef} className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow touch:h-5 touch:w-5" style={{ left: pct(timeRef.current) }} />
          </div>
          {/* phones: one row like YouTube's mobile player (time … gear, full screen; play and the skips are in the
              middle of the picture, the frame steps and loop behind the gear); elsewhere the row wraps */}
          <div className={`relative flex items-center gap-x-1 gap-y-1 text-sm wide:gap-x-3 wide:gap-y-2 ${phone ? "flex-nowrap" : "mt-1 flex-wrap"}`}>
            {!phone && (
              <>
                <SkipButton seconds={-skipStep} onClick={(e) => seekBy(-skipFor(e.shiftKey || shiftHeld))} />
                <button onClick={() => step(-1)} className="text-slate-300 hover:text-white touch:p-2.5" aria-label="Previous frame">
                  <StepBack size={18} />
                </button>
                <button onClick={togglePlay} disabled={loading} className="text-white disabled:opacity-40 touch:p-2.5" aria-label={playLabel}>
                  {playing ? <Pause size={22} /> : <Play size={22} />}
                </button>
                <button onClick={() => step(1)} className="text-slate-300 hover:text-white touch:p-2.5" aria-label="Next frame">
                  <StepForward size={18} />
                </button>
                <SkipButton seconds={skipStep} onClick={(e) => seekBy(skipFor(e.shiftKey || shiftHeld))} />
              </>
            )}
            {phone ? (
              <span className={`shrink-0 text-[13px] font-medium tabular-nums text-white ${fs ? "pl-2 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]" : "rounded-full bg-black/50 px-2.5 py-1"}`}>
                <span ref={label}>{fmtClock(timeRef.current, duration)}</span>
                <span className="text-white/80"> / {fmtClock(duration, duration)}</span>
              </span>
            ) : (
              <span className="shrink-0 font-mono text-xs text-slate-400">
                <span ref={label}>{fmt(timeRef.current)}</span>
                <span className="hidden wide:inline"> / {fmt(duration).replace(/\.\d$/, "")}</span>
              </span>
            )}
            {/* phones: speed, loop, mute and the frame steps behind a gear, so the row is just playback */}
            <div ref={gearRef} className="ml-auto wide:hidden">
              <button
                onClick={() => setGearOpen((v) => !v)}
                aria-label="Speed, loop and tools"
                aria-expanded={gearOpen}
                className={`relative flex items-center gap-1 rounded ${phone ? "p-2" : "p-2.5"} ${TAP_MIN_44} ${gearOpen ? "bg-slate-700 text-white" : phone ? "text-white" : "text-slate-300"}`}
              >
                {!phone && Math.abs(rate - 1) > 1e-6 && <span className="font-mono text-xs text-action">{rate}×</span>}
                {!phone && loopOn && <Repeat size={12} className="text-emerald-400" />}
                {muted && <VolumeX size={12} className="text-slate-400" />}
                <Settings size={18} />
              </button>
              {gearOpen && (
                <div
                  role="dialog"
                  aria-label="Speed, loop and tools"
                  className={`absolute right-0 z-30 w-[min(20rem,calc(100vw-1.5rem))] space-y-3 ${fs ? "bottom-full mb-2" : "top-full mt-2 short:bottom-full short:top-auto short:mb-0 short:mt-0"} max-h-[calc(100dvh-4rem)] overflow-y-auto rounded-lg bg-slate-900/95 p-3 text-xs text-slate-300 shadow-2xl ring-1 ring-slate-700`}
                >
                  <div>
                    <div className="mb-1.5 font-medium text-slate-400">Speed</div>
                    <SpeedSlider rate={rate} onChange={(r) => update({ rate: r })} />
                  </div>
                  <div>
                    <div className="mb-1.5 font-medium text-slate-400">Loop</div>
                    <div className="flex flex-wrap items-center gap-1">{loopControls(true)}</div>
                  </div>
                  <div>
                    <div className="mb-1.5 font-medium text-slate-400">Frame</div>
                    <div className="flex items-center gap-1">
                      <button onClick={() => step(-1)} className="flex min-h-9 items-center gap-1 rounded bg-slate-800 px-3 py-2 hover:bg-slate-700" aria-label="Previous frame">
                        <StepBack size={13} />
                        Previous
                      </button>
                      <button onClick={() => step(1)} className="flex min-h-9 items-center gap-1 rounded bg-slate-800 px-3 py-2 hover:bg-slate-700" aria-label="Next frame">
                        Next
                        <StepForward size={13} />
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      onClick={() => update({ muted: !muted })}
                      className={`flex min-h-9 items-center gap-1 rounded px-3 py-2 text-xs ${muted ? "bg-slate-600 text-white" : "bg-slate-800 hover:bg-slate-700"}`}
                    >
                      {muted || volume === 0 ? <VolumeX size={12} /> : <Volume2 size={12} />}
                      {muted ? "Unmute" : "Mute"}
                    </button>
                    {mirrorButton(true)}
                    <button
                      onClick={openExport}
                      disabled={loading}
                      className="flex min-h-9 items-center gap-1 rounded bg-slate-800 px-3 py-2 text-xs hover:bg-slate-700 disabled:opacity-40"
                    >
                      <Download size={11} className="text-action" />
                      Export
                    </button>
                  </div>
                </div>
              )}
            </div>
            <div className="hidden items-center gap-1 wide:flex">{speedButtons}</div>
            <div className="hidden items-center gap-1 text-xs wide:flex">{loopControls(false)}</div>
            <div className="hidden items-center gap-x-2 wide:flex wide:gap-x-3">
              {mirrorButton(false)}
              <button
                onClick={openExport}
                aria-label="Export MP4"
                disabled={loading}
                className="flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-xs hover:bg-slate-700 disabled:opacity-40 touch:min-h-9 touch:px-3 touch:py-2"
                title="Render and export an MP4 video offline with audio (R)"
              >
                <Download size={11} className="text-action" />
                <span className="hidden wide:inline">Export</span>
              </button>
            </div>
            <div className={`flex items-center ${phone ? "gap-0" : "ml-auto gap-2"}`}>
              <div className="hidden items-center gap-1.5 wide:flex">
                <button onClick={() => update({ muted: !muted })} className={`relative text-slate-300 hover:text-white touch:p-2.5 ${TAP_MIN_44}`} aria-label={muted ? "Unmute" : "Mute"}>
                  {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
                </button>
                <GameRange
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => update({ volume: Number(e.target.value), muted: false })}
                  className="w-20"
                  aria-label="Volume"
                />
              </div>
              {phone && (
                <button
                  onClick={toggleFullscreen}
                  className={`relative ml-0.5 p-2 text-white ${TAP_MIN_44} ${fs ? "" : "rounded-full bg-black/50"}`}
                  title={fs ? "Exit full screen" : "Full screen"}
                  aria-label={fs ? "Exit full screen" : "Full screen"}
                >
                  {fs ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
                </button>
              )}
            </div>
          </div>
        </footer>
      </div>

      <aside className={`${fs || cleanView ? "hidden" : "flex"} flex-col border-t border-slate-800 text-sm wide:min-h-0 wide:overflow-y-auto wide:border-l wide:border-t-0 wide:[grid-area:panel]`}>
        <section className="border-b border-slate-800 px-3 py-2">
          <div className="mb-1 flex items-center font-medium text-slate-300">
            Dancers
            {cast.some((c, i) => c !== defaults[i]) && (
              <button
                onClick={() => {
                  setCast(defaults);
                  setQuery({ cast: castToken(defaults) });
                  defaults.forEach((c, i) => void stageRef.current?.setCostume(i, c));
                }}
                className="ml-auto text-xs font-normal text-slate-400 hover:text-white"
                title="Every position back to its default dancer"
              >
                Reset cast
              </button>
            )}
          </div>
          {meta && !loading ? (
            <DancersPanel
              dancing={dancingPositions(meta)}
              cast={cast}
              defaults={defaults}
              catalog={catalog}
              stage={stageRef.current}
              onChange={(position, costume) => {
                const next = cast.map((c, i) => (i === position ? costume : c));
                setCast(next);
                setQuery({ cast: castToken(next) });
                void stageRef.current?.setCostume(position, costume);
                // an emptied position isn't hidden or followed any more
                if (!costume) {
                  if (hidden.includes(position)) setHidden(hidden.filter((x) => x !== position));
                  if (follow === position) setFollow(null);
                }
              }}
              hidden={hidden}
              follow={follow}
              onToggleHidden={toggleHidden}
              onSolo={solo}
              onFollow={setFollow}
            />
          ) : (
            <div className="py-1 text-xs text-slate-500">Loading…</div>
          )}
        </section>
        {meta && meta.vocals.length > 0 && (
          <section className="border-b border-slate-800 px-3 py-2">
            <div className="mb-1 font-medium text-slate-300">Vocal</div>
            <ul className="-mx-3" role="radiogroup" aria-label="Vocal">
              {meta.vocals.map((v) => (
                <li key={v.assetbundleName}>
                  <button
                    role="radio"
                    aria-checked={v.assetbundleName === vocal}
                    onClick={() => changeVocal(v.assetbundleName)}
                    className={`flex w-full min-w-0 items-baseline gap-2 px-3 py-1.5 text-left touch:py-2.5 ${v.assetbundleName === vocal ? "bg-action/15 text-action" : "text-slate-200 hover:bg-slate-800/60"}`}
                  >
                    <span className="shrink-0">{v.caption ?? vocalTypeLabel(v.type)}</span>
                    <span className={`min-w-0 truncate text-xs ${v.assetbundleName === vocal ? "text-action/80" : "text-slate-400"}`}>
                      {v.singers?.join(", ") ?? vocalSingers(v.characters)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <section className="space-y-1.5 border-b border-slate-800 px-3 py-2 text-xs text-slate-300 touch:space-y-3 touch:py-3 touch:text-sm">
          <div className="text-sm font-medium text-slate-300">View</div>
          <LabeledCheckbox
            label="3D stage"
            shortcut="T"
            title="The MV's stage from the game, lit as the MV lights it. Off: a plain floor"
            checked={settings.stage}
            onChange={(v) => update({ stage: v })}
          />
          <LabeledCheckbox
            label="Effects"
            title="The MV's particles and effect meshes (3D stage)"
            checked={settings.effects}
            disabled={!settings.stage}
            onChange={(v) => update({ effects: v })}
          />
          <LabeledCheckbox
            label="Post effects"
            title="The MV's bloom, colour grading, depth of field and lens flares (3D stage)"
            checked={settings.post}
            disabled={!settings.stage}
            onChange={(v) => update({ post: v })}
          />
          <LabeledCheckbox
            label="Skirt & hair motion"
            title="Skirts, hair and accessories swaying with the dance"
            checked={settings.cloth}
            onChange={(v) => update({ cloth: v })}
          />
          <LabeledCheckbox
            label="Camera glide"
            title="The view keeps moving a little after you let go. Off: it stops right where you let go"
            checked={settings.glide}
            onChange={(v) => update({ glide: v })}
          />
          <LabeledCheckbox
            label="Up next"
            title="The next MV, with its jacket, near the end of this one"
            checked={settings.upNext}
            onChange={(v) => update({ upNext: v })}
          />
          {!!meta?.cutins?.length && (
            <LabeledCheckbox
              label="Cut-ins"
              title="The short solo scenes the game plays in this MV for a player who has their card"
              checked={settings.cutIns}
              onChange={(v) => update({ cutIns: v })}
            />
          )}
          <LabeledSelect
            label="Resolution"
            title="Render at a fraction of the screen's resolution"
            value={settings.resolution}
            options={[
              { value: 1, label: "Full" },
              { value: 0.75, label: "75%" },
              { value: 0.5, label: "50%" },
            ]}
            onChange={(v) => update({ resolution: v })}
          />
          <LabeledSelect
            label="Frame rate"
            title="Draw at most this many frames per second (saves battery)"
            value={settings.fps}
            options={[
              { value: 0, label: "No limit" },
              { value: 60, label: "60 fps" },
              { value: 30, label: "30 fps" },
            ]}
            onChange={(v) => update({ fps: v })}
          />
        </section>
        <section className="px-3 py-2 text-xs leading-5 text-slate-500">
          <button onClick={openShortcuts} className="flex items-center gap-1.5 text-slate-400 hover:text-white touch:hidden">
            <Keyboard size={13} />
            Keyboard shortcuts <Keycap k="?" aria-hidden="true" />
          </button>
          <div className="hidden touch:block">Drag to orbit, pinch to zoom, drag with two fingers to pan (on a camera preset, not the MV camera).</div>
          <div className="mt-2 flex flex-wrap gap-2">
            <ReloadLatestFilesButton
              className="flex items-center gap-1.5 rounded bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700 hover:text-white touch:py-2"
              iconSize={12}
            />
            <button
              onClick={(e) => {
                e.currentTarget.blur(); // Space next is play/pause, not this button
                openDiag(!showDiag);
                // phones: the side panel sits below the stage, where the panel opens; bring the stage into view
                if (!showDiag) holder.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
              }}
              aria-pressed={showDiag}
              title="Frame rate, GPU, memory and why playback is slow, with a report you can copy (G)"
              className={`flex items-center gap-1.5 rounded px-2 py-1 touch:py-2 ${showDiag ? "bg-action/20 text-action" : "bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white"}`}
            >
              <Gauge size={12} />
              Performance &amp; diagnostics
            </button>
          </div>
        </section>
      </aside>

      {/* how to get the controls back, for a moment: then the picture is clean (a tap or click brings them back) */}
      {cleanView && (
        <div
          role="status"
          className="pointer-events-none fixed left-1/2 top-[max(1rem,env(safe-area-inset-top))] z-50 -translate-x-1/2 animate-hint-fade whitespace-nowrap rounded-full bg-black/60 px-3 py-1.5 text-xs text-slate-100 backdrop-blur"
        >
          {isTouch() ? "Tap to show the controls" : "Click or press Esc to show the controls"}
        </div>
      )}

      {captureNote && (
        <div
          role="status"
          className={`fixed left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs shadow-xl backdrop-blur-md ${
            cleanView ? "bottom-4" : "bottom-16"
          } ${captureNote.error ? "border-rose-700 bg-rose-950/95 text-rose-200" : "border-slate-700 bg-slate-950/90 text-slate-200"}`}
        >
          <span className="truncate">{captureNote.text}</span>
          <button type="button" onClick={() => setCaptureNote(null)} className="shrink-0 text-slate-400 hover:text-white" aria-label="Dismiss">
            <X size={12} />
          </button>
        </div>
      )}

      <VideoExportDialog
        open={videoExportOpen}
        onClose={() => setVideoExportOpen(false)}
        stage={exportStage}
        portrait={false}
        phone={phone}
        duration={duration}
        currentTime={timeRef.current}
        loopA={loopOn ? loopA : null}
        loopB={loopOn ? loopB : null}
        currentSong={meta ? { start: 0, end: duration, label: title } : null}
        audioUrl={vocal ? source.vocalUrl(vocal) : null}
        subs={null}
        subMode="off"
        fileName={captureFileName}
        ready={(t) => !loading && (stageRef.current?.readyAt(t) ?? true)}
        onBeginExport={() => {
          if (playingRef.current) pause();
          exportingRef.current = true;
        }}
        onEndExport={(restore) => {
          exportingRef.current = false;
          seek(restore);
        }}
        onStatus={showCaptureStatus}
      />

      <MvBrowser open={browserOpen} current={Number(mvId)} onClose={() => setBrowserOpen(false)} />
      {shortcutsOpen && <ShortcutsDialog groups={shortcutGroups()} mouse={mouseHints()} onClose={() => setShortcutsOpen(false)} />}

      <audio
        ref={audio}
        src={vocal ? source.vocalUrl(vocal) : undefined}
        preload="auto"
        onEnded={() => {
          const a = audio.current;
          if (a && a.duration < duration) startWall(a.duration);
          else setPlay(false);
        }}
        onError={() => {
          noAudio.current = true;
          setSilent(true);
          // mid-song: carry on silently on wall time rather than freeze; a resume waiting on this vocal starts there
          if ((playingRef.current && !wall.current) || resumeAfterLoad.current) startWall(timeRef.current);
          resumeAfterLoad.current = false;
        }}
        onLoadedMetadata={() => {
          const a = audio.current;
          if (a) {
            a.playbackRate = a.defaultPlaybackRate = rateRef.current;
            a.muted = muted;
            a.volume = volume;
          }
          const t = pending.current;
          pending.current = null;
          if (a && t !== null && t < a.duration) a.currentTime = t;
          else if (t !== null) pending.current = t; // past the song: stays on wall time
          if (resumeAfterLoad.current) {
            resumeAfterLoad.current = false;
            play(t ?? timeRef.current);
          }
        }}
      />
    </div>
  );
}

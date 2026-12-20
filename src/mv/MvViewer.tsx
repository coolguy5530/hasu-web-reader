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
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { EyeOff, FlipHorizontal2, Keyboard, LayoutGrid, Maximize2, Minimize2, Pause, Play, Repeat, Settings, StepBack, StepForward, Volume2, VolumeX, X } from "lucide-react";
import { HomeLink } from "../components/HomeLink";
import { TAP_MIN_44 } from "../components/tapArea";
import { GameRange } from "../components/GameRange";
import { loadCostumeCatalog, type CostumeCatalog } from "../live/wardrobe";
import { isTouch } from "../live/LiveStage";
import { StageTaps } from "../live/stageTaps";
import ShareButton from "../live/ShareButton";
import { ShortcutsDialog, type MouseHint, type ShortcutGroup } from "../live/ShortcutsDialog";
import { fmt, fmtClock } from "../live/format";
import {
  DOUBLE_TAP_MS,
  HOME_TIP_STORAGE_KEY,
  RATES,
  SAFE_BOTTOM,
  SAFE_TOP_LEFT,
  SAFE_TOP_RIGHT,
  SeekFlash,
  SkipButton,
  SpeedSlider,
  fullscreenElement,
  skipFor,
  usePhone,
  useSeekFlash,
} from "../live/playerChrome";
import { DancersPanel } from "./DancersPanel";
import { MvSource } from "./source";
import { MvStage } from "./MvStage";
import { castToken, defaultCast, parseCast } from "./cast";
import { vocalSingers, vocalTypeLabel } from "./pjskNames";
import type { MvJson } from "./format";

const BASE = import.meta.env.BASE_URL;
const FRAME = 1 / 30;
const SETTINGS_KEY = "mv-viewer:settings";
type Settings = { rate: number; volume: number; muted: boolean; mirror: boolean };
const DEFAULTS: Settings = { rate: 1, volume: 1, muted: false, mirror: false };

function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") ?? {};
    return Object.fromEntries(Object.entries(DEFAULTS).map(([k, d]) => [k, typeof saved[k] === typeof d ? saved[k] : d])) as Settings;
  } catch {
    return DEFAULTS;
  }
}

function setQuery(patch: Record<string, string | null>) {
  const q = new URLSearchParams(window.location.search);
  for (const [k, v] of Object.entries(patch)) (v === null ? q.delete(k) : q.set(k, v));
  history.replaceState(null, "", `${window.location.pathname}?${q}`);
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
  const [mode, setModeState] = useState<"mv" | "free">("mv");
  const [loading, setLoading] = useState(true);
  const [cast, setCast] = useState<(string | null)[]>([]);
  const [defaults, setDefaults] = useState<(string | null)[]>([]);
  const [catalog, setCatalog] = useState<CostumeCatalog | null>(null);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const update = useCallback((p: Partial<Settings>) => setSettings((s) => ({ ...s, ...p })), []);
  useEffect(() => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)), [settings]);
  const { rate, volume, muted, mirror } = settings;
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
  const [fs, setFs] = useState<"native" | "fake" | null>(null);
  const [homeTip, setHomeTip] = useState(false);
  /** Hide UI: just the picture, until a tap, H or Escape */
  const [cleanView, setCleanView] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [gearOpen, setGearOpen] = useState(false);
  const gearRef = useRef<HTMLDivElement>(null);
  const overlay = fs !== null || phone;
  const [chromeShown, setChromeShown] = useState(true);
  const chromeTimerRef = useRef(0);
  const pokeChrome = useCallback(() => {
    setChromeShown(true);
    window.clearTimeout(chromeTimerRef.current);
    chromeTimerRef.current = window.setTimeout(() => setChromeShown(false), 3000);
  }, []);
  const hideChrome = useCallback(() => {
    window.clearTimeout(chromeTimerRef.current);
    setChromeShown(false);
  }, []);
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
    const sync = () => setFs((f) => (fullscreenElement() ? "native" : f === "native" ? null : f));
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
    };
  }, []);
  useEffect(() => {
    if (fs !== "fake") return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setFs(null);
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [fs]);
  useEffect(() => {
    if (overlay) pokeChrome();
  }, [fs, overlay, playing, pokeChrome]);
  const toggleFullscreen = () => {
    if (fs === "native") {
      const d = document as unknown as { exitFullscreen?: () => Promise<void>; webkitExitFullscreen?: () => void };
      void (d.exitFullscreen ?? d.webkitExitFullscreen)?.call(document);
      return;
    }
    if (fs === "fake") return setFs(null);
    const el = rootRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | undefined }) | null;
    if (!el) return;
    const fake = () => {
      setFs("fake");
      const homeScreen = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone;
      if (/iP(hone|od|ad)/.test(navigator.userAgent) && !homeScreen && !localStorage.getItem(HOME_TIP_STORAGE_KEY)) setHomeTip(true);
    };
    const req = el.requestFullscreen ?? el.webkitRequestFullscreen;
    if (!req) return fake();
    const done = req.call(el);
    // phones turn sideways like a video app (Android; browsers that can't lock refuse quietly)
    const lock = () => {
      if (isTouch()) (screen.orientation as { lock?: (o: string) => Promise<void> }).lock?.("landscape").catch(() => {});
    };
    if (done) done.then(lock, fake);
    else window.setTimeout(() => !fullscreenElement() && fake(), 150); // old WebKit returns nothing
  };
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
    const t = timeRef.current;
    audio.current?.pause();
    if (wall.current) pending.current = t;
    wall.current = null;
    setPlay(false);
  };
  const seek = (to: number) => {
    const t = Math.min(Math.max(0, to), duration || to);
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
    setQuery({ t: t > 0 ? t.toFixed(1) : null });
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
  const setMode = (m: "mv" | "free") => {
    setModeState(m);
    stageRef.current?.setCameraMode(m);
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
    if (a) a.volume = muted ? 0 : volume;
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
  clickRef.current = () => cleanView && showControls();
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
    const taps = new StageTaps(holder.current!, stage.renderer.domElement, stage.controls, (x, y, t) => tapRef.current(x, y, t), () => clickRef.current());
    let cancelled = false;
    (async () => {
      try {
        const [m, catalog] = await Promise.all([source.meta(), loadCostumeCatalog()]);
        if (cancelled) return;
        const v = m.vocals.find((x) => x.assetbundleName === params.get("vocal")) ?? m.vocals.find((x) => x.type === "sekai") ?? m.vocals[0] ?? null;
        setVocal(v?.assetbundleName ?? null);
        const defaults = defaultCast(m, v, catalog);
        const cast = parseCast(params.get("cast"), m.positions.length) ?? defaults;
        setQuery({ cast: castToken(cast) });
        setCatalog(catalog);
        setDefaults(defaults);
        setCast(cast);
        setMeta(m);
        document.title = `${m.title ?? m.name} — Project Sekai MV — Hasunosora Archive`;
        await stage.load(cast);
        if (!cancelled) setLoading(false);
      } catch (e) {
        if (!cancelled) setError(String(e));
      }
    })();
    let raf = 0;
    const tick = () => {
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
      stage.update(t);
      stage.render();
      timeRef.current = t;
      if (thumbRef.current && end) thumbRef.current.style.left = `${(Math.min(t, end) / end) * 100}%`;
      if (label.current) {
        label.current.textContent = phoneRef.current ? fmtClock(t, end) : fmt(t);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      taps.dispose();
      stage.dispose();
    };
  }, [source, params]);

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
      else if (k === "l") setLoopOn((v) => !v);
      else if (k === "c") clearLoop();
      else if (k === "m") update({ mirror: !mirror });
      else if (k === "1") setMode("free");
      else if (k === "6") setMode("mv");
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
        { what: "Free camera", keys: [["1"]] },
        { what: "The MV's own camera", keys: [["6"]] },
      ],
    },
    {
      title: "View",
      rows: [
        { what: "Mirror", keys: [["M"]] },
        { what: "Hide UI / show it again", keys: [["H"]] },
      ],
    },
    { title: "General", rows: [{ what: "Keyboard shortcuts", keys: [["?"]] }] },
  ];
  const mouseHints = (): MouseHint[] => [{ view: "Free camera", gestures: "Drag to orbit, right-drag to pan, wheel to zoom" }];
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

  if (error) {
    return (
      <div className="p-6 text-red-300">
        Couldn't load this MV: {error}{" "}
        <a href={`${BASE}?tab=sekai`} className="text-action underline hover:text-fg">All Project SEKAI MVs</a>
      </div>
    );
  }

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
        <a
          href={`${BASE}?tab=sekai`}
          className={`relative flex shrink-0 items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-200 hover:bg-slate-700 touch:px-3 touch:py-2 ${TAP_MIN_44}`}
          title="Choose another MV"
        >
          <LayoutGrid size={12} /> MVs
        </a>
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
          <ShareButton liveId={String(Number(mvId))} param="mv" what="MV" title={title || undefined} getTime={() => timeRef.current} />
        </div>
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
          {(loading || !meta) && !cleanView && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="flex items-center gap-2.5 rounded-full border border-slate-700/80 bg-slate-950/85 px-4 py-2 text-xs text-slate-200 shadow-lg backdrop-blur-sm">
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-action border-t-transparent" />
                <span>Loading MV…</span>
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
            {silent && playing && <span className="rounded bg-black/70 px-1.5 py-0.5 text-rose-300">No audio (playing silently)</span>}
          </div>
          <SeekFlash flash={seekFlash} />
          {/* top right: the cameras, as the live viewer's camera row (and full screen, off phones) */}
          <div className={`pointer-events-none absolute flex flex-wrap justify-end gap-1 text-xs transition-opacity duration-300 ${cleanView ? "hidden" : ""} ${fs ? SAFE_TOP_RIGHT : "left-3 right-3 top-3"} ${chromeHidden ? "opacity-0" : "[&>*]:pointer-events-auto"}`}>
            {(
              [
                ["mv", "MV camera", "The MV's own camera (6)"],
                ["free", "Free", "Free camera: drag to look around (1)"],
              ] as const
            ).map(([m, text, tip]) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                aria-pressed={mode === m}
                className={`relative rounded px-2 py-0.5 touch:px-3 touch:py-2 ${TAP_MIN_44} ${mode === m ? "bg-action-gradient text-white" : "bg-black/60 text-slate-200 hover:bg-black/80"}`}
                title={tip}
              >
                {text}
              </button>
            ))}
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
                  {playing ? <Pause size={30} fill="currentColor" /> : <Play size={30} fill="currentColor" className="translate-x-0.5" />}
                </button>
              )}
              <SkipButton large seconds={skipStep} onClick={(e) => seekBy(skipFor(e.shiftKey || shiftHeld))} />
            </div>
          )}
          {homeTip && fs === "fake" && (
            <div className="absolute left-1/2 top-[calc(env(safe-area-inset-top)+3.5rem)] z-10 flex w-max max-w-[90%] -translate-x-1/2 items-center gap-2 rounded-lg bg-slate-900/95 py-1 pl-3 pr-1 text-xs text-slate-200 shadow-lg ring-1 ring-slate-700">
              <span>For true full screen, add this page to your Home Screen (Share → Add to Home Screen).</span>
              <button
                onClick={() => {
                  setHomeTip(false);
                  localStorage.setItem(HOME_TIP_STORAGE_KEY, "1");
                }}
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
                  </div>
                </div>
              )}
            </div>
            <div className="hidden items-center gap-1 wide:flex">{speedButtons}</div>
            <div className="hidden items-center gap-1 text-xs wide:flex">{loopControls(false)}</div>
            <div className="hidden items-center wide:flex">{mirrorButton(false)}</div>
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
              cast={cast}
              defaults={defaults}
              catalog={catalog}
              stage={stageRef.current}
              onChange={(position, costume) => {
                const next = cast.map((c, i) => (i === position ? costume : c));
                setCast(next);
                setQuery({ cast: castToken(next) });
                void stageRef.current?.setCostume(position, costume);
              }}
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
                    <span className="shrink-0">{vocalTypeLabel(v.type)}</span>
                    <span className={`min-w-0 truncate text-xs ${v.assetbundleName === vocal ? "text-action/80" : "text-slate-400"}`}>{vocalSingers(v.characters)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </aside>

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
            a.volume = muted ? 0 : volume;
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

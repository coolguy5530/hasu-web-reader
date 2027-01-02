import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import {
  ChevronLeft, ChevronRight, Crosshair, Download, Eye, EyeOff, Film, Flag, FlipHorizontal2, Gauge, Info, Keyboard, LayoutGrid, Maximize2, MessageSquare, Minimize2, Minus, Music, Pause, Play, Plus, Repeat,
  RotateCcw, RotateCw, Settings, Shirt, StepBack, StepForward, TriangleAlert, Users, Video, Volume2, VolumeX, X,
} from "lucide-react";
import { ChunkStore, type LiveIndex } from "./motion";
import { LiveStage, MEMBER_COLORS, isTouch, type CameraPreset } from "./LiveStage";
import { liveByChapter, liveSongs } from "./setlist";
import { DATA_SAVER_KEY, isMobilePhone, loadDataSaverAnswer, meteredConnection, onCellular, onConnectionChange, onWifi } from "./dataSaver";
import { PlaybackClock } from "./clock";
import ShareButton from "./ShareButton";
import { DownloadButton, type DownloadItem } from "../downloads/DownloadButton";
import { useUiLang } from "../i18n/lang";
import ScreenshotPopover from "./ScreenshotPopover";
import PhotoStudio from "./PhotoStudio";
import VideoExportDialog from "./VideoExportDialog";
import { exportLiveVideo } from "./videoExport";
import { ShortcutsDialog, type MouseHint, type ShortcutGroup } from "./ShortcutsDialog";
import { fmt, fmtClock } from "./format";
import {
  DOUBLE_TAP_MS,
  RATES,
  SAFE_BELOW_BAR,
  SAFE_BOTTOM,
  SAFE_LEFT,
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
  WIDE_QUERY,
  Help,
  LabeledCheckbox,
  LabeledSelect,
} from "./playerChrome";
import { assetUrl } from "../remoteAssets";
import { loadStoryIndex, loadStoryLives, partAfterLive, type TimelineItem } from "../storyTimeline";
import { getLibrary, isMidPart } from "../readerLibrary";
import { ReloadLatestFilesButton } from "../components/ReloadLatestFilesButton";
import { useSiteNav } from "../home/HomeNav";
import { TAP_MIN_44 } from "../components/tapArea";
import { Keycap } from "../components/Keycap";
import { LiveSubtitles } from "./LiveSubtitles";
import { ChatPanel } from "./chat/ChatPanel";
import { CHAT_OPEN_STORAGE_KEY, loadChat, loadEmoji, type ChatRecord, type EmojiSheet } from "./chat/chat";
import {
  SUB_LAST_STORAGE_KEY, SUB_MODES, SUB_MODE_CONCERT_STORAGE_KEY, SUB_MODE_STORAGE_KEY, SUB_STYLES, SUB_STYLE_STORAGE_KEY, MAX_SUB_CUES, activeCues, lastSubMode, loadSubtitles, storedSubMode,
  type SubMode, type SubStyle, type Subtitles,
} from "./subtitles";
import { LiveKaraoke, type KaraokeHandle } from "./LiveKaraoke";
import { KARAOKE_FIXES_ON, KaraokeFixSheet } from "./KaraokeFixSheet";
import { applyKaraokeFixes, parseKfix, type KaraokeFix } from "./karaokeFix";
import {
  KARAOKE_LAST_STORAGE_KEY, KARAOKE_MODES, KARAOKE_MODE_STORAGE_KEY, lastKaraokeMode, loadKaraoke,
  type KaraokeFile, type KaraokeMode,
} from "./karaoke";
import { MIX_MODES, MIX_MODE_STORAGE_KEY, parseMixMode, type MixMode } from "./mix";
import { MIXDEX, MIX_SOURCES, WOTA_DATABASE } from "./mixData";
import { StageTaps } from "./stageTaps";
import { stageCameras, type FixedView } from "./fixedCamera";
import { CameraDial, ViewButton } from "./CameraDial";
import { MyCameraMarks, MyCameraPanel } from "./MyCameraPanel";
import { barFrac, barRange, barTime, compileWork, decodeMoves, encodeMoves, insertKeys, keyPose, linkLeavesOutKeys, nextGroup, parseFile, toCsv, type BarRange, type FixedCam, type MyClip } from "./myCamera";
import LiveBrowser, { loadLiveIndex } from "./LiveBrowser";
import { CrashGuard, clearCrashReports, crashReports, type CrashReport } from "./diagnostics";
import type { StageDiagnostics } from "./LiveStage";
import { FrameStats, deviceInfo, deviceLine, perfHints, type DeviceInfo, type PerfSnapshot } from "../engine/perfInfo";
import { UPLOAD_BUDGET_MS } from "../engine/gpuWarmup";
import { glbDownloads, type GlbProgress } from "../engine/glbDownload";
import { PillView } from "../components/LoadingPill";
import { Spark } from "../components/Spark";
import { copyText } from "../components/copyText";
import { CastBadge, CostumePicker, MemberMenu, castDetail, standInName, useCostumeCatalog } from "./CastEditor";
import { LOOKED_AROUND_RAD, LookTip, lookTipDue, lookedAround, noteLookTipShown, noteLookedAround } from "./LookTip";
import { parseCast, parseHidden, setOverride, setParam, writeCast, writeHidden, type Cast, type CastOverride } from "./wardrobe";
import { GameRange } from "../components/GameRange";
import { loadShown } from "../loadReport";
import PlayerHud from "./player/PlayerHud";
import type { LivePlayer } from "./player/player";
import type { PlayerCamera } from "./player/state";
import { isIOS, runsInstalled } from "../app/pwa";
import { liveName, useLiveName } from "../i18n/liveNames";
import { useNowPlaying } from "../nowPlaying";

/**
 * Fes×LIVE 3D choreo viewer: the decoded live motion of every member on a free-camera stage,
 * with the live's audio as the clock. Slow-mo, frame stepping, A/B loops, mirroring, solo/hide,
 * follow-cam, tiled PNG screenshots / Photo Studio, and offline MP4 export (videoExport.ts).
 *
 * Data (see scripts/alst_export.py, export_live_avatar.py, export_costume.py):
 *   /assets/live/<live>/index.json, motion/chunk_NNNN.bin, audio.m4a
 *   /assets/3d/costume/<id>/<id>.glb, <id>_avatar.json (the story reader's costumes)
 * URL: live.html?live=fes-20260330&song=aishii_2603  (or &t=<seconds>); live.html alone is the
 * Fes×LIVE browser (LiveBrowser.tsx), which the header's Archive button also opens over a live.
 */

const ASSET_BASE = assetUrl("/assets/live");

/** The "swipe to look around" tip comes up this long after the first load has faded into the live, and stays this long. */
const LOOK_TIP_DELAY_MS = 800;
const LOOK_TIP_MS = 5000;
/** OrbitControls' gesture states (its _STATE) in which a pointer's moves turn the view. */
const ORBIT_ROTATE = 0;
const ORBIT_TOUCH_ROTATE = 3;
/**
 * Show "Loading audio" only once the clock has waited this long. The hold after a seek or Play lasts until the
 * sound really starts: 120–210 ms in Chrome on a Mac's speakers, 520–660 ms with a high-latency output (an
 * 8192-frame buffer; 2026-12-18).
 */
const AUDIO_WAIT_GRACE_MS = 800;
/** tailwind.config.js's `short` screen: too short for the stacked layout to pin the stage. */
const SHORT_QUERY = "(max-height: 519px)";
const CAMERAS: CameraPreset[] = ["front", "back", "left", "right", "top"];
const FRAME = 1 / 30;
/**
 * The first load's gate gives up on what's still missing after this and shows the live anyway (the spinners take
 * over); Cleista's reader waits 15 s for its first line, a live's costumes and venue are larger.
 */
const GATE_TIMEOUT_MS = 20000;
/** The gate's cover fades out over this (Cleista fades its black cover in about a second). */
const GATE_FADE_MS = 700;

/** Costumes still being set up: the render loop's "busy" (phones load them as needed). */
function modelsLoading(stage: LiveStage): boolean {
  if (stage.lowMemory) return stage.rigsLoading() > 0;
  const m = stage.loadedModels();
  return m.loaded + m.missing < m.total;
}

/** Time within a song (or the live), e.g. "1:02" for a segment or clip name. */
const songTime = (t: number, song: { start: number } | undefined) => fmt(t - (song?.start ?? 0)).replace(/\.\d$/, "");

/** What a live remembers for the next visit. */
type Settings = {
  rate: number; mirror: boolean; hidden: number[]; volume: number; muted: boolean;
};
const DEFAULTS: Settings = { rate: 1, mirror: false, hidden: [], volume: 1, muted: false };

/** What the viewer draws, by quality step (lights/bloom only matter with the 3D stage on). */
type Detail = {
  /** The venue's moving lights: everything, cones and string lights only (no floor pools), or off. */
  lights: "full" | "beams" | "off";
  bloom: boolean;
  /** Face animation for everyone, only for faces big enough on screen to read, or nobody. */
  faces: "all" | "near" | "off";
  /** Skirt, hair and accessory helper bones from the stream. */
  secondary: boolean;
  /** The concert venues' audience and its penlights (audience.ts). */
  crowd: boolean;
  /** Fraction of the screen's resolution to render at. */
  resolution: number;
  /** Frames per second at most (0 = every display frame). */
  fpsCap: number;
  plain: boolean;
  /** Skip members outside the view, and the outline pass of members too small on screen to show it. */
  cull: boolean;
};
type Step = "game" | "balanced" | "light";
type Preset = Step | "practice";
const QUALITY: Record<Preset, { label: string; title: string; detail: Detail }> = {
  game: {
    label: "Game",
    title: "Everything the game draws",
    detail: { lights: "full", bloom: true, faces: "all", secondary: true, crowd: true, resolution: 1, fpsCap: 0, plain: false, cull: false },
  },
  balanced: {
    label: "Balanced",
    title: "Moving lights without their floor pools; faces too small to read stay still",
    detail: { lights: "beams", bloom: true, faces: "near", secondary: true, crowd: true, resolution: 1, fpsCap: 0, plain: false, cull: false },
  },
  light: {
    label: "Light",
    title: "No moving lights, bloom or crowd, 75% resolution, 60 fps at most",
    detail: { lights: "off", bloom: false, faces: "near", secondary: true, crowd: false, resolution: 0.75, fpsCap: 60, plain: false, cull: true },
  },
  // the formation and the moves: plain-coloured members, no faces, skirt/hair motion or stage effects
  practice: {
    label: "Practice",
    title: "Plain-coloured members, no faces or stage effects: just the formation and the moves",
    detail: { lights: "off", bloom: false, faces: "off", secondary: false, crowd: false, resolution: 0.75, fpsCap: 60, plain: true, cull: true },
  },
};
const DETAIL_KEYS = Object.keys(QUALITY.game.detail) as (keyof Detail)[];
const STEPS: Step[] = ["game", "balanced", "light"];
/** The step whose values a chosen detail matches, or null (custom; Practice is its own switch, not a match). */
const stepOf = (d: Detail): Step | null => STEPS.find((q) => DETAIL_KEYS.every((k) => QUALITY[q].detail[k] === d[k])) ?? null;
/** Draws more than Light in some way: what a crash backs off from. */
function heavierThanLight(d: Detail): boolean {
  const l = QUALITY.light.detail;
  return d.lights !== "off" || d.bloom || d.crowd || d.faces === "all" || !d.cull || d.resolution > l.resolution || !d.fpsCap || d.fpsCap > l.fpsCap;
}
/** The Advanced menus' choices (also what a saved detail may hold). */
const LIGHTS_OPTIONS: { value: Detail["lights"]; label: string }[] = [{ value: "full", label: "Full" }, { value: "beams", label: "Beams only" }, { value: "off", label: "Off" }];
const FACES_OPTIONS: { value: Detail["faces"]; label: string }[] = [{ value: "all", label: "Everyone" }, { value: "near", label: "Readable size" }, { value: "off", label: "Off" }];
const RESOLUTION_OPTIONS = [{ value: 1, label: "100%" }, { value: 0.75, label: "75%" }, { value: 0.5, label: "50%" }];
const FPS_OPTIONS = [{ value: 0, label: "Max" }, { value: 60, label: "60 fps" }, { value: 30, label: "30 fps" }];
const DETAIL_CHOICES: Partial<Record<keyof Detail, unknown[]>> = {
  lights: LIGHTS_OPTIONS.map((o) => o.value),
  faces: FACES_OPTIONS.map((o) => o.value),
  resolution: RESOLUTION_OPTIONS.map((o) => o.value),
  fpsCap: FPS_OPTIONS.map((o) => o.value),
};

/**
 * Quality is automatic unless chosen: Game on a computer, Light on a phone or tablet, stepping down when playback
 * stays under SLOW_FPS for SLOW_WINDOW_MS (loading excluded), with a notice; it never steps up, and Undo stops it for
 * the visit. After a crash (CrashGuard) it drops to Light. Practice mode (concerts only) and a quality chosen in the
 * View panel (a preset or the Advanced values) are remembered on the device, With×MEETS apart from concerts.
 */
const AUTO_STEPS: Partial<Record<Step, Step>> = { game: "balanced", balanced: "light" };
const SLOW_FPS = 25;
const SLOW_WINDOW_MS = 3000;
const PRACTICE_KEY = "live-viewer:practice";
function loadPractice(): boolean {
  try {
    const saved = localStorage.getItem(PRACTICE_KEY);
    if (saved !== null) return saved === "1";
    // builds before quality was automatic kept a detail object: its plain colours were practice
    return !!JSON.parse(localStorage.getItem("live-viewer:quality") ?? "null")?.plain;
  } catch {
    return false; // storage unreadable or blocked
  }
}
/** My camera's first-use line was dismissed on this device (any live). */
const MY_HINT_KEY = "live-viewer:mycam-hint";
/** My camera's seek bar zoomed to the song (the default) or the whole live: kept for the session (sessionStorage). */
const MY_ZOOM_KEY = "live-viewer:mycam-zoom";
/** A device-wide on/off setting stored as "0" when off (save(key, on ? null : "0")); on when unset or unreadable. */
function loadFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) !== "0";
  } catch {
    return true; // storage unreadable or blocked
  }
}
/** Whether the free camera glides on after a drag (OrbitControls damping), for every live on the device. */
const GLIDE_KEY = "live-viewer:glide";
/** Whether a live with members shows its cards (cover stills) in the On air view, for every live on the device. */
const CARDS_KEY = "live-viewer:cards";
/** The quality chosen by hand (null: automatic), per kind of live. */
const detailKey = (choreo: boolean) => (choreo ? "live-viewer:detail" : "live-viewer:detail-wm");
function loadDetail(choreo: boolean): Detail | null {
  try {
    const saved = JSON.parse(localStorage.getItem(detailKey(choreo)) ?? "null");
    if (!saved || typeof saved !== "object") return null;
    // keys added later (or values no menu offers) take the preset's whose other values the saved ones match (a Light
    // saved before Crowd existed stays Light), else Game's
    const ok = (k: keyof Detail) => typeof saved[k] === typeof QUALITY.game.detail[k] && (DETAIL_CHOICES[k]?.includes(saved[k]) ?? true);
    const kept = DETAIL_KEYS.filter(ok);
    const d = (Object.values(QUALITY).find((q) => kept.every((k) => q.detail[k] === saved[k])) ?? QUALITY.game).detail;
    return Object.fromEntries(DETAIL_KEYS.map((k) => [k, kept.includes(k) ? saved[k] : d[k]])) as Detail;
  } catch {
    return null; // storage unreadable or blocked
  }
}
/** localStorage.setItem where storage may be blocked or full: the viewer runs on without saving. */
function save(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // not saved
  }
}

/** Where playback was, kept in the page's history entry: a reload, Back or Forward (and Safari restoring a killed tab)
 *  comes back to it instead of the link's `t`. A fresh open, a shared link or an edited address is a new entry, so it
 *  starts at `t`; each entry, and each tab, keeps its own place. */
type SavedPosition = { live: string; t: number };

function restoredPosition(liveId: string, duration: number): number | null {
  const saved = (history.state as { livePosition?: SavedPosition } | null)?.livePosition;
  if (!saved || saved.live !== liveId || !Number.isFinite(saved.t)) return null;
  // at the end (watched to the last frame): start as the link says rather than on the end screen
  return saved.t >= 0 && saved.t < duration - 1 ? saved.t : null;
}

function savePosition(liveId: string, t: number) {
  try {
    history.replaceState({ ...(history.state as object | null), livePosition: { live: liveId, t: Math.round(t * 100) / 100 } }, "");
  } catch {
    // Safari limits replaceState calls; skip this one
  }
}

/** The "add to Home Screen for real full screen" tip, once dismissed. */
/** The lines of the note on what this live is missing from the game data that were dismissed (per live, JSON). */
const dataNotesKey = (liveId: string) => `live-viewer:data-notes-dismissed:${liveId}`;
/**
 * The note's lines, as build_live_index.py names them in live_index.json (`viewer.notes`). `motionGaps` has its own
 * box in the same look, placed like Twitch's muted-audio notice on a VOD (GAPS_NOTE).
 */
const DATA_NOTES = {
  unlit: "Song lighting isn't in the game data.",
  partlyLit: "Some lighting comes from another stage.",
  noSongCameras: "Song cameras aren't in the game data.",
  noAvatars: "Nobody was in 3D in this stream.",
};
type DataNote = keyof typeof DATA_NOTES | "motionGaps";
const GAPS_NOTE = "Motion for portions of this live is missing from the archive.";

export default function LiveViewer({ liveId }: { liveId: string }) {
  // the live's name in the UI language (src/i18n/liveNames.ts); draws again when the English names arrive
  const liveTitle = useLiveName();
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const [browserOpen, setBrowserOpen] = useState(false);
  const browserOpenRef = useRef(false);
  browserOpenRef.current = browserOpen;
  const storageKey = `live-viewer:${liveId}`;

  const containerRef = useRef<HTMLDivElement>(null);
  /**
   * The stage is too narrow for the status pills beside the camera buttons (a phone; a portrait tablet's stage beside
   * the side panel), so they go to its bottom-left corner, which nothing else uses there.
   */
  const [narrowStage, setNarrowStage] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);
  const clockRef = useRef<PlaybackClock | null>(null);
  const [silent, setSilent] = useState<string | null>(null);
  const stageRef = useRef<LiveStage | null>(null);
  /** A loaded cover still hides the stage: the render loop draws nothing under it. */
  const coveredRef = useRef(false);
  const storeRef = useRef<ChunkStore | null>(null);

  const [index, setIndex] = useState<LiveIndex | null>(null);
  /** The stream's own camera can be shown: its switcher's track (camera.json) or the songs' timeline cameras. */
  const hasOnAir = !!(index?.camera || index?.timelineCameras?.length);
  const [fixedView, setFixedViewState] = useState<FixedView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [buffering, setBuffering] = useState(false);
  /**
   * The first load, as Cleista's story reader opens a part: the stage stays black under a progress bar until what the
   * opening moment needs has loaded (the members on stage, their motion, the venue and its lighting), then fades in;
   * play and seeks wait for it (the audio isn't waited for: Play waits for it, clock.ts). models / venue: what the
   * gate has seen pending, so the total doesn't shrink as they load; done never goes back.
   */
  const gateRef = useRef({ open: true, startedAt: 0, models: 0, venue: false, done: 0, fadeTimer: 0 });
  const [gate, setGate] = useState<{ done: number; total: number; label: string }>({ done: 0, total: 0, label: "Loading the live…" });
  const [gatePhase, setGatePhase] = useState<"open" | "fading" | "done">("open");
  useEffect(() => () => clearTimeout(gateRef.current.fadeTimer), []);
  /** The "swipe to look around" tip (LookTip.tsx): due this visit, on screen, fading out, or not (any more). */
  const [lookTip, setLookTip] = useState<"due" | "shown" | "leaving" | "off">(() => (params.get("looktip") === "1" || lookTipDue() ? "due" : "off"));
  /** The transport and the panel can't be reached while the gate is up (no focus, no clicks). */
  const gateInert = (gatePhase === "open" ? { inert: "" } : {}) as object;
  /** Play was pressed and the clock waits for the audio to start (clock.waiting), "slow" past its SLOW_START_MS. */
  const [audioWait, setAudioWait] = useState<"wait" | "slow" | null>(null);
  /** Both play buttons' label (the phone's in the middle of the picture, the desktop's in the transport). */
  const playLabel = audioWait ? "Pause (loading audio)" : playing ? "Pause" : "Play";
  const [models, setModels] = useState({ loaded: 0, total: 0, missing: 0 });
  const [loadingStageModels, setLoadingStageModels] = useState<string[]>([]);
  const [loadingVenue, setLoadingVenue] = useState(false);
  /**
   * The venue GLB's download (glbDownloads), the loading bar's: tenths of a MB in, of its size (0: not known), and
   * whether it's still downloading (the venue still loading without it is being set up).
   */
  const [venueMb, setVenueMb] = useState({ loaded: 0, total: 0, downloading: false });
  /** The bar's fill (0..1) while the venue downloads and its size is known; null: it slides. */
  const venueBar = loadingVenue && venueMb.downloading && venueMb.total ? Math.min(1, venueMb.loaded / venueMb.total) : null;
  /** The live has no show lighting data (LiveStage.lightingMissing): a note under the 3D stage switch. */
  const [unlit, setUnlit] = useState(false);
  /** Some segments play stand-in or fallback lighting (LiveStage.lightingPartial). */
  const [partlyLit, setPartlyLit] = useState(false);
  /** The venue and its lighting have loaded, failed or are off (LiveStage.stageReady): the lighting notes are known. */
  const [stageSettled, setStageSettled] = useState(false);
  const [onStage, setOnStage] = useState<Set<number>>(new Set());
  const [loopA, setLoopA] = useState<number | null>(null);
  const [loopB, setLoopB] = useState<number | null>(null);
  const [loopOn, setLoopOn] = useState(false);
  const [follow, setFollow] = useState<number | null>(null);
  // who each slot is drawn as and whose motion drives it (wardrobe.ts), kept in the URL for sharing
  const [cast, setCast] = useState<Cast>(() => new Map());
  const castRef = useRef(cast);
  castRef.current = cast;
  /** The URL's cast has been read (it needs the live's member order, so it waits for index.json). */
  const castParsed = useRef(false);
  /** The URL's hidden members (`hide`), read with the cast, until the settings carry them. */
  const urlHidden = useRef<number[] | null>(null);
  /**
   * While the hidden members shown are a link's (`hide`), the visitor's own saved choice, which is what gets
   * stored: a shared link doesn't change their settings. Their own Show/hide clears it.
   */
  const savedHidden = useRef<number[] | null>(null);
  /** The link's `stage` and `view` are in the state: from the next render on the address bar follows the state. */
  const [linkApplied, setLinkApplied] = useState(false);
  const [wantCatalog, setWantCatalog] = useState(false);
  const catalog = useCostumeCatalog(wantCatalog || cast.size > 0);
  const [fanCam, setFanCam] = useState(false);
  const [camera, setCameraState] = useState<CameraPreset>("front");
  /** The view was dragged, panned or zoomed away from the preset: its button isn't lit (a click snaps back to it). */
  const [cameraMoved, setCameraMoved] = useState(false);
  /** Showing the stream's own camera (camera.json), instead of a preset or orbiting. */
  const [onAir, setOnAirState] = useState(false);
  /** My camera (myCamera.ts, docs/live-viewer.md "My camera"): the visitor's own camera work plays, its strip over the seek bar. */
  const [myCam, setMyCamState] = useState(false);
  const myCamKey = `${storageKey}:mycam`;
  /** The work: clips on one track, sorted, not overlapping. Kept on the device per live (the file's JSON). */
  /**
   * Don't write the work to the device until the visitor edits it: the clips shown are a link's and they have work of
   * their own here, or what's stored couldn't be read (a newer version's, say), which mustn't be erased.
   */
  const myFromLink = useRef(false);
  const [myClips, setMyClipsState] = useState<MyClip[]>(() => {
    try {
      // the action list's CSV (myCamera.ts toCsv), or a version 1 JSON a build before 2026-12-18 kept
      const raw = localStorage.getItem(myCamKey);
      return raw ? parseFile(raw).clips : [];
    } catch {
      myFromLink.current = true;
      return [];
    }
  });
  const setMyClips = useCallback((c: MyClip[]) => {
    myFromLink.current = false;
    setMyClipsState(c);
  }, []);
  const myClipsRef = useRef(myClips);
  myClipsRef.current = myClips;
  /** Paused and the view dragged: it's the visitor's (to add or update a key), not the work's (LiveStage.myCameraFree). */
  const [myFree, setMyFree] = useState(false);
  /** The first-use line ("Pause, frame the shot, Add key…") is still due on this device. */
  const [myHint, setMyHint] = useState(() => {
    try {
      return !localStorage.getItem(MY_HINT_KEY);
    } catch {
      return false;
    }
  });
  /** In full screen the panel lies over the picture: open (the default) or put away. */
  const [myPanelOpen, setMyPanelOpen] = useState(true);
  /** The seek bar's width, for its marks (MyCameraMarks). */
  const [scrubW, setScrubW] = useState(0);
  /** My camera: the seek bar zooms to the song the playhead is in (else the whole live). */
  const [myZoom, setMyZoomState] = useState(() => {
    try {
      return sessionStorage.getItem(MY_ZOOM_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const setMyZoom = (on: boolean) => {
    setMyZoomState(on);
    try {
      sessionStorage.setItem(MY_ZOOM_KEY, on ? "1" : "0");
    } catch {}
  };
  /** The bar's range while a drag on it lasts: it doesn't change under the finger at a song's end. */
  const scrubRangeRef = useRef<BarRange | null>(null);
  /** Recording the free camera: the span so far. */
  const [myRec, setMyRec] = useState<{ start: number; duration: number } | null>(null);
  /** A line in the panel for a moment: what loading a file did, a save that failed. */
  const [myNote, setMyNote] = useState<string | null>(null);
  /**
   * The choreography tools (mirror, practice mode, the Arena / Stand views) are for Fes×LIVE dances. A With×MEETS
   * is mostly talk in a room: they're hidden there and treated as off, whatever a live's saved settings say.
   */
  const choreo = !liveId.startsWith("wm-");
  // the game's Arena / Stand views (fixedCamera.ts) for the venue, on concert stages (a With×MEETS room's
  // walls stand where the Stand camera would be, and the game offered only its own camera there)
  const fixedViews: FixedView[] = useMemo(() => (choreo && stageCameras(index?.stage) ? ["arena", "stand"] : []), [choreo, index]);
  /** The player character at the front row, with its otaku actions (player/; Fes×LIVE only: the rooms have no audience). */
  const [playerWanted, setPlayerWanted] = useState(false);
  const playerOn = choreo && playerWanted;
  const [player, setPlayer] = useState<LivePlayer | null>(null);
  /** The player view that has the camera (PlayerHud), or null for the viewer's own cameras. */
  const [playerCam, setPlayerCam] = useState<PlayerCamera | null>(null);
  const [settings, setSettings] = useState<Settings>(() => {
    try {
      // only the keys still in use: older builds saved many more
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "{}") ?? {};
      const ok = (v: unknown, d: unknown) => (Array.isArray(d) ? Array.isArray(v) : typeof v === typeof d);
      return Object.fromEntries(Object.entries(DEFAULTS).map(([k, d]) => [k, ok(saved[k], d) ? saved[k] : d])) as Settings;
    } catch {
      return DEFAULTS; // storage unreadable or blocked: like a first visit
    }
  });
  const { rate, hidden, volume, muted } = settings;
  const mirror = choreo && settings.mirror;
  const [autoStep, setAutoStep] = useState<Step>(() => (isTouch() ? "light" : "game"));
  const [autoOn, setAutoOn] = useState(true);
  const [practiceOn, setPracticeOn] = useState(loadPractice);
  /** A quality chosen in the View panel (a preset or the Advanced values); null: Auto's step. */
  const [manual, setManual] = useState<Detail | null>(() => loadDetail(choreo));
  // data saver (dataSaver.ts): a concert on a phone on mobile data shows Practice until a quality is picked by hand
  const [saverAnswer, setSaverAnswer] = useState(loadDataSaverAnswer);
  const [metered, setMetered] = useState(meteredConnection);
  const [touch] = useState(isTouch);
  const [mobilePhone] = useState(isMobilePhone);
  const saverAllowed = choreo && touch && !practiceOn && !manual && saverAnswer !== "0";
  /** Asking "On mobile data?" (the connection can't be read); Practice meanwhile, so nothing big loads before the answer. */
  const saverAsk = saverAllowed && metered === null && saverAnswer === null && mobilePhone;
  /** Whether the data saver shows Practice on a connection that is (or isn't, or can't be told to be) mobile data. */
  const saverFor = (m: boolean | null) => saverAllowed && (m ?? (saverAnswer === "1" || (saverAnswer === null && mobilePhone)));
  const saverOn = saverFor(metered);
  /** The data saver switched by itself (a connection change, or a remembered yes at load): "Data saver on/off". */
  const [saverNote, setSaverNote] = useState<"on" | "off" | null>(() => (saverOn && !saverAsk ? "on" : null));
  const saverForRef = useRef(saverFor);
  saverForRef.current = saverFor;
  useEffect(() => {
    let last = meteredConnection();
    return onConnectionChange(() => {
      // no signal for a moment (none / unknown) keeps what it was
      const next = meteredConnection() ?? last;
      if (next === last) return;
      const [was, now] = [saverForRef.current(last), saverForRef.current(next)];
      last = next;
      setMetered(next);
      if (was !== now) setSaverNote(now ? "on" : "off");
    });
  }, []);
  useEffect(() => {
    if (!saverNote) return;
    const id = window.setTimeout(() => setSaverNote(null), 10000);
    return () => window.clearTimeout(id);
  }, [saverNote]);
  useEffect(() => save(DATA_SAVER_KEY, saverAnswer), [saverAnswer]);
  /** A concert quality picked by hand: the data saver no longer decides for this device (With×MEETS has its own). */
  const qualityPicked = () => choreo && setSaverAnswer("0");
  const practice = choreo && (practiceOn || saverOn);
  const detail = practice ? QUALITY.practice.detail : manual ?? QUALITY[autoStep].detail;
  /** The quality drawn, by name: practice, a chosen preset or "custom", or the step Auto has reached. */
  const quality: Preset | "custom" = practice ? "practice" : manual ? stepOf(manual) ?? "custom" : autoStep;
  const { lights, bloom, faces, secondary, crowd, resolution, fpsCap, cull, plain } = detail;
  useEffect(() => save(PRACTICE_KEY, practiceOn ? "1" : "0"), [practiceOn]);
  const [glide, setGlide] = useState(() => loadFlag(GLIDE_KEY));
  useEffect(() => save(GLIDE_KEY, glide ? null : "0"), [glide]);
  const [showCards, setShowCards] = useState(() => loadFlag(CARDS_KEY));
  useEffect(() => save(CARDS_KEY, showCards ? null : "0"), [showCards]);
  /** Hide cards on the picture: only until On air is picked again (setOnAir), leaving the saved Cards setting alone. */
  const [cardsHidden, setCardsHidden] = useState(false);
  useEffect(() => save(detailKey(choreo), manual && JSON.stringify(manual)), [manual, choreo]);
  /** An Advanced value changed: what's drawn now, with that change, becomes the chosen quality. */
  const updateDetail = (p: Partial<Detail>) => {
    setManual({ ...detail, ...p });
    if (choreo) setPracticeOn(false); // (Practice is the concerts' switch: a With×MEETS leaves it be)
    qualityPicked();
  };
  /** The Quality menu: Auto, a step, or Practice (concerts). */
  const chooseQuality = (q: Preset | "auto" | "custom") => {
    if (q === "custom") return;
    qualityPicked();
    if (choreo) setPracticeOn(q === "practice");
    if (q === "practice") return;
    setManual(q === "auto" ? null : QUALITY[q].detail);
    setAutoOn(true);
  };
  const menuPresets = (Object.keys(QUALITY) as Preset[]).filter((q) => choreo || q !== "practice");
  // a stream nobody was on screen in (an ASMR, a radio show) showed its stills the whole time: they're
  // all there is to see, over black between them; its room (livelocation 3 in the archive record) was
  // loaded by the game but never on air, so it isn't downloaded or drawn
  const audioOnly = !!index && index.members.length === 0 && !!index.covers?.length;
  /** What this live is missing from the game data, said once when it opens (CLAUDE.md: leave it out and say so). */
  const [dataNotesDismissed, setDataNotesDismissed] = useState<DataNote[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(dataNotesKey(liveId)) ?? "[]");
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  // the lines not dismissed yet: one learnt later (the lighting, once the 3D stage is turned on) still shows
  const dataNotes = useMemo(() => {
    if (!index) return [];
    const notes: (keyof typeof DATA_NOTES)[] = [];
    if (unlit) notes.push("unlit");
    if (partlyLit) notes.push("partlyLit");
    // the switcher's song cuts hold its last shot (onAirCamera.ts): said once On air is picked
    if (onAir && index.camera && !index.timelineCameras?.length) notes.push("noSongCameras");
    if (index.members.length === 0) notes.push("noAvatars");
    return notes.filter((n) => !dataNotesDismissed.includes(n));
  }, [index, unlit, partlyLit, onAir, dataNotesDismissed]);
  /** The recording has stretches without motion (red on the timeline); a stream with nobody in 3D says that instead. */
  const gapsNote = !!index?.gaps?.length && index.members.length > 0 && !dataNotesDismissed.includes("motionGaps");
  /** The 3D stage switched on or off for this visit (T); null: it follows the quality. */
  const [stageChoice, setStageChoice] = useState<boolean | null>(null);
  // a With×MEETS opens in its room (the stream is the members in it, not a choreography on a floor), a Fes×LIVE on
  // its venue (~33 MB) while its lights are on: not on Light or in practice
  const stageOn = stageChoice ?? (!choreo || lights !== "off");
  const showStage = stageOn && !audioOnly;
  // an upright stream (a 1080×1920 video): its cameras kept their vertical fov on that screen, so the
  // stage is a 9:16 frame and the On air view matches the broadcast's framing
  const portrait = !!index?.portrait;
  /** True while offline MP4 export owns the stage: the render loop stands aside. */
  const clipRenderRef = useRef(false);
  /** Hide UI ("photo mode") or Photo Studio overlay. */
  const [photoMode, setPhotoMode] = useState(false);
  const [photoStudio, setPhotoStudio] = useState<{ scale: number; ss: number } | null>(null);
  const [videoExportOpen, setVideoExportOpen] = useState(false);
  const [captureNote, setCaptureNote] = useState<{ text: string; error?: boolean; id: number } | null>(null);
  const showCaptureStatus = useCallback((text: string, error = false) => setCaptureNote({ text, error, id: Date.now() }), []);
  useEffect(() => {
    if (!captureNote || captureNote.error) return;
    const t = window.setTimeout(() => setCaptureNote(null), 5000);
    return () => window.clearTimeout(t);
  }, [captureNote]);
  const cleanView = photoMode || photoStudio !== null;
  const update = useCallback((p: Partial<Settings>) => setSettings((s) => ({ ...s, ...p })), []);
  const autoQualityRef = useRef(autoOn && !practice && !manual);
  autoQualityRef.current = autoOn && !practice && !manual;
  const togglePractice = () => {
    // Practice shown by the data saver: turning it off ends the data saver's choice
    if (!saverOn) setPracticeOn((v) => !v);
    qualityPicked();
  };
  const [autoNote, setAutoNote] = useState<{ from: Step; to: Step } | null>(null);

  // On-device crash detection (diagnostics.ts): if the last visit died on screen (an iPhone out of
  // memory), say so and drop to Light. The diagnostics panel (?debug=1, the sidebar's Performance &
  // diagnostics button, G, or the notices' Details / Why?) shows the live counters.
  const crashGuardRef = useRef<CrashGuard | null>(null);
  const [crashNote, setCrashNote] = useState<{ report: CrashReport; lightened: boolean } | null>(null);
  const [showDiag, setShowDiag] = useState(() => params.get("debug") === "1");
  const showDiagRef = useRef(showDiag);
  showDiagRef.current = showDiag;
  const [diag, setDiag] = useState<StageDiagnostics | null>(null);
  /** The diagnostics timeline (DiagnosticsPanel's graphs): a sample every 500 ms, the last 2 minutes. */
  const historyRef = useRef<DiagSample[]>([]);
  const [history, setHistory] = useState<DiagSample[]>([]);
  // why it's slow (perfInfo.ts): the GPU, frame timings split into the viewer's work and the rest, hints
  const deviceRef = useRef<DeviceInfo | null>(null);
  const framesRef = useRef(new FrameStats());
  const [perf, setPerf] = useState<PerfSnapshot | null>(null);
  const perfSnapshot = (d: StageDiagnostics): PerfSnapshot => {
    // the window can be rotated or resized after load: its size and DPR as they are now
    const device = deviceRef.current && { ...deviceRef.current, screen: `${innerWidth}×${innerHeight}`, devicePixelRatio: Math.round(devicePixelRatio * 1000) / 1000 };
    const frames = framesRef.current.summary();
    const [w, h] = d.canvas.split("×").map(Number);
    const pixelRatio = Math.round((stageRef.current?.renderer.getPixelRatio() ?? 1) * 100) / 100;
    return { device, frames, hints: device ? perfHints(device, frames, { width: w, height: h, pixelRatio }, d, fpsCapRef.current) : [] };
  };
  const fpsCapRef = useRef(0);
  /** The last Auto quality step and the frames behind it, kept for the panel ("Why?" after the window moved on). */
  const autoStepRef = useRef<AutoStep | null>(null);
  /** Opening the panel: fill it now rather than at the next 500 ms sample, which could be minutes old. */
  const openDiag = (open: boolean) => {
    const stage = stageRef.current;
    if (open && stage) {
      const d = stage.diagnostics();
      setDiag(d);
      setPerf(perfSnapshot(d));
      setHistory(historyRef.current.slice());
    }
    setShowDiag(open);
  };
  /** Everything about this visit's performance, for "Copy report" and window.__liveReport(). */
  const reportRef = useRef(() => ({}) as object);
  const qualityRef = useRef(quality);
  reportRef.current = () => {
    const d = stageRef.current?.diagnostics() ?? null;
    return {
      at: new Date().toISOString(),
      url: location.href,
      quality,
      autoQuality: autoQualityRef.current,
      lastAutoStep: autoStepRef.current,
      settings,
      ...(d ? perfSnapshot(d) : { device: deviceRef.current, frames: framesRef.current.summary(), hints: [] }),
      stats: d,
    };
  };
  qualityRef.current = quality;
  useEffect(() => {
    const guard = new CrashGuard(liveId, qualityRef.current, (report) => {
      // the dead visit drew what its kind of live has chosen (or Auto's step): anything heavier than Light backs
      // off to Auto on Light, this visit's own state when it's the same kind, else just that kind's saved choice
      const kind = !report.live.startsWith("wm-");
      const chosen = loadDetail(kind);
      const heavy = report.quality !== "practice" && (chosen ? heavierThanLight(chosen) : report.quality === "game" || report.quality === "balanced");
      if (heavy && kind === choreo) {
        setManual(null);
        setAutoStep("light");
      } else if (heavy && chosen) save(detailKey(kind), null);
      setCrashNote({ report, lightened: heavy && kind === choreo });
    });
    crashGuardRef.current = guard;
    return () => {
      guard.stop();
      crashGuardRef.current = null;
    };
  }, [liveId, choreo]);
  const stepDownRef = useRef(() => {});
  stepDownRef.current = () => {
    if (practice || manual) return;
    const from = autoStep;
    const to = AUTO_STEPS[from];
    if (!to) return;
    const f = framesRef.current.summary();
    const why = f ? `${f.fps} fps; frame ${f.intervalP50} ms, viewer work ${f.workP50} ms` : "slow frames";
    console.info(`[live] auto quality: ${from} → ${to} (${why})`);
    autoStepRef.current = { at: Date.now(), from, to, why };
    crashGuardRef.current?.note(`auto quality ${from} → ${to} (${why})`);
    setAutoStep(to);
    // a second step while the notice is up: Undo still goes back to where Auto started
    setAutoNote((n) => ({ from: n?.from ?? from, to }));
  };
  useEffect(() => {
    if (!autoNote) return;
    const id = window.setTimeout(() => setAutoNote(null), 10000);
    return () => window.clearTimeout(id);
  }, [autoNote]);
  /** Loading (motion, models, the venue) slows frames for reasons quality can't fix; Auto skips it. */
  const busyRef = useRef(true);

  // full screen: the element's own when the browser allows it, else (iPhone Safari) the page's whole
  // window ("fake"); either way just the stage, with the transport over it fading out while it plays
  const rootRef = useRef<HTMLDivElement>(null);
  const { fs, toggleFullscreen, homeTip, dismissHomeTip } = useFullscreen(rootRef, portrait);
  const confirmLeave = useCallback((e: ReactMouseEvent) => {
    if (clipRenderRef.current && !window.confirm("A video export is running. Leave and cancel it?")) e.preventDefault();
  }, []);
  const nav = useSiteNav("lives", { enabled: !(fs || cleanView), onLeave: confirmLeave });
  // phones under 430 px wide: the camera row's buttons drop their extra touch padding to fit on one line
  const [narrow, setNarrow] = useState(() => matchMedia("(max-width: 429px)").matches);
  /** A phone (touch and not the wide layout): the play bar is one row, like YouTube's mobile player. */
  const phone = usePhone();
  useEffect(() => {
    const mq = matchMedia("(max-width: 429px)");
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  /**
   * The controls sit over the picture and fade while it plays, as in the YouTube app: in full screen, and on
   * phones on the page too (play and the skips in the middle, the time, settings and full screen along the bottom).
   */
  const overlay = fs !== null || phone;
  /** A short screen (a landscape phone): the player's controls over the stage take their compact layout. */
  const [shortScreen, setShortScreen] = useState(() => matchMedia(SHORT_QUERY).matches);
  useEffect(() => {
    const mq = matchMedia(SHORT_QUERY);
    const on = () => setShortScreen(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const { chromeShown, pokeChrome, hideChrome } = useAutoHideChrome();
  /** The keyboard shortcuts dialog (? or the keyboard button) is open. */
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);
  const openShortcuts = (e: ReactMouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur(); // Space next is play/pause, not this button
    setShortcutsOpen(true);
  };
  /** The transport's gear panel is open (phones: speed, loop, mute, mirror, record; With×MEETS on wide screens: speed and loop). */
  const [gearOpen, setGearOpen] = useState(false);
  const gearRef = useRef<HTMLDivElement>(null);
  /** The camera menu (the game's camera-type sidebar: Dynamic / Arena / Stand view, idol camera) is open. */
  const [camMenuOpen, setCamMenuOpen] = useState(false);
  const camMenuRef = useRef<HTMLDivElement>(null);
  /** The stage's box (the camera dial is laid out in its pixels). */
  const stageBoxRef = useRef<HTMLDivElement>(null);
  const [stageBox, setStageBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = stageBoxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStageBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  /** Hide UI: the open menus close (they'd stay over the picture, or swallow the tap meant to bring the UI back). */
  const hideUi = useCallback(() => {
    setGearOpen(false);
    setCamMenuOpen(false);
    setPhotoMode(true);
  }, []);
  /** Ends Hide UI with the controls up (they'd otherwise come back faded out on a phone while it plays). */
  const showControls = useCallback(() => {
    setPhotoMode(false);
    pokeChrome();
  }, [pokeChrome]);
  /** Hide UI's pending end after a tap on the stage's left or right third, until it's clear it wasn't a double tap. */
  const photoTapRef = useRef(0);
  /** A finger's tap on the stage (stageTaps.ts), at client x, y, lifted at t; set below, once seekBy exists. */
  const tapRef = useRef<(x: number, y: number, t: number) => void>(() => {});
  /** A mouse or pen click on the stage (stageTaps.ts); set below. */
  const clickRef = useRef(() => {});
  /** The last tap: when, which third of the stage (-1 left, 0 middle, 1 right), whether the controls were
   * hidden before it (or the whole UI, with Hide UI), and whether it skipped. */
  const lastTapRef = useRef<{ t: number; side: -1 | 0 | 1; wasHidden: boolean; photo: boolean; skipped: boolean } | null>(null);
  useEffect(() => {
    if (overlay) pokeChrome();
  }, [fs, overlay, playing, pokeChrome]);
  // the controls stay up while the gear panel is open
  const chromeHidden = overlay && !chromeShown && playing && !gearOpen && !camMenuOpen;
  // once the gate is gone and the lighting is known (so the note doesn't grow a line later)
  const dataNotesOpen = dataNotes.length > 0 && stageSettled && gatePhase === "done";
  // a phone shows it under the picture (over it, it covers the play and skip buttons); elsewhere over the picture, away
  // with the chrome
  const notesUnder = phone && !fs;
  const showDataNotes = dataNotesOpen && !notesUnder && !cleanView && !chromeHidden;
  const dismissDataNotes = (notes: DataNote[]) => {
    const dismissed = [...dataNotesDismissed, ...notes];
    setDataNotesDismissed(dismissed);
    save(dataNotesKey(liveId), JSON.stringify(dismissed));
  };
  // the missing-data card's look, near the picture's bottom and lifted over the controls drawn there (subLift, as the
  // subtitles are); on phones it takes turns with the controls, as their play and skip buttons leave no room for it
  const gapsNoteOn = gapsNote && gatePhase === "done" && !cleanView;
  const gapsNoteShown = gapsNoteOn && !(phone && !chromeHidden);
  const gapsNoteBox = (
    <div
      // a press here mustn't bring the controls back (they'd hide this box on a phone before the click lands)
      onPointerDown={(e) => e.stopPropagation()}
      className="pointer-events-auto flex max-w-[280px] items-center gap-2 rounded-lg bg-slate-900/95 py-1 pl-3 pr-1 text-xs text-slate-200 shadow-lg ring-1 ring-slate-700"
    >
      <TriangleAlert size={13} className="shrink-0 text-amber-300" />
      <p className="py-0.5">{GAPS_NOTE}</p>
      <button
        onClick={() => dismissDataNotes(["motionGaps"])}
        // a bigger target on touch: a tap that misses brings a phone's controls back, and they fade this box out
        className="ml-auto shrink-0 p-1.5 text-slate-500 hover:text-slate-200 touch:p-2.5"
        aria-label="Dismiss missing motion notice"
      >
        <X size={13} />
      </button>
    </div>
  );
  const dataNotesBody = (
    <>
      <TriangleAlert size={13} className="shrink-0 text-amber-300" />
      <div className="py-0.5">
        {dataNotes.map((n) => (
          <p key={n}>{DATA_NOTES[n]}</p>
        ))}
      </div>
      <button
        onClick={() => dismissDataNotes(dataNotes)}
        className="ml-auto p-1.5 text-slate-500 hover:text-slate-200"
        aria-label="Dismiss"
      >
        <X size={13} />
      </button>
    </>
  );
  // the gear panel closes on a tap or click anywhere outside it (a tap on the stage closes it through
  // tapRef, without also toggling the controls) and on Escape
  useEffect(() => {
    if (!gearOpen && !camMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (t === stageRef.current?.renderer.domElement) return;
      if (!gearRef.current?.contains(t)) setGearOpen(false);
      if (!camMenuRef.current?.contains(t)) setCamMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setGearOpen(false);
      setCamMenuOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [gearOpen, camMenuOpen]);
  // the "swipe to look around" tip: a moment after the first load has faded into the live, on the free camera with
  // nothing else open over the stage (a link that opens On air gets it when the visitor first switches to orbiting)
  const lookTipClear =
    gatePhase === "done" && !onAir && !fixedView && !fanCam && !audioOnly &&
    !camMenuOpen && !gearOpen && !browserOpen && !shortcutsOpen && !showDiag && !crashNote && !cleanView && !videoExportOpen;
  /** A finger went down on the stage to dismiss the tip: its tap mustn't also show or hide the controls (tapRef). */
  const lookTipTapRef = useRef(false);
  // it comes up only once motion and audio are there (it takes the phone's spinner's place), but a later wait for
  // them doesn't take it down
  const lookTipCanShow = lookTipClear && !buffering && !audioWait;
  useEffect(() => {
    if (lookTip !== "due" || !lookTipCanShow) return;
    let id = 0;
    // not while the tab is in the background: it would time out unseen and still count as a showing
    const arm = () => {
      window.clearTimeout(id);
      if (!document.hidden) id = window.setTimeout(show, LOOK_TIP_DELAY_MS);
    };
    const show = () => {
      if (document.hidden) return;
      noteLookTipShown();
      setLookTip("shown");
    };
    arm();
    document.addEventListener("visibilitychange", arm);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("visibilitychange", arm);
    };
  }, [lookTip, lookTipCanShow]);
  useEffect(() => {
    if (lookTip === "leaving") {
      const id = window.setTimeout(() => setLookTip("off"), 300);
      return () => window.clearTimeout(id);
    }
    if (lookTip !== "shown") return;
    const hide = () => setLookTip("leaving");
    if (!lookTipClear) return hide();
    // gone after a few seconds on screen (the clock stops while the tab is in the background), or as soon as a
    // finger or the mouse goes down on the stage (the drag it teaches goes through to the controls) or a key is pressed
    let id = 0;
    const arm = () => {
      window.clearTimeout(id);
      if (!document.hidden) id = window.setTimeout(hide, LOOK_TIP_MS);
    };
    const onDown = () => {
      lookTipTapRef.current = true;
      // StageTaps reports a tap from its pointerup listener, before this clears the flag; a drag never reports one
      const clear = () => window.setTimeout(() => (lookTipTapRef.current = false));
      window.addEventListener("pointerup", clear, { once: true });
      window.addEventListener("pointercancel", clear, { once: true });
      hide();
    };
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey && !e.altKey && !["Shift", "Control", "Alt", "Meta"].includes(e.key)) hide();
    };
    arm();
    const box = stageBoxRef.current;
    box?.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", arm);
    return () => {
      window.clearTimeout(id);
      box?.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", arm);
    };
  }, [lookTip, lookTipClear]);
  // controls over the picture and up: lift the subtitles just clear of them (the scrub bar, or on phones the row
  // above it)
  const pictureRef = useRef<HTMLDivElement>(null);
  const scrubRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrubRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScrubW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [index]);
  const playRowRef = useRef<HTMLDivElement>(null);
  const [subLift, setSubLift] = useState(0);
  useEffect(() => {
    if (!overlay || chromeHidden) {
      setSubLift(0);
      return;
    }
    const measure = () => {
      const pic = pictureRef.current?.getBoundingClientRect();
      const bar = scrubRef.current?.getBoundingClientRect();
      const row = playRowRef.current?.getBoundingClientRect();
      const top = Math.min(bar?.top ?? Infinity, row?.top ?? Infinity);
      if (pic && top < Infinity) setSubLift(Math.max(0, Math.round(pic.bottom - top + 6)));
    };
    measure();
    const t = setTimeout(measure, 350); // after the controls' fade-in and any layout change
    window.addEventListener("resize", measure);
    return () => {
      clearTimeout(t);
      window.removeEventListener("resize", measure);
    };
  }, [fs, overlay, chromeHidden, portrait]);
  useEffect(() => {
    const own = savedHidden.current ? { ...settings, hidden: savedHidden.current } : settings;
    save(storageKey, JSON.stringify(own));
  }, [storageKey, settings]);

  const base = `${ASSET_BASE}/${liveId}`;
  const duration = index?.duration ?? 0;

  // A Fes×LIVE held as several lives that evening (live_index.json slots): each part, linked where it's in the viewer
  const [parts, setParts] = useState<{ name: string; id: string | null; current: boolean }[]>([]);
  // the story part that comes right after this live (a Fes×LIVE in the story's timeline), for Up next back to the story
  const [storyNext, setStoryNext] = useState<Extract<TimelineItem, { kind: "part" }> | null>(null);
  // its archive entry's name (the game's) and picture, for its download: the archive list's, so the Downloads tab shows
  // the same
  const [archiveEntry, setArchiveEntry] = useState<{ name: string; thumb?: string } | null>(null);
  const uiLangNow = useUiLang();
  const indexTitle = index?.title;
  // (the same array between draws: the viewer draws all through playback)
  const liveDownload = useMemo<DownloadItem[] | null>(() => {
    const name = archiveEntry?.name ?? indexTitle;
    return liveId && name ? [{ key: liveId, title: liveTitle(name), thumb: archiveEntry?.thumb }] : null;
    // (liveTitle reads the UI language: uiLangNow stands for it)
  }, [liveId, archiveEntry, indexTitle, uiLangNow]);
  // the lock screen's player: the live's name, and its archive picture once the archive entry is in
  const nowPlaying = liveDownload?.[0];
  useNowPlaying(nowPlaying ? { title: nowPlaying.title, artwork: nowPlaying.thumb && `/assets/${nowPlaying.thumb}` } : null);
  // Download tapped before the archive entry is in: fetched then, for its picture
  const resolveLiveDownload = useCallback(
    () =>
      loadLiveIndex().then((ix): DownloadItem[] => {
        const own = ix.lives.find((l) => l.viewer?.id === liveId);
        if (!own || !liveId) throw new Error(`${liveId} isn't in the archive index`);
        return [{ key: liveId, title: liveTitle(own.name), thumb: own.thumbnail ?? undefined }];
      }),
    [liveId, liveTitle]
  );
  useEffect(() => {
    let live = true;
    setArchiveEntry(null);
    setStoryNext(null);
    // the whole archive index (~175 KB) for six lives' parts: once the page is idle, not alongside the live's own loads
    const load = () =>
      loadLiveIndex()
        .then((ix) => {
          const own = ix.lives.find((l) => l.viewer?.id === liveId);
          const byArchive = new Map(ix.lives.map((l) => [l.archiveId, l]));
          const list = (own?.slots ?? []).map((a) => byArchive.get(a)).filter((l) => !!l);
          if (!live) return;
          setParts(list.map((l) => ({ name: liveName(l.name), id: l.viewer?.id ?? null, current: l === own })));
          if (own) setArchiveEntry({ name: own.name, thumb: own.thumbnail ?? undefined });
          // the story part right after this live in the story's timeline (src/storyTimeline.ts), if any
          const archiveId = own?.archiveId;
          if (archiveId)
            // the placed lives with what they open (a locked live in between doesn't stand in the way; the browser has the
            // live index cached by now)
            Promise.all([loadStoryIndex(), loadStoryLives()])
              .then(([story, lives]) => live && setStoryNext(partAfterLive(story, lives, archiveId)))
              .catch(() => {}); // no story Up next without them
        })
        .catch(() => {}); // no parts list without the index
    const idle = typeof requestIdleCallback === "function" ? requestIdleCallback(load, { timeout: 15000 }) : null;
    const timer = idle === null ? setTimeout(load, 5000) : null;
    return () => {
      live = false;
      if (idle !== null) cancelIdleCallback(idle);
      if (timer !== null) clearTimeout(timer);
    };
  }, [liveId]);
  const currentPart = parts.findIndex((p) => p.current);
  const nextPart = currentPart >= 0 ? parts[currentPart + 1] : undefined;
  // the parts' names share their start ("104期 Fes×LIVE ラブライブ！決勝大会プレーオフ" / "… エキシビション"): the next one
  // by the words that differ
  const nextLabel = useMemo(() => {
    if (!nextPart) return "";
    const own = parts[currentPart].name.split(" ");
    const words = nextPart.name.split(" ");
    let same = 0;
    while (same < words.length - 1 && words[same] === own[same]) same++;
    return words.slice(same).join(" ");
  }, [parts, currentPart, nextPart]);
  // the last seconds of a Fes×LIVE's first part: on to the next, as the stream's own end card sent viewers
  // ("この後、… 開演！ Fes×LIVEロビーへ移動し…")
  const showUpNext = !!nextPart?.id && duration > 0 && time >= duration - 20 && !cleanView;
  const upNextLink = (className: string) => (
    <a
      href={`?live=${encodeURIComponent(nextPart!.id!)}`}
      className={`items-center gap-2 px-3 py-2 text-sm text-white touch:py-3 ${className}`}
      title={nextPart!.name}
    >
      <span className="shrink-0 text-xs font-medium uppercase tracking-wide text-action">Up next</span>
      <span className="min-w-0 flex-1 truncate font-jp">{nextLabel}</span>
      <ChevronRight size={16} className="shrink-0" />
    </a>
  );

  // and back to the story: the part that came right after this live (its first part's end too where a part came between,
  // 103期10月度 第1部 → ED1), in the same window, as a card with the part's thumbnail. A part left mid-way resumes where
  // it was left (`&resume=1`, the reader's text-based resume)
  const showStoryNext = !!storyNext && duration > 0 && time >= duration - 20 && !cleanView;
  const storyNextLink = (className: string) => {
    const { series, part } = storyNext!;
    const resume = isMidPart(getLibrary().progress[part.scriptId]);
    return (
      <a
        href={`${import.meta.env.BASE_URL}?story=${part.slug}${resume ? "&resume=1" : ""}`}
        className={`items-center gap-2.5 px-2 py-1.5 text-sm text-white ${className}`}
        title={`${series.title} ${part.label}`}
      >
        {part.thumbnail && <img src={assetUrl(part.thumbnail)} alt="" className="aspect-[828/238] h-10 shrink-0 rounded object-cover" />}
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-medium uppercase tracking-wide text-action">Up next</span>
          <span className="block truncate">
            {[series.yearText, series.monthText, part.label].filter(Boolean).join(" ")}
            <span className="ml-1.5 text-slate-400">{series.titleEn ?? series.title}</span>
          </span>
        </span>
        <ChevronRight size={16} className="shrink-0" />
      </a>
    );
  };

  const songs = useMemo(() => (index ? liveSongs(index) : []), [index]);
  const byChapter = !!index && liveByChapter(index);

  // load the live index
  useEffect(() => {
    fetch(`${base}/index.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`index.json: HTTP ${r.status}`);
        return r.json();
      })
      .then((ix: LiveIndex) => setIndex(ix))
      .catch((e) => setError(String(e)));
  }, [base]);

  // Subtitles (subs.json), when the live has them; the language is chosen device-wide, once for the
  // With×MEETS (on by default) and once for the concerts (off by default; the CC button turns them on)
  const [subs, setSubs] = useState<Subtitles | null>(null);
  const subModeKey = choreo ? SUB_MODE_CONCERT_STORAGE_KEY : SUB_MODE_STORAGE_KEY;
  const [subMode, setSubModeState] = useState<SubMode>(() => storedSubMode(subModeKey, choreo ? "off" : "en"));
  const setSubMode = (m: SubMode) => {
    setSubModeState(m);
    save(subModeKey, m);
    if (m !== "off") save(SUB_LAST_STORAGE_KEY, m);
  };
  const toggleSubs = () => setSubMode(subMode === "off" ? lastSubMode() : "off");
  const [subStyle, setSubStyleState] = useState<SubStyle>(
    () => (localStorage.getItem(SUB_STYLE_STORAGE_KEY) as SubStyle | null) ?? "box",
  );
  const setSubStyle = (st: SubStyle) => {
    setSubStyleState(st);
    localStorage.setItem(SUB_STYLE_STORAGE_KEY, st);
  };
  useEffect(() => {
    setSubs(null);
    if (!index?.subs) return;
    let live = true;
    loadSubtitles(`${base}/${index.subs}`)
      .then((s) => live && setSubs(s))
      .catch((e) => console.warn("subtitles:", e));
    return () => {
      live = false;
    };
  }, [base, index]);

  // The game's chat panel (src/live/chat, #1042): the chat the archive kept, on the clock; shown or not device-wide.
  // seekCount tells it a seek from playing on (the game's archive cleared its logs on one)
  const [seekCount, setSeekCount] = useState(0);
  const [chat, setChat] = useState<ChatRecord[]>([]);
  const [emojiSheet, setEmojiSheet] = useState<EmojiSheet | null>(null);
  const [chatOpen, setChatOpenState] = useState(() => localStorage.getItem(CHAT_OPEN_STORAGE_KEY) === "1");
  const setChatOpen = (open: boolean) => {
    setChatOpenState(open);
    localStorage.setItem(CHAT_OPEN_STORAGE_KEY, open ? "1" : "0");
  };
  useEffect(() => {
    setChat([]);
    if (!chatOpen) return; // fetched once the panel is opened, not on every load of a shared link
    let live = true;
    loadChat(ASSET_BASE, liveId)
      .then((r) => live && setChat(r))
      .catch((e) => console.warn("chat:", e));
    return () => {
      live = false;
    };
  }, [liveId, chatOpen]);
  useEffect(() => {
    if (!chatOpen || emojiSheet) return;
    loadEmoji(ASSET_BASE).then(setEmojiSheet, (e) => console.warn("chat emoji:", e));
  }, [chatOpen, emojiSheet]);
  // under the picture where the page puts its sidebar under it and the screen is upright (the game's landscape live on
  // a portrait device), else over its right side (a landscape phone too, as the game's landscape device)
  const [uprightStacked, setUprightStacked] = useState(() => matchMedia(`(orientation: portrait) and (not (${WIDE_QUERY}))`).matches);
  useEffect(() => {
    const mq = matchMedia(`(orientation: portrait) and (not (${WIDE_QUERY}))`);
    const on = () => setUprightStacked(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const chatBelow = uprightStacked && !fs && !portrait;
  // a landscape live's chat column (711 of the 1920 × 1080 canvas) takes the picture's right side: the camera row and
  // the View button move left of it while it's open
  const chatSideW = chatOpen && !chatBelow && !portrait && !cleanView ? Math.round(711 * Math.min(stageBox.w / 1920, stageBox.h / 1080)) : 0;

  // Karaoke lyrics (karaoke.json) for Fes×LIVE concerts, when present; off until turned on (the first time,
  // kana: lastKaraokeMode), then the choice persisted device-wide
  const karaokeRef = useRef<KaraokeHandle | null>(null);
  const [karaoke, setKaraoke] = useState<KaraokeFile | null>(null);
  const [karaokeMode, setKaraokeModeState] = useState<KaraokeMode>(() => {
    const saved = localStorage.getItem(KARAOKE_MODE_STORAGE_KEY);
    return saved === "kana" || saved === "romaji" ? saved : "off";
  });
  const setKaraokeMode = (m: KaraokeMode) => {
    setKaraokeModeState(m);
    save(KARAOKE_MODE_STORAGE_KEY, m);
    if (m !== "off") save(KARAOKE_LAST_STORAGE_KEY, m);
  };
  const toggleKaraoke = () => setKaraokeMode(karaokeMode === "off" ? lastKaraokeMode() : "off");
  // the audience calls over the karaoke songs (mix.ts), off until turned on, then persisted device-wide
  const [mixMode, setMixModeState] = useState<MixMode>(() => parseMixMode(localStorage.getItem(MIX_MODE_STORAGE_KEY)));
  const setMixMode = (m: MixMode) => {
    setMixModeState(m);
    save(MIX_MODE_STORAGE_KEY, m);
  };
  useEffect(() => {
    setKaraoke(null);
    if (!index?.karaoke) return;
    let live = true;
    loadKaraoke(`${base}/${index.karaoke}`)
      .then((k) => live && setKaraoke(k))
      .catch((e) => console.warn("karaoke:", e));
    return () => {
      live = false;
    };
  }, [base, index]);

  // fixes drawn over the file as it is (karaokeFix.ts): a review link's (`kfix`, for the live it opened) and the one
  // being drafted in the fix sheet (KaraokeFixSheet.tsx), which nobody else sees until it's reviewed and applied
  const linkFixes = useMemo(() => (params.get("live") === liveId ? parseKfix(params.get("kfix")) : []), [params, liveId]);
  const [fixSheetAt, setFixSheetAt] = useState<number | null>(null);
  const spanTimer = useRef(0);
  const [draftFix, setDraftFix] = useState<KaraokeFix | null>(null);
  const shownKaraoke = useMemo(
    () => karaoke && applyKaraokeFixes(karaoke, draftFix ? [...linkFixes, draftFix] : linkFixes),
    [karaoke, linkFixes, draftFix],
  );
  useEffect(() => {
    if (karaokeMode === "off") setFixSheetAt(null);
  }, [karaokeMode]);
  // the sheet's Play pauses after its line only while the sheet is open
  useEffect(() => {
    if (fixSheetAt === null) window.clearInterval(spanTimer.current);
  }, [fixSheetAt]);

  // subtitles or lyrics at the bottom of the picture: the motion-gap box goes up with the other notices
  const textAtBottom = (!!subs && subMode !== "off") || (!!karaoke && (karaokeMode !== "off" || mixMode !== "off"));

  // build the stage
  useEffect(() => {
    if (!index || !containerRef.current) return;
    const store = new ChunkStore(base, index);
    storeRef.current = store;
    const stage = new LiveStage(containerRef.current, store, index, ASSET_BASE, base);
    if (params.get("astc") === "0") stage.useAstc = false;
    // the first load's cover hides the stage: no frame to keep, so upload without spreading it over frames
    if (gateRef.current.open) stage.uploadBudgetMs = Infinity;
    stageRef.current = stage;
    (window as unknown as { __liveStage?: LiveStage }).__liveStage = stage; // for debugging in devtools
    deviceRef.current = deviceInfo(stage.renderer);
    framesRef.current = new FrameStats();
    console.info(`[live] device: ${deviceLine(deviceRef.current)}`);
    // the same report as the panel's Copy button, from devtools
    (window as unknown as { __liveReport?: () => object }).__liveReport = () => reportRef.current();
    const onResize = () => {
      stage.resize();
      setNarrowStage((containerRef.current?.clientWidth ?? 1000) < (isTouch() ? 560 : 440)); // the camera bar's width, roughly
    };
    onResize();
    window.addEventListener("resize", onResize);
    const ro = new ResizeObserver(onResize);
    ro.observe(containerRef.current);
    const taps = new StageTaps(containerRef.current, stage.renderer.domElement, stage.controls, (x, y, t) => tapRef.current(x, y, t), () => clickRef.current());
    // the user grabbed the view (orbit, pan or zoom; a tap never reaches the controls)
    let turn: { x: number; y: number; angle: number } | null = null;
    const onGrab = () => {
      setCameraMoved(true);
      turn = null;
    };
    stage.controls.addEventListener("start", onGrab);
    // a drag that turned the view: they know how to look around, so the tip goes and won't come back (LookTip.tsx).
    // Measured from the pointer's travel while the controls are turning (they turn 2π per stage height), not from
    // the camera, which damping turns mostly after the finger lifts (on a slow phone, nearly all of it). Zooms and
    // pans don't count.
    const onTurn = (e: PointerEvent) => {
      const state = (stage.controls as unknown as { state: number }).state;
      if (state !== ORBIT_ROTATE && state !== ORBIT_TOUCH_ROTATE) return void (turn = null);
      if (turn) turn.angle += (2 * Math.PI * stage.controls.rotateSpeed * Math.hypot(e.clientX - turn.x, e.clientY - turn.y)) / stage.renderer.domElement.clientHeight;
      turn = { x: e.clientX, y: e.clientY, angle: turn?.angle ?? 0 };
      if (turn.angle < LOOKED_AROUND_RAD) return;
      stage.renderer.domElement.removeEventListener("pointermove", onTurn);
      noteLookedAround();
      setLookTip((s) => (s === "due" ? "off" : s));
    };
    if (!lookedAround()) stage.renderer.domElement.addEventListener("pointermove", onTurn);

    const song = params.get("song");
    const startT = Number(params.get("t") ?? NaN);
    const tl = (index.timelines as { start: number; label?: string }[]).find((x) => x.label?.startsWith(song ?? "aishii"));
    const t0 = restoredPosition(liveId, index.duration) ?? (Number.isFinite(startT) ? startT : Math.max(0, tl?.start ?? 0));
    if (audioRef.current && !clockRef.current) clockRef.current = new PlaybackClock(audioRef.current);
    if (clockRef.current) clockRef.current.time = t0;
    setTime(t0);
    setBuffering(!store.isReady(t0));
    store.prefetch(t0);
    if (!castParsed.current) {
      castParsed.current = true;
      castRef.current = parseCast(params, index.members.map((m) => m.characterId));
      setCast(castRef.current);
      urlHidden.current = parseHidden(params, index.members.map((m) => m.characterId));
      const fromLink = urlHidden.current;
      if (fromLink) {
        setSettings((s) => {
          savedHidden.current = s.hidden;
          return { ...s, hidden: fromLink };
        });
      }
      // `stage`: the 3D venue on (1) or off (0), where the live has one (a link opens it the way it was filmed)
      const stageParam = params.get("stage");
      if ((stageParam === "1" || stageParam === "0") && index.stage) setStageChoice(stageParam === "1");
      // `view`: a camera preset, the broadcast's cameras (`onair`), the game's Arena / Stand view, where offered, or
      // My camera (`mycam`); `mycam`: a link's actions (myCamera.ts decodeMoves), which open My camera. They become
      // the visitor's work here unless they have their own, which stays until they edit the link's
      const view = params.get("view");
      const linkMoves = decodeMoves(params.get("mycam"));
      if (linkMoves?.length) {
        let own = false;
        try {
          own = !!localStorage.getItem(`live-viewer:${liveId}:mycam`);
        } catch {}
        myFromLink.current = own;
        setMyClipsState(linkMoves);
        setParam("mycam", ""); // the address bar doesn't carry it: the Share button adds the moves on screen
      }
      if (linkMoves?.length || view === "mycam") setMyCam(true);
      else if (view === "onair" && hasOnAir) setOnAir(true);
      else if (view === "arena" || view === "stand") {
        if (fixedViews.includes(view)) selectFixedView(view);
      } else if (CAMERAS.some((c) => c === view)) setCamera(view as CameraPreset);
      setLinkApplied(true);
    }
    stage.setCast(castRef.current); // before preload, so it loads the costumes she'll be drawn in
    // `pjsk`: Project Sekai stand-ins, `<character id>:<model id>` pairs (pjsk/models.json), e.g. 1023:07airi
    const pjsk = new URLSearchParams(window.location.search).get("pjsk");
    if (pjsk) {
      stage.setPjskCast(Object.fromEntries(pjsk.split(",").map((p) => p.split(":")).filter((p) => p.length === 2 && p[1])));
    }
    stage.preload(t0);

    return () => {
      window.removeEventListener("resize", onResize);
      ro.disconnect();
      taps.dispose();
      stage.controls.removeEventListener("start", onGrab);
      stage.renderer.domElement.removeEventListener("pointermove", onTurn);
      stage.dispose();
      stageRef.current = null;
    };
  }, [index, base, params]);

  // the position, for a reload: every 2 s (a timer, so it runs on while a phone has the tab in the background, where
  // the audio plays on and the page can be killed without a pagehide), when the page is hidden, and as it goes
  useEffect(() => {
    let last = NaN;
    const keep = () => {
      const t = clockRef.current?.time;
      if (t === undefined || t === last) return;
      last = t;
      savePosition(liveId, t);
    };
    const timer = setInterval(keep, 2000);
    const onHide = () => document.visibilityState === "hidden" && keep();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", keep);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", keep);
    };
  }, [liveId]);

  // render loop: the playback clock (audio when it plays, else silent) drives everything
  useEffect(() => {
    let raf = 0;
    let lastUi = 0;
    let lastDraw = 0;
    let lastDiag = 0;
    let drawsSinceDiag = 0;
    let lastTick = 0;
    let slowStart = 0;
    let slowFrames = 0;
    const tick = (now: number) => {
      const tickStart = performance.now();
      let drewPlayback = false;
      const clock = clockRef.current;
      const stage = stageRef.current;
      // nothing to draw under the Fes×LIVE browser (it covers the stage); the clock is paused
      if (clock && stage && !browserOpenRef.current) {
        clock.sync();
        if (loopOn && loopA !== null && loopB !== null && loopB > loopA && clock.time >= loopB) {
          if (stage.recorder) finishRecording(); // the loop's wrap ends a recording, as a seek does
          clock.time = loopA;
        }
        const t = clock.time;
        // the frame cap skips drawing, not the clock or the loop logic above; the schedule advances by
        // whole intervals so a 60 fps cap on a 75 or 144 Hz display averages 60, not every other frame
        const interval = fpsCap ? 1000 / fpsCap : 0;
        // render on demand: while paused with nothing changed (time, camera, settings, a load
        // finishing) the update and render are skipped; the cap only paces frames that change
        // offline MP4 export (videoExport.ts) owns the stage until it finishes
        // a loaded cover still hides the stage (On air view with members): its chunks keep prefetching
        // (needsUpdate) but nothing is drawn under it; the next frame after it lifts draws the current time
        if (!clipRenderRef.current && stage.needsUpdate(t) && !coveredRef.current && (!fpsCap || now - lastDraw >= interval - 1)) {
          lastDraw = fpsCap && now - lastDraw < 2 * interval ? lastDraw + interval : now;
          stage.playback.playing = !clock.paused;
          stage.playback.rate = clock.rate;
          stage.update(t);
          // playback frames only: a paused view draws on demand, and loading frames (costume setup, a
          // chunk not there yet) aren't what playback costs; recorded at the end of the tick
          drewPlayback = !clock.paused && !busyRef.current && !!storeRef.current?.isReady(t);
          if (!drewPlayback) framesRef.current.gap();
          drawsSinceDiag++;
        }
        // 60 fps karaoke canvas sweep directly off PlaybackClock (no React re-render per frame)
        if (!clipRenderRef.current) karaokeRef.current?.draw(t);
        // Auto quality counts animation frames while playing (not draws, so a frame cap isn't slow);
        // a gap of over a second (a hidden or throttled tab, not a slow frame) starts the window over;
        // never while exporting offline
        if (!autoQualityRef.current || clock.paused || busyRef.current || clipRenderRef.current || now - lastTick > 1000 || document.hidden) {
          slowStart = now;
          slowFrames = 0;
        } else if (++slowFrames && now - slowStart >= SLOW_WINDOW_MS) {
          if ((slowFrames * 1000) / (now - slowStart) < SLOW_FPS) stepDownRef.current();
          slowStart = now;
          slowFrames = 0;
        }
        lastTick = now;
        if (!clipRenderRef.current && now - lastUi > 50) {
          lastUi = now;
          setTime(clock.time);
          setPlaying(!clock.paused);
          setSilent(clock.silentReason);
          setBuffering(!storeRef.current?.isReady(t));
          // a grace, as video players have: the hold after every seek lasts until the sound starts (up to ~0.7 s)
          setAudioWait(clock.slowStart ? "slow" : clock.waitedMs > AUDIO_WAIT_GRACE_MS ? "wait" : null);
          const loaded = stage.loadedModels();
          setModels(loaded);
          const pending = stage.pendingStageModels(t);
          setLoadingStageModels((prev) =>
            prev.length === pending.length && prev.every((n, i) => n === pending[i]) ? prev : pending,
          );
          setLoadingVenue(stage.stageLoading);
          // (the venue is the only GLB the viewer loads through glbDownloads)
          let dl: GlbProgress | undefined;
          if (stage.stageLoading) for (const [url, p] of glbDownloads()) if (/\/live\/stage\/[^/?]+\.glb$/.test(url)) dl = p;
          const mb = { loaded: Math.floor((dl?.loaded ?? 0) / 1e5), total: Math.ceil((dl?.total ?? 0) / 1e5), downloading: !!dl };
          setVenueMb((p) => (p.loaded === mb.loaded && p.total === mb.total && p.downloading === mb.downloading ? p : mb));
          setUnlit(stage.lightingMissing);
          setPartlyLit(stage.lightingPartial);
          setStageSettled(stage.stageReady);
          const g = gateRef.current;
          if (g.open) {
            g.startedAt ||= now;
            g.models = Math.max(g.models, pending.length);
            g.venue ||= !stage.stageReady;
            const motionOk = !!storeRef.current?.isReady(t);
            const venueOk = stage.stageReady;
            const total = 1 + g.models + (g.venue ? 1 : 0);
            g.done = Math.min(total, Math.max(g.done, Number(motionOk) + (g.models - pending.length) + (g.venue && venueOk ? 1 : 0)));
            const done = motionOk && venueOk && !pending.length ? total : Math.min(g.done, total - 1);
            const label = pending.length
              ? `Loading 3D models · ${pending.slice(0, 3).join(", ")}${pending.length > 3 ? "…" : ""}`
              : !venueOk ? "Loading the stage" : !motionOk ? "Loading motion" : "Ready";
            setGate((p) => (p.done === done && p.total === total && p.label === label ? p : { done, total, label }));
            if (done >= total || now - g.startedAt > GATE_TIMEOUT_MS) {
              g.open = false;
              loadShown({ astc: stage.useAstc, timedOut: done < total }); // this visit's load time (src/loadReport.ts)
              stage.uploadBudgetMs = UPLOAD_BUDGET_MS;
              setGatePhase("fading");
              g.fadeTimer = window.setTimeout(() => setGatePhase("done"), GATE_FADE_MS);
            }
          }
          busyRef.current =
            !storeRef.current?.isReady(t) || clock.waiting || pending.length > 0 || stage.stageLoading ||
            // phones load costumes as needed: any being set up still hitches frames
            (stage.lowMemory ? stage.rigsLoading() > 0 : loaded.loaded + loaded.missing < loaded.total);
          const rec = stage.recorder;
          if (rec?.broken) finishRecording(); // a seek or a loop's wrap ends it
          else if (rec) setMyRec(rec.recording);
          setMyFree(stage.myCameraFree);
          const staged = stage.onStageMembers();
          setOnStage((prev) => (prev.size === staged.size && [...staged].every((c) => prev.has(c)) ? prev : staged));
          if (now - lastDiag > 500) {
            const d = stage.diagnostics();
            const perf = perfSnapshot(d);
            crashGuardRef.current?.beat(d, qualityRef.current, perf);
            const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
            const h = historyRef.current;
            h.push({
              at: now,
              heapMB: heap ? heap.usedJSHeapSize / 1e6 : null,
              dataMB: (d.motion.bytes + d.lip.bytes + d.sub.bytes) / 1e6,
              downloads: d.motion.inflight + d.lip.inflight + d.sub.inflight,
              costumes: d.rigs,
              textureMB: d.textureMB,
              textures: d.textures,
              fps: lastDiag ? (drawsSinceDiag * 1000) / (now - lastDiag) : 0,
            });
            if (h.length > 240) h.shift();
            drawsSinceDiag = 0;
            lastDiag = now;
            if (showDiagRef.current) {
              setDiag(d);
              setPerf(perf);
              setHistory(h.slice());
            }
          }
        }
      }
      // the viewer's main-thread work for the frame: the whole tick (update, UI state, diagnostics). React
      // renders the state set here later, outside it, so slow re-renders show in the interval instead
      if (drewPlayback) framesRef.current.record(now, performance.now() - tickStart);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [loopOn, loopA, loopB, fpsCap]);

  useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    a.volume = volume;
    a.muted = muted;
  }, [volume, muted]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !index) return;
    for (const m of index.members) stage.setVisible(m.characterId, !hidden.includes(m.characterId));
    stage.plain = plain;
  }, [hidden, plain, index]);

  useEffect(() => {
    // not before the URL's cast has been read, nor with the stale state of the render that read it
    if (!index || !castParsed.current || cast !== castRef.current) return;
    stageRef.current?.setCast(cast);
    writeCast(cast, index.members.map((m) => m.characterId));
  }, [cast, index]);

  useEffect(() => {
    // likewise the hidden members, once the URL's are in the settings (not the saved ones they replace)
    if (!index || !castParsed.current || (urlHidden.current && hidden !== urlHidden.current)) return;
    urlHidden.current = null;
    writeHidden(hidden, index.members.map((m) => m.characterId));
  }, [hidden, index]);

  // and the 3D stage and the camera view, so a shared link opens the way it looks here (the stage only when
  // switched by hand: otherwise it follows the visitor's own quality, as it does here)
  const linkStage = index?.stage && !audioOnly && stageChoice !== null ? stageChoice : undefined;
  // following a member or the fan cam is no preset: the link then names no view rather than a wrong one
  const linkView = follow !== null || fanCam ? undefined : onAir ? "onair" : myCam ? "mycam" : fixedView ?? (camera === "front" ? undefined : camera);
  useEffect(() => {
    if (!linkApplied) return;
    setParam("stage", linkStage === undefined ? "" : linkStage ? "1" : "0");
    setParam("view", linkView ?? "");
  }, [linkApplied, linkStage, linkView]);

  // A new stage takes the view the state says: the link's (or the visitor's) view went to the stage current
  // then, and StrictMode's second run of the build effect replaces it before the render that has the view.
  // The preset first (what on air and the Arena / Stand view hand back to); the setters skip what's shown.
  // Following a member and the fan cam aren't carried over.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || follow !== null || fanCam) return;
    if (stage.preset !== camera) stage.setCamera(camera);
    if (fixedView) {
      if (stage.fixedView !== fixedView) stage.setFixedView(fixedView);
    } else if (onAir) stage.setOnAir(true);
    else if (myCam) stage.setMyCamera(true);
  }, [camera, fixedView, onAir, myCam, follow, fanCam, index]);

  // My camera's fixed cameras for a cut: the venue's Arena and Stand views at their default framing, where offered,
  // and the stream's own created fixed cameras (index.json cameras)
  const myCameras = useMemo(() => {
    const out: { id: string; label: string; cam: FixedCam }[] = [];
    const venue = stageCameras(index?.stage);
    if (venue) for (const v of fixedViews) out.push({ id: v, label: v === "arena" ? "Arena" : "Stand", cam: { position: venue[v].position, euler: venue[v].euler, fov: venue[v].fov } });
    for (const c of index?.cameras ?? []) out.push({ id: `f${c.index}`, label: `Camera ${c.index}`, cam: { position: c.position, euler: c.euler, fov: c.fov } });
    return out;
  }, [index, fixedViews]);

  // the work compiled into a song camera timeline for the stage's player (after the stage is built, above)
  useEffect(() => {
    if (!index) return;
    const work = compileWork(myClips, { members: index.members.map((m) => m.characterId), fixed: Object.fromEntries(myCameras.map((c) => [c.id, c.cam])) });
    stageRef.current?.setMyCameraWork(work);
  }, [myClips, myCameras, index]);

  // kept on the device per live (not a link's moves while the visitor has their own)
  useEffect(() => {
    if (myFromLink.current) return;
    // a moment after the last change: a drag changes the work on every pointer move
    const id = window.setTimeout(() => {
      try {
        if (myClips.length) localStorage.setItem(myCamKey, toCsv(liveId, myClips));
        else localStorage.removeItem(myCamKey);
      } catch {
        setMyNote("Couldn't keep it on this device. Save a file.");
      }
    }, 300);
    return () => window.clearTimeout(id);
  }, [myClips, myCamKey, liveId]);


  useEffect(() => {
    if (!myNote) return;
    const id = window.setTimeout(() => setMyNote(null), 4000);
    return () => window.clearTimeout(id);
  }, [myNote]);

  useEffect(() => {
    if (stageRef.current) stageRef.current.mirror = mirror;
  }, [mirror, index]);

  useEffect(() => {
    stageRef.current?.setStage(showStage);
  }, [showStage, index]);

  useEffect(() => {
    setPlayer(stageRef.current?.setPlayer(playerOn) ?? null);
  }, [playerOn, index]);
  useEffect(() => {
    if (!player) {
      setPlayerCam(null);
      return;
    }
    return player.subscribe((h) => setPlayerCam(h.cameraMode));
  }, [player]);
  useEffect(() => {
    // a player view took the camera (LiveStage gave way): the stream's camera, fan cam and fixed views are off
    if (!playerCam) return;
    setOnAirState(false);
    setMyCamState(false); // (My camera, beta: LiveStage left it too)
    if (fanCam) setFollow(null); // the stage stopped following her with the fan cam
    setFanCam(false);
    setFixedViewState(null);
    // only when a player view takes over
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerCam]);

  // off: the view stops where the pointer lets go (each move is applied whole), for lining up a screenshot
  useEffect(() => {
    if (stageRef.current) stageRef.current.cameraGlide = glide;
  }, [glide, index]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.movingLights = lights;
    stage.bloom = bloom;
    stage.faces = faces;
    stage.subBones = secondary;
    stage.cloth = secondary;
    stage.crowd = crowd;
    stage.cullMembers = cull;
    stage.setResolution(resolution);
    // frame timings and hints describe the settings they were measured with
    framesRef.current = new FrameStats();
  }, [lights, bloom, faces, secondary, crowd, resolution, cull, index]);
  fpsCapRef.current = fpsCap;

  const seek = useCallback(
    (t: number) => {
      const clock = clockRef.current;
      if (!clock || gateRef.current.open) return; // the first load's gate: nothing moves until the live is shown
      if (stageRef.current?.recorder) finishRecording(); // a seek ends a recording (it keeps what it took)
      clock.time = Math.min(Math.max(0, t), duration || t);
      setTime(clock.time);
      setSeekCount((n) => n + 1);
      crashGuardRef.current?.note(`seek ${fmt(clock.time)}`);
    },
    [duration],
  );

  /** Shift held: the skip buttons and arrow keys step 1 s instead of 5, and hold-to-slow goes slower. */
  const [shiftHeld, setShiftHeld] = useState(false);
  const skipStep = skipFor(shiftHeld);
  useEffect(() => {
    // every key and click carries the real Shift state, which fixes a release the page missed (an OS
    // shortcut swallowing the keyup); typing in a field or the archive browser doesn't switch it on
    const sync = (e: KeyboardEvent | PointerEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT");
      setShiftHeld(e.shiftKey && !typing && !browserOpenRef.current);
    };
    const release = () => setShiftHeld(false); // Shift let go in another window
    window.addEventListener("keydown", sync);
    window.addEventListener("keyup", sync);
    window.addEventListener("pointerdown", sync);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", sync);
      window.removeEventListener("keyup", sync);
      window.removeEventListener("pointerdown", sync);
      window.removeEventListener("blur", release);
    };
  }, []);

  /**
   * Skip by delta seconds with a YouTube-style "‹ −5" flash on that side of the stage; skips the same
   * way while it's still showing add up (−5, −10, …).
   */
  const [seekFlash, flashSeek] = useSeekFlash();
  /** repeat: a held key's auto-repeat, which adds to the total without popping the flash in again */
  const seekBy = (delta: number, repeat = false) => {
    const clock = clockRef.current;
    if (!clock) return;
    const from = clock.time;
    seek(from + delta);
    flashSeek(clock.time - from, repeat); // less than delta at either end of the live
  };

  // a finger's tap on the stage, as in the YouTube app: with the controls over the picture (full screen,
  // phones) it shows them, or hides them if they're up; a double tap on the left or right third skips back
  // or forward by the skip buttons' 5 s (and puts the controls back the way they were before its first
  // tap), each further tap there adding 5 more. With the UI hidden (Hide UI) a tap brings it back, and a
  // double tap skips without it
  clickRef.current = () => photoMode && showControls();
  tapRef.current = (x, y, now) => {
    // a tap on the look-around tip only dismisses it (the controls it covered come back as they were)
    if (lookTipTapRef.current) {
      lookTipTapRef.current = false;
      return;
    }
    // a tap outside the open gear panel or camera menu only closes it
    if (gearOpen || camMenuOpen) {
      setGearOpen(false);
      setCamMenuOpen(false);
      return;
    }
    const r = containerRef.current?.getBoundingClientRect();
    if (!r) return;
    const f = (x - r.left) / r.width;
    const side = f < 1 / 3 ? -1 : f > 2 / 3 ? 1 : 0;
    const last = lastTapRef.current;
    if (side && last && last.side === side && now - last.t < DOUBLE_TAP_MS) {
      lastTapRef.current = { ...last, t: now, skipped: true };
      window.clearTimeout(photoTapRef.current);
      // (a busy phone can run the first tap's timer before this tap's handler: hide the UI again)
      if (last.photo) setPhotoMode(true);
      else if (!last.skipped && overlay) (last.wasHidden ? hideChrome : pokeChrome)();
      seekBy(side * skipFor(false));
      return;
    }
    lastTapRef.current = { t: now, side, wasHidden: chromeHidden, photo: photoMode, skipped: false };
    window.clearTimeout(photoTapRef.current);
    if (photoMode) {
      // not straight away on the sides: undoing it for a double tap would lay the page out twice
      if (side) photoTapRef.current = window.setTimeout(showControls, DOUBLE_TAP_MS);
      else showControls();
    } else if (overlay) (chromeHidden ? pokeChrome : hideChrome)();
  };

  const togglePlay = useCallback(() => {
    const clock = clockRef.current;
    if (!clock || gateRef.current.open) return; // the first load's gate: play waits for it
    crashGuardRef.current?.note(clock.paused ? "play" : "pause");
    if (clock.paused) {
      if (loopOn && loopA !== null && loopB !== null && (clock.time >= loopB || clock.time < loopA)) clock.time = loopA;
      clock.play();
    } else clock.pause();
    setPlaying(!clock.paused);
  }, [loopOn, loopA, loopB]);

  // the karaoke fix sheet (KaraokeFixSheet.tsx): it opens paused on the line just sung, and its Play plays the line
  // and pauses after it (unless playback is moved away meanwhile)
  useEffect(() => () => window.clearInterval(spanTimer.current), []);
  const openFixSheet = () => {
    const clock = clockRef.current;
    if (clock && !clock.paused) clock.pause();
    setPlaying(false);
    setGearOpen(false);
    setFixSheetAt(clock?.time ?? time);
  };
  const playSpan = (from: number, until: number) => {
    const clock = clockRef.current;
    if (!clock || gateRef.current.open) return;
    seek(from);
    clock.play();
    setPlaying(true);
    window.clearInterval(spanTimer.current);
    spanTimer.current = window.setInterval(() => {
      const c = clockRef.current;
      if (!c || c.paused || c.time < from - 0.5 || c.time > until + 1) return window.clearInterval(spanTimer.current);
      if (c.time >= until) {
        c.pause();
        setPlaying(false);
        window.clearInterval(spanTimer.current);
      }
    }, 50);
  };

  /**
   * Hold-to-slow: Z plays at 0.5× (Shift+Z 0.25×) while held, starting playback if it was paused; letting
   * go goes back to the chosen speed and play state. It's not a saved setting.
   */
  const slowRef = useRef<{ wasPlaying: boolean } | null>(null);
  const [slowHeld, setSlowHeld] = useState(false);
  const startSlow = () => {
    const clock = clockRef.current;
    if (!clock || slowRef.current || gateRef.current.open) return;
    slowRef.current = { wasPlaying: !clock.paused };
    setSlowHeld(true);
    if (clock.paused) togglePlay();
  };
  const stopSlowRef = useRef(() => {});
  stopSlowRef.current = () => {
    const s = slowRef.current;
    if (!s) return;
    slowRef.current = null;
    setSlowHeld(false);
    const clock = clockRef.current;
    // paused before: pause again, unless a recording started meanwhile
    if (clock && !s.wasPlaying && !clock.paused) togglePlay();
  };
  useEffect(() => {
    // Z's keyup, or Meta/Control going down: on macOS a key held with Cmd never gets its keyup
    const onUp = (e: KeyboardEvent) => e.key.toLowerCase() === "z" && stopSlowRef.current();
    const onDown = (e: KeyboardEvent) => (e.key === "Meta" || e.key === "Control") && stopSlowRef.current();
    const release = () => stopSlowRef.current(); // Z let go in another window
    window.addEventListener("keyup", onUp);
    window.addEventListener("keydown", onDown);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("blur", release);
    };
  }, []);
  /** The speed the clock actually plays at: the chosen one, or hold-to-slow's (never faster than chosen). */
  const playRate = slowHeld ? Math.min(rate, shiftHeld ? 0.25 : 0.5) : rate;
  useEffect(() => {
    if (clockRef.current) clockRef.current.rate = playRate;
  }, [playRate, index]);

  const step = useCallback(
    (dir: 1 | -1) => {
      clockRef.current?.pause();
      seek((clockRef.current?.time ?? 0) + dir * FRAME);
    },
    [seek],
  );

  /** End a recording in progress: its keys join the work as a group. */
  const finishRecording = useCallback(() => {
    const keys = stageRef.current?.stopRecording(nextGroup(myClipsRef.current)) ?? null;
    setMyRec(null);
    if (!keys) return;
    myFromLink.current = false;
    setMyClipsState((cs) => insertKeys(cs, keys));
  }, []);

  /** Another view takes over from My camera (before the stage hears of it): a recording keeps what it took. */
  const leaveMyCam = useCallback(() => {
    if (stageRef.current?.recorder) finishRecording();
    setMyCamState(false);
  }, [finishRecording]);

  /** My camera (LiveStage.setMyCamera): the visitor's camera work plays; off hands the view back to the preset. */
  const setMyCam = useCallback((on: boolean) => {
    if (!on) {
      leaveMyCam();
      stageRef.current?.setMyCamera(false);
      return;
    }
    setMyCamState(true);
    setOnAirState(false);
    setFixedViewState(null);
    setFollow(null);
    setFanCam(false);
    stageRef.current?.setMyCamera(true);
  }, [leaveMyCam]);

  /** Record: the free camera has the view and is sampled while the live plays (it starts playing). */
  const startRecording = () => {
    const stage = stageRef.current;
    const clock = clockRef.current;
    if (!stage || !clock || gateRef.current.open) return;
    stage.startRecording();
    setMyRec({ start: clock.time, duration: 0 });
    if (clock.paused) togglePlay();
  };

  /** The action list as a CSV file, members by name (myCamera.ts toCsv). */
  const saveMyFile = () => {
    const blob = new Blob([toCsv(liveId, myClips, index?.members ?? [])], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${liveId}-my-camera.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const loadMyFile = async (f: File) => {
    try {
      const r = parseFile(await f.text(), index?.members ?? []);
      setMyClips(r.clips);
      const notes = [`Loaded ${r.clips.length} action${r.clips.length === 1 ? "" : "s"}`];
      if (r.live && r.live !== liveId) notes.push("made for another live");
      if (r.errors.length) notes.push(`${r.errors.length} line${r.errors.length === 1 ? "" : "s"} left out (line ${r.errors[0].line}: ${r.errors[0].why})`);
      setMyNote(notes.join(", "));
    } catch (e) {
      setMyNote(e instanceof SyntaxError ? "Not a My camera file" : e instanceof Error ? e.message : String(e));
    }
  };

  const setCamera = useCallback((p: CameraPreset) => {
    leaveMyCam();
    setCameraState(p);
    setCameraMoved(false);
    setOnAirState(false);
    setFixedViewState(null);
    const stage = stageRef.current;
    if (stage?.fanCamActive) {
      // a preset hands the view back from the fan cam; she stays followed
      const cid = stage.follow;
      stage.fanCam(null);
      stage.follow = cid;
      setFanCam(false);
    }
    stage?.setCamera(p);
  }, [leaveMyCam]);

  const setOnAir = useCallback((on: boolean) => {
    setOnAirState(on);
    const stage = stageRef.current;
    if (on) {
      leaveMyCam();
      setCardsHidden(false); // picking the stream's view again brings back the cards Hide cards took away
      // the stream's camera replaces following a member, the fan cam and the Arena / Stand view
      setFixedViewState(null);
      setFollow(null);
      setFanCam(false);
      stage?.fanCam(null);
    }
    stage?.setOnAir(on);
  }, [leaveMyCam]);

  const setFollowMember = useCallback((cid: number | null) => {
    leaveMyCam(); // stage.setCamera below takes the view back from My camera
    setFollow(cid);
    setFanCam(false);
    const stage = stageRef.current;
    if (cid !== null) {
      setFixedViewState(null); // stage.setCamera below takes the view back from a fixed view
      setOnAirState(false); // following her is the viewer's camera, not the stream's
      stage?.setOnAir(false);
    }
    if (stage) {
      if (stage.fanCamActive) stage.fanCam(null); // hands the view back (orbiting, the viewer's fov)
      stage.follow = cid;
      stage.setCamera(camera);
      setCameraMoved(false); // the view is back on the preset (around her, or the stage)
    }
  }, [camera, leaveMyCam]);

  /** Fan cam: the game's idol camera on one member (LiveStage.fanCam, idolCamera.ts). */
  const startFanCam = useCallback((cid: number | null) => {
    setFollow(cid);
    setFanCam(cid !== null);
    if (cid !== null) {
      leaveMyCam();
      setFixedViewState(null);
      setOnAirState(false);
      stageRef.current?.setOnAir(false);
    }
    stageRef.current?.fanCam(cid);
  }, [leaveMyCam]);

  /** The game's Arena / Stand view (LiveStage.setFixedView, fixedCamera.ts); null hands the view back to the preset. */
  const selectFixedView = useCallback((v: FixedView | null) => {
    setFixedViewState(v);
    if (v) {
      leaveMyCam();
      setOnAirState(false);
      setFanCam(false);
      setFollow(null);
    }
    stageRef.current?.setFixedView(v);
  }, [leaveMyCam]);

  const toggleHidden = (cid: number) => {
    savedHidden.current = null; // her own choice from here on
    update({ hidden: hidden.includes(cid) ? hidden.filter((h) => h !== cid) : [...hidden, cid] });
  };
  const solo = (cid: number) => {
    const all = index?.members.map((m) => m.characterId) ?? [];
    const isSolo = hidden.length === all.length - 1 && !hidden.includes(cid);
    savedHidden.current = null;
    update({ hidden: isSolo ? [] : all.filter((c) => c !== cid) });
  };

  const setPoint = (which: "A" | "B") => {
    const t = clockRef.current?.time ?? 0;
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

  const loopSong = (s: { start: number; end: number }) => {
    setLoopA(s.start);
    setLoopB(s.end);
    setLoopOn(true);
    seek(s.start);
  };

  const songAt = useCallback((t: number) => songs.find((s) => t >= s.start && t < s.end), [songs]);

  /** File name stem for screenshots and exported videos at time `from` (or range `from..to`). */
  const captureFileName = useCallback(
    (from: number, to?: number) => {
      const song = songAt(from);
      const at = (t: number) => songTime(t, song).replace(":", "m");
      return [liveId, song?.label ?? "", to !== undefined ? `${at(from)}-${at(to)}` : at(from)]
        .filter(Boolean)
        .join("-")
        .replace(/[\\/:*?"<>|\s]+/g, "_");
    },
    [liveId, songAt],
  );

  // Hide UI (photo mode) ends on Esc or H (the keyboard handler), a tap on the stage (tapRef), a click on it
  // (clickRef) or on the bars round it: nothing stays on screen to bring it back
  useEffect(() => {
    if (photoMode) return () => window.clearTimeout(photoTapRef.current);
  }, [photoMode]);

  /** Photo Studio set the camera itself (its Subject, a bookmark, Reset): the stage is on its free orbit, so the camera
   * buttons and the link's view say so too. */
  const photoStudioTookCamera = useCallback(() => {
    leaveMyCam();
    setOnAirState(false);
    setFixedViewState(null);
    setFanCam(false);
    setFollow(null);
    setCameraMoved(true);
  }, [leaveMyCam]);

  const openPhotoStudio = useCallback((scale: number, ss: number) => {
    if (stageRef.current?.recorder) finishRecording();
    clockRef.current?.pause();
    setPlaying(false);
    setPhotoMode(false);
    setPhotoStudio({ scale, ss });
  }, [finishRecording]);

  const exportReady = useCallback((t: number) => {
    const stage = stageRef.current;
    if (!stage) return false;
    stage.needsUpdate(t);
    return (
      !!storeRef.current?.isReady(t) &&
      stage.pendingStageModels(t).length === 0 &&
      !stage.stageLoading &&
      !modelsLoading(stage) &&
      stage.screensReady(t) &&
      stage.timedReady(t) // a clip running into the next chunk would draw mouths at rest until it lands
    );
  }, []);

  // the Export dialog's render without the dialog, for scripts/render_home_clips.mjs (headless): a silent H.264 MP4
  // of [start, end] as base64, so it crosses DevTools as a string
  useEffect(() => {
    const w = window as unknown as { __liveExport?: (o: { start: number; end: number; width: number; height: number; fps: number }) => Promise<string> };
    w.__liveExport = async (o) => {
      const stage = stageRef.current;
      if (!stage) throw new Error("no stage yet");
      const restoreT = clockRef.current?.time ?? o.start;
      clockRef.current?.pause();
      clipRenderRef.current = true;
      try {
        const res = await exportLiveVideo(stage, { ...o, codec: "avc", quality: "high", includeAudio: false, ready: exportReady });
        const bytes = new Uint8Array(await res.blob!.arrayBuffer());
        let bin = "";
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(bin);
      } finally {
        // as the dialog's onEndExport: back to where the clock was, so cloth and eased cameras don't jump from the clip's end
        clipRenderRef.current = false;
        seek(restoreT);
        stageRef.current?.invalidate();
      }
    };
    return () => {
      delete w.__liveExport;
    };
  }, [exportReady, seek]);

  /** The player's controls go in the page, under the stage, on a phone (not in full screen). */
  const playerInline = phone && !fs;
  const playerMembers = useMemo(
    () => (index?.members ?? []).map((m) => ({ name: m.name, color: MEMBER_COLORS[m.characterId] ?? "#ffffff" })),
    [index],
  );
  const playerKeysBlocked = () => browserOpenRef.current || !!document.querySelector('[aria-modal="true"]');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (browserOpenRef.current) return; // the Fes×LIVE browser has the keyboard
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "?") {
        e.preventDefault();
        // not over another modal (the costume picker): a click in this one would dismiss it
        if (!e.repeat && (shortcutsOpen || !document.querySelector('[aria-modal="true"]'))) setShortcutsOpen((v) => !v);
        return;
      }
      if (shortcutsOpen) return; // the dialog is in front (it closes on Escape)
      let handled = true;
      // while the player is on, its keys (PlayerHud: C H A B P U T K V, J Q E X) come first
      if (k === "o" && choreo && !e.repeat) setPlayerWanted((v) => !v);
      else if (k === " ") togglePlay();
      else if (k === ",") step(-1);
      else if (k === ".") step(1);
      // ±5 s like a video player (and the skip buttons); Shift for 1 s
      else if (k === "arrowleft") seekBy(-skipFor(e.shiftKey), e.repeat);
      else if (k === "arrowright") seekBy(skipFor(e.shiftKey), e.repeat);
      else if (k === "[" || k === "]") {
        const i = RATES.findIndex((r) => r >= rate - 1e-6);
        const j = Math.min(Math.max((i < 0 ? RATES.length - 1 : i) + (k === "]" ? 1 : -1), 0), RATES.length - 1);
        update({ rate: RATES[j] });
      } else if (k === "a") setPoint("A");
      else if (k === "b") setPoint("B");
      else if (k === "l") setLoopOn((v) => !v);
      // C is captions where there are some (as on YouTube and in the story reader), else clear the loop
      else if (k === "c" && subs) toggleSubs();
      else if (k === "k" && karaoke) toggleKaraoke();
      else if (k === "c") {
        setLoopA(null);
        setLoopB(null);
        setLoopOn(false);
      } else if (k === "p" && choreo) togglePractice();
      else if (k === "t" && index?.stage && !audioOnly) setStageChoice(!stageOn);
      else if (k === "m" && choreo) update({ mirror: !mirror });
      else if (/^[1-5]$/.test(k)) setCamera(CAMERAS[Number(k) - 1]);
      else if (k === "6" && hasOnAir) setOnAir(!onAir);
      else if (k === "7" && fixedViews.length) selectFixedView(fixedView === "arena" ? null : "arena");
      else if (k === "8" && fixedViews.length) selectFixedView(fixedView === "stand" ? null : "stand");
      else if (k === "9" && index) setMyCam(!myCam);
      else if (k === "f") setFollowMember(null);
      else if (k === "v" && follow !== null) startFanCam(fanCam ? null : follow);
      else if (k === "r") {
        clockRef.current?.pause();
        setPlaying(false);
        setVideoExportOpen(true);
      }
      else if (k === "g" && !e.repeat) openDiag(!showDiagRef.current);
      else if (k === "escape" && photoMode) showControls();
      // not over a modal (the costume picker is in the panel Hide UI hides)
      else if (k === "h" && index && !photoStudio && !document.querySelector('[aria-modal="true"]')) {
        if (!e.repeat) photoMode ? showControls() : hideUi();
      }
      else if (k === "z") {
        if (!e.repeat) startSlow();
      }
      else handled = false;
      if (handled) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // the seek bar's range: the whole live, or in My camera the song the playhead is in (myCamera.ts barRange)
  const barSong = myCam && myZoom ? songs.find((s) => time >= s.start && time < s.end) : undefined;
  const bar = scrubRangeRef.current ?? barRange(songs, time, duration, myCam && myZoom);
  const pct = (t: number) => `${barFrac(bar, t) * 100}%`;
  const scrubTo = (x: number) => {
    const el = scrubRef.current;
    if (!el || !duration) return;
    const r = el.getBoundingClientRect();
    seek(barTime(bar, (x - r.left) / r.width));
  };
  const currentSong = songs.find((s) => time >= s.start && time < s.end);
  // the card the stream shows at this time (in a live with members, only the On air view has them)
  const dueCover = useMemo(() => {
    let name = "";
    // a stream with nobody in 3D shows its stills; one with members, only in the On air view, as the broadcast
    // replaced the 3D view with them there (#395, the user's call 2026-12-22): the free views keep the room
    if (!audioOnly && !onAir) return name;
    for (const [at, n] of index?.covers ?? []) {
      if (at > time) break;
      name = n;
    }
    return name;
  }, [index, time, audioOnly, onAir]);
  // Hide cards / the Cards setting turn them off in a live with members (one with nobody in 3D has nothing else to show)
  const cardsOn = showCards && !cardsHidden;
  const currentCover = audioOnly || cardsOn ? dueCover : "";
  const hasCards = useMemo(() => !!index?.covers?.some(([, n]) => n), [index]);
  // the pill over the picture: Hide cards while one shows; Show cards all through the On air view while they're off
  // (between cards too), so there's always a way back
  const cardsPill = !audioOnly && (cardsOn ? !!dueCover : onAir && hasCards);
  const subCues = useMemo(() => (subs && subMode !== "off" ? activeCues(subs.cues, time, MAX_SUB_CUES, subs.maxDur) : []), [subs, subMode, time]);
  // a loaded cover hides a stream's stage (On air view with members): the render loop skips drawing under it
  const [coverShown, setCoverShown] = useState("");
  // a card that goes away (Hide cards, leaving On air) unmounts its picture: it counts as loaded again only once it loads
  useEffect(() => {
    if (!currentCover) setCoverShown("");
  }, [currentCover]);
  const covered = !audioOnly && !!currentCover && coverShown === currentCover;
  useEffect(() => {
    coveredRef.current = covered;
  }, [covered]);


  // what the Share box and the export dialog want of the work (not worked out on every render: a recording is long)
  const myShare = useMemo(
    () => ({
      params: { mycam: myCam ? encodeMoves(myClips) : "" },
      note: myCam && linkLeavesOutKeys(myClips) ? "Too many keys for a link. Save a file to share them." : null,
    }),
    [myCam, myClips],
  );
  const mySpan = useMemo(() => {
    if (!myCam || !myClips.length) return null;
    const end = Math.max(...myClips.map((c) => c.start + c.duration)) + (myClips[myClips.length - 1].duration ? 0 : 2);
    return { start: myClips[0].start, end: Math.min(duration || Infinity, end) };
  }, [myCam, myClips, duration]);

  /** My camera's panel (MyCameraPanel.tsx): the sidebar's first section, or over the picture in full screen. */
  const myPanel = (onClose?: () => void) => (
    <MyCameraPanel
      clips={myClips}
      onChange={setMyClips}
      time={time}
      duration={duration}
      seek={seek}
      members={index?.members ?? []}
      focusable={() => stageRef.current?.focusableMembers() ?? []}
      cameras={myCameras}
      currentPose={() => (stageRef.current ? keyPose(stageRef.current.cameraPose()) : null)}
      free={myFree}
      recording={myRec}
      onRecord={startRecording}
      onStop={finishRecording}
      onSave={saveMyFile}
      onLoad={(f) => void loadMyFile(f)}
      onClear={() => {
        if (window.confirm("Clear all your camera work for this live?")) setMyClips([]);
      }}
      hint={myHint}
      onHintDone={() => {
        setMyHint(false);
        save(MY_HINT_KEY, "1");
      }}
      note={myNote}
      onClose={onClose}
    />
  );

  if (error) {
    return (
      <div className="p-6 text-red-300">
        Couldn't load the live: {error}{" "}
        <a href="?" className="text-action underline hover:text-fg">Browse the Fes×LIVE archive</a>
      </div>
    );
  }

  // Speed, loop and the choreo toggles: in the transport row on wide screens, behind the gear on phones
  // (and speed and loop behind it on wide screens too for With×MEETS)
  // (inPanel: with their labels, which the row shows only on wide screens)
  // The shortcuts dialog's rows: the keyboard handler's keys, with the same conditions (no mirror on a talk
  // stream, no on-air key without a broadcast camera, …)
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
        // C is the subtitles where the stream has them (the keyboard handler's order)
        ...(subs ? [] : [{ what: "Clear the loop", keys: [["C"]] }]),
      ],
    },
    {
      title: "Camera",
      rows: [
        { what: "Front, back, left, right, top", keys: [["1"], ["5"]], range: true },
        ...(hasOnAir ? [{ what: "Dynamic (the stream's own cameras)", keys: [["6"]] }] : []),
        ...(fixedViews.length ? [{ what: "Arena view", keys: [["7"]] }, { what: "Stand view", keys: [["8"]] }] : []),
        { what: "My camera", keys: [["9"]] },
        { what: "Stop following", keys: [["F"]] },
        { what: "Fan cam on the member you follow", keys: [["V"]] },
      ],
    },
    {
      title: "View",
      rows: [
        ...(subs ? [{ what: "Subtitles on / off", keys: [["C"]] }] : []),
        ...(karaoke ? [{ what: "Lyrics on / off", keys: [["K"]] }] : []),
        ...(choreo ? [{ what: "Mirror", keys: [["M"]] }, { what: "Practice mode", keys: [["P"]] }] : []),
        ...(index?.stage && !audioOnly ? [{ what: "3D stage", keys: [["T"]] }] : []),
        { what: "Hide UI / show it again", keys: [["H"]] },
      ],
    },
    ...(choreo
      ? [{
          title: playerOn ? "Player (on: these keys are the player's)" : "Player",
          rows: [
            { what: "Player (otaku mode) on / off", keys: [["O"]] },
            ...(playerOn
              ? [
                  { what: "Jump (hold to go higher)", keys: [["J"]] },
                  { what: "Clap (hold to keep clapping), high clap, ai-ai, hands up", keys: [["C"], ["H"], ["A"], ["B"]] },
                  { what: "Penlight, UO (then spin), 光害 fan", keys: [["P"], ["U"], ["K"]] },
                  { what: "Roll, 跳びポ", keys: [["X"], ["T"]] },
                  { what: "Left / right arm (Shift: straight up)", keys: [["Q"], ["E"]] },
                  { what: "Player views: 1st, 3rd, wide, side, stage", keys: [["V"]] },
                  { what: "Look up / down (in a player view; drag to turn)", keys: [["↑"], ["↓"]] },
                ]
              : []),
          ],
        }]
      : []),
    {
      title: "General",
      rows: [
        { what: "Export video (MP4)", keys: [["R"]] },
        { what: "Performance & diagnostics", keys: [["G"]] },
        { what: "Keyboard shortcuts", keys: [["?"]] },
      ],
    },
  ];
  const mouseHints = (): MouseHint[] => [
    { view: "Camera presets", gestures: "Drag to orbit, right-drag to pan, wheel to zoom" },
    { view: fixedViews.length ? "Fan cam, Arena and Stand views" : "Fan cam", gestures: "Drag to turn, right-drag to slide, wheel to zoom" },
  ];

  const label = (text: string, inPanel: boolean) => <span className={inPanel ? "" : "hidden wide:inline"}>{text}</span>;
  const speedButtons = RATES.map((r) => (
    <button
      key={r}
      onClick={() => update({ rate: r })}
      className={`rounded px-1.5 py-0.5 touch:px-3 touch:py-2 text-xs ${Math.abs(rate - r) < 1e-6 ? "bg-action-gradient text-white" : "bg-slate-800 text-slate-300 hover:bg-slate-700"}`}
    >
      {r}×
    </button>
  ));
  const loopControls = (inPanel: boolean) => (
    <>
      <button onClick={() => setPoint("A")} className="rounded bg-slate-800 px-1.5 py-0.5 touch:min-h-9 touch:px-3 touch:py-2 hover:bg-slate-700" aria-label={`Set loop start A (${fmt(loopA)})`}>
        A<span className={inPanel ? "" : "hidden wide:inline"}> {fmt(loopA)}</span>
      </button>
      <button onClick={() => setPoint("B")} className="rounded bg-slate-800 px-1.5 py-0.5 touch:min-h-9 touch:px-3 touch:py-2 hover:bg-slate-700" aria-label={`Set loop end B (${fmt(loopB)})`}>
        B<span className={inPanel ? "" : "hidden wide:inline"}> {fmt(loopB)}</span>
      </button>
      <button
        onClick={() => setLoopOn((v) => !v)}
        disabled={loopA === null || loopB === null}
        aria-label="Loop"
        className={`flex items-center gap-1 rounded px-1.5 py-0.5 touch:min-h-9 touch:px-3 touch:py-2 disabled:opacity-40 ${loopOn ? "bg-emerald-600 text-white" : "bg-slate-800 hover:bg-slate-700"}`}
      >
        <Repeat size={12} />{label("Loop", inPanel)}
      </button>
      {(loopA !== null || loopB !== null) && (
        <button
          onClick={() => {
            setLoopA(null);
            setLoopB(null);
            setLoopOn(false);
          }}
          className="flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 touch:min-h-9 touch:px-3 touch:py-2 hover:bg-slate-700"
          title={subs ? "Clear A, B and the loop" : "Clear A, B and the loop (C)"}
          aria-label="Clear loop"
        >
          <X size={12} />{label("Clear", inPanel)}
        </button>
      )}
    </>
  );
  const toolButtons = (inPanel: boolean) => (
    <>
      {/* phones set the volume with their buttons; mute lives in the gear panel there (the row has a volume slider on wide screens) */}
      {inPanel && (
        <button
          onClick={() => update({ muted: !muted })}
          className={`flex items-center gap-1 rounded px-1.5 py-0.5 touch:min-h-9 touch:px-3 touch:py-2 text-xs ${muted ? "bg-slate-600 text-white" : "bg-slate-800 hover:bg-slate-700"}`}
        >
          {muted || volume === 0 ? <VolumeX size={12} /> : <Volume2 size={12} />}{muted ? "Unmute" : "Mute"}
        </button>
      )}
      {choreo && (
        <button
          onClick={() => update({ mirror: !mirror })}
          aria-label="Mirror"
          className={`flex items-center gap-1 rounded px-1.5 py-0.5 touch:min-h-9 touch:px-3 touch:py-2 text-xs ${mirror ? "bg-action-gradient text-white" : "bg-slate-800 hover:bg-slate-700"}`}
        >
          <FlipHorizontal2 size={12} />{label("Mirror", inPanel)}
        </button>
      )}
      <button
        onClick={() => {
          if (inPanel) setGearOpen(false);
          clockRef.current?.pause();
          setPlaying(false);
          setVideoExportOpen(true);
        }}
        aria-label="Export MP4"
        disabled={!index}
        className="flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-xs hover:bg-slate-700 disabled:opacity-40 touch:min-h-9 touch:px-3 touch:py-2"
        title="Render and export an MP4 video offline with audio (R)"
      >
        <Download size={11} className="text-action" />
        {label("Export", inPanel)}
      </button>
    </>
  );

  /** What was switched on or cast is loading (after the first load, which has its own gate). */
  const loadBarShown = !!index && !buffering && !cleanView && gatePhase === "done" && (loadingStageModels.length > 0 || loadingVenue);
  /**
   * The status pills (the stage's top-left row) share the top of a phone's stage, and of a narrow one in full screen,
   * with the loading bar: while any is up the bar joins their row, shorter, rather than cover them.
   */
  const statusPills = cardsPill || playRate !== 1 || mirror || (linkFixes.length > 0 && !!karaoke && karaokeMode !== "off") ||
    loopOn || follow !== null || (!!silent && playing);
  const loadInRow = narrowStage && (phone || !!fs) && statusPills;
  const venueWord = choreo ? "stage" : "room";
  // the venue's download in MB on a bar (it's the heavy one), then a sliding bar while it's set up; the members'
  // costumes on a sliding bar (they come from several files and don't report progress)
  const loadPill = (
    <PillView
      shown
      announcePct={false}
      tone="dark"
      compact={loadInRow}
      label={loadInRow
        ? loadingVenue ? `${venueMb.downloading ? "Loading" : "Setting up"} ${venueWord}` : "Loading models"
        : loadingVenue
          ? `${venueMb.downloading ? "Loading" : "Setting up"} the ${venueWord}`
          : `Loading 3D models · ${loadingStageModels.join(", ")}`}
      pct={venueBar === null ? null : Math.round(venueBar * 100)}
      detail={venueBar === null ? undefined : `${(venueMb.loaded / 10).toFixed(1)} / ${(venueMb.total / 10).toFixed(1)} MB`}
    />
  );

  return (
    <>
      {nav.header}
      {/* Wide screens: header, stage beside the settings, transport along the bottom (a grid). Phones,
          either way up: the stage full width at the top with the transport under it, then the settings,
          and the page scrolls; in portrait the stage and transport stay pinned while it does. */}
      <div
        ref={rootRef}
        // with viewport-fit=cover the page reaches under an iPhone's notch in landscape: the page is padded
        // by the safe area, full screen keeps the picture edge to edge and pads its overlays instead
        className={fs || cleanView ? `fixed inset-0 z-50 bg-black ${chromeHidden && !cleanView ? "cursor-none" : ""}` : "min-h-dvh md:min-h-[calc(100dvh-57px)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] wide:grid wide:h-[calc(100dvh-57px)] wide:grid-cols-[minmax(0,1fr)_18rem] wide:grid-rows-[auto_minmax(0,1fr)_auto] wide:[grid-template-areas:'header_header'_'stage_panel'_'transport_transport']"}
      >
        <header className={`${fs || cleanView ? "hidden" : "flex"} min-w-0 items-center gap-2 border-b border-slate-800 px-3 py-2 text-sm wide:px-4 wide:[grid-area:header]`}>
          {nav.homeOrMenu({
            className: `relative -ml-1 rounded p-1 text-slate-300 hover:bg-slate-800 hover:text-white touch:p-2 ${TAP_MIN_44}`,
            onClick: confirmLeave,
          })}
        <span className="hidden shrink-0 font-medium text-action wide:inline">Fes×LIVE Choreo Viewer</span>
        <button
          onClick={() => {
            clockRef.current?.pause();
            setPlaying(false);
            setBrowserOpen(true);
          }}
          className={`relative flex shrink-0 items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-200 hover:bg-slate-700 touch:px-3 touch:py-2 ${TAP_MIN_44}`}
          title="Choose another live (the game's archive list)"
        >
          <LayoutGrid size={12} /> Archive
        </button>
        <span className="truncate text-slate-400">{index?.title ? liveTitle(index.title) : "Loading…"}</span>
        {currentSong && (
          <span className="hidden max-w-[240px] truncate rounded bg-action/15 px-2 py-0.5 text-action wide:inline">
            {byChapter ? "" : "♪ "}{currentSong.label}
            {currentSong.sub && <span lang="ja" className="ml-1.5 font-jp text-action/70">{currentSong.sub}</span>}
          </span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setChatOpen(!chatOpen)}
            aria-pressed={chatOpen}
            className={`relative flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-xs hover:bg-slate-700 touch:px-3 touch:py-2 ${TAP_MIN_44} ${chatOpen ? "bg-action/20 text-action" : "bg-slate-800 text-slate-200"}`}
            title="Chat"
          >
            <MessageSquare size={12} />
            <span className="hidden md:inline">Chat</span>
          </button>
          <button
            type="button"
            onClick={hideUi}
            disabled={!index}
            className={`relative flex shrink-0 items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40 touch:px-3 touch:py-2 ${TAP_MIN_44}`}
            title="Hide UI for a clean view (H)"
            aria-label="Hide UI"
          >
            <EyeOff size={12} />
            <span className="hidden md:inline">Hide UI</span>
          </button>
          <ScreenshotPopover
            stage={stageRef.current}
            fileName={() => captureFileName(clockRef.current?.time ?? time)}
            onOpenPhotoStudio={openPhotoStudio}
            onStatus={showCaptureStatus}
          />
          <button
            type="button"
            onClick={() => {
              clockRef.current?.pause();
              setPlaying(false);
              setVideoExportOpen(true);
            }}
            disabled={!index}
            className={`relative flex shrink-0 items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-200 hover:bg-slate-700 disabled:opacity-40 touch:px-3 touch:py-2 ${TAP_MIN_44}`}
            title="Export offline MP4 video with audio (R)"
          >
            <Film size={12} />
            <span className="hidden sm:inline">Export MP4</span>
          </button>
          {/* this live for offline (src/downloads): in the installed app; in a browser tab that can install it, a hint to
              install it */}
          {liveDownload && (
            <DownloadButton
              kind="live"
              items={liveDownload}
              resolveItems={resolveLiveDownload}
              what="this live"
              here
              plain={{
                button: `relative flex shrink-0 items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-200 hover:bg-slate-700 touch:px-3 touch:py-2 ${TAP_MIN_44}`,
                label: "hidden sm:inline",
                icon: 12,
              }}
            />
          )}
          <ShareButton
            liveId={liveId}
            title={index?.title && liveTitle(index.title)}
            getTime={() => clockRef.current?.time ?? time}
            extraParams={myShare.params}
            note={myShare.note}
          />
        </div>
        <span className="hidden shrink-0 text-xs text-slate-500 wide:inline">
          models {models.loaded}/{models.total}
          {models.missing > 0 && ` (${models.missing} shown as skeletons)`}
        </span>
      </header>

      <div
        // a finger on the stage shows or hides the controls when it lifts as a tap (tapRef), not here
        onPointerDown={overlay ? (e) => (e.pointerType !== "touch" || (e.target !== stageRef.current?.renderer.domElement && e.target !== stageBoxRef.current)) && pokeChrome() : undefined}
        onPointerMove={overlay ? (e) => e.pointerType === "mouse" && pokeChrome() : undefined}
        // phones: the controls are drawn over the stage, positioned in this box (landscape phones don't pin it)
        className={fs || cleanView ? "absolute inset-0" : `sticky top-0 z-20 bg-[#0b0e14] ${phone ? "short:relative" : "short:static wide:contents"}`}
      >
        <div
          ref={stageBoxRef}
          // a finger on the black bars round a letterboxed picture shows or hides the controls like one on it
          // (and a click on them ends Hide UI like one on the picture)
          onClick={(e) => {
            if (e.target !== e.currentTarget) return;
            if (photoMode) return showControls();
            if (!overlay) return;
            if (gearOpen || camMenuOpen) return;
            (chromeHidden ? pokeChrome : hideChrome)();
          }}
          className={
            fs || cleanView
              ? "absolute inset-0 bg-black [container-type:size]"
              // a landscape phone keeps the header above the stage in view (its controls are drawn over the stage;
              // elsewhere the transport under it too)
              : portrait
                ? `relative h-[60dvh] w-full bg-black [container-type:size] ${phone ? "short:h-[calc(100dvh-3.5rem)]" : "short:h-[calc(100dvh-9.5rem)]"} wide:h-auto wide:min-w-0 wide:[grid-area:stage]`
                : `relative aspect-video max-h-[75dvh] w-full bg-black ${phone ? "short:max-h-[calc(100dvh-3.5rem)]" : "short:max-h-[calc(100dvh-9.5rem)]"} wide:aspect-auto wide:max-h-none wide:min-w-0 wide:[grid-area:stage]`
          }
        >
          {/* the picture: the whole stage, or for an upright stream the largest 9:16 frame that fits, centred; full
              screen on an upright screen keeps a sideways stream's 16:9 between black bars, as a video app does */}
          <div
            ref={pictureRef}
            className={
              portrait
                ? "absolute left-1/2 top-1/2 h-[min(100cqh,calc(100cqw*16/9))] w-[min(100cqw,calc(100cqh*9/16))] -translate-x-1/2 -translate-y-1/2"
                : fs && stageBox.h > stageBox.w
                  ? "absolute inset-x-0 top-1/2 h-[calc(100cqw*9/16)] -translate-y-1/2"
                  : "absolute inset-0"
            }
          >
            <div ref={containerRef} className="absolute inset-0" />
            {audioOnly && <div className="pointer-events-none absolute inset-0 bg-black" />}
            {currentCover && (
              // the stream showed this still instead of the 3D view (CoverImageReceiver; recovered from the
              // archive video by withmeets_tv_images.py --covers)
              <img
                src={`${ASSET_BASE}/cover/${currentCover.replace(/\.[^.]+$/, "")}.webp`}
                alt=""
                className="pointer-events-none absolute inset-0 h-full w-full bg-black object-contain"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = "none";
                  setCoverShown("");
                }}
                onLoad={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = "";
                  setCoverShown(currentCover);
                }}
              />
            )}
            {chatOpen && !chatBelow && !cleanView && (
              // the canvas is 1920 × 1080 (an upright live's 1080 × 1920) scaled to fit (CanvasScaler Expand): --u is CSS
              // pixels per unit
              <div className="pointer-events-none absolute inset-0 [container-type:size]">
                <div className={`absolute inset-0 ${portrait ? "[--u:min(calc(100cqw/1080),calc(100cqh/1920))]" : "[--u:min(calc(100cqw/1920),calc(100cqh/1080))]"}`}>
                  <ChatPanel records={chat} emoji={emojiSheet} time={time} seekCount={seekCount} lift={subLift} base={ASSET_BASE} layout={portrait ? "bottom" : "side"} onClose={() => setChatOpen(false)} />
                </div>
              </div>
            )}
            {/* over the chat column, so a line isn't lost under it */}
            {subs && <LiveSubtitles cues={subCues} mode={subMode} lift={subLift} style={subStyle} />}
            {shownKaraoke && (
              <LiveKaraoke
                ref={karaokeRef}
                karaoke={shownKaraoke}
                mode={karaokeMode}
                mixMode={mixMode}
                lift={subLift + (subCues.length > 0 && subMode !== "off" ? 56 : 0)}
              />
            )}
          </div>
          {/* phones: a spinner in the play button's place instead (the controls in the middle) */}
          {(!index || buffering || audioWait) && !phone && !cleanView && gatePhase === "done" && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="flex items-center gap-2.5 rounded-full border border-slate-700/80 bg-slate-950/85 px-4 py-2 text-xs text-slate-200 shadow-lg backdrop-blur-sm">
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-action border-t-transparent" />
                <span>{!index ? "Loading live…" : buffering ? "Loading motion…" : "Loading audio…"}</span>
              </div>
            </div>
          )}
          {loadBarShown && !loadInRow && (
            // top middle (one row: on a phone's stage it fits between the camera buttons and the play controls)
            <div className={`pointer-events-none absolute left-1/2 z-30 flex w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 justify-center ${fs ? SAFE_BELOW_BAR : narrowStage ? "top-12" : "top-3"}`}>
              {loadPill}
            </div>
          )}
          {/* full screen: clear of the safe area, and on a narrow stage below the camera bar (the bottom-left corner
              the page uses is under the transport there, and on phones under the controls drawn over the stage); the
              loading bar in the row may take the stage's width, so it stays one line clear of the controls */}
          <div className={`pointer-events-none absolute flex flex-wrap gap-1.5 text-xs ${cleanView ? "hidden" : ""} ${fs ? (narrowStage ? `${SAFE_LEFT} ${SAFE_BELOW_BAR} ${loadBarShown && loadInRow ? "max-w-[calc(100%-1.5rem)]" : "max-w-[70%]"}` : SAFE_TOP_LEFT) : narrowStage ? (phone ? `left-3 top-12 ${loadBarShown && loadInRow ? "max-w-[calc(100%-1.5rem)]" : "max-w-[55%]"}` : "bottom-3 left-3 max-w-[55%]") : "left-3 top-3"}`}>
            {/* keyboard shortcuts (?), ahead of the status pills; in full screen it hides with the other controls */}
            <button
              onClick={openShortcuts}
              className={`rounded bg-black/60 px-1.5 py-0.5 text-slate-200 transition-opacity duration-300 hover:bg-black/80 touch:hidden ${chromeHidden ? "opacity-0" : "pointer-events-auto"}`}
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
            >
              <Keyboard size={14} />
            </button>
            {cardsPill && (
              // On air view (cardsPill): hide cards to see the stage, keeping the camera, until On air is picked again;
              // Show cards also turns the View panel's saved Cards back on. The hit area reaches past the pill on touch
              // without making the row taller
              <button
                onClick={() => {
                  if (cardsOn) setCardsHidden(true);
                  else {
                    setCardsHidden(false);
                    setShowCards(true);
                  }
                }}
                className={`relative rounded bg-black/60 px-1.5 py-0.5 text-slate-200 transition-opacity duration-300 after:absolute after:-inset-2 after:content-[''] hover:bg-black/80 ${chromeHidden ? "opacity-0" : "pointer-events-auto"}`}
                title={cardsOn ? "Show the stage instead of the stream's cards" : "Show the stream's cards again"}
              >
                {cardsOn ? "Hide cards" : "Show cards"}
              </button>
            )}
            {playRate !== 1 && (
              <span className="rounded bg-black/70 px-1.5 py-0.5 text-action">
                {playRate}×{slowHeld && " (holding Z)"}
              </span>
            )}
            {myRec && (
              <button onClick={finishRecording} className={`pointer-events-auto relative flex items-center gap-1 rounded bg-rose-600 px-1.5 py-0.5 font-medium text-white ${TAP_MIN_44}`} aria-label="Stop recording">
                <span className="h-2 w-2 animate-pulse rounded-full bg-white" />
                REC {fmt(myRec.duration)} · Stop
              </button>
            )}
            {mirror && <span className="rounded bg-black/70 px-1.5 py-0.5 text-action">Mirrored</span>}
            {linkFixes.length > 0 && karaoke && karaokeMode !== "off" && <span className="rounded bg-black/70 px-1.5 py-0.5 text-action">Fix preview</span>}
            {loopOn && <span className="rounded bg-black/70 px-1.5 py-0.5 text-emerald-300">Loop</span>}
            {follow !== null && (
              <span className="rounded bg-black/70 px-1.5 py-0.5" style={{ color: MEMBER_COLORS[follow] }}>
                {fanCam ? "Fan cam" : "Following"} {index?.members.find((m) => m.characterId === follow)?.name}
              </span>
            )}
            {buffering && !phone && <span className="rounded bg-black/70 px-1.5 py-0.5 text-slate-300">Loading motion…</span>}
            {loadBarShown && loadInRow && loadPill}
            {silent && playing && (
              <span className="rounded bg-black/70 px-1.5 py-0.5 text-rose-300" title={silent}>
                No audio (playing silently)
              </span>
            )}
          </div>
          <SeekFlash flash={seekFlash} />
          {/* right-aligned, and kept on screen: bounded on both sides, it wraps rather than spilling off the
              left edge (it did on phones under ~380 px wide, taking the Front button with it) */}
          {/* the row spans the stage so it can wrap, but only its buttons take taps: the rest of it is still stage */}
          <div
            className={`pointer-events-none absolute flex flex-wrap justify-end gap-1 text-xs transition-opacity duration-300 ${cleanView ? "hidden" : ""} ${fs ? SAFE_TOP_RIGHT : "left-3 right-3 top-3"} ${chromeHidden ? "opacity-0" : "[&>*]:pointer-events-auto"}`}
            style={chatSideW ? { right: chatSideW + 12 } : undefined}
          >
            {CAMERAS.map((c, i) => (
              <button
                key={c}
                onClick={() => setCamera(c)}
                className={`relative rounded px-2 py-0.5 capitalize touch:py-2 ${TAP_MIN_44} ${narrow ? "" : "touch:px-3"} ${camera === c && !cameraMoved && !onAir && !myCam && !fixedView && !fanCam && !playerCam ? "bg-action-gradient text-white" : "bg-black/60 text-slate-200 hover:bg-black/80"}`}
                title={`Camera: ${c} (${i + 1})`}
              >
                {c}
              </button>
            ))}
            {fs && myCam && (
              // full screen: My camera's panel lies over the picture; this puts it away and back
              <button
                onClick={() => setMyPanelOpen((v) => !v)}
                className={`relative rounded px-2 py-0.5 touch:py-2 ${TAP_MIN_44} ${myPanelOpen ? "bg-action text-ink" : "bg-black/60 text-slate-200 hover:bg-black/80"}`}
                aria-pressed={myPanelOpen}
              >
                My camera
              </button>
            )}
            {/* the stream's own camera is the View menu's Dynamic, as in the game (and the 6 key) */}
            {/* phones have it at the play bar's right end, as YouTube does (here while the camera dial hides that) */}
            {(!phone || camMenuOpen) && (
              <button
                onClick={toggleFullscreen}
                className={`rounded bg-black/60 px-2 text-slate-200 hover:bg-black/80 ${narrow ? "" : "touch:px-3"}`}
                title={fs ? "Exit full screen" : "Full screen"}
                aria-label={fs ? "Exit full screen" : "Full screen"}
              >
                {fs ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            )}
          </div>
          {fs && myCam && index && myPanelOpen && (
            // full screen: My camera's panel on the right, under the camera row and above the controls, away with them
            <div
              className={`absolute z-20 w-[min(20rem,46%)] overflow-y-auto rounded-xl bg-slate-950/90 p-3 shadow-2xl ring-1 ring-slate-700 backdrop-blur transition-opacity duration-300 right-[max(0.75rem,env(safe-area-inset-right))] top-[calc(max(0.75rem,env(safe-area-inset-top))+3rem)] ${phone ? "bottom-[calc(max(1rem,env(safe-area-inset-bottom))+6rem)]" : "bottom-[calc(max(1rem,env(safe-area-inset-bottom))+10.5rem)]"} ${chromeHidden || camMenuOpen ? "pointer-events-none opacity-0" : ""}`}
            >
              {myPanel(() => setMyPanelOpen(false))}
            </div>
          )}
          {/* the look-around tip takes the middle of the picture while it's up (a phone's stage has no room beside the
              buttons there; the loading spinner still shows); a tap dismisses it and they're back */}
          {(lookTip === "shown" || lookTip === "leaving") && <LookTip touch={isTouch()} leaving={lookTip === "leaving"} />}
          {phone && !camMenuOpen && !cleanView && gatePhase === "done" && ((lookTip !== "shown" && lookTip !== "leaving") || buffering) && (
            // phones: back, play / pause and forward in the middle of the picture, as in the YouTube app; while
            // motion loads, a spinner in the play button's place, which stays when the controls fade (playback
            // goes on while motion loads, and it's the only sign of it on a phone), though not with Hide UI
            <div className={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-8 ${chromeHidden ? "[&>button]:opacity-0" : "[&>*]:pointer-events-auto"} [&>button]:transition-opacity [&>button]:duration-300`}>
              <SkipButton large seconds={-skipStep} onClick={(e) => seekBy(-skipFor(e.shiftKey || shiftHeld))} />
              {!index || buffering ? (
                <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/35" role="status" aria-label={!index ? "Loading live" : "Loading motion"}>
                  <span className="h-7 w-7 animate-spin rounded-full border-[3px] border-action border-t-transparent" />
                </span>
              ) : (
                // while the audio loads it stays a pause button, ringed by the spinner (the only pause on a phone)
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
          {(showUpNext || showStoryNext) && !camMenuOpen && (
            // over the picture where the sidebar is beside it, and in full screen (below the camera row and the notch);
            // otherwise the sidebar's first rows, right under the picture. The live's next part first, then the story's
            <div
              className={`absolute z-20 max-w-[min(22rem,calc(100%-1.5rem))] flex-col gap-1.5 ${
                fs ? "flex left-[max(0.75rem,env(safe-area-inset-left))] top-[calc(max(0.75rem,env(safe-area-inset-top))+3.25rem)]" : "hidden wide:flex left-3 top-12"
              }`}
            >
              {showUpNext && upNextLink("flex rounded-lg bg-black/70 shadow-lg backdrop-blur hover:bg-black/85")}
              {showStoryNext && storyNextLink("flex rounded-lg bg-black/70 shadow-lg backdrop-blur hover:bg-black/85")}
            </div>
          )}
          {index && !camMenuOpen && !phone && (
            // the game's View button (CameraSelectMenuButton, in its footer's right group; phones have it in the
            // controls along the bottom)
            <div
              className={`absolute z-20 transition-opacity duration-300 ${cleanView ? "hidden" : ""} ${fs ? "bottom-[calc(max(1rem,env(safe-area-inset-bottom))+6.5rem)] right-[max(0.75rem,env(safe-area-inset-right))]" : "bottom-2 right-2"} ${chromeHidden ? "pointer-events-none opacity-0" : ""}`}
              style={chatSideW ? { right: chatSideW + 8 } : undefined}
            >
              <ViewButton uiBase={`${ASSET_BASE}/ui`} onClick={() => setCamMenuOpen(true)} active={onAir || fixedView !== null || fanCam || myCam} />
            </div>
          )}
          {player && index && (!camMenuOpen || playerInline) && (
            <PlayerHud
              player={player}
              part={playerInline ? "stage" : "all"}
              compact={shortScreen}
              members={playerMembers}
              bottomClass={fs ? "bottom-[calc(max(1rem,env(safe-area-inset-bottom))+6.5rem)]" : "bottom-2"}
              keysBlocked={playerKeysBlocked}
            />
          )}
          {index && camMenuOpen && stageBox.w > 0 && (
            <div ref={camMenuRef}>
              <CameraDial
                width={stageBox.w}
                height={stageBox.h}
                uiBase={`${ASSET_BASE}/ui`}
                iconUrl={(cid) => assetUrl(`${ASSET_BASE}/ui/face/icon_face_${cid}_01.webp`)}
                iconSrcSet={(cid) =>
                  [64, 96, 128, 192].map((w) => `${assetUrl(`${ASSET_BASE}/ui/face/icon_face_${cid}_01_${w}.webp`)} ${w}w`).join(", ") +
                  `, ${assetUrl(`${ASSET_BASE}/ui/face/icon_face_${cid}_01.webp`)} 256w`
                }
                allowed={{ dynamic: hasOnAir, arena: fixedViews.includes("arena"), stand: fixedViews.includes("stand"), focus: index.members.length > 0, mycam: true }}
                current={onAir ? "dynamic" : myCam ? "mycam" : fixedView ?? (fanCam ? "focus" : null)}
                members={index.members}
                onStage={onStage}
                focused={fanCam ? follow : null}
                onSelect={(v) => {
                  if (v === "dynamic") setOnAir(true);
                  else if (v === "mycam") setMyCam(true);
                  else selectFixedView(v);
                  setCamMenuOpen(false);
                }}
                onFocus={(cid) => {
                  startFanCam(cid);
                  setCamMenuOpen(false);
                }}
                onClose={() => setCamMenuOpen(false)}
              />
            </div>
          )}
          {showDiag && (
            // keyed so it re-reads the stored reports when CrashGuard finds one (after the panel opened)
            <DiagnosticsPanel
              key={crashNote?.report.at ?? 0}
              diag={diag}
              perf={perf}
              autoStep={autoStepRef.current}
              history={history}
              report={() => reportRef.current()}
              onClose={() => setShowDiag(false)}
            />
          )}
          {gapsNoteOn && !textAtBottom && (
            <div
              className={`pointer-events-none absolute inset-x-0 z-10 flex justify-center px-3 transition-opacity duration-300 ${gapsNoteShown ? "" : "opacity-0 [&_*]:!pointer-events-none"}`}
              style={{ bottom: fs ? `calc(env(safe-area-inset-bottom) + ${20 + subLift}px)` : 20 + subLift }}
            >
              {gapsNoteBox}
            </div>
          )}
          {(autoNote || saverNote || crashNote || audioWait === "slow" || (homeTip && fs === "fake") || showDataNotes || (gapsNoteOn && textAtBottom)) && (
            <div className={`absolute left-1/2 z-10 flex w-max max-w-[90%] -translate-x-1/2 flex-col items-center gap-2 text-xs ${fs ? "top-[calc(env(safe-area-inset-top)+3.5rem)]" : "top-14"}`}>
              {crashNote && (
                <div className="flex items-center gap-2 rounded-lg bg-slate-900/95 py-1 pl-3 pr-1 text-slate-200 shadow-lg ring-1 ring-slate-700">
                  <span>
                    The viewer closed unexpectedly last time (probably out of memory)
                    {crashNote.lightened ? ", so quality is now Light" : ""}.
                  </span>
                  <button
                    onClick={() => setShowDiag(true)}
                    className="rounded px-2 py-1 font-medium text-action hover:bg-slate-800 touch:py-2"
                  >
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
                  <button
                    onClick={() => clockRef.current?.playSilently()}
                    className="rounded px-2 py-1 font-medium text-action hover:bg-slate-800 touch:py-2"
                  >
                    Play without sound
                  </button>
                </div>
              )}
              {autoNote && (
                <div className="flex items-center gap-2 rounded-lg bg-slate-900/95 py-1 pl-3 pr-1 text-slate-200 shadow-lg ring-1 ring-slate-700">
                  <span>Switched to {QUALITY[autoNote.to].label} quality for smoother playback</span>
                  <button
                    onClick={() => openDiag(true)}
                    className="rounded px-2 py-1 font-medium text-slate-300 hover:bg-slate-800 touch:py-2"
                    title="What made playback slow (the diagnostics panel)"
                  >
                    Why?
                  </button>
                  <button
                    onClick={() => {
                      // back where Auto started, and it stops stepping down
                      setAutoStep(autoNote.from);
                      setAutoOn(false);
                      setAutoNote(null);
                    }}
                    className="rounded px-2 py-1 font-medium text-action hover:bg-slate-800 touch:py-2"
                  >
                    Undo
                  </button>
                  <button onClick={() => setAutoNote(null)} className="p-1.5 text-slate-500 hover:text-slate-200" aria-label="Dismiss">
                    <X size={13} />
                  </button>
                </div>
              )}
              {saverNote && (
                <div className="flex items-center gap-2 rounded-lg bg-surface/95 py-1 pl-3 pr-1 text-fg shadow-lg ring-1 ring-line">
                  <span>{saverNote === "on" ? (onCellular() ? "Data saver on (mobile data)" : "Data saver on") : onWifi() ? "On Wi-Fi: data saver off" : "Data saver off"}</span>
                  {saverNote === "on" && (
                    <button
                      onClick={() => {
                        qualityPicked();
                        setSaverNote(null);
                      }}
                      className="rounded-md px-2 py-1 font-medium text-action hover:bg-line touch:py-2"
                    >
                      Turn off
                    </button>
                  )}
                  <button onClick={() => setSaverNote(null)} className="p-1.5 text-muted hover:text-fg" aria-label="Dismiss">
                    <X size={13} />
                  </button>
                </div>
              )}
              {gapsNoteOn && textAtBottom && (
                // with subtitles or lyrics on, the box joins the notices at the top rather than cover them
                <div className={`transition-opacity duration-300 ${gapsNoteShown ? "" : "opacity-0 [&_*]:!pointer-events-none"}`}>{gapsNoteBox}</div>
              )}
              {showDataNotes && (
                <div className="flex items-center gap-2 rounded-lg bg-slate-900/95 py-1 pl-3 pr-1 text-slate-200 shadow-lg ring-1 ring-slate-700">
                  {dataNotesBody}
                </div>
              )}
              {homeTip && fs === "fake" && (
                <div className="flex items-center gap-2 rounded-lg bg-slate-900/95 py-1 pl-3 pr-1 text-slate-200 shadow-lg ring-1 ring-slate-700">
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
          )}
          {gatePhase !== "done" && (
            // the first load (Cleista's reader opens a part the same way): black until the opening moment has loaded,
            // a bar of what's done and what it's waiting for, then a fade into the live
            <div
              className={`absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-black transition-opacity ${gatePhase === "fading" ? "pointer-events-none opacity-0" : ""}`}
              style={{ transitionDuration: `${GATE_FADE_MS}ms` }}
              role="progressbar"
              aria-label="Loading the live"
              aria-valuemin={0}
              aria-valuemax={gate.total || 1}
              aria-valuenow={gate.done}
              aria-valuetext={gate.label}
            >
              <div className="max-w-[80%] truncate px-3 text-sm text-slate-300">{index?.title ? liveTitle(index.title) : ""}</div>
              <div className="h-1.5 w-[min(18rem,70%)] overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full bg-action-gradient transition-[width] duration-300"
                  style={{ width: `${gate.total ? Math.round((gate.done / gate.total) * 100) : 0}%` }}
                />
              </div>
              <div className="flex w-[min(18rem,70%)] justify-between gap-3 text-xs text-slate-400">
                <span className="truncate">{gate.label}</span>
                {gate.total > 0 && <span className="shrink-0 tabular-nums">{gate.done} / {gate.total}</span>}
              </div>
            </div>
          )}
          {saverAsk && (
            // asked once, over the first load: the stage loads as Practice until the answer
            <div
              role="dialog"
              aria-labelledby="data-saver-ask"
              className={`absolute inset-x-0 z-50 flex justify-center px-3 ${fs ? "bottom-[calc(env(safe-area-inset-bottom)+1rem)]" : "bottom-4"}`}
            >
              <div className="w-full max-w-xs rounded-xl bg-surface p-4 text-fg shadow-lg ring-1 ring-line">
                <p id="data-saver-ask" className="font-medium">On mobile data?</p>
                <p className="mt-1 text-sm text-muted">Data saver loads plain members and no stage.</p>
                <div className="mt-3 flex gap-2">
                  <button onClick={() => setSaverAnswer("1")} className="min-h-11 flex-1 rounded-md bg-action-gradient px-3 text-sm font-medium text-white">
                    Save data
                  </button>
                  <button onClick={() => setSaverAnswer("0")} className="min-h-11 flex-1 rounded-md px-3 text-sm font-medium text-fg ring-1 ring-line hover:bg-line">
                    No thanks
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <footer
          {...gateInert}
          className={`${cleanView ? "hidden" : ""} ${
            overlay
              // the camera dial rises from the screen's bottom over where the transport is: hidden meanwhile,
              // as the game's modal layer covers its footer
              ? `absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t to-transparent transition-opacity duration-300 ${
                  // phones: the time and buttons, then the scrub bar along the picture's bottom edge (YouTube's order)
                  phone ? "flex flex-col from-black/80 via-black/45 pt-5" : "from-black/90 via-black/60 pt-10"
                } ${fs ? SAFE_BOTTOM : "px-3"} ${chromeHidden || camMenuOpen ? "pointer-events-none opacity-0" : ""}`
              : "border-t border-slate-800 px-3 py-2 wide:px-4 wide:[grid-area:transport]"
          } ${gatePhase === "open" ? (overlay ? "invisible" : "pointer-events-none opacity-40") : ""}`}
        >
          {/* My camera: the bar zooms to the song the playhead is in; the chip at its left end says so and toggles */}
          <div className={`flex items-center gap-1.5 ${phone ? "order-last" : ""}`}>
          {myCam && songs.length > 0 && (
            <div className="flex shrink-0 overflow-hidden rounded-md text-[11px] ring-1 ring-white/20" role="group" aria-label="Seek bar range">
              <button
                onClick={() => setMyZoom(true)}
                disabled={!songs.some((s) => time >= s.start && time < s.end)}
                className={`relative flex h-6 max-w-[11rem] items-center gap-1 px-1.5 disabled:opacity-40 ${TAP_MIN_44} ${barSong ? "bg-action text-ink" : "bg-black/60 text-slate-200"}`}
                aria-pressed={!!barSong}
                aria-label={`Zoom the bar to this song${currentSong ? `: ${currentSong.label}` : ""}`}
                title={currentSong?.label}
              >
                <Music size={11} className="shrink-0" />
                <span className={`truncate ${narrow ? "hidden" : ""}`}>{currentSong?.label ?? "Song"}</span>
              </button>
              <button
                onClick={() => setMyZoom(false)}
                className={`relative flex h-6 items-center gap-1 px-1.5 ${TAP_MIN_44} ${barSong ? "bg-black/60 text-slate-200" : "bg-action text-ink"}`}
                aria-pressed={!barSong}
                aria-label="Whole live"
              >
                <Maximize2 size={11} className={`shrink-0 ${narrow ? "" : "hidden"}`} />
                <span className={narrow ? "hidden" : ""}>Whole live</span>
              </button>
            </div>
          )}
          <div
            ref={scrubRef}
            className={`relative min-w-0 flex-1 cursor-pointer touch-none ${phone ? "h-7" : "h-7 touch:h-10"}`}
            onPointerDown={(e) => {
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              scrubRangeRef.current = bar;
              scrubTo(e.clientX);
            }}
            onPointerMove={(e) => {
              if (!(e.buttons & 1)) return;
              stageRef.current?.scrubbed(); // a drag: the stage skips the cloth's steps meanwhile
              scrubTo(e.clientX);
            }}
            onPointerUp={() => (scrubRangeRef.current = null)}
            onPointerCancel={() => (scrubRangeRef.current = null)}
          >
            <div className={`absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded ${phone ? "bg-white/30" : "bg-slate-800"}`} />
            {songs.map((s) => (
              <div
                key={s.start}
                title={s.label}
                className="absolute top-1/2 h-2 -translate-y-1/2 rounded bg-action/35"
                style={{ left: pct(s.start), width: `calc(${pct(s.end)} - ${pct(s.start)})` }}
              />
            ))}
            {index?.gaps?.map(([a, b]) => (
              <div
                key={a}
                title={`No motion recording ${fmt(a)}–${fmt(b)} (missing from the archive)`}
                className="absolute top-1/2 h-4 -translate-y-1/2 rounded-sm bg-red-500/60 ring-1 ring-red-400"
                style={{ left: pct(a), width: `calc(${pct(b)} - ${pct(a)})` }}
              />
            ))}
            {myCam && <MyCameraMarks clips={myClips} range={bar} width={scrubW} />}
            {loopA !== null && loopB !== null && (
              <div
                className={`absolute top-1/2 h-3 -translate-y-1/2 rounded ${loopOn ? "bg-emerald-500/50" : "bg-emerald-500/20"}`}
                style={{ left: pct(loopA), width: `calc(${pct(loopB)} - ${pct(loopA)})` }}
              />
            )}
            <div className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow touch:h-5 touch:w-5" style={{ left: pct(time) }} />
          </div>
          </div>
          {/* phones: one row like YouTube's mobile player (time … gear, subtitles, View, full screen; play and the
              skips are in the middle of the picture, the frame steps behind the gear); elsewhere the row wraps */}
          <div ref={playRowRef} className={`relative flex items-center gap-x-1 gap-y-1 text-sm wide:gap-x-3 wide:gap-y-2 ${phone ? "flex-nowrap" : "mt-1 flex-wrap"}`}>
            {!phone && (
              <>
                {/* ±5 s like a video app (the arrow keys); holding Shift makes them 1 s, and the number says so */}
                <SkipButton seconds={-skipStep} onClick={(e) => seekBy(-skipFor(e.shiftKey || shiftHeld))} />
                <button onClick={() => step(-1)} className="text-slate-300 hover:text-white touch:p-2.5" aria-label="Previous frame">
                  <StepBack size={18} />
                </button>
                <button onClick={togglePlay} className="text-white touch:p-2.5" aria-label={playLabel}>
                  {playing ? <Pause size={22} /> : <Play size={22} />}
                </button>
                <button onClick={() => step(1)} className="text-slate-300 hover:text-white touch:p-2.5" aria-label="Next frame">
                  <StepForward size={18} />
                </button>
                <SkipButton seconds={skipStep} onClick={(e) => seekBy(skipFor(e.shiftKey || shiftHeld))} />
              </>
            )}
            {phone ? (
              // YouTube's Android player: "1:00:46 / 1:58:35" in whole seconds, in a dark pill on the page and as plain
              // text about 20 px in at full screen (the frame-exact time with tenths is the wide transport's, for
              // stepping through a move)
              <span
                className={`shrink-0 text-[13px] font-medium tabular-nums text-white ${
                  fs ? "pl-2 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]" : "rounded-full bg-black/50 px-2.5 py-1"
                }`}
              >
                {fmtClock(time, duration)}
                <span className="text-white/80"> / {fmtClock(duration, duration)}</span>
              </span>
            ) : (
              <span className="shrink-0 font-mono text-xs text-slate-400">
                {fmt(time)}
                <span className="hidden wide:inline"> / {fmt(duration).replace(/\.\d$/, "")}</span>
              </span>
            )}
            {/* phones: speed, loop, mute and the tools behind a gear, so the row is just playback; its panel
                opens down over the settings on the page and up in full screen. With×MEETS (talk, not dance
                practice) keep speed and loop behind it on wide screens too, at the row's right end after the
                volume, with the panel opening up; the tools and the volume stay in the row there. */}
            <div ref={gearRef} className={`ml-auto ${choreo ? "wide:hidden" : "wide:order-last wide:ml-0"}`}>
              <button
                onClick={() => setGearOpen((v) => !v)}
                aria-label="Speed, loop and tools"
                title={choreo ? undefined : "Speed and loop"}
                aria-expanded={gearOpen}
                className={`relative flex items-center gap-1 rounded wide:p-1.5 ${phone ? "p-2" : "p-2.5"} ${TAP_MIN_44} ${gearOpen ? "bg-slate-700 text-white" : `${phone ? "text-white" : "text-slate-300"} wide:hover:text-white`}`}
              >
                {/* what the panel has on, so it isn't hidden state: the speed when it isn't 1×, a loop */}
                {/* (phones: the stage's top-left pills show both, and the one-row bar has no room for them) */}
                {!phone && Math.abs(rate - 1) > 1e-6 && <span className="font-mono text-xs text-action">{rate}×</span>}
                {!phone && loopOn && <Repeat size={12} className="text-emerald-400" />}
                {muted && <VolumeX size={12} className="text-slate-400 wide:hidden" />}
                <Settings size={18} />
              </button>
              {gearOpen && (
                <div
                  role="dialog"
                  aria-label="Speed, loop and tools"
                  className={`absolute right-0 z-30 w-[min(20rem,calc(100vw-1.5rem))] space-y-3 ${fs ? "bottom-full mb-2" : phone ? "top-full mt-2 short:top-auto short:bottom-full short:mt-0 short:mb-2" : "top-full mt-2 wide:top-auto wide:bottom-full wide:mt-0 wide:mb-2"} ${phone ? "max-h-[calc(100dvh-4rem)] overflow-y-auto" : ""} rounded-lg bg-slate-900/95 p-3 text-xs text-slate-300 shadow-2xl ring-1 ring-slate-700`}
                >
                  <div>
                    <div className="mb-1.5 font-medium text-slate-400">Speed</div>
                    <SpeedSlider rate={rate} onChange={(r) => update({ rate: r })} />
                  </div>
                  <div>
                    <div className="mb-1.5 font-medium text-slate-400">Loop</div>
                    <div className="flex flex-wrap items-center gap-1">{loopControls(true)}</div>
                  </div>
                  {phone && (
                    // the play bar keeps to one row on phones: the frame steps are here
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
                  )}
                  <div className="flex flex-wrap items-center gap-1 wide:hidden">{toolButtons(true)}</div>
                </div>
              )}
            </div>
            {choreo && <div className="hidden items-center gap-1 wide:flex">{speedButtons}</div>}
            {choreo && <div className="hidden items-center gap-1 text-xs wide:flex">{loopControls(false)}</div>}
            <div className="hidden items-center gap-x-2 wide:flex wide:gap-x-3">{toolButtons(false)}</div>
            {/* the right end, as on YouTube: subtitles, then the volume (phones: right after the gear, with the
                full-screen toggle); the keyboard shortcuts are the stage's top-left button (and ?) */}
            <div className={`flex items-center ${phone ? "gap-0" : "ml-auto gap-2"}`}>
              {karaoke && (
                <button
                  onClick={toggleKaraoke}
                  className={`relative ${phone ? "p-2" : "touch:p-2.5"} ${TAP_MIN_44} ${karaokeMode !== "off" ? "text-white" : `${phone ? "text-slate-300" : "text-slate-400"} hover:text-white`}`}
                  title="Lyrics (K). Furigana or romaji in View settings"
                  aria-label={karaokeMode !== "off" ? "Hide lyrics" : "Show lyrics"}
                  aria-pressed={karaokeMode !== "off"}
                >
                  <Music size={17} />
                  {karaokeMode !== "off" && (
                    <span className="absolute inset-x-1.5 bottom-0.5 h-0.5 rounded-full bg-action-gradient" />
                  )}
                </button>
              )}
              {KARAOKE_FIXES_ON && karaoke && karaokeMode !== "off" && (
                // a viewer's fix to the line just sung (KaraokeFixSheet.tsx), while the lyrics are on
                <button
                  onClick={() => (fixSheetAt === null ? openFixSheet() : setFixSheetAt(null))}
                  className={`relative ${phone ? "p-2" : "touch:p-2.5"} ${TAP_MIN_44} ${fixSheetAt !== null ? "text-action" : `${phone ? "text-slate-300" : "text-slate-400"} hover:text-white`}`}
                  title="Fix a lyric line"
                  aria-label="Fix a lyric line"
                  aria-expanded={fixSheetAt !== null}
                >
                  <Flag size={16} />
                </button>
              )}
              {subs && (
                // where YouTube has it: the play bar's right end, next to the volume
                <button
                  onClick={toggleSubs}
                  className={`relative ${phone ? "p-2" : "touch:p-2.5"} ${TAP_MIN_44} ${subMode !== "off" ? "text-white" : `${phone ? "text-slate-300" : "text-slate-400"} hover:text-white`}`}
                  title="Subtitles, auto-translated (C). Language and style in View settings"
                  aria-label={subMode !== "off" ? "Hide subtitles" : "Show subtitles"}
                  aria-pressed={subMode !== "off"}
                >
                  <CcIcon on={subMode !== "off"} />
                </button>
              )}
              {/* phones: the hardware buttons set the volume, and the mute button is in the play row */}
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
              {phone && index && (
                // the game's View button, in its footer's right group
                <div className="px-1">
                  <ViewButton uiBase={`${ASSET_BASE}/ui`} onClick={() => setCamMenuOpen(true)} active={onAir || fixedView !== null || fanCam || myCam} compact />
                </div>
              )}
              {phone && (
                // YouTube's Android player: in a round bubble on the page, bare at full screen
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
      {player && index && playerInline && (
        // a phone: the controls would cover its whole stage (and the transport drawn over its bottom), so they
        // sit under it, outside the stage's box
        <PlayerHud player={player} part="controls" members={playerMembers} keysBlocked={playerKeysBlocked} />
      )}

      {chatOpen && chatBelow && !cleanView && (
        // an upright phone's chat under the picture, the canvas 1080 wide there (the game's TImelineMenuArea)
        <div className="h-[50dvh] [container-type:size]">
          <div className="h-full [--u:calc(100cqw/1080)]">
            <ChatPanel records={chat} emoji={emojiSheet} time={time} seekCount={seekCount} base={ASSET_BASE} layout="below" onClose={() => setChatOpen(false)} />
          </div>
        </div>
      )}

      <aside {...gateInert} className={`${fs || cleanView ? "hidden" : "flex"} flex-col border-t border-slate-800 text-sm wide:min-h-0 wide:overflow-y-auto wide:border-l wide:border-t-0 wide:[grid-area:panel]`}>
        {/* the sidebar under the picture (phones, portrait tablets): its first row, as the camera presets fill the picture's top */}
        {dataNotesOpen && notesUnder && (
          <div className="flex items-center gap-2 border-b border-slate-800 bg-slate-900 py-1.5 pl-3 pr-1 text-xs text-slate-200">{dataNotesBody}</div>
        )}
        {showUpNext && upNextLink("flex wide:hidden border-b border-slate-800 bg-slate-900 hover:bg-slate-800")}
        {showStoryNext && storyNextLink("flex wide:hidden border-b border-slate-800 bg-slate-900 hover:bg-slate-800")}
        {/* My camera: first in the sidebar (beside the picture on wide screens, under it on phones) */}
        {myCam && index && <div className="border-b border-slate-800 px-3 py-2">{myPanel()}</div>}
        <section className="border-b border-slate-800 px-3 py-2">
          <div className="relative mb-1 flex items-center font-medium text-slate-300">
            Members
            <Help>
              <MemberButtonsHelp />
            </Help>
            {cast.size > 0 && (
              <button onClick={() => setCast(new Map())} className="ml-auto text-xs font-normal text-slate-400 hover:text-white" title="Every member back to her recorded costumes and motion">
                Reset cast
              </button>
            )}
          </div>
          {index && index.members.length === 0 && (
            <div className="text-xs text-slate-500">
              {audioOnly
                ? "Nobody was on screen in 3D: this stream showed slides the whole time, so here are its slides and sound."
                : "Nobody was on screen in 3D in this stream. The room and its sound are here."}
            </div>
          )}
          {index?.members.map((m) => {
            const off = hidden.includes(m.characterId);
            const away = !onStage.has(m.characterId);
            const o = cast.get(m.characterId);
            const detail = castDetail(m.characterId, o, catalog);
            const standIn = standInName(m.characterId, o);
            const setO = (next: CastOverride) => setCast((c) => setOverride(c, m.characterId, next));
            return (
              // phones: the six buttons keep their height but not their side padding, so the name has room (it ran
              // under the member button), and a long one is cut short; only the row's own buttons (`>`): the member
              // menu and the costume picker render inside it
              <div key={m.characterId} className="flex items-center gap-2 py-0.5 touch:gap-0.5 touch:[&>button]:px-2 touch:[&>div>button]:px-2">
                <CastBadge slot={m.characterId} override={o} dim={off || away} />
                <span className={`min-w-0 flex-1 ${off || away ? "text-slate-600" : "text-slate-200"}`}>
                  <span className="block truncate">
                    {m.name}
                    {standIn && <span className="sr-only"> (replaced with {standIn})</span>}
                    {away && <span className="ml-1.5 text-[10px] uppercase tracking-wide text-slate-600">off stage</span>}
                  </span>
                  {detail && <span className="block truncate text-[11px] text-action/70" title={detail}>{detail}</span>}
                </span>
                <MemberMenu slot={m.characterId} override={o} catalog={catalog} liveId={liveId} onOpen={() => setWantCatalog(true)} onChange={setO} />
                <CostumePicker
                  slot={m.characterId}
                  name={m.name}
                  override={o}
                  members={index.members}
                  recorded={[...new Set(m.costumes.map((c) => c.costume))]}
                  liveId={liveId}
                  catalog={catalog}
                  stage={stageRef.current}
                  onOpen={() => setWantCatalog(true)}
                  onChange={setO}
                />
                <button onClick={() => toggleHidden(m.characterId)} className="text-slate-400 hover:text-white touch:p-2.5" title="Show/hide">
                  {off ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
                <button onClick={() => solo(m.characterId)} className="rounded px-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-white touch:px-3 touch:py-2.5" title="Solo">
                  S
                </button>
                <button
                  onClick={() => setFollowMember(follow === m.characterId ? null : m.characterId)}
                  className={`touch:p-2.5 ${follow === m.characterId ? "text-action" : "text-slate-400 hover:text-white"}`}
                  title="Follow with the camera"
                >
                  <Crosshair size={14} />
                </button>
                <button
                  onClick={() => startFanCam(fanCam && follow === m.characterId ? null : m.characterId)}
                  className={`touch:p-2.5 ${fanCam && follow === m.characterId ? "text-rose-300" : "text-slate-400 hover:text-white"}`}
                  title="Fan cam: the game's idol camera on her (V). Drag to turn, right-drag to slide, wheel to zoom"
                >
                  <Video size={14} />
                </button>
              </div>
            );
          })}
        </section>
        <section className="space-y-1.5 border-b border-slate-800 px-3 py-2 text-xs text-slate-300 touch:space-y-3 touch:py-3 touch:text-sm">
          <div className="text-sm font-medium text-slate-300">View</div>
          {karaoke && (
            <LabeledSelect
              label="Lyrics"
              shortcut="K"
              title="Sing-along lyrics, with furigana or in romaji"
              value={karaokeMode}
              options={KARAOKE_MODES}
              onChange={setKaraokeMode}
            />
          )}
          {karaoke && (
            <>
              <LabeledSelect
                label="Calls"
                title="What fans shout at real lives: calls during the singing, and MIX in the gaps"
                help="Calls: what fans shout during the singing. Calls + MIX: also the chants in the instrumental gaps. From fan guides for real lives, not what this stream's audience did."
                value={mixMode}
                options={MIX_MODES}
                onChange={setMixMode}
              />
              {mixMode !== "off" && (
                <details className="pl-[6.5rem] text-[11px] text-slate-500 touch:text-xs">
                  <summary className="cursor-pointer select-none hover:text-slate-300">From fan guides for real lives</summary>
                  <ul className="mt-1 space-y-0.5">
                    {[...Object.values(MIX_SOURCES), WOTA_DATABASE, MIXDEX].map((s) => (
                      <li key={s.url}>
                        <a href={s.url} target="_blank" rel="noreferrer" className="underline hover:text-slate-300">{s.name}</a>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
          {subs && (
            <>
              <LabeledSelect
                label="Subtitles"
                shortcut="C"
                title="What the members say, transcribed and translated automatically"
                value={subMode}
                options={SUB_MODES}
                onChange={setSubMode}
              />
              <LabeledSelect
                label="Subtitle style"
                title="How the lines are drawn; the colour is who is speaking"
                value={subStyle}
                options={SUB_STYLES}
                onChange={setSubStyle}
              />
              <div className="text-[11px] text-slate-500">
                Auto-translated, not checked by a person{subs.source.asr || subs.source.mt ? ` (${[subs.source.asr, subs.source.mt].filter(Boolean).join(", ")})` : ""}: expect mistakes, especially names and who is speaking.
              </div>
            </>
          )}
          {choreo && (
            <LabeledCheckbox
              label="Practice mode"
              shortcut="P"
              title="Plain-coloured members, no faces or stage effects: just the formation and the moves"
              checked={practice}
              onChange={togglePractice}
            />
          )}
          {index?.stage && !audioOnly && (
            <LabeledCheckbox
              label="3D stage"
              shortcut="T"
              title="The venue from the game, lit like each song and MC. A ~33 MB download the first time"
              checked={showStage}
              onChange={setStageChoice}
            />
          )}
          {index?.stage && !audioOnly && showStage && unlit && (
            <p className="text-xs text-slate-400">Song lighting for this live isn't in the game data.</p>
          )}
          {choreo && (
            <LabeledCheckbox
              label="Player (otaku mode)"
              shortcut="O"
              title="Stand in the front row yourself: penlight, claps, jumps, UO and more"
              checked={playerOn}
              onChange={setPlayerWanted}
            />
          )}
          {!audioOnly && hasOnAir && hasCards && (
            <LabeledCheckbox
              label="Cards"
              title="The stream's waiting cards and slides in the On air view"
              checked={cardsOn}
              onChange={(on) => {
                setShowCards(on);
                setCardsHidden(false);
              }}
            />
          )}
          {!audioOnly && (
            <LabeledCheckbox
              label="Camera glide"
              title="The view keeps moving a little after you let go. Off: it stops right where you let go"
              checked={glide}
              onChange={setGlide}
            />
          )}
          <LabeledSelect
            label="Quality"
            title="How much of the game's detail to draw"
            value={manual || practice ? quality : "auto"}
            options={[
              { value: "auto", label: `Auto (${QUALITY[autoStep].label})`, title: "Starts on Game (Light on phones) and steps down if playback stays slow" },
              ...menuPresets.map((q) => ({ value: q, label: QUALITY[q].label, title: QUALITY[q].title })),
              ...(quality === "custom" ? [{ value: "custom" as const, label: "Custom" }] : []),
            ]}
            help={[
              "How much of the game's detail to draw. Auto starts on Game (Light on phones) and steps down if playback stays slow.",
              ...(choreo ? ["On mobile data, phones start on Practice to save data."] : []),
              ...menuPresets.map((q) => `${QUALITY[q].label}: ${QUALITY[q].title}.`),
            ].join(" ")}
            onChange={chooseQuality}
          />
          <details className="rounded bg-slate-900/50 px-2 py-1">
            <summary className="cursor-pointer select-none text-slate-400 touch:py-2">Advanced</summary>
            <div className="mt-1.5 space-y-1.5 touch:space-y-3">
              <LabeledSelect
                label="Moving lights"
                title="The venue's moving lights: beam cones, their pools on the floor, and string lights. 'Beams only' drops the floor pools, the costliest part"
                value={lights}
                options={LIGHTS_OPTIONS}
                onChange={(v) => updateDetail({ lights: v })}
              />
              <LabeledCheckbox
                label="Bloom"
                title="The game's glow around bright lights (3D stage)"
                checked={bloom}
                onChange={(v) => updateDetail({ bloom: v })}
              />
              <LabeledSelect
                label="Faces"
                title="Expressions, blinking and lip-sync. 'Readable size' animates only faces big enough on screen to read"
                value={faces}
                options={FACES_OPTIONS}
                onChange={(v) => updateDetail({ faces: v })}
              />
              <LabeledCheckbox
                label="Skirt & hair motion"
                title="Skirt, hair and accessory sway recorded in the stream"
                checked={secondary}
                onChange={(v) => updateDetail({ secondary: v })}
              />
              <LabeledCheckbox
                label="Crowd"
                title="The concert venues' audience and its penlights (3D stage)"
                checked={crowd}
                onChange={(v) => updateDetail({ crowd: v })}
              />
              <LabeledCheckbox
                label="Plain colours"
                title="Each member in one flat colour, without costume detail"
                checked={plain}
                onChange={(v) => updateDetail({ plain: v })}
              />
              <LabeledCheckbox
                label="Skip unseen members"
                title="Don't draw members outside the view, and drop the outline of members too small on screen to show it"
                checked={cull}
                onChange={(v) => updateDetail({ cull: v })}
              />
              <LabeledSelect
                label="Resolution"
                title="Render at a fraction of the screen's resolution"
                value={resolution}
                options={RESOLUTION_OPTIONS}
                onChange={(v) => updateDetail({ resolution: v })}
              />
              <LabeledSelect
                label="Frame rate"
                title="Draw at most this many frames per second (saves battery)"
                value={fpsCap}
                options={FPS_OPTIONS}
                onChange={(v) => updateDetail({ fpsCap: v })}
              />
            </div>
          </details>
        </section>
        {parts.length > 1 && (
          <section className="border-b border-slate-800 px-3 py-2">
            <div className="mb-1 font-medium text-slate-300">Parts</div>
            {parts.map((p, i) => {
              const label = (
                <>
                  <span className="w-5 shrink-0 self-start font-mono text-xs leading-5 text-slate-500">{i + 1}</span>
                  <span className="min-w-0 flex-1 font-jp leading-5">{p.name}</span>
                </>
              );
              const row = "flex items-center gap-2 py-0.5 touch:py-2";
              return p.current || !p.id ? (
                <div key={i} className={`${row} ${p.current ? "text-action" : "text-slate-500"}`} title={p.current ? p.name : `${p.name} (not in the viewer)`}>
                  {label}
                </div>
              ) : (
                <a key={i} href={`?live=${encodeURIComponent(p.id)}`} className={`${row} text-slate-300 hover:text-white`} title={p.name}>
                  {label}
                </a>
              );
            })}
          </section>
        )}
        <section className="border-b border-slate-800 px-3 py-2">
          <div className="mb-1 font-medium text-slate-300">{byChapter ? "Chapters" : "Setlist"}</div>
          {songs.map((s) => (
            <div key={s.start} className={`flex items-center gap-2 py-0.5 touch:py-1.5 ${currentSong?.start === s.start ? "text-action" : "text-slate-300"}`}>
              <button onClick={() => seek(s.start)} className="w-12 shrink-0 text-left font-mono text-xs text-slate-500 hover:text-white touch:py-2">
                {fmt(s.start).replace(/\.\d$/, "")}
              </button>
              <button onClick={() => seek(s.start)} className="min-w-0 flex-1 text-left leading-tight hover:text-white touch:py-2" title={s.sub || s.label}>
                <span className="block truncate">{s.label}</span>
                {s.sub && <span lang="ja" className="block truncate font-jp text-xs text-slate-500">{s.sub}</span>}
              </button>
              <button onClick={() => loopSong(s)} className="text-slate-500 hover:text-emerald-300 touch:p-2.5" title={byChapter ? "Loop this chapter" : "Loop this song"}>
                <Repeat size={13} />
              </button>
            </div>
          ))}
        </section>
        <section className="px-3 py-2 text-xs leading-5 text-slate-500">
          <button
            onClick={openShortcuts}
            className="flex items-center gap-1.5 text-slate-400 hover:text-white touch:hidden"
          >
            <Keyboard size={13} />
            Keyboard shortcuts <Keycap k="?" aria-hidden="true" />
          </button>
          <div className="hidden touch:block">Drag to orbit, pinch to zoom, drag with two fingers to pan. Fan cam: drag to turn, pinch to zoom, drag with two fingers to slide.</div>
          <div className="mt-2 flex flex-wrap gap-2">
            <ReloadLatestFilesButton
              className="flex items-center gap-1.5 rounded bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700 hover:text-white touch:py-2"
              iconSize={12}
            />
            <button
              onClick={(e) => {
                e.currentTarget.blur(); // Space next is play/pause, not this button
                openDiag(!showDiag);
                // phones: the sidebar sits below the stage, where the panel opens; bring the stage into view
                if (!showDiag) containerRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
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
      {photoMode && !photoStudio && (
        <div
          role="status"
          className="pointer-events-none fixed left-1/2 top-[max(1rem,env(safe-area-inset-top))] z-50 -translate-x-1/2 animate-hint-fade whitespace-nowrap rounded-full bg-black/60 px-3 py-1.5 text-xs text-slate-100 backdrop-blur"
        >
          {isTouch() ? "Tap to show the controls" : "Click or press Esc to show the controls"}
        </div>
      )}

      {photoStudio && stageRef.current && (
        <PhotoStudio
          stage={stageRef.current}
          scale={photoStudio.scale}
          ss={photoStudio.ss}
          fileName={() => captureFileName(clockRef.current?.time ?? time)}
          onClose={() => setPhotoStudio(null)}
          onStatus={showCaptureStatus}
          onCameraTaken={photoStudioTookCamera}
        />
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

      {fixSheetAt !== null && karaoke && index && (
        <KaraokeFixSheet
          karaoke={karaoke}
          mode={karaokeMode}
          liveId={liveId}
          members={index.members}
          time={fixSheetAt}
          stage={stageBoxRef.current}
          onPreview={setDraftFix}
          onPlaySpan={playSpan}
          onClose={() => setFixSheetAt(null)}
        />
      )}

      <VideoExportDialog
        open={videoExportOpen}
        onClose={() => setVideoExportOpen(false)}
        stage={stageRef.current}
        portrait={portrait}
        phone={phone}
        duration={duration}
        currentTime={clockRef.current?.time ?? time}
        loopA={loopA}
        loopB={loopB}
        currentSong={!byChapter ? (currentSong ?? null) : null}
        audioUrl={assetUrl(`${base}/audio.m4a`)}
        subs={subs}
        subMode={subMode}
        karaoke={karaoke}
        karaokeMode={karaokeMode}
        mixMode={mixMode}
        fileName={(a, b) => captureFileName(a, b)}
        ready={exportReady}
        myCamera={mySpan}
        onBeginExport={() => {
          if (stageRef.current?.recorder) finishRecording();
          clockRef.current?.pause();
          clipRenderRef.current = true;
        }}
        onEndExport={(restoreT) => {
          clipRenderRef.current = false;
          seek(restoreT);
          stageRef.current?.invalidate();
        }}
        onStatus={showCaptureStatus}
      />

      <LiveBrowser open={browserOpen} currentLiveId={liveId} onClose={() => setBrowserOpen(false)} />
      {shortcutsOpen && <ShortcutsDialog groups={shortcutGroups()} mouse={mouseHints()} onClose={closeShortcuts} />}

      <audio
        ref={audioRef}
        src={assetUrl(`${base}/audio.m4a`)} // versioned: <audio> skips the fetch wrapper
        preload="metadata" // clock.play() switches it to "auto" on the first Play
        crossOrigin="anonymous" // allows WebAudio / offline MP4 export to fetch & decode audio
      />
      </div>
      {nav.menu}
    </>
  );
}


/**
 * The diagnostics panel (?debug=1, the sidebar's Performance & diagnostics button, G, the notices' Details /
 * Why?): why playback is slow (perfInfo.ts), the memory and load counters (refreshed twice a second) and
 * the crash reports kept on this device (diagnostics.ts). Safari has no memory API, so these are the
 * app's own counts. While open it re-renders the viewer every 500 ms, a small part of what it measures.
 */
function DiagnosticsPanel({ diag, perf, autoStep, history, report, onClose }: {
  diag: StageDiagnostics | null;
  perf: PerfSnapshot | null;
  autoStep: AutoStep | null;
  history: DiagSample[];
  report: () => object;
  onClose: () => void;
}) {
  const [reports, setReports] = useState(crashReports);
  const [copied, setCopied] = useState(false);
  /** The report as text, shown for manual copying when the browser won't copy (plain http, no permission). */
  const [shown, setShown] = useState<string | null>(null);
  const copy = async () => {
    const text = JSON.stringify(report(), null, 1);
    if (await copyText(text)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      setShown(text);
    }
  };
  const f = perf?.frames;
  const hasHeap = history.some((s) => s.heapMB !== null);
  const mb = (b: number) => `${(b / 1e6).toFixed(1)} MB`;
  const store = (name: string, s: StageDiagnostics["motion"]) =>
    `${name}: ${s.ready} ready (${mb(s.bytes)}), ${s.inflight} loading, ${s.aborted} cancelled`;
  const heap = (performance as Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
  return (
    <div className="absolute bottom-2 left-2 z-20 max-h-[70%] w-[min(22rem,calc(100%-1rem))] overflow-y-auto rounded-lg bg-black/85 p-2.5 font-mono text-[11px] leading-snug text-slate-200 ring-1 ring-slate-700">
      <div className="mb-1 flex items-center justify-between font-sans text-xs font-medium text-slate-300">
        Diagnostics
        <button onClick={onClose} className="p-1 text-slate-500 hover:text-slate-200" aria-label="Close diagnostics">
          <X size={13} />
        </button>
      </div>
      {perf?.hints.length ? (
        <div className="mb-1.5 space-y-1 rounded bg-amber-500/10 p-1.5 font-sans text-amber-200">
          {/* performance hints are warnings: amber, not the accent */}
          {perf.hints.map((h) => (
            <div key={h}>{h}</div>
          ))}
        </div>
      ) : null}
      {autoStep && (
        <div className="mb-1.5 text-slate-300">
          auto quality: {autoStep.from} → {autoStep.to} {Math.max(0, Math.round((Date.now() - autoStep.at) / 1000))} s ago ({autoStep.why})
        </div>
      )}
      {perf?.device && (
        <div className="mb-1 break-words text-slate-300">
          device: {deviceLine(perf.device)}
        </div>
      )}
      <div className="mb-1.5 text-slate-300">
        frames:{" "}
        {f
          ? `${f.fps} fps · frame ${f.intervalP50} ms (95%: ${f.intervalP95}, worst ${f.intervalMax}) · viewer JS ${f.workP50} ms (95%: ${f.workP95}) · ${f.long} over 50 ms`
          : "play for a few seconds to measure"}
      </div>
      <div className="mb-1.5 grid gap-y-1.5 font-sans">
        <Spark label="Texture memory (est.)" history={history} pick={(s) => s.textureMB} format={(v) => `${v.toFixed(0)} MB`} />
        {hasHeap && <Spark label="JS heap" history={history} pick={(s) => s.heapMB ?? 0} format={(v) => `${v.toFixed(0)} MB`} />}
        <Spark label="Motion data held" history={history} pick={(s) => s.dataMB} format={(v) => `${v.toFixed(1)} MB`} />
        <Spark label="Downloads in flight" history={history} pick={(s) => s.downloads} format={(v) => v.toFixed(0)} />
        <Spark label="Costumes loaded" history={history} pick={(s) => s.costumes} format={(v) => v.toFixed(0)} />
        <Spark label="GPU textures" history={history} pick={(s) => s.textures} format={(v) => v.toFixed(0)} />
        <Spark label="Frames drawn / s" history={history} pick={(s) => s.fps} format={(v) => v.toFixed(0)} />
      </div>
      {diag ? (
        <>
          <div>{store("motion", diag.motion)}</div>
          <div>{store("lip", diag.lip)}</div>
          <div>{store("sub-bone", diag.sub)}</div>
          <div>
            costumes: {diag.rigs} loaded{diag.astcRigs ? ` (${diag.astcRigs} ASTC)` : ""} ({diag.textureMB.toFixed(0)} MB of textures, est.
            {diag.textureCap ? `, capped at ${diag.textureCap} px` : ""}), {diag.rigsFreed} freed
            {diag.lowMemory ? " (load as needed)" : ""}
          </div>
          <div>
            GPU: {diag.geometries} geometries, {diag.textures} textures, {diag.drawCalls} draws, canvas {diag.canvas}
            {diag.venueBatched.batches ? ` · venue: ${diag.venueBatched.batched} renderers in ${diag.venueBatched.batches} batches` : ""}
            {diag.culled ? ` · members skipped: ${diag.culled.members} out of view, ${diag.culled.outlines} without outlines` : ""}
          </div>
          {Object.keys(diag.venueHidden).length ? (
            <div>
              venue parts not drawn (shader not ported):{" "}
              {Object.entries(diag.venueHidden).map(([shader, n]) => `${shader.replace(/^Shader Graphs\//, "")} ×${n}`).join(", ")}
            </div>
          ) : null}
          <div>
            JS heap: {heap ? `${mb(heap.usedJSHeapSize)} of ${mb(heap.jsHeapSizeLimit)}` : "not exposed by this browser"}
          </div>
        </>
      ) : (
        <div className="text-slate-500">Waiting for the stage…</div>
      )}
      <div className="mt-2 font-sans text-xs font-medium text-slate-300">Crashes on this device ({reports.length})</div>
      {reports.length === 0 && <div className="text-slate-500">None recorded.</div>}
      {[...reports].reverse().map((r) => (
        <div key={r.at} className="mt-1 border-t border-slate-800 pt-1">
          <div>
            {new Date(r.at).toLocaleString()} · {r.live} · up {r.uptime} s · {r.quality}
          </div>
          {r.stats && (
            <div className="text-slate-400">
              costumes {r.stats.rigs} ({Math.round(r.stats.textureMB ?? 0)} MB textures), motion {mb(r.stats.motion.bytes)} + {r.stats.motion.inflight} loading
            </div>
          )}
          {r.perf?.device && (
            <div className="break-words text-slate-400">
              {deviceLine(r.perf.device)}
              {r.perf.frames ? ` · ${r.perf.frames.fps} fps` : ""}
            </div>
          )}
          {r.actions.length > 0 && <div className="text-slate-400">last: {r.actions.slice(-4).join(", ")}</div>}
        </div>
      ))}
      <div className="mt-1.5 flex gap-1.5 font-sans">
        {/* the report stays on this device until the user pastes it somewhere */}
        <button onClick={copy} className="rounded bg-slate-800 px-2 py-0.5 text-slate-300 hover:bg-slate-700">
          {copied ? "Copied" : "Copy report"}
        </button>
        {reports.length > 0 && (
          <button
            onClick={() => {
              clearCrashReports();
              setReports([]);
            }}
            className="rounded bg-slate-800 px-2 py-0.5 text-slate-300 hover:bg-slate-700"
          >
            Clear crashes
          </button>
        )}
      </div>
      {shown && (
        <textarea
          readOnly
          value={shown}
          onFocus={(e) => e.currentTarget.select()}
          className="mt-1.5 h-32 w-full rounded bg-slate-900 p-1 text-[10px] text-slate-300"
          aria-label="Report (select and copy)"
        />
      )}
    </div>
  );
}

interface AutoStep {
  /** Date.now() */
  at: number;
  from: string;
  to: string;
  /** The frame numbers that made it step ("18 fps; frame 55 ms, viewer work 3 ms"). */
  why: string;
}

interface DiagSample {
  /** performance.now() */
  at: number;
  /** JS heap in MB, where the browser exposes it (Chrome); null on Safari. */
  heapMB: number | null;
  /** Motion, lip and sub-bone chunks held (MB). */
  dataMB: number;
  downloads: number;
  costumes: number;
  /** Estimated GPU texture memory of the loaded costumes (MB): the number that matters on phones. */
  textureMB: number;
  textures: number;
  /** Frames actually drawn per second (render on demand: 0 while nothing changes). */
  fps: number;
}

/** A checkbox row in the View panel, with its title as touch-screen help. */

/** YouTube's CC button: "CC" in an outlined box, a red bar under it while subtitles are on. */
function CcIcon({ on }: { on: boolean }) {
  return (
    <svg width="26" height="24" viewBox="0 0 26 24" aria-hidden="true">
      <rect x="2" y="4" width="22" height="14" rx="2.5" fill="none" stroke="currentColor" strokeWidth="2" />
      <text x="13" y="14.8" textAnchor="middle" fontFamily="system-ui, sans-serif" fontWeight="700" fontSize="8.5" fill="currentColor">
        CC
      </text>
      {on && <rect x="6" y="21" width="14" height="2.5" rx="1" fill="#ef4444" />}
    </svg>
  );
}

/** The Members panel's help: each row button's icon beside what it does (touch gestures: Help shows on touch only). */
function MemberButtonsHelp() {
  const rows: [ReactNode, string][] = [
    [<Users size={14} />, "Replace her with another member (her motion on their body)"],
    [<Shirt size={14} />, "Her costume or head & hair, and whose motion she dances"],
    [<Eye size={14} />, "Show or hide her"],
    [<span className="text-xs font-medium">S</span>, "Solo: hide everyone else"],
    [<Crosshair size={14} />, "Follow her with the camera"],
    [<Video size={14} />, "Fan cam: the game's idol camera on her. Drag to turn it, pinch to zoom, drag with two fingers to slide it"],
  ];
  return (
    <span className="grid grid-cols-[1.25rem_1fr] items-start gap-x-2 gap-y-1.5">
      {rows.map(([icon, what]) => (
        <Fragment key={what}>
          <span className="flex h-[1.1rem] items-center justify-center text-slate-300">{icon}</span>
          <span>{what}</span>
        </Fragment>
      ))}
    </span>
  );
}


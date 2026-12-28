import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  ArrowLeft,
  BookOpen,
  Bookmark as BookmarkIcon,
  BookmarkCheck,
  Camera,
  Captions,
  CaptionsOff,
  ChevronLeft,
  ChevronRight,
  Columns,
  ExternalLink,
  Info,
  Languages,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  Gauge,
  Play,
  RotateCcw,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  User,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  PreloadProgress,
  prewarmEpisodeCast,
  StageCanvas,
  openingSeconds,
  StageLoadProgress,
  startTieredEpisodePreloader,
  type LineStart,
  type StoryStageDiagnostics,
} from "./components/StageCanvas";
import { StoryDiagnostics } from "./components/StoryDiagnostics";
import { JapaneseLookupText } from "./components/JapaneseLookupText";
import { NovelPage } from "./components/NovelPage";
import { CreditsPanel } from "./components/CreditsPanel";
import { BookmarksPanel } from "./components/BookmarksPanel";
import { StorySelector } from "./components/StorySelector";
import { UpNextCard } from "./components/UpNext";
import { useMedia } from "./useMedia";
import { liveTarget, loadStoryIndex, loadStoryLives, nextItem, storyLivesComplete, targetAttrs, type StoryLive } from "./storyTimeline";
import type { StoryIndex } from "./types/storyIndex";
import { CastPanel, CastStrip } from "./components/CastStrip";
import { castParam, useCastState } from "./castSwapStore";
import { setParam } from "./live/wardrobe";
import { GameRange } from "./components/GameRange";
import { HEADER_OUTER_PX, useSiteNav } from "./home/HomeNav";
import { FOCUS, TAP_44, TAP_44_BARE } from "./components/readerFocus";
import { TAP_MIN_44 } from "./components/tapArea";
import { episodePartLabel, scriptIdFromSlug, slugForScriptId } from "./storySlug";
import { smartAdvance } from "./downloads/queue";
import { episodeDownloadItem, partDownloadItem } from "./components/EpisodeTimeline";
import { DownloadButton, type DownloadItem } from "./downloads/DownloadButton";
import { dataUrl, rewriteAssetUrls } from "./remoteAssets";
import { loadShown } from "./loadReport";
import { readLine } from "./readReport";
import { astcSupported } from "./engine/astcSupport";
import { ReloadLatestFilesButton } from "./components/ReloadLatestFilesButton";
import {
  Bookmark,
  LineRef,
  addBookmark,
  bookmarksByTurn,
  isMidPart,
  lastRead,
  recordProgress,
  removeBookmark,
  resolveLine,
  useReaderLibrary,
} from "./readerLibrary";

/** Story from the URL: `?story=103-ep1-part1`, or a legacy `?script=10300101` link. */
function scriptIdFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  const story = params.get("story");
  if (story) return scriptIdFromSlug(story);
  return params.get("script");
}

/** The part opened when there's no link and nothing to resume. */
const DEFAULT_SCRIPT_ID = "10300101";

/** Script-list filter value (in the speaker select) that shows only bookmarked lines. */
const BOOKMARKED_FILTER = "__bookmarked__";

/** Translation shown until the reader picks one: Riimuda where it exists (103 Ep9 onward), else
 *  Idol Story, else Hasu-KO, else (102期 Shades of Stars, no person's English) the credited machine translation. */
const DEFAULT_TRANSLATION_ORDER = ["en_riimuda", "en_idolst", "en_hasuko", "en_mt"];
import { AudioMixer } from "./AudioMixerSingleton";
import { noteTabPosition } from "./tabEnds";
import {
  CatalogData,
  DialogueTurn,
  EpisodeSummary,
  PrefetchMode,
  ReaderSettings,
  ScenarioData,
  StageResolution,
} from "./typesProxy";
import { isJapanese, liveName } from "./i18n/liveNames";
import { useStoryTerms } from "./i18n/storyTerms";

/** The reader's Download's item, the same array while the part is (App draws again all through playback). */
let readerItems: { ep: EpisodeSummary | undefined; items: DownloadItem[] } = { ep: undefined, items: [] };
function readerDownloadItems(ep: EpisodeSummary | undefined): DownloadItem[] {
  if (ep !== readerItems.ep) readerItems = { ep, items: ep ? [episodeDownloadItem(ep)] : [] };
  return readerItems.items;
}

// a line's voice that doesn't start (a stalled download) holds its stage this long at most
const LINE_START_TIMEOUT_MS = 2000;
/** Up next shows in a part's last this many lines. */
const UP_NEXT_LINES = 3;
// Auto mode with Read on waits on a part's last line for the story timeline's load this long at most (a stalled request)
const TIMELINE_WAIT_MS = 10_000;
// auto mode reading on into the next part of the same recording: the voice plays on into the line while its stage comes
// in for this long, then holds until it's ready (a cached line's gate settles well within it)
const VOICE_HOLD_MS = 150;
/** localStorage: the reader's Read on setting ("1" on). */
const READ_ON_KEY = "hasu-reader.read-on";

// the stage subtitles' languages, picked in the drawer, the full-screen settings and the panel under the progress bar
const SUBTITLE_LANGUAGE_OPTIONS = (
  <>
    <option value="both">English + 日本語</option>
    <option value="en">English</option>
    <option value="jp">日本語</option>
  </>
);

export default function App() {
  // the story's backgrounds and BGM titles in English (src/i18n/storyTerms.ts)
  const storyTerms = useStoryTerms();
  const [catalog, setCatalog] = useState<EpisodeSummary[]>([]);
  const library = useReaderLibrary();
  // Opened without a `?story=` link: go back to the part last left mid-way. With `?story=<slug>&resume=1` (a part in the
  // front page's Story tab left mid-way): that part at its saved line, found by its text like the rest (resolveLine).
  const [initialResume] = useState(() => {
    const linked = scriptIdFromUrl();
    if (!linked) return lastRead();
    const saved = library.progress[linked];
    return new URLSearchParams(window.location.search).get("resume") === "1" && isMidPart(saved) ? saved : null;
  });
  const [activeScriptId, setActiveScriptId] = useState<string>(
    () => scriptIdFromUrl() ?? initialResume?.scriptId ?? DEFAULT_SCRIPT_ID
  );
  // A line to open once its part has loaded (a bookmark, a saved position); wins over `?line=`.
  const pendingLineRef = useRef<LineRef | null>(initialResume);
  /** The part was just started from its first line: its opening plays (cleared once line 1 is applied). */
  const openingRequestRef = useRef(false);
  // a resumed part that fails to load (no longer in the reader) falls back to the first part
  const resumeFallbackRef = useRef(initialResume !== null);
  const [scenario, setScenario] = useState<ScenarioData | null>(null);
  const [currentTurnIndex, setCurrentTurnIndex] = useState<number>(() => {
    const params = new URLSearchParams(window.location.search);
    const ln = parseInt(params.get("line") || "1", 10);
    return Number.isNaN(ln) ? 0 : Math.max(0, ln - 1);
  });

  const [autoPlay, setAutoPlay] = useState(false);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [fakeFullscreen, setFakeFullscreen] = useState(false);
  const isFullscreen = nativeFullscreen || fakeFullscreen;
  const nav = useSiteNav("story", { enabled: !isFullscreen });
  // the front page's links into the reader: `?menu=1` (the Story card) opens it on its chapter
  // menu, as the game does; both it and `?resume=1` (Continue reading) resume the part left mid-way (initialResume)
  const [sidebarOpen, setSidebarOpen] = useState(() => new URLSearchParams(window.location.search).get("menu") === "1");
  useEffect(() => {
    // one-time requests: a reload or a copied link opens the line, not the menu again
    const url = new URL(window.location.href);
    if (!url.searchParams.has("menu") && !url.searchParams.has("resume")) return;
    url.searchParams.delete("menu");
    url.searchParams.delete("resume");
    window.history.replaceState({}, "", url.toString());
  }, []);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [perChannelOpen, setPerChannelOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // the stage's settings popover (its cog), over the picture in and out of full screen as Cleista's; settingsOpen is the
  // panel under the progress bar (the sliders button)
  const [stageSettingsOpen, setStageSettingsOpen] = useState(false);
  // the stage's top-right buttons, folded behind its menu button until it's tapped (Project SEKAI's story menu)
  const [stageMenuOpen, setStageMenuOpen] = useState(false);
  const stageSettingsRef = useRef<HTMLDivElement>(null);
  const [creditsOpen, setCreditsOpen] = useState(false);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const overlayOpenRef = useRef(false);
  overlayOpenRef.current = sidebarOpen || creditsOpen || bookmarksOpen;
  // Phones (below sm): the header has no room for the search pill beside its buttons, so a magnifier button opens it
  // across the whole row, and ✕ or Esc puts the buttons back.
  const [phoneSearchOpen, setPhoneSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  // The chapter drawer, the header popovers (volume, language) and the phone search are never open together.
  const toggleSidebar = () => {
    setSidebarOpen((v) => !v);
    setVolumeOpen(false);
    setLangMenuOpen(false);
    setPhoneSearchOpen(false);
  };
  const openPhoneSearch = () => {
    // rendered at once and focused inside the tap, so iOS counts it as the user's and brings up the keyboard
    flushSync(() => {
      setPhoneSearchOpen(true);
      setVolumeOpen(false);
      setLangMenuOpen(false);
      setSidebarOpen(false);
    });
    searchInputRef.current?.focus({ preventScroll: true });
  };
  /** `refocus`: from the keyboard, focus goes back to the magnifier (after a tap it's left alone, ringless). */
  const closePhoneSearch = (refocus: boolean) => {
    setPhoneSearchOpen(false);
    if (refocus) requestAnimationFrame(() => searchButtonRef.current?.focus({ preventScroll: true }));
  };
  const [searchQuery, setSearchQuery] = useState("");
  const [speakerFilter, setSpeakerFilter] = useState("ALL");
  const [twoColTranscript, setTwoColTranscript] = useState(true);
  const [twoColPageLayout, setTwoColPageLayout] = useState(false);
  const [tabHiddenPaused, setTabHiddenPaused] = useState(false);
  // Opened without a click (a shared link, a reload) on a site the browser won't let autoplay:
  // audio waits for a user gesture, so the first line is held behind a start button instead of
  // playing silently. Where autoplay is allowed it starts right away.
  const [awaitingStart, setAwaitingStart] = useState(() => AudioMixer.autoplayBlocked);
  const awaitingStartRef = useRef(awaitingStart);
  awaitingStartRef.current = awaitingStart;
  const [scenarioLoadingSlug, setScenarioLoadingSlug] = useState<string | null>(null);
  const [stageLoadProgress, setStageLoadProgress] = useState<StageLoadProgress | null>(null);
  const [firstTurnReady, setFirstTurnReady] = useState(false);
  const [visibleStatusPill, setVisibleStatusPill] = useState<{ text: string; asset?: string } | null>(null);

  // Audio volume & BGM mini-player UI state
  const [masterVol, setMasterVol] = useState(0.85);
  const [bgmVol, setBgmVol] = useState(0.45);
  const [seVol, setSeVol] = useState(0.65);
  const [voiceVol, setVoiceVol] = useState(1.0);
  const [muted, setMuted] = useState(false);
  const [bgmTime, setBgmTime] = useState<{ currentTime: number; duration: number }>({
    currentTime: 0,
    duration: 0,
  });
  const [bgmPlaying, setBgmPlaying] = useState(false);

  const [settings, setSettings] = useState<ReaderSettings>({
    primaryTranslationId: DEFAULT_TRANSLATION_ORDER[0],
    showSubtitles: true,
    subtitleLanguages: "both",
    subtitleLayout: "side-by-side",
    textSpeed: 3,
    enable3DStage: true,
    stageResolution: "auto",
    cameraMode: "adv",
    autoPlayDelaySec: 0.8,
    showFurigana: true,
    prefetchMode: "next5",
    pauseWhenHidden: true,
    removeRoundedCorners: false,
    showDebugInfo: false,
  });
  // The translation the reader chose (kept across episodes); without one, the default order
  // applies per episode, so a fallback on a part without Idol Story doesn't stick.
  const pickedTranslationRef = useRef<string | null>(null);
  const selectTranslation = (id: string) => {
    pickedTranslationRef.current = id;
    setSettings((s) => ({ ...s, primaryTranslationId: id }));
  };

  // Typewriter text reveal state
  const [revealedChars, setRevealedChars] = useState(9999);
  const [preloadProgress, setPreloadProgress] = useState<PreloadProgress>({
    loaded: 0,
    total: 0,
    tier: "idle",
  });
  const stageContainerRef = useRef<HTMLDivElement>(null);
  // the diagnostics panel (?debug=1, G, Performance & diagnostics in the settings) and the stage's counters
  /** The X-Ray-style cast strip over the stage (CastStrip.tsx), and its costume picker */
  const [castStripOpen, setCastStripOpen] = useState(false);
  const [castPickerOpen, setCastPickerOpen] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(() => new URLSearchParams(location.search).get("debug") === "1");
  const stageDiagnosticsRef = useRef<(() => StoryStageDiagnostics) | null>(null);
  const activeRowRef = useRef<HTMLDivElement>(null);
  const scriptListRef = useRef<HTMLDivElement>(null);

  // Playback state: a line is "finished" once its voice (or reading time) is done.
  const [lineFinished, setLineFinished] = useState(false);
  const lineStartRef = useRef(performance.now());
  const navKindRef = useRef<"advance" | "seek">("seek");
  const lastTurnNavKindRef = useRef<"advance" | "seek">("seek");
  const autoPlayRef = useRef(autoPlay);
  autoPlayRef.current = autoPlay;
  const autoJustEnabledRef = useRef(false);
  const pausedByHiddenTabRef = useRef(false);
  // A line whose stage gate settled while the tab was hidden starts when the tab comes back.
  const deferredLineStartRef = useRef<(() => void) | null>(null);
  const voiceHoldTimerRef = useRef(0);
  const runDeferredLineStart = () => {
    if (awaitingStartRef.current) return;
    const start = deferredLineStartRef.current;
    deferredLineStartRef.current = null;
    start?.();
  };
  const hiddenPausedAtRef = useRef<number | null>(null);

  // The first click or key anywhere releases the start hold (the AudioMixer has already created
  // its AudioContext on that gesture's pointerdown/keydown). Released when the gesture ends, so
  // the gesture itself isn't also taken as "advance": the start button is still there to take the
  // click instead of the stage behind it, and the Space/ArrowRight keydown has already been
  // ignored by the hold. Also released if the AudioContext starts running before any gesture
  // (the browser allowed autoplay after all).
  useEffect(() => {
    if (!awaitingStart) return;
    const release = () => {
      awaitingStartRef.current = false;
      setAwaitingStart(false);
      runDeferredLineStart();
    };
    const unsubscribe = AudioMixer.onAudioStarted(() => {
      if (!(navigator.userActivation?.hasBeenActive ?? true)) release();
    });
    // Keys that don't count as a user gesture (Escape) can't unlock audio, so they don't release.
    // Neither do gestures that open, use or close the chapter drawer or the credits: line 1
    // shouldn't start behind them (picking a part starts that part instead). Whether the gesture
    // opened one is only known once its handlers have run, hence the timeout.
    const timers: number[] = [];
    const onGesture = () => {
      if (overlayOpenRef.current) return;
      timers.push(
        window.setTimeout(() => {
          if (!overlayOpenRef.current && (navigator.userActivation?.hasBeenActive ?? true)) release();
        })
      );
    };
    window.addEventListener("click", onGesture, { capture: true });
    window.addEventListener("keyup", onGesture, { capture: true });
    if (!AudioMixer.autoplayBlocked) release();
    return () => {
      unsubscribe();
      timers.forEach((t) => window.clearTimeout(t));
      window.removeEventListener("click", onGesture, { capture: true });
      window.removeEventListener("keyup", onGesture, { capture: true });
    };
  }, [awaitingStart]);
  const readingTimerRef = useRef<{
    id: number | null;
    remainingMs: number;
    armedAt: number | null;
    active: boolean;
  }>({ id: null, remainingMs: 0, armedAt: null, active: false });

  // Load episode catalog
  useEffect(() => {
    fetch(dataUrl("catalog.json"))
      .then((r) => r.json())
      .then((raw: CatalogData) => {
        const d = rewriteAssetUrls(raw);
        setCatalog(d.episodes || []);
      })
      .catch((e) => console.error("Failed to load catalog.json:", e));
  }, []);

  // Load selected scenario JSON
  useEffect(() => {
    let cancelled = false;
    const slug = slugForScriptId(activeScriptId);
    // A pending line, and the resume fallback, only apply to the part they were set for.
    if (pendingLineRef.current?.scriptId !== activeScriptId) pendingLineRef.current = null;
    if (initialResume?.scriptId !== activeScriptId) resumeFallbackRef.current = false;
    AudioMixer.stopAll();
    setAutoPlay(false);
    setFirstTurnReady(false);
    setScenarioLoadingSlug(slug);
    fetch(dataUrl(`scenarios/${slug}.json`))
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((raw: ScenarioData) => {
        if (cancelled) return;
        const data = rewriteAssetUrls(raw); // point /assets/* at GCS when configured
        setScenario(data);
        // the part's reverbs, made now rather than at its first snapshot command
        const snapshots = new Set<string>();
        for (const t of data.turns) {
          if (t.stateBefore.audio.busSnapshot) snapshots.add(t.stateBefore.audio.busSnapshot);
          for (const e of t.intraEvents) if (e.type === "bus_snapshot" && e.snapshot) snapshots.add(e.snapshot);
        }
        AudioMixer.prepareBusSnapshots(snapshots);
        setScenarioLoadingSlug(null);
        const availableIds = data.translationSources.map((s) => s.id);
        const picked = pickedTranslationRef.current;
        const translationId =
          (picked && availableIds.includes(picked) ? picked : undefined) ??
          DEFAULT_TRANSLATION_ORDER.find((id) => availableIds.includes(id)) ??
          availableIds[0] ??
          DEFAULT_TRANSLATION_ORDER[0];
        setSettings((prev) => ({ ...prev, primaryTranslationId: translationId }));
        resumeFallbackRef.current = false;
        const pending = pendingLineRef.current;
        const params = new URLSearchParams(window.location.search);
        const paramLine = parseInt(params.get("line") || "1", 10);
        let start = 0;
        if (pending?.scriptId === data.scriptId) {
          pendingLineRef.current = null;
          start = resolveLine(pending, data.turns);
        } else if (scriptIdFromUrl() === data.scriptId && !Number.isNaN(paramLine)) {
          start = Math.min(data.turns.length - 1, Math.max(0, paramLine - 1));
        }
        // starting the part (its first line, a ?line=1 link included) plays its opening, as the game does
        openingRequestRef.current = start === 0;
        setCurrentTurnIndex(start);
      })
      .catch((e) => {
        if (cancelled) return;
        if (resumeFallbackRef.current && activeScriptId !== DEFAULT_SCRIPT_ID) {
          resumeFallbackRef.current = false;
          pendingLineRef.current = null;
          setActiveScriptId(DEFAULT_SCRIPT_ID);
          return;
        }
        // Lift the loading cover so the previous part stays readable.
        setScenarioLoadingSlug(null);
        setFirstTurnReady(true);
        console.error("Failed to load scenario:", e);
      });
    return () => {
      cancelled = true;
    };
  }, [activeScriptId]);

  const currentTurn: DialogueTurn | null = useMemo(() => {
    if (!scenario || scenario.turns.length === 0) return null;
    const idx = Math.min(Math.max(0, currentTurnIndex), scenario.turns.length - 1);
    return scenario.turns[idx];
  }, [scenario, currentTurnIndex]);

  // Keep URL query params (`?story=103-ep1-part1&line=...&cast=...`) synced, so a copied link shows the same cast
  const castState = useCastState();
  useEffect(() => {
    if (!scenario || !currentTurn) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("script"); // legacy numeric id links are rewritten to the slug
    url.searchParams.set("story", scenario.slug ?? slugForScriptId(scenario.scriptId));
    url.searchParams.set("line", String(currentTurn.lineNumber));
    window.history.replaceState({}, "", url.toString());
    setParam("cast", castParam(castState)); // (kept readable)
  }, [scenario, currentTurn, castState]);

  // how far each part opened gets read (src/readReport.ts)
  useEffect(() => {
    if (scenario && currentTurn && !scenarioLoadingSlug) {
      const slug = scenario.slug ?? slugForScriptId(scenario.scriptId);
      readLine(slug, scenario.turns.length, currentTurn.index + 1);
      noteTabPosition(slug, currentTurn.lineNumber); // (where a tab Safari kills was: src/tabEnds.ts)
    }
  }, [scenario, currentTurn, scenarioLoadingSlug]);

  // Remember the line reached in each part (src/readerLibrary.ts), for "continue reading".
  useEffect(() => {
    if (!scenario || !currentTurn || scenarioLoadingSlug) return;
    const save = () => recordProgress(scenario.scriptId, currentTurn, scenario.turns.length);
    const id = window.setTimeout(save, 400);
    // leaving the page (Home, another site) before the timer: save now
    window.addEventListener("pagehide", save);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("pagehide", save);
    };
  }, [scenario, currentTurn, scenarioLoadingSlug]);

  // This part's bookmarks, keyed by turn index
  const turnBookmarks = useMemo(
    () => (scenario ? bookmarksByTurn(library, scenario.scriptId, scenario.turns) : new Map<number, Bookmark[]>()),
    [library, scenario]
  );
  const toggleBookmark = useCallback(
    (turn: DialogueTurn) => {
      if (!scenario) return;
      const existing = turnBookmarks.get(turn.index);
      if (existing) {
        existing.forEach((b) => removeBookmark(b.id));
        return;
      }
      const tl = turn.translations[settings.primaryTranslationId] || Object.values(turn.translations)[0];
      addBookmark(scenario.scriptId, turn, tl?.text ?? "");
    },
    [scenario, turnBookmarks, settings.primaryTranslationId]
  );

  // Sync audio mixer volumes
  useEffect(() => {
    AudioMixer.masterVolume = masterVol;
    AudioMixer.bgmVolume = bgmVol;
    AudioMixer.seVolume = seVol;
    AudioMixer.voiceVolume = voiceVol;
    AudioMixer.muted = muted;
    AudioMixer.applyVolumes();
  }, [masterVol, bgmVol, seVol, voiceVol, muted]);

  // Poll BGM time/play state for the Cleista Volume popover mini-player
  useEffect(() => {
    const id = window.setInterval(() => {
      setBgmTime(AudioMixer.getBgmTime());
      setBgmPlaying(AudioMixer.isBgmPlaying());
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  // Cleista "Pause when tab hidden" behavior: pauses voice, BGM, SEs, auto-advance,
  // typewriter, unvoiced reading timer, and the 3D stage clock / intra-line timers.
  useEffect(() => {
    if (!settings.pauseWhenHidden) {
      if (hiddenPausedAtRef.current !== null) {
        const pausedMs = Math.max(0, performance.now() - hiddenPausedAtRef.current);
        hiddenPausedAtRef.current = null;
        lineStartRef.current += pausedMs;
      }
      setTabHiddenPaused(false);
      runDeferredLineStart();
      return;
    }
    const onVisChange = () => {
      if (document.hidden) {
        if (hiddenPausedAtRef.current === null) {
          hiddenPausedAtRef.current = performance.now();
        }
        setTabHiddenPaused(true);
        AudioMixer.pauseForHiddenTab();
        if (autoPlayRef.current) {
          pausedByHiddenTabRef.current = true;
          setAutoPlay(false);
        }
      } else {
        if (hiddenPausedAtRef.current !== null) {
          const pausedMs = Math.max(0, performance.now() - hiddenPausedAtRef.current);
          hiddenPausedAtRef.current = null;
          lineStartRef.current += pausedMs;
        }
        setTabHiddenPaused(false);
        AudioMixer.resumeFromHiddenTab();
        runDeferredLineStart();
        if (pausedByHiddenTabRef.current) {
          pausedByHiddenTabRef.current = false;
          setAutoPlay(true);
        }
      }
    };
    document.addEventListener("visibilitychange", onVisChange);
    return () => document.removeEventListener("visibilitychange", onVisChange);
  }, [settings.pauseWhenHidden]);

  const activeTranslation = useMemo(() => {
    if (!currentTurn) return { speaker: "", text: "" };
    return (
      currentTurn.translations[settings.primaryTranslationId] ||
      Object.values(currentTurn.translations)[0] || {
        speaker: currentTurn.speakerEn,
        text: "(Translation unavailable for this line)",
      }
    );
  }, [currentTurn, settings.primaryTranslationId]);

  // the line has typed out once the languages on show have (a novel line's Japanese is on its page, always shown)
  const targetCharCount = useMemo(() => {
    if (!currentTurn) return 0;
    const novel = currentTurn.type === "novel";
    return Math.max(
      settings.subtitleLanguages !== "jp" ? activeTranslation.text.length : 0,
      settings.subtitleLanguages !== "en" || novel ? currentTurn.textJp.length : 0
    );
  }, [currentTurn, activeTranslation, settings.subtitleLanguages]);

  const isTypewriterDone = revealedChars >= targetCharCount;

  /** Jump to a line (transcript click, scrubber): cuts any one-shot sound effects. */
  const goToTurn = useCallback(
    (index: number) => {
      if (!scenario) return;
      navKindRef.current = "seek";
      setCurrentTurnIndex(Math.min(Math.max(0, index), scenario.turns.length - 1));
    },
    [scenario]
  );

  /** Open a stored line (bookmark, continue reading), loading its part first if needed. */
  const openLine = (ref: LineRef) => {
    setBookmarksOpen(false);
    setSidebarOpen(false);
    // Picking it is the gesture that starts it, as in the story selector.
    const wasAwaiting = awaitingStartRef.current;
    if (wasAwaiting) {
      awaitingStartRef.current = false;
      setAwaitingStart(false);
    }
    if (scenario && scenario.scriptId === ref.scriptId && !scenarioLoadingSlug) {
      const index = resolveLine(ref, scenario.turns);
      if (index === currentTurnIndex) {
        if (wasAwaiting) runDeferredLineStart();
        return;
      }
      deferredLineStartRef.current = null;
      goToTurn(index);
    } else {
      deferredLineStartRef.current = null;
      pendingLineRef.current = ref;
      setActiveScriptId(ref.scriptId);
    }
  };

  // The current line's stage (background, cast, motions, props) has loaded: until then advancing,
  // voice, typewriter, and timed events are held (matching Cleista's warmStepAssets -> runBeat).
  // (The turn object, not its index: line 0 of a newly picked episode must not count as ready.)
  const [stageReadyTurn, setStageReadyTurn] = useState<DialogueTurn | null>(null);
  // A part started from its beginning plays its opening (turn 0's preEvents: fades, establishing shots, walk-ons)
  // before line 1, as the game does; a jump to a line, Prev and the slider open lines at their message (SkipLine).
  // While it plays the stage counts as loaded (the cover lifts, Next skips it) but line 1 hasn't started. A line
  // after a novel text plays its lead-in the same way when it's reached in order (the commands after the game's tap:
  // the page cleared, fades, a new picture), from the stage on screen.
  const [openingPlaying, setOpeningPlaying] = useState(false);
  // A movie ([動画表示]) is up: no text shows over it (in the game no message can start while it plays, and the line
  // before's was emptied by its voice's end, which the reader doesn't copy otherwise: this hides it; the movie itself is
  // under the message window, docs/story-reader.md)
  const [movieShown, setMovieShown] = useState(false);
  const openingSkipRef = useRef<(() => void) | null>(null);
  // A part's closing (its last novel text's postEvents: the page cleared, the BGM stopped, the fade to black), which the
  // game runs after that text's tap: Next on the last line plays it (StageCanvas sets closingRef once the line starts,
  // and says when it has played it)
  const closingRef = useRef<(() => void) | null>(null);
  const [closingPlayed, setClosingPlayed] = useState(false);
  // the line whose voice (or reading timer) has started, which tells the stage to start its motions and timed events
  const lineStartSignalRef = useRef<LineStart>({ turn: null, onStart: null });
  // the line came on by auto mode, not a tap (the stage seeks a cut-short line's motions only on a tap, as the game's)
  const autoAdvanceRef = useRef(false);
  const storyFadeRef = useRef<HTMLDivElement>(null);
  const stageReady = !settings.enable3DStage || (currentTurn !== null && stageReadyTurn === currentTurn);
  // the last line's closing is still to play (the 3D stage plays it)
  const closingAhead = settings.enable3DStage && Boolean(currentTurn?.postEvents?.length) && !closingPlayed;
  // Tiered Priority Preloader driven by compile-time scenario.assetManifest:
  // Tier 1: Episode cast costumes (.glb + toon shaders + expressions), 2D backgrounds (.webp), 3D props (.glb)
  // Tier 2: Immediate sliding lookahead window (N..N+8) for 3D motion clips (mot_*.glb), voices, BGM & SE
  // Tier 3: Low-priority full-episode drain ordered from currentTurnIndex forward
  // While the line's stage loads, only its own sound comes along; new preloads wait until the stage is in, its opening
  // playing or the line started (#196).
  const stageIn = stageReady || openingPlaying;
  useEffect(() => {
    if (!scenario) return;
    return startTieredEpisodePreloader(
      scenario,
      currentTurnIndex,
      settings.prefetchMode,
      settings.enable3DStage,
      setPreloadProgress,
      (url) => AudioMixer.prefetchBgm(url),
      !stageIn,
      (url, buffered) => AudioMixer.prefetchClip(url, buffered)
    );
  }, [scenario, currentTurnIndex, settings.prefetchMode, settings.enable3DStage, stageIn]);
  const playOpening =
    settings.enable3DStage &&
    currentTurn !== null &&
    (currentTurn.index === 0 ? openingRequestRef.current : navKindRef.current === "advance") &&
    openingSeconds(currentTurn) > 0;
  const playOpeningRef = useRef(playOpening);
  playOpeningRef.current = playOpening;

  useEffect(() => {
    if (stageReady && currentTurn) {
      setFirstTurnReady(true);
    }
  }, [stageReady, currentTurn]);

  // the first line is on screen: this visit's load time (src/loadReport.ts; once per page load)
  useEffect(() => {
    if (firstTurnReady && scenario && !scenarioLoadingSlug) {
      loadShown({ id: scenario.slug ?? slugForScriptId(scenario.scriptId), astc: settings.enable3DStage ? astcSupported() : undefined });
    }
  }, [firstTurnReady, scenario, scenarioLoadingSlug, settings.enable3DStage]);

  // Cleista top-center loading status pill (#stageJpLoading) with 80ms show grace & 200ms hide debounce
  // (the asset's name apart, as the pill shortens it first)
  const rawStatusText = useMemo(() => {
    if (scenarioLoadingSlug) {
      return { text: `Loading ${scenarioLoadingSlug}…` };
    }
    if (!stageReady && !openingPlaying && currentTurn && scenario) {
      if (stageLoadProgress && stageLoadProgress.total > 0) {
        return { text: `Loading line ${stageLoadProgress.done}/${stageLoadProgress.total}`, asset: `${stageLoadProgress.assetName}…` };
      }
      return { text: `Loading line ${currentTurn.lineNumber}/${scenario.totalTurns}…` };
    }
    return null;
  }, [scenarioLoadingSlug, stageReady, openingPlaying, currentTurn, scenario, stageLoadProgress]);

  useEffect(() => {
    if (rawStatusText) {
      if (visibleStatusPill !== null) {
        setVisibleStatusPill(rawStatusText);
        return;
      }
      const timer = window.setTimeout(() => {
        setVisibleStatusPill(rawStatusText);
      }, 80);
      return () => window.clearTimeout(timer);
    } else if (visibleStatusPill !== null) {
      const timer = window.setTimeout(() => {
        setVisibleStatusPill(null);
      }, 200);
      return () => window.clearTimeout(timer);
    }
  }, [rawStatusText, visibleStatusPill]);

  // "Read on" (Cleista's "Automatically load the next episode", off by default there too): past a part's last line, the
  // next part of the story's timeline opens in place (the next chapter's first part after a chapter's last). A Fes×LIVE
  // next stops it: the reader stays, with Up next offering the live and "Or read on" (Cleista goes back to its episode list
  // at an event's end rather than open its After Show live). Hiding Up next with its X stops it for that part too, and so
  // does a timeline it can't be sure of (the lives didn't load, or a live passed over may have a YouTube link it lacks).
  // Remembered in this browser (the reader's other settings last the visit). `continueAtEndRef` is set each render below,
  // where the timeline is known; it says whether it moved on
  const [readOn, setReadOn] = useState(() => {
    try {
      return localStorage.getItem(READ_ON_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggleReadOn = (on: boolean) => {
    setReadOn(on);
    try {
      localStorage.setItem(READ_ON_KEY, on ? "1" : "0");
    } catch {
      // storage blocked: for this visit
    }
  };
  const continueAtEndRef = useRef<() => boolean>(() => false);
  // whether Read on would move on from this part's last line (for Auto mode and the Next button)
  const readOnWouldContinueRef = useRef(false);
  // the part already left by Read on (a second tap or Auto's next tick while the next part loads mustn't skip another)
  const continuedFromRef = useRef<string | null>(null);
  // the part Read on opened with Auto mode on: Auto comes back on there once its first line is up (Cleista keeps it);
  // any other part on screen (picked by hand, or the load failed) drops it
  const resumeAutoForRef = useRef<string | null>(null);

  /** Step to the next line immediately (Next button, auto mode); past the last line, Read on. */
  const handleNext = useCallback(() => {
    if (openingPlaying) {
      openingSkipRef.current?.();
      return;
    }
    if (!scenario || !stageReady) return;
    if (currentTurnIndex < scenario.turns.length - 1) {
      navKindRef.current = "advance";
      setCurrentTurnIndex((i) => Math.min(i + 1, scenario.turns.length - 1));
    } else if (closingAhead) {
      // the part's closing first (its last novel text's postEvents, as the game runs them after that text's tap); then
      // Read on, on the next tap
      closingRef.current?.();
      if (!readOnWouldContinueRef.current) setAutoPlay(false);
    } else if (!continueAtEndRef.current()) {
      setAutoPlay(false);
    }
  }, [scenario, currentTurnIndex, stageReady, openingPlaying, closingAhead]);

  // "Up next" (src/components/UpNext.tsx): in a part's last UP_NEXT_LINES lines, what follows it in the story's timeline
  // (src/storyTimeline.ts: the next part, the next chapter, or a Fes×LIVE streamed in between), as the live viewer and the
  // MV player offer what follows in their last seconds. The reader steps by lines, not a clock: three lines are about the
  // live viewer's 20 s. The script's foot offers the same. The timeline's files (story_index, the chapter menu's too,
  // story_lives, live_index and live_youtube) load once the first part's first line is up, so they don't hold up its
  // download on a slow phone; after a failure they're tried again with the next part and once the end is near, as the
  // chapter menu tries again when it reopens
  // (`complete`: the lives were joined with their YouTube links, as these lives were, not as a later load's were)
  const [timelineData, setTimelineData] = useState<{ index: StoryIndex; lives: StoryLive[] | null; complete: boolean } | null>(null);
  const scenarioScriptId = scenario?.scriptId ?? null;
  const nearEnd = !!scenario && currentTurnIndex >= scenario.turns.length - UP_NEXT_LINES;
  const timelineComplete = !!timelineData?.lives && timelineData.complete;
  // the part whose latest load of the timeline has finished, loaded or not, or run past TIMELINE_WAIT_MS (Auto mode's Read
  // on waits for it on the last line)
  const [timelineSettledFor, setTimelineSettledFor] = useState<string | null>(null);
  useEffect(() => {
    if (!scenarioScriptId || !firstTurnReady || timelineComplete) return;
    let live = true;
    setTimelineSettledFor(null);
    const settle = () => live && setTimelineSettledFor(scenarioScriptId);
    const slow = window.setTimeout(settle, TIMELINE_WAIT_MS);
    Promise.all([loadStoryIndex(), loadStoryLives().catch(() => null)])
      .then(
        ([index, lives]) => live && setTimelineData({ index, lives, complete: storyLivesComplete() }),
        (e) => console.warn("Up next:", e)
      )
      .finally(settle);
    return () => {
      live = false;
      window.clearTimeout(slow);
    };
  }, [scenarioScriptId, firstTurnReady, nearEnd, timelineComplete]);
  // what the reader opens is its catalog: a part the index lists but the catalog lacks isn't offered
  const catalogIds = useMemo(() => new Set(catalog.map((e) => e.scriptId)), [catalog]);
  const upNextFound = useMemo(
    () =>
      timelineData && scenarioScriptId && catalogIds.size
        ? nextItem(timelineData.index, timelineData.lives, scenarioScriptId, (id) => catalogIds.has(id))
        : null,
    [timelineData, scenarioScriptId, catalogIds]
  );
  const upNext = upNextFound?.item ?? null;
  // Read on goes only by a timeline that knows every live up to the next part: the lives loaded, and without their YouTube
  // links no live passed over (it may have one)
  const timelineSure = !!timelineData?.lives && (timelineComplete || !upNextFound?.passed.length);
  // Auto mode with Read on, on a part's last line, while this part's load of a timeline it can't go by is under way (only
  // there and then: a reload's coming and going mustn't restart another wait)
  const readOnHoldsLastLine =
    readOn &&
    !timelineSure &&
    timelineSettledFor !== scenarioScriptId &&
    !closingAhead &&
    !!scenario &&
    currentTurnIndex >= scenario.turns.length - 1;
  // Smart Downloads (src/downloads/queue.ts): a downloaded part read to its last line makes way for the next part. Read
  // to it here, from an earlier line (not opened there: a reload, a shared link), and once the timeline and the catalog
  // are in, so "no next part" means there's none
  const atLastLine = !!scenario && !!currentTurn && currentTurn.lineNumber >= scenario.turns.length;
  const smartDone = useRef<string | null>(null);
  const readFrom = useRef<{ slug: string; line: number } | null>(null);
  useEffect(() => {
    if (!scenario || !currentTurn) return;
    const slug = scenario.slug ?? slugForScriptId(scenario.scriptId);
    if (readFrom.current?.slug !== slug) readFrom.current = { slug, line: currentTurn.lineNumber };
    else readFrom.current.line = Math.min(readFrom.current.line, currentTurn.lineNumber);
  }, [scenario, currentTurn]);
  useEffect(() => {
    if (!atLastLine || !scenario || !timelineData || !catalogIds.size) return;
    const slug = scenario.slug ?? slugForScriptId(scenario.scriptId);
    if (smartDone.current === slug || readFrom.current?.slug !== slug || readFrom.current.line >= scenario.turns.length) return;
    smartDone.current = slug;
    const next = upNextFound?.part ? partDownloadItem(upNextFound.part.series, upNextFound.part.part) : null;
    void smartAdvance(slug, next && { key: next.key, title: next.title, meta: { thumb: next.thumb, group: next.group } }).catch((e) =>
      console.warn("[downloads] Smart Downloads:", e)
    );
  }, [atLastLine, scenario, timelineData, catalogIds, upNextFound]);
  const currentSeriesId = useMemo(
    () => timelineData?.index.series.find((s) => s.parts.some((p) => p.scriptId === scenarioScriptId))?.id ?? null,
    [timelineData, scenarioScriptId]
  );
  // the part whose Up next was hidden with its X (it comes back in the next part, and in this one when it's opened again)
  const [upNextHiddenFor, setUpNextHiddenFor] = useState<string | null>(null);
  useEffect(() => setUpNextHiddenFor(null), [scenarioScriptId]);
  // a short stage (a phone either way up) outside full screen: Up next as one compact row (a hook: up here with the
  // others, above the reader's early return for a part still loading)
  const shortStage = useMedia("(max-width: 639px), (max-height: 500px)");
  // Read on: a part read again to its end may read on again; Auto mode back on in the part it opened, once its first
  // line is up (after the part's opening)
  useEffect(() => {
    continuedFromRef.current = null;
  }, [scenarioScriptId]);
  useEffect(() => {
    if (resumeAutoForRef.current && resumeAutoForRef.current !== activeScriptId) resumeAutoForRef.current = null;
    if (!resumeAutoForRef.current || resumeAutoForRef.current !== scenarioScriptId || scenarioScriptId !== activeScriptId) return;
    if (!firstTurnReady || openingPlaying) return;
    // the first line can be ready a moment before the part's opening reports that it started: Auto waits until the
    // stage has stayed opening-free for a beat (an opening starting meanwhile cancels this, and it waits for its end)
    const t = window.setTimeout(() => {
      resumeAutoForRef.current = null;
      setAutoPlay(true);
    }, 700);
    return () => window.clearTimeout(t);
  }, [firstTurnReady, openingPlaying, scenarioScriptId, activeScriptId]);

  const toggleSubtitles = useCallback(() => {
    setSettings((s) => ({ ...s, showSubtitles: !s.showSubtitles }));
  }, []);

  /**
   * Two-stage advance (clicking the stage canvas or pressing Space/ArrowRight):
   * Blocked while the current line's stage gate is pending (matching Cleista's navigation.js).
   * 1st click while typewriter is still typing -> completes the current line immediately.
   * Click when text is already complete -> advances to the next line.
   */
  const handleStageOrKeyAdvance = useCallback(() => {
    // (awaitingStart: the click or key that releases the start hold doesn't also skip the text)
    if (openingPlaying && !awaitingStart) {
      openingSkipRef.current?.();
      return;
    }
    if (!stageReady || !firstTurnReady || awaitingStart) return;
    if ((settings.showSubtitles || currentTurn?.novel) && !isTypewriterDone) {
      setRevealedChars(9999);
      return;
    }
    handleNext();
  }, [isTypewriterDone, handleNext, stageReady, firstTurnReady, awaitingStart, settings.showSubtitles, openingPlaying, currentTurn]);

  const handlePrev = useCallback(() => {
    if (currentTurnIndex > 0) {
      navKindRef.current = "seek";
      setCurrentTurnIndex((i) => Math.max(0, i - 1));
    }
  }, [currentTurnIndex]);

  const sharesVoiceWithNext = useCallback(
    (turn: DialogueTurn | null) => {
      if (!scenario || !turn?.voiceId || turn.voiceEndSec === null) return false;
      const next = scenario.turns[turn.index + 1];
      return Boolean(next && next.voiceId === turn.voiceId);
    },
    [scenario]
  );

  // An unvoiced line whose voice is a [ボイス再生] with its message: Replay plays that
  const lineScriptVoice = useMemo(
    () => currentTurn?.intraEvents.find((e) => e.type === "voice_play" && e.turnOffsetSec === 0 && e.voiceUrl) ?? null,
    [currentTurn]
  );

  /** The line's BGM and ambience beds, as its snapshot has them. */
  const syncTurnAudio = useCallback((turn: DialogueTurn, kind: string, prev?: DialogueTurn) => {
    const snap = turn.stateBefore;
    // reading on, a volume fade still running from the line before runs on; a jump lands on the line's levels
    const readingOn = kind === "advance";
    // (reading in order, a [BGM停止] with the line's message fades the music out with it, scheduled at offset 0)
    const openingStop =
      readingOn && !snap.audio.bgmUrl && turn.intraEvents.some((e) => e.turnOffsetSec === 0 && e.type === "bgm_stop");
    // a stop the line before hadn't reached when it was left: the game's tap still runs it (BgmStopCommand fades out
    // whether skipped or not), so it fades now (and runs on if it had started)
    const passedStop =
      readingOn && !snap.audio.bgmUrl ? [...(prev?.intraEvents ?? [])].reverse().find((e) => e.type === "bgm_stop") : undefined;
    if (passedStop) AudioMixer.stopBgm(Number(passedStop.fadeSec || 0));
    else if (!openingStop) {
      AudioMixer.syncBgm(
        snap.audio.bgmUrl,
        snap.audio.bgmVolume,
        snap.audio.bgmLoop ?? null,
        snap.audio.bgmFallbackUrl ?? null,
        readingOn
      );
    }
    // Reading in order, beds the line's opening starts or stops are left to those SE commands
    // (scheduled at offset 0), which carry the script's fade times.
    const openingBeds =
      readingOn
        ? new Set(
            turn.intraEvents
              .filter((e) => e.turnOffsetSec === 0 && (e.type === "se_stop" || (e.type === "se_play" && e.loop)))
              .map((e) => String(e.seId))
          )
        : undefined;
    AudioMixer.syncAmbience(snap.audio.ambience ?? [], undefined, openingBeds, readingOn);
    // Reading in order, a snapshot command of the line's opening switches with its message (scheduled at offset 0);
    // a jump lands on the line's snapshot without the reverb the line before left ringing.
    const openingSnapshot = readingOn && turn.intraEvents.some((e) => e.turnOffsetSec === 0 && e.type === "bus_snapshot");
    if (!openingSnapshot) AudioMixer.setBusSnapshot(snap.audio.busSnapshot ?? null, !readingOn);
  }, []);

  // Immediate turn change setup: sync BGM/ambience and stop previous voice / one-shot SEs.
  // Voice playback and reading timers are held until stageReady fires (matching Cleista's runBeat).
  useEffect(() => {
    if (!currentTurn) return;
    const kind = navKindRef.current;
    lastTurnNavKindRef.current = kind;
    navKindRef.current = "seek";
    autoAdvanceRef.current = false; // (StageCanvas, a child, read it in its own turn effect, which runs first)
    setLineFinished(false);
    if (readingTimerRef.current.id !== null) {
      window.clearTimeout(readingTimerRef.current.id);
      readingTimerRef.current.id = null;
    }
    readingTimerRef.current.active = false;

    window.clearTimeout(voiceHoldTimerRef.current);
    if (kind === "seek") {
      AudioMixer.stopOneShotSes();
      AudioMixer.stopVoice();
      AudioMixer.stopScriptVoice();
    } else if (!sharesVoiceWithNext(scenario?.turns[currentTurn.index - 1] ?? null)) {
      AudioMixer.stopVoice();
    } else {
      // The recording plays on into this line. If its stage is still loading (a slow network) it holds there, and goes
      // on from where it is when the line starts, instead of running on and being brought back to the line's start
      // (5 s heard twice at 1.6 Mbps, #193).
      voiceHoldTimerRef.current = window.setTimeout(() => AudioMixer.holdVoice(), VOICE_HOLD_MS);
    }

    // The opening starts in silence: its own BGM / SE commands bring the sound in (StageCanvas); a lead-in's go on
    // from the line before
    if (playOpeningRef.current) {
      openingRequestRef.current = false;
      if (currentTurn.index === 0) {
        AudioMixer.syncBgm(null);
        AudioMixer.syncAmbience([]);
        AudioMixer.setBusSnapshot(null, true);
      }
      return;
    }
    openingRequestRef.current = false;
    syncTurnAudio(currentTurn, kind, scenario?.turns[currentTurn.index - 1]);
  }, [currentTurn, scenario, sharesVoiceWithNext, syncTurnAudio]);

  /** The opening ended: cut short, the stage jumped to line 1, so its sound jumps there too. */
  const handleOpeningChange = useCallback(
    (playing: boolean, skipped: boolean) => {
      setOpeningPlaying(playing);
      if (playing) setFirstTurnReady(true);
      else if (skipped && currentTurn) {
        AudioMixer.stopOneShotSes(); // the opening's one-shot SEs and voices don't play on under the line
        AudioMixer.stopScriptVoice();
        syncTurnAudio(currentTurn, "seek");
      }
    },
    [currentTurn, syncTurnAudio]
  );

  // Start the line's voice (or unvoiced reading timer) once the stage gate settles (stageReady).
  useEffect(() => {
    if (!currentTurn || !stageReady) return;
    window.clearTimeout(voiceHoldTimerRef.current);
    lineStartRef.current = performance.now();

    const finish = () => {
      readingTimerRef.current.active = false;
      readingTimerRef.current.id = null;
      setLineFinished(true);
    };
    const finishAfterReading = () => {
      const jpChars = currentTurn.textJp.replace(/\s/g, "").length;
      // a novel text without a voice types out at 0.06 s a character (AddNovelTextCommand.SHOW_CHAR_SECOND), then auto
      // mode waits the line's durationSec, which adds NovelView's 1 s
      const readingMs =
        currentTurn.type === "novel" ? currentTurn.textJp.length * 60 : Math.min(9000, 1400 + jpChars * 90);
      readingTimerRef.current.remainingMs = readingMs;
      readingTimerRef.current.active = true;
      if (!document.hidden || !settings.pauseWhenHidden) {
        readingTimerRef.current.armedAt = performance.now();
        readingTimerRef.current.id = window.setTimeout(finish, readingMs);
      } else {
        readingTimerRef.current.armedAt = null;
        readingTimerRef.current.id = null;
      }
    };

    // the stage's motions and timed events start with the voice (the game's message starts it in the same frame; the
    // media element takes 60 ms to open a cached file on a laptop, 0.8 s with the CPU slowed 6×, 2026-12-16)
    let stageTimer = 0;
    const startStage = () => {
      window.clearTimeout(stageTimer);
      lineStartSignalRef.current.turn = currentTurn;
      lineStartSignalRef.current.onStart?.();
    };
    const startLine = () => {
      if (currentTurn.voiceUrl) {
        stageTimer = window.setTimeout(startStage, LINE_START_TIMEOUT_MS);
        AudioMixer.playVoice(currentTurn.voiceUrl, {
          startSec: currentTurn.voiceStartSec || 0,
          endSec: currentTurn.voiceEndSec ?? null,
          autoContinue: autoPlayRef.current && sharesVoiceWithNext(currentTurn),
          onEnded: finish,
          onError: () => {
            startStage();
            finishAfterReading();
          },
          onStarted: startStage,
        });
      } else {
        AudioMixer.stopVoice();
        startStage();
        finishAfterReading();
      }
    };
    if (awaitingStartRef.current || (document.hidden && settings.pauseWhenHidden))
      deferredLineStartRef.current = startLine;
    else startLine();

    return () => {
      deferredLineStartRef.current = null;
      window.clearTimeout(stageTimer);
      // (a start from an earlier visit to the line isn't this one's)
      lineStartSignalRef.current.turn = null;
      if (readingTimerRef.current.id !== null) {
        window.clearTimeout(readingTimerRef.current.id);
        readingTimerRef.current.id = null;
      }
      readingTimerRef.current.active = false;
    };
  }, [currentTurn, stageReady, sharesVoiceWithNext]);

  // Pause / resume the unvoiced reading fallback timer when the tab is hidden / shown
  useEffect(() => {
    const rt = readingTimerRef.current;
    if (!rt.active) return;
    const now = performance.now();
    if (tabHiddenPaused) {
      if (rt.id !== null) {
        window.clearTimeout(rt.id);
        rt.id = null;
        if (rt.armedAt !== null) {
          rt.remainingMs = Math.max(0, rt.remainingMs - (now - rt.armedAt));
        }
        rt.armedAt = null;
      }
    } else if (rt.id === null) {
      rt.armedAt = now;
      rt.id = window.setTimeout(() => {
        rt.active = false;
        rt.id = null;
        setLineFinished(true);
      }, rt.remainingMs);
    }
  }, [tabHiddenPaused]);

  // Auto mode: advance once the line is finished.
  useEffect(() => {
    if (!autoPlay || !lineFinished || !scenario || !currentTurn || !stageReady) return;
    const last = currentTurn.index >= scenario.turns.length - 1;
    // the last line: its closing first (the game runs it after that text's tap), then Read on after the usual pause, else
    // Auto stops (but while Read on is on and the timeline is still loading, it waits for it: this effect runs again when
    // the load finishes, and stops then if it failed)
    if (last && !closingAhead && !readOnWouldContinueRef.current) {
      if (readOnHoldsLastLine) return;
      setAutoPlay(false);
      return;
    }
    let waitMs: number;
    if (autoJustEnabledRef.current) {
      waitMs = 150;
    } else if (sharesVoiceWithNext(currentTurn) && AudioMixer.isVoicePlaying()) {
      waitMs = 0;
    } else {
      const scriptRemainingMs =
        currentTurn.durationSec * 1000 - (performance.now() - lineStartRef.current);
      waitMs = Math.max(settings.autoPlayDelaySec * 1000, scriptRemainingMs);
    }
    autoJustEnabledRef.current = false;
    const timer = window.setTimeout(() => {
      if (last) {
        if (closingAhead) {
          // (the last text's auto wait, then its closing, as the game's auto mode taps on; Read on follows once it's played)
          closingRef.current?.();
          if (!readOnWouldContinueRef.current) setAutoPlay(false);
        } else if (!continueAtEndRef.current()) setAutoPlay(false);
        return;
      }
      navKindRef.current = "advance";
      autoAdvanceRef.current = true;
      setCurrentTurnIndex((i) => Math.min(i + 1, scenario.turns.length - 1));
    }, waitMs);
    return () => window.clearTimeout(timer);
  }, [autoPlay, lineFinished, currentTurn, scenario, settings.autoPlayDelaySec, sharesVoiceWithNext, stageReady, closingAhead, readOnHoldsLastLine]);

  // Keep a shared multi-line recording running past the split point only in auto mode
  useEffect(() => {
    AudioMixer.setAutoContinue(autoPlay && sharesVoiceWithNext(currentTurn));
  }, [autoPlay, currentTurn, sharesVoiceWithNext]);

  const toggleAutoPlay = () => {
    const next = !autoPlay;
    autoJustEnabledRef.current = next && lineFinished;
    setAutoPlay(next);
  };

  // Typewriter text reveal animation: resets to 0 on a new turn (before paint) and holds until
  // stageReady is true, pausing ticks while tabHiddenPaused is true.
  useLayoutEffect(() => {
    if (!currentTurn) return;
    setRevealedChars(0);
    setClosingPlayed(false); // (StageCanvas says so too as it leaves the line, a frame later)
  }, [currentTurn]);

  useEffect(() => {
    if (!currentTurn || !stageReady || tabHiddenPaused || awaitingStart) return;
    if (settings.textSpeed >= 5) {
      setRevealedChars(9999);
      return;
    }
    // a novel text types out as the game's does, over its voice (or 0.06 s a character): the count may be fractional
    const novelSec = currentTurn.novel?.revealSec ?? 0;
    const charsPerTick = novelSec > 0 ? (targetCharCount * 26) / (novelSec * 1000) : settings.textSpeed;
    const interval = window.setInterval(() => {
      setRevealedChars((c) => {
        // done once the longer text is out: every tick re-renders the whole page, which cost phones frames for
        // ~10 s a line when this ran on to 400 (#116)
        if (c >= 400 || c >= targetCharCount) {
          window.clearInterval(interval);
          return 9999;
        }
        return c + charsPerTick;
      });
    }, 26);
    return () => window.clearInterval(interval);
  }, [currentTurn, stageReady, tabHiddenPaused, awaitingStart, settings.textSpeed, targetCharCount]);

  // Keep the active line in view in the script panel, scrolling as little as needed (like Cleista's
  // syncLineChrome): a line below the visible area ends up at the panel's bottom, one above at its
  // top, a visible one doesn't move. Only the panel scrolls: scrollIntoView would also scroll the
  // page and pull the stage out of view.
  useEffect(() => {
    const list = scriptListRef.current;
    const row = activeRowRef.current;
    if (!list || !row || !list.clientHeight) return;
    const r = row.getBoundingClientRect();
    const l = list.getBoundingClientRect();
    let delta = 0;
    if (r.top < l.top) delta = r.top - l.top;
    else if (r.bottom > l.bottom) delta = r.bottom - l.bottom;
    if (delta) list.scrollTo({ top: list.scrollTop + delta, behavior: "smooth" });
  }, [currentTurnIndex]);

  // Keyboard navigation (Right/Space = two-stage advance, Left = Prev, C = toggle subtitles,
  // B = bookmark the line, G = diagnostics, M = mute, X = the cast)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // an overlay (story selector, credits, bookmarks, the costume picker) has the keys
      if (sidebarOpen || creditsOpen || bookmarksOpen || castPickerOpen) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const activeEl = document.activeElement as HTMLElement | null;
      const tag = activeEl?.tagName;
      const inputType = tag === "INPUT" ? (activeEl as HTMLInputElement).type : "";
      const isTextEntry =
        tag === "SELECT" ||
        tag === "TEXTAREA" ||
        Boolean(activeEl?.isContentEditable) ||
        (tag === "INPUT" && inputType !== "range" && inputType !== "checkbox");
      // (and the stage's settings popover: Space on its buttons and checkboxes is theirs, not the next line)
      if (isTextEntry || stageSettingsRef.current?.contains(activeEl)) return;

      if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        toggleSubtitles();
        return;
      }
      if (e.key === "b" || e.key === "B") {
        e.preventDefault();
        if (currentTurn) toggleBookmark(currentTurn);
        return;
      }
      if (e.key === "x" || e.key === "X") {
        e.preventDefault();
        setCastStripOpen((o) => !o);
        return;
      }
      if (e.key === "g" || e.key === "G") {
        e.preventDefault();
        setDiagnosticsOpen((o) => !o);
        return;
      }
      if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        // not on key repeat; during "click to start" it mutes like the button, then the keyup starts playback
        if (!e.repeat) setMuted((m) => !m);
        return;
      }
      if (tag === "INPUT") return; // let focused range sliders & checkboxes handle Arrow/Space natively
      if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        handleStageOrKeyAdvance();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handlePrev();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleStageOrKeyAdvance,
    handlePrev,
    toggleSubtitles,
    toggleBookmark,
    currentTurn,
    sidebarOpen,
    creditsOpen,
    bookmarksOpen,
    castPickerOpen,
  ]);

  // The story selector, the bookmarks panel and the costume picker cover the reader: auto mode pauses while one is
  // open and resumes after.
  const pausedBySelectorRef = useRef(false);
  const selectorCovers = sidebarOpen || bookmarksOpen || castPickerOpen;
  useEffect(() => {
    if (selectorCovers && autoPlayRef.current) {
      pausedBySelectorRef.current = true;
      setAutoPlay(false);
    } else if (!selectorCovers && pausedBySelectorRef.current) {
      pausedBySelectorRef.current = false;
      setAutoPlay(true);
    }
  }, [selectorCovers]);

  // Sync native fullscreen state when user exits with Esc or browser chrome
  useEffect(() => {
    const syncFs = () => {
      const fsEl =
        document.fullscreenElement ??
        (document as unknown as { webkitFullscreenElement?: Element | null })
          .webkitFullscreenElement ??
        null;
      const active = Boolean(fsEl);
      setNativeFullscreen(active);
      if (active) setFakeFullscreen(false);
    };
    document.addEventListener("fullscreenchange", syncFs);
    document.addEventListener("webkitfullscreenchange", syncFs);
    return () => {
      document.removeEventListener("fullscreenchange", syncFs);
      document.removeEventListener("webkitfullscreenchange", syncFs);
    };
  }, []);

  // Lock page scroll and allow Esc to exit when in CSS fake-fullscreen fallback
  useEffect(() => {
    if (!fakeFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFakeFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [fakeFullscreen]);

  // Closing the stage's settings popover with the focus in it hands the focus back to its cog, as Cleista's (it would
  // fall to the page's top when the popover unmounts)
  const closeStageSettings = useCallback(() => {
    if (stageSettingsRef.current?.contains(document.activeElement)) document.getElementById("settingsToggleBtn")?.focus();
    setStageSettingsOpen(false);
  }, []);

  // The stage's settings popover closes on a tap outside it or Esc, as Cleista's; a tap on the stage only closes it (it
  // doesn't advance the line or press the button under it), as YouTube's settings sheet, and a drag (the free camera)
  // leaves it open. Esc is taken first (capture), so in the CSS full screen it doesn't leave full screen as well.
  useEffect(() => {
    if (!stageSettingsOpen) return;
    let down: [number, number] | null = null;
    const onDown = (e: PointerEvent) => {
      down = [e.clientX, e.clientY];
    };
    const onClick = (e: MouseEvent) => {
      const t = e.target as Node;
      // the menu button furls the row and closes the popover itself, in one tap
      if (
        stageSettingsRef.current?.contains(t) ||
        document.getElementById("settingsToggleBtn")?.contains(t) ||
        document.getElementById("stageMenuBtn")?.contains(t)
      )
        return;
      if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 8) return;
      closeStageSettings();
      if (stageContainerRef.current?.contains(t)) {
        e.stopPropagation();
        e.preventDefault();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      closeStageSettings();
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [stageSettingsOpen, closeStageSettings]);

  const exitFullscreenIfActive = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    setFakeFullscreen(false);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const el = stageContainerRef.current;
    if (!el) return;
    if (isFullscreen) {
      exitFullscreenIfActive();
      return;
    }
    const checkOrFallback = () => {
      const fsEl =
        document.fullscreenElement ??
        (document as unknown as { webkitFullscreenElement?: Element | null })
          .webkitFullscreenElement ??
        null;
      if (!fsEl) {
        setFakeFullscreen(true);
      }
    };
    const req =
      el.requestFullscreen?.bind(el) ??
      (el as unknown as { webkitRequestFullscreen?: () => Promise<void> }).webkitRequestFullscreen?.bind(el);
    if (req) {
      const fallbackTimer = window.setTimeout(checkOrFallback, 150);
      Promise.resolve(req())
        .then(() => {
          window.clearTimeout(fallbackTimer);
          checkOrFallback();
        })
        .catch(() => {
          window.clearTimeout(fallbackTimer);
          setFakeFullscreen(true);
        });
    } else {
      setFakeFullscreen(true);
    }
  }, [isFullscreen, exitFullscreenIfActive]);

  const uniqueSpeakers = useMemo(() => {
    if (!scenario) return [];
    const set = new Set<string>();
    for (const t of scenario.turns) {
      if (t.speakerJp) set.add(t.speakerJp);
    }
    return Array.from(set);
  }, [scenario]);

  const filteredTurns = useMemo(() => {
    if (!scenario) return [];
    const q = searchQuery.trim().toLowerCase();
    return scenario.turns.filter((t) => {
      if (speakerFilter === BOOKMARKED_FILTER) {
        if (!turnBookmarks.has(t.index)) return false;
      } else if (speakerFilter !== "ALL" && t.speakerJp !== speakerFilter) return false;
      if (!q) return true;
      const tlText =
        t.translations[settings.primaryTranslationId]?.text?.toLowerCase() || "";
      return (
        t.textJp.toLowerCase().includes(q) ||
        tlText.includes(q) ||
        t.speakerJp.toLowerCase().includes(q) ||
        t.speakerEn.toLowerCase().includes(q)
      );
    });
  }, [scenario, searchQuery, speakerFilter, settings.primaryTranslationId, turnBookmarks]);

  const formatMmSs = (sec: number) => {
    const clean = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(clean / 60);
    const s = clean % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  };

  // A phone's stage (the index.css short-stage rule): a line too tall for the space under the top buttons is
  // drawn smaller, to 85%, then without furigana and as small as it takes, instead of running up behind the
  // buttons. The languages picked always stay (a long English line once dropped the Japanese one, #194). Measured on
  // an unseen copy of the whole line, so it's settled once per line, not letter by letter as the line types out.
  const subMeasureRef = useRef<HTMLDivElement>(null);
  const [subFit, setSubFit] = useState({ scale: 1, noRuby: false });
  const subScale = subFit.scale;
  const subRefitRef = useRef(() => {});
  useLayoutEffect(() => {
    const stage = stageContainerRef.current;
    const clone = subMeasureRef.current;
    if (!stage || !clone) return;
    const set = (next: { scale: number; noRuby: boolean }) =>
      setSubFit((p) => (p.scale === next.scale && p.noRuby === next.noRuby ? p : next));
    const fit = () => {
      const h = stage.clientHeight;
      if (h > 320) return set({ scale: 1, noRuby: false });
      const room = h - 52; // the button row: 14 px from the top, 36 px tall, a little air
      const RUBY_MIN = 85; // percent: furigana kept down to here
      const MIN = 40; // the floor without furigana, past anything a line has needed
      // the text's height at a scale (the overlay's top padding is only its gradient, free to sit under the buttons)
      const need = (noRuby: boolean, scale: number) => {
        clone.classList.toggle("subs-no-ruby", noRuby);
        clone.style.setProperty("--sub-scale", String(scale));
        const height = clone.offsetHeight - parseFloat(getComputedStyle(clone).paddingTop);
        clone.style.setProperty("--sub-scale", "1");
        clone.classList.remove("subs-no-ruby");
        return height;
      };
      // the largest scale (in hundredths, down to min) the line fits at, 0 if none. The text re-wraps as it
      // shrinks, so its height isn't proportional to the scale: binary search over the hundredths, measuring each
      const scaleFor = (noRuby: boolean, min: number) => {
        if (need(noRuby, 1) <= room) return 1;
        let lo = min - 1; // the answer is above lo (min - 1 means none fits)
        let hi = 100; // doesn't fit
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (need(noRuby, mid / 100) <= room) lo = mid;
          else hi = mid;
        }
        return lo >= min ? lo / 100 : 0;
      };
      // no furigana to drop (turned off, or none in the line): straight to the floor
      if (!clone.querySelector("rt")) return set({ scale: scaleFor(false, MIN) || MIN / 100, noRuby: false });
      const withRuby = scaleFor(false, RUBY_MIN);
      if (withRuby) return set({ scale: withRuby, noRuby: false });
      set({ scale: scaleFor(true, MIN) || MIN / 100, noRuby: true });
    };
    subRefitRef.current = fit;
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(stage);
    ro.observe(clone);
    // Noto Sans JP arrives in slices as new characters show; a slice can re-wrap the line at a smaller scale
    // without changing the full-size copy's height (seen at 360 px: fitted at 75%, over the buttons; 74% fits)
    document.fonts.addEventListener("loadingdone", fit);
    return () => {
      ro.disconnect();
      document.fonts.removeEventListener("loadingdone", fit);
      subRefitRef.current = () => {};
    };
    // the stage and the copy only exist once the part has loaded (the loading screen returns early below)
  }, [settings.showSubtitles, Boolean(scenario && currentTurn)]);
  // and a new line or subtitle setting refits: the copy's full-size height can stay the same while the text
  // wraps differently when smaller, which the ResizeObserver doesn't see
  useLayoutEffect(() => subRefitRef.current(), [
    currentTurn?.index,
    settings.primaryTranslationId,
    settings.subtitleLanguages,
    settings.subtitleLayout,
    settings.showFurigana,
  ]);

  if (!scenario || !currentTurn) {
    return (
      <div className="min-h-screen bg-[#080d14] text-slate-100 flex flex-col">
        {nav.header}
        <div className="flex flex-1 items-center justify-center">
          <div className="flex items-center gap-3 text-sm text-slate-300">
            <span className="h-3 w-3 rounded-full bg-action animate-ping" />
            Loading Link! Like! Love Live! Bilingual 3D Scenario Player…
          </div>
        </div>
        {nav.menu}
      </div>
    );
  }

  const activeTlSource = scenario.translationSources.find(
    (s) => s.id === settings.primaryTranslationId
  );
  // with Japanese only picked, the translation pickers are hidden (the pick stays for when a translation is back on)
  // and the header's language button reads JA
  const headerLang = settings.subtitleLanguages === "jp" ? "JA" : (activeTlSource?.lang || "en").toUpperCase();

  const remainingSec = Math.max(0, scenario.totalDurationSec - currentTurn.timestampSec);
  const currentEpisodeIdx = catalog.findIndex((e) => e.scriptId === scenario.scriptId);
  const readerDownload = readerDownloadItems(catalog[currentEpisodeIdx]);
  const prevEpisode = currentEpisodeIdx > 0 ? catalog[currentEpisodeIdx - 1] : null;
  const nextEpisode =
    currentEpisodeIdx !== -1 && currentEpisodeIdx + 1 < catalog.length
      ? catalog[currentEpisodeIdx + 1]
      : null;

  /** A part picked in the chapter menu, Up next or the script's foot. */
  const openPart = (scriptId: string, fromStart = false) => {
    // Picking a part is the gesture that starts it: release the start hold, but don't start
    // the held line first when it belongs to the part being left.
    if (awaitingStartRef.current) {
      awaitingStartRef.current = false;
      setAwaitingStart(false);
      if (scriptId === activeScriptId) runDeferredLineStart();
      else deferredLineStartRef.current = null;
    }
    // a part left mid-way opens at its saved line (not for Read on, which reads the next part from its start, as Cleista's
    // auto-continue does)
    const saved = library.progress[scriptId];
    if (scriptId !== activeScriptId) pendingLineRef.current = !fromStart && isMidPart(saved) ? saved : null;
    setActiveScriptId(scriptId);
    setSidebarOpen(false);
  };
  // the script's foot: the timeline's next part (after a live too: the live gets its own link beside it), else the
  // catalog's next
  const footerNext = (upNextFound?.part && catalog.find((e) => e.scriptId === upNextFound.part!.part.scriptId)) || nextEpisode;
  const showUpNext =
    !!upNext &&
    nearEnd &&
    upNextHiddenFor !== scenario.scriptId &&
    firstTurnReady &&
    !openingPlaying &&
    scenario.scriptId === activeScriptId;
  // Read on: the next part (not a live: see above), unless Up next was hidden for this part, once per part, and only for
  // the part on screen (not while another is loading); never past a live it doesn't know of (timelineSure)
  const readOnWouldContinue =
    readOn &&
    upNext?.kind === "part" &&
    timelineSure &&
    upNextHiddenFor !== scenario.scriptId &&
    scenario.scriptId === activeScriptId &&
    continuedFromRef.current !== scenario.scriptId;
  readOnWouldContinueRef.current = readOnWouldContinue;
  continueAtEndRef.current = () => {
    if (!readOnWouldContinue || upNext?.kind !== "part") return false;
    continuedFromRef.current = scenario.scriptId;
    resumeAutoForRef.current = autoPlay ? upNext.part.scriptId : null;
    openPart(upNext.part.scriptId, true);
    return true;
  };
  const upNextCard = (className: string, compact = false) =>
    upNext && (
      <UpNextCard
        item={upNext}
        passed={upNextFound?.passed ?? []}
        partAfterLive={upNext.kind === "live" ? upNextFound?.part ?? null : null}
        currentSeriesId={currentSeriesId}
        onOpenPart={openPart}
        onDismiss={() => setUpNextHiddenFor(scenario.scriptId)}
        compact={compact}
        className={className}
      />
    );

  const activeCast = Object.values(currentTurn.stateBefore.characters).filter((c) => c.visible);
  // the stage's camera button, which phones don't show (sm:), in both settings panels
  const freeCameraToggle = (
    <label className="inline-flex sm:hidden items-center gap-2 cursor-pointer">
      <input
        type="checkbox"
        checked={settings.cameraMode === "orbit"}
        onChange={(e) => setSettings((s) => ({ ...s, cameraMode: e.target.checked ? "orbit" : "adv" }))}
        className="game-check h-4 w-4 rounded"
      />
      <span>Free camera (drag to look around)</span>
    </label>
  );

  const pickSubtitleLanguages = (value: string) =>
    setSettings((s) => ({ ...s, subtitleLanguages: value as ReaderSettings["subtitleLanguages"] }));

  // the stage subtitles, with the first `chars` characters of the line shown
  const subtitleGrid = (chars: number) => (
    <div
      className={`cleista-dialogue-grid ${
        showTranslationSubtitle && showJapaneseSubtitle && settings.subtitleLayout === "side-by-side"
          ? "is-dual"
          : ""
      }`}
    >
      {/* Left: Primary Language (Translation) with Speaker Underline Accent */}
      {showTranslationSubtitle && (
      <div>
        {(activeTranslation.speaker || currentTurn.speakerEn) && (
          <div>
            <span className="cleista-speaker-text inline-block font-medium text-white cleista-speaker-stroke">
              {activeTranslation.speaker || currentTurn.speakerEn}
            </span>
            <div
              className="cleista-speaker-underline shadow-sm"
              style={{
                backgroundColor: currentTurn.characterColor || "#94a3b8",
              }}
            />
          </div>
        )}
        <p className="cleista-line-text font-medium text-white whitespace-pre-wrap cleista-stroke">
          {activeTranslation.text.slice(0, chars)}
        </p>
      </div>
      )}

      {/* Right: Second Language (Japanese) with Ruby Furigana & Interactive Word Lookup (a novel line's is on its page) */}
      {showJapaneseSubtitle && (
        <div className="font-jp" lang="ja">
          {currentTurn.speakerJp && (
            <div>
              <span className="cleista-speaker-text inline-block font-medium text-white cleista-speaker-stroke">
                {currentTurn.speakerJp}
              </span>
              <div
                className="cleista-speaker-underline shadow-sm"
                style={{
                  backgroundColor: currentTurn.characterColor || "#94a3b8",
                }}
              />
            </div>
          )}
          <JapaneseLookupText
            tokens={currentTurn.tokensJp}
            text={currentTurn.textJp}
            lexicon={scenario.lexicon ?? {}}
            tags={scenario.lexTags ?? {}}
            showFurigana={settings.showFurigana}
            maxChars={chars}
            className="cleista-line-text block font-medium text-white cleista-stroke"
          />
        </div>
      )}
    </div>
  );

  // A novel line's Japanese is on the novel page over the picture (NovelPage); the subtitles carry only its translation,
  // and nothing when it has none (102-ep501: no fan translation of Shades of Stars exists) or Japanese only is picked
  const novelLine = currentTurn.type === "novel";
  const showTranslationSubtitle = settings.subtitleLanguages !== "jp";
  const showJapaneseSubtitle = settings.subtitleLanguages !== "en" && !novelLine;
  // (and none once the part's closing has started: every closing with a translation empties the page at once,
  // 105-ep5-part7's)
  const showSubtitleOverlay =
    (!novelLine || (showTranslationSubtitle && Object.keys(currentTurn.translations).length > 0)) && !closingPlayed;
  const novelPageLines = (turn: DialogueTurn | undefined) =>
    turn?.novel ? scenario.turns.slice(turn.novel.pageStart, turn.index + 1) : [];
  // (the page is the game's picture, not a subtitle: the subtitle toggle leaves it)
  const renderNovelPage = ({ cleared }: { cleared: boolean }) => {
    // the lead-in after the last text's tap (and its stage loading before it): that page stays until a
    // [ノベルテキスト削除] runs
    const leadInPending =
      !stageReady && lastTurnNavKindRef.current === "advance" && openingSeconds(currentTurn) > 0;
    if ((openingPlaying || leadInPending) && currentTurn.index > 0) {
      const lines = cleared ? [] : novelPageLines(scenario.turns[currentTurn.index - 1]);
      return lines.length ? <NovelPage lines={lines} progress={1} /> : null;
    }
    if (!currentTurn.novel || (!stageReady && lastTurnNavKindRef.current === "seek")) return null;
    // (the part's closing has emptied the page)
    if (closingPlayed && cleared) return null;
    // (the typewriter counts the longer of the line and its translation, over the text's display time either way)
    const progress = isTypewriterDone ? 1 : revealedChars / targetCharCount;
    return <NovelPage lines={novelPageLines(currentTurn)} progress={progress} />;
  };

  const lineBookmarked = turnBookmarks.has(currentTurn.index);

  return (
    <div className="min-h-screen bg-[#080d14] text-slate-100 flex flex-col">
      {nav.header}
      {/* Top Header Bar (modeled directly on pjsk.cleista.cc; stays anchored above the slide-down chapter drawer) */}
      <header
        className="sticky top-0 z-[35] h-14 border-b border-slate-800/70 bg-[#0a1019]/95 backdrop-blur-md px-3 lg:px-6 flex items-center justify-center"
        style={nav.wide && !isFullscreen ? { top: HEADER_OUTER_PX } : undefined}
      >
        <div className="max-w-5xl w-full flex items-center justify-between gap-2.5">
          <div className={`items-center gap-2 sm:flex ${phoneSearchOpen ? "hidden" : "flex"}`}>
            {nav.homeOrMenu({ className: `h-9 w-9 rounded-full border border-slate-700/80 bg-[#111927] text-slate-200 transition hover:bg-[#182336] ${TAP_44} ${FOCUS}` })}
            {/* Circular Cleista Volume Button + Audio Visualizer Ring */}
            <div className="relative">
              <button
                type="button"
                aria-label={`Volume (${Math.round(masterVol * 100)}%) — click to adjust`}
                aria-expanded={volumeOpen}
                onClick={() => {
                  setVolumeOpen((v) => !v);
                  setLangMenuOpen(false);
                  setSidebarOpen(false);
                }}
                className={`h-9 w-9 rounded-full border flex items-center justify-center transition ${TAP_44} ${FOCUS} ${
                  volumeOpen
                    ? "border-action bg-[#162235] text-white shadow-[0_0_16px_var(--tw-shadow-color)] shadow-action/45"
                    : "border-slate-700/80 bg-[#111927] text-slate-200 hover:bg-[#182336]"
                }`}
                title={`Volume (${Math.round(masterVol * 100)}%) — click to adjust`}
              >
                {bgmPlaying && !muted && (
                  <span
                    aria-hidden="true"
                    className="absolute -inset-0.5 rounded-full border border-action/50 animate-pulse pointer-events-none"
                  />
                )}
                {muted ? (
                  <VolumeX className="w-4 h-4 text-rose-400" />
                ) : (
                  <Volume2 className="w-4 h-4 text-slate-100" />
                )}
              </button>

              {/* Cleista 2-Row Volume + BGM Seek Mini-Player Dialog */}
              {volumeOpen && (
                <div
                  role="dialog"
                  aria-label="Volume"
                  onClick={(e) => e.stopPropagation()}
                  // no wider than the screen beyond the button (56 px in, 12 px spare): at 320 px it ran off the edge
                  className="absolute left-0 mt-2 w-[min(20rem,calc(100vw-4.25rem))] rounded-2xl border border-slate-700/90 bg-[#121b29]/95 p-3.5 shadow-2xl backdrop-blur-xl z-50 space-y-2.5"
                >
                  {/* Row 1: Per-Channel Toggle + Master Slider + % + Mute (the sliders here are w-0 min-w-0 so they can
                      shrink below a range input's default width: the popover is 252 px wide on a 320 px phone) */}
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      aria-label="Per-channel volume"
                      aria-expanded={perChannelOpen}
                      onClick={() => setPerChannelOpen((v) => !v)}
                      className={`h-8 w-8 rounded-full border flex items-center justify-center shrink-0 transition ${
                        perChannelOpen
                          ? "border-action bg-action/20 text-action"
                          : "border-slate-700/80 bg-[#182436] text-slate-300 hover:text-white"
                      }`}
                      title="Per-channel volume"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                    </button>

                    <GameRange
                      aria-label="Volume"
                      min={0}
                      max={1}
                      step={0.01}
                      value={masterVol}
                      onChange={(e) => setMasterVol(parseFloat(e.target.value))}
                      className="w-0 min-w-0 flex-1"
                    />

                    <span className="w-9 text-right text-xs font-mono text-slate-300 tabular-nums">
                      {Math.round((muted ? 0 : masterVol) * 100)}%
                    </span>

                    <button
                      type="button"
                      aria-label="Mute"
                      onClick={() => setMuted((m) => !m)}
                      className={`h-8 w-8 rounded-full border flex items-center justify-center shrink-0 transition ${
                        muted
                          ? "border-rose-500/60 bg-rose-500/20 text-rose-300"
                          : "border-slate-700/80 bg-[#182436] text-slate-200 hover:bg-slate-700"
                      }`}
                      title={muted ? "Unmute" : "Mute"}
                    >
                      {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                    </button>
                  </div>

                  {/* Row 2: Integrated BGM Play/Pause + Seek Slider + Timestamp */}
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      aria-label={bgmPlaying ? "Pause" : "Play"}
                      onClick={() => {
                        const playing = AudioMixer.toggleBgmPlayPause();
                        setBgmPlaying(playing);
                      }}
                      className="h-8 w-8 rounded-full border border-slate-700/80 bg-[#182436] text-slate-200 hover:bg-slate-700 flex items-center justify-center shrink-0 transition"
                      title={
                        currentTurn.stateBefore.audio.bgmTitle
                          ? `${bgmPlaying ? "Pause" : "Play"} BGM (${storyTerms.bgm(currentTurn.stateBefore.audio.bgmTitle)})`
                          : "BGM Play/Pause"
                      }
                    >
                      {bgmPlaying ? (
                        <Pause className="w-3.5 h-3.5" />
                      ) : (
                        <Play className="w-3.5 h-3.5 ml-0.5" />
                      )}
                    </button>

                    <GameRange
                      aria-label="Seek"
                      min={0}
                      max={Math.max(1, bgmTime.duration)}
                      step={0.1}
                      value={bgmTime.currentTime}
                      onChange={(e) => {
                        const t = parseFloat(e.target.value);
                        AudioMixer.seekBgm(t);
                        setBgmTime((prev) => ({ ...prev, currentTime: t }));
                      }}
                      className="w-0 min-w-0 flex-1"
                    />

                    <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                      {formatMmSs(bgmTime.currentTime)} / {formatMmSs(bgmTime.duration)}
                    </span>
                  </div>

                  {currentTurn.stateBefore.audio.bgmTitle && (
                    <div className="px-1 flex items-center gap-1.5 text-[11px] text-slate-400">
                      <Music className="w-3 h-3 text-action shrink-0" />
                      <span className="truncate">
                        BGM: <span className="text-slate-200">{storyTerms.bgm(currentTurn.stateBefore.audio.bgmTitle)}</span>
                      </span>
                    </div>
                  )}

                  {/* Expandable Per-Channel Volume Sliders */}
                  {perChannelOpen && (
                    <div className="pt-2.5 border-t border-slate-800/90 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400 w-16">Voice</span>
                        <GameRange
                          aria-label="Voice volume"
                          min={0}
                          max={1}
                          step={0.01}
                          value={voiceVol}
                          onChange={(e) => setVoiceVol(parseFloat(e.target.value))}
                          className="w-0 min-w-0 flex-1"
                        />
                        <span className="w-9 text-right font-mono text-slate-300">
                          {Math.round(voiceVol * 100)}%
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400 w-16">BGM</span>
                        <GameRange
                          aria-label="BGM volume"
                          min={0}
                          max={1}
                          step={0.01}
                          value={bgmVol}
                          onChange={(e) => setBgmVol(parseFloat(e.target.value))}
                          className="w-0 min-w-0 flex-1"
                        />
                        <span className="w-9 text-right font-mono text-slate-300">
                          {Math.round(bgmVol * 100)}%
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400 w-16">SE</span>
                        <GameRange
                          aria-label="SE volume"
                          min={0}
                          max={1}
                          step={0.01}
                          value={seVol}
                          onChange={(e) => setSeVol(parseFloat(e.target.value))}
                          className="w-0 min-w-0 flex-1"
                        />
                        <span className="w-9 text-right font-mono text-slate-300">
                          {Math.round(seVol * 100)}%
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Compact Language / Translation Source Pill Button (EN ▾; JA ▾ and Languages only with 日本語 picked) */}
            <div className="relative">
              <button
                type="button"
                aria-label={`Language: ${headerLang}`}
                aria-expanded={langMenuOpen}
                onClick={() => {
                  setLangMenuOpen((v) => !v);
                  setVolumeOpen(false);
                  setSidebarOpen(false);
                }}
                className={`h-9 rounded-full border border-slate-700/80 bg-[#111927] hover:bg-[#182336] px-3.5 text-xs font-medium text-slate-100 inline-flex items-center gap-1.5 transition ${TAP_44} ${FOCUS}`}
              >
                <Languages className="w-3.5 h-3.5 text-action" />
                <span>{headerLang}</span>
                <span className="text-slate-400 text-[10px]">▾</span>
              </button>

              {langMenuOpen && (
                // no wider than the screen beyond the button (100 px in, 12 px spare): at 320 px it ran off the edge
                <div className="absolute left-0 mt-2 w-[min(18rem,calc(100vw-7rem))] rounded-2xl border border-slate-700/90 bg-[#121b29]/95 p-3.5 shadow-2xl backdrop-blur-xl z-50 space-y-3 text-xs">
                  {showTranslationSubtitle && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Translation source
                    </label>
                    <select
                      aria-label="Translation source"
                      value={settings.primaryTranslationId}
                      onChange={(e) => selectTranslation(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-[#0b1018] px-2.5 py-1.5 text-slate-100"
                    >
                      {scenario.translationSources.map((src) => (
                        <option key={src.id} value={src.id}>
                          {src.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  )}
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400 mb-1">
                      Languages
                    </label>
                    <select
                      aria-label="Languages"
                      value={settings.subtitleLanguages}
                      onChange={(e) => pickSubtitleLanguages(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-[#0b1018] px-2.5 py-1.5 text-slate-100"
                    >
                      {SUBTITLE_LANGUAGE_OPTIONS}
                    </select>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Unified Pill Search + Speaker Filter Bar (Cleista header style) */}
          {/* on phones only while opened from the magnifier (phoneSearchOpen), then across the whole row; the ring goes
              round the whole pill, which would clip one drawn round the field or the select inside it */}
          <div
            className={`flex-1 min-w-0 max-w-lg items-center h-9 rounded-full border border-slate-700/80 bg-[#111927] overflow-hidden has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-action sm:flex ${
              phoneSearchOpen ? "flex" : "hidden"
            }`}
            onKeyDown={(e) => {
              // Esc anywhere in the pill closes the phone search (keeping what's typed: a search field would clear it)
              if (e.key === "Escape" && phoneSearchOpen) {
                e.preventDefault();
                closePhoneSearch(true);
              }
            }}
          >
            <div className="flex-1 flex items-center pl-3 min-w-0 self-stretch">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0 mr-2" />
              <input
                ref={searchInputRef}
                type="search"
                aria-label="Search"
                placeholder="Search"
                value={searchQuery}
                onFocus={() => {
                  if (sidebarOpen) setSidebarOpen(false);
                }}
                onChange={(e) => setSearchQuery(e.target.value)}
                // the pill's full height, so a tap anywhere on it lands in the field; the browser's own clear button
                // hidden (the pill has its ✕ below)
                className="w-full h-full bg-transparent text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none [&::-webkit-search-cancel-button]:appearance-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setSearchQuery("");
                    setSidebarOpen(false);
                  }}
                  // the pill's full height and some width round the 12 px icon, so it's tappable on a phone (its focus
                  // ring is the pill's)
                  className="flex h-full shrink-0 items-center px-2 text-slate-400 hover:text-white focus:outline-none"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
              {!searchQuery && <span className="w-2 shrink-0" />}
            </div>
            <div className="h-5 w-px bg-slate-700/80" />
            {/* narrow phones: the speaker select gives way (its text cut short) rather than push the header off the edge */}
            <div className="flex min-w-0 shrink items-center px-2 sm:px-3">
              <User className="w-3.5 h-3.5 text-slate-400 mr-1.5 shrink-0" />
              <select
                aria-label="Speaker…"
                value={speakerFilter}
                onFocus={() => {
                  if (sidebarOpen) setSidebarOpen(false);
                }}
                onChange={(e) => setSpeakerFilter(e.target.value)}
                className="min-w-0 bg-transparent text-xs text-slate-200 focus:outline-none cursor-pointer max-w-[110px]"
              >
                <option value="ALL" className="bg-slate-900">
                  Speaker…
                </option>
                <option value={BOOKMARKED_FILTER} className="bg-slate-900">
                  Bookmarked ({turnBookmarks.size})
                </option>
                {uniqueSpeakers.map((sp) => (
                  <option key={sp} value={sp} className="bg-slate-900">
                    {sp}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {phoneSearchOpen && (
            <button
              type="button"
              // detail 0: pressed from the keyboard, not tapped
              onClick={(e) => closePhoneSearch(e.detail === 0)}
              aria-label="Close search"
              className={`sm:hidden h-9 w-9 shrink-0 rounded-full border border-slate-700/80 bg-[#111927] text-slate-200 flex items-center justify-center transition hover:bg-[#182336] ${TAP_44} ${FOCUS}`}
            >
              <X className="w-4 h-4" />
            </button>
          )}

          {/* Right Header Buttons: Credits & Menu Drawer */}
          <div className={`items-center gap-2 sm:flex ${phoneSearchOpen ? "hidden" : "flex"}`}>
            {/* phones: the search pill's place; the icon in the accent colour while a search or speaker filter is on */}
            <button
              ref={searchButtonRef}
              type="button"
              onClick={openPhoneSearch}
              aria-label={searchQuery || speakerFilter !== "ALL" ? "Search (filter on)" : "Search"}
              className={`sm:hidden h-9 w-9 rounded-full border border-slate-700/80 bg-[#111927] flex items-center justify-center transition hover:bg-[#182336] ${TAP_44} ${FOCUS}`}
            >
              <Search className={`w-4 h-4 ${searchQuery || speakerFilter !== "ALL" ? "text-action" : "text-slate-200"}`} />
            </button>
            {/* this part for offline (src/downloads), where it's easy to find: in the installed app; in a browser tab that
                can install it, a hint to install it */}
            {readerDownload.length > 0 && (
              <DownloadButton
                kind="story"
                items={readerDownload}
                what="this part"
                here
                plain={{
                  button: `relative inline-flex items-center gap-1.5 h-9 min-w-9 justify-center rounded-full border border-slate-700/80 bg-[#111927] hover:bg-[#182336] px-2 sm:px-3 text-xs font-medium text-slate-200 transition ${TAP_44} ${FOCUS}`,
                  label: "hidden sm:inline",
                }}
              />
            )}
            <button
              type="button"
              onClick={() => {
                setBookmarksOpen(true);
                setSidebarOpen(false);
              }}
              className={`inline-flex items-center gap-1.5 h-9 rounded-full border border-slate-700/80 bg-[#111927] hover:bg-[#182336] px-3 sm:px-3.5 text-xs font-medium text-slate-200 transition ${TAP_44} ${FOCUS}`}
              title="Bookmarks & continue reading"
              aria-label="Bookmarks"
            >
              <BookmarkIcon className="w-3.5 h-3.5 text-action" />
              <span className="hidden sm:inline">Bookmarks</span>
              {library.bookmarks.length > 0 && (
                <span className="rounded-full bg-action/20 px-1.5 text-[10px] font-medium text-action tabular-nums">
                  {library.bookmarks.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setCreditsOpen(true);
                setSidebarOpen(false);
              }}
              className={`hidden sm:inline-flex items-center gap-1.5 h-9 rounded-full border border-slate-700/80 bg-[#111927] hover:bg-[#182336] px-3.5 text-xs font-medium text-slate-200 transition ${TAP_44} ${FOCUS}`}
              title="Translation & data credits"
            >
              <Info className="w-3.5 h-3.5 text-action" />
              <span>Credits</span>
            </button>

            <button
              type="button"
              aria-label={sidebarOpen ? "Close chapters menu" : "Open chapters menu"}
              aria-expanded={sidebarOpen}
              onClick={toggleSidebar}
              className={`h-9 w-9 rounded-full border flex items-center justify-center transition ${TAP_44} ${FOCUS} ${
                sidebarOpen
                  ? "border-action bg-[#162235] text-white shadow-[0_0_16px_var(--tw-shadow-color)] shadow-action/45"
                  : "border-slate-700/80 bg-[#111927] text-slate-200 hover:bg-[#182336]"
              }`}
              title={sidebarOpen ? "Close chapters" : "Chapters"}
            >
              {sidebarOpen ? <X className="w-4 h-4" /> : <BookOpen className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Story selector, modelled on the game's 活動記録 screen */}
      <StorySelector
        open={sidebarOpen}
        currentScriptId={activeScriptId}
        catalog={catalog}
        library={library}
        formatDuration={formatMmSs}
        synopsisLang={settings.subtitleLanguages}
        onClose={() => setSidebarOpen(false)}
        onSelect={openPart}
        onHoverPart={(scriptId) => {
          const ep = catalog.find((e) => e.scriptId === scriptId);
          if (ep && settings.prefetchMode === "all") {
            prewarmEpisodeCast(undefined, ep.initialBackgroundUrl);
          }
        }}
        headerExtras={
          <>
            <button
              type="button"
              onClick={() => {
                setCreditsOpen(true);
                setSidebarOpen(false);
              }}
              // py with a matching -my: a 36 px tap area round the same 16 px line of text (more would reach over the
              // segment tabs above when the drawer's header wraps on a phone, and into the drawer's body below)
              className={`-my-2.5 rounded py-2.5 text-xs text-slate-300 hover:text-white underline decoration-dotted ${FOCUS}`}
            >
              Contributors & Credits
            </button>
            <a
              href="https://introtohasu.carrd.co/#watchorder"
              target="_blank"
              rel="noreferrer"
              className={`-my-2.5 inline-flex items-center gap-1 rounded py-2.5 text-xs text-action hover:underline ${FOCUS}`}
            >
              IntroToHasu Watch Order <ExternalLink className="w-3 h-3" />
            </a>
          </>
        }
      />

      {/* Main Reader Container */}
      <main
        className={`flex-1 w-full mx-auto px-3 sm:px-5 py-3 flex flex-col gap-3 ${
          twoColPageLayout ? "max-w-[1440px]" : "max-w-5xl"
        }`}
      >
        {/* Top Breadcrumb Bar + Toggle 1/2 Column Layout Button (Cleista style) */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 px-0.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              aria-expanded={sidebarOpen}
              onClick={toggleSidebar}
              className={`relative font-medium text-slate-200 hover:text-white inline-flex items-center gap-1 transition ${TAP_MIN_44}`}
            >
              ← Back
            </button>
            <span className="text-slate-600">·</span>
            <span className="font-medium text-slate-100">
              {scenario.episode.seriesTitleEn}
            </span>
            <span className="text-slate-600">·</span>
            <span className="font-medium text-slate-200">
              {scenario.episode.partTitleEn}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setTwoColPageLayout((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-[#111927] hover:bg-[#182336] px-3 py-1 text-[11px] font-medium text-slate-200 transition"
          >
            <Columns className="w-3 h-3 text-action" />
            <span>Toggle 1/2 column layout</span>
          </button>
        </div>

        {/* Content Grid: 1-column stacked or 2-column side-by-side */}
        <div
          className={
            twoColPageLayout
              ? "grid grid-cols-1 xl:grid-cols-12 gap-5 items-start"
              : "flex flex-col gap-3.5"
          }
        >
          {/* Left / Top Player Column */}
          <div
            className={
              twoColPageLayout
                ? "xl:col-span-7 xl:sticky xl:top-[121px] flex flex-col gap-3"
                : "flex flex-col gap-3"
            }
          >
            {/* 1. Interactive 16:9 3D Stage Canvas + Overlaid Controls & Bilingual Subtitles */}
            <div
              ref={stageContainerRef}
              className={`cleista-stage mx-auto overflow-hidden bg-slate-950 shadow-2xl ${
                fakeFullscreen
                  ? "fixed inset-0 z-[1000] w-screen h-dvh rounded-none border-0"
                  : isFullscreen
                  ? "relative w-full h-full rounded-none border-0"
                  : // the game's 16:9 on a phone too, the subtitles over the picture and fitted under the
                    // buttons (subFit); a 4:3 box with a subtitle band under the picture was dropped (#194)
                    `relative w-full aspect-video border border-slate-800/90 ${
                      settings.removeRoundedCorners ? "rounded-none" : "rounded-2xl"
                    }`
              }`}
            >
              {/* Wherever the picture is letterboxed (full screen on an upright screen) the black bars advance like the picture,
                  on a layer of their own behind it; elsewhere the picture covers it */}
              <div aria-hidden="true" onClick={handleStageOrKeyAdvance} className="absolute inset-0 cursor-pointer" />
              {/* Three.js 3D WebGL Stage: in full screen on an upright screen (a phone) the 16:9 picture between
                  black bars, as Cleista shows it (index.css .cleista-stage-picture); filling the screen kept the
                  scripted camera's 10° vertical view and showed a narrow slice of the scene */}
              <div className={`cleista-stage-picture ${isFullscreen ? "is-fullscreen" : ""}`}>
              <StageCanvas
                turn={currentTurn}
                part={scenario}
                cameraMode={settings.cameraMode}
                enable3D={settings.enable3DStage}
                resolution={settings.stageResolution}
                paused={tabHiddenPaused || awaitingStart}
                obscured={creditsOpen || bookmarksOpen}
                audioMixer={AudioMixer}
                onAdvance={handleStageOrKeyAdvance}
                onStageReady={setStageReadyTurn}
                lineStartSignal={lineStartSignalRef}
                autoAdvanceRef={autoAdvanceRef}
                navigationKindRef={navKindRef}
                onLoadProgress={setStageLoadProgress}
                playOpening={playOpening}
                onOpeningChange={handleOpeningChange}
                openingSkipRef={openingSkipRef}
                closingRef={closingRef}
                onClosingChange={setClosingPlayed}
                fadeRef={storyFadeRef}
                onMovieChange={setMovieShown}
                diagnosticsRef={stageDiagnosticsRef}
                renderNovelPage={renderNovelPage}
              />
              </div>
              {/* The story's fades (StageCanvas's applyFade sets its colour and opacity, or for ブラックアウト, ブラックアウトフロムレフト
                  and 円 a gradient, --story-wipe and data-wipe): over the whole stage, so in full screen
                  they cover the letterbox bars too, and never the page (a fixed layer inside StageCanvas covered the
                  whole window until 2026-12-16: container-type doesn't make the stage its containing block). Right
                  after the picture, before the overlays below: over the 3D view, novel view and movie, under the
                  subtitles and controls (scripts/smoke.mjs checks its size) */}
              <div ref={storyFadeRef} aria-hidden="true" className="story-fade pointer-events-none absolute inset-0" style={{ opacity: 0 }} />
              {diagnosticsOpen && (
                <StoryDiagnostics
                  sample={stageDiagnosticsRef}
                  context={() => ({
                    story: scenario.slug ?? slugForScriptId(scenario.scriptId),
                    line: currentTurn.lineNumber,
                    settings: { enable3DStage: settings.enable3DStage, stageResolution: settings.stageResolution, cameraMode: settings.cameraMode },
                  })}
                  onClose={() => setDiagnosticsOpen(false)}
                />
              )}

              {castStripOpen && (
                <CastStrip
                  scenario={scenario}
                  turn={currentTurn}
                  onClose={() => setCastStripOpen(false)}
                  onPickerChange={setCastPickerOpen}
                />
              )}

              {/* Cleista initial episode black cover (#stageFullcolor) + centered spinner (#stageLoader) */}
              <div
                id="stageFullcolor"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-[18] bg-black transition-opacity duration-1000"
                style={{
                  opacity: !firstTurnReady || Boolean(scenarioLoadingSlug) ? 1 : 0,
                }}
              />
              {(!firstTurnReady || Boolean(scenarioLoadingSlug)) && (
                <div
                  id="stageLoader"
                  aria-label="Loading stage"
                  className="pointer-events-none absolute inset-0 z-[19] flex items-center justify-center"
                >
                  <div className="h-9 w-9 rounded-full border-2 border-white/20 border-t-action animate-spin" />
                </div>
              )}

              {/* Start button while the first line waits for a user gesture (the browser blocked
                  autoplay); the window-level gesture listener does the starting, this only swallows
                  the click. Centred below the top row of buttons (pt-14), smaller on a phone, so a short
                  stage doesn't put it over them. "Tap" on a touch screen */}
              {awaitingStart && firstTurnReady && !scenarioLoadingSlug && (
                <button
                  id="stageStart"
                  type="button"
                  aria-label="Start playback"
                  onClick={(e) => e.stopPropagation()}
                  className="group absolute inset-0 z-[25] flex flex-col items-center justify-center gap-2 sm:gap-3 pt-14 bg-black/35 cursor-pointer"
                >
                  <span className="flex h-12 w-12 sm:h-16 sm:w-16 items-center justify-center rounded-full border border-white/30 bg-black/45 text-white/90 backdrop-blur-sm transition-colors group-hover:bg-black/65 group-hover:text-white">
                    <Play className="ml-0.5 sm:ml-1 h-5 w-5 sm:h-7 sm:w-7 fill-current" />
                  </span>
                  <span className="rounded-full bg-black/55 px-3 py-1 text-[13px] font-medium text-white/85">
                    <span className="touch:hidden">Click</span>
                    <span className="hidden touch:inline">Tap</span> to start with sound
                  </span>
                </button>
              )}

              {/* Floating White Pill Controls on Stage Canvas (exact pjsk.cleista.cc layout) */}
              {/* above the subtitles (z-30, on each button: the row itself has no z-index, so the loading pill in it can
                  go over Up next), so a long line can't cover them or take their taps. A phone's row is six
                  (back, cast, bookmark, play, settings, full screen: Cleista's back, play, settings and full screen and
                  ours; seven didn't fit at 390 px, #195), 12 px in so it fits at 320; sound is the header's and the
                  settings'. Since the right-hand ones fold behind a menu button, a stage under 720 px opens them over
                  the picture instead (index.css .stage-furl) */}
              <div className="absolute top-3.5 inset-x-3 sm:inset-x-4 flex items-center justify-between gap-2 pointer-events-none">
                {/* Top-Left White Back Pill */}
                <button
                  type="button"
                  aria-label={`Back to ${scenario.episode.seriesTitleEn}`}
                  aria-expanded={sidebarOpen}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isFullscreen) {
                      exitFullscreenIfActive();
                    }
                    toggleSidebar();
                  }}
                  className={`pointer-events-auto z-30 h-9 shrink-0 px-3.5 sm:px-5 rounded-full bg-white/95 hover:bg-white text-slate-900 shadow-lg flex items-center justify-center transition ${TAP_44_BARE}`}
                  title="Episodes list"
                >
                  <ArrowLeft className="w-4 h-4 stroke-[2.2]" />
                </button>

                {/* the cast (X-Ray): opens the strip down this side of the picture */}
                <button
                  type="button"
                  aria-label="Cast"
                  aria-pressed={castStripOpen}
                  onClick={(e) => {
                    e.stopPropagation();
                    setCastStripOpen((o) => !o);
                  }}
                  className={`pointer-events-auto z-30 h-9 w-9 shrink-0 rounded-full shadow-lg flex items-center justify-center transition ${TAP_44_BARE} ${
                    castStripOpen ? "bg-action-gradient text-white" : "bg-white/95 hover:bg-white text-slate-900"
                  }`}
                  title="Cast (X)"
                >
                  <Users className="w-4 h-4" />
                </button>

                {/* Cleista's top-center loading status pill (#stageJpLoading), in the gap between the buttons, which it
                    shrinks to fit (the asset's name first) instead of covering them; a narrow stage's gap is too small, so
                    it goes under the row there (index.css .stage-status-pill), beside the cast strip while that's open and
                    under the settings panel (z-30) while that is */}
                {/* -mx-1: the row's two gaps beside an empty slot add up to one */}
                <div className="-mx-1 flex min-w-0 flex-1 justify-center">
                  {visibleStatusPill && (
                    <div
                      id="stageJpLoading"
                      role="status"
                      aria-live="polite"
                      className={`stage-status-pill ${castStripOpen ? "beside-cast" : ""} ${stageSettingsOpen ? "under-panel" : ""} pointer-events-none flex min-w-0 rounded-full bg-black/55 border border-white/20 backdrop-blur-md px-3.5 py-1 text-[13px] font-medium text-[#f1f3f4] shadow-lg whitespace-nowrap`}
                    >
                      {/* the asset's name gives way first, all of it before the line's count (which, shrinking by a fraction of a
                          pixel with it, lost its last digits to the ellipsis); a no-break space, as a flex item drops a
                          leading one */}
                      <span className="min-w-0 max-w-full shrink-0 truncate">{visibleStatusPill.text}</span>
                      {visibleStatusPill.asset && <span className="min-w-0 truncate">{`\u00a0· ${visibleStatusPill.asset}`}</span>}
                    </div>
                  )}
                </div>

                {/* Top-Right White Floating Controls: Camera Mode, Bookmark, Subtitles, Autoplay, Mute, Reader Settings, Fullscreen (phones: no Camera, Subtitles or Mute),
                    folded behind a menu button as Project SEKAI's story: a tap unfurls them leftwards from behind it, another
                    furls them back (index.css .stage-furl). Takes no taps but its buttons', so the folded row's room stays the
                    stage's */}
                <div className="relative z-30 flex shrink-0 items-center gap-2">
                  <div
                    // folded, its buttons take no focus or taps (inert set as a property, as StorySelector's drawer: React
                    // 18 has no prop for it); a callback ref, as the stage mounts after the reader
                    ref={(el) => {
                      if (el) el.inert = !stageMenuOpen;
                    }}
                    id="stageMenuButtons"
                    className="stage-furl flex items-center gap-2"
                    data-open={stageMenuOpen || undefined}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSettings((s) => ({
                          ...s,
                          cameraMode: s.cameraMode === "adv" ? "orbit" : "adv",
                        }));
                      }}
                      // phones: in the settings (the row above)
                      // on: the game's gradient, as the bookmark beside it
                      className={`h-9 px-3 rounded-full text-xs font-medium shadow-lg hidden sm:flex items-center gap-1.5 transition ${TAP_44_BARE} ${
                        settings.cameraMode === "orbit"
                          ? "bg-action-gradient text-white"
                          : "bg-white/95 hover:bg-white text-slate-900"
                      }`}
                      title="Camera"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">
                        {settings.cameraMode === "adv" ? "ADV Cam" : "3D Orbit"}
                      </span>
                    </button>

                    <button
                      type="button"
                      aria-label="Bookmark this line"
                      aria-pressed={lineBookmarked}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleBookmark(currentTurn);
                      }}
                      className={`h-9 w-9 rounded-full shadow-lg flex items-center justify-center transition ${TAP_44_BARE} ${
                        lineBookmarked
                          ? "bg-action-gradient text-white"
                          : "bg-white/95 hover:bg-white text-slate-900"
                      }`}
                      title={lineBookmarked ? "Remove bookmark (B)" : "Bookmark this line (B)"}
                    >
                      {lineBookmarked ? (
                        <BookmarkCheck className="w-4 h-4" />
                      ) : (
                        <BookmarkIcon className="w-4 h-4" />
                      )}
                    </button>

                    <button
                      type="button"
                      aria-label="Subtitles"
                      aria-pressed={settings.showSubtitles}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSubtitles();
                      }}
                      // phones: in the settings. Lit while the subtitles are off: a warning, so amber, not the accent
                      // (which here means a toggle is on)
                      className={`h-9 w-9 rounded-full shadow-lg hidden sm:flex items-center justify-center transition ${TAP_44_BARE} ${
                        settings.showSubtitles
                          ? "bg-white/95 hover:bg-white text-slate-900"
                          : "bg-amber-400 text-slate-950"
                      }`}
                      title={
                        settings.showSubtitles
                          ? "Hide subtitles (C)"
                          : "Show subtitles (C)"
                      }
                    >
                      {settings.showSubtitles ? (
                        <Captions className="w-4 h-4" />
                      ) : (
                        <CaptionsOff className="w-4 h-4" />
                      )}
                    </button>

                    <button
                      type="button"
                      aria-label="Autoplay"
                      aria-pressed={autoPlay}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleAutoPlay();
                      }}
                      className={`h-9 w-9 rounded-full shadow-lg flex items-center justify-center transition ${TAP_44_BARE} ${
                        autoPlay
                          ? "bg-action-gradient text-white"
                          : "bg-white/95 hover:bg-white text-slate-900"
                      }`}
                      title="Autoplay"
                    >
                      {autoPlay ? (
                        <Pause className="w-4 h-4 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      aria-label="Mute"
                      aria-pressed={muted}
                      onClick={(e) => {
                        e.stopPropagation();
                        setMuted((m) => !m);
                      }}
                      // phones: the header's sound button and the settings
                      className={`h-9 w-9 rounded-full shadow-lg hidden sm:flex items-center justify-center transition ${TAP_44_BARE} ${
                        muted
                          ? "bg-rose-400 text-slate-950"
                          : "bg-white/95 hover:bg-white text-slate-900"
                      }`}
                      title={muted ? "Unmute (M)" : "Mute (M)"}
                    >
                      {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                    </button>

                    <button
                      id="settingsToggleBtn"
                      type="button"
                      aria-label="Reader settings"
                      aria-haspopup="dialog"
                      aria-expanded={stageSettingsOpen}
                      onClick={(e) => {
                        e.stopPropagation();
                        setStageSettingsOpen((v) => !v);
                        setSettingsOpen(false); // one copy of the settings at a time
                      }}
                      className={`h-9 w-9 rounded-full shadow-lg flex items-center justify-center transition ${TAP_44_BARE} ${
                        stageSettingsOpen
                          ? "bg-action-gradient text-white"
                          : "bg-white/95 hover:bg-white text-slate-900"
                      }`}
                      title="Reader settings"
                    >
                      <Settings className="w-4 h-4" />
                    </button>

                    <button
                      id="fullscreenBtn"
                      type="button"
                      aria-label="Toggle fullscreen"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleFullscreen();
                      }}
                      className={`h-9 w-9 sm:w-auto sm:px-4 rounded-full bg-white/95 hover:bg-white text-slate-900 shadow-lg flex items-center justify-center transition ${TAP_44_BARE}`}
                      title={isFullscreen ? "Exit full screen" : "Full screen"}
                    >
                      {isFullscreen ? (
                        <Minimize2 className="w-4 h-4" />
                      ) : (
                        <Maximize2 className="w-4 h-4" />
                      )}
                    </button>
                  </div>

                  <button
                    id="stageMenuBtn"
                    type="button"
                    aria-label="Reader menu"
                    aria-controls="stageMenuButtons"
                    aria-expanded={stageMenuOpen}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (stageMenuOpen) closeStageSettings();
                      setStageMenuOpen((o) => !o);
                    }}
                    // above the buttons it furls, which slide out from behind it
                    className={`pointer-events-auto z-10 h-9 w-9 shrink-0 rounded-full bg-white/95 hover:bg-white text-slate-900 shadow-lg flex items-center justify-center transition ${TAP_44_BARE}`}
                    title="Menu"
                  >
                    {/* turns with the row's slide (.stage-furl's timing) */}
                    <ChevronLeft
                      aria-hidden
                      className={`w-4 h-4 stroke-[2.2] transition-transform duration-[280ms] ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none ${stageMenuOpen ? "rotate-180" : ""}`}
                    />
                  </button>
                </div>
              </div>

              {/* Cleista Fullscreen-Only Left/Right Vertical-Center Prev/Next Buttons (#stagePrev / #stageNext) */}
              {isFullscreen && (
                <>
                  <button
                    id="stagePrev"
                    type="button"
                    aria-label="Previous line"
                    disabled={currentTurnIndex === 0}
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePrev();
                    }}
                    className="cleista-stage-nav-btn cleista-stage-nav-prev"
                    title="Previous line"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    id="stageNext"
                    type="button"
                    aria-label="Next line"
                    disabled={!openingPlaying && (!stageReady || (currentTurnIndex >= scenario.turns.length - 1 && !closingAhead && !readOnWouldContinue))}
                    aria-busy={!stageReady && !openingPlaying}
                    data-opening={openingPlaying || undefined}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleNext();
                    }}
                    className="cleista-stage-nav-btn cleista-stage-nav-next"
                    title={openingPlaying ? (currentTurnIndex === 0 ? "Skip the opening" : "Skip to the text") : stageReady ? "Next line" : "Loading this line's stage…"}
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}

              {/* Cleista's on-stage settings popover (#stageSettingsPanel), from the stage's cog in and out of full screen:
                  under the buttons at the right, a title and ✕ over a body that scrolls, closed by a tap outside or Esc */}
              {stageSettingsOpen && (
                <div
                  ref={stageSettingsRef}
                  id="stageSettingsPanel"
                  role="dialog"
                  aria-label="Reader settings"
                  onClick={(e) => e.stopPropagation()}
                  className="absolute top-[3.375rem] right-3 sm:top-14 sm:right-4 z-30 flex flex-col max-w-[min(540px,calc(100%-1.5rem))] max-h-[calc(100%-3.875rem)] sm:max-h-[calc(100%-4.5rem)] overflow-hidden rounded-2xl border border-white/20 bg-black/75 backdrop-blur-xl text-xs text-slate-200 shadow-2xl"
                >
                  <div className="flex shrink-0 items-center justify-between border-b border-white/15 py-1 pl-4 pr-1">
                    <span className="text-[13px] font-medium text-white">Settings</span>
                    <button
                      type="button"
                      aria-label="Close"
                      onClick={closeStageSettings}
                      className={`h-9 w-9 rounded-full flex items-center justify-center text-white/75 hover:bg-white/10 hover:text-white transition ${TAP_44_BARE}`}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  {/* a gap, not space-y, which spaced the rows from the phone row hidden on desktop */}
                  <div className="min-h-0 overflow-y-auto overscroll-contain p-4 flex flex-col gap-3.5">
                  {/* phones: the row's sound button (the header's opens a popover first, and full screen hides it) */}
                  <button
                    type="button"
                    aria-pressed={muted}
                    onClick={() => setMuted((m) => !m)}
                    className={`sm:hidden self-start h-9 shrink-0 rounded-full border px-4 inline-flex items-center gap-2 text-[13px] font-medium transition ${TAP_44} ${
                      muted ? "border-rose-400/60 bg-rose-400/15 text-rose-200" : "border-white/20 bg-white/10 text-slate-100"
                    }`}
                  >
                    {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                    Mute
                  </button>

                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-300">Text speed:</span>
                      <GameRange
                        aria-label="Text reveal speed (1x to 5x)"
                        min={1}
                        max={5}
                        step={1}
                        value={settings.textSpeed}
                        onChange={(e) =>
                          setSettings((s) => ({
                            ...s,
                            textSpeed: parseInt(e.target.value, 10),
                          }))
                        }
                        className="w-24"
                      />
                      <span className="font-medium text-white w-6">{settings.textSpeed}x</span>
                    </div>

                    {/* full screen only, as Cleista's stage-settings-fs-only rows: outside it they're in the panel under the
                        progress bar */}
                    {isFullscreen && (
                    <>
                    <div className="flex items-center gap-2">
                      <span className="text-slate-300">Languages:</span>
                      <select
                        aria-label="Languages:"
                        value={settings.subtitleLanguages}
                        onChange={(e) => pickSubtitleLanguages(e.target.value)}
                        className="rounded-lg border border-white/20 bg-slate-900/90 px-2 py-1 text-slate-100"
                      >
                        {SUBTITLE_LANGUAGE_OPTIONS}
                      </select>
                    </div>

                    {showTranslationSubtitle && (
                    <div className="flex items-center gap-2">
                      <span className="text-slate-300">Translation:</span>
                      <select
                        aria-label="Translation source:"
                        value={settings.primaryTranslationId}
                        onChange={(e) => selectTranslation(e.target.value)}
                        className="rounded-lg border border-white/20 bg-slate-900/90 px-2 py-1 text-slate-100"
                      >
                        {scenario.translationSources.map((src) => (
                          <option key={src.id} value={src.id}>
                            {src.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    )}
                    </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.showSubtitles}
                        onChange={(e) =>
                          setSettings((s) => ({ ...s, showSubtitles: e.target.checked }))
                        }
                        className="game-check h-4 w-4 rounded"
                      />
                      <span>Show subtitles</span>
                    </label>

                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.showFurigana}
                        onChange={(e) =>
                          setSettings((s) => ({ ...s, showFurigana: e.target.checked }))
                        }
                        className="game-check h-4 w-4 rounded"
                      />
                      <span>Show Furigana</span>
                    </label>

                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.enable3DStage}
                        onChange={(e) =>
                          setSettings((s) => ({ ...s, enable3DStage: e.target.checked }))
                        }
                        className="game-check h-4 w-4 rounded"
                      />
                      <span>3D characters</span>
                    </label>
                    {freeCameraToggle}

                    <div className="flex items-center gap-2">
                      <span className="text-slate-300">3D resolution:</span>
                      <select
                        aria-label="3D resolution:"
                        value={settings.stageResolution}
                        onChange={(e) =>
                          setSettings((s) => ({
                            ...s,
                            stageResolution: e.target.value as StageResolution,
                          }))
                        }
                        className="rounded-lg border border-white/20 bg-slate-900/90 px-2 py-1 text-slate-100"
                      >
                        <option value="auto">Auto</option>
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                        <option value="ultra">Ultra</option>
                      </select>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        closeStageSettings(); // the panel opens where this popover is
                        setDiagnosticsOpen(true);
                      }}
                      className="inline-flex items-center gap-2 text-slate-300 hover:text-white"
                      title="Why playback is slow on this device: frame timings, GPU, memory (G)"
                    >
                      <Gauge className="h-4 w-4" />
                      Performance &amp; diagnostics
                    </button>
                  </div>
                  </div>
                </div>
              )}

              {/* Optional Stage Debug Info Overlay (toggled in Reading Settings) */}
              {settings.showDebugInfo && (
                <div className="absolute top-14 left-4 z-20 rounded-xl bg-slate-950/85 border border-slate-700/80 px-3 py-2 text-[11px] font-mono text-slate-200 backdrop-blur-md pointer-events-none space-y-0.5 max-w-md">
                  <div>
                    Script: <span className="text-action">{scenario.scriptId}</span> · Line{" "}
                    {currentTurn.lineNumber}/{scenario.totalTurns} (script L
                    {currentTurn.scriptLineNum})
                  </div>
                  <div>
                    BG:{" "}
                    <span className="text-slate-300">
                      {currentTurn.stateBefore.background.bgId || "none"}
                    </span>{" "}
                    ({currentTurn.stateBefore.background.comment || "—"})
                  </div>
                  <div>
                    BGM:{" "}
                    <span className="text-emerald-300">
                      {currentTurn.stateBefore.audio.bgmTitle || "none"}
                    </span>{" "}
                    · Cam: [{currentTurn.stateBefore.camera.position.join(", ")}]
                  </div>
                  {currentTurn.voiceId && (
                    <div>
                      Voice: <span className="text-purple-300">{currentTurn.voiceId}</span> (
                      {currentTurn.voiceStartSec.toFixed(2)}s–
                      {currentTurn.voiceEndSec !== null
                        ? `${currentTurn.voiceEndSec.toFixed(2)}s`
                        : "end"}
                      )
                    </div>
                  )}
                  {activeCast.map((c) => (
                    <div key={c.name} className="text-slate-300">
                      {c.nameEn}: {c.costumeId} · {c.emotion} · {c.motionId} ({c.motionDescription})
                    </div>
                  ))}
                </div>
              )}

              {/* Up next over the picture, under its buttons, everywhere (a phone, a wide screen, full screen), as the MV player
                  shows its next song (the user, 2026-12-20) */}
              {showUpNext &&
                !stageSettingsOpen &&
                (isFullscreen ? (
                  upNextCard(
                    "absolute z-30 max-w-[min(22rem,calc(100%-1.5rem))] flex left-[max(0.75rem,env(safe-area-inset-left))] top-[calc(max(0.75rem,env(safe-area-inset-top))+3.25rem)]"
                  )
                ) : shortStage ? (
                  // a phone's short stage (either way up): one compact row, so the picture stays visible; under the
                  // buttons' tap areas, and under the loading pill (z-40, under the row on a narrow stage)
                  upNextCard("absolute z-30 flex left-3 right-3 top-14 max-w-[26rem]", true)
                ) : (
                  upNextCard("absolute z-30 max-w-[min(22rem,calc(100%-1.5rem))] flex left-3 sm:left-4 top-14")
                ))}

              {/* Frameless Text-Stroke Bilingual Subtitle Overlay on Stage (exact pjsk.cleista.cc container-query scaling) */}
              {settings.showSubtitles && (
                <>
                  {showSubtitleOverlay && (
                    <div
                      onClick={handleStageOrKeyAdvance}
                      style={{
                        visibility:
                          !firstTurnReady || openingPlaying || movieShown || (!stageReady && lastTurnNavKindRef.current === "seek")
                            ? "hidden"
                            : "visible",
                        ["--sub-scale" as string]: subScale,
                      }}
                      // in orbit view a drag on the subtitles turns the camera, as on the rest of the picture (they
                      // cover most of a phone's); a tap goes through to the picture, which advances (#183)
                      className={`cleista-dialogue-overlay z-20 bg-gradient-to-t from-slate-950/75 via-slate-950/35 to-transparent ${
                        settings.cameraMode === "orbit" ? "orbit-passthrough" : "cursor-pointer"
                      } ${subFit.noRuby ? "subs-no-ruby" : ""}`}
                    >
                      {subtitleGrid(revealedChars)}
                    </div>
                  )}
                  {/* the whole line, unseen, at full size: what the fit below measures (once per line, not
                      letter by letter as it types out) */}
                  <div
                    ref={subMeasureRef}
                    aria-hidden="true"
                    style={{ visibility: "hidden", ["--sub-scale" as string]: 1 }}
                    className="cleista-dialogue-overlay pointer-events-none"
                  >
                    {subtitleGrid(9999)}
                  </div>
                </>
              )}
            </div>

            {/* 2. Cleista Middle Transport Bar */}
            <div className="px-1 py-1 flex flex-wrap items-center justify-between gap-3">
              {/* tighter below 375 px, so Prev, Next, Auto and Voice stay on one row of a 320 px phone in Poppins */}
              <div className="flex items-center gap-1.5 xs:gap-2 flex-wrap">
                <button
                  type="button"
                  aria-label="Previous line"
                  onClick={handlePrev}
                  disabled={currentTurnIndex === 0}
                  title="Previous line"
                  className={`relative inline-flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-[#0f1724] hover:bg-[#172234] px-3 sm:px-5 py-2 text-xs sm:text-sm font-medium text-slate-200 disabled:opacity-40 transition ${TAP_MIN_44}`}
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span className="hidden sm:inline">Prev</span>
                </button>

                <button
                  type="button"
                  aria-label="Next line"
                  onClick={handleNext}
                  disabled={!openingPlaying && (!stageReady || (currentTurnIndex >= scenario.turns.length - 1 && !closingAhead && !readOnWouldContinue))}
                  aria-busy={!stageReady && !openingPlaying}
                  data-opening={openingPlaying || undefined}
                  title={openingPlaying ? (currentTurnIndex === 0 ? "Skip the opening" : "Skip to the text") : stageReady ? undefined : "Loading this line's stage…"}
                  className={`relative inline-flex items-center gap-1.5 rounded-full bg-action-gradient hover:brightness-110 px-4 sm:px-6 py-2 text-xs sm:text-sm font-medium text-white shadow-[0_0_22px_var(--tw-shadow-color)] shadow-action/45 disabled:opacity-40 transition ${TAP_MIN_44}`}
                >
                  <ChevronRight className="w-4 h-4 stroke-[2.5]" />
                  <span className="hidden sm:inline">Next</span>
                </button>

                <button
                  type="button"
                  onClick={toggleAutoPlay}
                  aria-pressed={autoPlay}
                  className={`relative inline-flex items-center gap-2 rounded-full border px-3 xs:px-4 sm:px-5 py-2 text-xs sm:text-sm font-medium transition ${TAP_MIN_44} ${
                    autoPlay
                      ? "border-action bg-action/20 text-action shadow-[0_0_16px_var(--tw-shadow-color)] shadow-action/30"
                      : "border-slate-700/80 bg-[#0f1724] hover:bg-[#172234] text-slate-200"
                  }`}
                >
                  {autoPlay ? (
                    <Pause className="w-3.5 h-3.5 fill-current" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current" />
                  )}
                  Auto
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (currentTurn.voiceUrl) {
                      AudioMixer.replayVoice();
                    } else if (lineScriptVoice)
                      AudioMixer.playScriptVoice(lineScriptVoice.voiceId, lineScriptVoice.voiceUrl, lineScriptVoice.volume ?? 1);
                  }}
                  disabled={!currentTurn.voiceUrl && !lineScriptVoice}
                  className={`relative inline-flex items-center gap-2 rounded-full border border-slate-700/80 bg-[#0f1724] hover:bg-[#172234] px-3 xs:px-4 sm:px-5 py-2 text-xs sm:text-sm font-medium text-slate-200 disabled:opacity-40 transition ${TAP_MIN_44}`}
                  title="Replay current character voice line"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Voice
                </button>

                <button
                  type="button"
                  aria-pressed={lineBookmarked}
                  onClick={() => toggleBookmark(currentTurn)}
                  // phones: the stage's bookmark button (one row here, as Cleista's)
                  className={`hidden sm:inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs sm:text-sm font-medium transition ${
                    lineBookmarked
                      ? "border-action bg-action/20 text-action"
                      : "border-slate-700/80 bg-[#0f1724] hover:bg-[#172234] text-slate-200"
                  }`}
                  title={lineBookmarked ? "Remove bookmark (B)" : "Bookmark this line (B)"}
                >
                  {lineBookmarked ? (
                    <BookmarkCheck className="w-3.5 h-3.5" />
                  ) : (
                    <BookmarkIcon className="w-3.5 h-3.5" />
                  )}
                  {lineBookmarked ? "Bookmarked" : "Bookmark"}
                </button>

                <button
                  type="button"
                  aria-label="Subtitles"
                  aria-pressed={settings.showSubtitles}
                  onClick={toggleSubtitles}
                  // phones: in the settings
                  className={`hidden sm:inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs sm:text-sm font-medium transition ${
                    settings.showSubtitles
                      ? "border-slate-700/80 bg-[#0f1724] hover:bg-[#172234] text-slate-200"
                      : "border-amber-400/60 bg-amber-400/15 text-amber-200" // subtitles off: a warning, as above
                  }`}
                  title={
                    settings.showSubtitles
                      ? "Hide stage subtitles for clean screenshots (C)"
                      : "Show stage subtitles (C)"
                  }
                >
                  {settings.showSubtitles ? (
                    <Captions className="w-3.5 h-3.5" />
                  ) : (
                    <CaptionsOff className="w-3.5 h-3.5" />
                  )}
                  Subtitles
                </button>
              </div>

              {/* Story Progress Slider + Stacked Line Counter & Remaining Time + Reading Settings Toggle */}
              <div className="flex-1 min-w-[200px] flex items-center justify-end gap-3.5">
                <GameRange
                  aria-label="Story progress (drag to jump to line)"
                  min={0}
                  max={scenario.turns.length - 1}
                  value={currentTurnIndex}
                  onChange={(e) => goToTurn(parseInt(e.target.value, 10))}
                  className="flex-1 max-w-xs"
                />

                <div className="text-right leading-tight shrink-0 tabular-nums">
                  <div className="text-xs sm:text-sm font-medium text-slate-100">
                    {currentTurn.lineNumber} / {scenario.totalTurns}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {formatMmSs(remainingSec)} left
                  </div>
                </div>

                <button
                  type="button"
                  aria-label="Reading settings"
                  aria-expanded={settingsOpen}
                  onClick={() => {
                    setSettingsOpen((v) => !v);
                    setStageSettingsOpen(false); // one copy of the settings at a time
                  }}
                  className={`h-10 w-10 rounded-xl border flex items-center justify-center shrink-0 transition ${
                    settingsOpen
                      ? "border-action bg-[#162338] text-action shadow-[0_0_16px_var(--tw-shadow-color)] shadow-action/40"
                      : "border-slate-700/80 bg-[#0f1724] hover:bg-[#172234] text-slate-300"
                  }`}
                  title="Reading settings"
                >
                  <SlidersHorizontal className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* 3. Inline Collapsible Reading Settings Panel (exact pjsk.cleista.cc drawer style) */}
            {settingsOpen && (
              <div className="rounded-2xl border border-slate-800/90 bg-[#0c1420] p-4 sm:p-5 text-xs text-slate-300 shadow-xl space-y-4">
                {/* Row 1: Text speed, Languages, Translation source */}
                <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                  <div
                    className="flex items-center gap-2.5"
                    title="How fast dialogue text types out. 1x matches the game, higher is faster."
                  >
                    <span className="text-slate-400">Text speed:</span>
                    <GameRange
                      aria-label="Text reveal speed (1x to 5x)"
                      min={1}
                      max={5}
                      step={1}
                      value={settings.textSpeed}
                      onChange={(e) =>
                        setSettings((s) => ({
                          ...s,
                          textSpeed: parseInt(e.target.value, 10),
                        }))
                      }
                      className="w-28"
                    />
                    <span className="font-medium text-slate-200 w-6">
                      {settings.textSpeed}x
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-slate-400">Languages:</span>
                    <select
                      aria-label="Languages:"
                      value={settings.subtitleLanguages}
                      onChange={(e) => pickSubtitleLanguages(e.target.value)}
                      className="rounded-lg border border-slate-700/80 bg-[#111b2a] px-2.5 py-1.5 text-slate-100 font-medium"
                    >
                      {SUBTITLE_LANGUAGE_OPTIONS}
                    </select>
                  </div>

                  {showTranslationSubtitle && (
                  <div
                    className="flex items-center gap-2"
                    title="Select which community or curated translation source to display."
                  >
                    <span className="text-slate-400">Translation source:</span>
                    <select
                      aria-label="Translation source:"
                      value={settings.primaryTranslationId}
                      onChange={(e) => selectTranslation(e.target.value)}
                      className="rounded-lg border border-slate-700/80 bg-[#111b2a] px-2.5 py-1.5 text-slate-100 font-medium"
                    >
                      {scenario.translationSources.map((src) => (
                        <option key={src.id} value={src.id}>
                          {src.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  )}
                </div>

                {/* Row 2: Subtitles, Furigana, Prefetch, 3D Characters & Resolution */}
                <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.showSubtitles}
                      onChange={(e) =>
                        setSettings((s) => ({ ...s, showSubtitles: e.target.checked }))
                      }
                      className="game-check h-4 w-4 rounded"
                    />
                    <span>Show subtitles on stage</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.showFurigana}
                      onChange={(e) =>
                        setSettings((s) => ({ ...s, showFurigana: e.target.checked }))
                      }
                      className="game-check h-4 w-4 rounded"
                    />
                    <span>Show Furigana (Ruby)</span>
                  </label>

                  <div
                    className="flex items-center gap-2"
                    title="How far ahead the reader warms upcoming 3D models, motions, backgrounds, and voice/BGM/SE assets from the episode manifest."
                  >
                    <span className="text-slate-400">Prefetch:</span>
                    <select
                      aria-label="Prefetch:"
                      value={settings.prefetchMode}
                      onChange={(e) =>
                        setSettings((s) => ({
                          ...s,
                          prefetchMode: e.target.value as PrefetchMode,
                        }))
                      }
                      className="rounded-lg border border-slate-700/80 bg-[#111b2a] px-2.5 py-1.5 text-slate-100 font-medium"
                    >
                      <option value="off">Off</option>
                      <option value="next1">Next 1</option>
                      <option value="next5">Next 5</option>
                      <option value="all">All scenes</option>
                    </select>
                    {preloadProgress.total > 0 && (
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium tabular-nums ${
                          preloadProgress.tier === "done"
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                            : "border-action/30 bg-action/10 text-action"
                        }`}
                        title="Background preloader status from episode assetManifest"
                      >
                        {preloadProgress.tier === "done"
                          ? `${preloadProgress.loaded}/${preloadProgress.total} ready`
                          : `Warming ${preloadProgress.loaded}/${preloadProgress.total}`}
                      </span>
                    )}
                  </div>

                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.enable3DStage}
                      onChange={(e) =>
                        setSettings((s) => ({ ...s, enable3DStage: e.target.checked }))
                      }
                      className="game-check h-4 w-4 rounded"
                    />
                    <span>3D characters</span>
                  </label>
                  {freeCameraToggle}

                  <div className="flex items-center gap-2">
                    <span className="text-slate-400">3D resolution:</span>
                    <select
                      aria-label="3D resolution:"
                      value={settings.stageResolution}
                      onChange={(e) =>
                        setSettings((s) => ({
                          ...s,
                          stageResolution: e.target.value as StageResolution,
                        }))
                      }
                      className="rounded-lg border border-slate-700/80 bg-[#111b2a] px-2.5 py-1.5 text-slate-100 font-medium"
                    >
                      <option value="auto">Auto (match screen)</option>
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="ultra">Ultra</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => setDiagnosticsOpen((o) => !o)}
                    className="inline-flex items-center gap-1.5 text-slate-400 hover:text-white"
                    title="Why playback is slow on this device: frame timings, GPU, memory (G)"
                  >
                    <Gauge className="h-4 w-4" />
                    Performance &amp; diagnostics
                  </button>
                </div>

                <CastPanel scenario={scenario} onPickerChange={setCastPickerOpen} />

                {/* Row 3: Pause when tab hidden, Remove rounded corners, Debug info, Auto delay */}
                <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                  <label
                    className="inline-flex items-center gap-2 cursor-pointer"
                    title="Pause BGM, voice, and auto-advance when this tab is hidden, resume when you come back"
                  >
                    <input
                      type="checkbox"
                      checked={settings.pauseWhenHidden}
                      onChange={(e) =>
                        setSettings((s) => ({ ...s, pauseWhenHidden: e.target.checked }))
                      }
                      className="game-check h-4 w-4 rounded"
                    />
                    <span>Pause when tab hidden</span>
                  </label>

                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.removeRoundedCorners}
                      onChange={(e) =>
                        setSettings((s) => ({
                          ...s,
                          removeRoundedCorners: e.target.checked,
                        }))
                      }
                      className="game-check h-4 w-4 rounded"
                    />
                    <span>Remove rounded corners</span>
                  </label>

                  <label
                    className="inline-flex items-center gap-2 cursor-pointer"
                    title="Show Scenario/BGM/BG/Cast debug badges on the stage"
                  >
                    <input
                      type="checkbox"
                      checked={settings.showDebugInfo}
                      onChange={(e) =>
                        setSettings((s) => ({ ...s, showDebugInfo: e.target.checked }))
                      }
                      className="game-check h-4 w-4 rounded"
                    />
                    <span>Debug info</span>
                  </label>

                  {/* Cleista's "Automatically load the next episode" (off by default, as there) */}
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={readOn}
                      onChange={(e) => toggleReadOn(e.target.checked)}
                      className="game-check h-4 w-4 rounded"
                    />
                    <span>Read on to the next part</span>
                  </label>

                  <div className="flex items-center gap-2">
                    <span className="text-slate-400">Auto pause:</span>
                    <GameRange
                      min={0.2}
                      max={3}
                      step={0.1}
                      value={settings.autoPlayDelaySec}
                      onChange={(e) =>
                        setSettings((s) => ({
                          ...s,
                          autoPlayDelaySec: parseFloat(e.target.value),
                        }))
                      }
                      className="w-20"
                    />
                    <span className="font-mono text-slate-200">
                      {settings.autoPlayDelaySec.toFixed(1)}s
                    </span>
                  </div>

                  <ReloadLatestFilesButton
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-[#111b2a] px-2.5 py-1.5 font-medium text-slate-100 hover:bg-[#16233a]"
                    iconSize={14}
                  />
                </div>

                {/* Attribution Footer inside Settings Drawer */}
                <div className="pt-2 border-t border-slate-800/80 text-[11px] italic text-slate-400 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Japanese dictionary data from the{" "}
                    <a
                      href="https://www.edrdg.org/wiki/index.php/Main_Page"
                      target="_blank"
                      rel="noreferrer"
                      className="underline hover:text-slate-200"
                    >
                      EDRDG
                    </a>{" "}
                    JMdict / JMnedict project, used under{" "}
                    <a
                      href="https://creativecommons.org/licenses/by-sa/4.0/"
                      target="_blank"
                      rel="noreferrer"
                      className="underline hover:text-slate-200"
                    >
                      CC BY-SA 4.0
                    </a>
                    .
                  </span>
                  <button
                    type="button"
                    onClick={() => setCreditsOpen(true)}
                    className="not-italic font-medium text-action hover:underline"
                  >
                    View all translation & asset credits →
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right / Bottom Script Column */}
          <section
            aria-label="Interactive Bilingual Script"
            className={
              twoColPageLayout
                ? "xl:col-span-5 flex flex-col gap-2.5"
                : "flex flex-col gap-2.5 mt-1"
            }
          >
            {/* Cleista Script Header Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-3">
                <h2 className="text-lg font-medium text-white tracking-tight">Script</h2>
                <button
                  type="button"
                  onClick={() => setCreditsOpen(true)}
                  className="rounded-full border border-slate-700/80 bg-[#0f1724] hover:bg-[#172234] px-4 py-1.5 text-xs font-medium text-slate-200 transition"
                >
                  Credits & Sources
                </button>
                {activeTlSource && (
                  <span className="hidden sm:inline text-xs text-slate-400">
                    TL:{" "}
                    {activeTlSource.url ? (
                      <a
                        href={activeTlSource.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-action hover:underline inline-flex items-center gap-1"
                      >
                        {activeTlSource.attribution} <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : (
                      <span className="text-slate-300">{activeTlSource.attribution}</span>
                    )}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {(searchQuery || speakerFilter !== "ALL") && (
                  <span className="text-xs text-action">
                    Showing {filteredTurns.length} of {scenario.totalTurns} lines
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setTwoColTranscript((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-[#0f1724] hover:bg-[#172234] px-3 py-1 text-xs font-medium text-slate-300 transition"
                >
                  <Columns className="w-3.5 h-3.5 text-action" />
                  <span>{twoColTranscript ? "2-Col Script" : "1-Col Script"}</span>
                </button>
              </div>
            </div>

            {/* Script Listbox Container */}
            <div
              ref={scriptListRef}
              role="listbox"
              aria-label="Script"
              className={`rounded-2xl border border-slate-800/90 bg-[#0c131f] overflow-y-auto divide-y divide-slate-800/50 shadow-xl ${
                twoColPageLayout ? "max-h-[78vh]" : "max-h-[48vh]"
              }`}
            >
              {filteredTurns.map((t) => {
                const isActive = t.index === currentTurn.index;
                const tl =
                  t.translations[settings.primaryTranslationId] ||
                  Object.values(t.translations)[0] || {
                    speaker: t.speakerEn,
                    text: "",
                  };
                const prevTurn = t.index > 0 ? scenario.turns[t.index - 1] : null;
                const sceneChanged =
                  !prevTurn ||
                  prevTurn.stateBefore.background.bgId !==
                    t.stateBefore.background.bgId ||
                  prevTurn.stateBefore.background.comment !==
                    t.stateBefore.background.comment;
                const sceneCommentJp = t.stateBefore.background.comment;
                // (machine translation of the game's names: src/i18n/storyTerms.ts)
                const sceneCommentEn = sceneCommentJp ? storyTerms.background(sceneCommentJp) : "";

                return (
                  <React.Fragment key={t.index}>
                    {/* Bilingual Scene Change Header (✦ Location EN | ✦ Location JP) */}
                    {sceneChanged && sceneCommentJp && (
                      <div
                        role="option"
                        aria-selected={false}
                        onClick={() => goToTurn(t.index)}
                        className={`bg-[#0e1726]/90 px-4 py-2.5 text-xs text-slate-400 cursor-pointer hover:bg-slate-800/40 grid gap-3 ${
                          twoColTranscript ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"
                        }`}
                      >
                        <div className="flex items-center gap-2 font-medium text-slate-300">
                          <Sparkles className="w-3.5 h-3.5 text-action shrink-0" />
                          {/* a background with no English yet stays the game's Japanese, marked so */}
                          <span lang={sceneCommentEn === sceneCommentJp ? "ja" : undefined}>{sceneCommentEn}</span>
                        </div>
                        {twoColTranscript && (
                          <div lang="ja" className="flex items-center justify-between gap-2 md:pl-3 font-jp text-slate-300">
                            <span className="inline-flex items-center gap-2">
                              <Sparkles className="w-3.5 h-3.5 text-action shrink-0" />
                              {sceneCommentJp}
                            </span>
                            {t.stateBefore.audio.bgmTitle && (
                              <span className="text-[11px] text-slate-400">
                                ♪ {t.stateBefore.audio.bgmTitle}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Dialogue Row */}
                    <div
                      ref={isActive ? activeRowRef : null}
                      role="option"
                      aria-selected={isActive}
                      onClick={() => goToTurn(t.index)}
                      className={`group/row px-4 py-3.5 cursor-pointer transition flex items-start gap-3.5 ${
                        isActive
                          ? "bg-action/15 border-l-4 border-l-action"
                          : "hover:bg-slate-800/35"
                      }`}
                    >
                      {/* Character Avatar */}
                      <div className="flex items-center gap-2 shrink-0 pt-0.5">
                        {t.iconUrl ? (
                          <img
                            src={t.iconUrl}
                            alt={t.speakerEn}
                            className="w-10 h-10 rounded-full object-cover border border-slate-700/80 bg-slate-800"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-full bg-slate-800/80 border border-slate-700 flex items-center justify-center text-xs font-medium text-slate-400">
                            #{t.lineNumber}
                          </div>
                        )}
                      </div>

                      {/* Dual-Column or Single-Column Dialogue Text */}
                      <div
                        className={`flex-1 min-w-0 grid gap-3 ${
                          twoColTranscript ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"
                        }`}
                      >
                        {/* Left: Translated Column */}
                        <div>
                          <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                            <span
                              className="text-xs font-medium"
                              style={{ color: t.characterColor || "#94a3b8" }}
                            >
                              {tl.speaker || t.speakerEn || "Narration"}
                            </span>
                            {t.voiceTotalParts > 1 && (
                              <span
                                className="rounded-full bg-action/15 border border-action/30 px-2 py-0.2 text-[10px] text-action font-mono"
                                title={`Shared voice clip ${t.voiceId} (${t.voiceStartSec.toFixed(
                                  2
                                )}s – ${
                                  t.voiceEndSec !== null
                                    ? `${t.voiceEndSec.toFixed(2)}s`
                                    : "end"
                                })`}
                              >
                                Voice {t.voicePart}/{t.voiceTotalParts}
                              </span>
                            )}
                          </div>
                          <p className="text-sm text-slate-200 whitespace-pre-wrap leading-relaxed">
                            {tl.text}
                          </p>
                        </div>

                        {/* Right: Official Japanese Column */}
                        <div lang="ja" className="font-jp border-t md:border-t-0 md:border-l border-slate-800/70 pt-2 md:pt-0 md:pl-3">
                          <div className="flex items-center justify-between gap-2 mb-0.5">
                            <span
                              className="text-xs font-medium"
                              style={{ color: t.characterColor || "#94a3b8" }}
                            >
                              {t.speakerJp || "ナレーション"}
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                                #{t.lineNumber} · {formatMmSs(t.timestampSec)}
                              </span>
                              <button
                                type="button"
                                aria-label={turnBookmarks.has(t.index) ? `Remove bookmark on line ${t.lineNumber}` : `Bookmark line ${t.lineNumber}`}
                                aria-pressed={turnBookmarks.has(t.index)}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleBookmark(t);
                                }}
                                className={`rounded p-0.5 transition focus:opacity-100 ${
                                  turnBookmarks.has(t.index)
                                    ? "text-action"
                                    : // hidden until the row is hovered, and not clickable while hidden (a
                                      // tap on a touch screen goes to the row)
                                      "text-slate-500 opacity-0 pointer-events-none group-hover/row:opacity-100 group-hover/row:pointer-events-auto hover:text-action"
                                }`}
                                title={turnBookmarks.has(t.index) ? "Remove bookmark" : "Bookmark this line"}
                              >
                                {turnBookmarks.has(t.index) ? (
                                  <BookmarkCheck className="w-3.5 h-3.5" />
                                ) : (
                                  <BookmarkIcon className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </span>
                          </div>
                          <JapaneseLookupText
                            tokens={t.tokensJp}
                            text={t.textJp}
                            lexicon={scenario.lexicon ?? {}}
                            tags={scenario.lexTags ?? {}}
                            showFurigana={settings.showFurigana}
                            hoverDelayMs={220}
                            clickToPin={true}
                            className="text-sm text-slate-200"
                          />
                        </div>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}

              {/* Episode Navigation Footer inside Script Listbox */}
              {(prevEpisode || footerNext || upNext) && (
                <div className="bg-[#0e1726] p-4 flex flex-wrap items-center justify-between gap-3">
                  {prevEpisode ? (
                    <button
                      type="button"
                      onClick={() => setActiveScriptId(prevEpisode.scriptId)}
                      className="rounded-xl border border-slate-700/80 bg-[#131f33] hover:bg-[#1a2942] px-4 py-2.5 text-left text-xs transition"
                    >
                      <div className="text-slate-400">← Previous Part</div>
                      <div className="font-medium text-slate-100 mt-0.5">
                        {prevEpisode.seriesTitleEn} · {prevEpisode.partTitleEn}
                      </div>
                    </button>
                  ) : (
                    <div />
                  )}
                  {/* what Up next offers (the story's timeline): a Fes×LIVE streamed in between and the next part beside it,
                      so the reader can step on either way; else the catalog's next part */}
                  {(upNext?.kind === "live" || footerNext) && (
                    <div className="ml-auto flex flex-wrap justify-end gap-3">
                      {/* a live streamed in between that can't be watched: said here too (the compact Up next has no room) */}
                      {!!upNextFound?.passed.length && (
                        <div className="basis-full text-right text-[11px] text-slate-400">
                          After {upNextFound.passed.map((l) => liveName(l.name)).join(", ")} (not in the 3D viewer)
                        </div>
                      )}
                      {upNext?.kind === "live" && (
                        <a
                          {...targetAttrs(liveTarget(upNext.live)!)}
                          className="rounded-xl border border-action/50 bg-action/15 hover:bg-action/25 px-4 py-2.5 text-right text-xs transition"
                        >
                          <div className="flex items-center justify-end gap-1 text-action">
                            Fes×LIVE{liveTarget(upNext.live)?.external ? <> · YouTube<ExternalLink className="h-3 w-3" aria-hidden /></> : " →"}
                          </div>
                          <div lang={isJapanese(liveName(upNext.live.name)) ? "ja" : undefined} className="font-jp font-medium text-white mt-0.5">{liveName(upNext.live.name)}</div>
                        </a>
                      )}
                      {footerNext && (
                        <button
                          type="button"
                          onClick={() => openPart(footerNext.scriptId)}
                          className={`rounded-xl border px-4 py-2.5 text-right text-xs transition ${
                            upNext?.kind === "live"
                              ? "border-slate-700/80 bg-[#131f33] hover:bg-[#1a2942]"
                              : "border-action/50 bg-action/15 hover:bg-action/25"
                          }`}
                        >
                          <div className={upNext?.kind === "live" ? "text-slate-400" : "text-action"}>Next Part →</div>
                          <div className="font-medium text-white mt-0.5">
                            {footerNext.seriesTitleEn} · {footerNext.partTitleEn}
                          </div>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
      </main>

      {bookmarksOpen && (
        <BookmarksPanel
          library={library}
          catalog={catalog}
          onOpen={openLine}
          onClose={() => setBookmarksOpen(false)}
        />
      )}

      {creditsOpen && (
        <CreditsPanel
          translationSources={scenario.translationSources}
          episodeTitle={`${scenario.episode.seriesTitleEn} · ${scenario.episode.partTitleJp}`}
          onClose={() => setCreditsOpen(false)}
        />
      )}
      {nav.menu}
    </div>
  );
}

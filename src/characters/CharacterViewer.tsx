import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  Aperture, Bone, Bookmark, Check, ChevronDown, Copy, Download, Focus, ImagePlus, Keyboard, Link2, Loader2, Lock, Move, Pause, Pencil, PersonStanding, Play, Plus, Repeat,
  RotateCcw, Search, Share2, Shirt, Smile, Star, Theater, Trash2, Users, X,
} from "lucide-react";
import { HomeLink } from "../components/HomeLink";
import { PHONE_BAR_SPACE, useSiteNav } from "../home/HomeNav";
import { useSideScrollRow } from "../components/scrollCarousel";
import { MemberBadge } from "../components/MemberBadge";
import { ShortcutsDialog, type MouseHint, type ShortcutGroup } from "../live/ShortcutsDialog";
import { copyText } from "../components/copyText";
import { assetUrl } from "../remoteAssets";
import { MEMBER_COLORS } from "../live/memberColors";
import { isTouch } from "../live/touch";
import { LENS_STEPS, RATIOS, formatMm, fovToMm, lensStepToMm, mmToFov, mmToLensStep } from "../live/photo";
import { canCopyPng, captureStagePng, frameCrop, type ShotRegion } from "../live/screenshot";
import { characterOf, faceOf, loadCostumeCatalog, outfitOf, rigKey, type CatalogCostume, type CostumeCatalog } from "../live/wardrobe";
import { CharacterStage, DEFAULT_FOV, FLOOR_LIMITS, LEVEL_FLOOR, type Angle, type CanvasLine, type Floor, type Place, type Shot, type StageStatus } from "./characterStage";
import { liveAudioUrl, loadLive, type LiveInfo } from "./performance";
import { assignParts, joinPart, switchPart } from "./group";
import { GroupPlaces } from "./groupControls";
import { liveByChapter, type LiveSong } from "../live/setlist";
import { dataUrl } from "../remoteAssets";
import { BACKGROUNDS, DEFAULT_BACKGROUND, TOP_BACKGROUNDS, TRANSPARENT_BACKGROUND, UNITS, cardUrl, castMember, plateUrl, signatureOf, unitLogoUrl, type CastMember } from "./cast";
import { buildLink, parseLink, type LinkState, type OtherMember } from "./link";
import { CONCERT_STAGES, LIVE_ROOM, ROOMS, storySetLinkId } from "./room";
import type { LiveCamera } from "./liveSetting";
import { STORY_SETS } from "./storySets";
import { OWN_BACKGROUND, keepOwnPicture, ownPicture } from "./ownPicture";
import { countBackground, countFail, countOwnUpload, reportContextLost } from "./viewerReport";
import type { StoryIndex, StoryIndexSeries } from "../types/storyIndex";
import { MAX_SCENES, forgetLastScene, keepLastScene, lastScene, savedScenes, storeScenes, type SavedScene } from "./scenes";
import { deleteLook, saveLook, useFavourites, useLooks, type SavedLook } from "./favourites";
import { SceneHistory, sceneState, useUndoKeys, type SceneMember, type SceneState } from "./sceneHistory";
import { LooksRow, StarButton, UndoButtons } from "./LookParts";
import { LineOptions, LinePreview, LineThumb, MoreSaves, decorateWithLine, lineToDraw, useLineState } from "./SaveTools";
import { LightPicker, PosePanel, VoiceList } from "./LightVoicePose";
import type { LightId } from "./lightPresets";
import { samePose, type Pose } from "./poseEdit";
import { VoicePlayer, voiceLip } from "./voiceLines";
import type { StoryLines } from "./storyLine";

/**
 * The character viewer (characters.html): one character in 3D, outside a story or a live. Pick her and an outfit
 * (the choreo viewer's costumes, public/data/live_costumes.json), play one of the game's story motions, choose her
 * expression and the story background behind her, frame the shot, then save a picture or copy a link that opens the
 * same scene.
 *
 * The page wears her: the game's member card, name plate and unit logos (cast.ts), her member colour as the accent,
 * and the game's light, round-cornered windows (its home menu's `ui_homemenu_contentwindow_kado60`) over the stage.
 * Phones first: the stage fills the screen, the play bar floats over its foot (YouTube's: tap the picture to hide or
 * show the controls) and the sections open as a sheet above the tabs; on a wide screen they open in a window beside
 * a rail of tabs. Shots fit the part of the stage the controls leave open.
 */

/** The sections (the tabs), and Edit pose's window (opened from its button over the stage). */
type Panel = "character" | "outfit" | "motion" | "face" | "view" | "save" | "pose";

const PANELS: { id: Panel; label: string; icon: typeof Users }[] = [
  { id: "character", label: "Member", icon: Users },
  { id: "outfit", label: "Outfit", icon: Shirt },
  { id: "motion", label: "Motion", icon: PersonStanding },
  { id: "face", label: "Face", icon: Smile },
  { id: "view", label: "View", icon: Aperture },
  { id: "save", label: "Save", icon: Download },
];

/** The windows' widths on a wide screen: the pickers with pictures get room for big tiles. */
const PANEL_WIDTH: Record<Panel, string> = {
  character: "min(30rem, 42vw)",
  outfit: "min(46rem, 56vw)",
  motion: "26rem",
  face: "min(34rem, 46vw)",
  view: "min(30rem, 40vw)",
  save: "24rem",
  pose: "24rem",
};
const panelLabel = (p: Panel) => (p === "pose" ? "Edit pose" : PANELS.find((x) => x.id === p)?.label);

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
const SHOTS: { id: Shot; label: string }[] = [
  { id: "full", label: "Full body" },
  { id: "upper", label: "Upper body" },
  { id: "face", label: "Face" },
];
/** With others on the stage: a shot of all of them. */
const EVERYONE: { id: Shot; label: string } = { id: "all", label: "Everyone" };
const ANGLE_LABELS: { id: Angle; label: string }[] = [
  { id: "front", label: "Front" },
  { id: "left", label: "¾ left" },
  { id: "right", label: "¾ right" },
  { id: "side", label: "Side" },
  { id: "back", label: "Back" },
  { id: "above", label: "Above" },
  { id: "below", label: "Below" },
];
/** Lens stops: the usual primes. */
const LENS_STOPS = [14, 24, 35, 50, 85, 135, 200];
const MOTIONS_SHOWN = 120;
/** A recorded performance: the live, the song's place in its setlist, the performer. */
type PerfChoice = { live: string; song: number; by: number };
/**
 * A live's song on the stage, danced by several: each member's part (her actor id: the performer whose recording she
 * dances), all on the song's one audio and clock. `at`: everyone (re)starts there (a song picked); null: only who
 * joined or changed part comes on, at the song's clock.
 */
type GroupLive = { live: string; song: number; parts: Record<string, number>; at: number | null };
/** Arrow keys: a step right and forward as the camera sees the floor. */
/** A member on the stage who isn't selected: what the page shows of her when she is (MemberRecord, the selected's state). */
interface MemberRecord {
  worn: string | null;
  motion: { id: string; intro: boolean; signature: boolean } | null;
  expression: string | null;
  blink: boolean;
}

/** A link's other member as the page keeps her: her own motion, else her standing pose (which follows her costume). */
function otherRecord(o: OtherMember): MemberRecord {
  const cid = characterOf(faceOf(o.worn));
  return {
    worn: o.worn,
    motion: o.motion ? { ...o.motion, signature: false } : { ...signatureOf(cid), signature: true },
    expression: o.expression,
    blink: o.blink,
  };
}

/** The most members on the stage at once: each is a costume, its cloth and its motion (Cleista's viewer allows 2, 4 or 6 by its graphics setting). */
const MAX_MEMBERS = isTouch() ? 3 : 6;

/** Undo's modifier as this keyboard writes it. */
const MOD_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
/** The keyboard shortcuts dialog's rows: the key handler in CharacterViewer is the source of truth. */
const SHORTCUTS: ShortcutGroup[] = [
  {
    title: "Playback",
    rows: [
      { what: "Play / pause", keys: [["Space"], ["K"]] },
      { what: "Back / forward a frame (pauses)", keys: [[","], ["."]] },
    ],
  },
  {
    title: "Where she stands",
    rows: [
      { what: "Move her (as the camera sees it)", keys: [["←"], ["→"], ["↑"], ["↓"]] },
      { what: "Turn her", keys: [["Q"], ["E"]] },
      { what: "Lift / lower her", keys: [["PgUp"], ["PgDn"]] },
      { what: "Bigger steps", keys: [["Shift"]] },
    ],
  },
  {
    title: "General",
    rows: [
      // (useUndoKeys in sceneHistory.ts)
      { what: "Undo", keys: [[MOD_KEY, "Z"]] },
      { what: "Redo", keys: [["Shift", MOD_KEY, "Z"]] },
      { what: "Close the window", keys: [["Esc"]] },
      { what: "Keyboard shortcuts", keys: [["?"]] },
    ],
  },
];
const MOUSE_HINTS: MouseHint[] = [
  { view: "The view", gestures: "Drag to turn round her, scroll to zoom, right-drag or Shift-drag to slide" },
  { view: "A member", gestures: "Click her to choose her and turn Move on" },
  { view: "With Move on", gestures: "Drag her to move her, the ring at her feet or round the four arrows to turn her, the arrows beside her to lift her" },
];
/** A setting kept in this browser (on unless set off); storage off or full leaves it as it is, as scenes.ts does. */
function storedFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) !== "0";
  } catch {
    return true;
  }
}
function storeFlag(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? "1" : "0");
  } catch {
    // storage off or full: kept for this visit
  }
}

/** Shown when Move comes on (its button, or a click on a member). */
const MOVE_HINT = "Drag her or the four arrows to move her, either ring to turn her, the up and down arrows to lift her";
/** Shown when something would move a member with places locked. */
const LOCKED_HINT = "Places are locked: unlock them in View";

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
const thumbUrl = (id: string) => assetUrl(`/assets/live/costume-thumb/${id}.webp`);
/** A background's picker tile (scripts/make_background_thumbs.py): 256 x 144, where the background is about 1940 x 1100. */
const bgThumbUrl = (id: string) => assetUrl(`/assets/story/backgrounds/thumbs/${id}.webp`);
/** A 3D room's picker tile (scripts/render_room_thumbs.mjs): 256 x 144, the room from the front without her. */
const roomThumbUrl = (id: string) => assetUrl(`/assets/3d/room_thumbs/${id}.webp`);
/** The Room section's tiles: the With×MEETS rooms, then the story's sets by kind (storySets.ts). */
const ROOM_GROUPS: { label: string; rooms: { id: string; name: string }[] }[] = [
  { label: "With×MEETS", rooms: ROOMS },
  { label: "Fes×LIVE stages", rooms: CONCERT_STAGES },
  ...[...new Set(STORY_SETS.map((x) => x.group))].map((g) => ({
    label: g,
    rooms: STORY_SETS.filter((x) => x.group === g).map((x) => ({ id: storySetLinkId(x), name: x.name })),
  })),
];

/** Text and lines on the light windows (docs/ui.md's ink, and a grey at 5.9:1 on white). */
const WINDOW = "bg-white text-[#1b2230]";
const SOFT_TEXT = "text-[#5b6474]";
const RULE = "border-[#e3e6ec]";

interface MotionInfo {
  id: string;
  /** null for a few the scenario build found no name for */
  description: string | null;
  characters: string[];
  count: number;
}

let motionsPromise: Promise<MotionInfo[]> | null = null;
/** The story motions' names and who uses them (3d/metadata/motions.json, from the scenario build), most used first. */
function loadMotionList(): Promise<MotionInfo[]> {
  motionsPromise ??= fetch(assetUrl("/assets/3d/metadata/motions.json"))
    .then((r) => {
      if (!r.ok) throw new Error(`motions.json: HTTP ${r.status}`);
      return r.json() as Promise<MotionInfo[]>;
    })
    .then((list) => [...list].sort((a, b) => b.count - a.count));
  motionsPromise.catch(() => (motionsPromise = null));
  return motionsPromise;
}

let storyBgsPromise: Promise<{ series: StoryIndexSeries[]; parts: Record<string, string[]> }> | null = null;
/**
 * The story's chapters (story_index.json: each with its parts, in the game's order) and each part's backgrounds
 * (story_backgrounds.json, scripts/make_background_thumbs.py: their numbers, as the part first shows them), for the
 * background picker's chapter filter.
 */
function loadStoryBackgrounds() {
  const json = (name: string) => fetch(dataUrl(name)).then((r) => {
    if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
    return r.json();
  });
  storyBgsPromise ??= Promise.all([json("story_index.json"), json("story_backgrounds.json")])
    .then(([index, parts]: [StoryIndex, Record<string, string[]>]) => ({ series: index.series, parts }));
  storyBgsPromise.catch(() => (storyBgsPromise = null));
  return storyBgsPromise;
}

/** A motion's thumbnail: its length (s) and how many frames its strip has. */
type MotionThumb = [seconds: number, frames: number];
let thumbsPromise: Promise<Record<string, MotionThumb>> | null = null;
/**
 * The motions that have a thumbnail (3d/motion_thumbs/<id>.webp, scripts/render_motion_thumbs.mjs), with each one's
 * length and frame count; none if it can't load (the list goes on without them).
 */
function loadMotionThumbs(): Promise<Record<string, MotionThumb>> {
  thumbsPromise ??= fetch(assetUrl("/assets/3d/motion_thumbs/index.json"))
    .then((r): Promise<Record<string, MotionThumb | number>> | Record<string, never> => (r.ok ? r.json() : {}))
    // a bare length is the first 8-frame render's
    .then((index) => Object.fromEntries(Object.entries(index).map(([id, v]): [string, MotionThumb] => [id, typeof v === "number" ? [v, 8] : v])))
    .catch(() => ({}));
  return thumbsPromise;
}

/** A character's outfit when she's picked: the one she wore in the latest live, else any she can wear. */
function defaultCostume(catalog: CostumeCatalog, cid: number): string | null {
  const options = catalog.costumes.filter((c) => c.characterId === cid && c.exported);
  const latest = (c: CatalogCostume) => c.wornIn.map((l) => l.slice(l.indexOf("-") + 1)).sort().pop() ?? "";
  const recent = options.filter((c) => c.wornIn.length).sort((a, b) => latest(b).localeCompare(latest(a)))[0];
  return (recent ?? options[0])?.id ?? null;
}

/** A costume's name: its masterdata series in English, and in Japanese. */
function costumeLabel(catalog: CostumeCatalog | null, id: string): { en: string; ja: string } {
  const c = catalog?.costumes.find((x) => x.id === id);
  const series = c ? catalog!.series[String(c.seriesId)] : undefined;
  return { en: series?.en ?? c?.nameJa ?? id.replace("3d_costume_", ""), ja: series?.ja ?? c?.nameJa ?? "" };
}

/** An expression's key in words: `expression_laugh-close` -> "laugh, eyes closed". */
function expressionWords(key: string): string {
  const words = key.replace(/^expression_/, "").replace(/laught/g, "laugh").replace(/samile/g, "smile").split("-");
  const out: string[] = [];
  for (const w of words) {
    if (w === "close") out.push("eyes closed");
    else if (w === "l" || w === "r") out.push(w === "l" ? "left" : "right");
    else if (/^\d+$/.test(w)) out.push(String(Number(w)));
    else out.push(w);
  }
  return out.join(" ");
}

/** m:ss.s: story motions run a few seconds. */
const fmtTime = (s: number) => {
  const t = Math.max(0, Math.floor(s * 10) / 10);
  return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
};

/**
 * Her colour as CSS variables: --mc itself, --mc-on for text on it (ink or white, whichever reads better), --mc-deep
 * for outlines and text on the white windows (darkened until it has 3:1 against white: Kosuzu's yellow has 1.4:1), and
 * --mc-soft, a light tint for picture tiles.
 */
function memberTheme(hex: string): React.CSSProperties {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lum = ([r, g, b]: number[]) => {
    const f = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const mix = (a: number[], b: number[], k: number) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
  const css = (c: number[]) => `rgb(${c.join(" ")})`;
  const c = rgb(hex);
  const ink = rgb("#1b2230");
  let deep = c;
  for (let k = 0.1; contrast(lum(deep), 1) < 3 && k <= 1; k += 0.1) deep = mix(c, ink, k);
  return {
    "--mc": css(c),
    "--mc-on": contrast(lum(c), lum(ink)) >= contrast(lum(c), 1) ? css(ink) : "#ffffff",
    "--mc-deep": css(deep),
    "--mc-soft": css(mix(c, [255, 255, 255], 0.84)),
  } as React.CSSProperties;
}

export default function CharacterViewer() {
  const boxRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLElement>(null);
  const tabsRef = useRef<HTMLElement>(null);
  const [stage, setStage] = useState<CharacterStage | null>(null);
  const [glError, setGlError] = useState<string | null>(null);
  /** The browser took the 3D view away (#320): a message and Reload over the stage. */
  const [glLost, setGlLost] = useState(false);
  // what was on when it went (the report says)
  const roomRef = useRef<string | null>(null);
  const backgroundRef = useRef<string | null>(null);
  // a link, else the scene the viewer was left on (kept in the browser), else Kaho on her own
  const resumed = useMemo(() => (window.location.search ? null : lastScene()), []);
  const initial = useMemo(() => parseLink(new URLSearchParams(resumed ?? window.location.search)), [resumed]);
  /** Leaving for a fresh start: the scene isn't kept on the way out. */
  const startingOver = useRef(false);
  const [catalog, setCatalog] = useState<CostumeCatalog | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [worn, setWorn] = useState<string | null>(initial.worn);
  /** The motion; `signature`: her own pose, which follows her when another character is picked. */
  const [motion, setMotion] = useState<{ id: string; intro: boolean; signature: boolean } | null>(
    initial.motion ? { ...initial.motion, signature: false } : null,
  );
  /**
   * The live's song on the stage and who dances which part (the story motions stay for when they leave it); set up
   * with the stage (a link's parts are by its members' places in the bar).
   */
  const [group, setGroup] = useState<GroupLive | null>(null);
  /** The song's live and setlist entry once its performances are on (the audio, the play bar's title). */
  const [liveOn, setLiveOn] = useState<{ info: LiveInfo; song: LiveSong } | null>(null);
  const liveOnRef = useRef(liveOn);
  liveOnRef.current = liveOn;
  const [moveMode, setMoveMode] = useState(false);
  /** Lock places: drags, keys and the handles leave everyone where she is. */
  const [locked, setLocked] = useState(initial.locked);
  /** Counts the page's own placings (a live's formation, Line up), for the address bar to write the places again. */
  const [placed, setPlaced] = useState(0);
  /** The floor grid while moving her, on unless turned off (kept for the next visit). */
  const [floorGrid, setFloorGrid] = useState(() => storedFlag("characters:floor-grid"));
  /** The lens keeps her size on the screen (a dolly zoom: CharacterStage.setLens), unless turned off (View). */
  const [keepSize, setKeepSize] = useState(() => storedFlag("characters:keep-size"));
  const [fanCam, setFanCam] = useState(initial.fanCam);
  /** A performance's own camera as the view (the stream's switcher, or the song's camera), while one plays. */
  const [liveCam, setLiveCam] = useState<LiveCamera | null>(initial.liveCam ?? null);
  const [motionLabel, setMotionLabel] = useState("");
  const audioRef = useRef<HTMLAudioElement>(null);
  const [expression, setExpression] = useState<string | null>(initial.expression);
  /** A picture of the viewer's own to stand the members in front of (ownPicture.ts): a link's bg=own without one shows the default. */
  const [own, setOwn] = useState(ownPicture);
  const [background, setBackground] = useState<string | null>(() => initial.background === OWN_BACKGROUND && !own ? DEFAULT_BACKGROUND : initial.background);
  /** The floor's height and tilt, to sit the members on the background picture's floor. */
  const [floor, setFloor] = useState<Floor>(initial.floor);
  /** A With×MEETS room around the members (the picture comes back when it's left), and the one still loading. */
  const [room, setRoom] = useState<string | null>(initial.room);
  roomRef.current = room;
  backgroundRef.current = background;
  const [roomLoading, setRoomLoading] = useState<string | null>(null);
  /** Matching the floor to the picture (FloorMatch): the floor and lens before, for Cancel. */
  const [matching, setMatching] = useState<{ floor: Floor; fov: number } | null>(null);
  const [blink, setBlink] = useState(initial.blink);
  /** The light the members are drawn in (lightPresets.ts). */
  const [light, setLight] = useState<LightId>(initial.light);
  /** Counts changes to the members' bent joints (the stage keeps them, as their places): the address bar follows. */
  const [poseRev, setPoseRev] = useState(0);
  /** The joint Edit pose's gizmo is on. */
  const [poseJoint, setPoseJoint] = useState<string | null>(null);
  /** Her voice line playing (its index in her story lines) and the one loading (VoiceList). */
  const voicePlayer = useRef<VoicePlayer | null>(null);
  const [voiceOn, setVoiceOn] = useState<{ playing: number | null; loading: number | null }>({ playing: null, loading: null });
  const [status, setStatus] = useState<StageStatus>("loading");
  const [expressions, setExpressions] = useState<{ key: string; label: string }[]>([]);
  // `open=outfit` (the front page's "All her outfits") opens on a window
  const [panel, setPanel] = useState<Panel | null>(() => {
    const open = new URLSearchParams(window.location.search).get("open");
    return PANELS.find((p) => p.id === open)?.id ?? null;
  });
  /** The keyboard shortcuts dialog (? or the keyboard button, as the choreo viewer has it). */
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [chrome, setChrome] = useState(true);
  const navShown = chrome || !!panel;
  const nav = useSiteNav("characters", { enabled: navShown });
  // a link's own view isn't one of the shots
  const [framing, setFraming] = useState<{ shot: Shot | null; angle: Angle | null }>(
    initial.shot ?? (initial.view ? { shot: null, angle: null } : { shot: "full", angle: "front" }),
  );
  const [fov, setFov] = useState(initial.shot ? DEFAULT_FOV : (initial.view?.fov ?? DEFAULT_FOV));
  const [ratio, setRatio] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  /** Where the play bar's centre goes: the middle of the stage the window and rail leave open (CSS px). */
  const [barCentre, setBarCentre] = useState<number | null>(null);
  /** On a phone with a sheet open, the play bar sits on the sheet: its distance from the bottom (CSS px). */
  const [barBottom, setBarBottom] = useState<number | null>(null);
  const cid = worn ? characterOf(faceOf(worn)) : null;
  const member = cid !== null ? castMember(cid) : undefined;
  const colour = (cid !== null && MEMBER_COLORS[cid]) || "#65defc";
  const theme = useMemo(() => memberTheme(colour), [colour]);
  const firstShow = useRef(true);
  /** The link's clock, for whichever motion or performance comes on first. */
  const linkTime = useRef(initial.time);
  const takeLinkTime = () => {
    const t = linkTime.current ?? 0;
    linkTime.current = null;
    return t;
  };

  /**
   * The members on the stage (the stage's actor ids) and the costume each wears, for the bar of faces. The page's
   * own state (worn, motion, expression, blink) is the selected member's; the others' wait in `records`, swapped in
   * when one is chosen (as Cleista's viewer keeps a record per member on stage).
   */
  const [members, setMembers] = useState<{ id: string; worn: string | null }[]>([{ id: "m1", worn: initial.worn }]);
  const [selId, setSelId] = useState("m1");
  const selRef = useRef(selId);
  selRef.current = selId;
  /** The chosen member's costume, for a stage made again (a hot reload) to start her in. */
  const selWorn = useRef(worn);
  selWorn.current = worn;
  const records = useRef(new Map<string, MemberRecord>());
  /** Picking a member in the Member window adds her to the stage instead of changing the selected one. */
  const [adding, setAdding] = useState(false);
  /** A member chosen or added: her motion is put back as it was (the stage already plays it), not started again. */
  const restoring = useRef(false);
  /** A member just added: her face starts on its smile once her costume is on (as the first one's does). */
  const smileNext = useRef(false);
  useEffect(() => {
    setMembers((ms) => ms.map((m) => (m.id === selId && m.worn !== worn ? { ...m, worn } : m)));
  }, [worn, selId]);

  const record = (): MemberRecord => ({ worn, motion, expression, blink });
  const restore = (r: MemberRecord) => {
    restoring.current = true;
    setWorn(r.worn);
    setMotion(r.motion);
    setExpression(r.expression);
    setBlink(r.blink);
  };
  /** The chosen member's part in the live on the stage, if she dances it. */
  const perfChoice = useMemo<PerfChoice | null>(
    () => (group && group.parts[selId] !== undefined ? { live: group.live, song: group.song, by: group.parts[selId] } : null),
    [group, selId],
  );
  const membersRef = useRef(members);
  membersRef.current = members;
  /** Each member on the stage and her character (the face shown), in the bar's order. */
  const memberCids = (list = membersRef.current) =>
    list.map((m) => {
      const w = m.id === selRef.current ? selWorn.current : m.worn;
      return { id: m.id, cid: w ? characterOf(faceOf(w)) : null };
    });
  /** A member leaves the live (picked a story motion, or left the stage); the last one out ends it. */
  const dropPart = (id: string) =>
    setGroup((g) => {
      if (!g || g.parts[id] === undefined) return g;
      const parts = { ...g.parts };
      delete parts[id];
      return Object.keys(parts).length ? { ...g, parts, at: null } : null;
    });
  const selectMember = (id: string) => {
    if (!stage || id === selId) return;
    const next = records.current.get(id);
    if (!next) return;
    records.current.set(selId, record());
    records.current.delete(id);
    stage.select(id);
    setSelId(id);
    restore(next);
  };
  const selectRef = useRef(selectMember);
  selectRef.current = selectMember;
  const addMember = (next: number) => {
    setAdding(false);
    if (!stage || !catalog || members.length >= MAX_MEMBERS) return;
    const costume = defaultCostume(catalog, next);
    if (!costume) return;
    records.current.set(selId, record());
    const id = stage.addMember();
    const list = [...members, { id, worn: costume }];
    setMembers(list);
    // a live on: she dances her own part of it, else one no one dances (else her standing pose)
    const g = group;
    if (g) {
      void loadLive(g.live).then((info) => {
        const recorded = info.index.members.map((m) => m.characterId);
        // (only she: whoever left the live stays out of it)
        setGroup((now) => {
          if (!now || now.live !== g.live) return now;
          const part = joinPart(recorded, now.parts, next);
          return part === undefined ? now : { ...now, parts: { ...now.parts, [id]: part }, at: null };
        });
      }, () => undefined);
    }
    setSelId(id);
    smileNext.current = true;
    setWorn(costume);
    setMotion({ ...signatureOf(next), signature: true });
    setExpression(null);
    setBlink(true);
  };
  const removeMember = (id: string) => {
    if (!stage || members.length < 2) return;
    const i = members.findIndex((m) => m.id === id);
    if (id === selId) {
      const nextId = members[i === 0 ? 1 : i - 1].id;
      const next = records.current.get(nextId);
      records.current.delete(nextId);
      stage.removeMember(id, nextId);
      setSelId(nextId);
      if (next) restore(next);
    } else {
      records.current.delete(id);
      stage.removeMember(id);
    }
    dropPart(id);
    setMembers((ms) => ms.filter((m) => m.id !== id));
    // one left: a shot of everyone is hers
    if (members.length === 2 && framing.shot === "all") frame("full", framing.angle);
  };

  /**
   * A part of a live's song picked for the chosen member (the Lives window). Another part of the song on the stage
   * (`keepTime`, the Whose part chips) is a switch from where it is, whoever danced it taking hers; else the song
   * starts for everyone at `at`, each dancing her own part, or one no one has (assignParts).
   */
  /**
   * A motion or a song picked while paused plays, so it's seen whole (the user, 2026-12-21); a link or a saved scene
   * that opens paused stays paused, and a dancer's part switched mid-song keeps the pause.
   */
  const playIfPaused = () => {
    if (stage?.paused) stage.setPaused(false);
  };
  const pickPerformance = (p: PerfChoice, at = 0, keepTime = false) => {
    if (!keepTime) playIfPaused();
    loadLive(p.live).then(
      (info) => {
        const recorded = info.index.members.map((m) => m.characterId);
        const me = selRef.current;
        setGroup((g) => {
          if (keepTime && g && g.live === p.live && g.song === p.song) {
            return g.parts[me] === p.by ? g : { ...g, parts: switchPart(recorded, g.parts, me, p.by), at: null };
          }
          const previous = g && g.live === p.live ? g.parts : {};
          return { live: p.live, song: p.song, parts: assignParts(recorded, memberCids(), { [me]: p.by }, previous), at };
        });
        // a song danced by several spreads them over the live's stage (4 m and more): the shot takes them all in
        if (!keepTime && memberCids().length > 1) frame("all", framing.angle);
      },
      () => setToast("Couldn't load this live"),
    );
  };

  /** The group a link brings keeps the link's places (the formation doesn't move them when it first comes on). */
  const keepPlaces = useRef(false);

  // the stage, made once
  useEffect(() => {
    let s: CharacterStage;
    try {
      s = new CharacterStage(boxRef.current!);
    } catch (e) {
      setGlError(e instanceof Error ? e.message : String(e));
      return;
    }
    s.paused = initial.paused;
    // a speed between the button's steps (a hand-edited link) goes to the nearest step
    s.speed = SPEEDS.reduce((a, b) => (Math.abs(b - initial.speed) < Math.abs(a - initial.speed) ? b : a));
    s.repeat = initial.repeat;
    s.onStatus = setStatus;
    s.onViewMoved = () => setFraming({ shot: null, angle: null });
    s.onMotionFailed = () => setToast("Couldn't load this motion");
    s.onAbsent = (away) => away && setToast("She's not on stage here");
    s.onPick = (id) => selectRef.current(id);
    s.onBackgroundFailed = (own) => countFail(own ? "ownOpen" : "background");
    s.onContextLost = () => {
      setGlLost(true);
      reportContextLost({ room: !!roomRef.current, own: backgroundRef.current === OWN_BACKGROUND });
    };
    s.onPose = () => setPoseRev((n) => n + 1);
    s.onPoseJoint = setPoseJoint;
    s.onMoveTap = () => {
      setToast(MOVE_HINT);
      setMoveMode(true);
    };
    s.onFanCam = (on) => {
      setFanCam(on);
      if (on) setFraming({ shot: null, angle: null }); // its own shot: none of the View panel's is on
    };
    s.onLiveCamera = (mode) => {
      setLiveCam(mode);
      if (mode) setFraming({ shot: null, angle: null });
    };
    // the other members a link (or the scene come back to) brings, in their order, each set up while she's the one
    // chosen; then the chosen one, whom the page's own state is about. (A hot reload remakes the stage from the link.)
    records.current.clear();
    const others = initial.others.slice(0, MAX_MEMBERS - 1);
    const at = Math.min(initial.selIndex, others.length);
    const list: { id: string; worn: string | null }[] = [];
    let chosen = s.selected;
    /** Who dances which part of the link's live and song. */
    const parts: Record<string, number> = {};
    for (let i = 0; i <= others.length; i++) {
      const id = i === 0 ? s.selected : s.addMember();
      if (i === at) {
        chosen = id;
        list.push({ id, worn: selWorn.current ?? initial.worn });
        if (initial.performance) parts[id] = initial.performance.by;
        continue;
      }
      const o = others[i < at ? i : i - 1];
      const r = otherRecord(o);
      void s.show(o.worn);
      if (o.by !== null && initial.live) {
        // her part of the live: a costume shown meanwhile waits hidden
        parts[id] = o.by;
        s.awaitPerformance();
      } else if (r.motion) void s.setMotion(r.motion.id, { intro: r.motion.intro, at: o.time ?? 0 });
      s.setExpression(o.expression);
      s.setBlink(o.blink);
      s.setPlace(o.place);
      s.setEditedPose(o.pose);
      records.current.set(id, r);
      list.push({ id, worn: o.worn });
    }
    s.select(chosen);
    s.setEditedPose(initial.pose);
    s.setLight(initial.light);
    if (initial.place) s.setPlace(initial.place);
    else if (initial.performance && Object.keys(parts).length > 1) {
      // dancing with others, her place left out (the address bar's link): the formation's stand, theirs
      const other = Object.keys(parts).find((id) => id !== chosen);
      s.setPlace((other && s.placeOf(other)) || { x: 0, z: 0, yaw: 0, y: 0 });
    }
    if (initial.fanCam) s.setFanCam(true);
    if (initial.performance) s.awaitPerformance();
    // a shot is fitted once she's on, to this screen; an exact view goes in as it is
    if (initial.shot) s.frame(initial.shot.shot, initial.shot.angle);
    else if (initial.view) s.setView(initial.view);
    // (it waits for the link's performance)
    if (initial.liveCam && initial.performance) s.setLiveCamera(initial.liveCam);
    setMembers(list);
    setSelId(chosen);
    // (the places are the link's: the group's formation doesn't move them the first time)
    const linked = initial.live && Object.keys(parts).length ? { ...initial.live, parts, at: null } : null;
    keepPlaces.current = !!linked;
    setGroup(linked);
    // the address bar says what's on: the scene come back to, as its link
    if (resumed) window.history.replaceState(window.history.state, "", window.location.pathname + resumed);
    setStage(s);
    return () => s.dispose();
  }, [initial, resumed]);

  useEffect(() => {
    let live = true;
    loadCostumeCatalog()
      .then((c) => live && setCatalog(c))
      .catch((e) => {
        console.warn("[viewer] costume catalog:", e);
        if (live) setCatalogFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);

  // no costume in the link: the member it names (who), else Kaho, in her latest live's; one the viewer can't load: her own latest
  useEffect(() => {
    if (!catalog) return;
    if (!worn) setWorn((initial.member ? defaultCostume(catalog, initial.member) : null) ?? defaultCostume(catalog, 1031));
    else if (!catalog.costumes.some((c) => c.id === outfitOf(worn) && c.exported)) {
      setWorn(defaultCostume(catalog, characterOf(outfitOf(worn))) ?? defaultCostume(catalog, 1031));
    }
  }, [worn, catalog, initial]);

  // no motion in the link: her standing pose, which follows her to the next character picked
  useEffect(() => {
    if (cid === null) return;
    const p = signatureOf(cid);
    if (!motion || (motion.signature && motion.id !== p.id)) setMotion({ ...p, signature: true });
  }, [cid, motion]);

  useEffect(() => {
    if (!stage || !motion || perfChoice) return;
    const back = restoring.current;
    restoring.current = false;
    // a member chosen again: the stage still plays her motion
    if (back && stage.wanted?.id === motion.id && stage.wanted.intro === motion.intro) return;
    // (with others dancing a live, a link's clock is the song's)
    void stage.setMotion(motion.id, { intro: motion.intro, at: group ? 0 : takeLinkTime() });
  }, [stage, motion, perfChoice, initial]); // eslint-disable-line react-hooks/exhaustive-deps

  // a live's song on the stage: its index and setlist, then each member's part as a performance, all on one clock
  useEffect(() => {
    if (!stage) return;
    const g = group;
    /** Members not (or no longer) dancing go back to their story motions (the chosen one's is the motion effect's). */
    const backToStory = (dancing: Set<string>) => {
      for (const m of membersRef.current) {
        if (m.id === selRef.current || dancing.has(m.id) || stage.wantOf(m.id) === "story") continue;
        stage.awaitPerformance(false, m.id);
        const r = records.current.get(m.id);
        if (r?.motion) void stage.setMotion(r.motion.id, { intro: r.motion.intro }, m.id);
      }
    };
    if (!g) {
      backToStory(new Set());
      // an undo that ends the live puts its own places back: not where they were dancing
      if (keepPlaces.current) stage.forgetDancingPlaces();
      keepPlaces.current = false;
      setLiveOn(null);
      return;
    }
    let live = true;
    // one that can't be played: the story motions instead, from their start (a link's clock was the song's)
    const giveUp = (message: string) => {
      setToast(message);
      stage.awaitPerformance(false);
      linkTime.current = null;
      setGroup(null);
    };
    loadLive(g.live).then(
      (info) => {
        if (!live) return;
        const song = info.songs[g.song];
        const recorded = new Set(info.index.members.map((m) => m.characterId));
        const ids = Object.keys(g.parts).filter((id) => recorded.has(g.parts[id]) && membersRef.current.some((m) => m.id === id));
        if (!song || !ids.length) {
          giveUp("That song or member isn't in this live");
          return;
        }
        const sameSong = (id: string) => {
          const p = stage.performanceOf(id);
          return !!p && p.live === info && p.song === song;
        };
        // a song picked starts there for everyone; else who comes on joins the song where it is (a link: its clock)
        const at = g.at ?? (ids.some(sameSong) ? (stage.songTime ?? 0) : takeLinkTime());
        // several: each where her recording puts her on the stage, round the stand of one already in the formation
        // (else the stage's middle), as LiveStage places them; alone: round her own spot, as before
        // (and alone, with the live's stage or camera on: they're in the stage's own space, from its middle)
        const centred = ids.length > 1 || liveSetRef.current;
        const inFormation = ids.find((id) => stage.performanceOf(id)?.live === info && stage.performanceOf(id)!.centred);
        const stand = (!liveSetRef.current && inFormation && stage.placeOf(inFormation)) || { x: 0, z: 0, yaw: 0, y: 0 };
        const keep = keepPlaces.current;
        keepPlaces.current = false;
        for (const id of ids) {
          const by = g.parts[id];
          const cur = stage.performanceOf(id);
          const wasCentred = !!cur && cur.live === info && cur.centred;
          if (centred && !wasCentred && !keep) stage.setPlaceOf(id, stand);
          if (g.at === null && cur && sameSong(id) && cur.performer === by) {
            if (centred) cur.centred = true;
            continue;
          }
          const p = stage.createPerformance(info, song, by, id);
          p.centred = centred || (wasCentred && g.at === null);
          stage.setPerformance(p, at, id);
        }
        backToStory(new Set(ids));
        // the same song started again: its sound goes back there too (another song's moves when it comes on)
        if (g.at !== null && liveOnRef.current?.song === song) stage.onSeek?.(at);
        setLiveOn((o) => (o?.info === info && o.song === song ? o : { info, song }));
        setPlaced((n) => n + 1); // the address bar's places
      },
      () => live && giveUp("Couldn't load this live"),
    );
    return () => {
      live = false;
    };
  }, [stage, group]); // eslint-disable-line react-hooks/exhaustive-deps

  // the live's audio is the performances' clock: played, paused, moved and looped with the play bar. A browser that
  // won't play sound before a tap gets the clock counting frames, and the sound from the next tap on.
  useEffect(() => {
    const a = audioRef.current;
    if (!stage || !liveOn || !a) return;
    const { song } = liveOn;
    let silent = false;
    let pending = false;
    const clock = () => (a.paused || a.seeking || a.readyState < 3 ? null : a.currentTime - song.start);
    const goSilent = () => {
      silent = true;
      stage.setClock(null);
    };
    // another song of the same live, or a new point in it, moves the sound there (another performer: it's already there)
    const at = () => song.start + (stage.songTime ?? 0);
    if (Math.abs(a.currentTime - at()) > 0.25) a.currentTime = at();
    stage.setClock(clock);
    stage.onSeek = (t) => {
      a.currentTime = song.start + t;
    };
    const tryPlay = () => {
      pending = true;
      if (Math.abs(a.currentTime - at()) > 0.05) a.currentTime = at();
      a.play().then(
        () => (pending = false),
        () => {
          pending = false;
          goSilent();
        },
      );
    };
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (a.playbackRate !== stage.speed) a.playbackRate = stage.speed;
      if (stage.paused || silent) {
        if (!a.paused) a.pause();
        return;
      }
      if (a.currentTime >= song.end - 0.03) {
        if (stage.repeat) a.currentTime = song.start;
        else {
          a.pause();
          stage.setPaused(true);
        }
        return;
      }
      if (a.paused && !pending) tryPlay();
    };
    raf = requestAnimationFrame(loop);
    const onGesture = () => {
      if (!silent || a.error) return;
      silent = false;
      stage.setClock(clock);
      tryPlay(); // inside the tap, which lets it play
    };
    const onError = () => goSilent();
    window.addEventListener("pointerdown", onGesture, true);
    a.addEventListener("error", onError);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointerdown", onGesture, true);
      a.removeEventListener("error", onError);
      stage.setClock(null);
      stage.onSeek = null;
    };
  }, [stage, liveOn]);

  // the audio stops only when it's another live's or none (another performer of the same live carries on with it)
  const audioUrl = liveOn ? liveAudioUrl(liveOn.info) : undefined;
  useEffect(() => {
    const a = audioRef.current;
    return () => a?.pause();
  }, [audioUrl]);

  // the play bar's title: the story motion's name, or the song and whose part the chosen member dances
  const performer = perfChoice?.by;
  useEffect(() => {
    // the song's name while she dances it; a story motion's once she's left it, though the others dance on
    if (liveOn && performer !== undefined) {
      const who = performer !== undefined ? castMember(performer) : undefined;
      setMotionLabel(`${liveOn.song.sub || liveOn.song.label}${who ? ` · ${who.ja}` : ""}`);
      return;
    }
    const id = motion?.id;
    if (!id) return;
    let live = true;
    setMotionLabel(id.replace(/^mot_/, ""));
    loadMotionList()
      .then((list) => live && setMotionLabel(list.find((m) => m.id === id)?.description ?? id.replace(/^mot_/, "")))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [motion, liveOn, performer]);

  useEffect(() => stage?.setMoveMode(moveMode), [stage, moveMode]);
  useEffect(() => {
    stage?.setLocked(locked);
    if (locked) setMoveMode(false);
  }, [stage, locked]);
  useEffect(() => {
    stage?.setFloorGrid(floorGrid);
    storeFlag("characters:floor-grid", floorGrid);
  }, [stage, floorGrid]);
  useEffect(() => storeFlag("characters:keep-size", keepSize), [keepSize]);

  useEffect(() => {
    if (stage && worn) void stage.show(worn);
  }, [stage, worn]);

  // the live's stage stands in for the picture only while a performance plays
  const roomShown = room === LIVE_ROOM ? !!liveOn : !!room;
  useEffect(() => stage?.setBackground(roomShown ? null : background === OWN_BACKGROUND ? own : background), [stage, background, roomShown, own]);
  useEffect(() => stage?.setLiveStage(room === LIVE_ROOM), [stage, room]);
  // the performance over: the live's stage goes (its venue is freed) and the picture comes back
  const hadLive = useRef(false);
  useEffect(() => {
    if (hadLive.current && !liveOn && room === LIVE_ROOM) setRoom(null);
    hadLive.current = !!liveOn;
  }, [liveOn, room]);
  // the live's stage loading: its tile's spinner
  useEffect(() => {
    if (!stage || room !== LIVE_ROOM || !liveOn) return;
    setRoomLoading(stage.liveStageLoading ? LIVE_ROOM : null);
    const timer = window.setInterval(() => setRoomLoading(stage.liveStageLoading ? LIVE_ROOM : null), 300);
    return () => {
      window.clearInterval(timer);
      setRoomLoading(null);
    };
  }, [stage, room, liveOn]);
  // the live's stage and cameras are in the stage's own space: whoever dances stands in its formation from its middle
  const liveSet = room === LIVE_ROOM || liveCam !== null;
  const liveSetRef = useRef(liveSet);
  liveSetRef.current = liveSet;
  useEffect(() => {
    if (!stage || !liveSet || !liveOn) return;
    for (const m of membersRef.current) {
      const p = stage.performanceOf(m.id);
      if (!p || p.live !== liveOn.info || (p.centred && isOrigin(stage.placeOf(m.id)))) continue;
      p.centred = true;
      stage.setPlaceOf(m.id, { x: 0, z: 0, yaw: 0, y: 0 });
    }
    setPlaced((n) => n + 1); // the address bar's places
  }, [stage, liveSet, liveOn]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!stage) return;
    let live = true;
    const id = room === LIVE_ROOM ? null : room;
    setRoomLoading(id);
    void stage.setRoom(id).then((ok) => {
      if (!live) return;
      setRoomLoading(null);
      if (!ok && id) {
        countFail("room");
        setToast("Couldn't load this room");
        setRoom(null);
      }
    });
    return () => {
      live = false;
    };
  }, [stage, room]);
  // (the grid shows for a moment when it's moved, not when a link or a scene puts it there)
  const floorSetOnce = useRef(false);
  useEffect(() => {
    if (!stage) return;
    stage.setFloor(floor, floorSetOnce.current);
    floorSetOnce.current = true;
  }, [stage, floor]);
  useEffect(() => {
    stage?.setTint(colour);
    stage?.setFaceColor(colour);
  }, [stage, colour]);

  // the face's expressions once a costume is on; the smile to start with (as the costume picker's preview)
  useEffect(() => {
    if (!stage || status !== "ready") return;
    const list = stage.shown?.expressions ?? [];
    setExpressions(list.map((e) => ({ key: e.key, label: e.label })));
    if (firstShow.current || smileNext.current) {
      const first = firstShow.current;
      firstShow.current = false;
      smileNext.current = false;
      if (!first || !initial.expression) setExpression(list.find((e) => /^expression_smile(-0\d)?$/.test(e.key))?.key ?? null);
    }
  }, [stage, status, worn, initial]);

  useEffect(() => stage?.setExpression(expression), [stage, expression]);
  useEffect(() => stage?.setBlink(blink), [stage, blink]);
  useEffect(() => stage?.setLight(light), [stage, light]);

  // ---- Edit pose (poseEdit.ts): on while its window is open, on the chosen member
  const posing = panel === "pose";
  useEffect(() => {
    if (!stage) return;
    stage.setPoseMode(posing);
    if (posing && !stage.poseJoint) {
      // the first time: her right arm, the joint most poses start from
      stage.setPoseJoint("RightUpperArm");
      setPoseJoint("RightUpperArm");
    }
  }, [stage, posing]);
  const editPose = (pose: Pose) => {
    stage?.setEditedPose(pose);
    setPoseRev((n) => n + 1);
  };

  // ---- her voice lines (voiceLines.ts): one plays at a time, with her mouth moving; it stops when another member is chosen
  const stopVoice = useCallback(() => {
    voicePlayer.current?.stop();
    stage?.setVoiceLip(null);
    setVoiceOn({ playing: null, loading: null });
  }, [stage]);
  const playLine = async (index: number, line: StoryLines["lines"][number]) => {
    if (!stage || !line[3]) return;
    const player = (voicePlayer.current ??= new VoicePlayer());
    stage.setVoiceLip(null);
    setVoiceOn({ playing: index, loading: index });
    const lipCid = stage.voiceCid;
    player.onEnd = () => {
      stage.setVoiceLip(null);
      setVoiceOn((v) => (v.playing === index ? { playing: null, loading: null } : v));
    };
    const started = player.play(line[3], line[4], line[5]);
    const lip = lipCid !== null ? await voiceLip(lipCid, player) : null;
    if (!(await started)) {
      setToast("Couldn't play this line");
      return;
    }
    if (!player.playing) return; // stopped, or another line asked for meanwhile
    stage.setVoiceLip(lip);
    setVoiceOn((v) => (v.playing === index ? { playing: index, loading: null } : v));
  };
  useEffect(() => stopVoice, [selId, cid, stopVoice]);
  useEffect(() => () => voicePlayer.current?.dispose(), []);

  const linkState = (): LinkState => ({
    worn,
    motion: motion ? { id: motion.id, intro: motion.intro } : null,
    performance: perfChoice,
    live: group ? { live: group.live, song: group.song } : null,
    locked,
    place: stage?.place ?? null,
    expression,
    background,
    room,
    floor,
    blink,
    time: stage?.time ?? null,
    paused: stage?.paused ?? false,
    speed: stage?.speed ?? 1,
    repeat: stage?.repeat ?? true,
    shot: stage?.shot ?? null,
    fanCam,
    liveCam,
    view: stage?.getView() ?? null,
    pose: stage?.editedPose ?? {},
    light,
    ...othersState(),
  });

  /** The other members as the link writes them, and where the chosen one comes among them. */
  const othersState = (): { others: OtherMember[]; selIndex: number } => {
    const onStage = new Map(stage?.members.map((m) => [m.id, m]));
    const others: OtherMember[] = [];
    let selIndex = 0;
    for (const m of members) {
      if (m.id === selId) {
        selIndex = others.length;
        continue;
      }
      const r = records.current.get(m.id);
      if (!r?.worn) continue;
      others.push({
        worn: r.worn,
        motion: r.motion ? { id: r.motion.id, intro: r.motion.intro } : null,
        expression: r.expression,
        blink: r.blink,
        place: onStage.get(m.id)?.place ?? { x: 0, z: 0, yaw: 0, y: 0 },
        time: onStage.get(m.id)?.time ?? null,
        by: group?.parts[m.id] ?? null,
        pose: onStage.get(m.id)?.pose ?? {},
      });
    }
    return { others, selIndex };
  };
  const linkStateRef = useRef(linkState);
  linkStateRef.current = linkState;
  // the beta build only: the scene's whole link (what Copy link writes), which scripts/render_viewer_demo.mjs samples while
  // it records the front page's 3D Viewer demo, so a tap on the demo opens the scene on screen at that moment
  useEffect(() => {
    if (!__BETA__ || !stage) return;
    const w = window as unknown as { __characterLink?: () => string };
    w.__characterLink = () => buildLink(linkStateRef.current(), true);
    return () => void delete w.__characterLink;
  }, [stage]);

  // ---- undo and redo (sceneHistory.ts): the stage's states as the link describes them, taken once it's been still
  const history = useRef(new SceneHistory());
  const [undoable, setUndoable] = useState({ undo: false, redo: false });
  const syncUndo = () => setUndoable({ undo: history.current.canUndo, redo: history.current.canRedo });
  /** An undo's changes are still settling (until then the poll takes nothing). */
  const settleUntil = useRef(0);
  /** The stage as a state now (null while the chosen member has no outfit). */
  const takeScene = (): SceneState | null => {
    const ids = members.filter((m) => m.id === selId || records.current.get(m.id)?.worn).map((m) => m.id);
    return sceneState(linkState(), ids, selId);
  };
  const takeSceneRef = useRef(takeScene);
  takeSceneRef.current = takeScene;
  // from the first costume on (what a link or the scene come back to set up is the first state)
  const [historyOn, setHistoryOn] = useState(false);
  const statusRef = useRef(status);
  statusRef.current = status;
  useEffect(() => {
    if (status === "ready") setHistoryOn(true);
  }, [status]);
  useEffect(() => {
    if (!stage || !historyOn) return;
    // a state is taken when it's been the same for a tick and nothing is held down (a drag, a slider)
    const down = new Set<number>();
    const press = (e: PointerEvent) => down.add(e.pointerId);
    const release = (e: PointerEvent) => down.delete(e.pointerId);
    const away = () => down.clear();
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    window.addEventListener("blur", away);
    let last: string | null = null;
    // the first state at once: a change made in the next moment is then a step from it
    if (!history.current.current) {
      const first = takeSceneRef.current();
      if (first) {
        history.current.take(first);
        last = first.key;
      }
    }
    const id = setInterval(() => {
      // (nor while her costume loads: a member just added gets her smile once it's on)
      if (down.size || performance.now() < settleUntil.current || statusRef.current === "loading") return;
      const s = takeSceneRef.current();
      if (!s) return;
      if (s.key !== last) {
        last = s.key;
        return;
      }
      if (history.current.take(s)) syncUndo();
    }, 350);
    return () => {
      clearInterval(id);
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      window.removeEventListener("blur", away);
    };
  }, [stage, historyOn]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Put a state back: members it has that aren't on the stage come back on (a new stage id, which the states take),
   * members it hasn't go off, and each one's outfit, motion, face and place, the background, room, floor and a
   * performance are set where they differ (a motion that's the same goes on playing).
   */
  const applyScene = (t: SceneState) => {
    if (!stage) return;
    settleUntil.current = performance.now() + 900;
    smileNext.current = false; // a member added just now and undone: the state says her face (or the next one's)
    const before = new Set(members.map((m) => m.id));
    const placeOf = new Map(stage.members.map((m) => [m.id, m.place]));
    const poseOf = new Map(stage.members.map((m) => [m.id, m.pose]));
    const now = (id: string): MemberRecord | undefined => (id === selId ? record() : records.current.get(id));
    const motionOf = (m: SceneMember) => m.motion ?? signatureOf(characterOf(faceOf(m.worn)));
    const asRecord = (m: SceneMember): MemberRecord => {
      const mo = motionOf(m);
      return { worn: m.worn, motion: { ...mo, signature: mo.id === signatureOf(characterOf(faceOf(m.worn))).id }, expression: m.expression, blink: m.blink };
    };
    const samePlace = (a: Place | undefined, b: Place) =>
      !!a && Math.abs(a.x - b.x) < 1e-3 && Math.abs(a.z - b.z) < 1e-3 && Math.abs(a.yaw - b.yaw) < 0.05 && Math.abs(a.y - b.y) < 1e-3;
    /** Sets on the stage's chosen member what differs from `was` (all of it for one just put back). */
    const put = (m: SceneMember, was: MemberRecord | undefined) => {
      const r = asRecord(m);
      if (was?.worn !== r.worn) void stage.show(r.worn!);
      if (was?.motion?.id !== r.motion!.id || was?.motion?.intro !== r.motion!.intro) void stage.setMotion(r.motion!.id, { intro: r.motion!.intro });
      if (was?.expression !== r.expression) stage.setExpression(r.expression);
      if (was?.blink !== r.blink) stage.setBlink(r.blink);
      if (!samePlace(placeOf.get(m.id), m.place)) stage.setPlace(m.place);
      if (!samePose(poseOf.get(m.id) ?? {}, m.pose)) stage.setEditedPose(m.pose);
    };
    // a live the state hasn't goes first (a story motion set under a performance would be left); one it has comes on
    // once its members are back on the stage, with their stage ids
    if (!t.live && group) {
      keepPlaces.current = true;
      setGroup(null);
    }
    // back on: chosen as she comes on, set up whole
    const fresh = new Set<string>();
    for (const m of [...t.members]) {
      if (before.has(m.id)) continue;
      const id = stage.addMember();
      history.current.rename(m.id, id); // (t's own members too)
      fresh.add(id);
      put(m, undefined);
    }
    const sel = t.members.some((m) => m.id === t.sel) ? t.sel : t.members[0].id;
    stage.select(sel);
    for (const id of before) {
      if (t.members.some((m) => m.id === id)) continue;
      stage.removeMember(id);
      records.current.delete(id);
    }
    // the others: each chosen on the stage for a moment while hers is set
    for (const m of t.members) {
      if (m.id === sel) continue;
      if (fresh.has(m.id)) {
        records.current.set(m.id, asRecord(m));
        continue;
      }
      const was = now(m.id);
      const r = asRecord(m);
      const differs = was?.worn !== r.worn || was?.motion?.id !== r.motion!.id || was?.motion?.intro !== r.motion!.intro ||
        was?.expression !== r.expression || was?.blink !== r.blink || !samePlace(placeOf.get(m.id), m.place) ||
        !samePose(poseOf.get(m.id) ?? {}, m.pose);
      if (differs) {
        stage.select(m.id);
        put(m, was);
      }
      records.current.set(m.id, r);
    }
    stage.select(sel);
    // the chosen one: set on the stage here too (the page's state, set below, may already say it: another member's
    // that was chosen), then the page's own state, whose effects find the stage as it says
    const s = t.members.find((m) => m.id === sel)!;
    if (!fresh.has(sel)) put(s, now(sel));
    records.current.delete(sel);
    const r = asRecord(s);
    setMembers(t.members.map((m) => ({ id: m.id, worn: m.worn })));
    setSelId(sel);
    if (t.live) {
      const parts: Record<string, number> = {};
      for (const m of t.members) if (m.by !== null) parts[m.id] = m.by;
      const same = !!group && group.live === t.live.live && group.song === t.live.song &&
        JSON.stringify(Object.entries(group.parts).sort()) === JSON.stringify(Object.entries(parts).sort());
      if (!same) {
        keepPlaces.current = true; // the state's places, as a link's
        setGroup(Object.keys(parts).length ? { ...t.live, parts, at: 0 } : null);
      }
    }
    setAdding(false);
    if (worn !== r.worn) setWorn(r.worn);
    if (motion?.id !== r.motion!.id || motion?.intro !== r.motion!.intro || motion?.signature !== r.motion!.signature) {
      restoring.current = true; // the stage plays it already if she was the one who had it
      setMotion(r.motion);
    }
    if (expression !== r.expression) setExpression(r.expression);
    if (blink !== r.blink) setBlink(r.blink);
    if (background !== t.background) setBackground(t.background === OWN_BACKGROUND && !own ? DEFAULT_BACKGROUND : t.background);
    if (room !== t.room) setRoom(t.room);
    if (light !== t.light) setLight(t.light);
    setPoseRev((n) => n + 1); // (the window's sliders and the address bar read the bends back)
    if (floor.height !== t.floor.height || floor.pitch !== t.floor.pitch || floor.roll !== t.floor.roll) setFloor({ ...t.floor });
  };
  /** Undo or redo: what's on now is taken first (a change made within the last moment isn't lost to the poll). */
  const step = (dir: -1 | 1) => {
    if (!stage || !historyOn) return;
    if (performance.now() >= settleUntil.current) {
      const s = takeScene();
      if (s) history.current.take(s);
    }
    const t = dir < 0 ? history.current.undo() : history.current.redo();
    if (t) applyScene(t);
    syncUndo();
  };
  const undo = useCallback(() => stepRef.current(-1), []);
  const redo = useCallback(() => stepRef.current(1), []);
  const stepRef = useRef(step);
  stepRef.current = step;
  useUndoKeys(undo, redo, historyOn);

  // ---- favourites and looks (favourites.ts)
  const looks = useLooks();
  const currentLook = looks.find((l) => l.worn === worn && l.expression === expression && !perfChoice && l.motion?.id === motion?.id && l.motion?.intro === motion?.intro)?.id ?? null;
  const applyLook = (l: SavedLook) => {
    if (perfChoice) dropPart(selId); // she leaves the live, as a story motion picked does
    playIfPaused();
    setWorn(l.worn);
    const mo = l.motion ?? signatureOf(characterOf(faceOf(l.worn)));
    // the same motion goes on playing
    if (perfChoice || motion?.id !== mo.id || motion?.intro !== mo.intro) setMotion({ ...mo, signature: mo.id === signatureOf(characterOf(faceOf(l.worn))).id });
    setExpression(l.expression);
  };
  const keepLook = () => {
    if (!worn) return;
    if (saveLook({ worn, expression, motion: motion ? { id: motion.id, intro: motion.intro } : null })) setToast("Look saved");
    else setToast("Couldn't save: this browser's storage is full or off");
  };

  // the scene is kept in the browser whenever the page is left or hidden (a phone's tab may be closed while hidden),
  // to come back to; a fresh start keeps nothing
  useEffect(() => {
    if (!stage) return;
    const keep = () => {
      const state = linkStateRef.current();
      if (startingOver.current || !state.worn) return;
      keepLastScene(new URL(buildLink(state, true)).search);
    };
    const onHidden = () => document.visibilityState === "hidden" && keep();
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", keep);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", keep);
    };
  }, [stage]);

  // the address bar keeps the costume, motion, expression and background (Copy link adds the clock and the view); a
  // shared link stays as it came (with its clock and view, for a reload) until one of them changes
  useEffect(() => {
    // (not before the stage: the page's list of members is the stage's from then)
    if (!worn || !stage) return;
    const url = buildLink(linkState(), false);
    // (a performance's link has no story motion: the standing pose put in under it doesn't change the link)
    if (url === buildLink(initial, false)) return;
    if (url !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }, [stage, worn, motion, expression, background, room, floor, group, locked, placed, members, selId, light, poseRev]); // eslint-disable-line react-hooks/exhaustive-deps

  // (the window it opened on isn't part of the scene: a reload or a shared link doesn't open it again)
  useEffect(() => {
    const { search } = window.location;
    // by hand: URLSearchParams would escape the rest of the link's "+" and commas
    const next = search.replace(/([?&])open=[^&]*(&|$)/, (_, before: string, after: string) => (after ? before : "")).replace(/^\?$/, "");
    if (next !== search) window.history.replaceState(window.history.state, "", window.location.pathname + next + window.location.hash);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(id);
  }, [toast]);

  // shots fit what the header, window, rail, play bar and tabs leave open of the stage
  useLayoutEffect(() => {
    if (!stage) return;
    const measure = () => {
      const box = boxRef.current?.getBoundingClientRect();
      const left = box?.left ?? 0;
      const top = box?.top ?? 0;
      const right = box?.right ?? window.innerWidth;
      const bottom = box?.bottom ?? window.innerHeight;
      const rect = (el: HTMLElement | null) => (el && el.offsetParent !== null ? el.getBoundingClientRect() : null);
      const header = rect(headerRef.current);
      const p = rect(panelRef.current);
      const bar = rect(barRef.current);
      const rail = rect(railRef.current);
      const tabs = rect(tabsRef.current);
      const wide = !!rail;
      const rightEdge = Math.min(rail?.left ?? right, wide && p ? p.left : right);
      const bottomEdge = Math.min(bar?.top ?? bottom, !wide && p ? p.top : bottom, tabs?.top ?? bottom);
      stage.setInsets({
        top: header ? Math.max(0, header.bottom - top) : 0,
        bottom: Math.max(0, bottom - bottomEdge),
        left: 0,
        right: Math.max(0, right - rightEdge + (wide ? 12 : 0)),
      });
      setBarCentre(wide ? (rightEdge - left) / 2 : null);
      setBarBottom(!wide && p ? Math.max(0, bottom - p.top + 8) : null);
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const el of [boxRef.current, headerRef.current, panelRef.current, barRef.current, railRef.current, tabsRef.current]) if (el) ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [stage, panel, barBottom, barCentre, navShown, nav.wide]); // again once the bar has moved (a move fires no ResizeObserver)

  const share = async () => {
    const url = buildLink(linkState(), true);
    const touch = matchMedia("(pointer: coarse)").matches;
    if (touch && typeof navigator.share === "function") {
      try {
        await navigator.share({ url, title: member ? `${member.en} in 3D` : "Characters in 3D" });
        return;
      } catch (e) {
        if ((e as { name?: string }).name === "AbortError") return;
      }
    }
    setToast((await copyText(url)) ? "Link copied" : "Couldn't copy the link");
  };

  /** A saved scene's first name: who's on the stage (her given name, in the order they stand). */
  const sceneName = () =>
    members
      .map((m) => (m.id === selId ? worn : m.worn))
      .map((w) => (w ? castMember(characterOf(faceOf(w)))?.ja.split(" ").pop() : null))
      .filter(Boolean)
      .join("・") || "Scene";

  /** A fresh start: Kaho on her own, and the scene left isn't kept to come back to (saved scenes stay). */
  const startOver = () => {
    startingOver.current = true;
    forgetLastScene();
    window.location.assign(window.location.pathname);
  };

  const pickCharacter = (next: number) => {
    if (!catalog) return;
    const costume = defaultCostume(catalog, next);
    if (costume) setWorn(costume);
  };

  const frame = (shot: Shot | null, angle: Angle | null) => {
    const s = shot ?? framing.shot ?? "full";
    setFraming({ shot: s, angle });
    stage?.frame(s, angle, true);
  };

  /** `keep`: the camera moves to keep her size (View's "Keep her size"); matching a picture's floor only sets the lens. */
  const applyFov = (next: number, keep = keepSize) => {
    setFov(next);
    stage?.setFanCam(false); // a lens of your own leaves the fan cam, as a shot or an angle does
    stage?.setLiveCamera(null); // and the live's camera
    stage?.setLens(next, keep);
  };

  const resetView = () => {
    applyFov(DEFAULT_FOV, false);
    frame("full", "front");
  };

  // tap the picture (not a drag) to hide or show the controls over it
  const tap = useRef<{ x: number; y: number; t: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    tap.current = e.isPrimary ? { x: e.clientX, y: e.clientY, t: performance.now() } : null;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const t = tap.current;
    tap.current = null;
    // (the stage hears the same tap after the page: one that chose a member doesn't also hide the controls)
    if (t && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 8 && performance.now() - t.t < 350) {
      setTimeout(() => !stage?.justPicked && !stage?.editingPose && setChrome((c) => !c), 0); // (Edit pose: taps pick joints)
    }
  };

  // keys: space or k plays and pauses, comma and full stop step a frame (as a video player's), Esc closes the window
  useEffect(() => {
    if (!stage) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target instanceof Element ? e.target : document.body;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // keys in a field, and Space on a focused button or link, are theirs
      if (el.closest("input, textarea, select") || (e.key === " " && el.closest("button, a, [role=button]"))) return;
      if (e.key === "?") {
        if (!e.repeat) setShortcutsOpen((v) => !v);
        return;
      }
      if (e.key === " " || e.key === "k") {
        e.preventDefault();
        stage.setPaused(!stage.paused);
      } else if (e.key === "," || e.key === ".") {
        stage.setPaused(true);
        stage.seek(stage.time + (e.key === "," ? -1 : 1) / 30);
      } else if (e.key === "Escape" && panel) {
        setPanel(null);
        setAdding(false);
      }
      else if (locked && (ARROWS[e.key] || ["q", "e", "pageup", "pagedown"].includes(e.key.toLowerCase())) && !el.closest("[role=slider], input[type=range]")) {
        // places locked: no step, a word why
        e.preventDefault();
        if (!e.repeat) setToast(LOCKED_HINT);
      } else if (ARROWS[e.key] && !el.closest("[role=slider], input[type=range]")) {
        // the arrow keys move her across the floor as the camera sees it, Q and E turn her, Page Up/Down lift her (Shift: bigger steps)
        e.preventDefault();
        stage.nudge(ARROWS[e.key][0], ARROWS[e.key][1], e.shiftKey);
      } else if (e.key.toLowerCase() === "q" || e.key.toLowerCase() === "e") {
        stage.turn(e.key.toLowerCase() === "q" ? -1 : 1, e.shiftKey);
      } else if (e.key === "PageUp" || e.key === "PageDown") {
        e.preventDefault(); // not the page's scroll
        stage.lift(e.key === "PageUp" ? 1 : -1, e.shiftKey);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stage, panel, locked]);

  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);
  const costume = worn ? costumeLabel(catalog, outfitOf(worn)) : null;
  const shown = chrome ? "opacity-100" : "pointer-events-none opacity-0";
  const roundBtn = `flex h-11 w-11 items-center justify-center rounded-full ${WINDOW} hover:bg-game-pale focus-visible:outline focus-visible:outline-2 focus-visible:outline-game-accent`;

  return (
    // clip, not hidden: an overflow-hidden box can still be scrolled by the browser bringing a focused element into
    // view, and the hidden file input of Your picture, focused from far down a scrolled window, scrolled the whole
    // viewer off the screen (#320: "the whole page goes blank until you reload")
    <div
      className="fixed inset-0 flex flex-col overflow-clip bg-ink text-fg"
      style={!nav.wide && navShown ? { ...theme, paddingBottom: PHONE_BAR_SPACE } : theme}
    >
      {nav.header}
      <div className="relative min-h-0 flex-1 overflow-clip">
      {/* the stage */}
      <div ref={boxRef} className="absolute inset-0" onPointerDown={onPointerDown} onPointerUp={onPointerUp} />
      {glError && (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-muted">
          This browser couldn&apos;t start 3D ({glError}).
        </div>
      )}
      {glLost && (
        // the scene comes back on reload: the viewer keeps the one it was left on
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-ink p-6 text-center text-fg">
          <p>The 3D view stopped. The browser may be short of memory.</p>
          <button className="rounded-full bg-game-grad px-5 py-2 text-white" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      )}

      {/* who she is: the game's name plate, and what she's wearing */}
      <header
        ref={headerRef}
        className={`pointer-events-none absolute left-0 top-0 flex max-w-[calc(100%-10.75rem)] flex-col [@media(pointer:fine)]:max-w-[calc(100%-20rem)] items-start gap-1.5 pl-3 pt-[max(0.75rem,env(safe-area-inset-top))] transition-opacity duration-200 motion-reduce:transition-none ${shown}`}
      >
        {member && <NamePlate member={member} />}
        {costume && (
          <p className={`max-w-full truncate rounded-md px-2 py-1 text-xs ${WINDOW}`} title={costume.ja}>
            {costume.en}
            {costume.ja && <span className={`ml-1.5 hidden font-jp sm:inline ${SOFT_TEXT}`}>{costume.ja}</span>}
          </p>
        )}
        {!member && <h1 className="text-lg font-semibold">Characters in 3D</h1>}
        <MemberBar
          members={members}
          selected={selId}
          adding={adding}
          full={members.length >= MAX_MEMBERS}
          onSelect={selectMember}
          onRemove={removeMember}
          onAdd={() => {
            if (adding) {
              setAdding(false);
              return;
            }
            setAdding(true);
            setPanel("character");
            setToast("Pick a member to add");
          }}
        />
      </header>
      <div className={`absolute right-3 top-[max(0.75rem,env(safe-area-inset-top))] flex flex-wrap justify-end gap-2 transition-opacity duration-200 motion-reduce:transition-none ${shown}`}>
        {/* undo and redo: in this row where there's a mouse; on a touch screen, under it (the row is full there) */}
        {(undoable.undo || undoable.redo) && (
          <UndoButtons canUndo={undoable.undo} canRedo={undoable.redo} onUndo={undo} onRedo={redo} className="flex touch:order-last touch:basis-full touch:justify-end" />
        )}
        {/* moving and turning her, on the stage itself (as Cleista's viewer has her draggable): also in View */}
        <button
          onClick={() => {
            if (locked) {
              setToast(LOCKED_HINT);
              return;
            }
            if (!moveMode) setToast(MOVE_HINT);
            setMoveMode(!moveMode);
          }}
          className={`${roundBtn} ${moveMode ? "!bg-game-accent text-white" : ""}`}
          aria-pressed={moveMode}
          aria-label={locked ? "Places locked" : "Move her"}
          title={locked ? "Places are locked (View)" : "Move her (arrow keys; Q and E turn her, Page Up and Down lift her)"}
        >
          {locked ? <Lock size={18} /> : <Move size={18} />}
        </button>
        {/* Edit pose: bend her joints by hand (its window, the dots on her joints and the gizmo) */}
        <button
          onClick={() => {
            setPanel((p) => (p === "pose" ? null : "pose"));
            setAdding(false);
          }}
          className={`${roundBtn} ${posing ? "!bg-game-accent text-white" : ""}`}
          aria-pressed={posing}
          aria-label="Edit pose"
          title="Edit pose"
        >
          <Bone size={18} />
        </button>
        {/* keyboard shortcuts (?), where there's a keyboard to use them */}
        <button
          onClick={(e) => {
            e.currentTarget.blur(); // Space next plays, not this button
            setShortcutsOpen(true);
          }}
          className={`${roundBtn} touch:hidden`}
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts (?)"
        >
          <Keyboard size={18} />
        </button>
        <button onClick={() => void share()} className={roundBtn} aria-label="Copy link" title="Copy link">
          <Share2 size={18} />
        </button>
        <HomeLink className={roundBtn} size={18} />
      </div>

      {(status !== "ready" || catalogFailed) && !glError && (
        <div className="pointer-events-none absolute inset-x-0 top-1/3 flex justify-center">
          <span className={`flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm ${WINDOW}`}>
            {catalogFailed ? "Couldn't load the costume list" : status === "loading" ? <><Loader2 size={15} className="animate-spin motion-reduce:animate-none" /> Loading…</> : "Couldn't load this costume"}
          </span>
        </div>
      )}
      {toast && (
        <div className="pointer-events-none absolute inset-x-0 top-20 flex justify-center" role="status">
          <span className={`rounded-lg px-3 py-2 text-sm ${WINDOW}`}>{toast}</span>
        </div>
      )}
      {panel === "save" && ratio > 0 && <CropOverlay box={boxRef} ratio={ratio} />}
      {matching && stage && (
        <FloorMatch
          stage={stage}
          box={boxRef}
          onMatch={(m, lens) => {
            setFloor(m.floor);
            if (lens) applyFov(m.fov, false);
          }}
          onDone={() => {
            setMatching(null);
            setChrome(true);
            setPanel("view");
          }}
          onCancel={() => {
            setFloor(matching.floor);
            applyFov(matching.fov, false);
            setMatching(null);
            setChrome(true);
            setPanel("view");
          }}
        />
      )}
      {shortcutsOpen && <ShortcutsDialog groups={SHORTCUTS} mouse={MOUSE_HINTS} onClose={closeShortcuts} />}

      {stage && (
        <PlayBar
          elRef={barRef}
          stage={stage}
          visible={chrome}
          label={motionLabel}
          fanCam={fanCam}
          onFanCam={(on) => stage.setFanCam(on)}
          title={liveOn && perfChoice ? `${liveOn.info.index.title} · ${liveOn.song.label}` : (motion?.id ?? "")}
          centre={barCentre}
          bottom={barBottom}
          abovePhoneBar={!nav.wide && navShown}
        />
      )}

      {audioUrl && <audio ref={audioRef} src={audioUrl} preload="auto" crossOrigin="anonymous" />}

      {/* the open section: a sheet above the tabs on a phone, a window beside the rail on a wide screen */}
      {panel && (
        <section
          ref={panelRef}
          aria-label={panelLabel(panel)}
          className={`absolute inset-x-0 ${navShown ? "bottom-[56px]" : "bottom-[calc(56px+env(safe-area-inset-bottom))]"} flex ${panel === "pose" ? "max-h-[40dvh]" : "max-h-[50dvh]"} flex-col rounded-t-xl ${WINDOW} md:bottom-3 md:left-auto md:right-[92px] md:top-[68px] md:max-h-none md:w-[var(--panel-w)] md:rounded-xl`}
          style={{ "--panel-w": PANEL_WIDTH[panel] } as React.CSSProperties}
        >
          <div className={`flex items-center gap-2 border-b ${RULE} pl-4 pr-1`}>
            <span className="h-4 w-1 rounded-sm bg-[var(--mc)]" aria-hidden />
            <h2 className="flex-1 py-2.5 text-sm font-semibold">{panel === "character" && adding ? "Add a member" : panelLabel(panel)}</h2>
            <button onClick={() => { setPanel(null); setAdding(false); }} className={`flex h-11 w-11 items-center justify-center ${SOFT_TEXT} hover:text-[#1b2230]`} aria-label="Close">
              <X size={18} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
            {panel === "character" && <CharacterPanel current={adding ? null : cid} catalog={catalog} onPick={adding ? addMember : pickCharacter} />}
            {panel === "outfit" && cid !== null && (
              <OutfitPanel
                cid={cid} catalog={catalog} worn={worn} onPick={setWorn}
                looks={<LooksRow looks={looks} catalog={catalog} current={currentLook} onApply={applyLook} onSave={keepLook} onDelete={deleteLook} canSave={!!worn} />}
              />
            )}
            {panel === "motion" && (
              <MotionPanel
                cid={cid}
                together={members.length > 1}
                current={perfChoice ? null : (motion?.id ?? null)}
                perf={perfChoice}
                playing={group ? { live: group.live, song: group.song } : null}
                taken={group ? Object.entries(group.parts).filter(([id]) => id !== selId).map(([, by]) => by) : []}
                onPick={(id, intro) => {
                  // only she leaves the live: the others dance on
                  dropPart(selId);
                  playIfPaused();
                  setMotion({ id, intro, signature: cid !== null && id === signatureOf(cid).id });
                }}
                stage={stage}
                onPickPerformance={pickPerformance}
              />
            )}
            {panel === "face" && stage && (
              <FacePanel
                stage={stage} ready={status === "ready"} worn={worn} expressions={expressions} current={expression} blink={blink} recorded={!!perfChoice}
                onPick={setExpression} onBlink={setBlink}
                voice={<VoiceList cid={cid} playing={voiceOn.playing} loading={voiceOn.loading} onPlay={(i, l) => void playLine(i, l)} onStop={stopVoice} />}
              />
            )}
            {panel === "view" && (
              <ViewPanel
                light={light} onLight={setLight}
                framing={framing} fov={fov} background={background} floorGrid={floorGrid} floor={floor}
                room={room} roomLoading={roomLoading}
                onRoom={(id) => {
                  if (id) countBackground("room");
                  setRoom(id);
                }}
                liveOn={!!liveOn}
                liveCams={liveOn ? stage?.liveCameras ?? null : null}
                liveCam={liveCam}
                onLiveCam={(mode) => stage?.setLiveCamera(mode)}
                onMatchPicture={background && background !== TRANSPARENT_BACKGROUND ? () => {
                  setMatching({ floor, fov });
                  setPanel(null);
                  setChrome(false); // the whole picture to draw on: the controls over it hide meanwhile
                } : undefined}
                onFrame={frame} onFov={(f) => applyFov(f)} onReset={resetView} onFloor={setFloor}
                keepSize={keepSize} onKeepSize={setKeepSize}
                onBackground={(id) => {
                  countBackground(id === null ? "none" : id === TRANSPARENT_BACKGROUND ? "transparent" : id === OWN_BACKGROUND ? "own" : "story");
                  setRoom(null);
                  setBackground(id);
                }}
                own={own}
                onOwnPicture={(file) => {
                  countOwnUpload();
                  keepOwnPicture(file).then(
                    ({ url, kept }) => {
                      if (!kept) countFail("ownStore");
                      countBackground("own");
                      setOwn(url);
                      setRoom(null);
                      setBackground(OWN_BACKGROUND);
                    },
                    () => {
                      countFail("ownOpen");
                      setToast("Couldn't open that picture");
                    },
                  );
                }}
                onFloorGrid={setFloorGrid}
                onResetPlace={() => stage?.setPlace({ x: 0, z: 0, yaw: 0, y: 0 })}
                many={members.length > 1}
                locked={locked}
                onLock={setLocked}
                dancing={!!group && Object.keys(group.parts).length > 1}
                onLineUp={() => {
                  stage?.lineUp();
                  setPlaced((n) => n + 1);
                }}
              />
            )}
            {panel === "pose" && stage && (
              <PosePanel
                pose={stage.editedPose}
                joint={poseJoint}
                available={stage.poseJoints}
                recorded={!!perfChoice}
                onJoint={(h) => {
                  stage.setPoseJoint(h);
                  setPoseJoint(h);
                }}
                onPose={editPose}
              />
            )}
            {panel === "save" && stage && (
              <SavePanel
                stage={stage}
                box={boxRef}
                ratio={ratio}
                onRatio={setRatio}
                fileName={() => fileName(member?.en, worn, motion?.id)}
                onShare={() => void share()}
                onStatus={setToast}
                transparent={background === TRANSPARENT_BACKGROUND && !room}
                member={member ?? null}
                live={!!perfChoice}
                scene={() => new URL(buildLink(linkState(), true)).search}
                sceneName={sceneName}
                onStartOver={startOver}
              />
            )}
          </div>
        </section>
      )}

      {/* the sections' tabs: along the foot on a phone, a rail at the side on a wide screen */}
      <nav
        ref={tabsRef}
        aria-label="Viewer sections"
        className={`absolute inset-x-0 bottom-0 flex border-t ${RULE} ${WINDOW} ${navShown ? "" : "pb-[env(safe-area-inset-bottom)]"} md:hidden`}
      >
        {PANELS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => {
              setPanel((p) => (p === id ? null : id));
              setAdding(false);
            }}
            aria-pressed={panel === id}
            className={`relative flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] ${panel === id ? "font-semibold text-game-accent" : SOFT_TEXT}`}
          >
            {panel === id && <span className="absolute inset-x-3 top-0 h-[3px] rounded-b bg-game-tab" aria-hidden />}
            <Icon size={20} />
            {label}
          </button>
        ))}
      </nav>
      <nav
        ref={railRef}
        aria-label="Viewer sections"
        className={`absolute right-3 top-1/2 hidden -translate-y-1/2 flex-col gap-1 rounded-xl p-1.5 md:flex ${WINDOW} transition-opacity duration-200 motion-reduce:transition-none ${chrome || panel ? "opacity-100" : "pointer-events-none opacity-0"}`}
      >
        {PANELS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => {
              setPanel((p) => (p === id ? null : id));
              setAdding(false);
            }}
            aria-pressed={panel === id}
            className={`flex h-16 w-16 flex-col items-center justify-center gap-1 rounded-lg text-[11px] font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-game-accent ${panel === id ? "bg-game-accent text-white" : "hover:bg-game-pale"}`}
          >
            <Icon size={22} />
            {label}
          </button>
        ))}
      </nav>
      </div>
      {nav.phoneBar}
      {nav.menu}
    </div>
  );
}

/**
 * Who's on the stage: a face per member (her select card's, in a circle), the chosen one ringed in the game's gradient
 * (its chosen-icon frame, ui_shop_frame_choice) with a button to take her off, and + to add another. Alone on stage,
 * "Add member +" (the user's wording: + alone didn't say what it adds).
 */
function MemberBar({ members, selected, adding, full, onSelect, onRemove, onAdd }: {
  members: { id: string; worn: string | null }[];
  selected: string;
  adding: boolean;
  full: boolean;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
}) {
  const many = members.length > 1;
  const row = useSideScrollRow<HTMLDivElement>();
  return (
    <div ref={row.ref} style={row.style} className="pointer-events-auto mt-0.5 flex max-w-full items-center gap-1.5 overflow-x-auto py-1 pl-0.5 pr-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="On stage">
      {many && members.map((m) => {
        const who = m.worn ? castMember(characterOf(faceOf(m.worn))) : undefined;
        const on = m.id === selected;
        return (
          <span key={m.id} className="relative shrink-0">
            <button
              onClick={() => onSelect(m.id)}
              aria-pressed={on}
              aria-label={who?.en ?? "Loading"}
              title={who?.en}
              className={`block h-11 w-11 overflow-hidden rounded-full p-[3px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${on ? "bg-game-grad" : "bg-white/90"}`}
            >
              {who ? (
                <img src={assetUrl(cardUrl(who))} alt="" className="h-full w-full rounded-full bg-white object-cover object-[50%_18%] [transform:scale(1.35)_translateY(8%)]" />
              ) : (
                <span className="block h-full w-full rounded-full bg-white" />
              )}
            </button>
            {on && (
              <button
                onClick={() => onRemove(m.id)}
                aria-label={`Take ${who?.en ?? "her"} off the stage`}
                title="Take her off the stage"
                className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-game-slate text-white ring-2 ring-white"
              >
                <X size={12} />
              </button>
            )}
          </span>
        );
      })}
      <button
        onClick={onAdd}
        disabled={full && !adding}
        aria-pressed={adding}
        aria-label={adding ? "Stop adding" : "Add a member"}
        title={full && !adding ? `The stage holds ${MAX_MEMBERS} here` : adding ? "Stop adding" : "Add a member"}
        className={`flex h-11 shrink-0 items-center justify-center gap-1 rounded-full px-3 text-sm font-medium shadow-sm disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${adding ? "bg-game-accent text-white" : "bg-white/90 text-game-accent"} ${many ? "w-11 px-0" : ""}`}
      >
        {!many && <span>Add member</span>}
        <Plus size={18} />
      </button>
    </div>
  );
}

/** Her name plate from the game (learning_member_name), or her name on her colour where the game has none. */
function NamePlate({ member }: { member: CastMember }) {
  const url = plateUrl(member);
  if (url) return <img src={assetUrl(url)} alt={member.ja} className="h-9 w-auto md:h-11" width={216} height={36} />;
  return <span className="rounded-full bg-[var(--mc)] px-4 py-1 font-jp text-base font-bold text-[var(--mc-on)]">{member.ja}</span>;
}

function fileName(who: string | undefined, worn: string | null, motion: string | undefined) {
  return ["hasu", who?.split(" ")[0]?.toLowerCase(), worn ? outfitOf(worn).replace("3d_costume_", "") : null, motion?.replace(/^mot_/, "m")]
    .filter(Boolean)
    .join("-");
}

/** The play bar, floating over the foot of the stage in one row: play, the clock, scrub, speed, repeat. */
function PlayBar({ elRef, stage, visible, label, title, centre, bottom, abovePhoneBar, fanCam, onFanCam }: {
  /** The fan cam is on (the game's idol camera on her), and turning it on or off. */
  fanCam: boolean;
  onFanCam: (on: boolean) => void;
  /** The bar's element (React 18 doesn't pass `ref` to a function component). */
  elRef: React.Ref<HTMLDivElement>;
  stage: CharacterStage;
  visible: boolean;
  /** What's playing: the motion's name, or the song and who dances it. */
  label: string;
  title: string;
  /** The middle of the open stage on a wide screen (else the bar spans the phone's width). */
  centre: number | null;
  /** A phone's bar sitting on an open sheet: its distance from the bottom (else just above the tabs). */
  bottom: number | null;
  /** The site-wide phone tab bar sits beneath the stage (so safe-area-inset-bottom is already accounted for). */
  abovePhoneBar?: boolean;
}) {
  const [clock, setClock] = useState({ time: stage.time, duration: stage.duration, paused: stage.paused });
  const [speed, setSpeed] = useState(stage.speed);
  const [repeat, setRepeat] = useState(stage.repeat);
  useEffect(() => {
    return stage.addTimeListener((time, duration, paused) =>
      setClock((c) => (Math.abs(c.time - time) < 0.02 && c.duration === duration && c.paused === paused ? c : { time, duration, paused })));
  }, [stage]);
  const btn = "flex h-11 w-11 shrink-0 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-game-accent";
  // its width on a wide screen: half the room the window and rail leave, within limits (a phone's runs edge to edge)
  const width = centre !== null ? Math.min(736, Math.max(280, centre * 2 - 32)) : null;
  // room for the name and the time in the row: else they're a line above it, so the slider keeps its width (a wide
  // screen with a window open leaves the bar about 300 px; the name in the row had left the slider none)
  const roomy = width !== null && width >= 560;
  const time = (
    <span className="shrink-0 text-xs tabular-nums">
      {fmtTime(clock.time)}<span className={SOFT_TEXT}> / {fmtTime(clock.duration)}</span>
    </span>
  );
  return (
    <div
      ref={elRef}
      className={`absolute z-10 px-2 transition-opacity duration-200 motion-reduce:transition-none md:px-0 ${visible ? "opacity-100" : "pointer-events-none opacity-0"}`}
      style={centre !== null
        ? { left: centre, transform: "translateX(-50%)", bottom: 16, width: width ?? undefined }
        : { left: 0, right: 0, bottom: bottom ?? (abovePhoneBar ? 64 : "calc(56px + env(safe-area-inset-bottom) + 8px)") }}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
    >
      {/* the motion's name: in the row after play where the bar is wide (as Cleista's motion bar has it), else on a
          line above the row with the time */}
      <div className={`rounded-xl px-2 py-1 ${WINDOW}`} role="group" aria-label="Motion">
        {!roomy && (
          <div className="flex items-baseline gap-2 px-1.5 pb-0.5 pt-1">
            <span className="min-w-0 flex-1 truncate font-jp text-sm font-semibold" title={title || undefined}>{label}</span>
            {time}
          </div>
        )}
        <div className="flex items-center gap-1">
          <button className={`${btn} bg-game-grad text-white shadow-[0_2px_6px_rgba(101,150,252,0.4)]`} onClick={() => stage.setPaused(!clock.paused)} aria-label={clock.paused ? "Play" : "Pause"}>
            {clock.paused ? <Play size={18} fill="currentColor" /> : <Pause size={18} fill="currentColor" />}
          </button>
          {roomy && (
            <>
              <span className="min-w-0 max-w-[40%] truncate px-1.5 font-jp text-sm font-semibold" title={title || undefined}>
                {label}
              </span>
              <span className="ml-1 shrink-0">{time}</span>
            </>
          )}
          <input
            type="range"
            min={0}
            max={Math.max(0.01, clock.duration)}
            step={0.01}
            value={Math.min(clock.time, clock.duration)}
            onChange={(e) => stage.seek(Number(e.target.value))}
            aria-label="Motion time"
            className="mx-2 h-11 min-w-0 flex-1 accent-game-accent"
          />
          <button
            className={`${btn} w-12 text-xs font-medium tabular-nums hover:bg-game-pale`}
            onClick={() => {
              const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
              stage.speed = next;
              setSpeed(next);
            }}
            aria-label={`Speed ${speed}×`}
            title="Speed"
          >
            {speed}×
          </button>
          <button
            className={`${btn} hover:bg-game-pale ${fanCam ? "bg-game-accent text-white hover:bg-game-accent" : SOFT_TEXT}`}
            onClick={() => onFanCam(!fanCam)}
            aria-pressed={fanCam}
            aria-label="Fan cam"
            title={fanCam ? "Fan cam: on (drag to turn it, pinch to zoom)" : "Fan cam: follow her"}
          >
            <Focus size={18} />
          </button>
          <button
            className={`${btn} hover:bg-game-pale ${repeat ? "text-game-accent" : SOFT_TEXT}`}
            onClick={() => {
              stage.repeat = !repeat;
              setRepeat(!repeat);
            }}
            aria-pressed={repeat}
            aria-label="Repeat"
            title={repeat ? "Repeat: on" : "Repeat: off"}
          >
            <Repeat size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}

/** A place at the stage's middle, facing front, on the floor. */
const isOrigin = (p: Place | null) => !!p && !p.x && !p.z && !p.yaw && !p.y;

/** Choices in one row, the picked one filled in her colour (shots, angles, sizes, Hers / All). */
function Segmented<T extends string | number>({ options, value, onChange, cols }: {
  options: { id: T; label: React.ReactNode }[];
  value: T | null;
  onChange: (v: T) => void;
  cols?: number;
}) {
  return (
    <div className="grid gap-1 rounded-lg bg-game-strip p-1" style={{ gridTemplateColumns: `repeat(${cols ?? options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button
          key={String(o.id)}
          onClick={() => onChange(o.id)}
          aria-pressed={value === o.id}
          className={`min-h-[44px] rounded-md px-1.5 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-game-accent ${value === o.id ? "bg-game-slate font-semibold text-white" : "bg-white text-game-accent hover:bg-game-pale"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The top of a panel that switches between whole lists (Story / Lives): the game's tabs (ui_common_tab_base_on/off), the
 * picked one's label in its accent over a blue underline. Its unpicked label (#d3d4d4) is too faint to read here: ours
 * is the panel's soft text.
 */
function Tabs<T extends string>({ options, value, onChange }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className={`flex border-b ${RULE}`} role="tablist">
      {options.map((o) => (
        <button
          key={o.id}
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={`relative min-h-[44px] flex-1 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-game-accent ${value === o.id ? "font-semibold text-game-accent" : `${SOFT_TEXT} hover:text-[#1b2230]`}`}
        >
          {o.label}
          {value === o.id && <span className="absolute inset-x-3 -bottom-px h-[3px] rounded-full bg-game-tab" aria-hidden />}
        </button>
      ))}
    </div>
  );
}

/** A filter in a row of them: the game's blue pill toggle (ui_common_btn_blue_on/off), filled when on, pale when off. */
function Chip({ on, onClick, children, label }: { on: boolean; onClick: () => void; children: React.ReactNode; label?: string }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      aria-label={label}
      className={`flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-accent ${on ? "bg-game-accent font-semibold text-white" : "bg-game-pale text-game-accent hover:bg-[#e3f0ff]"}`}
    >
      {children}
    </button>
  );
}

/**
 * Whose motions or lives a list shows: everyone, or one member (her badge and name). A dropdown of the chips (a row
 * that scrolled sideways couldn't be scrolled with a mouse): it closes on a pick, a click outside or Escape.
 */
function MemberFilter({ members, value, onChange, all = true }: {
  members: number[];
  value: number | null;
  onChange: (cid: number | null) => void;
  /** Offer "All" (everyone's); without it the button says "Whose" while none is picked. */
  all?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key, true);
    };
  }, [open]);
  const pick = (cid: number | null) => {
    onChange(cid);
    setOpen(false);
  };
  const label = (cid: number) => (
    <>
      <MemberBadge characterId={cid} size={18} decorative />
      <span className="font-jp">{castMember(cid)?.ja.split(" ").pop()}</span>
    </>
  );
  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`Whose: ${value === null ? "everyone" : castMember(value)?.en ?? ""}`}
        className="flex min-h-[40px] items-center gap-1.5 rounded-full bg-game-pale pl-3 pr-2 text-sm font-semibold text-game-accent hover:bg-[#e3f0ff] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-accent"
      >
        {value === null ? (all ? "All" : "Whose") : label(value)}
        <ChevronDown size={16} className={`transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-20 mt-1.5 flex w-max max-w-[min(22rem,calc(100vw-2rem))] flex-wrap gap-1.5 rounded-2xl bg-white p-2 shadow-lg ring-1 ring-black/5" role="group" aria-label="Whose">
          {all && <Chip on={value === null} onClick={() => pick(null)}>All</Chip>}
          {members.map((cid) => (
            <Chip key={cid} on={value === cid} onClick={() => pick(cid)} label={castMember(cid)?.en}>{label(cid)}</Chip>
          ))}
        </div>
      )}
    </div>
  );
}

const pickedRing = (on: boolean) =>
  on ? "outline outline-[3px] outline-offset-2 outline-game-accent" : "hover:outline hover:outline-2 hover:outline-offset-2 hover:outline-[#c9ced8]";

function CharacterPanel({ current, catalog, onPick }: { current: number | null; catalog: CostumeCatalog | null; onPick: (cid: number) => void }) {
  return (
    <div className="space-y-5">
      {UNITS.map((u) => (
        <section key={u.en} aria-label={u.en}>
          <h3 className="mb-2 flex h-10 items-center">
            {u.logo ? (
              <img src={assetUrl(unitLogoUrl(u.logo))} alt={u.en} className="h-10 w-auto" />
            ) : (
              <span className="font-jp text-sm font-semibold">{u.ja}<span className={`ml-2 font-sans font-normal ${SOFT_TEXT}`}>{u.en}</span></span>
            )}
          </h3>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-3 md:grid-cols-[repeat(auto-fill,minmax(120px,1fr))]">
            {u.members.map((m) => {
              const wearable = !catalog || catalog.costumes.some((c) => c.characterId === m.cid && c.exported);
              return (
                <button
                  key={m.cid}
                  onClick={() => onPick(m.cid)}
                  disabled={!wearable}
                  aria-pressed={m.cid === current}
                  aria-label={`${m.ja} ${m.en}`}
                  title={m.en}
                  className={`rounded-lg disabled:opacity-40 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-game-accent ${pickedRing(m.cid === current)}`}
                >
                  <img src={assetUrl(cardUrl(m))} alt="" loading="lazy" width={263} height={323} className="h-auto w-full" />
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

/**
 * Her outfits, or (the filter) another member's worn with her head and hair (the head & hair graft, `outfit+head`, as
 * the choreo viewer's cast editor offers it), or the starred ones; her saved looks above them.
 */
function OutfitPanel({ cid, catalog, worn, onPick, looks }: {
  /** Who she is: her head's character. */
  cid: number;
  catalog: CostumeCatalog | null;
  /** What she wears (a worn key: an outfit, or "outfit+head"). */
  worn: string | null;
  onPick: (worn: string) => void;
  looks: React.ReactNode;
}) {
  /** Whose outfits the grid shows: hers to start with, anyone's by the filter. */
  const [whose, setWhose] = useState(cid);
  const [favsOnly, setFavsOnly] = useState(false);
  const [favs, toggleFav] = useFavourites("outfit");
  useEffect(() => setWhose(cid), [cid]);
  /** Her head and hair as she has them now: the costume her face comes from. */
  const head = worn ? faceOf(worn) : null;
  const outfit = worn ? outfitOf(worn) : null;
  /** What wearing a costume means here: hers whole, another's with her head. */
  const wear = (id: string) => (characterOf(id) === cid || !head ? id : rigKey(id, head));
  const costumes = useMemo(() => {
    const all = catalog?.costumes ?? [];
    if (favsOnly) return favs.map((id) => all.find((c) => c.id === id)).filter((c): c is CatalogCostume => !!c);
    const out = all.filter((c) => c.characterId === whose);
    return out.sort((a, b) => Number(b.exported) - Number(a.exported) || a.seriesId - b.seriesId || a.hair - b.hair);
  }, [catalog, whose, favsOnly, favs]);
  // each member's usual hairstyle (most of her costumes'): other ones are tagged
  const usualHair = useMemo(() => {
    const count = new Map<number, Map<number, number>>();
    for (const c of catalog?.costumes ?? []) {
      const hers = count.get(c.characterId) ?? new Map<number, number>();
      hers.set(c.hair, (hers.get(c.hair) ?? 0) + 1);
      count.set(c.characterId, hers);
    }
    return new Map([...count].map(([who, hairs]) => [who, [...hairs].sort((a, b) => b[1] - a[1])[0][0]]));
  }, [catalog]);
  if (!catalog) return <p className={`text-sm ${SOFT_TEXT}`}>Loading costumes…</p>;
  const wearers = STORY_MEMBERS.filter((c) => catalog.costumes.some((x) => x.characterId === c && x.exported));
  const herName = castMember(cid)?.ja.split(" ").pop() ?? "";
  return (
    <div className="space-y-4">
      {looks}
      <div>
        <div className="flex flex-wrap items-center gap-1.5">
          <MemberFilter
            members={wearers}
            value={favsOnly ? null : whose}
            all={false}
            onChange={(c) => {
              setFavsOnly(false);
              if (c !== null) setWhose(c);
            }}
          />
          <Chip on={favsOnly} onClick={() => setFavsOnly((f) => !f)}>
            <Star size={15} className={favsOnly ? "fill-white" : ""} aria-hidden /> Favourites
          </Chip>
        </div>
        {(favsOnly || whose !== cid) && (
          <p className={`mt-1.5 text-xs ${SOFT_TEXT}`}>
            {favsOnly && !costumes.length
              ? "Star an outfit to keep it here."
              : <>Another member&apos;s outfit goes on with <span className="font-jp">{herName}</span>&apos;s own head and hair.</>}
          </p>
        )}
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(108px,1fr))] gap-3 md:grid-cols-[repeat(auto-fill,minmax(150px,1fr))]">
        {costumes.map((c) => {
          const { en, ja } = costumeLabel(catalog, c.id);
          const on = c.id === outfit;
          const theirs = c.characterId !== cid;
          return (
            <div key={c.id} className="group relative">
              <button
                onClick={() => onPick(wear(c.id))}
                disabled={!c.exported}
                aria-pressed={on}
                title={`${ja || c.nameJa} (${c.id})`}
                className={`flex w-full flex-col overflow-hidden rounded-lg bg-[var(--mc-soft)] text-left disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-game-accent ${pickedRing(on)}`}
              >
                <div className="relative aspect-[3/4] w-full">
                  {c.thumb ? (
                    <img src={thumbUrl(c.id)} alt="" loading="lazy" className={`h-full w-full object-cover ${c.exported ? "" : "opacity-30 grayscale"}`} />
                  ) : (
                    <div className="flex h-full items-center justify-center text-[#c9ced8]"><Shirt size={36} /></div>
                  )}
                  {on && (
                    <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-game-accent text-white">
                      <Check size={14} strokeWidth={3} />
                    </span>
                  )}
                  <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1">
                    {/* whose outfit, where it isn't hers */}
                    {theirs && <MemberBadge characterId={c.characterId} size={18} className="ring-2 ring-white" />}
                    {c.hair !== usualHair.get(c.characterId) && <span className="rounded bg-white/90 px-1.5 text-[11px]">Hair {c.hair}</span>}
                  </span>
                </div>
                <div className="bg-white px-2 py-1.5">
                  <div className={`truncate text-sm ${c.exported ? "" : SOFT_TEXT}`}>{en}</div>
                  <div className={`truncate font-jp text-[11px] ${SOFT_TEXT}`}>{c.exported ? ja : "Not available"}</div>
                </div>
              </button>
              {c.exported && <StarButton on={favs.includes(c.id)} onToggle={() => toggleFav(c.id)} label={en} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The story's motions, or a live's songs danced from the recordings. */
function MotionPanel({ cid, together, current, perf, playing, taken, stage, onPick, onPickPerformance }: {
  cid: number | null;
  /** Several members on the stage: a song picked is danced by all of them, each her own part. */
  together: boolean;
  current: string | null;
  perf: PerfChoice | null;
  /** The live's song on the stage (others may dance it while she doesn't), and the parts the others dance. */
  playing: { live: string; song: number } | null;
  taken: number[];
  stage: CharacterStage | null;
  onPick: (id: string, intro: boolean) => void;
  onPickPerformance: (p: PerfChoice, at?: number, keepTime?: boolean) => void;
}) {
  const [tab, setTab] = useState<"story" | "lives">(perf ? "lives" : "story");
  return (
    <div>
      <Tabs options={[{ id: "story", label: "Story" }, { id: "lives", label: "Lives" }]} value={tab} onChange={setTab} />
      <div className="mt-3">
        {tab === "story" ? (
          <StoryMotions cid={cid} current={current} onPick={onPick} />
        ) : (
          <LivesPanel cid={cid} current={perf} playing={playing} taken={taken} together={together} stage={stage} onPick={onPickPerformance} />
        )}
      </div>
    </div>
  );
}

interface LiveEntry {
  name: string;
  liveStart: string;
  thumbnail?: string;
  characters: number[];
  liveType: number;
  viewer?: { id: string; songs?: number; members?: number };
}

let liveListPromise: Promise<LiveEntry[]> | null = null;
/** The archive's lives the viewer has the recordings of (public/data/live_index.json), newest first. */
function loadLiveList(): Promise<LiveEntry[]> {
  liveListPromise ??= fetch(dataUrl("live_index.json"))
    .then((r) => {
      if (!r.ok) throw new Error(`live_index.json: HTTP ${r.status}`);
      return r.json() as Promise<{ lives: LiveEntry[] }>;
    })
    .then((j) => j.lives.filter((l) => l.viewer?.id && (l.viewer.members ?? 1) > 0).sort((a, b) => b.liveStart.localeCompare(a.liveStart)));
  liveListPromise.catch(() => (liveListPromise = null));
  return liveListPromise;
}

const jstDate = (iso: string) => new Date(Date.parse(iso) + 9 * 3600e3).toISOString().slice(0, 10);

/**
 * Pick a live (the archive's, with the recording), then whose part and which song: she dances it from the
 * recording, as the choreo viewer's cast editor puts any recording on any body.
 */
function LivesPanel({ cid, current, playing, taken, together, stage, onPick }: {
  cid: number | null;
  /** Her part of the song on the stage, if she dances it. */
  current: PerfChoice | null;
  /** The song on the stage (danced by her, others, or both). */
  playing: { live: string; song: number } | null;
  /** The parts the other members dance. */
  taken: number[];
  together: boolean;
  stage: CharacterStage | null;
  onPick: (p: PerfChoice, at?: number, keepTime?: boolean) => void;
}) {
  const [list, setList] = useState<LiveEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  /** Whose lives the list shows (null: everyone's); hers to start with, when she's in any. */
  const [who, setWho] = useState<number | null | undefined>(undefined);
  const [open, setOpen] = useState<string | null>(current?.live ?? playing?.live ?? null);
  const [info, setInfo] = useState<LiveInfo | null>(null);
  const [by, setBy] = useState<number | null>(current?.by ?? null);
  // another member chosen (or a part switched): her part
  useEffect(() => {
    if (current) setBy(current.by);
  }, [current?.by]); // eslint-disable-line react-hooks/exhaustive-deps
  const [shown, setShown] = useState(MOTIONS_SHOWN);
  /** Fes×LIVE (liveType 1) or With×MEETS (2): the game's archive keeps them apart the same way (LiveBrowser's tabs). */
  const [kind, setKind] = useState<1 | 2>(1);
  useEffect(() => {
    let live = true;
    loadLiveList()
      .then((l) => {
        if (!live) return;
        setList(l);
        const on = l.find((x) => x.viewer?.id === (current?.live ?? playing?.live));
        if (on && (on.liveType === 1 || on.liveType === 2)) setKind(on.liveType);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setInfo(null);
    if (!open) return;
    let live = true;
    loadLive(open)
      .then((i) => {
        if (!live) return;
        setInfo(i);
        // whose part: the one asked for, else hers when she performed, else the first no one else dances
        const members = i.index.members.map((m) => m.characterId);
        setBy((b) => (b !== null && members.includes(b) ? b : cid !== null && members.includes(cid) ? cid
          : (members.find((m) => !taken.includes(m)) ?? members[0] ?? null)));
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [open, cid]);
  const ofKind = list ? list.filter((l) => l.liveType === kind) : [];
  const inThem = new Set(ofKind.flatMap((l) => l.characters));
  const members = UNITS.flatMap((u) => u.members.map((m) => m.cid)).filter((c) => inThem.has(c));
  const whose = who === undefined ? (cid !== null && inThem.has(cid) ? cid : null) : who !== null && !inThem.has(who) ? null : who;
  const lives = whose === null ? ofKind : ofKind.filter((l) => l.characters.includes(whose));
  if (failed) return <p className={`text-sm ${SOFT_TEXT}`}>Couldn&apos;t load the lives.</p>;
  if (!list) return <p className={`text-sm ${SOFT_TEXT}`}>Loading lives…</p>;
  if (open) {
    const entry = list.find((l) => l.viewer?.id === open);
    const playingHere = playing?.live === open ? playing : null;
    // another part of the song playing carries on from where it is, playing or paused as it was (whoever danced it
    // takes hers); she joins it so if she wasn't dancing
    const pickMember = (m: number) => {
      setBy(m);
      if (playingHere && m !== current?.by) onPick({ live: open, song: playingHere.song, by: m }, stage?.songTime ?? 0, true);
    };
    return (
      <div>
        <button onClick={() => setOpen(null)} className="mb-2 flex min-h-[44px] items-center gap-1 text-sm font-medium text-game-accent">
          ‹ All {kind === 1 ? "Fes×LIVE" : "With×MEETS"}
        </button>
        <h3 className="font-jp text-sm font-semibold">{entry?.name ?? info?.index.title ?? open}</h3>
        {!info ? (
          <p className={`mt-2 text-sm ${SOFT_TEXT}`}>Loading…</p>
        ) : !info.index.members.length ? (
          <p className={`mt-2 text-sm ${SOFT_TEXT}`}>No one&apos;s motion was recorded in this stream.</p>
        ) : (
          <>
            <h4 className="mb-1.5 mt-3 text-xs font-semibold">Whose part</h4>
            <div className="flex flex-wrap gap-1.5">
              {info.index.members.map((m) => {
                const who = castMember(m.characterId);
                const theirs = !!playingHere && taken.includes(m.characterId);
                return (
                  <Chip key={m.characterId} on={by === m.characterId} onClick={() => pickMember(m.characterId)} label={theirs ? `${who?.en ?? m.name} (danced by another member)` : undefined}>
                    <MemberBadge characterId={m.characterId} size={18} decorative />
                    <span className="font-jp">{who?.ja.split(" ").pop() ?? m.name}</span>
                    {theirs && <Users size={14} aria-hidden />}
                  </Chip>
                );
              })}
            </div>
            {together && <p className={`mt-1.5 text-xs ${SOFT_TEXT}`}>Everyone on the stage dances: each her own part, or one that&apos;s free.</p>}
            <h4 className="mb-1 mt-3 text-xs font-semibold">{liveByChapter(info.index) ? "Chapters" : "Songs"}</h4>
            <ul className={`divide-y ${RULE}`}>
              {info.songs.map((song, i) => (
                <SongRow
                  key={i}
                  song={song}
                  on={!!playingHere && playingHere.song === i}
                  stage={stage}
                  disabled={by === null}
                  onPlay={(at) => by !== null && onPick({ live: open, song: i, by }, at)}
                />
              ))}
            </ul>
          </>
        )}
      </div>
    );
  }
  return (
    <div>
      <div className="flex gap-1.5" role="group" aria-label="Kind">
        {([[1, "Fes×LIVE"], [2, "With×MEETS"]] as const).map(([k, label]) => (
          <Chip key={k} on={kind === k} onClick={() => { setKind(k); setShown(MOTIONS_SHOWN); }}>{label}</Chip>
        ))}
      </div>
      <div className="mt-1">
        <MemberFilter members={members} value={whose} onChange={(c) => { setWho(c); setShown(MOTIONS_SHOWN); }} />
      </div>
      <p className={`mt-2 text-xs ${SOFT_TEXT}`}>Danced from the recordings: {lives.length} of {ofKind.length}.</p>
      <ul className={`mt-1 divide-y ${RULE}`}>
        {lives.slice(0, shown).map((l) => (
          <li key={l.viewer!.id}>
            <button onClick={() => setOpen(l.viewer!.id)} className="flex min-h-[56px] w-full items-center gap-3 rounded-md px-1 py-1.5 text-left hover:bg-[#f5f6f8]">
              {l.thumbnail ? (
                <img src={assetUrl(`/assets/${l.thumbnail}`)} alt="" loading="lazy" className="h-10 w-[71px] shrink-0 rounded-md bg-[#f0f2f5] object-cover" />
              ) : (
                <span className="h-10 w-[71px] shrink-0 rounded-md bg-[#f0f2f5]" />
              )}
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 font-jp text-sm leading-snug">{l.name}</span>
                <span className={`block text-[11px] tabular-nums ${SOFT_TEXT}`}>{jstDate(l.liveStart)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {lives.length > shown && (
        <button onClick={() => setShown((n) => n + MOTIONS_SHOWN)} className="mt-2 min-h-[44px] w-full rounded-lg text-sm font-medium text-game-accent hover:bg-game-pale">
          Show more
        </button>
      )}
    </div>
  );
}

/**
 * A song or chapter: tap to dance it from the start, or drag its slider to start (or, playing, move) anywhere in it.
 * The playing one's slider follows the clock.
 */
function SongRow({ song, on, stage, disabled, onPlay }: {
  song: LiveSong;
  on: boolean;
  stage: CharacterStage | null;
  disabled: boolean;
  onPlay: (at: number) => void;
}) {
  const length = Math.max(0.01, song.end - song.start);
  const [t, setT] = useState(0);
  /** A drag on a song that isn't playing: where it will start, once the drag lets go. */
  const [aim, setAim] = useState<number | null>(null);
  const commit = () => {
    if (aim === null) return;
    onPlay(aim);
    setAim(null);
  };
  useEffect(() => {
    if (!on || !stage) return;
    // (the song's place, which the play bar's isn't when the selected member has left it for a story motion)
    const song = () => stage.songTime ?? 0;
    setT(song());
    return stage.addTimeListener(() => setT((x) => (Math.abs(x - song()) < 0.25 ? x : song())));
  }, [on, stage]);
  return (
    <li className={`relative rounded-md px-2 pb-1 pt-1.5 ${on ? "bg-game-pale" : ""}`}>
      {on && <span className="absolute inset-y-1.5 left-0 w-1 rounded-sm bg-game-grad" aria-hidden />}
      <button onClick={() => onPlay(0)} disabled={disabled} aria-pressed={on} className="flex min-h-[40px] w-full items-center gap-2 pl-1 text-left">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{song.label}</span>
          {song.sub && <span className={`block truncate font-jp text-[11px] ${SOFT_TEXT}`}>{song.sub}</span>}
        </span>
        <span className={`shrink-0 text-xs tabular-nums ${SOFT_TEXT}`}>{on ? `${fmtTime(t).replace(/\.\d$/, "")} / ` : ""}{fmtTime(length).replace(/\.\d$/, "")}</span>
      </button>
      <input
        type="range"
        min={0}
        max={length}
        step={0.1}
        value={on ? Math.min(t, length) : (aim ?? 0)}
        disabled={disabled}
        onChange={(e) => {
          const at = Number(e.target.value);
          if (on && stage) stage.seek(at);
          else setAim(at);
        }}
        // captured, so a mouse let go off the slider still starts the song
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerUp={commit}
        onKeyUp={commit}
        aria-label={`${song.label}: where to start`}
        className="h-6 w-full accent-game-accent"
      />
    </li>
  );
}

/** The members the story motions name (motions.json `characters`), in the game's order. */
const STORY_MEMBERS = UNITS.flatMap((u) => u.members.map((m) => m.cid));

function StoryMotions({ cid, current, onPick }: { cid: number | null; current: string | null; onPick: (id: string, intro: boolean) => void }) {
  const [list, setList] = useState<MotionInfo[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  /** Whose motions the list shows (null: everyone's): hers to start with. */
  const [by, setBy] = useState<number | null>(cid);
  const [shown, setShown] = useState(MOTIONS_SHOWN);
  const [thumbs, setThumbs] = useState<Record<string, MotionThumb>>({});
  /** The starred motions only (anyone's, in the order they were starred). */
  const [favsOnly, setFavsOnly] = useState(false);
  const [favs, toggleFav] = useFavourites("motion");
  useEffect(() => {
    let live = true;
    loadMotionList()
      .then((l) => live && setList(l))
      .catch(() => live && setFailed(true));
    void loadMotionThumbs().then((t) => live && setThumbs(t));
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => setBy(cid), [cid]);
  useEffect(() => setShown(MOTIONS_SHOWN), [query, by, cid]);
  const whose = by !== null ? castMember(by)?.motionName : undefined;
  // her own pose pinned on top while the list is hers (or everyone's) and not searched
  const signature = cid !== null && (by === null || by === cid) && !query.trim() && !favsOnly ? signatureOf(cid) : null;
  const matches = useMemo(() => {
    if (!list) return [];
    const q = query.trim();
    const found = (m: MotionInfo) => !q || m.description?.includes(q) || m.id.includes(q);
    if (favsOnly) return favs.map((id) => list.find((m) => m.id === id)).filter((m): m is MotionInfo => !!m && found(m));
    return list.filter((m) => m.id !== signature?.id && (!whose || m.characters.includes(whose)) && found(m));
  }, [list, query, whose, signature?.id, favsOnly, favs]);
  if (failed) return <p className={`text-sm ${SOFT_TEXT}`}>Couldn&apos;t load the motions.</p>;
  if (!list) return <p className={`text-sm ${SOFT_TEXT}`}>Loading motions…</p>;
  const signatureInfo = signature ? list.find((m) => m.id === signature.id) : undefined;
  return (
    <div>
      <label className="flex items-center gap-2 rounded-lg bg-[#f0f2f5] px-3 focus-within:outline focus-within:outline-2 focus-within:outline-game-accent">
        <Search size={16} className={`shrink-0 ${SOFT_TEXT}`} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="立ち, 手を振る, 30030…"
          className="h-11 min-w-0 flex-1 bg-transparent font-jp text-sm outline-none placeholder:text-[#8a93a3]"
          aria-label="Search motions"
        />
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {!favsOnly && <MemberFilter members={STORY_MEMBERS} value={by} onChange={setBy} />}
        <Chip on={favsOnly} onClick={() => setFavsOnly((f) => !f)}>
          <Star size={15} className={favsOnly ? "fill-white" : ""} aria-hidden /> Favourites
        </Chip>
      </div>
      <p className={`mt-1 text-xs ${SOFT_TEXT}`}>
        {favsOnly
          ? (favs.length ? `Your favourites: ${matches.length}.` : "Star a motion to keep it here.")
          : <>The story&apos;s motions, most used first: {matches.length + (signatureInfo ? 1 : 0)} of {list.length}.</>}
      </p>
      <ul className={`mt-1 divide-y ${RULE}`}>
        {signature && signatureInfo && (
          <MotionRow m={signatureInfo} note="Her pose" thumb={thumbs[signature.id]} active={current === signature.id} onPick={() => onPick(signature.id, signature.intro)}
            starred={favs.includes(signature.id)} onStar={() => toggleFav(signature.id)} />
        )}
        {matches.slice(0, shown).map((m) => (
          <MotionRow key={m.id} m={m} thumb={thumbs[m.id]} active={current === m.id} onPick={() => onPick(m.id, true)} starred={favs.includes(m.id)} onStar={() => toggleFav(m.id)} />
        ))}
      </ul>
      {matches.length > shown && (
        <button onClick={() => setShown((n) => n + MOTIONS_SHOWN)} className="mt-2 min-h-[44px] w-full rounded-lg text-sm font-medium text-game-accent hover:bg-game-pale">
          Show more
        </button>
      )}
    </div>
  );
}

/** A thumbnail's loop takes the motion's own length, kept between these (s) so a long one still reads as moving. */
const THUMB_LOOP = { min: 1, max: 4 };

function MotionRow({ m, note, thumb, active, onPick, starred, onStar }: {
  m: MotionInfo;
  note?: string;
  thumb?: MotionThumb;
  active: boolean;
  onPick: () => void;
  starred: boolean;
  onStar: () => void;
}) {
  return (
    <li className={`flex items-center rounded-md ${active ? "bg-game-pale" : ""}`}>
      <button
        onClick={onPick}
        aria-pressed={active}
        className={`relative flex min-h-[48px] min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left ${active ? "" : "hover:bg-[#f5f6f8]"}`}
      >
        {active && <span className="absolute inset-y-1.5 left-0 w-1 rounded-sm bg-game-grad" aria-hidden />}
        {thumb && (
          // the motion as a loop: its strip slid one frame a step; still on its first for reduced motion
          <span className="ml-1 h-[60px] w-12 shrink-0 overflow-hidden rounded-md bg-white ring-1 ring-inset ring-[#e3e6ec]" aria-hidden>
            <img
              src={assetUrl(`/assets/3d/motion_thumbs/${m.id}.webp`)}
              alt=""
              loading="lazy"
              width={48 * thumb[1]}
              height={60}
              className="h-[60px] max-w-none animate-motion-strip motion-reduce:animate-none"
              style={{ width: 48 * thumb[1], "--loop": `${Math.min(THUMB_LOOP.max, Math.max(THUMB_LOOP.min, thumb[0]))}s`, "--frames": thumb[1] } as CSSProperties}
            />
          </span>
        )}
        <span className="min-w-0 flex-1 pl-1">
          <span className="block truncate font-jp text-sm">{m.description ?? m.id}</span>
          <span className={`block text-[11px] ${SOFT_TEXT}`}>{note ? `${note} · ` : ""}{m.id.replace(/^mot_/, "")}</span>
        </span>
      </button>
      <StarButton kind="row" on={starred} onToggle={onStar} label={m.description ?? m.id} />
    </li>
  );
}

/** Her face in each of her expressions, rendered from the costume on stage. */
function FacePanel({ stage, ready, worn, expressions, current, blink, recorded, onPick, onBlink, voice }: {
  stage: CharacterStage;
  /** Her voice lines (VoiceList), the window's second tab. */
  voice: React.ReactNode;
  ready: boolean;
  worn: string | null;
  expressions: { key: string; label: string }[];
  current: string | null;
  blink: boolean;
  /** A performance plays: her face is the recording's. */
  recorded: boolean;
  onPick: (key: string | null) => void;
  onBlink: (on: boolean) => void;
}) {
  const [faces, setFaces] = useState<Map<string, string>>(new Map());
  const [tab, setTab] = useState<"face" | "voice">("face");
  // drawn once the panel is up and the costume is on (and again for another costume)
  useEffect(() => {
    if (!ready || !expressions.length || tab !== "face") return;
    setFaces(new Map());
    const id = requestAnimationFrame(() => setFaces(new Map(stage.renderFaces(expressions.map((e) => e.key)).map((f) => [f.key, f.url]))));
    return () => cancelAnimationFrame(id);
  }, [stage, ready, worn, expressions, tab]);
  const tabs = (
    <div className="-mt-1 mb-3">
      <Tabs options={[{ id: "face", label: "Expressions" }, { id: "voice", label: "Voice" }]} value={tab} onChange={setTab} />
    </div>
  );
  if (tab === "voice") return <div>{tabs}{voice}</div>;
  if (!expressions.length) return <div>{tabs}<p className={`text-sm ${SOFT_TEXT}`}>{ready ? "This costume has no expressions." : "Loading…"}</p></div>;
  const active = current ?? "expression_normal";
  return (
    <div>
      {tabs}
      {recorded ? (
        <p className={`mb-3 text-sm ${SOFT_TEXT}`}>While she dances a live, her face is the recording&apos;s.</p>
      ) : (
        <label className="mb-3 flex min-h-[44px] items-center gap-3 text-sm">
          <input type="checkbox" checked={blink} onChange={(e) => onBlink(e.target.checked)} className="h-5 w-5 accent-game-accent" />
          Blink
        </label>
      )}
      <div className={`grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-3 ${recorded ? "pointer-events-none opacity-50" : ""}`}>
        {expressions.map((e) => {
          const url = faces.get(e.key);
          const on = e.key === active;
          return (
            <button
              key={e.key}
              onClick={() => onPick(e.key)}
              aria-pressed={on}
              className={`flex flex-col overflow-hidden rounded-lg bg-[var(--mc-soft)] text-left focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-game-accent ${pickedRing(on)}`}
            >
              <div className="aspect-square w-full">{url && <img src={url} alt="" className="h-full w-full" />}</div>
              <div className="bg-white px-1.5 py-1">
                <div className="truncate font-jp text-xs">{e.label}</div>
                <div className={`truncate text-[11px] ${SOFT_TEXT}`}>{expressionWords(e.key)}</div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ViewPanel({ light, onLight, framing, fov, keepSize, onKeepSize, background, own, floorGrid, floor, room, roomLoading, onFrame, onFov, onBackground, onOwnPicture, onReset, onFloorGrid, onResetPlace, onFloor, onRoom, onMatchPicture, many, locked, onLock, dancing, onLineUp, liveOn, liveCams, liveCam, onLiveCam }: {
  /** A performance plays: the live's own stage can stand behind it, and its cameras (where it has them) be the view. */
  liveOn: boolean;
  liveCams: { stream: boolean; song: boolean } | null;
  liveCam: LiveCamera | null;
  onLiveCam: (mode: LiveCamera | null) => void;
  /** Others on the stage (a shot of everyone, Line up), places locked, several dancing a live (its formation places them). */
  many: boolean;
  locked: boolean;
  onLock: (on: boolean) => void;
  dancing: boolean;
  onLineUp: () => void;
  light: LightId;
  onLight: (id: LightId) => void;
  framing: { shot: Shot | null; angle: Angle | null };
  fov: number;
  /** The lens keeps her size (a dolly zoom) rather than zooming. */
  keepSize: boolean;
  onKeepSize: (on: boolean) => void;
  background: string | null;
  /** The viewer's own picture (a data URL), if she's given one, and a new one picked. */
  own: string | null;
  onOwnPicture: (file: File) => void;
  room: string | null;
  roomLoading: string | null;
  onRoom: (id: string | null) => void;
  /** Match the floor to the background picture's lines (only with a picture). */
  onMatchPicture?: () => void;
  floorGrid: boolean;
  floor: Floor;
  onFloor: (f: Floor) => void;
  onFrame: (shot: Shot | null, angle: Angle | null) => void;
  onFov: (fov: number) => void;
  onBackground: (id: string | null) => void;
  onReset: () => void;
  onFloorGrid: (on: boolean) => void;
  onResetPlace: () => void;
}) {
  const mm = fovToMm(fov);
  // the most shown backgrounds until asked for all, and the one she's in if it isn't among them (from a link)
  const [allBackgrounds, setAllBackgrounds] = useState(false);
  const shownBackgrounds = useMemo(() => {
    const top = BACKGROUNDS.slice(0, TOP_BACKGROUNDS);
    return background && background !== OWN_BACKGROUND && background !== TRANSPARENT_BACKGROUND && !top.includes(background) ? [...top, background] : top;
  }, [background]);
  // a story chapter's backgrounds, part by part, instead (the chapters load with the window)
  const [stories, setStories] = useState<Awaited<ReturnType<typeof loadStoryBackgrounds>> | null>(null);
  const [chapter, setChapter] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    loadStoryBackgrounds().then((d) => live && setStories(d), () => undefined);
    return () => {
      live = false;
    };
  }, []);
  const chapterSeries = chapter !== null ? stories?.series.find((x) => x.id === chapter) : undefined;
  const years = useMemo(() => {
    const out: { year: string; series: StoryIndexSeries[] }[] = [];
    for (const x of stories?.series ?? []) {
      if (!x.parts.some((p) => stories!.parts[p.slug]?.length)) continue;
      const last = out[out.length - 1];
      if (last?.year === x.yearText) last.series.push(x);
      else out.push({ year: x.yearText, series: [x] });
    }
    return out;
  }, [stories]);
  // starred backgrounds and rooms (a room as room:<id>), shown together over the Room section
  const [favs, toggleFav] = useFavourites("background");
  const tile = (id: string) => (
    <div key={id} className="group relative">
      <button
        onClick={() => onBackground(id)}
        aria-pressed={background === id && !room}
        aria-label={`Background ${id.replace("story_bg_image_", "")}`}
        title={id}
        className={`block aspect-video w-full overflow-hidden rounded-md bg-[#f0f2f5] ${pickedRing(background === id && !room)}`}
      >
        <img src={bgThumbUrl(id)} alt="" loading="lazy" className="h-full w-full object-cover" />
      </button>
      <StarButton on={favs.includes(id)} onToggle={() => toggleFav(id)} label={`background ${id.replace("story_bg_image_", "")}`} />
    </div>
  );
  const roomTile = (r: { id: string; name: string }) => (
    <div key={r.id} className="group relative">
      <button
        onClick={() => onRoom(room === r.id ? null : r.id)}
        aria-pressed={room === r.id}
        title={r.name}
        className={`relative block aspect-video w-full overflow-hidden rounded-md bg-[#f0f2f5] ${pickedRing(room === r.id)}`}
      >
        <img src={roomThumbUrl(r.id)} alt="" loading="lazy" className="h-full w-full object-cover" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
        <span className="absolute inset-x-0 bottom-0 flex items-center gap-1 truncate bg-gradient-to-t from-black/70 to-transparent px-1.5 pb-0.5 pt-2 text-left font-jp text-[10px] leading-tight text-white">
          {roomLoading === r.id && <Loader2 size={10} className="shrink-0 animate-spin motion-reduce:animate-none" aria-label="Loading" />}
          <span className="truncate">{r.name}</span>
        </span>
      </button>
      <StarButton on={favs.includes(`room:${r.id}`)} onToggle={() => toggleFav(`room:${r.id}`)} label={r.name} />
    </div>
  );
  const roomsById = useMemo(() => new Map(ROOM_GROUPS.flatMap((g) => g.rooms.map((r) => [r.id, r] as const))), []);
  const favTiles = favs.map((f) => {
    if (f.startsWith("room:")) {
      const r = roomsById.get(f.slice(5));
      return r ? roomTile(r) : null;
    }
    return BACKGROUNDS.includes(f) ? tile(f) : null;
  }).filter(Boolean);
  return (
    <div className="space-y-5">
      <div>
        <h3 className="mb-1.5 text-xs font-semibold">Shot</h3>
        <Segmented options={many ? [...SHOTS, EVERYONE] : SHOTS} value={framing.shot} onChange={(s) => onFrame(s, framing.angle)} />
      </div>
      <div>
        <h3 className="mb-1.5 text-xs font-semibold">Angle</h3>
        <Segmented options={ANGLE_LABELS} value={framing.angle} onChange={(a) => onFrame(framing.shot, a)} cols={4} />
      </div>
      {/* a performance's own cameras, where the live has them: the stream's switcher, the song's own camera */}
      {liveCams && (liveCams.stream || liveCams.song) && (
        <div>
          <h3 className="mb-1.5 text-xs font-semibold">Live camera</h3>
          <Segmented
            options={[
              ...(liveCams.stream ? [{ id: "stream" as const, label: "Stream" }] : []),
              ...(liveCams.song ? [{ id: "song" as const, label: "Song" }] : []),
            ]}
            value={liveCam}
            onChange={(m) => onLiveCam(liveCam === m ? null : m)}
          />
        </div>
      )}
      <div>
        <h3 className="mb-1.5 flex text-xs font-semibold">
          <span className="flex-1">Lens</span>
          <span className="font-normal tabular-nums">{formatMm(mm)} mm</span>
        </h3>
        <input
          type="range"
          min={0}
          max={LENS_STEPS}
          step={1}
          value={mmToLensStep(mm)}
          aria-label="Lens"
          aria-valuetext={`${formatMm(mm)} mm`}
          onChange={(e) => onFov(mmToFov(lensStepToMm(Number(e.target.value))))}
          className="h-11 w-full accent-game-accent"
        />
        <Segmented options={LENS_STOPS.map((s) => ({ id: s, label: s }))} value={LENS_STOPS.find((s) => Math.abs(mm - s) < 0.5) ?? null} onChange={(s) => onFov(mmToFov(s))} />
        <label className="flex min-h-[44px] items-center gap-3 text-sm">
          <input type="checkbox" checked={keepSize} onChange={(e) => onKeepSize(e.target.checked)} className="h-5 w-5 accent-game-accent" />
          Keep her size
        </label>
      </div>
      <LightPicker value={light} onChange={onLight} />
      <div>
        <GroupPlaces many={many} locked={locked} dancing={dancing} onResetPlace={onResetPlace} onLineUp={onLineUp} onLock={onLock} />
        <label className="flex min-h-[44px] items-center gap-3 text-sm">
          <input type="checkbox" checked={floorGrid} onChange={(e) => onFloorGrid(e.target.checked)} className="h-5 w-5 accent-game-accent" />
          Floor grid while moving her
        </label>
        <p className={`mt-1.5 hidden text-xs md:block ${SOFT_TEXT}`}>Arrow keys move her, Q and E turn her, Page Up and Down lift her (Shift: bigger steps).</p>
      </div>
      {favTiles.length > 0 && (
        <div>
          <h3 className="mb-1.5 flex items-center gap-1 text-xs font-semibold">
            <Star size={13} className="fill-game-accent text-game-accent" aria-hidden /> Favourites
          </h3>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">{favTiles}</div>
        </div>
      )}
      <div>
        <h3 className="mb-1.5 text-xs font-semibold">Room</h3>
        <p className={`mb-1.5 text-xs ${SOFT_TEXT}`}>The lives' stages and rooms and the story's sets, in 3D around her.</p>
        <div className="space-y-3">
          {liveOn && (
            <button
              onClick={() => onRoom(room === LIVE_ROOM ? null : LIVE_ROOM)}
              aria-pressed={room === LIVE_ROOM}
              className={`flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 text-sm font-medium ${room === LIVE_ROOM ? "bg-game-slate text-white" : "bg-game-pale text-game-accent hover:bg-[#e3f0ff]"}`}
            >
              {roomLoading === LIVE_ROOM ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-label="Loading" /> : <Theater size={16} aria-hidden />}
              The live's stage
            </button>
          )}
          {ROOM_GROUPS.map((g) => (
            <div key={g.label}>
              <h4 className={`mb-1 text-xs ${SOFT_TEXT}`}>{g.label}</h4>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">
                {g.rooms.map(roomTile)}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div>
        <h3 className="mb-1.5 text-xs font-semibold">Background</h3>
        <select
          value={chapter ?? ""}
          onChange={(e) => setChapter(e.target.value ? Number(e.target.value) : null)}
          aria-label="Backgrounds from a story chapter"
          className="mb-2 min-h-[44px] w-full rounded-lg border border-[#c9d0db] bg-white px-2 font-jp text-sm"
        >
          <option value="">All backgrounds</option>
          {years.map((y) => (
            <optgroup key={y.year} label={y.year}>
              {y.series.map((x) => <option key={x.id} value={x.id}>{`${x.monthText} ${x.title}`}</option>)}
            </optgroup>
          ))}
        </select>
        {chapterSeries ? (
          <div className="space-y-3">
            {chapterSeries.parts.map((part) => {
              const ids = stories?.parts[part.slug] ?? [];
              if (!ids.length) return null;
              return (
                <div key={part.slug}>
                  <h4 className={`mb-1 truncate font-jp text-xs ${SOFT_TEXT}`} title={part.label}>{part.label}</h4>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">
                    {ids.map((n) => tile(`story_bg_image_${n}`))}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">
            <button
              onClick={() => onBackground(null)}
              aria-pressed={background === null && !room}
              className={`flex aspect-video items-center justify-center rounded-md bg-[#1b2230] text-xs text-white ${pickedRing(background === null && !room)}`}
            >
              None
            </button>
            {/* the members alone, for fan works: Save PNG is see-through with it */}
            <button
              onClick={() => onBackground(TRANSPARENT_BACKGROUND)}
              aria-pressed={background === TRANSPARENT_BACKGROUND && !room}
              className={`flex aspect-video items-center justify-center rounded-md text-xs font-medium text-[#1b2230] ${pickedRing(background === TRANSPARENT_BACKGROUND && !room)}`}
              style={{ background: "repeating-conic-gradient(#d9dde3 0% 25%, #ffffff 0% 50%) 0 0 / 12px 12px" }}
            >
              Transparent
            </button>
            {own && (
              <button
                onClick={() => onBackground(OWN_BACKGROUND)}
                aria-pressed={background === OWN_BACKGROUND && !room}
                aria-label="Your picture"
                className={`aspect-video overflow-hidden rounded-md bg-[#f0f2f5] ${pickedRing(background === OWN_BACKGROUND && !room)}`}
              >
                <img src={own} alt="" className="h-full w-full object-cover" />
              </button>
            )}
            {/* a picture of her own: kept in this browser, not sent anywhere */}
            <label className={`relative flex aspect-video cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md bg-game-pale text-xs text-game-accent hover:bg-[#e3f0ff] focus-within:outline focus-within:outline-2 focus-within:outline-game-accent`}>
              <ImagePlus size={18} aria-hidden />
              {own ? "Another picture" : "Your picture"}
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) onOwnPicture(f);
                }}
              />
            </label>
            {(allBackgrounds ? BACKGROUNDS : shownBackgrounds).map(tile)}
          </div>
        )}
        {!chapterSeries && !allBackgrounds && (
          <button onClick={() => setAllBackgrounds(true)} className="mt-2 min-h-[44px] w-full rounded-lg bg-[#f0f2f5] px-3 text-sm hover:bg-game-pale">
            All {BACKGROUNDS.length}
          </button>
        )}
      </div>
      {/* a room has its own floor */}
      {!room && <FloorControls floor={floor} onFloor={onFloor} onMatchPicture={onMatchPicture} />}
      <button onClick={onReset} className={`flex min-h-[44px] items-center gap-2 text-sm ${SOFT_TEXT} hover:text-[#1b2230]`}>
        <RotateCcw size={15} /> Reset view
      </button>
    </div>
  );
}

/**
 * The floor's height and tilt, to stand the members on the background picture's floor (a staircase's steps, a
 * picture shot from above): everything on the floor moves with it, the picture stays. The grid shows while it moves.
 */
function FloorControls({ floor, onFloor, onMatchPicture }: { floor: Floor; onFloor: (f: Floor) => void; onMatchPicture?: () => void }) {
  const row = (label: string, key: keyof Floor, max: number, step: number, unit: string) => (
    <label className="block">
      <span className="flex justify-between text-sm">
        <span>{label}</span>
        <span className={`tabular-nums ${SOFT_TEXT}`}>{floor[key].toFixed(unit === "m" ? 2 : 1)} {unit}</span>
      </span>
      <input
        type="range"
        min={-max}
        max={max}
        step={step}
        value={floor[key]}
        onChange={(e) => onFloor({ ...floor, [key]: Number(e.target.value) })}
        className="h-11 w-full accent-game-accent"
      />
    </label>
  );
  const level = !floor.height && !floor.pitch && !floor.roll;
  return (
    <div>
      <h3 className="mb-1.5 text-xs font-semibold">Floor</h3>
      {onMatchPicture && (
        <button onClick={onMatchPicture} className="mb-2 min-h-[44px] w-full rounded-lg bg-game-pale px-3 text-sm font-medium text-game-accent hover:bg-[#e3f0ff]">
          Match the picture
        </button>
      )}
      {row("Height", "height", FLOOR_LIMITS.height, 0.01, "m")}
      {row("Tilt forward", "pitch", FLOOR_LIMITS.tilt, 0.5, "°")}
      {row("Tilt sideways", "roll", FLOOR_LIMITS.tilt, 0.5, "°")}
      <button onClick={() => onFloor({ ...LEVEL_FLOOR })} disabled={level} className="min-h-[44px] w-full rounded-lg bg-[#f0f2f5] px-3 text-sm hover:bg-game-pale disabled:opacity-50">
        Level the floor
      </button>
    </div>
  );
}

/**
 * Matching the floor to the background picture, as fSpy matches a camera to a photo: two blue lines laid along one set
 * of the picture's floor lines (floorboards, a wall's foot) and two orange along another at right angles; each pair's
 * meeting point gives a floor direction, and CharacterStage.matchPicture the tilt (and the lens) that fit them, applied
 * as the lines move. The lines run on faintly to show where each pair meets. Covers the stage meanwhile, so a drag
 * can't turn the view (the picture is matched to the view as it is).
 */
function FloorMatch({ stage, box, onMatch, onDone, onCancel }: {
  stage: CharacterStage;
  box: React.RefObject<HTMLDivElement | null>;
  onMatch: (m: { floor: Floor; fov: number }, lens: boolean) => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [size] = useState(() => ({ w: box.current?.clientWidth || window.innerWidth, h: box.current?.clientHeight || window.innerHeight }));
  // a start: each pair a narrowing V in the lower half, the blue running up to the right, the orange up to the left
  const [lines, setLines] = useState<{ a: CanvasLine[]; b: CanvasLine[] }>(() => {
    const { w, h } = size;
    const P = (x: number, y: number) => ({ x: x * w, y: y * h });
    return {
      a: [[P(0.12, 0.8), P(0.45, 0.58)], [P(0.3, 0.86), P(0.6, 0.62)]],
      b: [[P(0.88, 0.8), P(0.55, 0.58)], [P(0.7, 0.86), P(0.4, 0.62)]],
    };
  });
  const [lens, setLens] = useState(true);
  const [ok, setOk] = useState(true);
  // the lines' start is only a start: nothing changes until one is moved
  const [touched, setTouched] = useState(false);
  const drag = useRef<{ pair: "a" | "b"; line: number; end: number; id: number } | null>(null);
  useEffect(() => {
    if (!touched) return;
    const m = stage.matchPicture(lines.a, lines.b, lens);
    setOk(!!m);
    if (m) onMatch(m, lens);
  }, [lines, lens, touched]); // eslint-disable-line react-hooks/exhaustive-deps
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const p = { x: e.clientX - r.left, y: e.clientY - r.top };
    setTouched(true);
    setLines((ls) => {
      const pairs = { ...ls, [d.pair]: ls[d.pair].map((l, i) => (i === d.line ? (d.end === 0 ? [p, l[1]] : [l[0], p]) : l)) };
      return pairs as typeof ls;
    });
  };
  /** A line run on across the canvas both ways, to show where its pair meets. */
  const runOn = ([p, q]: CanvasLine) => {
    const dx = q.x - p.x, dy = q.y - p.y, k = (size.w + size.h) * 4 / (Math.hypot(dx, dy) || 1);
    return { x1: p.x - dx * k, y1: p.y - dy * k, x2: q.x + dx * k, y2: q.y + dy * k };
  };
  const colour = { a: "#73a1ff", b: "#ff9f43" } as const;
  return (
    <div className="absolute inset-0 z-30" onPointerMove={move} onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)}>
      <svg className="absolute inset-0 h-full w-full" style={{ touchAction: "none" }}>
        {(["a", "b"] as const).map((pair) =>
          lines[pair].map((l, i) => (
            <g key={`${pair}${i}`}>
              <line {...runOn(l)} stroke={colour[pair]} strokeOpacity={0.45} strokeWidth={1} strokeDasharray="6 6" />
              <line x1={l[0].x} y1={l[0].y} x2={l[1].x} y2={l[1].y} stroke="#1b2230" strokeOpacity={0.5} strokeWidth={5} strokeLinecap="round" />
              <line x1={l[0].x} y1={l[0].y} x2={l[1].x} y2={l[1].y} stroke={colour[pair]} strokeWidth={2.5} strokeLinecap="round" />
              {l.map((p, end) => (
                <g key={end}>
                  <circle cx={p.x} cy={p.y} r={8} fill="#fff" stroke={colour[pair]} strokeWidth={3} />
                  {/* a bigger, invisible target for a finger */}
                  <circle
                    cx={p.x} cy={p.y} r={22} fill="transparent" style={{ cursor: "move" }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      (e.target as Element).setPointerCapture?.(e.pointerId);
                      drag.current = { pair, line: i, end, id: e.pointerId };
                    }}
                  />
                </g>
              ))}
            </g>
          )),
        )}
      </svg>
      <div className="absolute inset-x-0 top-0 flex justify-center p-2 md:top-4">
        <div className={`flex max-w-xl flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2 shadow ${WINDOW}`} role="group" aria-label="Match the picture">
          <p className="min-w-0 flex-1 basis-60 text-sm">
            Lay the <span className="font-semibold text-[#3f6fd8]">blue</span> lines along the floor one way and the{" "}
            <span className="font-semibold text-[#d9771c]">orange</span> along it at right angles.
            {!ok && <span className="block text-xs text-[#b42318]">These lines don't make a floor yet.</span>}
          </p>
          <div className="ml-auto flex items-center gap-2">
            <label className="flex min-h-[44px] items-center gap-2 text-sm">
              <input type="checkbox" checked={lens} onChange={(e) => setLens(e.target.checked)} className="h-5 w-5 accent-game-accent" />
              Set the lens too
            </label>
            <button onClick={onCancel} className="min-h-[44px] rounded-lg bg-[#f0f2f5] px-3 text-sm hover:bg-game-pale">Cancel</button>
            <button onClick={onDone} className="min-h-[44px] rounded-lg bg-game-grad px-4 text-sm font-semibold text-white">Done</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The picture's shape over the stage, the rest dimmed, while the Save section is open. */
function CropOverlay({ box, ratio }: { box: React.RefObject<HTMLDivElement | null>; ratio: number }) {
  const [crop, setCrop] = useState<ShotRegion | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = () => setCrop(frameCrop(el.clientWidth, el.clientHeight, ratio));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [box, ratio]);
  if (!crop) return null;
  return (
    <div
      className="pointer-events-none absolute border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.5)]"
      style={{ left: crop.x, top: crop.y, width: crop.w, height: crop.h }}
    />
  );
}

/** A picture shape's outline, drawn to its proportions. */
function ShapeGlyph({ ratio }: { ratio: number }) {
  const w = ratio ? Math.min(22, 16 * ratio) : 22;
  const h = ratio ? Math.min(16, 22 / ratio) : 14;
  return <span className="inline-block shrink-0 rounded-[3px] border-2 border-current" style={{ width: w, height: h }} aria-hidden />;
}

function SavePanel({ stage, box, ratio, onRatio, fileName, onShare, onStatus, transparent, member, live, scene, sceneName, onStartOver }: {
  stage: CharacterStage;
  box: React.RefObject<HTMLDivElement | null>;
  ratio: number;
  onRatio: (r: number) => void;
  fileName: () => string;
  onShare: () => void;
  onStatus: (msg: string) => void;
  /** View's Transparent background is on: the PNG is see-through (the members alone). */
  transparent: boolean;
  /** The chosen member (her name and story lines for the line over the picture), and whether she dances a performance. */
  member: CastMember | null;
  live: boolean;
  /** The scene as it is now (its link's query string), its first name, and a fresh start. */
  scene: () => string;
  sceneName: () => string;
  onStartOver: () => void;
}) {
  const [scale, setScale] = useState(2);
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useLineState(member);
  const save = async (copy: boolean) => {
    if (busy) return;
    const el = box.current;
    if (!el) return;
    setBusy(true);
    try {
      await captureStagePng(stage, {
        region: ratio > 0 ? frameCrop(el.clientWidth, el.clientHeight, ratio) : null,
        scale,
        ss: 1,
        copy,
        transparent,
        fileName: fileName(),
        onStatus: (msg, isError) => (isError || /^(Saved|Shared|Copied|Not saved)/.test(msg)) && onStatus(msg),
        decorate: decorateWithLine(line),
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-5">
      <div className="flex gap-2">
        <button
          onClick={() => void save(false)}
          disabled={busy}
          className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-lg bg-game-grad text-sm font-semibold text-white disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-game-accent"
        >
          {busy ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" /> : <Download size={16} />} Save PNG
        </button>
        {canCopyPng() && (
          <button onClick={() => void save(true)} disabled={busy} className="flex min-h-[48px] w-12 items-center justify-center rounded-lg bg-[#f0f2f5] hover:bg-game-pale" aria-label="Copy picture" title="Copy picture">
            <Copy size={16} />
          </button>
        )}
      </div>
      {transparent && <p className={`-mt-3 text-xs ${SOFT_TEXT}`}>Transparent background: the PNG is see-through.</p>}
      <LineOptions member={member} line={line} onLine={setLine} wide={Math.abs(ratio - 16 / 9) < 1e-3} onWide={() => onRatio(16 / 9)} />
      <LinePreview box={box} ratio={ratio} line={lineToDraw(line)} />
      <LineThumb stage={stage} box={box} ratio={ratio} line={lineToDraw(line)} />
      <button onClick={onShare} className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#f0f2f5] text-sm hover:bg-game-pale">
        <Link2 size={16} /> Copy link
      </button>
      <MoreSaves stage={stage} box={box} ratio={ratio} scale={scale} transparent={transparent} live={live} fileName={fileName} onStatus={onStatus} />
      <SavedScenesList stage={stage} scene={scene} sceneName={sceneName} onStatus={onStatus} onStartOver={onStartOver} />
      <div>
        <h3 className="mb-1.5 text-xs font-semibold">Shape</h3>
        <div className="grid grid-cols-1 gap-1 rounded-lg bg-[#f0f2f5] p-1">
          {RATIOS.map((r) => (
            <button
              key={r.label}
              onClick={() => onRatio(r.value)}
              aria-pressed={ratio === r.value}
              className={`flex min-h-[44px] items-center gap-3 rounded-md px-3 text-left text-sm ${ratio === r.value ? "bg-game-accent font-semibold text-white" : "hover:bg-white"}`}
            >
              <span className="flex w-6 justify-center"><ShapeGlyph ratio={r.value} /></span>
              {r.label}
            </button>
          ))}
        </div>
      </div>
      <div>
        <h3 className="mb-1.5 text-xs font-semibold">Size</h3>
        <Segmented options={[1, 2, 4].map((s) => ({ id: s, label: `${s}×` }))} value={scale} onChange={setScale} />
      </div>
    </div>
  );
}

/**
 * Scenes saved in this browser (scenes.ts): Save scene keeps the stage as it is, with a small picture of it, under the
 * names of who's on it; a scene opens as its link would. New scene starts over (the saved ones stay).
 */
function SavedScenesList({ stage, scene, sceneName, onStatus, onStartOver }: {
  stage: CharacterStage;
  scene: () => string;
  sceneName: () => string;
  onStatus: (msg: string) => void;
  onStartOver: () => void;
}) {
  const [list, setList] = useState<SavedScene[]>(savedScenes);
  const [editing, setEditing] = useState<string | null>(null);
  const store = (next: SavedScene[]) => {
    if (!storeScenes(next)) {
      onStatus("Couldn't save: this browser's storage is full or off");
      return false;
    }
    setList(next);
    return true;
  };
  const save = () => {
    const thumb = stage.thumbnail(160, 120);
    const s: SavedScene = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: sceneName(), query: scene(), thumb, saved: Date.now() };
    if (store([s, ...list].slice(0, MAX_SCENES))) onStatus("Scene saved");
  };
  const rename = (id: string, name: string) => {
    setEditing(null);
    const n = name.trim();
    if (n) store(list.map((s) => (s.id === id ? { ...s, name: n.slice(0, 60) } : s)));
  };
  const open = (s: SavedScene) => window.location.assign(window.location.pathname + s.query);
  const iconBtn = "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#5b6474] hover:bg-game-pale hover:text-[#1b2230]";
  return (
    <div>
      <h3 className="mb-1.5 text-xs font-semibold">Scenes</h3>
      <div className="flex gap-2">
        <button onClick={save} className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-[#f0f2f5] text-sm hover:bg-game-pale">
          <Bookmark size={16} /> Save scene
        </button>
        <button onClick={onStartOver} className="flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#f0f2f5] px-3 text-sm hover:bg-game-pale">
          <Plus size={16} /> New scene
        </button>
      </div>
      {list.length > 0 && (
        <ul className="mt-2 space-y-1">
          {list.map((s) => (
            <li key={s.id} className="flex items-center gap-2">
              {editing === s.id ? (
                <input
                  autoFocus
                  defaultValue={s.name}
                  aria-label="Scene name"
                  maxLength={60}
                  onBlur={(e) => rename(s.id, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") rename(s.id, e.currentTarget.value);
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      setEditing(null);
                    }
                  }}
                  className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-[#c9d0db] px-2 font-jp text-sm"
                />
              ) : (
                <button onClick={() => open(s)} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-lg p-1 text-left hover:bg-game-pale">
                  <span className="aspect-[4/3] w-16 shrink-0 overflow-hidden rounded bg-[#1b2230]">
                    {s.thumb && <img src={s.thumb} alt="" className="h-full w-full object-cover" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-jp text-sm font-semibold">{s.name}</span>
                    <span className={`block text-xs ${SOFT_TEXT}`}>{new Date(s.saved).toLocaleDateString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                  </span>
                </button>
              )}
              <button onClick={() => setEditing(s.id)} className={iconBtn} aria-label={`Rename ${s.name}`} title="Rename">
                <Pencil size={16} />
              </button>
              <button onClick={() => store(list.filter((x) => x.id !== s.id))} className={iconBtn} aria-label={`Delete ${s.name}`} title="Delete">
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

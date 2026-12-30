import type { StillState } from "../engine/storyStill";
export interface TranslationSource {
  id: string;
  lang: string;
  label: string;
  /** who made the translation (shown as the credit line) */
  attribution: string;
  /** this episode on the translator's site */
  url?: string;
  /** the translator's site / project page */
  homepage?: string;
  /** how the text was used or adapted */
  note?: string;
  /** individual contributors by role, as the translator's page credits them */
  credits?: { role: string; people: { name: string; url?: string }[] }[];
}

export interface ManifestCharacterAsset {
  name: string;
  nameEn: string;
  costumeId: string;
  glbUrl: string;
  materialsUrl: string;
  /** the character's Tecotec.EmotionData (scripts/export_emotions.py) */
  emotionDataUrl: string;
  eyeHighlightUrl: string | null;
  firstTurnIndex: number;
}

export interface ManifestBackgroundAsset {
  bgId: string | null;
  url: string;
  firstTurnIndex: number;
}

export interface ManifestPropAsset {
  id: string;
  glbUrls: string[];
  textureUrls: string[];
  firstTurnIndex: number;
}

export interface ManifestMotionAsset {
  id: string;
  url: string;
  firstTurnIndex: number;
}

export interface ManifestAudioAsset {
  id: string | null;
  url: string;
  firstTurnIndex: number;
}

export interface AssetManifestCounts {
  characters: number;
  backgrounds: number;
  props: number;
  motions: number;
  bgm: number;
  se: number;
  voices: number;
  total: number;
}

export interface AssetManifest {
  characters: ManifestCharacterAsset[];
  backgrounds: ManifestBackgroundAsset[];
  props: ManifestPropAsset[];
  motions: ManifestMotionAsset[];
  audio: {
    bgm: ManifestAudioAsset[];
    se: ManifestAudioAsset[];
    voices: ManifestAudioAsset[];
  };
  counts: AssetManifestCounts;
}

export interface EpisodeSummary {
  /** human-readable id used in URLs and data file names, e.g. "103-ep1-part1" */
  slug?: string;
  scriptId: string;
  seriesId: string;
  term: string;
  month: string;
  seriesTitleJp: string;
  seriesTitleEn: string;
  partTitleJp: string;
  partTitleEn: string;
  descriptionJp: string;
  descriptionEn: string;
  totalTurns: number;
  totalDurationSec: number;
  translationSources: TranslationSource[];
  assetCounts?: AssetManifestCounts;
  castCharacters?: ManifestCharacterAsset[];
  initialBackgroundUrl?: string | null;
}

export interface CatalogData {
  episodes: EpisodeSummary[];
}

export interface CharacterState {
  name: string;
  nameEn: string;
  characterId: number;
  color: string;
  costumeId: string;
  glbUrl: string;
  eyeHighlightUrl: string | null;
  /** the character's Tecotec.EmotionData (scripts/export_emotions.py) */
  emotionDataUrl: string;
  emotionController: string;
  visible: boolean;
  position: [number, number, number];
  rotation: [number, number, number];
  emotion: string;
  emotionComment?: string | null;
  motionId: string;
  motionUrl: string;
  motionDescription: string;
  /** The script command that started this motion (`<scriptId>:<line>`); same value on its event */
  motionCmd?: string;
  /** Turn whose line the starting command belongs to (commands before the first line: 0) */
  motionStartTurn?: number;
  /** Started with キャラモーション即時再生 (or the default pose of a newly shown character) */
  motionImmediate?: boolean;
  /** The command's playType: the state the motion starts in (0 in, 1 loop, 2 action) */
  motionPlayType?: number;
  /** Weight of the additive breathing layer; null = the game's default (0.2) */
  motionBreathing?: number | null;
  /** 即時再生: normalized time within the start state to jump to */
  motionNormalizedTime?: number | null;
  /** A part's first line: how long the opening's motion has been running at the message (a jump or skip seeks it) */
  motionElapsedSec?: number;
  lookAt: {
    mode: string;
    value: number | [number, number, number] | string;
    duration?: number;
    /** the script line of the command that set it (absent in parts built before 2026-12-21) */
    line?: number;
    /**
     * A gaze by angle: where she stood when it was set (Unity position and rotation), when she has moved or turned since
     * (or [キャラ表示]'s OffScreenPosition): the game's point stays where it was worked out (#326)
     */
    from?: { position: number[]; rotation: number[] };
  };
  blush: number;
  /** fade seconds of the [顔紅潮操作] that set `blush` (0 = the 0.1 s minimum) */
  blushFadeSec?: number;
  /** transition seconds of the [キャラ表情変更] that set `emotion` (null = the data's TransitionTime) */
  emotionTransitionSec?: number | null;
  /**
   * The costume's tears ([涙生成], which acts when the part loads: on the costumes shown above it in the script) and
   * the character's TearsHandler levels ([涙再生] / [全涙停止] / [流涙停止]); false without tears.
   */
  tears: TearsState | false;
  /** Hand props parented to the character's bones, by the command's key */
  items?: Record<string, CharacterItemState>;
}

export interface TearsState {
  /** 3d_tears_<charId>: `3d/tears/<id>/<id>.glb` and `.json` */
  id: string;
  /** nowLvStore: 0 none, 1 the first hold, 2 the second */
  store: number;
  /** nowLvFlow: 0, or 3-5 (the random flows) */
  flow: number;
  flowInterval: [number, number];
  /** the character's latest expressions (up to 8, latest last): where a jump puts the tears' Expression_* floats */
  emotions: string[];
}

/** A prop held by a character ([キャラ小物直接表示] / [キャラ小物表示]): parented to a bone with
 * SetParent(bone, false), then a Unity local position, euler angles and scale. */
export interface CharacterItemState {
  id: string;
  key: string;
  glbUrl: string;
  extraGlbUrls: string[];
  textureDir: string;
  textureMap: Record<string, Record<string, string>>;
  /** HumanBodyBones name (直接表示), e.g. "LeftHand" */
  bone: string | null;
  /** transform path under the costume root (表示: the ModelSocketData's TargetBone) */
  socketPath: string | null;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
}

export interface PropState {
  id: string;
  alias: string;
  glbUrl: string;
  extraGlbUrls: string[];
  textureDir: string;
  textureMap: Record<string, Record<string, string>>;
  visible: boolean;
  position: [number, number, number];
  scale: [number, number, number];
  rotation: [number, number, number];
}

export interface BackgroundState {
  bgId: string | null;
  url: string | null;
  comment: string | null;
  position: [number, number, number];
  scale: [number, number];
  rotation: [number, number, number];
  /** sprite size in metres at scale 1 (pixels / pixels-per-unit); absent in older builds */
  size?: [number, number];
}

export interface CameraState {
  position: [number, number, number];
  rotation: [number, number, number];
  fov: number;
  duration: number;
  easing: number;
}

export interface LightingState {
  rotation: [number, number, number];
  color: [number, number, number];
  postEffect: string | null;
  /** URP DepthOfField (Bokeh): focus distance in metres, focal length in mm, aperture as an f-stop */
  dof: {
    enabled: boolean;
    focusDistance: number;
    focalLength: number;
    aperture: number;
  };
  /** [セピア開始] / [モノクロ開始] until their end: the story view's SepiaMonochromeMaterial (at most one is on) */
  sepia: boolean;
  monochrome: boolean;
}

export interface FadeState {
  active: boolean;
  color: string;
  duration: number;
  /**
   * The game's own cover instead of a flat fade (StageCanvas's transitionCover): BlackOutX darkening from the left
   * (ブラックアウトフロムレフト) or the right (ブラックアウト), DoubleDarkling's disc (円)
   */
  wipe?: "left" | "right" | "circle";
}

export interface AmbienceBed {
  id: string;
  url: string;
  volume: number;
}

export interface AudioState {
  bgmId: string | null;
  bgmUrl: string | null;
  bgmTitle: string | null;
  bgmVolume: number;
  /** The track's loop region [start, end] in seconds, from the game's wave (absent: whole file) */
  bgmLoop?: [number, number] | null;
  /** The older MP3 of the same track, for browsers that can't decode the .webm */
  bgmFallbackUrl?: string | null;
  /** Looping ambience beds active at this point of the script */
  ambience: AmbienceBed[];
  /** The CRI DSP bus snapshot in effect ([スナップショット設定 bathroom|smallhall|largehall]: reverb on voices and
   * SEs; src/engine/busSnapshot.ts). Absent: none. */
  busSnapshot?: string | null;
  /** [SE環境設定 <group> <cue>]: the cue a motion's sound event plays instead of its own (src/engine/motionSe.ts).
   * Absent: none. */
  seEnv?: Record<string, string>;
}

export interface StageSnapshot {
  background: BackgroundState;
  camera: CameraState;
  lighting: LightingState;
  fade: FadeState;
  audio: AudioState;
  /** The novel view is up ([ノベル開始] to [ノベル終了]): the 3D picture is frozen, background/camera/lighting/cast/props
   * here are the stage as of its last capture ([ノベル背景更新]) */
  novelMode: boolean;
  characters: Record<string, CharacterState>;
  props: Record<string, PropState>;
  /** the still picture on screen ([一枚絵口パク開始]), src/engine/storyStill.ts; absent or null when none */
  still?: StillState | null;
  /** the movie on screen ([動画表示]), src/engine/storyMovie.ts; absent or null when none */
  video?: MovieState | null;
}

/** A movie the story plays full screen over the stage ([動画表示 <name>], scripts/export_story_movies.py) */
export interface MovieState {
  name: string;
  url: string;
  durationSec: number;
}

export interface IntraEvent {
  type: string;
  timestampSec: number;
  [key: string]: any;
}

export interface TranslationEntry {
  speaker: string;
  text: string;
}

/** One dictionary candidate for a token: lexicon entry id, matched dictionary form, inflection chain (outermost first) */
export interface JpTokenMatch {
  e: string;
  f: string;
  r?: string[];
}

/** A segment of the Japanese line; `m` is present when the segment is a dictionary word */
export interface JpToken {
  t: string;
  m?: JpTokenMatch[];
  /** the reading over this word's kanji when it's one piece of a name a line breaks (広 ひろ in 「大道広、実」) */
  rt?: string;
}

export interface LexSense {
  /** parts of speech (JMdict tag codes) */
  p: string[];
  /** English glosses */
  g: string[];
  /** misc tags (uk, col, hon, ...) */
  x?: string[];
  /** field tags */
  fl?: string[];
  /** dialect tags */
  dl?: string[];
  /** free-form notes */
  i?: string[];
  /** sense only applies to these kanji / kana spellings */
  ak?: string[];
  ar?: string[];
}

export interface LexEntry {
  /** kanji spellings */
  k?: string[];
  kt?: Record<string, string[]>;
  /** kana readings */
  r: string[];
  /** reading -> kanji spellings it applies to */
  ra?: Record<string, string[]>;
  rt?: Record<string, string[]>;
  s: LexSense[];
  /** JMdict "common" word */
  c?: 1;
  /** series-specific term (character / place / unit name) */
  n?: 1;
}

export interface DialogueTurn {
  index: number;
  lineNumber: number;
  scriptLineNum: number;
  timestampSec: number;
  durationSec: number;
  type: "dialogue" | "unvoiced_dialogue" | "novel";
  speakerJp: string;
  speakerEn: string;
  characterId: number | null;
  characterColor: string;
  characterLightColor: string;
  iconUrl: string | null;
  voiceId: string | null;
  voiceUrl: string | null;
  voiceStartSec: number;
  voiceEndSec: number | null;
  voicePart: number;
  voiceTotalParts: number;
  textJp: string;
  /** Yomitan-style word segmentation of textJp (build-time, see scripts/jp_lexer.py) */
  tokensJp: JpToken[];
  translations: Record<string, TranslationEntry>;
  /**
   * Commands that run before the line's message when it's reached in order: turn 0's are the part's opening; a later
   * line's are its lead-in after a novel text's tap (fades, waits, a new frozen picture), absent on other lines.
   */
  preEvents: IntraEvent[];
  intraEvents: IntraEvent[];
  /**
   * A part's last line only, when it's a novel text: the part's closing commands, which run after its tap (the page
   * cleared, the BGM stopped, the fade to black), timed from it; played when the reader moves on from the line.
   */
  postEvents?: IntraEvent[];
  stateBefore: StageSnapshot;
  /**
   * A novel-mode line ([ノベルテキスト追加]): the page shows lines pageStart..this one (src/components/NovelPage.tsx),
   * the newest typed out over revealSec (its voice's length, else 0.06 s a character: AddNovelTextCommand.GetDisplayTime)
   */
  novel?: { pageStart: number; revealSec: number };
}

export interface ScenarioData {
  /** human-readable id used in URLs and data file names, e.g. "103-ep1-part1" */
  slug?: string;
  scriptId: string;
  episode: EpisodeSummary;
  totalTurns: number;
  totalDurationSec: number;
  translationSources: TranslationSource[];
  assetManifest?: AssetManifest;
  turns: DialogueTurn[];
  /** Dictionary entries referenced by turns[].tokensJp */
  lexicon: Record<string, LexEntry>;
  /** JMdict tag code -> description, for tags used in `lexicon` */
  lexTags: Record<string, string>;
}

export type StageResolution = "auto" | "low" | "medium" | "high" | "ultra";
export type PrefetchMode = "off" | "next1" | "next5" | "all";

export interface ReaderSettings {
  primaryTranslationId: string;
  showSubtitles: boolean;
  /** which languages the stage subtitles show: the translation and the Japanese, one of them, or the game's centred Japanese window */
  subtitleLanguages: "both" | "en" | "jp" | "jp-game";
  subtitleLayout: "side-by-side" | "stacked";
  textSpeed: number; // 1..5 (5 = instant)
  enable3DStage: boolean;
  stageResolution: StageResolution;
  cameraMode: "adv" | "orbit";
  autoPlayDelaySec: number;
  showFurigana: boolean;
  prefetchMode: PrefetchMode;
  pauseWhenHidden: boolean;
  removeRoundedCorners: boolean;
  showDebugInfo: boolean;
}

import { CAMPUS, placeOf, type Place } from "../places.ts";
import type { CampusPlace } from "../npcs.ts";
import { STORY_SETS } from "../../characters/storySets.ts";
import type { DialogueTurn, ScenarioData } from "../../types/scenario.ts";
import type { StoryIndex, StoryIndexSeries } from "../../types/storyIndex.ts";

/**
 * Pure M8 story quest model & scenario-to-steps parser for the three.js campus walk (docs/campus-roadmap.md M8).
 *
 * Faithful to the game's data: every step's turn range, raw 3D set / 2D background id, verbatim background note,
 * cast list and per-turn costumeIds come straight from the compiled scenario JSON (`public/data/scenarios/<slug>.json`).
 * Place resolution builds directly on Track E's single place table (`src/campus/places.ts`).
 */

export type QuestStepMode = "3d" | "2d";
export type QuestPlaceReach = "door" | "list";

/** One contiguous run of dialogue turns at a single resolved place or 2D background. */
export interface QuestStep {
  /** 0-based index of this step within the quest part. */
  index: number;
  /** 0-based inclusive start index into `scenario.turns`. */
  startTurn: number;
  /** 0-based inclusive end index into `scenario.turns`. */
  endTurn: number;
  /** Number of turns covered (`endTurn - startTurn + 1`). */
  turnCount: number;
  /** 1-based line number of `turns[startTurn]` (for reader `?line=` links). */
  startLine: number;
  /** 1-based line number of `turns[endTurn]`. */
  endLine: number;
  /** Exact visible 3D story set prop id (`ppadv*`), if the step plays on a 3D set. */
  propSet?: string;
  /** Exact 2D background id (`story_bg_image_*`), omitted when a 3D set is active so stale backdrops never mislabel it. */
  background?: string;
  /** Verbatim Japanese background note from the scenario (stale carry-overs excluded); omitted if the scenario has none. */
  bgNote?: string;
  /** Resolved place id in `src/campus/places.ts` (`placeOf`), or null when unmapped (2D-only / off-campus). */
  placeId: string | null;
  /** How the place is reached in `src/campus/places.ts` (`"door"` vs `"list"`), or null when `placeId` is null. */
  placeReach: QuestPlaceReach | null;
  /** Outdoor campus spot when `placeId === CAMPUS`, matching `npcs.ts`'s `CampusPlace`. */
  campusSpot?: CampusPlace;
  /** `"3d"` when mapped to a walkable/listable place in `places.ts`; `"2d"` when unmapped. */
  mode: QuestStepMode;
  /** Sorted unique numeric character IDs speaking or visible in this step. */
  cast: number[];
  /** Sorted unique `costumeId`s seen on visible characters across this step's turns. */
  costumeIds: string[];
  /** Distinct sorted `costumeId`s per character ID seen on visible characters across this step's turns. */
  costumesByCharacter: Record<number, string[]>;
}

export interface QuestPartDescriptor {
  readonly slug: string;
  readonly scriptId: string;
  readonly partNumber: number;
  /** Path relative to `public/data/` for `dataUrl()` (e.g. `"scenarios/103-ep1-part1.json"`). */
  readonly scenarioPath: string;
}

export interface QuestChapterDescriptor {
  readonly seriesId: string;
  readonly term: string;
  readonly month: string;
  readonly playerCid: number;
  readonly parts: readonly QuestPartDescriptor[];
}

export interface QuestPart {
  slug: string;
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
  playerCid: number;
  totalTurns: number;
  steps: QuestStep[];
}

/** Kaho Hinoshita (`花帆`), the protagonist of Chapter 1 (103期 April). */
export const CHAPTER_1_PLAYER_CID = 1031;
export const CHAPTER_1_SERIES_ID = "103001";

/**
 * Chapter 1 quest catalog (103期 April, 5 parts, 737 turns total across `103-ep1-part1`..`103-ep1-part5`).
 * Descriptive titles and synopses are read at runtime from each scenario's `episode` metadata or `story_index.json`
 * via `buildQuestPart` / `readChapterMetadataFromIndex` rather than invented here.
 */
export const CHAPTER_1_QUESTS: QuestChapterDescriptor = Object.freeze({
  seriesId: CHAPTER_1_SERIES_ID,
  term: "103期",
  month: "April",
  playerCid: CHAPTER_1_PLAYER_CID,
  parts: Object.freeze([
    Object.freeze({ slug: "103-ep1-part1", scriptId: "10300101", partNumber: 1, scenarioPath: "scenarios/103-ep1-part1.json" }),
    Object.freeze({ slug: "103-ep1-part2", scriptId: "10300102", partNumber: 2, scenarioPath: "scenarios/103-ep1-part2.json" }),
    Object.freeze({ slug: "103-ep1-part3", scriptId: "10300103", partNumber: 3, scenarioPath: "scenarios/103-ep1-part3.json" }),
    Object.freeze({ slug: "103-ep1-part4", scriptId: "10300104", partNumber: 4, scenarioPath: "scenarios/103-ep1-part4.json" }),
    Object.freeze({ slug: "103-ep1-part5", scriptId: "10300105", partNumber: 5, scenarioPath: "scenarios/103-ep1-part5.json" }),
  ]),
});

// ------------------------------------------------------------------ place mapping onto src/campus/places.ts

interface PlaceTarget {
  readonly placeId: string;
  readonly campusSpot?: CampusPlace;
}

const STORY_SET_IDS = new Set(STORY_SETS.map((s) => s.id));
const STORY_SET_RE = /^ppadv[12]\d{2}_/;

/** Blank/clear background sentinel emitted by `scripts/build_scenarios.py` (`bg_url = None`). */
const BLANK_BG_ID = "story_bg_image_000";

/** Whether a `stateBefore.props` id is a 3D story set (as opposed to hand props / furniture `ppadv0xx_*`). */
export function isStorySetPropId(id: string | null | undefined): boolean {
  return Boolean(id && (STORY_SET_IDS.has(id) || STORY_SET_RE.test(id)));
}

/**
 * Verified 1:1 mapping from story 3D set prop IDs to Track E's `src/campus/places.ts` IDs.
 * Unmapped 3D sets (e.g. off-campus sets like beach/karaoke or unknown sets) resolve to `placeId: null, mode: "2d"`.
 */
export const SET_TO_PLACE: Readonly<Record<string, PlaceTarget>> = Object.freeze({
  // Clubroom variants -> reference clubroom
  ppadv101_clubroom: { placeId: "clubroom_default" },
  ppadv102_clubroom: { placeId: "clubroom_default" },
  ppadv104_clubroom: { placeId: "clubroom_default" },
  ppadv105_clubroom: { placeId: "clubroom_default" },
  ppadv106_clubroom: { placeId: "clubroom_default" },
  ppadv107_clubroom: { placeId: "clubroom_default" },
  ppadv110_clubroom: { placeId: "clubroom_default" },
  ppadv124_clubroom_9: { placeId: "clubroom_default" },
  ppadv125_clubroom_9: { placeId: "clubroom_default" },
  ppadv126_clubroom_9: { placeId: "clubroom_default" },
  ppadv134_clubroom_9_star: { placeId: "clubroom_default" },
  ppadv135_clubroom_9_star: { placeId: "clubroom_default" },
  ppadv136_clubroom_9_star: { placeId: "clubroom_default" },
  ppadv137_clubroom_9_star: { placeId: "clubroom_default" },
  ppadv144_clubroom_9_star_rain: { placeId: "clubroom_default" },
  ppadv155_clubroom_flower: { placeId: "clubroom_default" },
  // Lesson room variants -> reference lesson room
  ppadv131_lessonroom: { placeId: "lessonroom" },
  ppadv138_lessonroom: { placeId: "lessonroom" },
  // Places-list-only story sets (`reach: "list"` in places.ts)
  ppadv111_bath: { placeId: "ppadv111_bath" },
  ppadv141_hall: { placeId: "ppadv141_hall" },
  // Classroom & corridor variants -> reference rooms
  ppadv151_corridor: { placeId: "classroom_corridor" },
  ppadv152_corridor: { placeId: "classroom_corridor" },
  ppadv161_classroom: { placeId: "classroom_day" },
  ppadv162_classroom: { placeId: "classroom_day" },
  ppadv163_classroom: { placeId: "classroom_day" },
  // Kaho's room variants -> reference dorm room
  ppadv201_kahoroom: { placeId: "dorm_room_kaho" },
  ppadv202_kahoroom: { placeId: "dorm_room_kaho" },
  // Outdoor campus sets -> stage 38 campus
  ppadv139_courtyard: { placeId: CAMPUS, campusSpot: "courtyard" },
  ppadv153_courtyard_evening: { placeId: CAMPUS, campusSpot: "courtyard" },
  ppadv154_courtyard_night: { placeId: CAMPUS, campusSpot: "courtyard" },
  ppadv157_courtyard_snow: { placeId: CAMPUS, campusSpot: "courtyard" },
  ppadv159_schoolyard: { placeId: CAMPUS, campusSpot: "gym" },
  ppadv164_schoolgate_spring: { placeId: CAMPUS, campusSpot: "gate" },
  ppadv165_schoolgate_normal: { placeId: CAMPUS, campusSpot: "gate" },
  ppadv166_schoolgate_snow_night: { placeId: CAMPUS, campusSpot: "gate" },
  ppadv167_schoolgate_event_10512: { placeId: CAMPUS, campusSpot: "gate" },
});

/**
 * Verified 1:1 mapping from Chapter 1 story 2D background IDs to Track E's `src/campus/places.ts` IDs.
 * Unmapped backgrounds (bus, storeroom, skating rink, daytime rooftop, music hall stage wing, student council room,
 * forest, daydreams, Kanazawa Station) stay unmapped (`placeId: null, mode: "2d"`).
 */
export const BG_TO_PLACE: Readonly<Record<string, PlaceTarget>> = Object.freeze({
  // Outdoor campus (`campus`, stage 38)
  story_bg_image_002: { placeId: CAMPUS, campusSpot: "gate" }, // 学校(蓮ノ空女学院)正門前
  story_bg_image_005: { placeId: CAMPUS, campusSpot: "gym" }, // 蓮ノ空女学院（学校）校庭・体育館外観昼
  story_bg_image_009: { placeId: CAMPUS, campusSpot: "front" }, // 校舎外 昼
  story_bg_image_010: { placeId: CAMPUS, campusSpot: "gate" }, // 門前 歩道（パン演出用の星空込）夜
  // School building
  story_bg_image_003: { placeId: "classroom_day" }, // 教室朝
  story_bg_image_007: { placeId: "classroom_corridor" }, // 蓮ノ空女学院（学校）教室廊下 昼
  story_bg_image_057: { placeId: "classroom_corridor" }, // 学校・廊下（ひきずり演出用）
  story_bg_image_069: { placeId: "classroom_corridor" }, // 校内廊下/朝
  // Dormitory
  story_bg_image_036: { placeId: "dorm_entrance" }, // 寮エントランス
  // Club building (clubroom & lessonroom doors open off `hallway_2f` in suiteLayout.ts)
  story_bg_image_015: { placeId: "hallway_2f" }, // 部室棟 部室前廊下 昼
  story_bg_image_055: { placeId: "hallway_2f" }, // 学校_部室前のドア
  story_bg_image_016: { placeId: "clubroom_default" }, // 部室棟 部室 昼
  story_bg_image_017: { placeId: "clubroom_default" }, // 部室棟 部室 夕
  story_bg_image_018: { placeId: "clubroom_default" }, // 部室棟 部室 昼 着席構図
  story_bg_image_019: { placeId: "clubroom_default" }, // 部室棟 部室 夕 着席構図
  story_bg_image_076: { placeId: "lessonroom" }, // レッスンルーム/朝
  story_bg_image_090: { placeId: "lessonroom" }, // レッスンルーム/昼
  // Music hall
  story_bg_image_012: { placeId: "music_hall" }, // 音楽堂ライブステージ前 昼
});

export interface ResolvedScenePlace {
  place: Place | null;
  placeId: string | null;
  placeReach: QuestPlaceReach | null;
  campusSpot?: CampusPlace;
  mode: QuestStepMode;
}

/** Resolve a raw 3D set prop id and/or 2D background id onto `src/campus/places.ts`. */
export function resolveScenePlace(propSet?: string, background?: string): ResolvedScenePlace {
  let target: PlaceTarget | undefined;
  if (propSet) {
    target = SET_TO_PLACE[propSet];
  } else if (background) {
    target = BG_TO_PLACE[background];
  }
  if (!target) {
    return { place: null, placeId: null, placeReach: null, mode: "2d" };
  }
  const place = placeOf(target.placeId);
  if (!place || (place.reach !== "door" && place.reach !== "list")) {
    return { place: null, placeId: null, placeReach: null, mode: "2d" };
  }
  return {
    place,
    placeId: place.id,
    placeReach: place.reach,
    ...(target.campusSpot ? { campusSpot: target.campusSpot } : {}),
    mode: "3d",
  };
}

// ------------------------------------------------------------------ scenario parsing

function cleanComment(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Extract each `story_bg_image_NNN`'s verbatim background note from a single scenario, filtering out stale
 * carry-overs (`scripts/build_scenarios.py` leaves `state.background.comment` unchanged when a subsequent
 * `[背景表示]` carries no comment of its own).
 */
export function extractScenarioBgNotes(turns: readonly DialogueTurn[]): Map<string, string> {
  const notes = new Map<string, string>();
  let prevComment: string | null = null;

  const inspectBgEvents = (events: DialogueTurn["preEvents"] | undefined) => {
    if (!events) return;
    for (const ev of events) {
      if (ev?.type !== "bg_show") continue;
      const eb = typeof ev.bgId === "string" ? ev.bgId : null;
      const inlineComment = cleanComment(ev.comment);
      const stateComment = cleanComment((ev.background as { comment?: unknown } | undefined)?.comment);
      if (eb && eb !== BLANK_BG_ID) {
        if (inlineComment) {
          if (!notes.has(eb)) notes.set(eb, inlineComment);
        } else if (stateComment && stateComment !== prevComment) {
          if (!notes.has(eb)) notes.set(eb, stateComment);
        }
      }
      prevComment = inlineComment ?? stateComment ?? prevComment;
    }
  };

  for (const turn of turns) {
    inspectBgEvents(turn.preEvents);

    const bg = turn.stateBefore?.background;
    const bid = typeof bg?.bgId === "string" ? bg.bgId : null;
    const cmt = cleanComment(bg?.comment);
    if (bid && bid !== BLANK_BG_ID && cmt && cmt !== prevComment) {
      if (!notes.has(bid)) notes.set(bid, cmt);
    }
    prevComment = cmt;

    inspectBgEvents(turn.intraEvents);
  }
  return notes;
}

/** Find the active visible 3D story set in a turn's `stateBefore.props` (sorted deterministically if > 1). */
function activePropSetOf(turn: DialogueTurn): string | undefined {
  const props = turn.stateBefore?.props;
  if (!props) return undefined;
  const sets: string[] = [];
  for (const prop of Object.values(props)) {
    if (prop && prop.visible && isStorySetPropId(prop.id)) {
      sets.push(prop.id);
    }
  }
  if (sets.length === 0) return undefined;
  if (sets.length > 1) sets.sort();
  return sets[0];
}

interface StepRun {
  key: string;
  startTurn: number;
  endTurn: number;
  propSet?: string;
  /** Counts of non-blank 2D bgIds seen in this run (used only when no 3D set is active). */
  bgCounts: Map<string, number>;
  /** Raw blank sentinel if the run started on `story_bg_image_000` with no prior step. */
  blankBg?: string;
  resolved: ResolvedScenePlace;
  cast: Set<number>;
  costumeIds: Set<string>;
  costumesByCharacter: Map<number, Set<string>>;
}

/**
 * `ModelHandler.OffScreenPosition` (`[100, 0, 0]`, scripts/build_scenarios.py) and script-level offscreen parking
 * (`[1000, 1000, 1000]`) keep preloaded characters `visible: true` far off stage between scenes.
 */
const OFF_SCREEN_COORD = 100;

export function isOffScreenPosition(pos: readonly number[] | undefined): boolean {
  if (!Array.isArray(pos) || pos.length < 3) return false;
  return (
    Math.abs(pos[0]) >= OFF_SCREEN_COORD ||
    Math.abs(pos[1]) >= OFF_SCREEN_COORD ||
    Math.abs(pos[2]) >= OFF_SCREEN_COORD
  );
}

function collectTurnCastAndCostumes(run: StepRun, turn: DialogueTurn): void {
  if (typeof turn.characterId === "number" && Number.isFinite(turn.characterId) && turn.characterId > 0) {
    run.cast.add(turn.characterId);
  }
  const chars = turn.stateBefore?.characters;
  if (!chars) return;
  for (const ch of Object.values(chars)) {
    if (!ch || !ch.visible || isOffScreenPosition(ch.position)) continue;
    const cid = ch.characterId;
    if (typeof cid === "number" && Number.isFinite(cid) && cid > 0) {
      run.cast.add(cid);
      if (typeof ch.costumeId === "string" && ch.costumeId.length > 0) {
        run.costumeIds.add(ch.costumeId);
        let set = run.costumesByCharacter.get(cid);
        if (!set) {
          set = new Set<string>();
          run.costumesByCharacter.set(cid, set);
        }
        set.add(ch.costumeId);
      }
    } else if (typeof ch.costumeId === "string" && ch.costumeId.length > 0) {
      run.costumeIds.add(ch.costumeId);
    }
  }
}

function primaryBackgroundOf(run: StepRun): string | undefined {
  if (run.propSet) return undefined;
  let bestBg: string | undefined;
  let bestCount = -1;
  for (const [bg, count] of run.bgCounts) {
    if (count > bestCount) {
      bestBg = bg;
      bestCount = count;
    }
  }
  return bestBg ?? run.blankBg;
}

export interface FoldCutawaysOptions {
  /** Maximum turn count of each intermediate cutaway step to fold back into its surrounding step (default: 3). */
  maxCutawayTurns?: number;
  /** Fold a 1-turn non-3D-set trailing cutaway at the end of a part after a >= 4-turn scene (default: true). */
  foldTrailingCutaway?: boolean;
}

export interface ParseQuestStepsOptions extends FoldCutawaysOptions {
  /** Whether to fold short 1–3 turn cutaways back into their surrounding step (default: true). */
  foldCutaways?: boolean;
}

function stepPlaceKey(step: QuestStep): string {
  return step.placeId !== null
    ? `3d:${step.placeId}:${step.campusSpot ?? ""}`
    : `2d:${step.propSet ?? step.background ?? ""}`;
}

function mergeFoldedSteps(host: QuestStep, slice: readonly QuestStep[]): QuestStep {
  const cast = new Set<number>(host.cast);
  const costumeIds = new Set<string>(host.costumeIds);
  const byChar = new Map<number, Set<string>>();

  const addByChar = (map: Record<number, string[]>) => {
    for (const [k, list] of Object.entries(map)) {
      const cid = Number(k);
      let set = byChar.get(cid);
      if (!set) {
        set = new Set<string>();
        byChar.set(cid, set);
      }
      for (const cos of list) set.add(cos);
    }
  };

  addByChar(host.costumesByCharacter);
  for (const s of slice) {
    for (const c of s.cast) cast.add(c);
    for (const cos of s.costumeIds) costumeIds.add(cos);
    addByChar(s.costumesByCharacter);
  }

  const last = slice[slice.length - 1];
  const costumesByCharacter: Record<number, string[]> = {};
  for (const cid of [...byChar.keys()].sort((a, b) => a - b)) {
    costumesByCharacter[cid] = [...byChar.get(cid)!].sort();
  }

  return {
    ...host,
    endTurn: last.endTurn,
    turnCount: last.endTurn - host.startTurn + 1,
    endLine: last.endLine,
    cast: [...cast].sort((a, b) => a - b),
    costumeIds: [...costumeIds].sort(),
    costumesByCharacter,
  };
}

/**
 * Deterministic cutaway-folding pass (approved 2026-12-30):
 * 1. Folds `A -> [one or more consecutive <= maxCutawayTurns cutaways] -> A` back into `A`, merging turn range,
 *    `cast`, `costumeIds` and `costumesByCharacter` while keeping `A`'s place, mode, and `bgNote`. When overlapping
 *    sandwiches compete, prefers a same-3D-set match and the larger surrounding scene. Never swallows a `"3d"` stop
 *    into a tiny (< 4-turn) `"2d"` wrapper (preserves e.g. Part 1's Main Gate arrival between 1-turn forest stills).
 * 2. Optionally folds a 1-turn non-3D-set trailing cutaway after a >= 4-turn scene (e.g. Part 4 T121 starry-sky
 *    pan-up at the end of Kaho's room monologue).
 */
export function foldShortCutaways(
  steps: readonly QuestStep[],
  options: FoldCutawaysOptions = {},
): QuestStep[] {
  if (steps.length <= 1) return steps.map((s, idx) => ({ ...s, index: idx }));
  const maxCutawayTurns = options.maxCutawayTurns ?? 3;
  const foldTrailingCutaway = options.foldTrailingCutaway ?? true;

  const out: QuestStep[] = steps.map((s) => ({ ...s }));

  while (true) {
    let best: { i: number; j: number; score: number } | null = null;
    for (let i = 0; i < out.length; i++) {
      const left = out[i];
      const leftKey = stepPlaceKey(left);
      let has3dBetween = false;
      for (let j = i + 1; j < out.length; j++) {
        const cur = out[j];
        if (j > i + 1 && stepPlaceKey(cur) === leftKey) {
          const tiny2dWrapper = left.mode === "2d" && has3dBetween && Math.max(left.turnCount, cur.turnCount) < 4;
          if (!tiny2dWrapper) {
            const sameSet = Boolean(left.propSet && left.propSet === cur.propSet);
            const score = (sameSet ? 1_000_000 : 0) + (left.turnCount + cur.turnCount) * 1000 + cur.turnCount;
            if (!best || score > best.score) best = { i, j, score };
          }
          break;
        }
        if (cur.turnCount > maxCutawayTurns) break;
        if (cur.mode === "3d") has3dBetween = true;
      }
    }
    if (!best) break;
    out[best.i] = mergeFoldedSteps(out[best.i], out.slice(best.i, best.j + 1));
    out.splice(best.i + 1, best.j - best.i);
  }

  if (foldTrailingCutaway && out.length >= 2) {
    const prev = out[out.length - 2];
    const last = out[out.length - 1];
    if (prev.propSet && last.turnCount === 1 && !last.propSet && prev.turnCount >= 4) {
      out[out.length - 2] = mergeFoldedSteps(prev, [prev, last]);
      out.pop();
    }
  }

  return out.map((s, idx) => ({ ...s, index: idx }));
}

/**
 * Parse a compiled `ScenarioData` into contiguous `QuestStep`s covering every turn `0..turns.length - 1`
 * with zero gaps and zero overlaps. Short 1–3 turn cutaways are folded by default (`foldCutaways: true`).
 */
export function parseScenarioToQuestSteps(
  scenario: Pick<ScenarioData, "turns">,
  options: ParseQuestStepsOptions = {},
): QuestStep[] {
  const turns = scenario.turns ?? [];
  if (turns.length === 0) return [];

  const bgNotes = extractScenarioBgNotes(turns);
  const runs: StepRun[] = [];

  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i];
    const propSet = activePropSetOf(turn);
    const rawBg = typeof turn.stateBefore?.background?.bgId === "string" ? turn.stateBefore.background.bgId : undefined;
    const isBlank = !propSet && rawBg === BLANK_BG_ID;

    // A blank crossfade transition (`story_bg_image_000`, url null) has no place of its own:
    // keep it attached to the preceding step so turn coverage remains contiguous without a bogus step.
    if (isBlank && runs.length > 0) {
      const prev = runs[runs.length - 1];
      prev.endTurn = i;
      collectTurnCastAndCostumes(prev, turn);
      continue;
    }

    const bgForResolve = propSet ? undefined : rawBg;
    const resolved = resolveScenePlace(propSet, bgForResolve);
    const key =
      resolved.placeId !== null
        ? `3d:${resolved.placeId}:${resolved.campusSpot ?? ""}`
        : `2d:${propSet ?? rawBg ?? ""}`;

    const prev = runs.length > 0 ? runs[runs.length - 1] : null;
    if (prev && prev.key === key) {
      prev.endTurn = i;
      if (propSet && !prev.propSet) prev.propSet = propSet;
      if (!propSet && rawBg && rawBg !== BLANK_BG_ID) {
        prev.bgCounts.set(rawBg, (prev.bgCounts.get(rawBg) ?? 0) + 1);
      }
      collectTurnCastAndCostumes(prev, turn);
    } else {
      const bgCounts = new Map<string, number>();
      if (!propSet && rawBg && rawBg !== BLANK_BG_ID) {
        bgCounts.set(rawBg, 1);
      }
      const run: StepRun = {
        key,
        startTurn: i,
        endTurn: i,
        ...(propSet ? { propSet } : {}),
        bgCounts,
        ...(isBlank ? { blankBg: BLANK_BG_ID } : {}),
        resolved,
        cast: new Set<number>(),
        costumeIds: new Set<string>(),
        costumesByCharacter: new Map<number, Set<string>>(),
      };
      collectTurnCastAndCostumes(run, turn);
      runs.push(run);
    }
  }

  const rawSteps = runs.map((run, index) => {
    const background = primaryBackgroundOf(run);
    const bgNote = !run.propSet && background && background !== BLANK_BG_ID ? bgNotes.get(background) : undefined;
    const firstTurn = turns[run.startTurn];
    const lastTurn = turns[run.endTurn];

    const costumesByCharacter: Record<number, string[]> = {};
    for (const cid of [...run.costumesByCharacter.keys()].sort((a, b) => a - b)) {
      costumesByCharacter[cid] = [...run.costumesByCharacter.get(cid)!].sort();
    }

    const step: QuestStep = {
      index,
      startTurn: run.startTurn,
      endTurn: run.endTurn,
      turnCount: run.endTurn - run.startTurn + 1,
      startLine: firstTurn.lineNumber ?? run.startTurn + 1,
      endLine: lastTurn.lineNumber ?? run.endTurn + 1,
      ...(run.propSet ? { propSet: run.propSet } : {}),
      ...(background ? { background } : {}),
      ...(bgNote ? { bgNote } : {}),
      placeId: run.resolved.placeId,
      placeReach: run.resolved.placeReach,
      ...(run.resolved.campusSpot ? { campusSpot: run.resolved.campusSpot } : {}),
      mode: run.resolved.mode,
      cast: [...run.cast].sort((a, b) => a - b),
      costumeIds: [...run.costumeIds].sort(),
      costumesByCharacter,
    };
    return step;
  });

  return options.foldCutaways === false ? rawSteps : foldShortCutaways(rawSteps, options);
}

/** Alias for `parseScenarioToQuestSteps`. */
export const extractQuestSteps = parseScenarioToQuestSteps;

/** Build a full `QuestPart` from a compiled `ScenarioData`, reading metadata verbatim from `scenario.episode`. */
export function buildQuestPart(
  scenario: ScenarioData,
  options: { playerCid?: number } & ParseQuestStepsOptions = {},
): QuestPart {
  const ep = scenario.episode;
  const slug = scenario.slug ?? ep.slug ?? scenario.scriptId;
  const steps = parseScenarioToQuestSteps(scenario, options);
  return {
    slug,
    scriptId: scenario.scriptId || ep.scriptId,
    seriesId: ep.seriesId,
    term: ep.term,
    month: ep.month,
    seriesTitleJp: ep.seriesTitleJp,
    seriesTitleEn: ep.seriesTitleEn,
    partTitleJp: ep.partTitleJp,
    partTitleEn: ep.partTitleEn,
    descriptionJp: ep.descriptionJp,
    descriptionEn: ep.descriptionEn,
    playerCid: options.playerCid ?? CHAPTER_1_PLAYER_CID,
    totalTurns: scenario.turns.length,
    steps,
  };
}

/** Look up verbatim series & part metadata from `public/data/story_index.json` by `seriesId`. */
export function readChapterMetadataFromIndex(
  index: Pick<StoryIndex, "series">,
  seriesId: string = CHAPTER_1_SERIES_ID,
): StoryIndexSeries | null {
  const targetId = Number(seriesId);
  return index.series.find((s) => s.id === targetId) ?? null;
}

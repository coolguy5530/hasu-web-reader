import { CAMPUS, placeOf } from "../places.ts";
import type { CampusPlace } from "../npcs.ts";
import type { ListItem } from "../lists/CampusList.tsx";
import type { DaySlot } from "../schedule.ts";
import type { Season } from "../season.ts";
import type { DialogueTurn } from "../../types/scenario.ts";
import type { StoryIndexSeries } from "../../types/storyIndex.ts";
import type { QuestChapterDescriptor, QuestPart, QuestPlaceReach, QuestStep } from "./model.ts";
import { completedStepCount, isPartCompleted, isStepCompleted, type QuestProgress } from "./progress.ts";

/**
 * Pure formatting, action-state, environment-target, reader-link and `CampusList` item builders for M8 story quests.
 * Zero DOM/React/Three.js runtime imports so `quests.test.mjs` exercises everything directly in Node.
 */

const EN_TRANSLATION_ORDER = ["en_curated", "en_riimuda", "en_idolst", "en_hasuko"] as const;
const BLANK_BG_ID = "story_bg_image_000";

/**
 * The outdoor campus spots' names: the campus data's zones (`public/data/campus/npcs.json`, the story's own background
 * notes' place words; route.test.mjs checks they match), and the cafeteria by its notes' 学食.
 */
export const SPOT_NAMES: Readonly<Record<CampusPlace, { ja: string; en: string }>> = {
  gate: { ja: "正門前", en: "Main gate" },
  front: { ja: "校舎前", en: "In front of the school" },
  courtyard: { ja: "中庭", en: "Courtyard" },
  hall2: { ja: "第二音楽堂前", en: "2nd music hall" },
  gym: { ja: "体育館前", en: "Gym" },
  cafeteria: { ja: "学食", en: "Cafeteria" },
};

/** A step's place as named: its campus spot's, else the place table's. */
function namesOf(step: QuestStep): { ja?: string; en: string } | null {
  if (step.mode === "2d" || !step.placeId) return null;
  if (step.placeId === CAMPUS && step.campusSpot) return SPOT_NAMES[step.campusSpot];
  return placeOf(step.placeId);
}

/**
 * Player-facing place label for a step (English-primary, matching `CampusList` / `places.ts`).
 * Never exposes internal scenario-writer `bgNote` comments:
 * - Mapped 3D steps (`step.placeId != null`): its campus spot's name (`SPOT_NAMES`), else `placeOf(step.placeId)?.en`.
 * - Unmapped 2D steps (`step.mode === "2d"`): `""` (never invents a place name).
 */
export function stepPlaceLabel(step: QuestStep): string {
  return namesOf(step)?.en ?? "";
}

/** Secondary Japanese place name from `places.ts` for mapped 3D steps when distinct from `.en`, else null. */
export function stepPlaceSubLabel(step: QuestStep): string | null {
  const names = namesOf(step);
  if (!names?.ja || names.ja === names.en) return null;
  return names.ja;
}

/** Display name for a step, falling back to a caller-provided neutral label (e.g. part label) without inventing names. */
export function stepDisplayName(step: QuestStep, fallbackLabel = ""): string {
  return stepPlaceLabel(step) || fallbackLabel;
}

/**
 * Concise objective text shown in `QuestTracker`: "Go to <place>" for 3D steps (the place alone once she's `here`), or
 * "Play scene" for 2D steps.
 */
export function stepObjectiveText(step: QuestStep, here = false): string {
  if (step.mode === "2d") return "Play scene";
  const name = stepPlaceLabel(step);
  if (here && name) return name;
  if (step.placeReach === "list") {
    return name ? `Go to ${name} (Places)` : "Go to place (Places)";
  }
  return name ? `Go to ${name}` : "Go to place";
}

export interface QuestStepActionState {
  readonly kind: "play2d" | "walk3d";
  readonly buttonLabel: string;
  readonly canPlayNow: boolean;
  readonly reach: QuestPlaceReach | null;
}

/** Action state distinguishing 2D scenes (playable immediately in `QuestSceneWindow`) from 3D walkable/Places steps. */
export function stepActionState(step: QuestStep): QuestStepActionState {
  if (step.mode === "2d") {
    return { kind: "play2d", buttonLabel: "Play scene", canPlayNow: true, reach: null };
  }
  return { kind: "walk3d", buttonLabel: "Read in Story Reader", canPlayNow: false, reach: step.placeReach };
}

export interface QuestEnvironmentTarget {
  readonly playerCid: number;
  readonly season: Season;
  readonly daySlot: DaySlot;
}

/**
 * Target walk player, campus month, and daytime slot when starting a quest chapter (user-approved autoswitch):
 * Chapter 1 (103期 April) switches to Kaho (`1031`), April (`"spring"` — cherry blossom, no snow),
 * and daytime (`"Lunch"`, whose `moodOf("Lunch")` is `"Day"` in `daylightLook.ts`).
 */
export function questEnvironmentTarget(
  chapter: Pick<QuestChapterDescriptor, "month" | "playerCid">,
): QuestEnvironmentTarget {
  const season: Season =
    chapter.month === "April"
      ? "spring"
      : chapter.month === "March"
        ? "springMar"
        : chapter.month === "June"
          ? "earlySummer"
          : chapter.month === "October"
            ? "autumn"
            : chapter.month === "February"
              ? "winterFeb"
              : "winterDec";
  return {
    playerCid: chapter.playerCid,
    season,
    daySlot: "Lunch",
  };
}

export interface QuestEnvironmentController {
  busy?: boolean;
  playingCid?: number;
  setSeason?: (season: Season) => void;
  setPinnedSlot?: (slot: DaySlot | null) => void;
  walkAs?: (cid: number) => void;
}

/** Apply a quest's target season, daytime slot, and player character safely (respecting `busy` and current player). */
export function applyQuestEnvironment(
  target: QuestEnvironmentTarget,
  env: QuestEnvironmentController,
): { switchedSeason: boolean; switchedClock: boolean; switchedPlayer: boolean } {
  let switchedSeason = false;
  let switchedClock = false;
  let switchedPlayer = false;
  if (!env.busy && env.setSeason) {
    env.setSeason(target.season);
    switchedSeason = true;
  }
  if (env.setPinnedSlot) {
    env.setPinnedSlot(target.daySlot);
    switchedClock = true;
  }
  if (!env.busy && env.walkAs && env.playingCid !== target.playerCid) {
    env.walkAs(target.playerCid);
    switchedPlayer = true;
  }
  return { switchedSeason, switchedClock, switchedPlayer };
}

/**
 * Story Reader link for a quest step, matching `src/campus/npcs.ts`'s `readerLink` convention
 * (`${baseUrl}?story=<slug>&line=<1-based line>`).
 */
export function readerStepLink(
  partSlug: string,
  startTurn: number,
  options: { startLine?: number; baseUrl?: string } = {},
): string {
  const envBase = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL;
  const base = options.baseUrl ?? envBase ?? "/";
  const line = options.startLine !== undefined
    ? Math.max(1, Math.trunc(options.startLine))
    : Math.max(0, Math.trunc(startTurn)) + 1;
  return `${base}?story=${encodeURIComponent(partSlug)}&line=${line}`;
}

/** Preferred English translation text for a dialogue turn (or null if none). */
export function turnEnglishText(turn: DialogueTurn): string | null {
  const tr = turn.translations;
  if (!tr) return null;
  for (const id of EN_TRANSLATION_ORDER) {
    const text = tr[id]?.text?.trim();
    if (text) return text;
  }
  for (const [id, entry] of Object.entries(tr)) {
    if (!id.startsWith("en")) continue;
    const text = entry?.text?.trim();
    if (text) return text;
  }
  return null;
}

/** Asset path (suitable for `assetUrl()`) for a turn's 2D background picture, or null if blank/absent. */
export function turnBackgroundAssetPath(turn: DialogueTurn, fallbackBgId?: string): string | null {
  const bg = turn.stateBefore?.background;
  if (bg?.url) return bg.url;
  const bgId = bg?.bgId ?? fallbackBgId ?? null;
  if (!bgId || bgId === BLANK_BG_ID) return null;
  return `/assets/story/backgrounds/${bgId}.webp`;
}

/** Asset path (suitable for `assetUrl()`) for a turn's voice clip, or null if unvoiced. */
export function turnVoiceAssetPath(turn: DialogueTurn): string | null {
  if (turn.voiceUrl) return turn.voiceUrl;
  if (turn.voiceId) return `/assets/story/voice/${turn.voiceId}.webm`;
  return null;
}

export interface QuestPartListOptions {
  chapterIndex?: StoryIndexSeries | null;
  loadedParts?: Readonly<Record<string, QuestPart>>;
  onSelectPart: (slug: string) => void;
  onViewActiveSteps?: () => void;
  onAbandon?: () => void;
}

/** Build `CampusList` `ListItem[]` for the parts of a quest chapter (e.g. Chapter 1's 5 parts). */
export function questPartListItems(
  chapter: QuestChapterDescriptor,
  progress: QuestProgress,
  options: QuestPartListOptions,
): ListItem[] {
  const items: ListItem[] = [];
  const indexParts = new Map((options.chapterIndex?.parts ?? []).map((p) => [p.slug, p]));

  for (const desc of chapter.parts) {
    const indexPart = indexParts.get(desc.slug);
    const loaded = options.loadedParts && Object.hasOwn(options.loadedParts, desc.slug)
      ? options.loadedParts[desc.slug]
      : undefined;
    const active = progress.activePartSlug === desc.slug;
    const done = isPartCompleted(progress, desc.slug);
    const doneCount = completedStepCount(progress, desc.slug);

    const label = indexPart?.titleEn || loaded?.partTitleEn || indexPart?.label || loaded?.partTitleJp || `PART ${desc.partNumber}`;
    const partsSub: string[] = [];
    if (indexPart?.label && indexPart.label !== label) partsSub.push(indexPart.label);
    if (active) {
      partsSub.push(
        loaded ? `Step ${progress.currentStepIndex + 1} / ${loaded.steps.length}` : `Step ${progress.currentStepIndex + 1}`,
      );
    } else if (doneCount > 0 && !done) {
      partsSub.push(loaded ? `${doneCount} / ${loaded.steps.length} steps` : `${doneCount} steps done`);
    }

    items.push({
      key: desc.slug,
      label,
      sub: partsSub.length > 0 ? partsSub.join("  ·  ") : null,
      chip: done ? "Done" : active ? "Active" : null,
      on: active,
      pick: () => options.onSelectPart(desc.slug),
    });
  }

  if (progress.activePartSlug && options.onViewActiveSteps) {
    items.push({
      key: "__steps__",
      label: "View steps",
      sub: "Jump to a step in the active part",
      pick: options.onViewActiveSteps,
    });
  }
  if (progress.activePartSlug && options.onAbandon) {
    items.push({
      key: "__abandon__",
      label: "Stop tracking quest",
      sub: "Keeps completed progress",
      pick: options.onAbandon,
    });
  }

  return items;
}

export interface QuestStepListOptions {
  onSelectStep: (stepIndex: number) => void;
  onBackToParts: () => void;
  onAbandon?: () => void;
}

/** Build `CampusList` `ListItem[]` for the steps of an active `QuestPart`. */
export function questStepListItems(
  part: QuestPart,
  progress: QuestProgress,
  options: QuestStepListOptions,
): ListItem[] {
  const isActivePart = progress.activePartSlug === part.slug;
  const items: ListItem[] = part.steps.map((step) => {
    const placeName = stepPlaceLabel(step);
    const subPlace = stepPlaceSubLabel(step);
    const isCurrent = isActivePart && progress.currentStepIndex === step.index;
    const done = isStepCompleted(progress, part.slug, step.index);
    const label = placeName ? `${step.index + 1}. ${placeName}` : `Step ${step.index + 1}`;
    const meta = [
      subPlace,
      `${step.turnCount} ${step.turnCount === 1 ? "line" : "lines"}`,
      step.mode === "2d" ? "2D scene" : step.placeReach === "list" ? "Places list" : null,
    ].filter(Boolean);

    return {
      key: `${part.slug}#${step.index}`,
      label,
      sub: meta.length > 0 ? meta.join("  ·  ") : null,
      chip: isCurrent ? "Current" : done ? "Done" : null,
      on: isCurrent,
      pick: () => options.onSelectStep(step.index),
    };
  });

  items.push({
    key: "__back__",
    label: "All parts",
    sub: part.seriesTitleJp || part.seriesTitleEn || null,
    pick: options.onBackToParts,
  });

  if (isActivePart && options.onAbandon) {
    items.push({
      key: "__abandon__",
      label: "Stop tracking quest",
      sub: "Keeps completed progress",
      pick: options.onAbandon,
    });
  }

  return items;
}

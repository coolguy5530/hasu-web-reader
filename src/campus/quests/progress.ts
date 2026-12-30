/**
 * Pure quest progress state & browser `localStorage` persistence for M8 story quests.
 *
 * Matches `src/campus/` storage conventions (`campus.*` keys, injectable `StorageLike` for tests,
 * and `try/catch` resilience against blocked or full browser storage).
 */

export const QUEST_PROGRESS_SCHEMA_VERSION = 1 as const;
export const QUEST_PROGRESS_STORAGE_KEY = "campus.quests.v1";

/** Minimal `Storage` subset (mirrors `ScoreStore` in `src/campus/minigames/frameParts.ts`). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface QuestProgress {
  readonly version: typeof QUEST_PROGRESS_SCHEMA_VERSION;
  /** Currently tracked story part slug (e.g. `"103-ep1-part1"`), or null when idle. */
  readonly activePartSlug: string | null;
  /** 0-based current step index within `activePartSlug` (0 when idle). */
  readonly currentStepIndex: number;
  /** Sorted unique completed 0-based step indices keyed by part slug. */
  readonly completedStepsByPart: Readonly<Record<string, readonly number[]>>;
  /** Sorted unique completed part slugs. */
  readonly completedPartSlugs: readonly string[];
}

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function clampStepIndex(stepIndex: number, totalSteps: number): number {
  if (!Number.isFinite(stepIndex)) return 0;
  return Math.max(0, Math.min(totalSteps - 1, Math.trunc(stepIndex)));
}

function addSortedUniqueNumber(list: readonly number[] | undefined, value: number): number[] {
  const set = new Set<number>(list ?? []);
  set.add(value);
  return [...set].sort((a, b) => a - b);
}

function addSortedUniqueString(list: readonly string[], value: string): string[] {
  const set = new Set<string>(list);
  set.add(value);
  return [...set].sort();
}

function cloneStepsByPart(
  map: Readonly<Record<string, readonly number[]>>,
): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const [k, v] of Object.entries(map)) {
    if (UNSAFE_KEYS.has(k)) continue;
    out[k] = [...v];
  }
  return out;
}

function allStepsCompleted(completed: readonly number[], totalSteps: number): boolean {
  if (totalSteps <= 0 || completed.length < totalSteps) return false;
  let count = 0;
  for (const idx of completed) {
    if (idx >= 0 && idx < totalSteps) count++;
  }
  return count === totalSteps;
}

// ------------------------------------------------------------------ pure state transitions

/** Fresh empty quest progress at schema version 1. */
export function createEmptyProgress(): QuestProgress {
  return {
    version: QUEST_PROGRESS_SCHEMA_VERSION,
    activePartSlug: null,
    currentStepIndex: 0,
    completedStepsByPart: {},
    completedPartSlugs: [],
  };
}

/** Start (or resume) tracking `partSlug` at `startStepIndex` (clamped to `0..totalSteps - 1`). */
export function startPart(
  progress: QuestProgress,
  partSlug: string,
  totalSteps: number,
  startStepIndex = 0,
): QuestProgress {
  if (!partSlug || UNSAFE_KEYS.has(partSlug) || !Number.isInteger(totalSteps) || totalSteps <= 0) {
    return progress;
  }
  return {
    version: QUEST_PROGRESS_SCHEMA_VERSION,
    activePartSlug: partSlug,
    currentStepIndex: clampStepIndex(startStepIndex, totalSteps),
    completedStepsByPart: cloneStepsByPart(progress.completedStepsByPart),
    completedPartSlugs: [...progress.completedPartSlugs],
  };
}

/**
 * Mark `stepIndex` completed for `partSlug`. If every step `0..totalSteps - 1` is now completed,
 * `partSlug` is also added to `completedPartSlugs`.
 */
export function completeStep(
  progress: QuestProgress,
  partSlug: string,
  stepIndex: number,
  totalSteps: number,
): QuestProgress {
  if (
    !partSlug ||
    UNSAFE_KEYS.has(partSlug) ||
    !Number.isInteger(totalSteps) ||
    totalSteps <= 0 ||
    !Number.isInteger(stepIndex) ||
    stepIndex < 0 ||
    stepIndex >= totalSteps
  ) {
    return progress;
  }
  const byPart = cloneStepsByPart(progress.completedStepsByPart);
  const existing = Object.hasOwn(byPart, partSlug) ? byPart[partSlug] : undefined;
  const nextSteps = addSortedUniqueNumber(existing, stepIndex);
  byPart[partSlug] = nextSteps;
  const completedPartSlugs = allStepsCompleted(nextSteps, totalSteps)
    ? addSortedUniqueString(progress.completedPartSlugs, partSlug)
    : [...progress.completedPartSlugs];

  return {
    version: QUEST_PROGRESS_SCHEMA_VERSION,
    activePartSlug: progress.activePartSlug,
    currentStepIndex: progress.currentStepIndex,
    completedStepsByPart: byPart,
    completedPartSlugs,
  };
}

/**
 * Complete the active step and advance to the next step; if the active step was the last step
 * (`currentStepIndex >= totalSteps - 1`), mark the part completed and return to idle.
 */
export function advanceStep(progress: QuestProgress, totalSteps: number): QuestProgress {
  const slug = progress.activePartSlug;
  if (!slug || UNSAFE_KEYS.has(slug) || !Number.isInteger(totalSteps) || totalSteps <= 0) {
    return progress;
  }
  const cur = clampStepIndex(progress.currentStepIndex, totalSteps);
  const byPart = cloneStepsByPart(progress.completedStepsByPart);
  const existing = Object.hasOwn(byPart, slug) ? byPart[slug] : undefined;
  byPart[slug] = addSortedUniqueNumber(existing, cur);

  if (cur + 1 < totalSteps) {
    const completedPartSlugs = allStepsCompleted(byPart[slug], totalSteps)
      ? addSortedUniqueString(progress.completedPartSlugs, slug)
      : [...progress.completedPartSlugs];
    return {
      version: QUEST_PROGRESS_SCHEMA_VERSION,
      activePartSlug: slug,
      currentStepIndex: cur + 1,
      completedStepsByPart: byPart,
      completedPartSlugs,
    };
  }

  return {
    version: QUEST_PROGRESS_SCHEMA_VERSION,
    activePartSlug: null,
    currentStepIndex: 0,
    completedStepsByPart: byPart,
    completedPartSlugs: addSortedUniqueString(progress.completedPartSlugs, slug),
  };
}

/**
 * Mark an entire part completed (optionally marking all steps `0..totalSteps - 1`).
 * Clears `activePartSlug` if it matches `partSlug`.
 */
export function completePart(
  progress: QuestProgress,
  partSlug: string,
  totalSteps?: number,
): QuestProgress {
  if (!partSlug || UNSAFE_KEYS.has(partSlug)) return progress;
  const byPart = cloneStepsByPart(progress.completedStepsByPart);
  if (totalSteps !== undefined && Number.isInteger(totalSteps) && totalSteps > 0) {
    byPart[partSlug] = Array.from({ length: totalSteps }, (_, i) => i);
  }
  const clearActive = progress.activePartSlug === partSlug;
  return {
    version: QUEST_PROGRESS_SCHEMA_VERSION,
    activePartSlug: clearActive ? null : progress.activePartSlug,
    currentStepIndex: clearActive ? 0 : progress.currentStepIndex,
    completedStepsByPart: byPart,
    completedPartSlugs: addSortedUniqueString(progress.completedPartSlugs, partSlug),
  };
}

/** Jump directly to `stepIndex` (clamped to `0..totalSteps - 1`) within the active part. */
export function jumpToStep(
  progress: QuestProgress,
  stepIndex: number,
  totalSteps: number,
): QuestProgress {
  if (!progress.activePartSlug || !Number.isInteger(totalSteps) || totalSteps <= 0 || !Number.isFinite(stepIndex)) {
    return progress;
  }
  return {
    version: QUEST_PROGRESS_SCHEMA_VERSION,
    activePartSlug: progress.activePartSlug,
    currentStepIndex: clampStepIndex(stepIndex, totalSteps),
    completedStepsByPart: cloneStepsByPart(progress.completedStepsByPart),
    completedPartSlugs: [...progress.completedPartSlugs],
  };
}

/** Stop tracking the active part while keeping completed step & part history intact. */
export function abandonQuest(progress: QuestProgress): QuestProgress {
  return {
    version: QUEST_PROGRESS_SCHEMA_VERSION,
    activePartSlug: null,
    currentStepIndex: 0,
    completedStepsByPart: cloneStepsByPart(progress.completedStepsByPart),
    completedPartSlugs: [...progress.completedPartSlugs],
  };
}

/** Clear progress for a single part (and stop tracking it if it is active). */
export function resetPartProgress(progress: QuestProgress, partSlug: string): QuestProgress {
  if (!partSlug || UNSAFE_KEYS.has(partSlug)) return progress;
  const byPart = cloneStepsByPart(progress.completedStepsByPart);
  delete byPart[partSlug];
  const clearActive = progress.activePartSlug === partSlug;
  return {
    version: QUEST_PROGRESS_SCHEMA_VERSION,
    activePartSlug: clearActive ? null : progress.activePartSlug,
    currentStepIndex: clearActive ? 0 : progress.currentStepIndex,
    completedStepsByPart: byPart,
    completedPartSlugs: progress.completedPartSlugs.filter((s) => s !== partSlug),
  };
}

/** Reset all quest progress to a clean empty state. */
export function resetProgress(): QuestProgress {
  return createEmptyProgress();
}

// ------------------------------------------------------------------ queries

export function isStepCompleted(progress: QuestProgress, partSlug: string, stepIndex: number): boolean {
  if (!Object.hasOwn(progress.completedStepsByPart, partSlug)) return false;
  const steps = progress.completedStepsByPart[partSlug];
  return Array.isArray(steps) && steps.includes(stepIndex);
}

export function isPartCompleted(progress: QuestProgress, partSlug: string): boolean {
  return progress.completedPartSlugs.includes(partSlug);
}

export function completedStepCount(progress: QuestProgress, partSlug: string): number {
  if (!Object.hasOwn(progress.completedStepsByPart, partSlug)) return 0;
  const steps = progress.completedStepsByPart[partSlug];
  return Array.isArray(steps) ? steps.length : 0;
}

// ------------------------------------------------------------------ serialization & localStorage

export function serializeProgress(progress: QuestProgress): string {
  return JSON.stringify({
    version: QUEST_PROGRESS_SCHEMA_VERSION,
    activePartSlug: progress.activePartSlug,
    currentStepIndex: progress.activePartSlug ? progress.currentStepIndex : 0,
    completedStepsByPart: progress.completedStepsByPart,
    completedPartSlugs: progress.completedPartSlugs,
  });
}

/**
 * Parse and validate persisted JSON into a clean `QuestProgress`.
 * Any corrupt JSON, unsupported schema version, or malformed field degrades cleanly without throwing.
 */
export function deserializeProgress(raw: string | null | undefined): QuestProgress {
  if (typeof raw !== "string" || raw.trim().length === 0) return createEmptyProgress();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return createEmptyProgress();
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return createEmptyProgress();
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.version !== QUEST_PROGRESS_SCHEMA_VERSION) {
    return createEmptyProgress();
  }

  const activePartSlug =
    typeof obj.activePartSlug === "string" && obj.activePartSlug.length > 0 && !UNSAFE_KEYS.has(obj.activePartSlug)
      ? obj.activePartSlug
      : null;

  const rawStep = obj.currentStepIndex;
  const currentStepIndex =
    activePartSlug !== null && typeof rawStep === "number" && Number.isInteger(rawStep) && rawStep >= 0
      ? rawStep
      : 0;

  const completedStepsByPart: Record<string, number[]> = {};
  if (obj.completedStepsByPart && typeof obj.completedStepsByPart === "object" && !Array.isArray(obj.completedStepsByPart)) {
    for (const [slug, val] of Object.entries(obj.completedStepsByPart as Record<string, unknown>)) {
      if (!slug || UNSAFE_KEYS.has(slug) || !Array.isArray(val)) continue;
      const valid = new Set<number>();
      for (const item of val) {
        if (typeof item === "number" && Number.isInteger(item) && item >= 0) {
          valid.add(item);
        }
      }
      if (valid.size > 0) {
        completedStepsByPart[slug] = [...valid].sort((a, b) => a - b);
      }
    }
  }

  const completedPartSet = new Set<string>();
  if (Array.isArray(obj.completedPartSlugs)) {
    for (const item of obj.completedPartSlugs) {
      if (typeof item === "string" && item.length > 0 && !UNSAFE_KEYS.has(item)) {
        completedPartSet.add(item);
      }
    }
  }

  return {
    version: QUEST_PROGRESS_SCHEMA_VERSION,
    activePartSlug,
    currentStepIndex,
    completedStepsByPart,
    completedPartSlugs: [...completedPartSet].sort(),
  };
}

function resolveStorage(store?: StorageLike | null): StorageLike | null {
  if (store !== undefined) return store;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Load quest progress from `localStorage` (or an injected `StorageLike`); falls back to empty progress on any error. */
export function loadQuestProgress(
  store?: StorageLike | null,
  key: string = QUEST_PROGRESS_STORAGE_KEY,
): QuestProgress {
  const s = resolveStorage(store);
  if (!s) return createEmptyProgress();
  try {
    return deserializeProgress(s.getItem(key));
  } catch {
    return createEmptyProgress();
  }
}

/** Persist quest progress to `localStorage` (or an injected `StorageLike`). Returns `false` if storage fails. */
export function saveQuestProgress(
  progress: QuestProgress,
  store?: StorageLike | null,
  key: string = QUEST_PROGRESS_STORAGE_KEY,
): boolean {
  const s = resolveStorage(store);
  if (!s) return false;
  try {
    s.setItem(key, serializeProgress(progress));
    return true;
  } catch {
    return false;
  }
}

/** Clear stored quest progress from `localStorage` (or an injected `StorageLike`). Returns `false` if storage fails. */
export function clearQuestProgress(
  store?: StorageLike | null,
  key: string = QUEST_PROGRESS_STORAGE_KEY,
): boolean {
  const s = resolveStorage(store);
  if (!s) return false;
  try {
    if (typeof s.removeItem === "function") {
      s.removeItem(key);
    } else {
      s.setItem(key, serializeProgress(createEmptyProgress()));
    }
    return true;
  } catch {
    return false;
  }
}

import { useCallback, useEffect, useRef, useState } from "react";
import { dataUrl } from "../../remoteAssets";
import type { ScenarioData } from "../../types/scenario";
import type { StoryIndex, StoryIndexSeries } from "../../types/storyIndex";
import {
  CHAPTER_1_QUESTS,
  buildQuestPart,
  readChapterMetadataFromIndex,
  type QuestChapterDescriptor,
  type QuestPart,
  type QuestStep,
} from "./model";
import {
  abandonQuest,
  advanceStep,
  jumpToStep,
  loadQuestProgress,
  resetProgress,
  saveQuestProgress,
  startPart,
  type QuestProgress,
} from "./progress";

interface CachedPart {
  scenario: ScenarioData;
  part: QuestPart;
}

export interface UseQuestResult {
  chapter: QuestChapterDescriptor;
  chapterIndex: StoryIndexSeries | null;
  progress: QuestProgress;
  loadedParts: Readonly<Record<string, QuestPart>>;
  activePart: QuestPart | null;
  activeScenario: ScenarioData | null;
  currentStep: QuestStep | null;
  loading: boolean;
  error: string | null;
  startQuest: (slug: string, stepIndex?: number) => Promise<void>;
  advance: () => void;
  jump: (stepIndex: number) => void;
  abandon: () => void;
  reset: () => void;
}

/**
 * React hook managing M8 story quest progress, lazy scenario loading via `dataUrl()`, and in-memory part caching.
 */
export function useQuest(chapter: QuestChapterDescriptor = CHAPTER_1_QUESTS): UseQuestResult {
  const [progress, setProgress] = useState<QuestProgress>(() => loadQuestProgress());
  const [chapterIndex, setChapterIndex] = useState<StoryIndexSeries | null>(null);
  const [loadedParts, setLoadedParts] = useState<Record<string, QuestPart>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cache = useRef<Map<string, CachedPart>>(new Map());
  const fetchSeq = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      fetchSeq.current++;
    };
  }, []);

  const updateProgress = useCallback((updater: (prev: QuestProgress) => QuestProgress) => {
    setProgress((prev) => {
      const next = updater(prev);
      if (next !== prev) saveQuestProgress(next);
      return next;
    });
  }, []);

  // Load verbatim chapter/part titles from story_index.json once (non-fatal if offline/missing).
  useEffect(() => {
    let mounted = true;
    void fetch(dataUrl("story_index.json"))
      .then((res) => (res.ok ? (res.json() as Promise<StoryIndex>) : null))
      .then((idx) => {
        if (!mounted || !idx) return;
        setChapterIndex(readChapterMetadataFromIndex(idx, chapter.seriesId));
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [chapter.seriesId]);

  const loadPartBySlug = useCallback(
    async (slug: string, req: number): Promise<CachedPart | null> => {
      const hit = cache.current.get(slug);
      if (hit) {
        if (alive.current && fetchSeq.current === req) {
          setLoading(false);
          setError(null);
        }
        return hit;
      }
      const desc = chapter.parts.find((p) => p.slug === slug);
      if (!desc) {
        if (alive.current && fetchSeq.current === req) setLoading(false);
        return null;
      }

      if (alive.current && fetchSeq.current === req) {
        setLoading(true);
        setError(null);
      }
      try {
        const res = await fetch(dataUrl(desc.scenarioPath));
        if (!res.ok) throw new Error(`${desc.scenarioPath}: HTTP ${res.status}`);
        const scenario = (await res.json()) as ScenarioData;
        const part = buildQuestPart(scenario, { playerCid: chapter.playerCid });
        const entry: CachedPart = { scenario, part };
        cache.current.set(slug, entry);
        if (!alive.current) return null;
        setLoadedParts((prev) => (prev[slug] === part ? prev : { ...prev, [slug]: part }));
        if (fetchSeq.current === req) setLoading(false);
        return entry;
      } catch (e) {
        console.warn("[campus] quest load", slug, e);
        if (alive.current && fetchSeq.current === req) {
          setLoading(false);
          setError("Couldn't load that story part.");
        }
        return null;
      }
    },
    [chapter],
  );

  // Resume an active saved quest automatically on mount or when activePartSlug changes.
  useEffect(() => {
    const slug = progress.activePartSlug;
    if (!slug || cache.current.has(slug)) return;
    const req = ++fetchSeq.current;
    void loadPartBySlug(slug, req).then((entry) => {
      if (!alive.current || fetchSeq.current !== req || !entry) return;
      // Clamp restored step index against the loaded part's step count.
      if (entry.part.steps.length > 0 && progress.currentStepIndex >= entry.part.steps.length) {
        updateProgress((prev) =>
          prev.activePartSlug === slug ? jumpToStep(prev, entry.part.steps.length - 1, entry.part.steps.length) : prev,
        );
      }
    });
  }, [progress.activePartSlug, progress.currentStepIndex, loadPartBySlug, updateProgress]);

  const startQuest = useCallback(
    async (slug: string, stepIndex = 0) => {
      const req = ++fetchSeq.current;
      const entry = await loadPartBySlug(slug, req);
      if (!alive.current || fetchSeq.current !== req || !entry || entry.part.steps.length === 0) return;
      updateProgress((prev) => startPart(prev, slug, entry.part.steps.length, stepIndex));
    },
    [loadPartBySlug, updateProgress],
  );

  const activeEntry = progress.activePartSlug ? cache.current.get(progress.activePartSlug) ?? null : null;
  const activePart = activeEntry?.part ?? null;
  const activeScenario = activeEntry?.scenario ?? null;
  const currentStep =
    activePart && progress.currentStepIndex >= 0 && progress.currentStepIndex < activePart.steps.length
      ? activePart.steps[progress.currentStepIndex]
      : null;

  const advance = useCallback(() => {
    if (!activePart) return;
    updateProgress((prev) => advanceStep(prev, activePart.steps.length));
  }, [activePart, updateProgress]);

  const jump = useCallback(
    (stepIndex: number) => {
      if (!activePart) return;
      updateProgress((prev) => jumpToStep(prev, stepIndex, activePart.steps.length));
    },
    [activePart, updateProgress],
  );

  const abandon = useCallback(() => {
    fetchSeq.current++;
    setLoading(false);
    setError(null);
    updateProgress((prev) => abandonQuest(prev));
  }, [updateProgress]);

  const reset = useCallback(() => {
    fetchSeq.current++;
    setLoading(false);
    setError(null);
    updateProgress(() => resetProgress());
  }, [updateProgress]);

  return {
    chapter,
    chapterIndex,
    progress,
    loadedParts,
    activePart,
    activeScenario,
    currentStep,
    loading,
    error,
    startQuest,
    advance,
    jump,
    abandon,
    reset,
  };
}

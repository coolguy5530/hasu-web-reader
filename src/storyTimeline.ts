import { dataUrl } from "./remoteAssets";
import type { StoryIndex, StoryIndexPart, StoryIndexSeries } from "./types/storyIndex";

/**
 * The story and the Fes×LIVEs in the order they happened. The game released each chapter a few parts at a time and
 * streamed a Fes×LIVE on one evening in between (often the month's last part opened an hour after the live), so each
 * live sits after the last part that had opened before it began: public/data/story_lives.json, written by
 * scripts/build_story_lives.py from the masterdata's AdvDatasRecord.StartTime and the archive's liveStart
 * (docs/story-reader.md, "The Fes×LIVEs in the timeline"). The reader's chapter menu and the front page's Story tab
 * (src/components/StorySelector.tsx) show them among the chapters, and the reader's Up next (src/App.tsx) offers
 * what comes after the part being read.
 */

/** A Fes×LIVE in the timeline (story_lives.json). */
export interface StoryLive {
  archiveId: string;
  /** "103期6月度Fes×LIVE" */
  name: string;
  /** ISO, UTC */
  liveStart: string;
  /** "live/thumbnails/<uuid>.webp" under /assets, or null */
  thumbnail: string | null;
  /** the 3D viewer's id (live.html?live=<id>), or null where the viewer doesn't have it */
  viewer: string | null;
  /** the script id of the part it comes after */
  after: string;
}

const once = <T,>(file: string) => {
  let cached: T | null = null;
  let pending: Promise<T> | null = null;
  return {
    get: () => cached,
    load(): Promise<T> {
      if (cached) return Promise.resolve(cached);
      if (!pending) {
        pending = fetch(dataUrl(file))
          .then((r) => (r.ok ? (r.json() as Promise<T>) : Promise.reject(new Error(`${file}: HTTP ${r.status}`))))
          .then((d) => (cached = d));
        // a failed load can be tried again
        pending.catch(() => (pending = null));
      }
      return pending;
    },
  };
};

const storyIndex = once<StoryIndex>("story_index.json");
const storyLives = once<{ lives: StoryLive[] }>("story_lives.json");

export const cachedStoryIndex = storyIndex.get;
export const loadStoryIndex = storyIndex.load;
export const cachedStoryLives = () => storyLives.get()?.lives ?? null;
export const loadStoryLives = () => storyLives.load().then((d) => d.lives);

/** The lives after each part, by its script id, in the order they were streamed. */
export function livesByPart(lives: StoryLive[] | null): Map<string, StoryLive[]> {
  const out = new Map<string, StoryLive[]>();
  for (const l of lives ?? []) out.set(l.after, [...(out.get(l.after) ?? []), l]);
  return out;
}

export type TimelineItem =
  | { kind: "part"; series: StoryIndexSeries; part: StoryIndexPart }
  | { kind: "live"; live: StoryLive };

/** Every part in the menu's order, with each Fes×LIVE after the part it followed. */
export function timeline(index: StoryIndex, lives: StoryLive[] | null): TimelineItem[] {
  const after = livesByPart(lives);
  const out: TimelineItem[] = [];
  for (const series of index.series)
    for (const part of series.parts) {
      out.push({ kind: "part", series, part });
      for (const live of after.get(part.scriptId) ?? []) out.push({ kind: "live", live });
    }
  return out;
}

/**
 * What comes after a part: the next part the reader has, or the Fes×LIVE streamed before it when the 3D viewer has
 * that live. A live the viewer doesn't have is passed over (there's nothing to open) but returned in `passed`, so Up
 * next can say it came in between. Null after the last part.
 */
export function nextItem(
  index: StoryIndex,
  lives: StoryLive[] | null,
  scriptId: string
): { item: TimelineItem; passed: StoryLive[] } | null {
  const items = timeline(index, lives);
  const at = items.findIndex((it) => it.kind === "part" && it.part.scriptId === scriptId);
  if (at < 0) return null;
  const passed: StoryLive[] = [];
  for (const it of items.slice(at + 1)) {
    if (it.kind === "part" ? it.part.available : !!it.live.viewer) return { item: it, passed };
    if (it.kind === "live") passed.push(it.live);
  }
  return null;
}

/** The live's page in the 3D viewer. */
export const liveHref = (live: StoryLive) => `${import.meta.env.BASE_URL}live.html?live=${encodeURIComponent(live.viewer ?? "")}`;

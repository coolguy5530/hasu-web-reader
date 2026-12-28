import { dataUrl } from "./remoteAssets";
import type { StoryIndex, StoryIndexPart, StoryIndexSeries } from "./types/storyIndex";
import type { LiveIndexEntry } from "./live/LiveBrowser";
import { jstDate, liveLink } from "./live/format";
import { liveName } from "./i18n/liveNames";

/**
 * The story and the Fes×LIVEs in the order they happened. The game released each chapter a few parts at a time and
 * streamed a Fes×LIVE on one evening in between (often the month's last part opened an hour after the live), so each
 * live sits after the last part that had opened before it began: public/data/story_lives.json, written by
 * scripts/build_story_lives.py from the masterdata's AdvDatasRecord.StartTime and the archive's liveStart
 * (docs/story-reader.md, "The Fes×LIVEs in the timeline"). That file holds only the placement (archiveId, after); a
 * live's name, date, thumbnail and viewer id are joined from live_index.json here, so a rebuilt live index (a live newly
 * in the viewer) needs no second export. The reader's chapter menu and the front page's Story tab
 * (src/components/StorySelector.tsx) show them among the chapters, and the reader's Up next (src/App.tsx,
 * src/components/UpNext.tsx) and the script's foot offer what comes after the part being read.
 */

/** A Fes×LIVE in the timeline: story_lives.json's placement joined with its live_index.json entry. */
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
  /** an archive upload on YouTube for a live the viewer doesn't have (public/data/live_youtube.json), or null */
  youtube: string | null;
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
const storyLives = once<{ lives: { archiveId: string; after: string }[] }>("story_lives.json");
const liveIndex = once<{ lives: LiveIndexEntry[] }>("live_index.json");
const liveYoutube = once<{ links: Record<string, string> }>("live_youtube.json");

/** story_index.json, one request for the reader's Up next and its chapter menu (src/components/StorySelector.tsx). */
export const cachedStoryIndex = storyIndex.get;
export const loadStoryIndex = storyIndex.load;

let joined: StoryLive[] | null = null;
/** Whether the joined lives are final: false until they've loaded with their YouTube links (a later load tries again). */
export const storyLivesComplete = () => joined !== null;
/** The joined lives once they're final (the chapter menu's first render), else null. */
export const cachedStoryLives = () => joined;
/** The placed lives with their live_index.json details (a placement whose live the index no longer has is dropped). */
export function loadStoryLives(): Promise<StoryLive[]> {
  if (joined) return Promise.resolve(joined);
  // the YouTube links are extras: without them the lives still show, passed over where the viewer lacks them, but that
  // result isn't kept, so the next load asks for the links again
  const youtube = liveYoutube.load().catch(() => null);
  return Promise.all([storyLives.load(), liveIndex.load(), youtube]).then(([placed, index, yt]) => {
    const byId = new Map(index.lives.map((l) => [l.archiveId, l]));
    const lives = placed.lives.flatMap(({ archiveId, after }) => {
      const l = byId.get(archiveId);
      return l?.liveStart
        ? [
            {
              archiveId,
              after,
              name: l.name,
              liveStart: l.liveStart,
              thumbnail: l.thumbnail ?? null,
              viewer: l.viewer?.id ?? null,
              youtube: yt?.links[archiveId] ?? null,
            },
          ]
        : [];
    });
    if (yt) joined = lives;
    return lives;
  });
}

/**
 * Where a live opens: the 3D viewer when it has the live, else its archive upload on YouTube (in a new tab: it leaves the
 * site), else nowhere (shown locked).
 */
export function liveTarget(live: StoryLive): { href: string; external: boolean } | null {
  if (live.viewer) return { href: liveLink(live.viewer), external: false };
  if (live.youtube) return { href: live.youtube, external: true };
  return null;
}
/** A live's link title and its short label under it (the card, the line's stop): the date, "· YouTube", or locked. */
export function liveLabels(live: StoryLive): { title: string; note: string; external: boolean } {
  const t = liveTarget(live);
  const name = liveName(live.name);
  if (!t) return { title: `${name}: not in the 3D viewer`, note: "Not in the 3D viewer", external: false };
  return t.external
    ? { title: `${name}: watch on YouTube`, note: `${jstDate(live.liveStart)} · YouTube`, external: true }
    : { title: `${name}: watch in the 3D viewer`, note: jstDate(live.liveStart), external: false };
}
/** The attributes a link to `liveTarget` needs (a new tab for YouTube). */
export const targetAttrs = (t: { href: string; external: boolean }) =>
  t.external ? { href: t.href, target: "_blank", rel: "noopener noreferrer" } : { href: t.href };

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
function timeline(index: StoryIndex, lives: StoryLive[] | null): TimelineItem[] {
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
 * What comes after a part: the next part the reader can open (`canOpen`: the reader's catalog, which is what it opens
 * from), or the Fes×LIVE streamed before it when it can be watched (the 3D viewer, or YouTube). A live with neither is
 * passed over (there's nothing to open) but returned in `passed`, so Up next can say it came in between. When the next thing is
 * a live, `part` is the part after it, so the reader can still step on. Null after the last part.
 */
export function nextItem(
  index: StoryIndex,
  lives: StoryLive[] | null,
  scriptId: string,
  canOpen: (scriptId: string) => boolean
): { item: TimelineItem; passed: StoryLive[]; part: Extract<TimelineItem, { kind: "part" }> | null } | null {
  const items = timeline(index, lives);
  const at = items.findIndex((it) => it.kind === "part" && it.part.scriptId === scriptId);
  if (at < 0) return null;
  const rest = items.slice(at + 1);
  const part = (rest.find((it) => it.kind === "part" && canOpen(it.part.scriptId)) ?? null) as Extract<TimelineItem, { kind: "part" }> | null;
  const passed: StoryLive[] = [];
  for (const it of rest) {
    if (it === part) return { item: it, passed, part };
    if (it.kind === "live") {
      if (liveTarget(it.live)) return { item: it, passed, part };
      passed.push(it.live);
    }
  }
  return null;
}

export function partAfterLive(index: StoryIndex, lives: StoryLive[], archiveId: string): Extract<TimelineItem, { kind: "part" }> | null {
  // the lives that can be watched block the way (the viewer's own Up next goes to a second part); a locked live doesn't
  const after = new Map<string, StoryLive[]>();
  for (const l of lives) after.set(l.after, [...(after.get(l.after) ?? []), l]);
  let found = false;
  for (const series of index.series)
    for (const part of series.parts) {
      // `available` is the scenario's file being built (build_story_index.py), which is what the reader's catalog lists
      if (found && part.available) return { kind: "part", series, part };
      for (const l of after.get(part.scriptId) ?? []) {
        if (found && liveTarget(l)) return null; // another live to watch first
        if (l.archiveId === archiveId) found = true;
      }
    }
  return null;
}

/**
 * The site's own copy of the bucket files it has downloaded (#165), in the Cache API: the game read a part's costumes,
 * motions and sounds from the phone's storage, the reader read them from the network on every visit the browser's
 * HTTP cache had dropped them from (iPhone Safari keeps little), and again whenever the signer's 6-day link window
 * rolled over. A copy is keyed by the versioned URL the page asks for (`<bucket base>/<path>?v=<directory version>`,
 * before the signer's redirect), so a new export, which changes `v`, is never served from an old copy.
 *
 * Only fetch() goes through it: GLBs (costumes, motions, props, tears), their JSON, BGM and reverbs. <audio> (voices,
 * SEs) and TextureLoader images (backgrounds, stills) don't use fetch and stay with the HTTP cache.
 *
 * Copies are evicted least recently used first, those of versions this page doesn't use before the rest, once they
 * pass a budget (1.5 GB, or half the origin's quota if that's less); when each was last used and how big it is are kept
 * in localStorage, so tidying never reads a body. Nothing is deleted just for being another version: a tab still on an
 * older deploy would otherwise delete the new deploy's copies and the two would download them over and over.
 */
import { dirVersion, requestMethod } from "./assetPaths";

const CACHE_NAME = "hasu-assets-v1";
const INDEX_KEY = "hasu-assets-v1.index";
/** What's kept: the files a part loads again and again, not the live viewer's per-stream chunks. */
const CACHED = /^(3d\/(costume|motions|emotions|ppadv|tears)\/|live\/cloth\/|story\/reverb\/|bgm\/)/;
const MAX_BYTES = 1.5e9;
/** Tidying runs this long after the page loads and after a copy is stored (at most once per interval). */
const PRUNE_DELAY_MS = 30_000;

type Fetch = typeof window.fetch;
/** url -> [last used (ms), body size (bytes)] */
type Index = Record<string, [number, number]>;

function loadIndex(): Index {
  try {
    return JSON.parse(localStorage.getItem(INDEX_KEY) ?? "{}") as Index;
  } catch {
    return {};
  }
}

/** Whether a fetch is a versioned GET of a file we keep that may be answered from a copy. */
function kept(base: string, url: string, input: RequestInfo | URL, init?: RequestInit): boolean {
  if (!url.startsWith(`${base}/`) || !/[?&]v=/.test(url) || requestMethod(input, init) !== "GET") return false;
  const mode = init?.cache ?? (input instanceof Request ? input.cache : "default");
  if (mode === "reload" || mode === "no-store" || mode === "no-cache") return false;
  if (new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).has("range")) return false;
  return CACHED.test(url.slice(base.length + 1));
}

/** Whether a stored copy's `v` is the one this page asks for. */
function current(base: string, url: string): boolean {
  try {
    const u = new URL(url);
    return u.searchParams.get("v") === dirVersion(url.slice(base.length + 1).split("?")[0]);
  } catch {
    return false;
  }
}

/**
 * Wrap `next` (fetch with final bucket URLs) so kept files come from the cache when they're there and go into it when
 * they aren't. Any Cache API failure (private browsing, storage full) falls back to the network.
 */
export function cachingFetch(base: string, next: Fetch, fresh: boolean): Fetch {
  if (typeof caches === "undefined" || !base) return next;
  const opened: Promise<Cache | null> = (fresh ? caches.delete(CACHE_NAME).catch(() => false) : Promise.resolve(false))
    .then(() => caches.open(CACHE_NAME))
    .catch(() => null);
  const index: Index = fresh ? {} : loadIndex();
  let saveTimer = 0;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      try {
        localStorage.setItem(INDEX_KEY, JSON.stringify(index));
      } catch {
        // storage full or blocked: the copies still work, tidying knows less
      }
    }, 2000);
  };
  const touch = (url: string, size?: number) => {
    index[url] = [Date.now(), size ?? index[url]?.[1] ?? 0];
    save();
  };
  let pruneTimer = 0;
  const schedulePrune = () => {
    if (pruneTimer) return;
    pruneTimer = window.setTimeout(() => {
      pruneTimer = 0;
      void opened.then((c) => c && prune(base, c, index, save));
    }, PRUNE_DELAY_MS);
  };
  schedulePrune();

  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    if (signal?.aborted || !kept(base, url, input, init)) return next(input, init);
    const cache = await opened;
    if (!cache) return next(input, init);
    const hit = await cache.match(url, { ignoreVary: true }).catch(() => undefined);
    if (hit) {
      touch(url);
      return hit;
    }
    const res = await next(input, init);
    if (res.status === 200 && res.body) {
      const copy = res.clone();
      const headers = new Headers(copy.headers);
      // the body is stored decoded: the transfer's encoding and length no longer describe it
      headers.delete("content-encoding");
      headers.delete("content-length");
      // streamed into the cache (no second copy of the body in memory), counting its size on the way
      let size = 0;
      const counted = copy.body!.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, ctl) {
            size += chunk.byteLength;
            ctl.enqueue(chunk);
          },
        })
      );
      void cache
        .put(url, new Response(counted, { status: 200, statusText: copy.statusText, headers }))
        .then(() => touch(url, size))
        .catch(() => {})
        .finally(schedulePrune); // (a full store makes room for the next one)
    }
    return res;
  };
}

/** Evict past the budget: copies of versions this page doesn't use first, then least recently used. */
async function prune(base: string, cache: Cache, index: Index, save: () => void): Promise<void> {
  try {
    const est = await navigator.storage?.estimate?.();
    const budget = Math.min(MAX_BYTES, (est?.quota ?? Infinity) * 0.5);
    const keys = await cache.keys();
    const stored = new Set(keys.map((r) => r.url));
    // forget index entries whose copy is gone (evicted by the browser, or the cache emptied)
    for (const url of Object.keys(index)) if (!stored.has(url)) delete index[url];
    save();
    let usage = keys.reduce((s, r) => s + (index[r.url]?.[1] ?? 0), 0);
    if (usage <= budget) return;
    const order = keys
      .map((r) => ({ req: r, stale: !current(base, r.url), at: index[r.url]?.[0] ?? 0 }))
      .sort((a, b) => Number(b.stale) - Number(a.stale) || a.at - b.at);
    for (const e of order) {
      if (usage <= budget * 0.8) break;
      await cache.delete(e.req);
      usage -= index[e.req.url]?.[1] ?? 0;
      delete index[e.req.url];
    }
    save();
  } catch {
    // tidying is best effort
  }
}

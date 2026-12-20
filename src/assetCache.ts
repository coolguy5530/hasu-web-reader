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
 * Copies take about what they cost to download: GLBs and JSON are stored gzip-compressed again (CompressionStream; the
 * browser hands fetch() the decoded body, and an ASTC costume decoded is 4-5x its download: 103-ep17-part1 then
 * 105-ep6-part5 stored 230 MB for 65 MB downloaded, 2026-12-17) and decompressed as they're read; BGM (Opus) and
 * reverbs (FLAC) are compressed already and stored as they are. Without CompressionStream nothing is kept.
 *
 * Past a budget (200 MB of the origin's storage, three to six parts, or half its quota if that's less;
 * `navigator.storage.estimate`), the least recently used copies go. When each was last used is kept in localStorage (merged across tabs), with the time
 * it was stored, in a header, to fall back on; tidying reads headers, never bodies. Nothing is deleted for being
 * another version: a tab still on an older deploy would otherwise delete the new deploy's copies.
 */
import { requestMethod, requestSignal, requestUrl } from "./assetPaths";

const CACHE_NAME = "hasu-assets-v1";
const INDEX_KEY = "hasu-assets-v1.lastUsed";
/** What's kept: the files a part loads again and again, not the live viewer's per-stream chunks. */
const CACHED = /^(3d\/(costume|motions|emotions|ppadv|tears)\/|live\/cloth\/|story\/reverb\/|bgm\/)/;
/** Files stored as they are (compressed audio); the rest are gzipped. */
const AS_IS = /^(bgm|story\/reverb)\//;
const MAX_BYTES = 200e6;
/** Tidying runs this long after the first kept file and after a copy is stored (at most once per interval). */
const PRUNE_DELAY_MS = 30_000;
/** A copy's header: when it was stored (ms), for tidying when localStorage has no last use for it. */
const STORED_AT = "x-hasu-stored-at";
/** A copy's header: its body is gzipped (decompressed when it's read). */
const GZIPPED = "x-hasu-gzip";

type Fetch = typeof window.fetch;
/** The bucket base the copies are kept under (cachingFetch), "" while nothing is kept. */
let storeBase = "";

/**
 * Whether a copy of `url` (a versioned bucket URL) is kept, by the index of last uses (a copy evicted since is fetched
 * again as usual). The costume loaders prefer the first download they kept over the one the connection would pick
 * (deferredMip0.ts loGlbUrls), so a revisit doesn't download the other one.
 */
export function storedCopy(url: string): boolean {
  if (!storeBase || !url.startsWith(`${storeBase}/`)) return false;
  // (read once a page: the copies this page stores aren't what a costume's first pick goes by; a copy evicted since the
  // index was written is downloaded again, with the same bytes)
  storedIndex ??= readLastUsed();
  return url.slice(storeBase.length + 1) in storedIndex;
}
let storedIndex: LastUsed | null = null;
/** `<path>?v=…` (the URL past the base) -> when its copy was last used (ms) */
type LastUsed = Record<string, number>;

/** Whether a fetch is a versioned GET of a file we keep that may be answered from a copy. */
function kept(base: string, url: string, input: RequestInfo | URL, init?: RequestInit): boolean {
  if (!url.startsWith(`${base}/`) || !/[?&]v=/.test(url) || requestMethod(input, init) !== "GET") return false;
  const mode = init?.cache ?? (input instanceof Request ? input.cache : "default");
  if (mode === "reload" || mode === "no-store" || mode === "no-cache") return false;
  if (new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).has("range")) return false;
  return CACHED.test(url.slice(base.length + 1));
}

const aborted = () => new DOMException("The operation was aborted.", "AbortError");

/**
 * Wrap `next` (fetch with final bucket URLs) so kept files come from the cache when they're there and go into it when
 * they aren't. Any Cache API failure (private browsing, storage full) falls back to the network.
 */
export function cachingFetch(base: string, next: Fetch, fresh: boolean): Fetch {
  if (typeof caches === "undefined" || typeof CompressionStream === "undefined" || !base) return next;
  storeBase = base;
  const key = (url: string) => url.slice(base.length + 1);
  // opened with the first kept file (a page that never asks for one, such as the front page, never touches it)
  let opened: Promise<Cache | null> | null = null;
  const open = () =>
    (opened ??= (fresh ? caches.delete(CACHE_NAME).catch(() => false) : Promise.resolve(false))
      .then(() => caches.open(CACHE_NAME))
      .catch(() => null)
      .finally(schedulePrune));

  // last-used times not yet saved; saving merges them into what other tabs saved
  const used: LastUsed = {};
  let saveTimer = 0;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (!Object.keys(used).length) return;
    try {
      const all = { ...readLastUsed(), ...used };
      localStorage.setItem(INDEX_KEY, JSON.stringify(all));
      for (const k of Object.keys(used)) delete used[k];
    } catch {
      // storage full or blocked: the copies still work, tidying falls back to when they were stored
    }
  };
  // what this page has used: tidying never deletes those (the part on screen), whatever else shares the origin's storage
  const session = new Set<string>();
  const touch = (url: string) => {
    used[key(url)] = Date.now();
    session.add(key(url));
    if (!saveTimer) saveTimer = window.setTimeout(save, 2000);
  };
  window.addEventListener("pagehide", save);
  let pruneTimer = 0;
  function schedulePrune() {
    if (pruneTimer) return;
    pruneTimer = window.setTimeout(() => {
      pruneTimer = 0;
      save();
      void opened?.then((c) => c && prune(c, key, session));
    }, PRUNE_DELAY_MS);
  }

  return async (input, init) => {
    const url = requestUrl(input);
    const signal = requestSignal(input, init);
    if (signal?.aborted || !kept(base, url, input, init)) return next(input, init);
    const cache = await open();
    if (!cache) return next(input, init);
    const hit = await cache.match(url, { ignoreVary: true }).catch(() => undefined);
    if (signal?.aborted) throw aborted(); // (aborted while the cache answered)
    if (hit) {
      // read whole before answering: a copy that won't read or decompress (cut short, evicted under its entry) is
      // dropped and fetched again, and an abort meanwhile rejects as a network fetch's would
      try {
        const headers = new Headers(hit.headers);
        let body = hit.body;
        if (headers.has(GZIPPED) && body) body = body.pipeThrough(new DecompressionStream("gzip"));
        headers.delete(GZIPPED);
        const blob = await new Response(body).blob();
        if (signal?.aborted) throw aborted();
        touch(url);
        return new Response(blob, { status: hit.status, statusText: hit.statusText, headers });
      } catch (e) {
        if (signal?.aborted) throw e;
        void cache.delete(url).catch(() => false);
      }
    }
    const res = await next(input, init);
    if (res.status === 200 && res.body) {
      const copy = res.clone();
      const headers = new Headers(copy.headers);
      headers.set(STORED_AT, String(Date.now()));
      // the body is stored decoded: the transfer's encoding and length no longer describe it
      headers.delete("content-encoding");
      headers.delete("content-length");
      // streamed into the cache beside the page's own read (iPhone Safari takes a stream: iOS 27, 2026-12-17); gzip keeps
      // well ahead of a phone's download, so the tee holds little of the body
      let body: ReadableStream<Uint8Array> = copy.body!;
      if (!AS_IS.test(key(url))) {
        body = body.pipeThrough(new CompressionStream("gzip"));
        headers.set(GZIPPED, "1");
      }
      void cache
        .put(url, new Response(body, { status: 200, statusText: copy.statusText, headers }))
        .then(() => touch(url))
        .catch(() => {})
        .finally(schedulePrune); // (a full store makes room for the next one)
    }
    return res;
  };
}

function readLastUsed(): LastUsed {
  try {
    return JSON.parse(localStorage.getItem(INDEX_KEY) ?? "{}") as LastUsed;
  } catch {
    return {};
  }
}

/**
 * Past the budget, delete the least recently used copies until a fifth under it (the storage estimate re-read after each
 * deletion, so no sizes are kept), never one this page has used; forget gone copies' times.
 */
async function prune(cache: Cache, key: (url: string) => string, session: Set<string>): Promise<void> {
  try {
    const keys = await cache.keys();
    const lastUsed = readLastUsed();
    const stored = new Set(keys.map((r) => key(r.url)));
    if (Object.keys(lastUsed).some((k) => !stored.has(k))) {
      for (const k of Object.keys(lastUsed)) if (!stored.has(k)) delete lastUsed[k];
      try {
        localStorage.setItem(INDEX_KEY, JSON.stringify(lastUsed));
      } catch {
        // as in save()
      }
    }
    const est = await navigator.storage?.estimate?.();
    if (!est?.usage) return;
    const budget = Math.min(MAX_BYTES, (est.quota ?? Infinity) * 0.5);
    if (est.usage <= budget) return;
    const entries: { req: Request; at: number }[] = [];
    for (const req of keys) {
      const k = key(req.url);
      if (session.has(k)) continue;
      let at = lastUsed[k];
      if (at === undefined) {
        // (no last use recorded: when it was stored, from its headers; the body isn't read)
        const res = await cache.match(req);
        if (!res) continue;
        at = Number(res.headers.get(STORED_AT) ?? 0);
        void res.body?.cancel();
      }
      entries.push({ req, at });
    }
    entries.sort((a, b) => a.at - b.at);
    for (const e of entries) {
      await cache.delete(e.req);
      const now = await navigator.storage.estimate();
      if ((now.usage ?? 0) <= budget * 0.8) break;
    }
  } catch {
    // tidying is best effort
  }
}

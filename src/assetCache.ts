/**
 * The site's own copy of the bucket files it has downloaded (#165), in the Cache API: the game read a part's costumes,
 * motions and sounds from the phone's storage, the reader read them from the network on every visit the browser's
 * HTTP cache had dropped them from (iPhone Safari keeps little), and again whenever the signer's 6-day link window
 * rolled over. A copy is keyed by the versioned URL the page asks for (`<bucket base>/<path>?v=<directory version>`,
 * before the signer's redirect), so a new export, which changes `v`, is never served from an old copy.
 *
 * Only fetch() goes through it: GLBs (costumes, motions, props, tears), their JSON, BGM and reverbs. <audio> (voices,
 * SEs) and TextureLoader images (backgrounds, stills) don't use fetch and stay with the HTTP cache.
 */
import { ASSET_VERSIONS } from "./assetVersions";

const CACHE_NAME = "hasu-assets-v1";
/** What's kept: the files a part loads again and again, not the live viewer's per-stream chunks. */
const CACHED = /^(3d\/(costume|motions|emotions|ppadv|tears)\/|live\/cloth\/|story\/reverb\/|bgm\/)/;
/** Past this much of the origin's storage, the oldest copies go (browsers allow far more; a phone's disk isn't ours). */
const MAX_BYTES = 1.5e9;
/** When a copy was stored (ms), for clearing the oldest first. */
const STORED_AT = "x-hasu-stored-at";

type Fetch = typeof window.fetch;

/** The bucket path of a versioned GET we keep (null: pass it through). */
function cachedPath(base: string, url: string, init?: RequestInit, input?: RequestInfo | URL): string | null {
  if (!url.startsWith(`${base}/`) || !/[?&]v=/.test(url)) return null;
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (method !== "GET") return null;
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  if (headers.has("range")) return null;
  const path = url.slice(base.length + 1);
  return CACHED.test(path) ? path : null;
}

/** Whether a stored copy's `v` is still its directory's (a re-export since leaves the old copy unused). */
function current(base: string, url: string): boolean {
  try {
    const u = new URL(url);
    const path = decodeURIComponent(u.href.slice(base.length + 1).split("?")[0]);
    return u.searchParams.get("v") === ASSET_VERSIONS[path.slice(0, path.lastIndexOf("/"))];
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
  // tidy up once the page has settled: copies of old versions, then the oldest past the budget
  setTimeout(() => void opened.then((c) => c && prune(base, c)), 30_000);

  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!cachedPath(base, url, init, input)) return next(input, init);
    const cache = await opened;
    if (!cache) return next(input, init);
    const hit = await cache.match(url, { ignoreVary: true }).catch(() => undefined);
    if (hit) return hit;
    const res = await next(input, init);
    if (res.ok && res.status === 200) {
      const copy = res.clone();
      const headers = new Headers(copy.headers);
      headers.set(STORED_AT, String(Date.now()));
      // the body is stored decoded: the transfer's encoding and length no longer describe it
      headers.delete("content-encoding");
      headers.delete("content-length");
      // (stored as it arrives, without holding up the caller)
      void copy
        .blob()
        .then((body) => cache.put(url, new Response(body, { status: 200, statusText: copy.statusText, headers })))
        .catch(() => {});
    }
    return res;
  };
}

async function prune(base: string, cache: Cache): Promise<void> {
  try {
    const keys = await cache.keys();
    for (const req of keys) if (!current(base, req.url)) await cache.delete(req);
    const est = await navigator.storage?.estimate?.();
    if (!est?.usage || est.usage <= MAX_BYTES) return;
    // oldest first, until under the budget (sizes from the stored bodies)
    const entries: { req: Request; at: number; size: number }[] = [];
    for (const req of await cache.keys()) {
      const res = await cache.match(req);
      if (!res) continue;
      entries.push({ req, at: Number(res.headers.get(STORED_AT) ?? 0), size: (await res.blob()).size });
    }
    entries.sort((a, b) => a.at - b.at);
    let usage = est.usage;
    for (const e of entries) {
      if (usage <= MAX_BYTES * 0.8) break;
      await cache.delete(e.req);
      usage -= e.size;
    }
  } catch {
    // tidying is best effort
  }
}

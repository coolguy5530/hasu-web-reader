/**
 * The site's own copy of the bucket files it has downloaded (#165), in the Cache API: the game read a part's costumes,
 * motions and sounds from the phone's storage, the reader read them from the network on every visit the browser's
 * HTTP cache had dropped them from (iPhone Safari keeps little), and again whenever the signer's 6-day link window
 * rolled over. A copy is keyed by the versioned URL the page asks for (`<bucket base>/<path>?v=<directory version>`,
 * before the signer's redirect), so a new export, which changes `v`, is never served from an old copy.
 *
 * Only fetch() goes through it: the reader's GLBs (costumes, motions, props, tears), their JSON, BGM and reverbs, and
 * the choreo viewer's files under `live/` (motion, lip and sub-bone chunks, venues, props, the live's JSON; costumes
 * are the reader's), with its venue's textures (TextureLoader images of kept files are fetched: remoteAssets.ts
 * installImageCopies). <audio> (voices, SEs, a live's audio.m4a) and the reader's backgrounds and stills stay with the
 * HTTP cache; audio.m4a fetched whole for an MP4 export isn't kept either (140 MB).
 *
 * Copies take about what they cost to download: GLBs, JSON and chunks are stored gzip-compressed (CompressionStream;
 * the browser hands fetch() the decoded body, and an ASTC costume decoded is 4-5x its download: 103-ep17-part1 then
 * 105-ep6-part5 stored 230 MB for 65 MB downloaded, 2026-12-17; a live's chunks, gzip-encoded in the bucket, decode to 2.3x) and
 * decompressed as they're read; BGM (Opus), reverbs (FLAC) and images are compressed already and stored as they are.
 * Without CompressionStream nothing is kept.
 *
 * Two budgets, both least recently used first. A live's chunks (1.7-2.4 MB a minute stored) get CHUNK_BYTES of their own, by
 * the sizes recorded as they're stored, so a long live doesn't push the story's files out. Everything else, which both
 * viewers share (costumes), keeps FILE_BYTES of the origin's storage less the chunks (`navigator.storage.estimate`).
 * And the whole stays under half the origin's quota (a private window's is small). When each copy was last used is
 * kept in localStorage (merged across tabs), with the time it was stored, in a header, to fall back on; tidying reads
 * headers, never bodies. Nothing is deleted for being another version: a tab still on an older deploy would otherwise
 * delete the new deploy's copies.
 */
import { requestMethod, requestSignal, requestUrl, versioned } from "./assetPaths";
import { canonicalUrl } from "./assetSigning";
import { DOWNLOADED_KEYS, FROM_DOWNLOAD, GZIPPED, STORED_AT } from "./downloads/format";

const CACHE_NAME = "hasu-assets-v1";
/** the copies' cache: downloads (src/downloads/downloads.ts) copy a file from it rather than fetch it again */
export const ASSET_CACHE_NAME = CACHE_NAME;
const INDEX_KEY = "hasu-assets-v1.lastUsed";
/** `<path>?v=…` -> a chunk copy's stored (gzipped) bytes, for the chunks' own budget */
const SIZE_KEY = "hasu-assets-v1.size";
/**
 * What's kept: the files a part or a live loads again and again (not a live's audio or video), and the campus walk's copies
 * of the story sets it lays (`3d/ppadv-campus/`, as the story's own are).
 */
const CACHED = /^(3d\/(costume|motions|emotions|ppadv|ppadv-campus|tears)\/|live\/|story\/reverb\/|bgm\/)/;
const NOT_CACHED = /\.(m4a|mp4|m3u8)(\?|$)/;
/** A live's motion, lip and sub-bone chunks: per-stream, the bulk of what a live downloads. */
const CHUNK = /^live\/[^/]+\/(motion|lip|sub)\//;
/** Files stored as they are (compressed audio, images); the rest are gzipped. */
const AS_IS = /^(bgm|story\/reverb)\/|\.(webp|png|jpe?g)(\?|$)/;
/** The chunks' budget: about an hour of a live (fes-20251031 and fes-20260330: 200 and 180 MB stored, whole). */
const CHUNK_BYTES = 150e6;
/** Everything else's: three to six story parts, or two or three lives' costumes and venues. */
const FILE_BYTES = 200e6;
/** A chunk copy without a recorded size (localStorage full) counts as this much. */
const CHUNK_GUESS = 700e3;
/** Tidying runs this long after the first kept file and after a copy is stored (at most once per interval). */
const PRUNE_DELAY_MS = 30_000;
// A copy's headers (shared with the downloads, which store theirs the same way: src/downloads/format.ts): STORED_AT, when
// it was stored (ms), for tidying when localStorage has no last use for it; GZIPPED, its body is gzipped (decompressed
// when it's read).

type Fetch = typeof window.fetch;
/** The bucket base the copies are kept under (cachingFetch), "" while nothing is kept. */
let storeBase = "";

/**
 * Whether a copy of `url` (a versioned bucket URL) is kept, by the index of last uses (a copy evicted since is fetched
 * again as usual). The costume loaders prefer the first download they kept over the one the connection would pick
 * (deferredMip0.ts loGlbUrls), so a revisit doesn't download the other one.
 */
export function storedCopy(url: string): boolean {
  url = canonicalUrl(url); // (a direct CDN link, assetSigning.ts, is kept under the signer URL it stands for)
  if (!storeBase || !url.startsWith(`${storeBase}/`)) return false;
  // (read once a page: the copies this page stores aren't what a costume's first pick goes by; a copy evicted since the
  // index was written is downloaded again, with the same bytes)
  storedIndex ??= readMap(INDEX_KEY);
  // (versioned as fetch will: the choreo viewer's costume URLs come from an unversioned directory base)
  const path = versioned(url.slice(storeBase.length + 1));
  if (path in storedIndex) return true;
  // or downloaded (src/downloads/downloads.ts), keyed by the whole signer URL; read again when it changed (a download
  // finished in this page)
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(DOWNLOADED_KEYS);
  } catch {
    // storage blocked: nothing downloaded counts
  }
  if (raw !== downloadedRaw) {
    downloadedRaw = raw;
    try {
      downloadedKeys = new Set(JSON.parse(raw ?? "[]") as string[]);
    } catch {
      downloadedKeys = new Set();
    }
  }
  return downloadedKeys.has(`${storeBase}/${path}`);
}
let storedIndex: Record<string, number> | null = null;
let downloadedRaw: string | null = null;
let downloadedKeys = new Set<string>();
/** `<path>?v=…` (the URL past the base) -> when its copy was last used (ms), or a chunk copy's size (SIZE_KEY) */
type Index = Record<string, number>;

/** Whether a plain fetch of `url` (a final bucket URL) is kept: a versioned file of a kind we keep. */
function keepsCopy(url: string): boolean {
  if (!storeBase || !url.startsWith(`${storeBase}/`) || !/[?&]v=/.test(url)) return false;
  const path = url.slice(storeBase.length + 1);
  return CACHED.test(path) && !NOT_CACHED.test(path);
}

/**
 * Whether an image (a final bucket URL) should be fetched into the copies rather than loaded with an <img>, which never
 * reaches them (remoteAssets.ts installImageCopies): the choreo viewer's, under `live/` (its venues' textures).
 */
export function keepsImage(url: string): boolean {
  url = canonicalUrl(url);
  return keepsCopy(url) && url.startsWith(`${storeBase}/live/`);
}

/** Drop the copy of `url` (an image that wouldn't decode), so the next visit downloads it again. */
export function dropCopy(url: string): void {
  dropper?.(canonicalUrl(url));
}
let dropper: ((url: string) => void) | null = null;

/** Whether a fetch is a versioned GET of a file we keep that may be answered from a copy. */
function kept(url: string, input: RequestInfo | URL, init?: RequestInit): boolean {
  if (!keepsCopy(url) || requestMethod(input, init) !== "GET") return false;
  const mode = init?.cache ?? (input instanceof Request ? input.cache : "default");
  if (mode === "reload" || mode === "no-store" || mode === "no-cache") return false;
  return !new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).has("range");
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
  dropper = (url) => void opened?.then((c) => c?.delete(url)).catch(() => false);
  // the storage is full: store nothing more (and spend nothing compressing) until the next tidying
  let full = false;

  // last-used times and chunk sizes not yet saved; saving merges them into what other tabs saved
  const used: Index = {};
  const sizes: Index = {};
  let saveTimer = 0;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = 0;
    for (const [k, pending] of [[INDEX_KEY, used], [SIZE_KEY, sizes]] as const) {
      if (!Object.keys(pending).length) continue;
      try {
        localStorage.setItem(k, JSON.stringify({ ...readMap(k), ...pending }));
        for (const p of Object.keys(pending)) delete pending[p];
      } catch {
        // storage full or blocked: the copies still work, tidying falls back to when they were stored
      }
    }
  };
  // what this page has used: tidying never deletes those files (the part or live on screen), whatever else shares the
  // origin's storage; a live's chunks are deleted by when they were played, this page's too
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
      // (try storing again after each tidying, made room or not: a full store wastes one copy every PRUNE_DELAY_MS at most)
      void opened?.then((c) => c && prune(c, key, session)).finally(() => (full = false));
    }, PRUNE_DELAY_MS);
  }

  return async (input, init) => {
    const url = requestUrl(input);
    const signal = requestSignal(input, init);
    if (signal?.aborted || !kept(url, input, init)) return next(input, init);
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
    // (not what the service worker answered from a download: it's kept there already)
    if (res.status === 200 && res.body && !full && !res.headers.has(FROM_DOWNLOAD)) {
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
      const chunk = CHUNK.test(key(url));
      let stored = 0;
      if (chunk) {
        body = body.pipeThrough(
          new TransformStream<Uint8Array, Uint8Array>({
            transform(part, out) {
              stored += part.byteLength;
              out.enqueue(part);
            },
          })
        );
      }
      void cache
        .put(url, new Response(body, { status: 200, statusText: copy.statusText, headers }))
        .then(() => {
          if (chunk) sizes[key(url)] = stored;
          touch(url);
        })
        .catch((e: unknown) => {
          if (e instanceof DOMException && e.name === "QuotaExceededError") full = true;
        })
        .finally(schedulePrune); // (a full store makes room for the next one)
    }
    return res;
  };
}

function readMap(k: string): Index {
  try {
    return JSON.parse(localStorage.getItem(k) ?? "{}") as Index;
  } catch {
    return {};
  }
}

/**
 * Keep the copies within their budgets (the header), deleting the least recently used until a fifth under, never a file
 * this page has used; forget gone copies' times and sizes. The chunks go by their recorded sizes, the rest by the storage
 * estimate, re-read after each deletion. Whether anything was deleted.
 */
async function prune(cache: Cache, key: (url: string) => string, session: Set<string>): Promise<boolean> {
  let freed = false;
  try {
    const keys = await cache.keys();
    const stored = new Set(keys.map((r) => key(r.url)));
    const lastUsed = readMap(INDEX_KEY);
    const sizes = readMap(SIZE_KEY);
    for (const [k, map] of [[INDEX_KEY, lastUsed], [SIZE_KEY, sizes]] as const) {
      if (!Object.keys(map).some((p) => !stored.has(p))) continue;
      for (const p of Object.keys(map)) if (!stored.has(p)) delete map[p];
      try {
        localStorage.setItem(k, JSON.stringify(map));
      } catch {
        // as in save()
      }
    }
    const sizeOf = (k: string) => sizes[k] ?? CHUNK_GUESS;
    let chunkBytes = 0;
    for (const k of stored) if (CHUNK.test(k)) chunkBytes += sizeOf(k);
    // (no estimate, as in Safari before 17: the chunks' budget still holds, by their sizes; the rest goes untrimmed)
    const est = await navigator.storage?.estimate?.().catch(() => undefined);
    let usage = est?.usage ?? 0;
    const quotaCap = (est?.quota ?? Infinity) * 0.5;
    const trimFiles = usage - chunkBytes > FILE_BYTES;
    const trimAll = usage > quotaCap;
    if (chunkBytes <= CHUNK_BYTES && !trimFiles && !trimAll) return false;

    const chunks: { req: Request; k: string; at: number }[] = [];
    const files: typeof chunks = [];
    for (const req of keys) {
      const k = key(req.url);
      const chunk = CHUNK.test(k);
      if (!chunk && session.has(k)) continue;
      let at = lastUsed[k];
      if (at === undefined) {
        // (no last use recorded: when it was stored, from its headers; the body isn't read)
        const res = await cache.match(req);
        if (!res) continue;
        at = Number(res.headers.get(STORED_AT) ?? 0);
        void res.body?.cancel();
      }
      (chunk ? chunks : files).push({ req, k, at });
    }
    chunks.sort((a, b) => a.at - b.at);
    files.sort((a, b) => a.at - b.at);
    const drop = async (e: { req: Request; k: string }) => {
      await cache.delete(e.req);
      freed = true;
      if (CHUNK.test(e.k)) chunkBytes -= sizeOf(e.k);
    };
    // the chunks over their own budget
    if (chunkBytes > CHUNK_BYTES) while (chunks.length && chunkBytes > CHUNK_BYTES * 0.8) await drop(chunks.shift()!);
    // the files over theirs; the whole over half the quota (then whichever was used longest ago, chunk or file)
    for (;;) {
      if (freed && est) usage = (await navigator.storage.estimate()).usage ?? 0;
      const all = trimAll && usage > quotaCap * 0.8 && (files.length > 0 || chunks.length > 0);
      if (!all && !(trimFiles && usage - chunkBytes > FILE_BYTES * 0.8 && files.length)) break;
      const fileFirst = !all || !chunks.length || (files.length > 0 && files[0].at <= chunks[0].at);
      await drop(fileFirst ? files.shift()! : chunks.shift()!);
    }
  } catch {
    // tidying is best effort
  }
  return freed;
}

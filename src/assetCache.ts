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
 * 105-ep6-part5 stored 230 MB for 65 MB downloaded, 2026-12-17; the bucket serves chunks unencoded, 2.3x their gzip) and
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
import { dirVersion, requestMethod, requestSignal, requestUrl } from "./assetPaths";

const CACHE_NAME = "hasu-assets-v1";
const INDEX_KEY = "hasu-assets-v1.lastUsed";
/** `<path>?v=…` -> a chunk copy's stored (gzipped) bytes, for the chunks' own budget */
const SIZE_KEY = "hasu-assets-v1.size";
/** What's kept: the files a part or a live loads again and again (not a live's audio or video). */
const CACHED = /^(3d\/(costume|motions|emotions|ppadv|tears)\/|live\/|story\/reverb\/|bgm\/)/;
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
  storedIndex ??= readMap(INDEX_KEY);
  let k = url.slice(storeBase.length + 1);
  if (!/[?&]v=/.test(k)) {
    // (the choreo viewer's costume URLs, from an unversioned directory base: fetch versions them on the way out)
    const v = dirVersion(k.split("?")[0]);
    if (!v) return false;
    k += `${k.includes("?") ? "&" : "?"}v=${v}`;
  }
  return k in storedIndex;
}
let storedIndex: Record<string, number> | null = null;
/** `<path>?v=…` (the URL past the base) -> when its copy was last used (ms), or a chunk copy's size (SIZE_KEY) */
type Index = Record<string, number>;

/**
 * Whether a plain fetch of `url` (a final bucket URL) is kept: a versioned file of a kind we keep. The viewers' images
 * go through fetch when it is (remoteAssets.ts installImageCopies), since an <img> never reaches the copies.
 */
export function keepsCopy(url: string): boolean {
  if (!storeBase || !url.startsWith(`${storeBase}/`) || !/[?&]v=/.test(url)) return false;
  const path = url.slice(storeBase.length + 1);
  return CACHED.test(path) && !NOT_CACHED.test(path);
}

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
  // the storage is full: store nothing more (and spend nothing compressing) until tidying has made room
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
  // the copies the index lists (other tabs' too, re-read when one saves it) and this page's: only those are looked up, so
  // a first visit never waits on the Cache API, whose lookups can queue behind copies still being stored as they download
  // (Chrome: a costume asked for while the venue and chunks were being stored started 6-15 s late, 2026-12-20). A copy the
  // index lost is downloaded and stored again.
  let listed: Set<string> | null = fresh ? new Set() : null;
  const isListed = (k: string) => k in used || (listed ??= new Set(Object.keys(readMap(INDEX_KEY)))).has(k);
  window.addEventListener("storage", (e) => {
    if (e.key === INDEX_KEY && !fresh) listed = null;
  });
  const touch = (url: string) => {
    used[key(url)] = Date.now();
    session.add(key(url));
    listed?.add(key(url));
    if (!saveTimer) saveTimer = window.setTimeout(save, 2000);
  };
  window.addEventListener("pagehide", save);
  let pruneTimer = 0;
  function schedulePrune() {
    if (pruneTimer) return;
    pruneTimer = window.setTimeout(() => {
      pruneTimer = 0;
      save();
      void opened?.then((c) => c && prune(c, key, session)).then((freed) => {
        if (!freed) return;
        full = false;
        if (!fresh) listed = null; // (prune rewrote the index)
      });
    }, PRUNE_DELAY_MS);
  }

  return async (input, init) => {
    const url = requestUrl(input);
    const signal = requestSignal(input, init);
    if (signal?.aborted || !kept(url, input, init)) return next(input, init);
    const cache = isListed(key(url)) ? await open() : null;
    const hit = cache ? await cache.match(url, { ignoreVary: true }).catch(() => undefined) : undefined;
    if (signal?.aborted) throw aborted(); // (aborted while the cache answered)
    if (cache && hit) {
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
        listed?.delete(key(url));
      }
    }
    const res = await next(input, init);
    if (res.status === 200 && res.body && !full) void open().then((c) => keep(c, url, res.clone()));
    return res;
  };

  /** Store a downloaded copy (`copy`, a clone of what the page reads), as the page reads its own. */
  function keep(cache: Cache | null, url: string, copy: Response) {
    if (!cache || full) {
      void copy.body?.cancel();
      return;
    }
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
    const est = await navigator.storage?.estimate?.();
    if (!est?.usage) return false;
    const quotaCap = (est.quota ?? Infinity) * 0.5;
    const sizeOf = (k: string) => sizes[k] ?? CHUNK_GUESS;
    let chunkBytes = 0;
    for (const k of stored) if (CHUNK.test(k)) chunkBytes += sizeOf(k);
    let usage = est.usage;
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
    const dropped: string[] = [];
    const drop = async (e: { req: Request; k: string }) => {
      await cache.delete(e.req);
      freed = true;
      if (CHUNK.test(e.k)) chunkBytes -= sizeOf(e.k);
      dropped.push(e.k);
    };
    // the chunks over their own budget
    if (chunkBytes > CHUNK_BYTES) while (chunks.length && chunkBytes > CHUNK_BYTES * 0.8) await drop(chunks.shift()!);
    // the files over theirs; the whole over half the quota (then whichever was used longest ago, chunk or file)
    for (;;) {
      if (freed) usage = (await navigator.storage.estimate()).usage ?? 0;
      const all = trimAll && usage > quotaCap * 0.8 && (files.length > 0 || chunks.length > 0);
      if (!all && !(trimFiles && usage - chunkBytes > FILE_BYTES * 0.8 && files.length)) break;
      const fileFirst = !all || !chunks.length || (files.length > 0 && files[0].at <= chunks[0].at);
      await drop(fileFirst ? files.shift()! : chunks.shift()!);
    }
    // (the deleted copies out of the index, so they aren't looked up; what other tabs saved meanwhile is kept)
    if (dropped.length) for (const k of [INDEX_KEY, SIZE_KEY]) {
      const now = readMap(k);
      for (const p of dropped) delete now[p];
      try {
        localStorage.setItem(k, JSON.stringify(now));
      } catch {
        // as in save()
      }
    }
  } catch {
    // tidying is best effort
  }
  return freed;
}

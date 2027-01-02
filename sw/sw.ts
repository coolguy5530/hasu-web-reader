/// <reference lib="webworker" />
/// <reference types="vite/client" />
/**
 * The site's service worker (docs/standalone-app.md, phase 0; docs/asset-server.md, "Offline: the service worker"):
 * the installed app opens without a network. The pages register it when the site runs installed (src/app/pwa.ts).
 *
 * - The pages at the site's top and the built code (`static/`) are precached: every page opens offline, with the code of
 *   the build this worker came from.
 * - A page load still goes to the network first, so online nothing changes: a deploy shows on the next load, as it did
 *   before the worker. Offline the precached page answers (a share page, `card/<series>.html` or `gacha/<id>.html`, gets
 *   its template, whose app reads the path), and a page that isn't one of ours gets `offline.html`.
 * - `data/` (the scenario JSON and the indexes, 500 MB in all) also goes to the network first; what a visit read is kept
 *   for offline, keyed without the build's `?b=` (remoteAssets.ts dataUrl) so a later build's page finds it. The
 *   indexes at its top (4.5 MB) are fetched when the worker installs, so the front page's lists are there offline from
 *   the start.
 * - The bucket's files (the signer, the CDN) come from the downloads (src/downloads/format.ts) when they're there, by
 *   the key the page's own copies use, <audio> and <img> as well as fetch (a media range cut from the copy); else from
 *   the network, and offline from another export of the same file a download has. What a downloaded part or live
 *   fetches that its download lacks (its list missed it) is added to it while it plays online. Everything else of the
 *   bucket stays with assetCache.ts's copies and the HTTP cache. Google Fonts are kept so the text looks the same
 *   offline.
 *
 * No timeouts on the network: online, a slow link waits for the network as it did before the worker (a kept `data/`
 * file could be older than the page's code). It adds no headers (no cross-origin isolation:
 * docs/choreo-viewer-performance.md). The first worker takes the open page at once (clientsClaim), so what the first
 * session reads is kept; a new build's worker waits until the site's pages are closed, or until the page's
 * "New version · Reload" asks it to take over (skip-waiting) and reloads, so a page never loses the code it was loaded
 * with.
 */
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { clientsClaim, type WorkboxPlugin } from "workbox-core";
import { ExpirationPlugin } from "workbox-expiration";
import * as navigationPreload from "workbox-navigation-preload";
import { cleanupOutdatedCaches, matchPrecache, precacheAndRoute, type PrecacheEntry } from "workbox-precaching";
import { registerRoute } from "workbox-routing";
import { createPartialResponse } from "workbox-range-requests";
import { CacheFirst, NetworkFirst, NetworkOnly, StaleWhileRevalidate } from "workbox-strategies";
import {
  DOWNLOADS_CACHE,
  FROM_DOWNLOAD,
  downloadKey,
  isLiveOpen,
  isTopLevels,
  isRecordUrl,
  recordUrl,
  storedResponse,
  toStored,
  unversioned,
  type DownloadRecord,
} from "../src/downloads/format";

declare const self: ServiceWorkerGlobalScope;

/** the site's base (`/hasu-web-reader/` on Pages, `/` on the beta and locally), from the worker's own scope */
const SCOPE = new URL(self.registration.scope).pathname;
const DATA = `${SCOPE}data/`;

navigationPreload.enable();
clientsClaim();
// the page's "New version · Reload" (src/app/pwa.ts): this build takes over now, and the page reloads onto it
self.addEventListener("message", (event) => {
  if ((event.data as { type?: string } | null)?.type === "skip-waiting") void self.skipWaiting();
});

/** `data/x.json?b=<build>` -> `data/x.json`: one copy whatever build asked for it */
const withoutBuild: WorkboxPlugin = {
  cacheKeyWillBeUsed: async ({ request }) => {
    const url = new URL(request.url);
    url.searchParams.delete("b");
    return url.href;
  },
};

// page loads: the network, then the precached page (registered before precacheAndRoute's route, which would answer
// them from the precache first)
const network = new NetworkOnly();
const SHARE_PAGE = /^(card|gacha)\/[^/]+\.html$/;
registerRoute(
  ({ request, url }) => request.mode === "navigate" && url.origin === self.location.origin && url.pathname.startsWith(SCOPE),
  async (options) => {
    try {
      return await network.handle(options);
    } catch {
      const path = options.url.pathname.slice(SCOPE.length);
      const page = path === "" ? "index.html" : SHARE_PAGE.test(path) ? (path.startsWith("card/") ? "cards.html" : "gacha.html") : path;
      return (await matchPrecache(`${SCOPE}${page}`)) ?? (await matchPrecache(`${SCOPE}offline.html`)) ?? Response.error();
    }
  }
);

// ---------------------------------------------------------------------------------------------------------------------
// Downloads (src/downloads/downloads.ts): the bucket's files from the downloads cache

/** the signer (VITE_ASSET_BASE_URL, as the pages): no downloads without it */
const SIGNER = String(import.meta.env.VITE_ASSET_BASE_URL ?? "").replace(/\/+$/, "");
/** the public origin the pages link files on directly (VITE_ASSET_DIRECT_URL, R2's domain) */
const DIRECT = String(import.meta.env.VITE_ASSET_DIRECT_URL ?? "").replace(/\/+$/, "");

/** the downloads' records by id, read once and again when a page says they changed */
let records: Promise<Map<string, DownloadRecord>> | null = null;
/** a key without its version -> the versioned keys stored, for offline (an older export beats nothing) */
let byPath: Promise<Map<string, string>> | null = null;
function readRecords() {
  records ??= caches.open(DOWNLOADS_CACHE).then(async (cache) => {
    const map = new Map<string, DownloadRecord>();
    for (const req of await cache.keys()) {
      if (!isRecordUrl(req.url)) continue;
      const rec = (await (await cache.match(req))?.json()) as DownloadRecord | undefined;
      if (rec) map.set(rec.id, rec);
    }
    return map;
  });
  return records;
}
function readByPath() {
  byPath ??= caches.open(DOWNLOADS_CACHE).then(async (cache) => {
    const map = new Map<string, string>();
    for (const req of await cache.keys()) if (!isRecordUrl(req.url)) map.set(unversioned(req.url), req.url);
    return map;
  });
  return byPath;
}
self.addEventListener("message", (event) => {
  if ((event.data as { type?: string } | null)?.type === "downloads-changed") records = byPath = null;
});

/** The download a page is of: `?story=<slug>` in the reader, `live.html?live=<id>` in the choreo viewer. */
function downloadOfPage(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.pathname.endsWith("/live.html")) return u.searchParams.get("live") ? `live:${u.searchParams.get("live")}` : null;
    return u.searchParams.get("story") ? `story:${u.searchParams.get("story")}` : null;
  } catch {
    return null;
  }
}

/** The complete download the requesting page is of, if it's one. */
async function pageDownload(event: FetchEvent): Promise<DownloadRecord | undefined> {
  if (!event.clientId) return undefined;
  const client = await self.clients.get(event.clientId);
  const id = client && downloadOfPage(client.url);
  const rec = id ? (await readRecords()).get(id) : undefined;
  return rec?.complete ? rec : undefined;
}

/** record updates, one at a time (two files of one page finishing together mustn't lose one) */
let adding: Promise<unknown> = Promise.resolve();
/**
 * A file a downloaded part or live fetched online that its download has no version of (its list missed it): stored as it
 * streams, then added to the record, read fresh (the page writes records too: downloads.ts). Only whole files (a 200, or
 * a range that's all of it).
 */
function addToDownload(event: FetchEvent, rec: DownloadRecord, key: string, res: Response) {
  const range = /^bytes 0-(\d+)\/(\d+)$/.exec(res.headers.get("content-range") ?? "");
  const whole = res.status === 200 || (res.status === 206 && range !== null && Number(range[1]) + 1 === Number(range[2]));
  if (!whole || !res.body) return;
  const copy = res.clone();
  const size = Number(copy.headers.get("content-length") ?? 0);
  event.waitUntil(
    caches
      .open(DOWNLOADS_CACHE)
      .then(async (cache) => {
        await cache.put(key, toStored(copy, new URL(key).pathname.slice(1)));
        adding = adding.then(async () => {
          const fresh = (await (await cache.match(recordUrl(rec.id)))?.json()) as DownloadRecord | undefined;
          // removed meanwhile: no download had this file (it had no version of it), so it goes too
          if (!fresh?.complete) return void (await cache.delete(key));
          if (fresh.files.includes(key)) return;
          fresh.files.push(key);
          fresh.bytes += size;
          await cache.put(recordUrl(fresh.id), new Response(JSON.stringify(fresh), { headers: { "content-type": "application/json" } }));
          records = byPath = null;
        });
        await adding;
      })
      .catch(() => {})
  );
}

registerRoute(
  ({ url }) => Boolean(SIGNER) && downloadKey(url.href, SIGNER, DIRECT) !== null,
  async ({ request, event }) => {
    const fetchEvent = event as FetchEvent;
    const key = downloadKey(request.url, SIGNER, DIRECT)!;
    // nothing downloaded: the network, as without the worker (no lookups on a live's thousands of chunk requests)
    if (!(await readRecords()).size) return fetch(request);
    const cache = await caches.open(DOWNLOADS_CACHE);
    // a live's index.json goes to the network first: the signer's log of it counts the lives opened
    let hit = isLiveOpen(key) ? undefined : await cache.match(key);
    if (!hit) {
      try {
        const res = await fetch(request);
        // what a downloaded page fetches that its download has no version of (not the download manager's own fetches,
        // which skip the HTTP cache: downloads.ts; nor a newer export of a file it has, which stays as downloaded; nor a
        // costume's top texture levels, which the quality setting left out)
        if (
          res.ok &&
          request.cache !== "no-cache" &&
          request.cache !== "reload" &&
          !isTopLevels(key) &&
          !(await readByPath()).has(unversioned(key))
        ) {
          const rec = await pageDownload(fetchEvent);
          if (rec) addToDownload(fetchEvent, rec, key, res);
        }
        return res;
      } catch (e) {
        // offline: the file, or another export of it, if a download has one
        const other = (await readByPath()).get(unversioned(key));
        hit = (await cache.match(key)) ?? (other ? await cache.match(other) : undefined);
        if (!hit) {
          // a downloaded part or live has every file it needs (its list is the bucket's): one it lacks isn't in the
          // bucket either (a live without dmx.json), so it gets the 404 the bucket would give, not a network error
          // (marked as the worker's, so the costume loader doesn't take a Standard download's missing top levels for a
          // file the bucket lacks: deferredMip0.ts)
          if (await pageDownload(fetchEvent)) return new Response(null, { status: 404, statusText: "Not Found", headers: { [FROM_DOWNLOAD]: "1" } });
          throw e;
        }
      }
    }
    const res = storedResponse(hit);
    return request.headers.has("range") ? createPartialResponse(request, res) : res;
  }
);

// the build's list: the indexes at data/'s top go to the data cache (below), the rest is precached
// (named once: the build writes the list in at its one mention)
const BUILD_LIST = self.__WB_MANIFEST;
const entryUrl = (e: string | PrecacheEntry) => (typeof e === "string" ? e : e.url);
const indexes = BUILD_LIST.filter((e) => entryUrl(e).startsWith("data/")).map((e) => new URL(entryUrl(e), self.registration.scope).href);
precacheAndRoute(BUILD_LIST.filter((e) => !entryUrl(e).startsWith("data/")));
cleanupOutdatedCaches();

self.addEventListener("install", (event) => {
  // the indexes the data cache doesn't have yet (the route below keeps them current as pages read them online); one that
  // doesn't come doesn't stop the install
  event.waitUntil(
    caches.open("hasu-data").then((cache) =>
      Promise.all(
        indexes.map(async (url) => {
          if (await cache.match(url)) return;
          const res = await fetch(url).catch(() => null);
          if (res?.ok) await cache.put(url, res).catch(() => {});
        })
      )
    )
  );
});

// data/: the network first, a kept copy offline. Its top's indexes; the parts' scenarios (about 1.2 MB each: the last 60
// read); the rest (the cards' and banners' own files, the story's line lists: a few KB each)
const inData = (url: URL) => url.origin === self.location.origin && url.pathname.startsWith(DATA);
const keep = (cacheName: string, maxEntries?: number) =>
  new NetworkFirst({
    cacheName,
    plugins: [
      withoutBuild,
      new CacheableResponsePlugin({ statuses: [200] }),
      ...(maxEntries ? [new ExpirationPlugin({ maxEntries, purgeOnQuotaError: true })] : []),
    ],
  });
registerRoute(({ url }) => inData(url) && !url.pathname.slice(DATA.length).includes("/"), keep("hasu-data"));
const scenarios = keep("hasu-scenarios", 60);
registerRoute(
  ({ url }) => inData(url) && url.pathname.startsWith(`${DATA}scenarios/`),
  async (options) => {
    try {
      return await scenarios.handle(options);
    } catch (e) {
      // a downloaded part's scenario (src/downloads/downloads.ts stores it without ?b=)
      const url = new URL(options.request.url);
      url.searchParams.delete("b");
      const hit = await (await caches.open(DOWNLOADS_CACHE)).match(url.href);
      if (hit) return hit;
      throw e;
    }
  }
);
registerRoute(({ url }) => inData(url), keep("hasu-data-parts", 400));

// Google Fonts (the gacha and card pages' Poppins and Noto Sans JP): the stylesheet refreshed in the background, the
// font files kept (their addresses change with their contents). Noto Sans JP comes in about 120 slices a weight
registerRoute(
  ({ url }) => url.origin === "https://fonts.googleapis.com",
  new StaleWhileRevalidate({ cacheName: "google-fonts-css", plugins: [new CacheableResponsePlugin({ statuses: [0, 200] })] })
);
registerRoute(
  ({ url }) => url.origin === "https://fonts.gstatic.com",
  new CacheFirst({
    cacheName: "google-fonts",
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({ maxEntries: 600, maxAgeSeconds: 365 * 24 * 3600, purgeOnQuotaError: true }),
    ],
  })
);

/// <reference lib="webworker" />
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
 * - The bucket's files (the signer, the CDN, storage.googleapis.com) aren't touched: they're another origin, and
 *   assetCache.ts keeps its own copies of them. Google Fonts are kept so the text looks the same offline.
 *
 * No timeouts on the network: online, a slow link waits for the network as it did before the worker (a kept `data/`
 * file could be older than the page's code). It adds no headers (no cross-origin isolation:
 * docs/choreo-viewer-performance.md). The first worker takes the open page at once (clientsClaim), so what the first
 * session reads is kept; a new build's worker waits until the site's pages are closed (no skipWaiting), so a page never
 * loses the code it was loaded with.
 */
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { clientsClaim, type WorkboxPlugin } from "workbox-core";
import { ExpirationPlugin } from "workbox-expiration";
import * as navigationPreload from "workbox-navigation-preload";
import { cleanupOutdatedCaches, matchPrecache, precacheAndRoute, type PrecacheEntry } from "workbox-precaching";
import { registerRoute } from "workbox-routing";
import { CacheFirst, NetworkFirst, NetworkOnly, StaleWhileRevalidate } from "workbox-strategies";

declare const self: ServiceWorkerGlobalScope;

/** the site's base (`/hasu-web-reader/` on Pages, `/` on the beta and locally), from the worker's own scope */
const SCOPE = new URL(self.registration.scope).pathname;
const DATA = `${SCOPE}data/`;

navigationPreload.enable();
clientsClaim();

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
registerRoute(({ url }) => inData(url) && url.pathname.startsWith(`${DATA}scenarios/`), keep("hasu-scenarios", 60));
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

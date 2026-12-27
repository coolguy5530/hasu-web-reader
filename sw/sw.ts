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
 *   for offline, keyed without the build's `?b=` (remoteAssets.ts dataUrl) so a later build's page finds it.
 * - The bucket's files (the signer, the CDN, storage.googleapis.com) aren't touched: they're another origin, and
 *   assetCache.ts keeps its own copies of them. Google Fonts are kept so the text looks the same offline.
 *
 * It adds no headers (no cross-origin isolation: docs/choreo-viewer-performance.md) and doesn't take over open pages
 * when a new build's worker installs: the new one waits until the site's pages are closed, so a page never loses the
 * code it was loaded with.
 */
import { CacheableResponsePlugin } from "workbox-cacheable-response";
import { ExpirationPlugin } from "workbox-expiration";
import * as navigationPreload from "workbox-navigation-preload";
import { cleanupOutdatedCaches, matchPrecache, precacheAndRoute } from "workbox-precaching";
import { registerRoute } from "workbox-routing";
import { CacheFirst, NetworkFirst, StaleWhileRevalidate } from "workbox-strategies";
import type { WorkboxPlugin } from "workbox-core";

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (string | { url: string; revision: string | null })[] };

/** the site's base (`/hasu-web-reader/` on Pages, `/` on the beta and locally), from the worker's own scope */
const SCOPE = new URL(self.registration.scope).pathname;

navigationPreload.enable();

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
const pages = new NetworkFirst({ cacheName: "hasu-pages-unused", plugins: [{ cacheWillUpdate: async () => null }] });
const SHARE_PAGE = /^(card|gacha)\/[^/]+\.html$/;
registerRoute(
  ({ request, url }) => request.mode === "navigate" && url.origin === self.location.origin && url.pathname.startsWith(SCOPE),
  async (options) => {
    try {
      return await pages.handle(options);
    } catch {
      const path = options.url.pathname.slice(SCOPE.length);
      const page = path === "" ? "index.html" : SHARE_PAGE.test(path) ? (path.startsWith("card/") ? "cards.html" : "gacha.html") : path;
      return (await matchPrecache(`${SCOPE}${page}`)) ?? (await matchPrecache(`${SCOPE}offline.html`)) ?? Response.error();
    }
  }
);

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// the scenario JSON and the indexes: the network first, a kept copy offline. The indexes are a few files; a part's
// scenario is about 1.2 MB, so the parts read keep the last 60
registerRoute(
  ({ url }) => url.origin === self.location.origin && url.pathname.startsWith(`${SCOPE}data/`) && !url.pathname.slice(SCOPE.length + 5).includes("/"),
  new NetworkFirst({ cacheName: "hasu-data", plugins: [withoutBuild, new CacheableResponsePlugin({ statuses: [200] })] })
);
registerRoute(
  ({ url }) => url.origin === self.location.origin && url.pathname.startsWith(`${SCOPE}data/`),
  new NetworkFirst({
    cacheName: "hasu-data-parts",
    plugins: [
      withoutBuild,
      new CacheableResponsePlugin({ statuses: [200] }),
      new ExpirationPlugin({ maxEntries: 60, purgeOnQuotaError: true }),
    ],
  })
);

// Google Fonts (the gacha and card pages' Poppins and Noto Sans JP): the stylesheet refreshed in the background, the
// font files kept (their addresses change with their contents)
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
      new ExpirationPlugin({ maxEntries: 40, maxAgeSeconds: 365 * 24 * 3600, purgeOnQuotaError: true }),
    ],
  })
);

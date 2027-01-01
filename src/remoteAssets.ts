import * as THREE from "three";
import { cachingFetch, dropCopy, keepsImage } from "./assetCache";
import { requestMethod, requestSignal, requestUrl, versioned } from "./assetPaths";
import { canonicalUrl, directLinkRefused, directUrl, publicDirect, startAssetSigning } from "./assetSigning";
import { encodeAssetPath } from "./assetSigningCore";

/**
 * Optional remote asset hosting (the R2 bucket behind assets.hasu-archive.com / Cloud Run signer)
 * and subpath-aware URL resolution (e.g. `/hasu-web-reader/` on GitHub Pages).
 */
const BASE = String(import.meta.env.VITE_ASSET_BASE_URL ?? "").replace(/\/+$/, "");
const APP_BASE = String(import.meta.env.BASE_URL || "/").replace(/\/?$/, "/");
const PREFIXES = String(import.meta.env.VITE_REMOTE_ASSET_PREFIXES ?? "")
  .split(",")
  .map((p) => p.trim())
  .filter(Boolean);

/**
 * Resolve a file under `public/data/` respecting Vite's `base` subpath. `?b=` is this build's id, so a
 * deploy's new code never reads the previous deploy's JSON from the browser cache (Pages caches 10 min).
 */
export function dataUrl(relPath: string): string {
  return `${APP_BASE}data/${relPath.replace(/^\/+/, "")}?b=${__BUILD_ID__}`;
}

function extractAssetRelPath(url: string): string | null {
  if (url.startsWith("/assets/")) {
    return url.slice("/assets/".length);
  }
  if (APP_BASE !== "/" && url.startsWith(`${APP_BASE}assets/`)) {
    return url.slice(`${APP_BASE}assets/`.length);
  }
  try {
    const u = new URL(url, window.location.href);
    if (u.origin === window.location.origin) {
      if (u.pathname.startsWith("/assets/")) {
        return u.pathname.slice("/assets/".length) + u.search;
      }
      if (APP_BASE !== "/" && u.pathname.startsWith(`${APP_BASE}assets/`)) {
        return u.pathname.slice(`${APP_BASE}assets/`.length) + u.search;
      }
    }
  } catch {
    // not a URL we handle
  }
  return null;
}

function matchesPrefixList(relPath: string, list: string[]): boolean {
  const withSlash = relPath.endsWith("/") ? relPath : `${relPath}/`;
  return list.some((p) => {
    const norm = p.endsWith("/") ? p : `${p}/`;
    return relPath.startsWith(p) || withSlash.startsWith(norm);
  });
}

function matchesPrefix(relPath: string): boolean {
  if (PREFIXES.length === 0) return true;
  return matchesPrefixList(relPath, PREFIXES);
}

/**
 * A file's URL: a bucket file's as its direct link (assetSigning.ts: on R2's domain with VITE_ASSET_DIRECT_URL, else where
 * the page has a kept /sign-prefixes answer), else the signer's (`<signer>/<path>?v=…`, which redirects); others as they are.
 */
export function assetUrl(url: string): string {
  return directUrl(signerUrl(url));
}

/** Whether bucket files come from the signer (downloads need it: src/downloads/downloads.ts). */
export const remoteBucket = () => Boolean(BASE);

/** A bucket path's key (`<signer>/<path>?v=…`): what the site's own copies and downloads are stored under. */
export const bucketKey = (path: string) => signerUrl(`/assets/${path}`);

/** The signer URL a file's URL stands for (what the site's own copies are keyed by), before assetSigning.ts makes it direct. */
function signerUrl(url: string): string {
  // a link to the CDN (a texture resolved against a GLB's direct link) as the signer URL it stands for
  url = canonicalUrl(url);
  // a bucket URL built from an unversioned base (textureDir + file, a GLB's external textures)
  // (paths encoded as the signer writes them, so its redirect and a direct link are one URL: encodeAssetPath)
  if (BASE && url.startsWith(`${BASE}/`)) {
    return `${BASE}/${encodeAssetPath(versioned(url.slice(BASE.length + 1)))}`;
  }
  const path = extractAssetRelPath(url);
  if (path === null) return url;
  if (BASE && matchesPrefix(path)) return `${BASE}/${encodeAssetPath(versioned(path))}`;
  if (APP_BASE !== "/" && url.startsWith("/assets/")) {
    return `${APP_BASE}assets/${path}`;
  }
  return url;
}

/**
 * Rewrite every "/assets/..." string inside loaded scenario/catalog data to its resolved URL,
 * so all consumers (audio elements, <img>, prefetch, Three.js) pick up remote or subpath hosting
 * without each call site knowing about it.
 */
export function rewriteAssetUrls<T>(data: T): T {
  if (!BASE && APP_BASE === "/") return data;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return v.startsWith("/assets/") ? assetUrl(v) : v;
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) v[i] = walk(v[i]);
      return v;
    }
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      for (const k of Object.keys(o)) o[k] = walk(o[k]);
      return o;
    }
    return v;
  };
  return walk(data) as T;
}

/**
 * "Reload latest files": after a deploy the browser can keep serving old copies (the signer's redirects
 * and the files are cached under them, and some loads ask for force-cache). JS can't
 * empty the HTTP cache, but a request can skip it: refreshAssets() flags the next page load and reloads,
 * and on that load fetches go to the network (`cache: "reload"`) until a URL has come back once, which
 * also replaces its cached copy for later visits; the site's own copies (assetCache.ts) are emptied. <audio> elements
 * and Three.js TextureLoader images don't go through fetch and aren't covered, except the images the copies keep (the
 * choreo viewer's, installImageCopies). It skips only the browser's
 * cache: a versioned file still comes from the Cloud CDN's copy for that v (docs/asset-server.md, "Cloud CDN").
 */
const REFRESH_FLAG = "hasu-reader.refreshAssets";
const REFRESH_PARAM = "refreshAssets"; // the flag when sessionStorage isn't available
const refreshing = (() => {
  if (typeof window === "undefined") return false;
  let on = false;
  try {
    on = sessionStorage.getItem(REFRESH_FLAG) === "1";
    sessionStorage.removeItem(REFRESH_FLAG);
  } catch {
    // storage blocked: the URL parameter below
  }
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has(REFRESH_PARAM)) {
      on = true;
      url.searchParams.delete(REFRESH_PARAM);
      window.history.replaceState(null, "", url.toString());
    }
  } catch {
    // ignore URL errors
  }
  return on;
})();

export function refreshAssets(): void {
  try {
    sessionStorage.setItem(REFRESH_FLAG, "1");
    window.location.reload();
  } catch {
    const url = new URL(window.location.href);
    url.searchParams.set(REFRESH_PARAM, "1");
    window.location.assign(url.toString());
  }
}

/**
 * On a refreshing load, requests skip the HTTP cache until their URL has come back successfully once
 * (so a request racing the first, or a retry after a failure, is fresh too; later ones use the cache).
 */
function installRefreshFetch() {
  const fresh = new Set<string>();
  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = requestUrl(input);
    let key: string;
    try {
      key = new URL(raw, window.location.href).href;
    } catch {
      return nativeFetch(input, init);
    }
    if (!/^https?:/.test(key) || fresh.has(key)) return nativeFetch(input, init);
    return nativeFetch(input, { ...init, cache: "reload" }).then((res) => {
      if (res.ok) fresh.add(key);
      return res;
    });
  };
  console.info("[assets] reloading files from the network (Reload latest files)");
}

/**
 * A dropped connection fails every request riding on it at once: on 2026-12-14 every download of a
 * live in flight from storage.googleapis.com failed in the same instant (ERR_QUIC_PROTOCOL_ERROR,
 * "Failed to fetch"), and the members stayed skeletons and the stage missing until a reload. So a GET
 * or HEAD that fails at the network level (fetch rejects; an HTTP error status resolves and isn't
 * retried, and the bucket's 404s for files a live lacks do resolve) is tried again after about 1 s and
 * then 3 s (±25%, so the requests that failed together don't return together), unless the browser is
 * offline or the request was aborted. A failure partway through a body isn't covered (none was seen),
 * nor are <audio> and TextureLoader images, which don't use fetch (but for those installImageCopies fetches).
 */
const RETRY_DELAYS_MS = [1000, 3000];

function installFetchRetry() {
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = requestMethod(input, init);
    const signal = requestSignal(input, init);
    for (let attempt = 0; ; attempt++) {
      try {
        return await nativeFetch(input, init);
      } catch (e) {
        const retry = (method === "GET" || method === "HEAD") && attempt < RETRY_DELAYS_MS.length &&
          e instanceof TypeError && !signal?.aborted && navigator.onLine !== false;
        if (!retry) throw e;
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", done);
            resolve(); // an abort meanwhile: the next fetch rejects with it at once
          };
          const timer = setTimeout(done, RETRY_DELAYS_MS[attempt] * (0.75 + Math.random() * 0.5));
          signal?.addEventListener("abort", done, { once: true });
        });
      }
    }
  };
}

/**
 * Images three.js loads with an <img> (TextureLoader: a venue's lightmaps, gobos and crowd atlas, which is also how
 * GLTFLoader loads a GLB's own images on iPhone Safari) never reach fetch, so the site's copies (assetCache.ts) didn't
 * have them: 4.6 MB of fes-20260330's venue came down again on every visit (2026-12-19). The choreo viewer's images
 * (under live/, assetCache.ts keepsImage) are fetched instead and shown from a blob URL (revoked once loaded, as
 * GLTFLoader does with a GLB's own images); others, the reader's tears and props textures among them, load as before.
 */
function installImageCopies() {
  const imageDownloads = new Map<string, Promise<Blob>>();
  const load = THREE.ImageLoader.prototype.load;
  THREE.ImageLoader.prototype.load = function (this: THREE.ImageLoader, url, onLoad, onProgress, onError) {
    const resolved = this.manager.resolveURL((this.path ?? "") + url);
    if (!keepsImage(resolved) || THREE.Cache.get(resolved) !== undefined) return load.call(this, url, onLoad, onProgress, onError);
    const image = document.createElementNS("http://www.w3.org/1999/xhtml", "img") as HTMLImageElement;
    const fail = (e: unknown) => {
      onError?.(e);
      this.manager.itemError(resolved);
      this.manager.itemEnd(resolved);
    };
    this.manager.itemStart(resolved);
    // (one download for the materials that share an image and ask at once; <img> loads shared the browser's image cache)
    let download = imageDownloads.get(resolved);
    if (!download) {
      download = window.fetch(resolved).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}: ${resolved}`))));
      imageDownloads.set(resolved, download);
      const done = () => imageDownloads.delete(resolved);
      download.then(done, done);
    }
    download
      .then((blob) => {
        const src = URL.createObjectURL(blob);
        image.addEventListener("load", () => {
          URL.revokeObjectURL(src);
          THREE.Cache.add(resolved, image);
          onLoad?.(image);
          this.manager.itemEnd(resolved);
        }, { once: true });
        image.addEventListener("error", (e) => {
          URL.revokeObjectURL(src);
          dropCopy(resolved); // (a copy that won't decode isn't kept for the next visit)
          fail(e);
        }, { once: true });
        image.src = src;
      })
      .catch(fail);
    return image;
  };
}

/** `input` with its URL mapped by `map`: the same object when the URL doesn't change, and only for a GET or HEAD (a
 * Request's own method, or `init`'s for a string or URL; a Request is rebuilt with its init, a body can't be carried over). */
function withUrl(input: RequestInfo | URL, map: (url: string) => string, init?: RequestInit): RequestInfo | URL {
  const method = (input instanceof Request ? input.method : init?.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return input;
  const url = requestUrl(input);
  const next = map(url);
  if (next === url) return input;
  return typeof input === "string" || input instanceof URL ? next : new Request(next, input);
}

/** `keepCopies`: keep the files the viewers load again in the Cache API (assetCache.ts); the story reader's and the choreo
 * viewer's entry points ask for it. */
export function installRemoteAssets(keepCopies = false) {
  installFetchRetry(); // underneath everything below
  if (refreshing) installRefreshFetch(); // underneath the rewrite below, which hands it final URLs
  if (!BASE && APP_BASE === "/") return;
  if (BASE) startAssetSigning();
  THREE.DefaultLoadingManager.setURLModifier(assetUrl);
  // fetches go out as direct CDN links where there's a signature (assetSigning.ts), at the bottom, so everything above
  // sees signer URLs: the site's own copies of the files it keeps (assetCache.ts) are keyed by those, and stay put when
  // a new window brings new signatures
  const network = window.fetch.bind(window);
  const direct = async (input: RequestInfo | URL, init?: RequestInit) => {
    const sent = withUrl(input, directUrl, init);
    if (sent === input) return network(input, init);
    // R2's public domain (VITE_ASSET_DIRECT_URL): nothing signed to refuse, and the signer would only redirect back to it
    if (publicDirect()) return network(sent, init);
    let res: Response;
    try {
      res = await network(sent, init);
    } catch (e) {
      // the CDN's own refusal of a signature carries no CORS headers, so a crossorigin fetch sees it as a network error:
      // try the signer once, and if that works, take it as a refusal (a network fault fails both, and is rethrown)
      if (requestSignal(input, init)?.aborted) throw e;
      const viaSigner = await network(input, init).catch(() => null);
      if (!viaSigner) throw e;
      if (viaSigner.ok) directLinkRefused();
      return viaSigner;
    }
    // a refusal that does reach the page (CORS headers on it): through the signer, and the page's later fetches too
    if (res.status === 403) {
      directLinkRefused();
      void res.body?.cancel().catch(() => {});
      return network(input, init);
    }
    return res;
  };
  const nativeFetch = keepCopies ? cachingFetch(BASE, direct, refreshing) : direct;
  // every input (a string, a URL, a Request: three.js's FileLoader sends Requests) as its signer URL, so the copies and
  // the 403 fallback see one form of each file's URL whatever the caller was handed
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => nativeFetch(withUrl(input, signerUrl, init), init);
  if (keepCopies) installImageCopies();
  if (BASE) {
    console.info(
      `[assets] ${PREFIXES.length ? PREFIXES.map((p) => `/assets/${p}*`).join(", ") : "all /assets/*"} -> ${BASE}`
    );
  }
}

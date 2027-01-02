/**
 * Downloads (docs/standalone-app.md, phase 0.5; docs/asset-server.md, "Downloads"): what the page (downloads.ts) and
 * the service worker (sw/sw.ts) share. No page state and no imports, so the worker can bundle it.
 *
 * A download is a story part or a live with all its bucket files, kept in the Cache API until it's removed or goes 14
 * days unopened (the game's AssetDownloaderAdapter.DeleteExpiredCachesAsync, expirationDays = 14). Its files are stored
 * as the site's own copies are (assetCache.ts): keyed by the versioned signer URL the page asks for
 * (`<signer>/<path>?v=<directory version>`), GLBs, JSON and chunks gzipped, media and images as they are. A file two
 * downloads share (a costume) is stored once. The worker answers the page's requests for them, <audio> and <img> as
 * well as fetch, whether the page asked the signer or the CDN.
 */

export const DOWNLOADS_CACHE = "hasu-downloads-v1";
/** the records, one per download, in the same cache under this made-up origin (never fetched) */
const RECORD_BASE = "https://downloads.invalid/";
/** a stored copy's header: its body is gzipped (decompressed when it's read); assetCache.ts's copies use it too */
export const GZIPPED = "x-hasu-gzip";
/** a stored copy's header: when it was stored (ms) */
export const STORED_AT = "x-hasu-stored-at";
/** the header the worker puts on what it answers from a download, so the page's own copies (assetCache.ts) skip it */
export const FROM_DOWNLOAD = "x-hasu-download";
/** stored as they are: compressed already (media, images, Opus BGM, FLAC reverbs); the rest is gzipped */
export const AS_IS = /^(bgm|story\/reverb)\/|\.(webp|png|jpe?g|webm|mp3|m4a|mp4|flac|ogg|opus)(\?|$)/;
/** localStorage: the keys of complete downloads' files, for assetCache.ts storedCopy (the costume loaders pick the file
 * downloaded) */
export const DOWNLOADED_KEYS = "hasu-downloads-v1.keys";
/** 14 days unopened, as the game */
export const EXPIRE_MS = 14 * 24 * 3600_000;

export type DownloadKind = "story" | "live";

export interface DownloadRecord {
  /** `story:<slug>` or `live:<id>` */
  id: string;
  kind: DownloadKind;
  title: string;
  /** the files' keys (versioned signer URLs) */
  files: string[];
  /** bytes stored */
  bytes: number;
  savedAt: number;
  /** last opened (ms): 14 days past it, the download is removed */
  usedAt: number;
  /** every file of its list is in; false while downloading */
  complete: boolean;
  /** its picture, a bucket path (a part's or a live's thumbnail, downloaded with it); records before 2026-12-28 have none */
  thumb?: string;
  /** what the Downloads tab groups it under: a story part's episode ("~Shades of Stars~"); none for a live */
  group?: string;
}

export const downloadId = (kind: DownloadKind, key: string) => `${kind}:${key}`;
export const recordUrl = (id: string) => `${RECORD_BASE}${encodeURIComponent(id)}`;
export const isRecordUrl = (url: string) => url.startsWith(RECORD_BASE);

/** a base URL parsed once: the service worker asks downloadKey about each of a live's thousands of chunk requests */
const parsedBases = new Map<string, URL>();
function parsed(base: string): URL {
  let u = parsedBases.get(base);
  if (!u) parsedBases.set(base, (u = new URL(base)));
  return u;
}

/** signing parameters a CDN link carries (assetSigningCore.ts toDirect), and a GCS V4 link's */
const SIGNING_PARAM = /^(URLPrefix|Expires|KeyName|Signature|X-Goog-[A-Za-z-]+)$/;

/**
 * The key a bucket request is stored under: the signer URL it stands for, the path percent-encoded as the signer writes
 * it and only `v` kept; null for anything not under the bucket. `signerBase` is the page's VITE_ASSET_BASE_URL and
 * `directBase` its VITE_ASSET_DIRECT_URL (R2's domain, where pages link files directly). A link to the old Cloud CDN is
 * told by its signature; an R2 link, which carries none, by its origin (before directBase, #753 to 2027-01-01, a page's
 * direct R2 links weren't matched and came from the network even when downloaded).
 */
export function downloadKey(url: string, signerBase: string, directBase = ""): string | null {
  if (!signerBase) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const signer = parsed(signerBase);
  const onSigner = u.origin === signer.origin;
  const onDirect = !!directBase && u.origin === parsed(directBase).origin;
  if (!onSigner && !onDirect && !u.searchParams.has("Signature")) return null;
  let path = u.pathname.replace(/^\/+/, "");
  if (onSigner) {
    const base = signer.pathname.replace(/^\/+|\/+$/g, "");
    if (base) {
      if (!path.startsWith(`${base}/`)) return null;
      path = path.slice(base.length + 1);
    }
  }
  if (!/\.[A-Za-z0-9]+$/.test(path)) return null; // not a file (the signer's /sign-prefixes)
  const v = u.searchParams.get("v");
  let ours = true;
  u.searchParams.forEach((_, k) => void (k !== "v" && !SIGNING_PARAM.test(k) && (ours = false)));
  if (!ours) return null; // a query that isn't a version or a signature: not a bucket file of ours
  return `${signerBase.replace(/\/+$/, "")}/${encodePath(path)}${v ? `?v=${v}` : ""}`;
}

/** A costume's or prop's top texture levels (`_astc_mip0.glb`, `_astc_top256.glb`: deferredMip0.ts): whether a download
 * has them is its quality setting's choice (settings.ts), so a page's fetch of them isn't added to it. */
export const isTopLevels = (key: string) => /_astc_(mip0|top256)\.glb(\?|$)/.test(key);

/** A live's index.json: the signer's log of it counts the lives opened (docs/monitoring.md), so it goes to the network
 * first and comes from a download only offline. */
export const isLiveOpen = (key: string) => /\/live\/[^/?]+\/index\.json(\?|$)/.test(key); // (assetSigningCore.ts LIVE_OPEN, on a whole key)

/** The key without its version: the same file of any export (offline, an older copy beats none). */
export const unversioned = (key: string) => key.replace(/\?v=[^&]*$/, "");

/** a path's segments percent-encoded as the signer writes them (assetSigningCore.ts encodeAssetPath) */
function encodePath(path: string): string {
  return path
    .split("/")
    .map((seg) => {
      let raw = seg;
      try {
        raw = decodeURIComponent(seg);
      } catch {
        // a stray % stays as it is
      }
      return encodeURIComponent(raw).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    })
    .join("/");
}

/** A stored copy as the page should get it: decompressed, without the storage headers, marked as from a download. */
export function storedResponse(hit: Response): Response {
  const headers = new Headers(hit.headers);
  let body = hit.body;
  if (headers.has(GZIPPED) && body) body = body.pipeThrough(new DecompressionStream("gzip"));
  headers.delete(GZIPPED);
  headers.delete(STORED_AT);
  headers.set(FROM_DOWNLOAD, "1");
  return new Response(body, { status: 200, statusText: "OK", headers });
}

/** A network response as a stored copy: decoded (the transfer's encoding and length no longer describe it), gzipped
 * unless `path` is a kind stored as it is. */
export function toStored(res: Response, path: string): Response {
  const headers = new Headers(res.headers);
  headers.delete("content-encoding");
  headers.delete("content-length");
  headers.delete("content-range");
  headers.set(STORED_AT, String(Date.now()));
  let body = res.body!;
  if (!AS_IS.test(path)) {
    body = body.pipeThrough(new CompressionStream("gzip"));
    headers.set(GZIPPED, "1");
  }
  return new Response(body, { status: 200, statusText: "OK", headers });
}

import { createHash, timingSafeEqual } from "node:crypto";
import http from "node:http";
import { KARAOKE_FIX_PATH, createKaraokeFixHandler, createLiveLines } from "./karaokeFix.mjs";
import {
  GACHA_REPORT_PATH,
  LOAD_REPORT_PATH,
  READ_REPORT_PATH,
  STAGE_REPORT_PATH,
  VIEWER_REPORT_PATH,
  createGachaReportHandler,
  createLoadReportHandler,
  createReadReportHandler,
  createReportLimit,
  createStageReportHandler,
  createViewerReportHandler,
  hostMatcher,
} from "./loadReport.mjs";
import { createFixStore } from "../shared/fixStore.mjs";
import { createMetadataAuth, createStorage } from "../shared/gcp.mjs";

/**
 * Cloud Run redirect service for hasu-web-reader's assets.
 *
 * Validates Origin/Referer (except under PUBLIC_PREFIXES) and object path prefix, enforces DEV_ACCESS_KEY on protected
 * prefixes (`/_k/<key>/...`, PROTECTED_PREFIXES; none by default), and 302-redirects the browser to the file on the R2
 * bucket's public domain, `<R2_BASE_URL>/<path>[?v=...]` (#753, docs/asset-server.md). Nothing is signed: R2 is the
 * only copy of the served folders since #755 (2026-12-31; GCS V4 links and Cloud CDN signed URLs before). The name, the
 * `GET /sign-prefixes` answer (R2's domain with an empty signature per prefix, so a page builds its versioned links to
 * R2 itself instead of asking here for each file, src/assetSigning.ts) and the windows below date from those modes.
 */

const PORT = Number(process.env.PORT || 8080);
const SIGN_EXPIRES_SEC = Number(process.env.SIGN_EXPIRES_SEC || 3600); // an unversioned link is reused for up to an hour
const CACHE_TTL_MS = Number(process.env.CACHE_TTL_MS || 2700_000); // 45 min server cache
const BROWSER_MAX_AGE_SEC = Number(process.env.BROWSER_MAX_AGE_SEC || 900); // 15 min browser cache
const MAX_CACHE_ENTRIES = 20_000;
// Versioned requests (?v=, the client's directory hash) get a link that stays identical for a whole
// window: signed as of the window's start, so every instance produces the same URL and browsers keep
// the file (Cache-Control on the objects) instead of re-downloading it each time the link rotates.
// A new version changes the link anyway (v is signed into it). Unversioned requests (pjsk/, old pages)
// keep the short rotating links above, since nothing would bust a long cache for them.
// Google rotates the signBlob key now and then; a re-sign after that gives a different link (one
// extra download), so "identical for the whole window" holds per signing key.
const STABLE_EXPIRES_SEC = 604_800; // 7 days, the V4 maximum: at a window's end a link has a day left
const STABLE_REDIRECT_MAX_AGE_SEC = 86_400; // the 302, never past the link's expiry (less an hour)
/** The window must leave a link valid past its end (a day at least): anything else falls back to 6 days. */
export function parseStableWindowSec(raw) {
  const sec = Number(raw);
  return Number.isFinite(sec) && sec >= 3600 && sec <= STABLE_EXPIRES_SEC - 86_400 ? sec : 6 * 86_400;
}
const STABLE_WINDOW_SEC = parseStableWindowSec(process.env.STABLE_WINDOW_SEC);
const VERSIONS_PER_OBJECT = 2; // e.g. the current page and an older tab during a rollout

const DEFAULT_PREFIXES = ["3d/", "assets/", "bgm/", "gacha/", "live/", "pjsk/", "sound/", "story/"];
// prefixes that need DEV_ACCESS_KEY (`/_k/<key>/…`): none since pjsk/ went public on 2026-12-13
const DEFAULT_PROTECTED_PREFIXES = [];
const DEFAULT_HOSTS = ["coolguy5530.github.io", "localhost", "127.0.0.1"];
// prefixes served without an allowed Origin/Referer: the card pages' link-preview images (gacha/og/, one 1200 × 630
// JPEG per card, docs/card-viewer.md on the beta lane), which chat apps' crawlers fetch with neither header
// served without an allowed Origin/Referer, only what env.yaml lists (none by default: a missing or blank PUBLIC_PREFIXES
// serves nothing publicly)
const DEFAULT_PUBLIC_PREFIXES = [];

export function parseCsv(raw, fallback) {
  if (raw === undefined || raw === null || !String(raw).trim()) return fallback;
  return String(raw)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** RFC 3986 percent-encoding, as the page writes its own links (src/assetSigningCore.ts encodeAssetPath). */
export function encodeRfc3986(str) {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

export function encodeGcsPath(objectPath) {
  return objectPath.split("/").map(encodeRfc3986).join("/");
}

/**
 * The client's `?v=` (a content hash of the file's directory, src/assetVersions.ts), or "" if absent or
 * malformed. A new version gets a fresh signature (v is signed into the link): a URL the browser has never
 * cached, instead of the previous upload's bytes, which a versioned link keeps for up to 6 days (and R2's
 * domain, which caches path + v, for up to 7).
 */
export function parseVersion(rawUrl) {
  const qIdx = rawUrl.indexOf("?");
  if (qIdx === -1) return "";
  const v = new URLSearchParams(rawUrl.slice(qIdx + 1)).get("v") || "";
  return /^[A-Za-z0-9_-]{1,32}$/.test(v) ? v : "";
}

/**
 * Constant-time comparison of a provided dev key against the configured secret.
 */
export function verifyDevKey(provided, expected) {
  const exp = String(expected || "").trim();
  const prov = String(provided || "").trim();
  if (!exp || !prov) return false;
  const a = createHash("sha256").update(prov, "utf8").digest();
  const b = createHash("sha256").update(exp, "utf8").digest();
  return timingSafeEqual(a, b);
}

/**
 * Strip optional `/_k/<devKey>/` prefix from pathname before validating the GCS object path.
 */
export function extractAuthAndPathname(pathname) {
  if (pathname && pathname.startsWith("/_k/")) {
    const rest = pathname.slice("/_k/".length);
    const slash = rest.indexOf("/");
    if (slash <= 0) {
      return { providedKey: null, cleanPathname: "" };
    }
    try {
      const providedKey = decodeURIComponent(rest.slice(0, slash));
      return { providedKey, cleanPathname: rest.slice(slash) };
    } catch {
      return { providedKey: null, cleanPathname: "" };
    }
  }
  return { providedKey: null, cleanPathname: pathname };
}

/**
 * Validate and normalize the URL pathname into a safe bucket-relative object key.
 * Returns `{ ok: true, key, protected: boolean }` or `{ ok: false, status, reason }`.
 */
export function validateObjectPath(
  pathname,
  allowedPrefixes = DEFAULT_PREFIXES,
  protectedPrefixes = DEFAULT_PROTECTED_PREFIXES
) {
  if (!pathname || pathname === "/") {
    return { ok: false, status: 404, reason: "empty path" };
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return { ok: false, status: 400, reason: "malformed URI encoding" };
  }
  if (decoded.includes("\0") || decoded.includes("\\")) {
    return { ok: false, status: 400, reason: "invalid path character" };
  }
  const key = decoded.replace(/^\/+/, "");
  if (!key || key.endsWith("/") || key.includes("//")) {
    return { ok: false, status: 400, reason: "invalid object key" };
  }
  const segments = key.split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) {
    return { ok: false, status: 400, reason: "path traversal rejected" };
  }
  if (protectedPrefixes.some((prefix) => key.startsWith(prefix))) {
    return { ok: true, key, protected: true };
  }
  if (allowedPrefixes.some((prefix) => key.startsWith(prefix))) {
    return { ok: true, key, protected: false };
  }
  return { ok: false, status: 403, reason: "prefix not allowed" };
}

function extractHostname(headerVal) {
  if (!headerVal || headerVal === "null") return null;
  try {
    return new URL(headerVal).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Enforce that browser requests originate from an allowed host via Origin or Referer (loadReport.mjs hostMatcher: "*"
 * entries match a suffix).
 */
export function checkRequestOrigin(headers, allowedHosts = DEFAULT_HOSTS) {
  const allowed = hostMatcher(allowedHosts);
  const origin = headers.origin;
  if (origin) return allowed(extractHostname(origin));
  const referer = headers.referer;
  if (referer) return allowed(extractHostname(referer));
  return false;
}

/**
 * Links to the R2 bucket's public custom domain (#753): nothing to sign, the object path encoded as the page encodes
 * its own (so a page's own link and this redirect are one URL), `v` kept. The domain caches a URL without `v` for an
 * hour only (its Cache Rules, docs/asset-server.md), so unversioned requests go there too. Throws on a missing or
 * malformed R2_BASE_URL, so a bad deploy fails to start.
 */
export function createR2Linker({ baseUrl = process.env.R2_BASE_URL } = {}) {
  const base = String(baseUrl || "").replace(/\/+$/, "");
  if (!/^https:\/\/[^/?#]+$/.test(base)) throw new Error("R2_BASE_URL must be an origin like https://host");
  const signUrl = async function signUrl({ objectKey, extraQuery = [] }) {
    const query = extraQuery.map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`).join("&");
    return `${base}/${encodeGcsPath(objectKey)}${query ? `?${query}` : ""}`;
  };
  // the "signature" GET /sign-prefixes hands out per prefix: none (src/assetSigningCore.ts parseSignatures)
  signUrl.prefixes = { base, sign: () => "" };
  return signUrl;
}

/**
 * The prefixes GET /sign-prefixes signs: the allowed ones that end with "/" (a prefix is matched as text, so "3d"
 * would also open "3dx/"), and none that overlaps a protected (dev-key) prefix, which must keep going through the key
 * check here.
 */
export function signablePrefixes(allowedPrefixes, protectedPrefixes) {
  return allowedPrefixes.filter(
    (a) => a.endsWith("/") && a.length > 1 && !protectedPrefixes.some((p) => p.startsWith(a) || a.startsWith(p))
  );
}

/** The epoch-aligned window a versioned link belongs to (its signing date is `start`). */
export function stableWindow(nowMs, windowSec = STABLE_WINDOW_SEC) {
  const w = windowSec * 1000;
  const start = Math.floor(nowMs / w) * w;
  return { start, end: start + w };
}

export const SIGN_PREFIXES_PATH = "/sign-prefixes";
/** PREFIX_SIGNING's off switch, however it's written in a hurry: off, false, 0, no (any case) */
export const prefixSigningOff = (raw) => /^(off|false|0|no)$/i.test(String(raw ?? "").trim());
const PREFIX_ANSWER_MAX_AGE_SEC = 3600;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range, Content-Type",
  "Access-Control-Max-Age": "3600",
  // lets the page's Resource Timing see this hop of a redirect (load reports, src/loadReport.ts); the file's
  // sizes also need the host it redirects to to send it (R2's domain does, a Transform Rule)
  "Timing-Allow-Origin": "*",
};

export function createSignerHandler({
  allowedPrefixes = parseCsv(process.env.ALLOWED_PREFIXES, DEFAULT_PREFIXES),
  protectedPrefixes = parseCsv(process.env.PROTECTED_PREFIXES, DEFAULT_PROTECTED_PREFIXES),
  devAccessKey = process.env.DEV_ACCESS_KEY || "",
  allowedHosts = parseCsv(process.env.ALLOWED_HOSTS, DEFAULT_HOSTS),
  publicPrefixes = parseCsv(process.env.PUBLIC_PREFIXES, DEFAULT_PUBLIC_PREFIXES),
  signUrl = createR2Linker(),
  cacheTtlMs = CACHE_TTL_MS,
  browserMaxAgeSec = BROWSER_MAX_AGE_SEC,
  stableWindowSec = STABLE_WINDOW_SEC,
  clock = () => Date.now(),
  // the load, read, viewer, gacha and stage reports share one cap: 120 logged a minute per instance between them
  reportLimit = createReportLimit(120, clock),
  reportOpts = {
    allowedHosts,
    ignoredHosts: parseCsv(process.env.LOAD_REPORT_IGNORED_HOSTS, ["localhost", "127.0.0.1"]),
    clock,
    allow: reportLimit,
    cors: CORS_HEADERS,
  },
  loadReport = createLoadReportHandler(reportOpts),
  readReport = createReadReportHandler(reportOpts),
  viewerReport = createViewerReportHandler(reportOpts),
  gachaReport = createGachaReportHandler(reportOpts),
  stageReport = createStageReportHandler(reportOpts),
  // POST /karaoke-fix (karaokeFix.mjs): a handler, or null where no fixes store is configured (answered 503)
  karaokeFix = null,
  prefixSigning = process.env.PREFIX_SIGNING || "on",
} = {}) {
  const cache = new Map();
  const inflight = new Map();
  // GET /sign-prefixes: the window's answer, the same from every instance for the whole window (dated at its start,
  // like the per-file versioned links), so browsers keep one set of URLs, and the HTTP cache with them, for a window
  // PREFIX_SIGNING=off answers 404, which makes pages drop the signatures they kept within the hour and ask here for
  // each file
  const prefixSigner = prefixSigningOff(prefixSigning) ? null : (signUrl.prefixes ?? null);
  const signable = signablePrefixes(allowedPrefixes, protectedPrefixes);
  let prefixAnswer = null; // { start, end, expiresMs, prefixes, body }
  function prefixSignatures(nowMs) {
    const win = stableWindow(nowMs, stableWindowSec);
    if (prefixAnswer?.start !== win.start) {
      const now = new Date(win.start);
      const prefixes = Object.fromEntries(signable.map((p) => [p, prefixSigner.sign(p, now, STABLE_EXPIRES_SEC)]));
      // expires: unix s, when the signatures stop working (a day past the window's end)
      const body = JSON.stringify({ v: 1, base: prefixSigner.base, expires: win.start / 1000 + STABLE_EXPIRES_SEC, prefixes });
      prefixAnswer = { start: win.start, end: win.end, expiresMs: win.start + STABLE_EXPIRES_SEC * 1000, prefixes, body };
    }
    return prefixAnswer;
  }

  // Per object, the signed links of its last few versions (VERSIONS_PER_OBJECT): clients on two versions
  // don't evict each other, and made-up ?v= values only churn their own object's slot, never other
  // objects' signatures. Resolves to { url, expiresAt, linkExpiresAt } (ms).
  async function getCachedSignedUrl(method, objectKey, version = "") {
    const cacheKey = `${method}:${objectKey}`;
    const nowMs = clock();
    const slot = cache.get(cacheKey);
    const hit = slot?.get(version);
    if (hit && nowMs < hit.expiresAt) return hit;

    const win = version ? stableWindow(nowMs, stableWindowSec) : null;
    const flightKey = `${cacheKey}:${version}:${win ? win.start : ""}`;
    let pending = inflight.get(flightKey);
    if (!pending) {
      const request = win
        ? { objectKey, method, now: new Date(win.start), expiresSec: STABLE_EXPIRES_SEC, extraQuery: [["v", version]] }
        : { objectKey, method };
      pending = signUrl(request)
        .then((url) => {
          const signedAt = clock();
          const linkExpiresAt = win ? win.start + STABLE_EXPIRES_SEC * 1000 : signedAt + SIGN_EXPIRES_SEC * 1000;
          // reused until the window ends (or 45 min), and never within an hour of the link's expiry
          const expiresAt = Math.min(win ? win.end : signedAt + cacheTtlMs, linkExpiresAt - 3600_000);
          const entry = { url, expiresAt, linkExpiresAt };
          let s = cache.get(cacheKey);
          if (!s) {
            if (cache.size >= MAX_CACHE_ENTRIES) {
              const oldestKey = cache.keys().next().value;
              if (oldestKey !== undefined) cache.delete(oldestKey);
            }
            s = new Map();
            cache.set(cacheKey, s);
          }
          s.delete(version);
          s.set(version, entry);
          while (s.size > VERSIONS_PER_OBJECT) s.delete(s.keys().next().value);
          return entry;
        })
        .finally(() => {
          inflight.delete(flightKey);
        });
      inflight.set(flightKey, pending);
    }
    return pending;
  }

  return async function handler(req, res) {
    const rawUrl = req.url || "/";
    const qIdx = rawUrl.indexOf("?");
    const rawPathname = qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);

    if (rawPathname === "/healthz") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end('{"ok":true}');
      return;
    }

    if (rawPathname === LOAD_REPORT_PATH && req.method === "POST") return loadReport(req, res);
    if (rawPathname === READ_REPORT_PATH && req.method === "POST") return readReport(req, res);
    if (rawPathname === VIEWER_REPORT_PATH && req.method === "POST") return viewerReport(req, res);
    if (rawPathname === KARAOKE_FIX_PATH && req.method === "POST") {
      if (karaokeFix) return karaokeFix(req, res);
      res.writeHead(503, { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" });
      res.end('{"error":"fixes aren\'t being taken right now"}');
      return;
    }
    if (rawPathname === GACHA_REPORT_PATH && req.method === "POST") return gachaReport(req, res);
    if (rawPathname === STAGE_REPORT_PATH && req.method === "POST") return stageReport(req, res);

    if (rawPathname === SIGN_PREFIXES_PATH && (req.method === "GET" || req.method === "HEAD")) {
      if (!checkRequestOrigin(req.headers, allowedHosts)) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Forbidden: origin not allowed");
        return;
      }
      if (!prefixSigner) {
        // PREFIX_SIGNING=off: pages drop what they kept and ask here for each file
        res.writeHead(404, { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end('{"error":"prefix signatures are off"}');
        return;
      }
      const nowMs = clock();
      const answer = prefixSignatures(nowMs);
      // pages ask on every load (src/assetSigning.ts): an hour at most, so PREFIX_SIGNING=off reaches them within it,
      // and never past the window's end (the next window's signatures)
      const maxAge = Math.max(0, Math.min(PREFIX_ANSWER_MAX_AGE_SEC, Math.floor((answer.end - nowMs) / 1000)));
      res.writeHead(200, { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": `private, max-age=${maxAge}` });
      res.end(req.method === "HEAD" ? "" : answer.body);
      return;
    }

    if (req.method === "OPTIONS") {
      if (!checkRequestOrigin(req.headers, allowedHosts)) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Forbidden");
        return;
      }
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { ...CORS_HEADERS, Allow: "GET, HEAD, OPTIONS" });
      res.end();
      return;
    }

    const { providedKey, cleanPathname } = extractAuthAndPathname(rawPathname);
    const validated = validateObjectPath(cleanPathname, allowedPrefixes, protectedPrefixes);
    const isPublic = validated.ok && !validated.protected && publicPrefixes.some((prefix) => validated.key.startsWith(prefix));
    if (!isPublic && !checkRequestOrigin(req.headers, allowedHosts)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden: origin not allowed");
      return;
    }
    if (!validated.ok) {
      res.writeHead(validated.status, {
        ...CORS_HEADERS,
        "Content-Type": "text/plain; charset=utf-8",
      });
      res.end(validated.reason);
      return;
    }

    if (validated.protected && !verifyDevKey(providedKey, devAccessKey)) {
      res.writeHead(403, {
        ...CORS_HEADERS,
        "Content-Type": "text/plain; charset=utf-8",
      });
      res.end("Forbidden: dev key required");
      return;
    }

    const version = parseVersion(rawUrl);
    // a versioned file under a signed prefix: the redirect goes to the very link a page with the prefix signatures
    // builds itself (src/assetSigningCore.ts toDirect, the same path encoding), so the browser's HTTP cache holds one
    // copy whichever way the page asked
    const prefix = version && prefixSigner && !validated.protected ? signable.find((p) => validated.key.startsWith(p)) : undefined;
    if (prefix) {
      const nowMs = clock();
      const answer = prefixSignatures(nowMs);
      const sig = answer.prefixes[prefix];
      res.writeHead(302, {
        ...CORS_HEADERS,
        Location: `${prefixSigner.base}/${encodeGcsPath(validated.key)}?v=${version}${sig ? `&${sig}` : ""}`,
        "Cache-Control": `private, max-age=${Math.max(0, Math.min(STABLE_REDIRECT_MAX_AGE_SEC, Math.floor((answer.expiresMs - nowMs) / 1000) - 3600))}`,
      });
      res.end();
      return;
    }

    try {
      const signed = await getCachedSignedUrl(req.method, validated.key, version);
      const maxAge = version
        ? Math.max(0, Math.min(STABLE_REDIRECT_MAX_AGE_SEC, Math.floor((signed.linkExpiresAt - clock()) / 1000) - 3600))
        : browserMaxAgeSec;
      res.writeHead(302, {
        ...CORS_HEADERS,
        Location: signed.url,
        "Cache-Control": `private, max-age=${maxAge}`,
      });
      res.end();
    } catch (err) {
      console.error("[asset-signer] failed to sign:", validated.key, err?.message || err);
      res.writeHead(502, {
        ...CORS_HEADERS,
        "Content-Type": "text/plain; charset=utf-8",
      });
      res.end("Signing unavailable");
    }
  };
}

/**
 * A JSON file from R2's public domain, or null if it isn't there. The zone's WAF blocks user agents without `Mozilla/`
 * (docs/asset-server.md, "Cloudflare R2"); fetch decodes the stored gzip. Cloudflare keeps an unversioned URL an hour, so
 * the URL carries the current 10 minutes (`?fresh=`): a re-uploaded karaoke.json is read within 10 minutes, as
 * createLiveLines promises, not an hour.
 */
export function createR2Json({ baseUrl = process.env.R2_BASE_URL, fetchImpl = globalThis.fetch, clock = () => Date.now() } = {}) {
  const base = String(baseUrl || "").replace(/\/+$/, "");
  return async function getJson(path) {
    const fresh = Math.floor(clock() / 600_000);
    const res = await fetchImpl(`${base}/${encodeGcsPath(path)}?fresh=${fresh}`, { headers: { "User-Agent": "Mozilla/5.0 (compatible; hasu-asset-signer)" } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
    return res.json();
  };
}

/**
 * The karaoke fix route's handler: the live's lines from R2, reports into FIXES_BUCKET. Local runs can use folders
 * instead (never in the image): KARAOKE_LOCAL_ASSETS (a public/assets) and FIXES_LOCAL_DIR.
 */
async function karaokeFixFromEnv(allowedHosts, env = process.env) {
  const local = env.NODE_ENV !== "production";
  const getAccessToken = createMetadataAuth();
  const dirStorage = async (dir) => (await import("../shared/dirStorage.mjs")).createDirStorage(dir);
  const fromDir = local && env.KARAOKE_LOCAL_ASSETS ? await dirStorage(env.KARAOKE_LOCAL_ASSETS) : null;
  const getAsset = fromDir ? async (path) => (await fromDir.getJson(path))?.data ?? null : createR2Json({ baseUrl: env.R2_BASE_URL });
  const fixes = local && env.FIXES_LOCAL_DIR ? await dirStorage(env.FIXES_LOCAL_DIR)
    : env.FIXES_BUCKET ? createStorage({ bucket: env.FIXES_BUCKET, getAccessToken }) : null;
  if (!fixes) return null;
  return createKaraokeFixHandler({
    allowedHosts,
    // a local signer writing to a local folder takes local pages' fixes; the real one doesn't (karaokeFix.mjs)
    ignoredHosts: local && env.FIXES_LOCAL_DIR ? [] : ["localhost", "127.0.0.1"],
    liveLines: createLiveLines(getAsset),
    store: createFixStore(fixes),
    cors: CORS_HEADERS,
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  // a dev key only gates this redirect: the file it points to is public on R2's domain (#755), so don't pretend
  if (parseCsv(process.env.PROTECTED_PREFIXES, DEFAULT_PROTECTED_PREFIXES).length) {
    throw new Error("PROTECTED_PREFIXES can't protect files on R2's public domain: serve them from somewhere private first");
  }
  const signUrl = createR2Linker();
  const allowedHosts = parseCsv(process.env.ALLOWED_HOSTS, DEFAULT_HOSTS);
  const karaokeFix = await karaokeFixFromEnv(allowedHosts);
  const server = http.createServer(createSignerHandler({ signUrl, allowedHosts, karaokeFix }));
  server.listen(PORT, () => {
    console.log(`[asset-signer] listening on :${PORT} for ${signUrl.prefixes.base}`);
  });
}

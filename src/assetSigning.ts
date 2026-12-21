/**
 * Cloud CDN URL-prefix signatures (docs/asset-server.md, "Prefix signatures"). The signer's `GET /sign-prefixes` hands
 * out, for each top-level folder it serves (`3d/`, `live/`, ...), one signature valid for every file under it; with it
 * the page builds a file's CDN link itself (`<cdn>/<path>?v=<version>&URLPrefix=…&Expires=…&KeyName=…&Signature=…`)
 * instead of asking the signer for each file and following its redirect. That was a round trip to us-central1 per file
 * on a first visit (a 10-pull: about 80).
 *
 * The answer is the same for the signer's whole 6-day window (dated at its start, like the per-file links), so the
 * links, and the browser's HTTP cache under them, stay the same for the window. Each page load asks for it in the
 * background (the signer lets the browser cache the answer an hour) and keeps it in localStorage for the next one; a
 * page builds its links on the set kept when it loaded and never switches while open, so a first visit goes through
 * the signer, and the next window's set (asked for once the window has ended: the old one still has a day) starts with
 * the next page load. A 404 (gcs mode, or PREFIX_SIGNING=off: the rollback) forgets the kept set. A direct fetch the CDN
 * refuses (403) is retried through the signer, the page's later fetches go that way too, and the set isn't kept. A
 * page never starts on a set with less than MIN_LEFT_MS to go.
 *
 * Only versioned paths (`?v=`) use it: the CDN caches path + v for 7 days, and nothing would bust that for an
 * unversioned file. And `live/<id>/index.json` stays on the signer: its request log is how the admin site and the
 * hasu_live_opens metric count viewer loads (docs/monitoring.md).
 *
 * `canonicalUrl` maps a direct link back to the signer URL it stands for: the site's own copies (assetCache.ts) are
 * keyed by that, so a new window's signatures don't miss them, and relative URLs resolved against a direct link (a
 * GLB's textures) come back through assetUrl to be signed.
 */

import { parseSignatures, toCanonical, toDirect, usable, type Signatures } from "./assetSigningCore";

const BASE = String(import.meta.env.VITE_ASSET_BASE_URL ?? "").replace(/\/+$/, "");
const STORE_KEY = "hasu-asset-sigs-v1";

/**
 * The signatures this page builds its links on, fixed when the page loads: a link the page made must stay the link it
 * gets again (an <audio> re-rendered with a new src reloads; in-memory caches are keyed by URL), so a set that comes in
 * while the page is open (a first visit's, the next window's) is kept for the next page load, not used now.
 */
let pageSigs: Signatures | null = null;
/** the CDN origin of the last signatures seen, even expired ones (canonicalUrl maps links built on them back) */
let cdnOrigin: string | null = null;
try {
  const stored = parseSignatures(JSON.parse(localStorage.getItem(STORE_KEY) ?? "null"));
  cdnOrigin = stored?.base ?? null;
  if (usable(stored, Date.now())) pageSigs = stored;
} catch {
  // storage blocked or garbled: asked for below
}
/** the CDN refused one of this page's direct links: its fetches go through the signer from here on */
let refused = false;
/** a set the CDN refused (by its signatures): never stored again, should the signer's cached answer still hold it */
const refusedSignatures = new Set<string>();

function forgetStored(): void {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    // storage blocked
  }
}

/**
 * The CDN refused a direct link (a revoked key, a clock far off): this page's fetches go through the signer, and the set
 * isn't kept for the next page load. Links already handed to <img>/<audio> stay as they are until then.
 */
export function directLinkRefused(): void {
  refused = true;
  for (const q of Object.values(pageSigs?.prefixes ?? {})) refusedSignatures.add(q);
  forgetStored();
}

let asking: Promise<void> | null = null;
/** Ask the signer for the window's signatures, for the next page load (once a page). */
function refresh(): void {
  if (!BASE || asking) return;
  asking = fetch(`${BASE}/sign-prefixes`, { credentials: "omit" })
    .then((res) => {
      if (res.status === 404) forgetStored(); // signatures turned off: the next page load goes through the signer
      return res.ok ? res.json() : null;
    })
    .then((json) => {
      const next = parseSignatures(json);
      if (!usable(next, Date.now()) || Object.values(next.prefixes).some((q) => refusedSignatures.has(q))) return;
      cdnOrigin = next.base;
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(next));
      } catch {
        // storage full or blocked: the next page load goes through the signer
      }
    })
    .catch(() => {
      // offline or the signer down: the next page load uses what's kept, if it's still good
    });
}

/** Start getting the signatures (remoteAssets.installRemoteAssets). */
export function startAssetSigning(): void {
  refresh();
}

/** A versioned signer URL (`<signer>/<path>?v=…`) as a direct, prefix-signed CDN link, when this page has a signature for it. */
export function directUrl(url: string): string {
  return toDirect(url, BASE, pageSigs, Date.now());
}

/** directUrl for the page's own fetches: through the signer once the CDN has refused one (directLinkRefused). */
export function directFetchUrl(url: string): string {
  return refused ? url : directUrl(url);
}

/** A link to the CDN (signed by directUrl or not: a texture resolved against a GLB's link) as the signer URL it stands for. */
export function canonicalUrl(url: string): string {
  return toCanonical(url, BASE, cdnOrigin);
}

/** The CDN origin direct links go to, or null before any signatures (the load reports size its files too). */
export function assetCdnOrigin(): string | null {
  return cdnOrigin;
}

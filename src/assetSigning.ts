/**
 * Cloud CDN URL-prefix signatures (docs/asset-server.md, "Prefix signatures"). The signer's `GET /sign-prefixes` hands
 * out, for each top-level folder it serves (`3d/`, `live/`, ...), one signature valid for every file under it; with it
 * the page builds a file's CDN link itself (`<cdn>/<path>?v=<version>&URLPrefix=…&Expires=…&KeyName=…&Signature=…`)
 * instead of asking the signer for each file and following its redirect. That was a round trip to us-central1 per file
 * on a first visit (a 10-pull: about 80).
 *
 * The answer is the same for the signer's whole 6-day window (dated at its start, like the per-file links), so the
 * links, and the browser's HTTP cache under them, stay the same for the window. It's kept in localStorage and used at
 * once on the next visit; each page load asks again in the background (the signer lets the browser cache the answer an
 * hour), which brings the next window's signatures after a window ends (they still have a day then), and a 404 (the
 * signer in gcs mode, or PREFIX_SIGNING=off: the rollback) drops the kept ones. A direct fetch the CDN refuses (403)
 * drops them too and goes through the signer. A link is never built on signatures with less than MIN_LEFT_MS to go.
 * Until the answer is in (a first visit's first files) or without one, links go through the signer as before.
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

let sigs: Signatures | null = null;
/** the CDN origin of the last signatures seen, even expired ones (canonicalUrl maps links built on them back) */
let cdnOrigin: string | null = null;
try {
  sigs = parseSignatures(JSON.parse(localStorage.getItem(STORE_KEY) ?? "null"));
  cdnOrigin = sigs?.base ?? null;
  if (!usable(sigs, Date.now())) sigs = null;
} catch {
  // storage blocked or garbled: asked for below
}

/** Forget the signatures (the signer has none to give, or the CDN refused one): links go through the signer. */
export function dropSignatures(): void {
  sigs = null;
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    // storage blocked
  }
}

let asking: Promise<void> | null = null;
let askedAt = 0;
/** Ask the signer for the window's signatures (once a minute at most). */
function refresh(): void {
  const now = Date.now();
  if (!BASE || asking || now - askedAt < 60_000) return;
  askedAt = now;
  asking = fetch(`${BASE}/sign-prefixes`, { credentials: "omit" })
    .then((res) => {
      if (res.status === 404) dropSignatures(); // signatures turned off
      return res.ok ? res.json() : null;
    })
    .then((json) => {
      const next = parseSignatures(json);
      if (!usable(next, Date.now())) return;
      sigs = next;
      cdnOrigin = next.base;
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(next));
      } catch {
        // storage full or blocked: kept for this page
      }
    })
    .catch(() => {
      // offline or the signer down: links keep going through the signer
    })
    .finally(() => {
      asking = null;
    });
}

/** Start getting the signatures (remoteAssets.installRemoteAssets). */
export function startAssetSigning(): void {
  refresh();
}

/** A versioned signer URL (`<signer>/<path>?v=…`) as a direct, prefix-signed CDN link, when there's a signature for it. */
export function directUrl(url: string): string {
  if (sigs && Date.now() >= sigs.renew * 1000) refresh();
  return toDirect(url, BASE, sigs, Date.now());
}

/** A link to the CDN (signed by directUrl or not: a texture resolved against a GLB's link) as the signer URL it stands for. */
export function canonicalUrl(url: string): string {
  return toCanonical(url, BASE, cdnOrigin);
}

/** The CDN origin direct links go to, or null before any signatures (the load reports size its files too). */
export function assetCdnOrigin(): string | null {
  return cdnOrigin;
}

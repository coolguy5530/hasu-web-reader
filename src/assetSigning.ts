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
 * In the signer's r2 mode (#753) the answer names R2's public domain with an empty query per prefix: the same links,
 * with nothing signed on them.
 *
 * With VITE_ASSET_DIRECT_URL (R2's public domain; the site's and the beta's builds since 2027-01-01) none of that is
 * needed: every file goes straight there from the page's first request, versioned or not (toPublicDirect), and the
 * signer sees only live opens, the reports and pages built before. Until then 93% of its 16M requests a month were these
 * redirects, from first visits, new windows and private tabs that had no kept answer yet.
 *
 * `canonicalUrl` maps a direct link back to the signer URL it stands for: the site's own copies (assetCache.ts) are
 * keyed by that, so a new window's signatures don't miss them, and relative URLs resolved against a direct link (a
 * GLB's textures) come back through assetUrl to be signed.
 */

import { isPublic, parseSignatures, toCanonical, toDirect, toPublicDirect, usable, type Signatures } from "./assetSigningCore";

const BASE = String(import.meta.env.VITE_ASSET_BASE_URL ?? "").replace(/\/+$/, "");
/** the public origin the files are on (R2's domain): set, pages link it directly and skip the signatures below */
const DIRECT = String(import.meta.env.VITE_ASSET_DIRECT_URL ?? "").replace(/\/+$/, "");
const STORE_KEY = "hasu-asset-sigs-v1";

/**
 * The signatures this page builds its links on, fixed when the page loads: a link the page made must stay the link it
 * gets again (an <audio> re-rendered with a new src reloads; in-memory caches are keyed by URL), so a set that comes in
 * while the page is open (a first visit's, the next window's) is kept for the next page load, not used now. Whether a
 * set is usable is decided then too, once.
 */
let pageSigs: Signatures | null = null;
/** the CDN origin of the last signatures seen, even expired ones (canonicalUrl maps links built on them back) */
let cdnOrigin: string | null = null;
/** signatures the CDN refused (a revoked key), by their query, kept until they'd have expired: never used or stored again */
const REFUSED_KEY = "hasu-asset-sigs-refused-v1";
let refusedSignatures: Record<string, number> = {};
const isRefused = (s: Signatures) => Object.values(s.prefixes).some((q) => q in refusedSignatures);
try {
  const now = Date.now();
  refusedSignatures = Object.fromEntries(
    Object.entries(JSON.parse(localStorage.getItem(REFUSED_KEY) ?? "{}") as Record<string, number>).filter(([, exp]) => exp * 1000 > now)
  );
  const stored = parseSignatures(JSON.parse(localStorage.getItem(STORE_KEY) ?? "null"));
  cdnOrigin = stored?.base ?? null;
  if (usable(stored, now) && !isRefused(stored)) pageSigs = stored;
} catch {
  // storage blocked or garbled: asked for below
}
/** the CDN refused one of this page's direct links: its new links and fetches go through the signer from here on */
let refused = false;

function forgetStored(): void {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    // storage blocked
  }
}

/**
 * The CDN refused a direct link (a revoked key, a clock far off): the page's new links and fetches go through the
 * signer, and the set is never used or stored again. Links already in <img>/<audio> stay as they are until reloaded.
 * A public origin's set (r2 mode) has nothing to revoke, and the signer would only send the page back to it: ignored.
 */
export function directLinkRefused(): void {
  if (DIRECT || refused || (pageSigs && isPublic(pageSigs))) return;
  refused = true;
  for (const q of Object.values(pageSigs?.prefixes ?? {})) refusedSignatures[q] = pageSigs!.expires;
  forgetStored();
  try {
    localStorage.setItem(REFUSED_KEY, JSON.stringify(refusedSignatures));
  } catch {
    // storage blocked: this page still remembers
  }
}

let asked = false;
/** Ask the signer for the window's signatures, for the next page load (once a page; remoteAssets.installRemoteAssets). */
export function startAssetSigning(): void {
  if (!BASE || DIRECT || asked) return;
  asked = true;
  // past a refusal, skip the browser's cached answer: it may hold the refused set
  fetch(`${BASE}/sign-prefixes`, { credentials: "omit", cache: Object.keys(refusedSignatures).length ? "no-cache" : "default" })
    .then((res) => {
      if (res.status === 404) forgetStored(); // signatures turned off: the next page load goes through the signer
      return res.ok ? res.json() : null;
    })
    .then((json) => {
      const next = parseSignatures(json);
      if (!usable(next, Date.now()) || isRefused(next)) return;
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

/** Whether the page links a public origin directly (VITE_ASSET_DIRECT_URL): no refusals, no fallback to the signer. */
export const publicDirect = (): boolean => !!DIRECT;

/** A signer URL as its direct link: on the public origin for every file (VITE_ASSET_DIRECT_URL), else a versioned one as a
 * prefix-signed link when this page has a signature for it (the old Cloud CDN, or R2 from the signer's /sign-prefixes). */
export function directUrl(url: string): string {
  if (DIRECT) return toPublicDirect(url, BASE, DIRECT);
  return refused ? url : toDirect(url, BASE, pageSigs);
}

/** A link to the CDN (signed by directUrl or not: a texture resolved against a GLB's link) as the signer URL it stands for. */
export function canonicalUrl(url: string): string {
  return toCanonical(url, BASE, [DIRECT, pageSigs?.base, cdnOrigin]);
}

/** The CDN origin direct links go to, or null before any signatures (the load reports size its files too). */
export function assetCdnOrigin(): string | null {
  return DIRECT || pageSigs?.base || cdnOrigin;
}

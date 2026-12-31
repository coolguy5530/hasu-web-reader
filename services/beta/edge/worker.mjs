// hasu-beta at Cloudflare's edge (#912; docs/beta.md, "At the edge"): beta.hasu-archive.com. A tester's browser (a valid
// hasu_beta session cookie, signed by Cloud Run's hasu-beta with the same SESSION_SECRET) gets the built beta straight
// from this Worker's static assets, near them and with no cold start. Everything else goes on to Cloud Run unchanged:
// ?invite= (which sets the cookie, on this host), the signed-out page with its link previews, /api/* (feedback, crash
// reports, /api/me), robots.txt. So the invite logging, the feedback caps and the GitHub issues stay in one place.
//
// Taking a tester off still ends their access within a minute or so (at most about three): the tester ids come from
// Cloud Run (/api/edge/testers) and are kept 60 s. A valid cookie is never sent on to Cloud Run for a file: the bucket
// holds a build of its own (deploy-site.sh), whose hashed names differ from this one's (vite.config.ts __BUILD_ID__ is
// the build's time), so a page from here would get 404s for its scripts there. So while Cloud Run can't give the ids
// (over 10 minutes), an unexpired cookie gets the build; its /api/* calls still go to Cloud Run. Without SESSION_SECRET
// everything goes to Cloud Run (the bucket's build throughout).
import { PUBLIC_FILE, cacheControlFor } from "../siteRules.mjs";

export const BETA_COOKIE = "hasu_beta";
/**
 * The tester ids count as current for a minute; up to TESTERS_REFRESH_MS a request still uses them while new ones are
 * fetched behind it (no wait for a cold Cloud Run); after that it waits for them. A list up to TESTERS_STALE_MS old is
 * used only when Cloud Run can't give one, and a failed fetch isn't tried again for TESTERS_RETRY_MS.
 */
export const TESTERS_FRESH_MS = 60_000;
export const TESTERS_REFRESH_MS = 3 * 60_000;
export const TESTERS_STALE_MS = 10 * 60_000;
export const TESTERS_RETRY_MS = 10_000;
/** The edge key's message: Cloud Run checks HMAC-SHA256(SESSION_SECRET, this) on /api/edge/testers (server.mjs). */
export const EDGE_KEY_MESSAGE = "hasu-beta-edge-testers";
const COMMON = { "X-Robots-Tag": "noindex, nofollow" };

const enc = new TextEncoder();
const b64urlToBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const bytesToB64url = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// the secret is the same for an isolate's life: import its key once
const keys = new Map();
function hmacKey(secret) {
  if (!keys.has(secret)) keys.set(secret, crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]));
  return keys.get(secret);
}

/** The key Cloud Run asks for on /api/edge/testers: base64url HMAC-SHA256(secret, EDGE_KEY_MESSAGE). */
export async function edgeKey(secret) {
  return bytesToB64url(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(EDGE_KEY_MESSAGE)));
}

/** The cookie's tester id if it's Cloud Run's (auth.mjs signSession) and unexpired; else null. */
export async function sessionId(value, secret, now = Date.now()) {
  const [body, mac] = String(value || "").split(".");
  if (!body || !mac || !secret) return null;
  try {
    if (!(await crypto.subtle.verify("HMAC", await hmacKey(secret), b64urlToBytes(mac), enc.encode(body)))) return null;
    const s = JSON.parse(new TextDecoder().decode(b64urlToBytes(body)));
    return s.exp > now / 1000 && typeof s.email === "string" ? s.email : null;
  } catch {
    return null;
  }
}

/** A cookie's value; the last one of that name, as auth.mjs parseCookies reads it on Cloud Run. */
export function cookie(header, name) {
  let value = null;
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        value = decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        value = null;
      }
    }
  }
  return value;
}

/** The requests the edge serves itself from the build; the rest go on to Cloud Run. */
export function servedHere(request, url) {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  if (url.searchParams.has("invite")) return false;
  const p = url.pathname;
  return !(p.startsWith("/api/") || p.startsWith("/_beta/") || p === "/robots.txt");
}

/** The tester ids, from memory or the colo's cache, fetched from Cloud Run when they're over a minute old. */
export function createTesterIds({ fetchIds, cache = null, clock = () => Date.now() }) {
  let memo = null; // { at, ids: Set }
  let inflight = null;
  let failedAt = -Infinity;
  const KEY = "https://hasu-beta-edge.invalid/testers";
  /** New ids, or null when the fetch failed (not tried again for TESTERS_RETRY_MS). */
  function refresh() {
    if (clock() - failedAt < TESTERS_RETRY_MS) return Promise.resolve(null);
    inflight ??= fetchIds()
      .then((ids) => {
        memo = { at: clock(), ids: new Set(ids) };
        // the colo's copy, for this colo's other isolates: losing it loses nothing here
        cache?.put(KEY, new Response(JSON.stringify({ at: memo.at, ids }), { headers: { "Cache-Control": "max-age=3600" } })).catch(() => {});
        return memo.ids;
      })
      .catch(() => ((failedAt = clock()), null))
      .finally(() => (inflight = null));
    return inflight;
  }
  /** The ids, or null if no list young enough can be had (the caller sends the request on to Cloud Run). */
  return async function testerIds(waitUntil = () => {}) {
    if (!memo && cache) {
      const hit = await cache.match(KEY).catch(() => null);
      const got = hit && (await hit.json().catch(() => null));
      if (got) memo = { at: got.at, ids: new Set(got.ids) };
    }
    const age = memo ? clock() - memo.at : Infinity;
    if (age < TESTERS_FRESH_MS) return memo.ids;
    if (age < TESTERS_REFRESH_MS) {
      waitUntil(refresh());
      return memo.ids;
    }
    const fresh = await refresh();
    if (fresh) return fresh;
    return age < TESTERS_STALE_MS ? memo.ids : null;
  };
}

/** The request as Cloud Run should see it: same method, headers and body, with this host as the one it was sent to. */
export function toOrigin(request, url, origin) {
  const target = new URL(url.pathname + url.search, origin);
  const headers = new Headers(request.headers);
  // Cloud Run checks a POST's Origin against this (shared/http.mjs selfOrigin) and builds no absolute URLs from it
  headers.set("X-Forwarded-Host", url.host);
  return new Request(target, { method: request.method, headers, body: request.body, redirect: "manual" });
}

export function createHandler({ testerIdsFor = new Map() } = {}) {
  return async function fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = env.BETA_ORIGIN;
    const toCloudRun = () => globalThis.fetch(toOrigin(request, url, origin));
    if (!servedHere(request, url)) return toCloudRun();

    let allowed = PUBLIC_FILE.test(url.pathname);
    if (!allowed && env.SESSION_SECRET) {
      const id = await sessionId(cookie(request.headers.get("Cookie"), BETA_COOKIE), env.SESSION_SECRET);
      if (id) {
        // one list per Worker isolate (the secret's key reaches Cloud Run as the edge key)
        let testerIds = testerIdsFor.get(origin);
        if (!testerIds) {
          testerIds = createTesterIds({
            fetchIds: async () => {
              const res = await globalThis.fetch(new URL("/api/edge/testers", origin), {
                headers: { Authorization: `Bearer ${await edgeKey(env.SESSION_SECRET)}` },
              });
              if (!res.ok) throw new Error(`tester ids: HTTP ${res.status}`);
              return (await res.json()).ids;
            },
            cache: globalThis.caches?.default ?? null,
          });
          testerIdsFor.set(origin, testerIds);
        }
        const ids = await testerIds((p) => ctx.waitUntil(p));
        // no list to go on (Cloud Run down): the signed cookie (see the top)
        allowed = ids ? ids.has(id) : true;
      }
    }
    // signed out (or taken off): Cloud Run's signed-out page, its link previews and its 401s
    if (!allowed) return toCloudRun();

    // a folder is its index.html, as in the bucket (server.mjs siteObject); assets don't guess other names
    const path = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
    const asset = await env.ASSETS.fetch(new Request(new URL(path, url), request));
    if (asset.status === 404) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", ...COMMON } });
    const res = new Response(asset.body, asset);
    res.headers.set("Cache-Control", cacheControlFor(path));
    res.headers.set("X-Content-Type-Options", "nosniff");
    for (const [k, v] of Object.entries(COMMON)) res.headers.set(k, v);
    return res;
  };
}

export default { fetch: createHandler() };

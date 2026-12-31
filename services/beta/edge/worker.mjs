// hasu-beta at Cloudflare's edge (#912; docs/beta.md, "At the edge"): beta.hasu-archive.com. A tester's browser (a valid
// hasu_beta session cookie, signed by Cloud Run's hasu-beta with the same SESSION_SECRET) gets the built beta straight
// from this Worker's static assets, near them and with no cold start. Everything else goes on to Cloud Run unchanged:
// ?invite= (which sets the cookie, on this host), the signed-out page with its link previews, /api/* (feedback, crash
// reports, /api/me), robots.txt. So the invite logging, the feedback caps and the GitHub issues stay in one place.
//
// Taking a tester off still ends their access within about a minute: the tester ids come from Cloud Run
// (/api/edge/testers) and are kept 60 s. If they can't be had, or SESSION_SECRET isn't set, every request goes on to
// Cloud Run, which serves the same build from the bucket (deploy-site.sh), as before the edge.

export const BETA_COOKIE = "hasu_beta";
/** How long the tester ids count as current, and how long a stale list may still be used while a fresh one is fetched. */
export const TESTERS_FRESH_MS = 60_000;
export const TESTERS_STALE_MS = 10 * 60_000;
/** The edge key's message: Cloud Run checks HMAC-SHA256(SESSION_SECRET, this) on /api/edge/testers (server.mjs). */
export const EDGE_KEY_MESSAGE = "hasu-beta-edge-testers";
/** Files a browser fetches without cookies (server.mjs PUBLIC_FILE): served to anyone, as Cloud Run does. */
const PUBLIC_FILE = /^\/[\w.-]+\.(webmanifest|ico|png)$/;
const COMMON = { "X-Robots-Tag": "noindex, nofollow" };

const enc = new TextEncoder();
const b64urlToBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const bytesToB64url = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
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

export function cookie(header, name) {
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Vite's content-hashed files (static/) never change; pages are checked every time; the rest for 5 minutes (server.mjs). */
export function cacheControl(path) {
  if (path.endsWith(".html") || path.endsWith("/")) return "no-cache";
  if (path.startsWith("/static/")) return "private, max-age=31536000, immutable";
  return "private, max-age=300";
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
  const KEY = "https://hasu-beta-edge.invalid/testers";
  function refresh() {
    inflight ??= fetchIds()
      .then(async (ids) => {
        memo = { at: clock(), ids: new Set(ids) };
        await cache?.put(KEY, new Response(JSON.stringify({ at: memo.at, ids }), { headers: { "Cache-Control": "max-age=3600" } }));
        return memo.ids;
      })
      .finally(() => (inflight = null));
    return inflight;
  }
  /** The ids, or null if no list young enough can be had (the caller sends the request on to Cloud Run). */
  return async function testerIds(waitUntil = () => {}) {
    if (!memo && cache) {
      const hit = await cache.match(KEY).catch(() => null);
      if (hit) {
        const { at, ids } = await hit.json();
        memo = { at, ids: new Set(ids) };
      }
    }
    const age = memo ? clock() - memo.at : Infinity;
    if (age < TESTERS_FRESH_MS) return memo.ids;
    if (age < TESTERS_STALE_MS) {
      waitUntil(refresh().catch(() => {}));
      return memo.ids;
    }
    return refresh().catch(() => null);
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
        // no list to go on: Cloud Run decides
        if (!ids) return toCloudRun();
        allowed = ids.has(id);
      }
    }
    // signed out (or taken off): Cloud Run's signed-out page, its link previews and its 401s
    if (!allowed) return toCloudRun();

    // a folder is its index.html, as in the bucket (server.mjs siteObject); assets don't guess other names
    const path = url.pathname.endsWith("/") ? `${url.pathname}index.html` : url.pathname;
    const asset = await env.ASSETS.fetch(new Request(new URL(path, url), request));
    if (asset.status === 404) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", ...COMMON } });
    const res = new Response(asset.body, asset);
    res.headers.set("Cache-Control", cacheControl(path));
    res.headers.set("X-Content-Type-Options", "nosniff");
    for (const [k, v] of Object.entries(COMMON)) res.headers.set(k, v);
    return res;
  };
}

export default { fetch: createHandler() };

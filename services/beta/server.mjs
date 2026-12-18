// hasu-beta: the testers' copy of the site (docs/beta.md, Cloud Run, project hasu-archive). Sign in with Google
// (../shared/auth.mjs), then the email must be an owner's (OWNER_EMAILS) or on the tester list the admin site
// edits (testers.json in the beta bucket). Signed in, every path is a file of the built `beta` branch under site/
// in the bucket; signed out, a page asks to sign in at the same address, so a shared deep link survives it.
// POST /api/feedback stores the in-app feedback button's reports (src/beta/).
import http from "node:http";
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createGoogleKeys, parseAllowlist, parseCookies, readSession, sessionCookie, signSession, verifyGoogleIdToken } from "../shared/auth.mjs";
import { createMetadataAuth, createStorage } from "../shared/gcp.mjs";
import { SITE_PREFIX, createBetaStore } from "../shared/betaStore.mjs";

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), "public");
export const BETA_COOKIE = "hasu_beta";
const TESTERS_TTL_MS = 60_000;
const FEEDBACK_MAX_BODY = 4_000_000; // JSON with a base64 JPEG (the page sends at most 1600 px, about 300 KB)
const SCREENSHOT_MAX_BYTES = 2_500_000;
const PER_TESTER_PER_DAY = 30;
const ALL_PER_DAY = 300;

function log(severity, message, fields = {}) {
  const line = JSON.stringify({ severity, message, ...fields });
  (severity === "ERROR" || severity === "WARNING" ? console.error : console.log)(line);
}

const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v) => (Number.isFinite(v) ? v : null);

/** The page's context for a report, kept to known fields and sizes. */
export function cleanContext(c = {}) {
  return {
    url: str(c.url, 2000),
    ua: str(c.ua, 500),
    viewport: { w: num(c.viewport?.w), h: num(c.viewport?.h), dpr: num(c.viewport?.dpr) },
    net: str(c.net, 20),
    build: str(c.build, 40),
    errors: Array.isArray(c.errors) ? c.errors.slice(-20).map((e) => str(e, 500)) : [],
  };
}

/** A data:image/jpeg;base64 URL -> its bytes, or null if it isn't a JPEG within the size cap. */
export function decodeJpeg(dataUrl) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ""));
  if (!m) return null;
  const buf = Buffer.from(m[1], "base64");
  if (buf.length > SCREENSHOT_MAX_BYTES || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return null;
  return buf;
}

/** The bucket object for a site path, or null for a path that tries to leave site/. */
export function siteObject(path) {
  let p;
  try {
    p = decodeURIComponent(path);
  } catch {
    return null;
  }
  if (!p.startsWith("/") || p.includes("..") || p.includes("\\") || p.includes("\0") || p.includes("//")) return null;
  return SITE_PREFIX + (p.endsWith("/") ? `${p.slice(1)}index.html` : p.slice(1));
}

/** Vite's content-hashed files (its assetsDir, static/) never change; the rest can, at the next deploy-site.sh. */
export function cacheControl(object) {
  if (object.endsWith(".html")) return "no-cache";
  if (object.startsWith(`${SITE_PREFIX}static/`)) return "private, max-age=31536000, immutable";
  return "private, max-age=300";
}

export function createBetaHandler({
  clientId,
  owners,
  sessionSecret,
  getKey,
  storage,
  store,
  devLogin = false,
  clock = () => Date.now(),
}) {
  // owners and testers; re-read every minute, so taking a tester off ends their access within one. A failed read
  // keeps the last list (owners only before the first) and tries again on the next request.
  let allowed = { set: new Set(owners), until: 0 };
  let inflight = null;
  async function allowlist() {
    if (clock() < allowed.until) return allowed.set;
    inflight ??= store
      .testers()
      .then((emails) => (allowed = { set: new Set([...owners, ...emails]), until: clock() + TESTERS_TTL_MS }))
      .catch((e) => log("WARNING", `tester list read failed: ${e.message}`, { event: "beta-error" }))
      .finally(() => (inflight = null));
    await inflight;
    return allowed.set;
  }

  // feedback caps, per UTC day, in memory (one instance: deploy.sh sets --max-instances=1)
  let capDay = "";
  let capCounts = new Map();
  function underCap(email) {
    const day = new Date(clock()).toISOString().slice(0, 10);
    if (day !== capDay) (capDay = day), (capCounts = new Map());
    const all = [...capCounts.values()].reduce((a, b) => a + b, 0);
    return (capCounts.get(email) || 0) < PER_TESTER_PER_DAY && all < ALL_PER_DAY;
  }
  const countReport = (email) => capCounts.set(email, (capCounts.get(email) || 0) + 1);

  function send(res, status, body, headers = {}) {
    const isJson = typeof body !== "string";
    res.writeHead(status, {
      "Content-Type": isJson ? "application/json; charset=utf-8" : "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    });
    res.end(isJson ? JSON.stringify(body) : body);
  }

  async function readJsonBody(req, max) {
    let size = 0;
    const chunks = [];
    for await (const c of req) {
      size += c.length;
      if (size > max) throw Object.assign(new Error("body too large"), { status: 413 });
      chunks.push(c);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
      throw Object.assign(new Error("bad JSON"), { status: 400 });
    }
  }

  const isLocal = (req) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(String(req.headers.host || ""));
  const selfOrigin = (req) => `${isLocal(req) ? "http" : "https"}://${req.headers["x-forwarded-host"] || req.headers.host}`;
  /** Writes must be JSON (a cross-site form can't send that without a preflight we never answer) from our origin. */
  const sameOriginJson = (req) =>
    String(req.headers["content-type"] || "").startsWith("application/json") && (!req.headers.origin || req.headers.origin === selfOrigin(req));
  const cookie = (req, value, maxAge) =>
    sessionCookie(value, { name: BETA_COOKIE, sameSite: "Lax", secure: !isLocal(req), ...(maxAge != null ? { maxAge } : {}) });

  const SIGNIN_HEADERS = {
    "Content-Security-Policy": [
      "default-src 'self'",
      "script-src 'self' https://accounts.google.com/gsi/client",
      "frame-src https://accounts.google.com/gsi/",
      "connect-src 'self' https://accounts.google.com/gsi/",
      "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
      "img-src 'self' data: https://*.googleusercontent.com",
      "frame-ancestors 'none'",
      "base-uri 'none'",
    ].join("; "),
    // GIS needs the origin in the referrer; no-referrer breaks its button
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "X-Content-Type-Options": "nosniff",
  };
  const SIGNIN_STATIC = {
    "/_beta/signin.js": ["signin.js", "text/javascript; charset=utf-8"],
    "/_beta/signin.css": ["signin.css", "text/css; charset=utf-8"],
  };
  const COMMON = { "X-Robots-Tag": "noindex, nofollow" };

  async function signInPage(req, res) {
    const body = (await readFile(join(PUBLIC_DIR, "signin.html"), "utf8"))
      .replaceAll("%CLIENT_ID%", clientId || "")
      .replaceAll("%DEV_LOGIN%", devLogin && isLocal(req) ? "1" : "");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...SIGNIN_HEADERS, ...COMMON });
    res.end(req.method === "HEAD" ? undefined : body);
  }

  async function serveSite(req, res, path) {
    const object = siteObject(path);
    if (!object) return send(res, 400, "Bad path");
    const got = await storage.get(object);
    if (!got) return send(res, 404, "Not found", COMMON);
    res.writeHead(200, {
      "Content-Type": got.headers.get("content-type") || "application/octet-stream",
      ...(got.headers.get("content-length") ? { "Content-Length": got.headers.get("content-length") } : {}),
      "Cache-Control": cacheControl(object),
      "X-Content-Type-Options": "nosniff",
      ...COMMON,
    });
    if (req.method === "HEAD" || !got.body) return res.end();
    // a read that breaks halfway ends the response (the browser sees a failed load, not a short file)
    await pipeline(Readable.fromWeb(got.body), res).catch((e) => log("WARNING", `site read broke: ${e.message}`, { event: "beta-error", object }));
  }

  return async function handle(req, res) {
    const url = new URL(req.url || "/", "http://x");
    const path = url.pathname;
    try {
      if (req.method === "GET" && path === "/robots.txt") return send(res, 200, "User-agent: *\nDisallow: /\n");
      if (req.method === "GET" && SIGNIN_STATIC[path]) {
        const [file, type] = SIGNIN_STATIC[path];
        res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache", ...COMMON });
        return res.end(await readFile(join(PUBLIC_DIR, file)));
      }

      if (req.method === "POST" && (path === "/auth/google" || path === "/auth/dev")) {
        if (!sameOriginJson(req)) return send(res, 403, { error: "bad request origin" });
        let email;
        if (path === "/auth/dev") {
          // local runs only: never on Cloud Run (NODE_ENV=production there) and only on localhost
          if (!devLogin || !isLocal(req)) return send(res, 404, { error: "not found" });
          email = owners[0];
        } else {
          const { credential } = await readJsonBody(req, 16_384);
          try {
            email = await verifyGoogleIdToken(credential, { clientId, allowlist: await allowlist(), getKey, clock });
          } catch (e) {
            log("WARNING", `beta sign-in refused: ${e.message}`, { event: "beta-login", outcome: "refused", reason: e.message });
            return send(res, 403, { error: "This Google account isn't on the tester list." });
          }
        }
        log("NOTICE", `beta sign-in: ${email}`, { event: "beta-login", outcome: "ok", email });
        return send(res, 200, { email }, { "Set-Cookie": cookie(req, signSession(email, sessionSecret, { clock })) });
      }
      if (req.method === "POST" && path === "/auth/logout") {
        if (!sameOriginJson(req)) return send(res, 403, { error: "bad request origin" });
        return send(res, 200, {}, { "Set-Cookie": cookie(req, "", 0) });
      }

      const email = readSession(parseCookies(req.headers.cookie)[BETA_COOKIE], sessionSecret, await allowlist(), { clock });

      if (path.startsWith("/api/")) {
        if (!email) return send(res, 401, { error: "sign in" });
        if (req.method === "GET" && path === "/api/me") return send(res, 200, { email });
        if (req.method === "POST" && path === "/api/feedback") {
          if (!sameOriginJson(req)) return send(res, 403, { error: "bad request origin" });
          const body = await readJsonBody(req, FEEDBACK_MAX_BODY);
          const text = str(body.text, 4000).trim();
          const jpeg = body.screenshot ? decodeJpeg(body.screenshot) : null;
          if (body.screenshot && !jpeg) return send(res, 400, { error: "The screenshot couldn't be read." });
          if (!text && !jpeg) return send(res, 400, { error: "Write something first." });
          if (!underCap(email)) return send(res, 429, { error: "That's a lot of reports today. Try again tomorrow." });
          const context = cleanContext(body.context);
          const id = await store.addReport({ email, text, context, createdAt: new Date(clock()).toISOString() }, jpeg);
          countReport(email);
          log("NOTICE", `beta feedback from ${email}`, { event: "beta-feedback", id, email, url: context.url, screenshot: Boolean(jpeg) });
          return send(res, 200, { id });
        }
        return send(res, 404, { error: "not found" });
      }

      if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed");
      if (email) return await serveSite(req, res, path);
      // signed out: pages ask to sign in (at the same address, which reloads once signed in); files get a 401
      const isPage = path.endsWith("/") || path.endsWith(".html") || !/\.[a-z0-9]+$/i.test(path);
      return isPage ? await signInPage(req, res) : send(res, 401, "Sign in first", COMMON);
    } catch (e) {
      log("ERROR", `beta request failed: ${e.message}`, { event: "beta-error", path, error: e.message, stack: e.stack });
      if (!res.headersSent) send(res, e.status || 502, e.status ? { error: e.message } : { error: "upstream failed" });
      else res.destroy();
    }
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const getAccessToken = createMetadataAuth();
  const sessionSecret = process.env.SESSION_SECRET || "";
  if (sessionSecret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  const owners = [...parseAllowlist(process.env.OWNER_EMAILS)];
  if (!owners.length) throw new Error("OWNER_EMAILS is empty");
  // BETA_LOCAL_DIR: a folder instead of the bucket, for local runs (../shared/dirStorage.mjs)
  const localDir = process.env.NODE_ENV !== "production" && process.env.BETA_LOCAL_DIR;
  const storage = localDir
    ? (await import("../shared/dirStorage.mjs")).createDirStorage(localDir)
    : createStorage({ bucket: process.env.BETA_BUCKET || "hasu-archive-beta", getAccessToken });
  const handler = createBetaHandler({
    clientId: process.env.GOOGLE_CLIENT_ID || "",
    owners,
    sessionSecret,
    getKey: createGoogleKeys(),
    storage,
    store: createBetaStore(storage),
    devLogin: process.env.NODE_ENV !== "production" && process.env.BETA_DEV_LOGIN === "1",
  });
  const port = Number(process.env.PORT) || 8080;
  http.createServer(handler).listen(port, () => log("INFO", `[hasu-beta] listening on :${port}`));
}

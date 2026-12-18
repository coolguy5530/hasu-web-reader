// hasu-admin: a private, read-only monitoring site for hasu-web-reader (Cloud Run, project hasu-archive).
// Sign in with Google, then the email must be on ALLOWED_EMAILS (auth.mjs). It shows which lives
// people open, the signer's traffic/latency/instances, bucket sizes, real visitors' load times (Loads),
// and recent service events.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SESSION_COOKIE,
  createGoogleKeys,
  parseAllowlist,
  parseCookies,
  readSession,
  sessionCookie,
  signSession,
  verifyGoogleIdToken,
} from "./auth.mjs";
import { createLogging, createMetadataAuth, createMonitoring } from "./gcp.mjs";

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), "public");
const SIGNER = "hasu-asset-signer";
const LOADS_MAX = 5000;

function log(severity, message, fields = {}) {
  const line = JSON.stringify({ severity, message, ...fields });
  (severity === "ERROR" || severity === "WARNING" ? console.error : console.log)(line);
}

const dayOf = (ts) => String(ts).slice(0, 10);
const bump = (obj, key, n = 1) => (obj[key] = (obj[key] || 0) + n);

/** The last `days` UTC days, oldest first, as yyyy-mm-dd. */
export function dayRange(days, now) {
  const today = Date.parse(new Date(now).toISOString().slice(0, 10));
  return Array.from({ length: days }, (_, i) => new Date(today - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}

/** Signer request log lines for live/<id>/index.json -> opens per live and per day, by the page's site. */
export function countLiveOpens(entries, days, now) {
  const perDay = Object.fromEntries(dayRange(days, now).map((d) => [d, 0]));
  const lives = {};
  const sites = {};
  for (const e of entries) {
    const live = /\/live\/([^/?]+)\/index\.json/.exec(e.httpRequest?.requestUrl || "")?.[1];
    if (!live) continue;
    const host = /^https?:\/\/([^/]+)/.exec(e.httpRequest?.referer || "")?.[1] || "(no referer)";
    const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
    bump(sites, local ? "local dev (localhost)" : host);
    if (!local) {
      bump(lives, live);
      if (dayOf(e.timestamp) in perDay) perDay[dayOf(e.timestamp)]++;
    }
  }
  return { days: Object.entries(perDay).map(([day, opens]) => ({ day, opens })), lives, sites };
}

/** The nearest-rank percentile (0-100) of a list of numbers, or null if it's empty. */
export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}

/**
 * The signer's load-report events (#197, services/asset-signer/loadReport.mjs) -> per page (story, live):
 * time to the first line / frame at p50 and p95 (loads that got there with the page in front all along), how
 * many left before it or were backgrounded meanwhile, split by
 * device and connection type, by browser cache (cold: the site's JS was downloaded), per day, per part or
 * live, and per asset kind (the medians of busy time, when the last one arrived, and bytes).
 */
export function summarizeLoads(entries, days, now) {
  const pages = {};
  const range = dayRange(days, now);
  for (const e of entries) {
    const r = e.jsonPayload;
    if (r?.event !== "load-report" || !r.page || !Number.isFinite(r.ms)) continue;
    const pg = (pages[r.page] ??= { loads: 0, ms: [], groups: {}, cache: {}, days: Object.fromEntries(range.map((d) => [d, []])), ids: {}, kinds: {}, astc: 0, stalled: 0, left: 0, hidden: 0 });
    const group = (pg.groups[`${r.device ?? "?"}\t${r.net ?? "unknown"}`] ??= { ms: [], left: 0 });
    pg.loads++;
    if (r.outcome === "left") pg.left++, group.left++;
    // "hidden": shown, but the page spent part of the load in the background, so its time isn't the load's
    if (r.outcome === "hidden") pg.hidden++;
    if (r.outcome !== "shown") continue;
    pg.ms.push(r.ms);
    group.ms.push(r.ms);
    const js = r.kinds?.js;
    (pg.cache[!js ? "unknown" : js.bytes > 0 ? "cold" : "warm"] ??= []).push(r.ms);
    pg.days[dayOf(e.timestamp)]?.push(r.ms);
    if (r.id) (pg.ids[r.id] ??= []).push(r.ms);
    for (const [k, v] of Object.entries(r.kinds ?? {})) {
      const kk = (pg.kinds[k] ??= { n: 0, ms: [], end: [], bytes: [] });
      kk.n++;
      kk.ms.push(v.ms ?? 0);
      kk.end.push(v.end ?? 0);
      kk.bytes.push(v.bytes ?? 0);
    }
    if (r.astc) pg.astc++;
    if (r.stalls > 0) pg.stalled++;
  }
  const stats = (ms) => ({ n: ms.length, p50: percentile(ms, 50), p95: percentile(ms, 95) });
  return Object.fromEntries(
    Object.entries(pages).map(([page, pg]) => {
      return [page, {
        loads: pg.loads,
        left: pg.left,
        hidden: pg.hidden,
        ...stats(pg.ms),
        astc: pg.astc,
        stalled: pg.stalled,
        shown: pg.ms.length,
        groups: Object.entries(pg.groups)
          .map(([key, g]) => {
            const [device, net] = key.split("\t");
            return { device, net, left: g.left, ...stats(g.ms) };
          })
          .sort((a, b) => b.n + b.left - (a.n + a.left)),
        cache: Object.fromEntries(Object.entries(pg.cache).map(([k, ms]) => [k, stats(ms)])),
        days: Object.entries(pg.days).map(([day, ms]) => ({ day, ...stats(ms) })),
        ids: Object.entries(pg.ids).map(([id, ms]) => ({ id, ...stats(ms) })).sort((a, b) => b.n - a.n).slice(0, 15),
        kinds: Object.fromEntries(
          Object.entries(pg.kinds).map(([k, v]) => [k, { n: v.n, ms: percentile(v.ms, 50), end: percentile(v.end, 50), bytes: percentile(v.bytes, 50) }])
        ),
      }];
    })
  );
}

/** A small TTL cache for the expensive reads; concurrent misses share one fetch. */
function cached(ttlMs, fn, clock = () => Date.now()) {
  const store = new Map();
  const wrapped = (key, ...args) => {
    const hit = store.get(key);
    if (hit && clock() < hit.until) return hit.value;
    const value = fn(...args).catch((e) => {
      store.delete(key);
      throw e;
    });
    store.set(key, { value, until: clock() + ttlMs });
    return value;
  };
  wrapped.clear = () => store.clear();
  return wrapped;
}

export function createAdminHandler({
  project,
  clientId,
  allowlist,
  sessionSecret,
  logEntries,
  series,
  getKey,
  devLogin = false,
  clock = () => Date.now(),
}) {
  const signerLogs = `resource.type="cloud_run_revision" AND resource.labels.service_name="${SIGNER}"`;
  const since = (days) => new Date(clock() - days * 86_400_000).toISOString();
  const settle = async (p) => {
    try {
      return await p;
    } catch (e) {
      log("WARNING", `overview part failed: ${e.message}`, { event: "admin-read" });
      return { error: e.message };
    }
  };

  const overview = cached(120_000, async (days) => {
    const [openEntries, requests, latency, instances, storage] = await Promise.all([
      settle(
        logEntries(
          `${signerLogs} AND logName="projects/${project}/logs/run.googleapis.com%2Frequests" AND httpRequest.requestUrl=~"/live/[^/?]+/index\\.json" AND timestamp>="${since(days)}"`,
          { max: 20_000 }
        )
      ),
      settle(series(`metric.type="run.googleapis.com/request_count" AND resource.labels.service_name="${SIGNER}"`, {
        hours: days * 24, alignSec: days > 2 ? 21_600 : 3600, groupBy: ["metric.label.response_code_class"],
      })),
      settle(series(`metric.type="run.googleapis.com/request_latencies" AND resource.labels.service_name="${SIGNER}"`, {
        hours: days * 24, alignSec: days > 2 ? 21_600 : 3600, reducer: "REDUCE_PERCENTILE_95",
      })),
      settle(series(`metric.type="run.googleapis.com/container/instance_count" AND resource.labels.service_name="${SIGNER}"`, {
        hours: days * 24, alignSec: days > 2 ? 21_600 : 3600, aligner: "ALIGN_MAX", groupBy: ["metric.label.state"],
      })),
      settle(series('metric.type="storage.googleapis.com/storage/total_bytes"', {
        hours: 72, alignSec: 86_400, aligner: "ALIGN_MEAN", groupBy: ["resource.label.bucket_name"],
      })),
    ]);
    const now = clock();
    return {
      generatedAt: new Date(now).toISOString(),
      days,
      liveOpens: Array.isArray(openEntries) ? countLiveOpens(openEntries, days, now) : openEntries,
      requests,
      latency,
      instances,
      storage: Array.isArray(storage)
        ? Object.fromEntries(storage.map((s) => [s.labels.bucket_name, s.points.at(-1)?.[1] ?? null]))
        : storage,
    };
  });

  const loads = cached(120_000, async (days) => {
    const entries = await logEntries(
      `${signerLogs} AND jsonPayload.event="load-report" AND timestamp>="${since(days)}"`,
      { max: LOADS_MAX } // a few entries.list pages: the Logging API allows 60 reads a minute per project
    );
    return { generatedAt: new Date(clock()).toISOString(), days, capped: entries.length >= LOADS_MAX, pages: summarizeLoads(entries, days, clock()) };
  });

  const events = cached(30_000, async (hours, minSeverity) => {
    // Signer logs at minSeverity and up (excluding per-request access logs and load reports, the Loads tab's), plus admin sign-in/error audit logs
    const entries = await logEntries(
      `resource.type="cloud_run_revision" AND timestamp>="${since(hours / 24)}" AND (` +
        `(resource.labels.service_name="${SIGNER}" AND NOT logName="projects/${project}/logs/run.googleapis.com%2Frequests" AND NOT jsonPayload.event="load-report" AND severity>=${minSeverity}) OR ` +
        `(resource.labels.service_name="hasu-admin" AND jsonPayload.event:"admin-"))`,
      { max: 300 }
    );
    return entries.map((e) => ({
      timestamp: e.timestamp,
      severity: e.severity,
      trace: e.trace,
      ...(e.jsonPayload || (e.textPayload ? { message: e.textPayload } : {})),
    }));
  });

  function send(res, status, body, headers = {}) {
    const isJson = typeof body !== "string" && !Buffer.isBuffer(body);
    res.writeHead(status, {
      "Content-Type": isJson ? "application/json; charset=utf-8" : "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    });
    res.end(isJson ? JSON.stringify(body) : body);
  }

  async function readJsonBody(req, max = 16_384) {
    let size = 0;
    const chunks = [];
    for await (const c of req) {
      size += c.length;
      if (size > max) throw Object.assign(new Error("body too large"), { status: 413 });
      chunks.push(c);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  }

  const isLocal = (req) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(String(req.headers.host || ""));
  const selfOrigin = (req) => `${isLocal(req) ? "http" : "https"}://${req.headers["x-forwarded-host"] || req.headers.host}`;

  /**
   * Requests that change something must be JSON (a cross-site form can't send that without a CORS
   * preflight we never answer) from our own origin; the cookie is SameSite=Strict on top of that.
   */
  function sameOriginJson(req) {
    const ct = String(req.headers["content-type"] || "");
    const origin = req.headers.origin;
    return ct.startsWith("application/json") && (!origin || origin === selfOrigin(req));
  }

  const PAGE_CSP = [
    "default-src 'self'",
    "script-src 'self' https://accounts.google.com/gsi/client",
    "frame-src https://accounts.google.com/gsi/",
    "connect-src 'self' https://accounts.google.com/gsi/",
    "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
    "img-src 'self' data: https://*.googleusercontent.com",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ");
  const PAGE_HEADERS = {
    "Content-Security-Policy": PAGE_CSP,
    // GIS needs the origin in the referrer; no-referrer breaks its button
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
  };
  const STATIC = {
    "/": ["index.html", "text/html; charset=utf-8"],
    "/app.js": ["app.js", "text/javascript; charset=utf-8"],
    "/app.css": ["app.css", "text/css; charset=utf-8"],
  };

  return async function handle(req, res) {
    const url = new URL(req.url || "/", "http://x");
    const path = url.pathname;
    try {
      if (req.method === "GET" && STATIC[path]) {
        const [file, type] = STATIC[path];
        let body = await readFile(join(PUBLIC_DIR, file), "utf8");
        if (file === "index.html") body = body.replaceAll("%CLIENT_ID%", clientId || "").replaceAll("%DEV_LOGIN%", devLogin && isLocal(req) ? "1" : "");
        res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache", ...PAGE_HEADERS });
        return res.end(body);
      }
      if (req.method === "GET" && path === "/robots.txt") return send(res, 200, "User-agent: *\nDisallow: /\n");

      if (req.method === "POST" && (path === "/auth/google" || path === "/auth/dev")) {
        if (!sameOriginJson(req)) return send(res, 403, { error: "bad request origin" });
        let email;
        if (path === "/auth/dev") {
          // local runs only: never on Cloud Run (NODE_ENV=production there) and only on localhost
          if (!devLogin || !isLocal(req)) return send(res, 404, { error: "not found" });
          email = [...allowlist][0];
        } else {
          const { credential } = await readJsonBody(req);
          try {
            email = await verifyGoogleIdToken(credential, { clientId, allowlist, getKey, clock });
          } catch (e) {
            log("WARNING", `admin sign-in refused: ${e.message}`, { event: "admin-login", outcome: "refused", reason: e.message });
            return send(res, 403, { error: "This Google account isn't allowed here." });
          }
        }
        log("NOTICE", `admin sign-in: ${email}`, { event: "admin-login", outcome: "ok", email });
        return send(res, 200, { email }, { "Set-Cookie": sessionCookie(signSession(email, sessionSecret, { clock }), { secure: !isLocal(req) }) });
      }
      if (req.method === "POST" && path === "/auth/logout") {
        if (!sameOriginJson(req)) return send(res, 403, { error: "bad request origin" });
        return send(res, 200, {}, { "Set-Cookie": sessionCookie("", { secure: !isLocal(req), maxAge: 0 }) });
      }

      if (!path.startsWith("/api/")) return send(res, 404, "Not found");
      const email = readSession(parseCookies(req.headers.cookie)[SESSION_COOKIE], sessionSecret, allowlist, { clock });
      if (!email) return send(res, 401, { error: "sign in" });

      if (req.method === "GET" && path === "/api/me") return send(res, 200, { email, project, clientConfigured: Boolean(clientId) });
      if (req.method === "GET" && path === "/api/overview") {
        const days = Math.min(30, Math.max(1, Number(url.searchParams.get("days")) || 14));
        return send(res, 200, await overview(`d${days}`, days));
      }
      if (req.method === "GET" && path === "/api/loads") {
        const days = Math.min(30, Math.max(1, Number(url.searchParams.get("days")) || 7));
        return send(res, 200, await loads(`d${days}`, days));
      }
      if (req.method === "GET" && path === "/api/events") {
        const hours = Math.min(24 * 30, Math.max(1, Number(url.searchParams.get("hours")) || 72));
        const sev = ["DEFAULT", "INFO", "WARNING", "ERROR"].includes(url.searchParams.get("severity")) ? url.searchParams.get("severity") : "WARNING";
        return send(res, 200, { events: await events(`${hours}:${sev}`, hours, sev) });
      }
      return send(res, 404, { error: "not found" });
    } catch (e) {
      log("ERROR", `admin request failed: ${e.message}`, { event: "admin-error", path, error: e.message, stack: e.stack });
      if (!res.headersSent) send(res, e.status || 502, { error: e.status ? e.message : "upstream failed" });
    }
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const project = process.env.PROJECT_ID || "hasu-archive";
  const getAccessToken = createMetadataAuth();
  const sessionSecret = process.env.SESSION_SECRET || "";
  if (sessionSecret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  const allowlist = parseAllowlist(process.env.ALLOWED_EMAILS);
  if (!allowlist.size) throw new Error("ALLOWED_EMAILS is empty");
  const handler = createAdminHandler({
    project,
    clientId: process.env.GOOGLE_CLIENT_ID || "",
    allowlist,
    sessionSecret,
    logEntries: createLogging({ project, getAccessToken }),
    series: createMonitoring({ project, getAccessToken }),
    getKey: createGoogleKeys(),
    devLogin: process.env.NODE_ENV !== "production" && process.env.ADMIN_DEV_LOGIN === "1",
  });
  const port = Number(process.env.PORT) || 8080;
  http.createServer(handler).listen(port, () => log("INFO", `[hasu-admin] listening on :${port}`));
}

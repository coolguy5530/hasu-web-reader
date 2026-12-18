/**
 * Real-user load reports (#197): `POST /load-report`, one small JSON beacon per visit to the story
 * reader or a live (src/loadReport.ts), written to the log as one structured `load-report` event for
 * the log-based metric `hasu_load_time` and the admin site's Loads tab (docs/monitoring.md).
 *
 * Only whitelisted fields of known shapes are kept (sanitizeLoadReport): no IP, user agent, URL or id
 * of the visitor reaches the event. Reports from localhost pages are dropped, and each instance logs
 * at most `maxPerMin` a minute so a flood can't run up the log bill.
 */

export const LOAD_REPORT_PATH = "/load-report";
const MAX_BODY = 4096;
const MAX_MS = 600_000;

export const KINDS = ["js", "data", "costume", "motion", "audio", "video", "stage", "image", "other"];
const PAGES = ["story", "live"];
const DEVICES = ["phone", "tablet", "desktop"];
const OSES = ["ios", "android", "mac", "windows", "linux", "other"];
const NETS = ["slow-2g", "2g", "3g", "4g"];

const int = (v, max = MAX_MS) => (Number.isFinite(v) && v >= 0 ? Math.min(max, Math.round(v)) : undefined);
const oneOf = (v, list) => (list.includes(v) ? v : undefined);
const bool = (v) => (typeof v === "boolean" ? v : undefined);
const drop = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** The report's known fields, checked and clamped; null if it isn't a load report at all. */
export function sanitizeLoadReport(raw) {
  if (!raw || typeof raw !== "object" || raw.v !== 1) return null;
  const page = oneOf(raw.page, PAGES);
  const outcome = oneOf(raw.outcome, ["shown", "hidden", "left"]);
  const ms = int(raw.ms);
  if (!page || !outcome || ms === undefined) return null;
  const kinds = {};
  for (const k of KINDS) {
    const s = raw.kinds?.[k];
    if (!s || typeof s !== "object") continue;
    const n = int(s.n, 10_000);
    if (!n) continue;
    kinds[k] = drop({ n, ms: int(s.ms), end: int(s.end), bytes: int(s.bytes, 4e9) });
  }
  const mem = Number(raw.mem);
  return drop({
    page,
    id: typeof raw.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(raw.id) ? raw.id : undefined,
    outcome,
    ms,
    timedOut: bool(raw.timedOut),
    ttfb: int(raw.ttfb),
    kinds,
    bytesFrom: oneOf(raw.bytesFrom, ["timing", "length"]),
    astc: bool(raw.astc),
    device: oneOf(raw.device, DEVICES) ?? "desktop",
    os: oneOf(raw.os, OSES) ?? "other",
    vw: int(raw.vw, 10_000),
    vh: int(raw.vh, 10_000),
    dpr: Number.isFinite(raw.dpr) && raw.dpr > 0 ? Math.min(8, Math.round(raw.dpr * 10) / 10) : undefined,
    // a label of the log-based metric, so never empty
    net: oneOf(raw.net, NETS) ?? "unknown",
    mem: Number.isFinite(mem) && mem > 0 && mem <= 64 ? mem : undefined,
    stalls: int(raw.stalls, 10_000),
    stallMs: int(raw.stallMs),
    netStalls: int(raw.netStalls, 10_000),
  });
}

function originHost(headers) {
  try {
    return new URL(headers.origin).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The route's handler. Answers 204 to everything it accepts or ignores (a beacon never reads the reply),
 * 403 to a foreign origin, 413 to an oversized body.
 */
export function createLoadReportHandler({
  allowedHosts,
  ignoredHosts = ["localhost", "127.0.0.1"],
  maxPerMin = 120,
  log = (entry) => console.log(JSON.stringify(entry)),
  clock = () => Date.now(),
  cors = {},
}) {
  const allowed = new Set(allowedHosts.map((h) => h.toLowerCase()));
  const ignored = new Set(ignoredHosts.map((h) => h.toLowerCase()));
  let windowStart = 0;
  let count = 0;

  return async function handleLoadReport(req, res) {
    const done = (status) => {
      res.writeHead(status, cors);
      res.end();
    };
    // sendBeacon always sends Origin with a POST; Referer isn't needed
    const host = originHost(req.headers);
    if (!host || !allowed.has(host)) return done(403);
    let size = 0;
    const chunks = [];
    try {
      for await (const c of req) {
        size += c.length;
        if (size > MAX_BODY) return done(413);
        chunks.push(c);
      }
    } catch {
      // the client went away mid-body (a phone losing signal): nothing to answer, and never an unhandled rejection
      return;
    }
    if (ignored.has(host)) return done(204);
    let report;
    try {
      report = sanitizeLoadReport(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    } catch {
      report = null;
    }
    if (!report) return done(204);
    const now = clock();
    if (now - windowStart >= 60_000) (windowStart = now), (count = 0);
    if (++count > maxPerMin) return done(204);
    log({
      severity: "INFO",
      message: `load-report ${report.page} ${report.id ?? "?"} ${report.outcome} ${report.ms} ms`,
      event: "load-report",
      site: host,
      ...report,
    });
    return done(204);
  };
}

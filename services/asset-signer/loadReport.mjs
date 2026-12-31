/**
 * Real-user reports, small JSON beacons written to the log as one structured event each (docs/monitoring.md):
 * - `POST /load-report` (#197): one per visit to the story reader or a live (src/loadReport.ts), a
 *   `load-report` event for the log-based metric `hasu_load_time` and the admin site's Loads tab;
 *   Earlier pages in the tab that ended without closing (`ended`, src/tabEnds.ts) are logged as `tab-end` events,
 *   one each, for the log-based metric `hasu_tab_ends` and the Loads tab;
 * - `POST /read-report`: how far a reader got in a story part (src/readReport.ts), a `read-report` event for
 *   the Reading tab;
 * - `POST /viewer-report`: one visit to the character viewer (backgrounds picked, what failed, a crash), a
 *   `viewer-report` event for the Viewer tab, WARNING when something failed.
 * - `POST /gacha-report`: the gacha page's loads and waits (src/gacha/telemetry.ts on the beta lane, agents/156-gacha), a `gacha-report` event for the
 *   Gacha tab.
 * - `POST /stage-report`: one run of a School Idol Stage live (src/stage/telemetry.ts on the beta lane's idol-stage
 *   slice): how it ended, its stage, song and deck, the load time, slow frames and errors, a `stage-report` event for
 *   the Stage tab, WARNING when it failed.
 *
 * Only whitelisted fields of known shapes are kept (sanitizeLoadReport): no IP, user agent, URL or id
 * of the visitor reaches the event. Reports from localhost pages are dropped, and each instance logs
 * at most `maxPerMin` a minute so a flood can't run up the log bill.
 */

import { STAGE_MODES, STAGE_OUTCOMES, STAGE_PHASES, STAGE_STEPS, stageWarns } from "../shared/stageReport.mjs";
import { VIEWER_BGS, VIEWER_FAILS } from "../shared/viewerReport.mjs";

export const LOAD_REPORT_PATH = "/load-report";
export const READ_REPORT_PATH = "/read-report";
export const VIEWER_REPORT_PATH = "/viewer-report";
export const GACHA_REPORT_PATH = "/gacha-report";
export const STAGE_REPORT_PATH = "/stage-report";
const MAX_BODY = 4096;
const MAX_MS = 600_000;

export const KINDS = ["js", "data", "costume", "motion", "audio", "video", "stage", "image", "other"];
const PAGES = ["story", "live"];
const DEVICES = ["phone", "tablet", "desktop"];
const OSES = ["ios", "android", "mac", "windows", "linux", "other"];
const NETS = ["slow-2g", "2g", "3g", "4g"];
const BROWSERS = ["safari", "chrome", "firefox", "edge", "samsung", "other"];
const NAVS = ["navigate", "reload", "back_forward", "prerender"];
/** how an earlier page in the tab ended without closing (src/tabEnds.ts) */
const TAB_ENDS = ["killed", "killed-hidden", "discarded"];
const MAX_ENDS = 5;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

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
    id: typeof raw.id === "string" && ID.test(raw.id) ? raw.id : undefined,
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
    nav: oneOf(raw.nav, NAVS),
    // absent from clients before tab ends (the admin's per-100 rates count only visits that could report one)
    browser: oneOf(raw.browser, BROWSERS),
    ended: sanitizeTabEnds(raw.ended),
  });
}

/** A load report's `ended`: earlier pages in the tab that ended without closing (at most MAX_ENDS); undefined if none. */
function sanitizeTabEnds(raw) {
  if (!Array.isArray(raw)) return undefined;
  const ends = raw.slice(0, MAX_ENDS).flatMap((e) => {
    const how = oneOf(e?.how, TAB_ENDS);
    const page = oneOf(e?.page, PAGES);
    if (!how || !page) return [];
    return [drop({
      how,
      page,
      id: typeof e.id === "string" && ID.test(e.id) ? e.id : undefined,
      line: int(e.line, 100_000),
      parts: int(e.parts, 1000),
      ranS: int(e.ranS, 7 * 86_400),
      gapS: int(e.gapS, 30 * 86_400),
      heapMB: int(e.heapMB, 100_000),
    })];
  });
  return ends.length ? ends : undefined;
}

/**
 * A read report: one story part in one page load, sent again (cumulative, `n` counting up) each time the page is
 * hidden or another part opens. `s` is a random tag made per page load (never stored on the device), so the admin
 * can keep the last report of each part read without any id that outlives the page.
 */
export function sanitizeReadReport(raw) {
  if (!raw || typeof raw !== "object" || raw.v !== 1) return null;
  const part = typeof raw.part === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(raw.part) ? raw.part : undefined;
  const s = typeof raw.s === "string" && /^[a-z0-9]{8}$/.test(raw.s) ? raw.s : undefined;
  const lines = int(raw.lines, 100_000);
  const max = int(raw.max, 100_000);
  if (!part || !s || !lines || !max) return null;
  const clampLine = (v) => (v === undefined ? undefined : Math.max(1, Math.min(lines, v)));
  return drop({
    s,
    n: int(raw.n, 10_000) ?? 0,
    part,
    lines,
    start: clampLine(int(raw.start, 100_000)),
    max: clampLine(max),
    last: clampLine(int(raw.last, 100_000)),
    secs: int(raw.secs, 86_400),
    device: oneOf(raw.device, DEVICES) ?? "desktop",
    os: oneOf(raw.os, OSES) ?? "other",
  });
}

const MAX_COUNT = 1000;
const MAX_CRASH = 200;
const counts = (raw, keys) => Object.fromEntries(keys.map((k) => [k, int(raw?.[k], MAX_COUNT) ?? 0]));

/**
 * A crash's message: its first line; any URL (a page or a script's address could carry a link's query) replaced by
 * `<url>`, a path by `<path>`, a picture's file name (the user's own upload) by `<file>`; control characters dropped;
 * at most MAX_CRASH characters; null for none. The client sends no URL or stack already (the character viewer, on the
 * agents/p2-161 branch); this holds the line if one slips through.
 */
export function cleanCrash(v) {
  if (typeof v !== "string") return null;
  const line = v
    .split(/\r\n|[\r\n\u2028\u2029]/)[0]
    .replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|blob:|data:[a-z]+\/|www\.)\S*/gi, "<url>")
    .replace(/(^|[\s"'(=])\.{0,2}\/[^\s"')]+/g, "$1<path>")
    .replace(/[^\s"'(<>]+\.(?:jpe?g|png|gif|webp|avif|heic|heif|bmp|tiff?|svg)\b/gi, "<file>")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  return line ? line.slice(0, MAX_CRASH) : null;
}

/**
 * A viewer report: one visit to the character viewer (`page: "characters"`), sent when the page is hidden or closed,
 * plus one at once when it crashes. Every count is a whole number from 0 to MAX_COUNT; unknown keys are dropped.
 */
export function sanitizeViewerReport(raw) {
  if (!raw || typeof raw !== "object" || raw.page !== "characters") return null;
  return drop({
    page: "characters",
    device: oneOf(raw.device, DEVICES) ?? "desktop",
    secs: int(raw.secs, 7 * 86_400),
    bg: counts(raw.bg, VIEWER_BGS),
    ownUploads: int(raw.ownUploads, MAX_COUNT) ?? 0,
    fails: counts(raw.fails, VIEWER_FAILS),
    crash: cleanCrash(raw.crash),
  });
}

const viewerFailed = (r) => Object.values(r.fails).some((n) => n > 0);

/**
 * A gacha report (#156, src/gacha/telemetry.ts on the beta lane, agents/156-gacha): the gacha page's loads and waits in one page load, sent again
 * (cumulative, `n` counting up) each time the page is hidden or closed; `s` is a random tag made per page load (the
 * admin keeps each tag's last). Loads by kind: count, finished, failed, aborted, bytes and a duration histogram over
 * GACHA_BUCKETS; waits (what the loading pill covered): count, how many it showed for, aborted, and a histogram.
 */
export const GACHA_LOADS = ["code", "data", "anim", "tex", "pack", "card", "item", "banner", "top", "movie-top", "movie-ur", "bgm", "se", "voice", "ui", "other"];
export const GACHA_WAITS = ["pull", "card", "bgm", "top", "result"];
/** the histograms' upper bounds (ms); one more bin past the last */
export const GACHA_BUCKETS = [100, 250, 500, 1000, 2000, 5000, 10000];
const hist = (h) =>
  Array.isArray(h) && h.length === GACHA_BUCKETS.length + 1 ? h.map((v) => int(v, 100_000) ?? 0) : undefined;

export function sanitizeGachaReport(raw) {
  if (!raw || typeof raw !== "object" || raw.v !== 1 || raw.page !== "gacha") return null;
  const s = typeof raw.s === "string" && /^[a-z0-9]{8}$/.test(raw.s) ? raw.s : undefined;
  if (!s) return null;
  const loads = {};
  for (const k of GACHA_LOADS) {
    const l = raw.loads?.[k];
    if (!l || typeof l !== "object") continue;
    const n = int(l.n, 100_000);
    if (!n) continue;
    loads[k] = drop({ n, ok: int(l.ok, 100_000), err: int(l.err, 100_000), ab: int(l.ab, 100_000), bytes: int(l.bytes, 4e10), h: hist(l.h) });
  }
  const waits = {};
  for (const w of GACHA_WAITS) {
    const x = raw.waits?.[w];
    if (!x || typeof x !== "object") continue;
    const n = int(x.n, 100_000);
    if (!n) continue;
    waits[w] = drop({ n, shown: int(x.shown, 100_000), ab: int(x.ab, 100_000), h: hist(x.h) });
  }
  return drop({
    page: "gacha",
    s,
    n: int(raw.n, 10_000) ?? 0,
    secs: int(raw.secs, 86_400),
    pulls: int(raw.pulls, 100_000),
    cards: int(raw.cards, 1_000_000),
    loads,
    waits,
    device: oneOf(raw.device, DEVICES) ?? "desktop",
    os: oneOf(raw.os, OSES) ?? "other",
    browser: oneOf(raw.browser, BROWSERS),
    net: oneOf(raw.net, NETS) ?? "unknown",
  });
}

/**
 * A stage report: one run of a School Idol Stage live (from the Play button, or a start over, to how it ended), sent
 * again (cumulative, `n` counting up) as it goes on: when it fails to load, starts, is hidden, ends; and by the next page
 * in the tab when the page was reloaded or killed mid-live. `s` is a random tag made per run (kept in the tab's
 * sessionStorage only while the run is on, so the next page can tell how it ended), so the admin keeps each run's last.
 * Ids are the game's (stage, song, cards); counts are whole numbers; unknown keys are dropped.
 */
const MAX_DECK = 40;
const CARD = 1e9;
export function sanitizeStageReport(raw) {
  if (!raw || typeof raw !== "object" || raw.v !== 1 || raw.page !== "stage") return null;
  const s = typeof raw.s === "string" && /^[a-z0-9]{8}$/.test(raw.s) ? raw.s : undefined;
  const outcome = oneOf(raw.outcome, STAGE_OUTCOMES);
  if (!s || !outcome) return null;
  const deck = Array.isArray(raw.deck) ? raw.deck.slice(0, MAX_DECK).map((v) => int(v, CARD) ?? 0) : undefined;
  return drop({
    page: "stage",
    s,
    n: int(raw.n, 10_000) ?? 0,
    outcome,
    phase: oneOf(raw.phase, STAGE_PHASES),
    mode: oneOf(raw.mode, STAGE_MODES),
    stage: int(raw.stage, CARD),
    song: int(raw.song, CARD),
    deck: deck?.length ? deck : undefined,
    ace: int(raw.ace, CARD),
    support: int(raw.support, CARD),
    lent: bool(raw.lent),
    again: bool(raw.again),
    step: outcome === "load-failed" ? oneOf(raw.step, STAGE_STEPS) : undefined,
    loadMs: int(raw.loadMs),
    t: int(raw.t, 3600),
    songS: int(raw.songS, 3600),
    secs: int(raw.secs, 86_400),
    frames: int(raw.frames, 10_000_000),
    slow: int(raw.slow, 10_000_000),
    long: int(raw.long, 10_000_000),
    skipped: bool(raw.skipped),
    stars: int(raw.stars, 10),
    errors: int(raw.errors, MAX_COUNT),
    error: cleanCrash(raw.error) ?? undefined,
    glLost: bool(raw.glLost),
    device: oneOf(raw.device, DEVICES) ?? "desktop",
    os: oneOf(raw.os, OSES) ?? "other",
    browser: oneOf(raw.browser, BROWSERS),
    net: oneOf(raw.net, NETS) ?? "unknown",
    nav: oneOf(raw.nav, NAVS),
  });
}

const REPORTS = {
  "load-report": {
    sanitize: sanitizeLoadReport,
    message: (r) => `load-report ${r.page} ${r.id ?? "?"} ${r.outcome} ${r.ms} ms`,
    // each earlier page that ended without closing as a `tab-end` event of its own (a log-based metric counts lines),
    // with the visitor's classes; the report keeps how many
    split: ({ ended, ...r }) => ({
      report: ended ? { ...r, ends: ended.length } : r,
      extra: (ended ?? []).map((e) => ({
        message: `tab-end ${e.how} ${e.page} ${e.id ?? "?"} after ${e.ranS ?? "?"} s`,
        event: "tab-end",
        ...e,
        device: r.device,
        os: r.os,
        browser: r.browser ?? "other", // (a label of the tab-end metric, so never empty)
        nav: r.nav,
      })),
    }),
  },
  "read-report": {
    sanitize: sanitizeReadReport,
    message: (r) => `read-report ${r.part} ${r.max}/${r.lines} lines, ${r.secs ?? "?"} s`,
  },
  "viewer-report": {
    sanitize: sanitizeViewerReport,
    message: (r) => {
      const fails = Object.entries(r.fails).filter(([, n]) => n > 0).map(([k, n]) => `${k} ${n}`).join(", ");
      return `viewer-report ${r.device} ${r.secs ?? "?"} s${fails ? `, failed: ${fails}` : ""}${r.crash ? `, crash: ${r.crash}` : ""}`;
    },
    // a failure or a crash shows on the Events tab (WARNING and up) too, within the handler's maxWarnPerMin
    severity: (r) => (r.crash || viewerFailed(r) ? "WARNING" : "INFO"),
  },
  "gacha-report": {
    sanitize: sanitizeGachaReport,
    message: (r) => `gacha-report ${r.pulls ?? 0} pulls, ${Object.values(r.loads).reduce((a, l) => a + l.n, 0)} loads, ${r.secs ?? "?"} s`,
  },
  "stage-report": {
    sanitize: sanitizeStageReport,
    message: (r) =>
      `stage-report ${r.outcome}${r.step ? ` (${r.step})` : ""}${r.phase && r.phase !== "live" ? ` while ${r.phase}` : ""} stage ${r.stage ?? "?"} song ${r.song ?? "?"}` +
      `${r.t !== undefined ? ` at ${r.t} s` : ""}${r.error ? `: ${r.error}` : ""}${r.glLost ? ", WebGL context lost" : ""}`,
    // a failure shows on the Events tab (WARNING and up) too, within the handler's maxWarnPerMin
    severity: (r) => (stageWarns(r) ? "WARNING" : "INFO"),
  },
};

/** At most `maxPerMin` reports logged a minute; one shared by the report routes so together they keep that bound. */
export function createReportLimit(maxPerMin = 120, clock = () => Date.now()) {
  let windowStart = 0;
  let count = 0;
  return () => {
    const now = clock();
    if (now - windowStart >= 60_000) (windowStart = now), (count = 0);
    return ++count <= maxPerMin;
  };
}

/**
 * A test for the hosts in ALLOWED_HOSTS: exact, except that an entry starting with "*" matches every host ending in the
 * rest (the beta's Previews, `*-hasu-beta.hasu-archive.workers.dev`, whose first label only our Cloudflare account can
 * name: docs/beta.md, "At the edge"). A bare "*" matches nothing.
 */
export function hostMatcher(allowedHosts) {
  const hosts = allowedHosts.map((h) => h.toLowerCase());
  const exact = new Set(hosts.filter((h) => !h.startsWith("*")));
  const suffixes = hosts.filter((h) => h.startsWith("*") && h.includes(".")).map((h) => h.slice(1));
  return (host) => Boolean(host && (exact.has(host) || suffixes.some((s) => host.endsWith(s) && host.length > s.length)));
}

/** The request's Origin host, lower case, or null (none, or not a URL). */
export function originHost(headers) {
  try {
    return new URL(headers.origin).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The request body if it's at most `max` bytes; "too big" past that; null if the client went away mid-body (a phone
 * losing signal: nothing to answer, and never an unhandled rejection).
 */
export async function readCappedBody(req, max) {
  let size = 0;
  const chunks = [];
  try {
    for await (const c of req) {
      size += c.length;
      if (size > max) return "too big";
      chunks.push(c);
    }
  } catch {
    return null;
  }
  return Buffer.concat(chunks);
}

/**
 * A report route's handler (`event`: a key of REPORTS). Answers 204 to everything it accepts or ignores (a beacon
 * never reads the reply), 403 to a foreign origin, 413 to an oversized body. At most `maxWarnPerMin` of its reports a
 * minute are logged as WARNING; past that they're INFO, so a flood of forged (or crash-looping) failure reports can't
 * push the signer's own warnings out of the admin's Events tab.
 */
export function createReportHandler({
  event,
  allowedHosts,
  ignoredHosts = ["localhost", "127.0.0.1"],
  maxPerMin = 120,
  maxWarnPerMin = 20,
  log = (entry) => console.log(JSON.stringify(entry)),
  clock = () => Date.now(),
  allow = createReportLimit(maxPerMin, clock),
  cors = {},
}) {
  const { sanitize, message, severity = () => "INFO", split = (r) => ({ report: r, extra: [] }) } = REPORTS[event];
  const warnAllow = createReportLimit(maxWarnPerMin, clock);
  const allowed = hostMatcher(allowedHosts);
  const ignored = new Set(ignoredHosts.map((h) => h.toLowerCase()));
  return async function handleReport(req, res) {
    const done = (status) => {
      res.writeHead(status, cors);
      res.end();
    };
    // sendBeacon always sends Origin with a POST; Referer isn't needed
    const host = originHost(req.headers);
    if (!allowed(host)) return done(403);
    const body = await readCappedBody(req, MAX_BODY);
    if (body === "too big") return done(413);
    if (!body) return;
    if (ignored.has(host)) return done(204);
    let report;
    try {
      report = sanitize(JSON.parse(body.toString("utf8")));
    } catch {
      report = null;
    }
    if (!report) return done(204);
    if (!allow()) return done(204);
    const { report: main, extra } = split(report);
    const level = severity(main);
    log({
      severity: level === "WARNING" && !warnAllow() ? "INFO" : level,
      message: message(main),
      event,
      site: host,
      ...main,
    });
    for (const e of extra) log({ severity: "INFO", site: host, ...e });
    return done(204);
  };
}

export const createLoadReportHandler = (opts) => createReportHandler({ ...opts, event: "load-report" });
export const createReadReportHandler = (opts) => createReportHandler({ ...opts, event: "read-report" });
export const createViewerReportHandler = (opts) => createReportHandler({ ...opts, event: "viewer-report" });
export const createGachaReportHandler = (opts) => createReportHandler({ ...opts, event: "gacha-report" });
export const createStageReportHandler = (opts) => createReportHandler({ ...opts, event: "stage-report" });

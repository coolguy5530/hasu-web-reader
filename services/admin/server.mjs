// hasu-admin: a private monitoring site for hasu-web-reader (Cloud Run, project hasu-archive).
// Sign in with Google, then the email must be on ALLOWED_EMAILS (../shared/auth.mjs). It shows which lives
// people open, the signer's traffic/latency/instances, bucket sizes, real visitors' load times next to the
// PRs merged (Loads), how far people read each story part (Reading), how the character viewer's backgrounds are used
// and what fails there (Viewer), and recent service events. Its writes: the beta
// lane's tester list and feedback reports (Testers, Feedback; docs/beta.md), and the review of viewers' karaoke fixes
// (Karaoke; docs/live-viewer.md, "Fixes from viewers").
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
} from "../shared/auth.mjs";
import { createLogging, createMetadataAuth, createMonitoring, createStorage } from "../shared/gcp.mjs";
import { createCloudflareAnalytics } from "../shared/cloudflare.mjs";
import { cleanName, createBetaStore } from "../shared/betaStore.mjs";
import { createFixStore } from "../shared/fixStore.mjs";
import { STAGE_FAILED, STAGE_KILLED, STAGE_OUTCOMES, stageStarted } from "../shared/stageReport.mjs";
import { createGpStore } from "../shared/gpStore.mjs";
import { VIEWER_BGS, VIEWER_FAILS } from "../shared/viewerReport.mjs";
import { SIGNIN_PAGE_HEADERS, isLocal, log, readJsonBody, sameOriginJson, send } from "../shared/http.mjs";

/** how far a Grand Prix test event's clock may be moved, either way (src/stage/gp/season.ts ignores more), and how many there may be
 *  (services/gp/server.mjs reads that many) */
const GP_CLOCK_MAX_MS = 60 * 86_400_000;
const GP_TEST_EVENTS_MAX = 10;

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), "public");
const SIGNER = "hasu-asset-signer";
const LOADS_MAX = 5000;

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

const TAB_END_HOWS = new Set(["killed", "killed-hidden", "discarded"]);

/**
 * The signer's tab-end events (src/tabEnds.ts: a page that ended without closing, counted by the next page in its
 * tab) against the load reports (visits) -> per page: how many were killed on screen, killed in the background or
 * discarded, by device, OS and browser (visits: the load reports of the same classes from clients that report ends),
 * for the pages killed on screen how long they had run, how soon the tab came back, the JS heap (Chrome) and the
 * parts read, where they were (part or live), and the latest ones.
 */
export function summarizeTabEnds(entries) {
  const pages = {};
  const page = (name) => (pages[name] ??= { visits: 0, ends: { killed: 0, "killed-hidden": 0, discarded: 0 }, groups: {}, ran: [], gap: [], heap: [], parts: [], ids: {}, recent: [] });
  const group = (p, r) => (p.groups[`${r.device ?? "?"}\t${r.os ?? "?"}\t${r.browser ?? "?"}`] ??= { visits: 0, killed: 0, "killed-hidden": 0, discarded: 0 });
  for (const e of entries) {
    const r = e.jsonPayload;
    // visits from clients that report tab ends (they send `browser`, since 2026-12-18)
    if (r?.event === "load-report" && r.page && r.browser) {
      const p = page(r.page);
      p.visits++;
      group(p, r).visits++;
    } else if (r?.event === "tab-end" && r.page && TAB_END_HOWS.has(r.how)) {
      const p = page(r.page);
      p.ends[r.how]++;
      group(p, r)[r.how]++;
      if (r.how === "killed") {
        if (Number.isFinite(r.ranS)) p.ran.push(r.ranS);
        if (Number.isFinite(r.gapS)) p.gap.push(r.gapS);
        if (Number.isFinite(r.heapMB)) p.heap.push(r.heapMB);
        if (Number.isFinite(r.parts)) p.parts.push(r.parts);
        if (r.id) p.ids[r.id] = (p.ids[r.id] ?? 0) + 1;
      }
      p.recent.push({ t: e.timestamp, how: r.how, id: r.id, line: r.line, ranS: r.ranS, device: r.device, os: r.os, browser: r.browser });
    }
  }
  return Object.fromEntries(
    Object.entries(pages).map(([name, p]) => [name, {
      visits: p.visits,
      ends: p.ends,
      groups: Object.entries(p.groups)
        .map(([key, g]) => {
          const [device, os, browser] = key.split("\t");
          return { device, os, browser, ...g };
        })
        .sort((a, b) => b.killed - a.killed || b.visits - a.visits),
      killed: { ranS: percentile(p.ran, 50), gapS: percentile(p.gap, 50), heapMB: percentile(p.heap, 50), parts: percentile(p.parts, 50) },
      ids: Object.entries(p.ids).map(([id, n]) => ({ id, n })).sort((a, b) => b.n - a.n).slice(0, 10),
      recent: p.recent.sort((a, b) => Date.parse(b.t) - Date.parse(a.t)).slice(0, 15),
    }])
  );
}

/**
 * The signer's load-report events (#197, services/asset-signer/loadReport.mjs) -> per page (story, live):
 * time to the first line / frame at p50 and p95 (loads that got there with the page in front all along), how
 * many left before it or were backgrounded meanwhile, split by
 * device and connection type, by browser cache (cold: the site's JS was downloaded), over time (every visit as a
 * point, and p50/p95 per `loadBucketMs` bucket), per part or live, and per asset kind (the medians of busy time,
 * when the last one arrived, and bytes).
 */
export function summarizeLoads(entries, days, now) {
  const pages = {};
  const step = loadBucketMs(days);
  const first = Math.floor((now - days * 86_400_000) / step) * step;
  const nBuckets = Math.ceil((now - first) / step);
  for (const e of entries) {
    const r = e.jsonPayload;
    if (r?.event !== "load-report" || !r.page || !Number.isFinite(r.ms)) continue;
    const pg = (pages[r.page] ??= { loads: 0, ms: [], groups: {}, cache: {}, buckets: Array.from({ length: nBuckets }, () => []), points: [], ids: {}, kinds: {}, astc: 0, stalled: 0, left: 0, hidden: 0 });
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
    const t = Date.parse(e.timestamp);
    pg.buckets[Math.floor((t - first) / step)]?.push(r.ms);
    pg.points.push([t, r.ms, r.device === "phone" ? "p" : r.device === "tablet" ? "t" : "d"]);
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
        step,
        series: pg.buckets.map((ms, i) => ({ t: first + i * step, ...stats(ms) })),
        points: pg.points.sort((a, b) => a[0] - b[0]),
        ids: Object.entries(pg.ids).map(([id, ms]) => ({ id, ...stats(ms) })).sort((a, b) => b.n - a.n).slice(0, 15),
        kinds: Object.fromEntries(
          Object.entries(pg.kinds).map(([k, v]) => [k, { n: v.n, ms: percentile(v.ms, 50), end: percentile(v.end, 50), bytes: percentile(v.bytes, 50) }])
        ),
      }];
    })
  );
}

/** The Loads chart's p50/p95 buckets: an hour for a day, 3 h up to 3 days, 6 h up to a week, then a day. */
export const loadBucketMs = (days) => (days <= 1 ? 1 : days <= 3 ? 3 : days <= 7 ? 6 : 24) * 3_600_000;

/**
 * The signer's read-report events -> per story part: readers (one per page load and part: the last of its reports),
 * how far they got (the median furthest line, as a share of the part), how many finished it, the median minutes,
 * and, for readers who started at line 1, the share still reading at each tenth of the part.
 */
export function summarizeReading(entries) {
  const last = new Map();
  for (const e of entries) {
    const r = e.jsonPayload;
    if (r?.event !== "read-report" || !r.part || !r.s || !(r.lines > 0)) continue;
    const key = `${r.s}\t${r.part}`;
    const prev = last.get(key);
    if (!prev || (r.n ?? 0) > (prev.n ?? 0)) last.set(key, r);
  }
  const parts = {};
  const devices = {};
  for (const r of last.values()) {
    const p = (parts[r.part] ??= { readers: 0, fromStart: 0, finished: 0, reach: [], secs: [], curve: Array(11).fill(0) });
    const share = Math.min(1, r.max / r.lines);
    const finished = r.max >= r.lines;
    p.readers++;
    p.reach.push(share);
    if (Number.isFinite(r.secs)) p.secs.push(r.secs);
    if (finished) p.finished++;
    if ((r.start ?? 1) <= 1) {
      p.fromStart++;
      for (let i = 0; i <= 10; i++) if (share >= i / 10) p.curve[i]++;
    }
    const d = (devices[r.device ?? "desktop"] ??= { readers: 0, finished: 0, reach: [] });
    d.readers++;
    d.reach.push(share);
    if (finished) d.finished++;
  }
  return {
    readers: last.size,
    devices: Object.fromEntries(Object.entries(devices).map(([k, d]) => [k, { readers: d.readers, finished: d.finished, reach: percentile(d.reach, 50) }])),
    parts: Object.entries(parts)
      .map(([part, p]) => ({
        part,
        readers: p.readers,
        fromStart: p.fromStart,
        finished: p.finished,
        reach: percentile(p.reach, 50),
        minutes: p.secs.length ? percentile(p.secs, 50) / 60 : null,
        curve: p.curve.map((n) => (p.fromStart ? n / p.fromStart : null)),
      }))
      .sort((a, b) => b.readers - a.readers),
  };
}

/** the gacha report's histogram bounds (ms), as services/asset-signer/loadReport.mjs GACHA_BUCKETS */
const GACHA_BUCKETS = [100, 250, 500, 1000, 2000, 5000, 10000];

/** A percentile from a merged histogram: linear within the bin it falls in (the last bin, open-ended, reads its floor). */
export function histPercentile(h, p) {
  const total = h.reduce((a, b) => a + b, 0);
  if (!total) return null;
  const target = (p / 100) * total;
  let seen = 0;
  for (let i = 0; i < h.length; i++) {
    if (seen + h[i] >= target && h[i]) {
      const lo = i === 0 ? 0 : GACHA_BUCKETS[i - 1];
      const hi = GACHA_BUCKETS[i] ?? lo;
      return Math.round(lo + (hi - lo) * ((target - seen) / h[i]));
    }
    seen += h[i];
  }
  return GACHA_BUCKETS.at(-1);
}

/**
 * The signer's gacha-report events (#156, src/gacha/telemetry.ts) -> per site (the page's host: the site, the beta):
 * page loads (one per tag `s`: its last, cumulative report), pulls and cards; per load kind (BGM, voices, the
 * animation's data and textures, card art, movies, …) how many, how many failed or were cut off, the bytes, and the
 * time at p50 / p95 (from the merged histograms); per wait the loading pill covered, how many, how often it showed
 * (over 200 ms), how many were left mid-way, and the time at p50 / p95; and both by device.
 */
export function summarizeGacha(entries) {
  const last = new Map();
  for (const e of entries) {
    const r = e.jsonPayload;
    if (r?.event !== "gacha-report" || !r.s) continue;
    const key = `${r.site ?? ""}\t${r.s}`;
    const prev = last.get(key);
    if (!prev || (r.n ?? 0) > (prev.n ?? 0)) last.set(key, r);
  }
  const bins = () => Array(GACHA_BUCKETS.length + 1).fill(0);
  const add = (into, h) => h?.forEach((v, i) => (into[i] += v || 0));
  const sites = {};
  for (const r of last.values()) {
    const site = (sites[r.site ?? "unknown"] ??= { visits: 0, pulls: 0, cards: 0, devices: {}, loads: {}, waits: {} });
    site.visits++;
    site.pulls += r.pulls ?? 0;
    site.cards += r.cards ?? 0;
    site.devices[r.device ?? "desktop"] = (site.devices[r.device ?? "desktop"] ?? 0) + 1;
    for (const [k, l] of Object.entries(r.loads ?? {})) {
      const t = (site.loads[k] ??= { n: 0, ok: 0, err: 0, ab: 0, bytes: 0, h: bins() });
      t.n += l.n ?? 0;
      t.ok += l.ok ?? 0;
      t.err += l.err ?? 0;
      t.ab += l.ab ?? 0;
      t.bytes += l.bytes ?? 0;
      add(t.h, l.h);
    }
    for (const [k, w] of Object.entries(r.waits ?? {})) {
      const t = (site.waits[`${k}\t${r.device ?? "desktop"}`] ??= { n: 0, shown: 0, ab: 0, h: bins() });
      const all = (site.waits[`${k}\tall`] ??= { n: 0, shown: 0, ab: 0, h: bins() });
      for (const x of [t, all]) {
        x.n += w.n ?? 0;
        x.shown += w.shown ?? 0;
        x.ab += w.ab ?? 0;
        add(x.h, w.h);
      }
    }
  }
  return Object.fromEntries(
    Object.entries(sites).map(([site, v]) => [
      site,
      {
        visits: v.visits,
        pulls: v.pulls,
        cards: v.cards,
        devices: v.devices,
        loads: Object.entries(v.loads)
          .map(([kind, t]) => ({ kind, n: t.n, ok: t.ok, err: t.err, ab: t.ab, bytes: t.bytes, p50: histPercentile(t.h, 50), p95: histPercentile(t.h, 95) }))
          .sort((a, b) => b.bytes - a.bytes || b.n - a.n),
        waits: Object.entries(v.waits)
          .map(([key, t]) => {
            const [wait, device] = key.split("\t");
            return { wait, device, n: t.n, shown: t.shown, ab: t.ab, p50: histPercentile(t.h, 50), p95: histPercentile(t.h, 95) };
          })
          .sort((a, b) => (a.wait === b.wait ? (a.device === "all" ? -1 : b.device === "all" ? 1 : a.device.localeCompare(b.device)) : a.wait.localeCompare(b.wait))),
      },
    ])
  );
}

const LOCAL_SITE = /^(localhost|127\.0\.0\.1)$/;

/**
 * The signer's viewer-report events (the character viewer) -> visits (the reports sent when a page is hidden or
 * closed, `crash: null`), by device and site, the median time open; per background kind the picks in total, per visit
 * and the share of visits that picked it; the share of visits that uploaded their own picture; per failure the count
 * and the share of visits it hit; and the crashes (the extra report sent at once when the page crashes), the latest
 * first. Reports from localhost pages are left out (the signer drops them too).
 */
export function summarizeViewer(entries) {
  let visits = 0;
  let uploaders = 0;
  let uploads = 0;
  const secs = [];
  const devices = {};
  const sites = {};
  const bg = Object.fromEntries(VIEWER_BGS.map((k) => [k, { picks: 0, visits: 0 }]));
  const fails = Object.fromEntries(VIEWER_FAILS.map((k) => [k, { count: 0, visits: 0 }]));
  const crashes = [];
  for (const e of entries) {
    const r = e.jsonPayload;
    if (r?.event !== "viewer-report" || r.page !== "characters" || LOCAL_SITE.test(r.site ?? "")) continue;
    if (r.crash) {
      crashes.push({ t: e.timestamp, message: String(r.crash), device: r.device, secs: r.secs, site: r.site });
      continue;
    }
    visits++;
    bump(devices, r.device ?? "desktop");
    bump(sites, r.site ?? "?");
    if (Number.isFinite(r.secs)) secs.push(r.secs);
    for (const k of VIEWER_BGS) {
      const n = Number(r.bg?.[k]) || 0;
      bg[k].picks += n;
      if (n > 0) bg[k].visits++;
    }
    const up = Number(r.ownUploads) || 0;
    uploads += up;
    if (up > 0) uploaders++;
    for (const k of VIEWER_FAILS) {
      const n = Number(r.fails?.[k]) || 0;
      fails[k].count += n;
      if (n > 0) fails[k].visits++;
    }
  }
  return {
    visits,
    devices,
    sites,
    secs: percentile(secs, 50),
    bg,
    uploads,
    uploaders,
    fails,
    crashCount: crashes.length,
    crashes: crashes.sort((a, b) => Date.parse(b.t) - Date.parse(a.t)).slice(0, 30),
  };
}

/**
 * The signer's stage-report events (School Idol Stage, src/stage/telemetry.ts on the idol-stage slice) -> runs (one per
 * tag `s`: its last report), by how they ended; the load time (Play to the Start button) at p50 / p95; per device the
 * runs, how many started and were cleared, the load time, over runs played 10 s or more the median frame rate and share
 * of slow frames (over 50 ms) and how many had a frame over 250 ms, and the ones reloaded or killed mid-live; the most
 * played stages (per mode) and songs (runs started, cleared, missed) and the cards most decks had; the runs that failed
 * (didn't load, killed) and those with a script error or a lost WebGL context; and the latest of both, newest first.
 * Localhost is left out (the signer drops it too).
 */
const STAGE_LOADED = (r) => Number.isFinite(r.loadMs) && r.outcome !== "load-failed" && r.outcome !== "left-loading";
export function summarizeStage(entries) {
  const last = new Map();
  for (const e of entries) {
    const r = e.jsonPayload;
    if (r?.event !== "stage-report" || r.page !== "stage" || !r.s || LOCAL_SITE.test(r.site ?? "")) continue;
    const key = `${r.site ?? ""}\t${r.s}`;
    const prev = last.get(key);
    // entries come newest first: on a tie the newer stays
    if (!prev || (r.n ?? 0) > (prev.r.n ?? 0)) last.set(key, { r, t: e.timestamp });
  }
  const outcomes = Object.fromEntries(STAGE_OUTCOMES.map((o) => [o, 0]));
  const sites = {};
  const loadMs = [];
  const devices = {};
  const stages = new Map();
  const songs = new Map();
  const cards = {};
  const failures = [];
  let started = 0;
  let failed = 0;
  let troubled = 0;
  for (const { r, t } of last.values()) {
    if (r.outcome in outcomes) outcomes[r.outcome]++;
    bump(sites, r.site ?? "?");
    const d = (devices[r.device ?? "desktop"] ??= { runs: 0, started: 0, cleared: 0, missed: 0, load: [], timed: 0, fps: [], slow: [], long: 0, reloaded: 0, killed: 0 });
    d.runs++;
    if (STAGE_LOADED(r)) loadMs.push(r.loadMs), d.load.push(r.loadMs);
    const on = stageStarted(r);
    if (on) {
      started++;
      d.started++;
      if (r.outcome === "cleared") d.cleared++;
      if (r.outcome === "missed") d.missed++;
      if (r.outcome === "reloaded") d.reloaded++;
      if (STAGE_KILLED.includes(r.outcome)) d.killed++;
      // frames need a few seconds of play (a short run is mostly the first frames' warm-up)
      if (r.frames > 0 && r.secs >= 10) {
        d.timed++;
        d.fps.push(r.frames / r.secs);
        d.slow.push((r.slow ?? 0) / r.frames);
        if (r.long > 0) d.long++;
      }
      for (const [map, id, key, extra] of [[stages, r.stage, `${r.mode ?? ""}\t${r.stage}`, { mode: r.mode }], [songs, r.song, r.song, {}]]) {
        if (id == null) continue;
        const x = map.get(key) ?? { id, ...extra, runs: 0, cleared: 0, missed: 0 };
        x.runs++;
        if (r.outcome === "cleared") x.cleared++;
        if (r.outcome === "missed") x.missed++;
        map.set(key, x);
      }
      for (const c of new Set(r.deck ?? [])) if (c) bump(cards, c);
    }
    const isFailed = STAGE_FAILED.includes(r.outcome);
    const isTroubled = r.errors > 0 || r.glLost === true;
    if (isFailed) failed++;
    if (isTroubled) troubled++;
    if (isFailed || isTroubled) {
      failures.push({
        t, outcome: r.outcome, phase: r.phase, step: r.step, error: r.error, errors: r.errors, glLost: r.glLost, at: r.t,
        stage: r.stage, song: r.song, device: r.device, os: r.os, browser: r.browser, site: r.site,
      });
    }
  }
  const top = (map) => [...map.values()].sort((a, b) => b.runs - a.runs).slice(0, 15);
  return {
    runs: last.size,
    started,
    outcomes,
    failedOutcomes: STAGE_FAILED,
    sites,
    loadP50: percentile(loadMs, 50),
    loadP95: percentile(loadMs, 95),
    devices: Object.fromEntries(
      Object.entries(devices).map(([k, d]) => [k, {
        runs: d.runs, started: d.started, cleared: d.cleared, missed: d.missed,
        loadP50: percentile(d.load, 50), loadP95: percentile(d.load, 95),
        timed: d.timed, fps: percentile(d.fps, 50), slow: percentile(d.slow, 50), long: d.long, reloaded: d.reloaded, killed: d.killed,
      }])
    ),
    stages: top(stages),
    songs: top(songs),
    cards: Object.entries(cards).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([id, runs]) => ({ id: Number(id), runs })),
    failed,
    troubled,
    failureCount: failures.length,
    failures: failures.sort((a, b) => Date.parse(b.t) - Date.parse(a.t)).slice(0, 30),
  };
}

/**
 * The repo's pull requests merged into main since `sinceMs`, newest first ({ number, title, url, mergedAt }), from GitHub's
 * public API (the repo is public: no token; 60 requests an hour per IP, so callers cache it).
 */
export function createGithubPrs({ repo = "coolguy5530/hasu-web-reader", fetchImpl = globalThis.fetch } = {}) {
  return async function mergedPrs(sinceMs) {
    const out = [];
    for (let page = 1; page <= 10; page++) {
      const res = await fetchImpl(`https://api.github.com/repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "hasu-admin" },
        signal: AbortSignal.timeout(8000), // a hung GitHub mustn't hold up the Loads tab
      });
      if (!res.ok) throw new Error(`GitHub pulls: HTTP ${res.status}`);
      const batch = await res.json();
      for (const pr of batch) {
        const merged = pr.merged_at ? Date.parse(pr.merged_at) : 0;
        // into main only: what reached the site (side branches' merges never deployed)
        if (merged >= sinceMs && pr.base?.ref === "main") out.push({ number: pr.number, title: pr.title, url: pr.html_url, mergedAt: pr.merged_at });
      }
      // sorted by last update, which is at or after the merge: once a page ends before the window, the rest do too
      if (batch.length < 100 || Date.parse(batch.at(-1).updated_at) < sinceMs) break;
    }
    return out.sort((a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt));
  };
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
  mergedPrs = async () => [],
  beta = null,
  betaSiteUrl = "",
  fixes = null,
  /** the Live Grand Prix's bucket (../shared/gpStore.mjs), and its service's address (GP_URL) */
  gp = null,
  gpUrl = "",
  /** the assets' traffic on Cloudflare and R2 (../shared/cloudflare.mjs), or null where no analytics token is set */
  cloudflare = null,
  fetchImpl = globalThis.fetch,
  previewUrl = "",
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
    const [openEntries, requests, latency, instances, storage, cf] = await Promise.all([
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
      // the assets on R2 since the switch (2026-12-30, #753): what the Cloud CDN's numbers were
      cloudflare ? settle(cloudflare.traffic({ from: clock() - days * 86_400_000, to: clock() })) : null,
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
      cf,
    };
  });

  const loads = cached(120_000, async (days) => {
    const entries = await logEntries(
      `${signerLogs} AND (jsonPayload.event="load-report" OR jsonPayload.event="tab-end") AND timestamp>="${since(days)}"`,
      { max: LOADS_MAX } // a few entries.list pages: the Logging API allows 60 reads a minute per project
    );
    return {
      generatedAt: new Date(clock()).toISOString(), days, capped: entries.length >= LOADS_MAX,
      pages: summarizeLoads(entries, days, clock()), tabEnds: summarizeTabEnds(entries),
    };
  });

  // merged PRs, marked on the Loads chart: one read of the last 30 days, every 10 minutes (a failure too, so a
  // rate-limited GitHub isn't asked again on every view), cut to the window asked for
  const prs = cached(600_000, () =>
    mergedPrs(clock() - 30 * 86_400_000).catch((e) => {
      log("WARNING", `GitHub read failed: ${e.message}`, { event: "admin-read" });
      return { error: e.message };
    })
  );
  const prsSince = async (days) => {
    const all = await prs("all");
    if (!Array.isArray(all)) return all;
    const since = clock() - days * 86_400_000;
    return all.filter((p) => Date.parse(p.mergedAt) >= since);
  };

  const reading = cached(120_000, async (days) => {
    const entries = await logEntries(
      `${signerLogs} AND jsonPayload.event="read-report" AND timestamp>="${since(days)}"`,
      { max: LOADS_MAX }
    );
    return { generatedAt: new Date(clock()).toISOString(), days, capped: entries.length >= LOADS_MAX, ...summarizeReading(entries) };
  });

  const gacha = cached(120_000, async (days) => {
    const entries = await logEntries(`${signerLogs} AND jsonPayload.event="gacha-report" AND timestamp>="${since(days)}"`, { max: LOADS_MAX });
    return { generatedAt: new Date(clock()).toISOString(), days, capped: entries.length >= LOADS_MAX, sites: summarizeGacha(entries) };
  });

  const viewer = cached(120_000, async (days) => {
    const entries = await logEntries(
      `${signerLogs} AND jsonPayload.event="viewer-report" AND timestamp>="${since(days)}"`,
      { max: LOADS_MAX }
    );
    return { generatedAt: new Date(clock()).toISOString(), days, capped: entries.length >= LOADS_MAX, ...summarizeViewer(entries) };
  });

  const stage = cached(120_000, async (days) => {
    const entries = await logEntries(`${signerLogs} AND jsonPayload.event="stage-report" AND timestamp>="${since(days)}"`, { max: LOADS_MAX });
    return { generatedAt: new Date(clock()).toISOString(), days, capped: entries.length >= LOADS_MAX, ...summarizeStage(entries) };
  });

  const events = cached(30_000, async (hours, minSeverity) => {
    // Signer logs at minSeverity and up (excluding per-request access logs, the load, read and gacha reports, the Loads,
    // Reading and Gacha tabs', and the viewer and stage reports where nothing failed, the Viewer and Stage tabs'), plus
    // admin sign-in/error audit logs
    const entries = await logEntries(
      `resource.type="cloud_run_revision" AND timestamp>="${since(hours / 24)}" AND (` +
        `(resource.labels.service_name="${SIGNER}" AND NOT logName="projects/${project}/logs/run.googleapis.com%2Frequests" AND NOT jsonPayload.event="load-report" AND NOT jsonPayload.event="read-report" AND NOT jsonPayload.event="gacha-report" AND NOT (jsonPayload.event="viewer-report" AND severity<WARNING) AND NOT (jsonPayload.event="stage-report" AND severity<WARNING) AND severity>=${minSeverity}) OR ` +
        `(resource.labels.service_name="hasu-admin" AND jsonPayload.event:"admin-") OR ` +
        `(resource.labels.service_name="hasu-beta" AND jsonPayload.event:"beta-"))`,
      { max: 300 }
    );
    return entries.map((e) => ({
      timestamp: e.timestamp,
      severity: e.severity,
      trace: e.trace,
      ...(e.jsonPayload || (e.textPayload ? { message: e.textPayload } : {})),
    }));
  });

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
        res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache", ...SIGNIN_PAGE_HEADERS });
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
        const [l, p] = await Promise.all([loads(`d${days}`, days), prsSince(days)]);
        return send(res, 200, { ...l, prs: p });
      }
      if (req.method === "GET" && path === "/api/reading") {
        const days = Math.min(30, Math.max(1, Number(url.searchParams.get("days")) || 7));
        return send(res, 200, await reading(`d${days}`, days));
      }
      if (req.method === "GET" && path === "/api/gacha") {
        const days = Math.min(30, Math.max(1, Number(url.searchParams.get("days")) || 7));
        return send(res, 200, await gacha(`d${days}`, days));
      }
      if (req.method === "GET" && path === "/api/viewer") {
        const days = Math.min(30, Math.max(1, Number(url.searchParams.get("days")) || 7));
        return send(res, 200, await viewer(`d${days}`, days));
      }
      if (req.method === "GET" && path === "/api/stage") {
        const days = Math.min(30, Math.max(1, Number(url.searchParams.get("days")) || 7));
        return send(res, 200, await stage(`d${days}`, days));
      }
      if (req.method === "GET" && path === "/api/events") {
        const hours = Math.min(24 * 30, Math.max(1, Number(url.searchParams.get("hours")) || 72));
        const sev = ["DEFAULT", "INFO", "WARNING", "ERROR"].includes(url.searchParams.get("severity")) ? url.searchParams.get("severity") : "WARNING";
        return send(res, 200, { events: await events(`${hours}:${sev}`, hours, sev) });
      }

      // the Live Grand Prix (docs/grand-prix.md): its seasons' boards, and players left off the rankings (../shared/gpStore.mjs)
      if (path === "/api/gp" || path.startsWith("/api/gp/")) {
        if (!gp) return send(res, 503, { error: "GP_BUCKET isn't set on this service" });
        if (req.method === "GET" && path === "/api/gp") return send(res, 200, await gp.overview());
        // the schedule as the service sees it (its /schedule: the anniversaries, the test events on their clocks, every Grand Prix)
        if (req.method === "GET" && path === "/api/gp/schedule") {
          let schedule = null;
          try {
            const r = gpUrl ? await fetchImpl(`${gpUrl}/schedule`, { signal: AbortSignal.timeout(10_000) }) : null;
            schedule = r?.ok ? await r.json() : null;
          } catch {
            // (the service didn't answer: the tab says so)
          }
          return send(res, 200, { schedule, events: await gp.events() });
        }
        // test events (docs/grand-prix.md): add one, move its clock, take it off the banner or put it back, delete it
        if (req.method === "POST" && path === "/api/gp/events") {
          if (!sameOriginJson(req)) return send(res, 403, { error: "bad request origin" });
          const b = await readJsonBody(req);
          const keyOf = (e) => `${e.gp}-p${e.first}`;
          const refuse = (status, error) => {
            throw Object.assign(new Error(error), { status });
          };
          let events;
          try {
            events = await gp.editEvents((list) => {
              if (b.action === "add") {
                if (!Number.isInteger(b.gp) || b.gp < 800000 || b.gp > 899999) refuse(400, "a personal Grand Prix's id");
                if (typeof b.first !== "string" || !/^\d{4}-\d\d-\d\d$/.test(b.first) || Number.isNaN(Date.parse(b.first))) refuse(400, "a first day, YYYY-MM-DD");
                if (list.some((e) => keyOf(e) === keyOf(b))) refuse(409, "That test event is already scheduled.");
                if (list.length >= GP_TEST_EVENTS_MAX) refuse(409, `At most ${GP_TEST_EVENTS_MAX} test events: delete one first.`);
                return [...list, { gp: b.gp, first: b.first, offsetMs: 0, by: email, at: new Date(clock()).toISOString() }];
              }
              const one = list.find((e) => keyOf(e) === b.key);
              if (!one) refuse(404, "No such test event.");
              if (b.action === "delete") return list.filter((e) => e !== one);
              if (b.action === "off") {
                if (typeof b.off !== "boolean") refuse(400, "off: true or false");
                return list.map((e) => (e === one ? { ...e, off: b.off } : e));
              }
              if (b.action === "clock") {
                if (!Number.isInteger(b.offsetMs) || Math.abs(b.offsetMs) > GP_CLOCK_MAX_MS) refuse(400, "offsetMs: whole ms, within 60 days");
                return list.map((e) => (e === one ? { ...e, offsetMs: b.offsetMs } : e));
              }
              refuse(400, "action: add, clock, off or delete");
            });
          } catch (e) {
            if (e.status && e.status < 500) return send(res, e.status, { error: e.message });
            throw e;
          }
          log("NOTICE", `grand prix test events: ${b.action} by ${email}`, { event: "admin-gp-events", email, action: b.action, key: b.key ?? `${b.gp}-p${b.first}`, offsetMs: b.offsetMs, off: b.off });
          return send(res, 200, { events });
        }
        if (req.method === "POST" && path === "/api/gp/hidden") {
          if (!sameOriginJson(req)) return send(res, 403, { error: "bad request origin" });
          const { user, hidden } = await readJsonBody(req);
          if (typeof user !== "string" || !/^[\w-]{1,40}$/.test(user) || typeof hidden !== "boolean") return send(res, 400, { error: "a player id and hidden: true or false" });
          const list = await gp.setHidden(user, hidden);
          log("NOTICE", `grand prix player ${hidden ? "hidden" : "shown"} by ${email}`, { event: "admin-gp-hidden", email, user, hidden });
          return send(res, 200, { hidden: list });
        }
        return send(res, 404, { error: "not found" });
      }
      // the beta lane (docs/beta.md): its tester list and feedback reports, in the beta bucket
      if (path.startsWith("/api/beta/")) {
        if (!beta) return send(res, 503, { error: "BETA_BUCKET isn't set on this service" });
        if (req.method === "GET" && path === "/api/beta/testers") return send(res, 200, { testers: await beta.testers(), siteUrl: betaSiteUrl });
        if (req.method === "POST" && path === "/api/beta/testers") {
          if (!sameOriginJson(req)) return send(res, 403, { error: "bad request origin" });
          const { add, remove } = await readJsonBody(req);
          if (add != null && !cleanName(add)) return send(res, 400, { error: "Give a name of 1 to 40 characters." });
          // the log names who was removed: the id means nothing once they're off the list
          const removed = remove ? (await beta.testers()).find((t) => t.id === remove)?.name || remove : undefined;
          let testers;
          try {
            testers = await beta.editTesters({ add, remove });
          } catch (e) {
            if (e.status === 409) return send(res, 409, { error: e.message });
            throw e;
          }
          log("NOTICE", `beta testers edited by ${email}`, { event: "admin-beta-testers", email, add: add || undefined, remove: removed });
          return send(res, 200, { testers, siteUrl: betaSiteUrl });
        }
        if (req.method === "GET" && path === "/api/beta/feedback") return send(res, 200, await beta.reports());
        const shot = /^\/api\/beta\/feedback\/([^/]+)\.jpg$/.exec(path);
        if (req.method === "GET" && shot) {
          const got = await beta.screenshot(shot[1]);
          if (!got) return send(res, 404, { error: "not found" });
          res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400" });
          return res.end(Buffer.from(await got.arrayBuffer()));
        }
        const one = /^\/api\/beta\/feedback\/([^/]+)$/.exec(path);
        if (req.method === "POST" && one) {
          if (!sameOriginJson(req)) return send(res, 403, { error: "bad request origin" });
          const report = await beta.updateReport(one[1], await readJsonBody(req));
          return report ? send(res, 200, report) : send(res, 404, { error: "not found" });
        }
      }
      // viewers' karaoke fixes (docs/live-viewer.md, "Fixes from viewers"), in the fixes bucket
      if (path.startsWith("/api/fixes")) {
        if (!fixes) return send(res, 503, { error: "FIXES_BUCKET isn't set on this service" });
        if (req.method === "GET" && path === "/api/fixes") return send(res, 200, { ...(await fixes.reports()), previewUrl });
        const one = /^\/api\/fixes\/([^/]+)$/.exec(path);
        if (req.method === "POST" && one) {
          if (!sameOriginJson(req)) return send(res, 403, { error: "bad request origin" });
          const { action, to, group } = await readJsonBody(req);
          const ids = Array.isArray(group) ? group.filter((g) => typeof g === "string").slice(0, 500) : null;
          const report = await fixes.review(one[1], { action, to: typeof to === "number" ? to : undefined, by: email, group: ids });
          if (!report) return send(res, 404, { error: "not found" });
          log("NOTICE", `karaoke fix ${one[1]} ${report.status} by ${email}`, { event: "admin-karaoke-fix", email, id: one[1], status: report.status });
          return send(res, 200, report);
        }
      }
      return send(res, 404, { error: "not found" });
    } catch (e) {
      log("ERROR", `admin request failed: ${e.message}`, { event: "admin-error", path, error: e.message, stack: e.stack });
      if (!res.headersSent) send(res, e.status || 502, { error: e.status ? e.message : "upstream failed" });
    }
  };
}

/** The Overview's R2 part, or null: a missing or unusable token loses that part, never the whole site. */
function cloudflareFromEnv(env = process.env) {
  const token = (env.CF_ANALYTICS_TOKEN || "").trim();
  if (!token) return null;
  try {
    return createCloudflareAnalytics({ token });
  } catch (e) {
    log("WARNING", `no Cloudflare analytics: ${e.message}`, { event: "admin-read" });
    return null;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const project = process.env.PROJECT_ID || "hasu-archive";
  const getAccessToken = createMetadataAuth();
  const sessionSecret = process.env.SESSION_SECRET || "";
  if (sessionSecret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  const allowlist = parseAllowlist(process.env.ALLOWED_EMAILS);
  if (!allowlist.size) throw new Error("ALLOWED_EMAILS is empty");
  // the beta bucket, or for local runs BETA_LOCAL_DIR, a folder standing in for it (../shared/dirStorage.mjs)
  const localDir = process.env.NODE_ENV !== "production" && process.env.BETA_LOCAL_DIR;
  const betaStorage = localDir
    ? (await import("../shared/dirStorage.mjs")).createDirStorage(localDir)
    : process.env.BETA_BUCKET && createStorage({ bucket: process.env.BETA_BUCKET, getAccessToken });
  // the karaoke fixes bucket, or for local runs FIXES_LOCAL_DIR
  const fixesDir = process.env.NODE_ENV !== "production" && process.env.FIXES_LOCAL_DIR;
  const fixesStorage = fixesDir
    ? (await import("../shared/dirStorage.mjs")).createDirStorage(fixesDir)
    : process.env.FIXES_BUCKET && createStorage({ bucket: process.env.FIXES_BUCKET, getAccessToken });
  // the Live Grand Prix's bucket, or for local runs GP_LOCAL_DIR
  const gpDir = process.env.NODE_ENV !== "production" && process.env.GP_LOCAL_DIR;
  const gpStorage = gpDir
    ? (await import("../shared/dirStorage.mjs")).createDirStorage(gpDir)
    : process.env.GP_BUCKET && createStorage({ bucket: process.env.GP_BUCKET, getAccessToken });
  const handler = createAdminHandler({
    project,
    clientId: process.env.GOOGLE_CLIENT_ID || "",
    allowlist,
    sessionSecret,
    logEntries: createLogging({ project, getAccessToken }),
    series: createMonitoring({ project, getAccessToken }),
    getKey: createGoogleKeys(),
    mergedPrs: createGithubPrs(),
    beta: betaStorage ? createBetaStore(betaStorage) : null,
    betaSiteUrl: process.env.BETA_SITE_URL || "",
    fixes: fixesStorage ? createFixStore(fixesStorage) : null,
    gp: gpStorage ? createGpStore(gpStorage) : null,
    gpUrl: (process.env.GP_URL || "").replace(/\/+$/, ""),
    cloudflare: cloudflareFromEnv(),
    previewUrl: process.env.KARAOKE_PREVIEW_URL || process.env.BETA_SITE_URL || "",
    devLogin: process.env.NODE_ENV !== "production" && process.env.ADMIN_DEV_LOGIN === "1",
  });
  const port = Number(process.env.PORT) || 8080;
  http.createServer(handler).listen(port, () => log("INFO", `[hasu-admin] listening on :${port}`));
}

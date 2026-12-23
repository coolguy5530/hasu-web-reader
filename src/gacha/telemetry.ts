/**
 * The gacha page's load reports (#156, docs/monitoring.md "Gacha"): what it downloads and how long people wait, for the
 * admin site's Gacha tab. Loads by kind (the BGMs, SEs, voices, the animation's data and textures, the pack, card art,
 * the gift items, banners, the top screen's movie or still, UR movies, the UI, code, data): how many, bytes, a duration
 * histogram, and how many failed or were cut off (a movie left before it could play, the page closed mid-load). Waits:
 * each wait the loading pill covered (loading.tsx), how long, whether the pill showed (over 200 ms), and whether it was
 * left unfinished.
 *
 * One cumulative report goes to the signer's `/gacha-report` each time the page is hidden or closed, tagged with a
 * random word made per page load (never stored), so the admin keeps each page load's last one. Nothing identifies the
 * visitor: the device class, OS, browser family and connection type, as the site's other load reports. Sent from the
 * site and the beta (the admin splits them by host); not from localhost (VITE_LOAD_REPORT_LOCAL=1 to test).
 *
 * Durations and sizes come from the browser's Resource Timing; failures and aborts from the places that see them
 * (`loadFailed`, `loadAborted`).
 */

import { browserFamily, deviceClass } from "../loadReport";

export type LoadKind =
  | "code" | "data" | "anim" | "tex" | "pack" | "card" | "item" | "banner" | "top" | "movie-top" | "movie-ur" | "bgm" | "se" | "voice" | "ui" | "other";
export type WaitKind = "pull" | "card" | "bgm" | "top" | "result";

/** the histograms' upper bounds (ms), as services/asset-signer/loadReport.mjs GACHA_BUCKETS; one more bin past the last */
const BUCKETS = [100, 250, 500, 1000, 2000, 5000, 10000];
const BASE = String(import.meta.env.VITE_ASSET_BASE_URL ?? "").replace(/\/+$/, "");

/** What a URL is, by its path (the gacha's bucket folders: docs/asset-server.md). */
export function loadKind(url: string): LoadKind | null {
  let p: string;
  try {
    p = new URL(url, location.href).pathname;
  } catch {
    return null;
  }
  if (/\.(m?js|css|wasm|tsx?)$/.test(p)) return "code"; // (.ts / .tsx: the dev server's modules)
  if (/\/gacha\/sound\/bgm_/.test(p)) return "bgm";
  if (/\/gacha\/sound\/se_/.test(p)) return "se";
  if (/\/gacha\/(voice|card-voice)\//.test(p)) return "voice";
  if (/\/gacha\/ur-get(-sm)?\//.test(p)) return "movie-ur";
  if (/\/gacha\/top-movie(-sm)?\//.test(p)) return "movie-top";
  if (/\/gacha\/top\//.test(p)) return "top";
  // the select tickets' entries on the top screen: their banners and stills
  if (/\/gacha\/ticket\/top\//.test(p)) return "top";
  if (/\/gacha\/ticket\/banner\//.test(p)) return "banner";
  if (/\/gacha\/anim\/(scene|particles)\.json|\/gacha\/anim-art\/anim-art\.json|\/gacha\/sound\.json/.test(p)) return "anim";
  if (/\/gacha\/(anim|anim-art)\//.test(p)) return "tex";
  if (/\/gacha\/pack\//.test(p)) return "pack";
  if (/\/gacha\/(card|card-full|card-face|frame|skill|icon)\//.test(p)) return "card";
  if (/\/gacha\/item\//.test(p)) return "item";
  if (/\/gacha\/(banner|launcher)\//.test(p)) return "banner";
  if (/\/gacha\/(ui|pop|shop)\//.test(p)) return "ui";
  if (/\/data\/(gacha|cards)/.test(p) || /\.json$/.test(p)) return "data";
  if (/\/gacha\//.test(p)) return "other";
  return null;
}

interface LoadStat { n: number; ok: number; err: number; ab: number; bytes: number; h: number[] }
interface WaitStat { n: number; shown: number; ab: number; h: number[] }

const loads = new Map<LoadKind, LoadStat>();
const waits = new Map<WaitKind, WaitStat>();
const openWaits = new Map<string, { kind: WaitKind; t0: number }>();
const tag = Math.random().toString(36).slice(2, 10).padEnd(8, "0").slice(0, 8);
let seq = 0;
let pulls = 0;
let cards = 0;
let dirty = false;
let started = false;
const t0 = performance.now();

const bin = (ms: number) => {
  const i = BUCKETS.findIndex((b) => ms <= b);
  return i < 0 ? BUCKETS.length : i;
};
const load = (k: LoadKind) => {
  let s = loads.get(k);
  if (!s) loads.set(k, (s = { n: 0, ok: 0, err: 0, ab: 0, bytes: 0, h: Array(BUCKETS.length + 1).fill(0) }));
  return s;
};
const wait = (k: WaitKind) => {
  let s = waits.get(k);
  if (!s) waits.set(k, (s = { n: 0, shown: 0, ab: 0, h: Array(BUCKETS.length + 1).fill(0) }));
  return s;
};

export function reportsOn(): boolean {
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  return !!BASE && typeof navigator.sendBeacon === "function" && (!local || import.meta.env.VITE_LOAD_REPORT_LOCAL === "1");
}

/** A file's path from /gacha/ on, the same for the page's /assets/gacha/… path, the signer's and the CDN's URL. */
const fileKey = (url: string) => {
  try {
    const p = new URL(url, location.href).pathname;
    const i = p.indexOf("/gacha/");
    return i >= 0 ? p.slice(i) : p;
  } catch {
    return url;
  }
};
/** files already counted as failed or cut off, so their Resource Timing entry doesn't count them again as loads */
const counted = new Set<string>();

/** A load that failed (an error event, a fetch that threw, a bad status). */
export function loadFailed(url: string) {
  const k = loadKind(url);
  if (!k) return;
  counted.add(fileKey(url));
  const s = load(k);
  s.n++;
  s.err++;
  dirty = true;
}

/** A load cut off before it finished (a movie left before it could play, the viewer moving on). */
export function loadAborted(url: string) {
  const k = loadKind(url);
  if (!k) return;
  counted.add(fileKey(url));
  const s = load(k);
  s.n++;
  s.ab++;
  dirty = true;
}

/** A picture or movie the page may leave before it shows: report it cut off then (call `shown` once it does). */
export function trackMedia(url: string): { shown: () => void; failed: () => void; leave: () => void } {
  let done = false;
  return {
    shown: () => void (done = true),
    failed: () => {
      if (done) return;
      done = true;
      loadFailed(url);
    },
    leave: () => {
      if (!done) loadAborted(url);
      done = true;
    },
  };
}

/** A wait the loading pill covers began (`id` a task of loading.tsx) or ended. */
export function waitStarted(id: string, kind: WaitKind) {
  if (!openWaits.has(id)) openWaits.set(id, { kind, t0: performance.now() });
}
export function waitEnded(id: string) {
  const w = openWaits.get(id);
  if (!w) return;
  openWaits.delete(id);
  const ms = performance.now() - w.t0;
  const s = wait(w.kind);
  s.n++;
  if (ms > 200) s.shown++;
  s.h[bin(ms)]++;
  dirty = true;
}

/** A pull made (`count` cards). */
export function notePull(count: number) {
  pulls++;
  cards += count;
  dirty = true;
}

function report() {
  // waits still open: counted as left in this report only (the report is cumulative and the admin keeps a page load's
  // last, so a page that comes back from the background and finishes the wait sends it again, finished)
  const reported = new Map<WaitKind, WaitStat>([...waits].map(([k, w]) => [k, { ...w, h: [...w.h] }]));
  for (const w of openWaits.values()) {
    const s = reported.get(w.kind) ?? { n: 0, shown: 0, ab: 0, h: Array(BUCKETS.length + 1).fill(0) };
    s.n++;
    s.ab++;
    reported.set(w.kind, s);
  }
  if ((!dirty && !openWaits.size) || !reportsOn()) return;
  dirty = false;
  const conn = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection;
  const body = {
    v: 1,
    page: "gacha",
    s: tag,
    n: ++seq,
    secs: Math.round((performance.now() - t0) / 1000),
    pulls,
    cards,
    loads: Object.fromEntries(loads),
    waits: Object.fromEntries(reported),
    ...deviceClass(),
    browser: browserFamily(),
    net: conn?.effectiveType,
  };
  try {
    navigator.sendBeacon(`${BASE}/gacha-report`, JSON.stringify(body));
  } catch {
    // too big or refused: this one goes unreported
  }
}

/** Start watching the page's loads (once). */
export function startGachaTelemetry() {
  if (started || typeof PerformanceObserver === "undefined") return;
  started = true;
  const seen = (e: PerformanceResourceTiming) => {
    const k = loadKind(e.name);
    if (!k) return;
    // (already counted by loadFailed / loadAborted, whose entry often has no status: not a second, "ok" load)
    if (counted.has(fileKey(e.name))) return;
    const s = load(k);
    const status = (e as PerformanceResourceTiming & { responseStatus?: number }).responseStatus ?? 0;
    s.n++;
    if (status >= 400) s.err++;
    else s.ok++;
    s.bytes += e.transferSize || e.encodedBodySize || 0;
    s.h[bin(e.duration)]++;
    dirty = true;
  };
  try {
    new PerformanceObserver((list) => list.getEntries().forEach((e) => seen(e as PerformanceResourceTiming))).observe({ type: "resource", buffered: true });
  } catch {
    return;
  }
  // the buffer holds 250 entries by default; a long session with many pulls needs more
  performance.setResourceTimingBufferSize?.(5000);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && report());
  addEventListener("pagehide", report);
}

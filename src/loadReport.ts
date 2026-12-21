/**
 * Real-user load reports (#197): how long the story reader and the choreo viewer take to show their first
 * line or frame on real devices, and where the time goes. One small JSON beacon per visit goes to the
 * signer's `/load-report` (services/asset-signer/loadReport.mjs), which logs it for the admin site's Loads
 * tab (docs/monitoring.md). It's sent 30 s after the first line or frame (so it counts the audio stalls
 * right after), or when the page is hidden after it or closed. Outcomes: "shown"; "hidden", shown but the
 * page was in the background meanwhile (its time includes that, so it's kept out of the percentiles);
 * "left", closed before the first view. A page hidden while loading waits: people switch apps and come back.
 *
 * Bytes: storage.googleapis.com sends no Timing-Allow-Origin, so Resource Timing gives the bucket's files
 * durations but every size reads 0. Then a fetch tap's Content-Length of each cross-origin response stands in
 * (cache hits included; <img> and <audio> loads, which don't use fetch, have none). Where the bucket's entries
 * do carry sizes (the CDN sending the header), those are used and the tap isn't (`bytesFrom`).
 *
 * Earlier pages in the same tab that ended without closing (killed or discarded: src/tabEnds.ts) ride along as `ended`,
 * with how this page was opened (`nav`).
 *
 * Nothing that identifies the visitor is sent: a coarse device class, OS and browser family, viewport and connection
 * type, no user agent or id. Not sent from localhost (VITE_LOAD_REPORT_LOCAL=1 to test), from a page
 * opened in a background tab, or without a signer to send to.
 */

import { assetCdnOrigin } from "./assetSigning";
import { clearTabEnds, pendingTabEnds, watchTabEnds } from "./tabEnds";

type Page = "story" | "live";
type Kind = "js" | "data" | "costume" | "motion" | "audio" | "video" | "stage" | "image" | "other";

const BASE = String(import.meta.env.VITE_ASSET_BASE_URL ?? "").replace(/\/+$/, "");
const AFTER_SHOWN_MS = 30_000;
const MAX_ENTRIES = 5000;

/** What a URL is, by its bucket path (docs/asset-server.md) or extension. */
export function assetKind(url: string): Kind {
  let p: string;
  try {
    p = new URL(url, location.href).pathname;
  } catch {
    return "other";
  }
  if (/\.(m?js|css|wasm)$/.test(p)) return "js";
  if (/\/(3d\/costume|live\/(costume|face|cloth)|pjsk\/3d\/model)\//.test(p)) return "costume";
  if (/\/3d\/(motions|emotions|tears)\/|\/live\/(fes|wm)-[^/]+\/((motion|sub|lip)\/|(expressions|items|moves)\.json)/.test(p)) return "motion";
  if (/\.(m4a|webm|mp3|flac|ogg|opus)$/.test(p)) return "audio";
  if (/\.mp4$/.test(p)) return "video";
  if (/\/(live\/(stage|stage-fx|crowd|prop|item|shadow)|3d\/ppadv|story\/(backgrounds|stills|scene))\//.test(p) ||
    /\/live\/(fes|wm)-[^/]+\/(renderers|dmx|screens|effects|camera|audience|timeline-props)/.test(p)) return "stage";
  if (/\.json$/.test(p)) return "data";
  if (/\.(webp|png|jpe?g|avif|gif|svg)$/.test(p)) return "image";
  return "other";
}

/**
 * Whether reports go out from this page: a signer to send to, sendBeacon, and not localhost (unless testing). Never
 * from the beta build: a few testers' visits would skew the admin site's Loads and Reading for the real site.
 */
export function reportsOn(): boolean {
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  return !__BETA__ && !!BASE &&typeof navigator.sendBeacon === "function" && (!local || import.meta.env.VITE_LOAD_REPORT_LOCAL === "1");
}

/** One beacon to the signer (`path`: /load-report, /read-report); a string body is text/plain, so no preflight. */
export function sendReport(path: string, body: object): boolean {
  try {
    return navigator.sendBeacon(`${BASE}${path}`, JSON.stringify(body));
  } catch {
    return false; // a beacon refused (too big, blocked): this one goes unreported
  }
}

export function deviceClass() {
  const coarse = matchMedia("(pointer: coarse)").matches;
  const device = !coarse ? "desktop" : Math.min(screen.width, screen.height) < 600 ? "phone" : "tablet";
  const ua = navigator.userAgent;
  const os = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "ios"
    : /Android/.test(ua) ? "android"
    : /Mac OS X/.test(ua) ? "mac"
    : /Windows/.test(ua) ? "windows"
    : /Linux|CrOS/.test(ua) ? "linux"
    : "other";
  return { device, os };
}

/** The browser's family, from its user agent (only this word is sent). Every iOS browser is WebKit underneath. */
export function browserFamily(): string {
  const ua = navigator.userAgent;
  return /SamsungBrowser/.test(ua) ? "samsung"
    : /Edg(e|A|iOS)?\//.test(ua) ? "edge"
    : /Firefox\/|FxiOS/.test(ua) ? "firefox"
    : /Chrome\/|CriOS/.test(ua) ? "chrome"
    : /Safari\//.test(ua) ? "safari"
    : "other";
}

interface State {
  page: Page;
  id: string | null;
  shownAt: number | null;
  /** the page was hidden before the first view */
  wasHidden: boolean;
  astc?: boolean;
  timedOut?: boolean;
  sent: boolean;
  timer: number;
  entries: PerformanceResourceTiming[];
  /** cross-origin fetches: start time and Content-Length */
  fetched: { url: string; at: number; bytes: number }[];
  stalls: number;
  stallMs: number;
  netStalls: number;
}

let state: State | null = null;
let observer: PerformanceObserver | null = null;

/** Start measuring this visit (call once, first thing in the entry point). */
export function startLoadReport(page: Page, id: string | null) {
  if (!reportsOn()) return;
  watchTabEnds(page, id); // (a page opened in the background counts the last one's end too, for a later report)
  if (state || document.visibilityState === "hidden") return;
  const s: State = (state = {
    page, id, shownAt: null, wasHidden: false, sent: false, timer: 0, entries: [], fetched: [], stalls: 0, stallMs: 0, netStalls: 0,
  });

  // the observer gets every entry, past the timeline's 250-entry buffer a live fills
  try {
    observer = new PerformanceObserver((list) => {
      if (s.entries.length < MAX_ENTRIES) s.entries.push(...(list.getEntries() as PerformanceResourceTiming[]));
    });
    observer.observe({ type: "resource", buffered: true });
  } catch {
    // no Resource Timing: the report goes without per-kind timings
  }

  const nativeFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const at = performance.now();
    return nativeFetch(input, init).then((res) => {
      const bytes = Number(res.headers.get("content-length"));
      // not blob: URLs (a GLB's embedded textures) or the site's own files (Resource Timing has those)
      if (!s.sent && bytes > 0 && /^https?:/.test(res.url) && !res.url.startsWith(location.origin)) {
        s.fetched.push({ url: res.url, at, bytes });
      }
      return res;
    });
  };

  // audio stalls: a playing, audible element that has to wait for data (not a seek's wait). Media events
  // don't bubble and the mixer's elements aren't in the document, so each element is watched from its play()
  const watched = new WeakSet<HTMLMediaElement>();
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    if (!watched.has(this)) {
      watched.add(this);
      let started = false;
      let waitAt = 0;
      this.addEventListener("playing", () => {
        started = true;
        if (waitAt) s.stallMs += performance.now() - waitAt;
        waitAt = 0;
      });
      this.addEventListener("emptied", () => ((started = false), (waitAt = 0)));
      this.addEventListener("seeking", () => (waitAt = 0));
      this.addEventListener("waiting", () => {
        if (started && !waitAt && !this.seeking && !this.paused && !this.muted) (s.stalls++, (waitAt = performance.now()));
      });
      this.addEventListener("stalled", () => {
        if (!this.muted) s.netStalls++;
      });
    }
    return play.call(this);
  };

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return;
    if (s.shownAt !== null) send();
    else s.wasHidden = true;
  });
  window.addEventListener("pagehide", send);
}

/**
 * The first line (story) or frame (live) is on screen: the load's time. `timedOut`: the live's loading
 * cover gave up waiting rather than everything arriving.
 */
export function loadShown(info: { id?: string; astc?: boolean; timedOut?: boolean } = {}) {
  const s = state;
  if (!s || s.sent || s.shownAt !== null) return;
  s.shownAt = performance.now();
  if (info.id) s.id = info.id;
  s.astc = info.astc;
  s.timedOut = info.timedOut;
  s.timer = window.setTimeout(send, AFTER_SHOWN_MS);
}

/** Total time covered by a set of [start, end] intervals. */
function busyMs(spans: [number, number][]): number {
  spans.sort((a, b) => a[0] - b[0]);
  let total = 0;
  let curStart = -1;
  let curEnd = -1;
  for (const [a, b] of spans) {
    if (a > curEnd) {
      if (curEnd > curStart) total += curEnd - curStart;
      curStart = a;
      curEnd = b;
    } else curEnd = Math.max(curEnd, b);
  }
  if (curEnd > curStart) total += curEnd - curStart;
  return total;
}

/** Per kind, the requests started before `until`: count, busy time, when the last ended, bytes. */
function summarize(s: State, until: number) {
  const out: Partial<Record<Kind, { n: number; ms: number; end: number; bytes: number }>> = {};
  const spans: Partial<Record<Kind, [number, number][]>> = {};
  // Resource Timing sizes the bucket's files only if every hop allows it (the signer and the CDN, docs/monitoring.md);
  // a direct CDN link (assetSigning.ts) is one hop, the CDN's
  const cdn = assetCdnOrigin();
  const sized = s.entries.some((e) => BASE && (e.name.startsWith(BASE) || (cdn && e.name.startsWith(cdn))) && e.encodedBodySize > 0);
  for (const e of s.entries) {
    if (e.startTime >= until) continue;
    const k = assetKind(e.name);
    const o = (out[k] ??= { n: 0, ms: 0, end: 0, bytes: 0 });
    o.n++;
    o.end = Math.max(o.end, e.responseEnd);
    // downloads only: a 304's headers alone (transferSize under the body's size) and cache hits count 0.
    // Same-origin files (the site's JS and data) always; the bucket's when sized, else the tap's below
    if (sized || e.name.startsWith(location.origin)) o.bytes += e.transferSize > e.encodedBodySize ? e.transferSize : 0;
    (spans[k] ??= []).push([e.startTime, e.responseEnd]);
  }
  for (const f of sized ? [] : s.fetched) {
    const o = f.at < until ? out[assetKind(f.url)] : undefined;
    if (o) o.bytes += f.bytes;
  }
  for (const [k, o] of Object.entries(out)) {
    o.ms = Math.round(busyMs(spans[k as Kind] ?? []));
    o.end = Math.round(o.end);
  }
  return { kinds: out, bytesFrom: sized ? "timing" : "length" };
}

function send() {
  const s = state;
  if (!s || s.sent) return;
  s.sent = true;
  clearTimeout(s.timer);
  const until = s.shownAt ?? performance.now();
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const conn = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection;
  // earlier pages in this tab that ended without closing (src/tabEnds.ts)
  const ended = pendingTabEnds();
  const body = {
    v: 1,
    page: s.page,
    id: s.id ?? undefined,
    outcome: s.shownAt === null ? "left" : s.wasHidden ? "hidden" : "shown",
    ms: Math.round(until),
    timedOut: s.timedOut,
    ttfb: nav ? Math.round(nav.responseStart) : undefined,
    ...summarize(s, until),
    astc: s.astc,
    ...deviceClass(),
    vw: innerWidth,
    vh: innerHeight,
    dpr: devicePixelRatio,
    net: conn?.effectiveType,
    mem: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
    stalls: s.stalls,
    stallMs: Math.round(s.stallMs),
    netStalls: s.netStalls,
    nav: nav?.type,
    browser: browserFamily(),
    ended: ended.length ? ended : undefined,
  };
  observer?.disconnect();
  s.entries = [];
  s.fetched = [];
  // (queued is all a beacon tells: one the signer drops, over its rate cap, is lost)
  if (sendReport("/load-report", body) && ended.length) clearTabEnds();
}

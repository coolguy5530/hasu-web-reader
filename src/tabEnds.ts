/**
 * Pages that ended without closing: the browser killed the tab's process (iPhone Safari over its memory limit, #211;
 * Chrome's "Aw, Snap!"; a phone reclaiming a background tab) or discarded it to save memory. A page that ends normally
 * (closed, reloaded, navigated away, put in the back-forward cache) fires `pagehide`; a killed one doesn't, and its
 * tab's sessionStorage outlives it (checked 2026-12-18: Safari in the iOS simulator with its WebContent process killed,
 * which reloads the page by itself as a `back_forward` navigation, and Chrome after a renderer crash and Reload). So the
 * story reader and the choreo viewer keep a marker there while they run, and the next page in the tab that finds one
 * not closed counts an end: `killed` (the page was on screen), `killed-hidden` (it was in the background: the system or
 * the user quitting the browser), `discarded` (`document.wasDiscarded`: Chrome and Edge reload a tab they discarded).
 * Ends wait in sessionStorage until a load report carries them (src/loadReport.ts, `ended`); the signer logs each as
 * a `tab-end` event (docs/monitoring.md, "Tab ends"). The beta, which sends no load reports, watches every page and
 * posts them to its own service instead (src/beta/early.ts; docs/beta.md, "Crashes").
 */

export type TabEndHow = "killed" | "killed-hidden" | "discarded";

export interface TabEnd {
  how: TabEndHow;
  page: string;
  /** the part or live on screen at the end */
  id?: string;
  /** the story line reached */
  line?: number;
  /** story parts opened in that page */
  parts?: number;
  /** seconds the page ran (to its last sign of life) */
  ranS: number;
  /** seconds from its last sign of life to this page: a kill on screen reloads at once */
  gapS: number;
  /** JS heap at its last sign of life (Chrome only) */
  heapMB?: number;
}

interface Marker {
  /** this page's own (a tab duplicated in Chrome, or opened by window.open, starts with a copy of the marker) */
  tag: string;
  page: string;
  id?: string;
  line?: number;
  parts: number;
  start: number;
  seen: number;
  visible: boolean;
  closed: boolean;
  heapMB?: number;
}

const MARKER = "hasu.tab.page";
const PENDING = "hasu.tab.ends";
const MAX_PENDING = 5;
/** a page whose marker another tab copied answers here that it's alive (duplicated tabs: no end) */
const CHANNEL = "hasu.tab.alive";
const ALIVE_WAIT_MS = 500;
/** how often a running page writes its marker (the gap's resolution) */
const HEARTBEAT_MS = 5000;

let marker: Marker | null = null;

const read = <T>(key: string): T | null => {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
};
const write = (key: string, v: unknown) => {
  try {
    if (v === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(v));
  } catch {
    // storage blocked or full: ends go uncounted
  }
};

const heapMB = () => {
  const m = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return m ? Math.round(m.usedJSHeapSize / 1e6) : undefined;
};

function save() {
  if (!marker) return;
  marker.seen = Date.now();
  marker.visible = document.visibilityState !== "hidden";
  marker.heapMB = heapMB();
  write(MARKER, marker);
}

/** Whether the page that wrote `tag` still runs in another tab (BroadcastChannel; without it, assume not). */
function stillAlive(channel: BroadcastChannel | null, tag: string): Promise<boolean> {
  if (!channel || !tag) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => (channel.removeEventListener("message", onReply), resolve(false)), ALIVE_WAIT_MS);
    const onReply = (e: MessageEvent) => {
      if (e.data?.alive !== tag) return;
      window.clearTimeout(timer);
      channel.removeEventListener("message", onReply);
      resolve(true);
    };
    channel.addEventListener("message", onReply);
    channel.postMessage({ ask: tag });
  });
}

/**
 * Start keeping this page's marker (once, as the page starts), after counting the last page's end if it didn't close.
 * Resolves once that end is in pendingTabEnds (or there was none).
 */
export function watchTabEnds(page: string, id: string | null): Promise<void> {
  if (marker) return Promise.resolve();
  const prev = read<Marker>(MARKER);
  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel(CHANNEL);
  } catch {
    // no BroadcastChannel (Safari before 15.4): a duplicated tab counts as an end
  }
  let counted = Promise.resolve();
  if (prev && !prev.closed) {
    const discarded = (document as Document & { wasDiscarded?: boolean }).wasDiscarded === true;
    const end: TabEnd = {
      how: discarded ? "discarded" : prev.visible ? "killed" : "killed-hidden",
      page: prev.page,
      id: prev.id,
      line: prev.line,
      parts: prev.parts || undefined,
      ranS: Math.max(0, Math.round((prev.seen - prev.start) / 1000)),
      gapS: Math.max(0, Math.round((Date.now() - prev.seen) / 1000)),
      heapMB: prev.heapMB,
    };
    counted = stillAlive(channel, prev.tag).then((alive) => {
      if (!alive) write(PENDING, [...(read<TabEnd[]>(PENDING) ?? []), end].slice(-MAX_PENDING));
    });
  }
  const now = Date.now();
  const tag = Math.random().toString(36).slice(2, 10);
  marker = { tag, page, id: id ?? undefined, parts: 0, start: now, seen: now, visible: true, closed: false };
  channel?.addEventListener("message", (e) => {
    if (e.data?.ask === tag && marker && !marker.closed) channel?.postMessage({ alive: tag });
  });
  save();
  window.setInterval(() => document.visibilityState !== "hidden" && save(), HEARTBEAT_MS);
  document.addEventListener("visibilitychange", save);
  window.addEventListener("pagehide", () => {
    if (!marker) return;
    save();
    marker.closed = true;
    write(MARKER, marker);
  });
  // back from the back-forward cache: running again (the time it sat there isn't time it ran)
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted || !marker) return;
    marker.start = Date.now() - (marker.seen - marker.start);
    marker.closed = false;
    save();
  });
  return counted;
}

/** Where the page is now (the story reader on each line), for an end's `id`, `line` and `parts`. */
export function noteTabPosition(id: string, line?: number) {
  if (!marker) return;
  if (marker.parts === 0 || id !== marker.id) marker.parts++;
  marker.id = id;
  marker.line = line;
  save();
}

/** The ends not reported yet. */
export const pendingTabEnds = (): TabEnd[] => read<TabEnd[]>(PENDING) ?? [];

/** A report carried them (sendBeacon queued it). */
export const clearTabEnds = () => write(PENDING, null);

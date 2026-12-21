// The beta build's first steps (docs/beta.md), run by each entry before anything else, behind `if (__BETA__)`: the
// site's own build drops this module (nothing else uses it). The feedback button itself loads later (./index.tsx).

const MAX_ERRORS = 20;
/** The last few errors on this page, for a feedback report: uncaught ones, rejected promises, console.error. */
export const recentErrors: string[] = [];

export function betaEarly() {
  keepErrors();
  keepDrawingBuffers();
  reportTabEnds();
}

const TAB_KEY = "hasu-beta.tab";
type TabMarker = { id: string; page: string; start: number; last: number; visible: boolean; heapMB: number | null; closed: boolean };

/**
 * Pages that ended without closing (out of memory, a crash, the browser discarding the tab), in every beta page: each
 * keeps a marker in its tab's sessionStorage (every 5 s, on visibility changes; closed on pagehide), so the next page in
 * the tab that finds one not closed sends what it says to the beta service (`/api/tab-end`, logged as `beta-tab-end`).
 * The beta sends no load reports (src/loadReport.ts), whose tab ends the real site's pages report the same way
 * (src/tabEnds.ts); on 2026-12-21 an out-of-memory crash on the beta left no trace. A tab Chrome duplicated starts with a
 * copy of the marker: the page it names is asked over a BroadcastChannel first and counts nothing if it answers.
 */
function reportTabEnds() {
  let prev: TabMarker | null = null;
  try {
    prev = JSON.parse(sessionStorage.getItem(TAB_KEY) ?? "null") as TabMarker | null;
  } catch {
    return; // (no sessionStorage: nothing to keep a marker in)
  }
  const id = Math.random().toString(36).slice(2, 10);
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("hasu-beta-tab") : null;
  channel?.addEventListener("message", (e) => e.data?.alive === id && channel.postMessage({ here: id }));
  const start = Date.now();
  const heap = () => {
    const m = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    return m ? Math.round(m.usedJSHeapSize / 1e6) : null;
  };
  // closed for good on pagehide: Chrome fires the hidden visibilitychange after it when navigating away, which mustn't
  // open the marker again (only a return from the back-forward cache does)
  let gone = false;
  const write = (closed = false) => {
    gone ||= closed;
    const marker: TabMarker = {
      id, page: location.pathname + location.search, start, last: Date.now(), visible: document.visibilityState === "visible",
      heapMB: heap(), closed: gone,
    };
    try {
      sessionStorage.setItem(TAB_KEY, JSON.stringify(marker));
    } catch {
      // storage full: this page's end goes unseen
    }
  };
  const discarded = (document as Document & { wasDiscarded?: boolean }).wasDiscarded === true;
  if (prev && !prev.closed) {
    const ended = prev;
    let alive = false;
    channel?.addEventListener("message", (e) => e.data?.here === ended.id && (alive = true));
    channel?.postMessage({ alive: ended.id });
    setTimeout(() => {
      if (alive) return; // (a duplicated tab: the page it copied is still running)
      void fetch("/api/tab-end", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        body: JSON.stringify({
          how: discarded ? "discarded" : ended.visible ? "killed" : "killed-hidden",
          page: ended.page,
          ranS: (ended.last - ended.start) / 1000,
          gapS: (Date.now() - ended.last) / 1000,
          heapMB: ended.heapMB,
          build: __BETA_SHA__,
        }),
      }).catch(() => {});
    }, 500);
  }
  write();
  setInterval(write, 5000);
  document.addEventListener("visibilitychange", () => write());
  window.addEventListener("pagehide", () => write(true));
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    gone = false; // (back from the back-forward cache: open again)
    write();
  });
}

function keepErrors() {
  const keep = (s: string) => {
    recentErrors.push(`${new Date().toISOString().slice(11, 19)} ${s.slice(0, 500)}`);
    if (recentErrors.length > MAX_ERRORS) recentErrors.shift();
  };
  window.addEventListener("error", (e) => keep(`${e.message} (${e.filename?.split("/").pop() ?? "?"}:${e.lineno ?? "?"})`));
  window.addEventListener("unhandledrejection", (e) => keep(`unhandled: ${e.reason?.message ?? String(e.reason)}`));
  const consoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    keep(args.map((a) => (a instanceof Error ? a.message : typeof a === "string" ? a : safeJson(a))).join(" "));
    consoleError(...args);
  };
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v)?.slice(0, 200) ?? String(v);
  } catch {
    return String(v);
  }
}

/**
 * WebGL canvases keep their last frame (preserveDrawingBuffer), so the feedback button can picture the 3D view at any
 * moment: a paused player only draws when something changes, and by default the browser clears the canvas once a
 * frame is shown. It costs the GPU a copy per frame, in the beta only.
 */
function keepDrawingBuffers() {
  const getContext = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, type: string, attrs?: object) => RenderingContext | null;
  (HTMLCanvasElement.prototype as unknown as { getContext: typeof getContext }).getContext = function (type, attrs) {
    return getContext.call(this, type, type === "webgl2" || type === "webgl" ? { ...attrs, preserveDrawingBuffer: true } : attrs);
  };
}

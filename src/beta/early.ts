// The beta build's first steps (docs/beta.md), run by each entry before anything else, behind `if (__BETA__)`: the
// site's own build drops this module (nothing else uses it). The feedback button itself loads later (./index.tsx).
import { clearTabEnds, pendingTabEnds, watchTabEnds } from "../tabEnds";

const MAX_ERRORS = 20;
/** The last few errors on this page, for a feedback report: uncaught ones, rejected promises, console.error. */
export const recentErrors: string[] = [];

export function betaEarly() {
  keepErrors();
  keepDrawingBuffers();
  reportTabEnds();
}

/** the beta service caps a report at 2 KB */
const MAX_PAGE = 300;

/**
 * Pages that ended without closing (out of memory, a crash, the browser discarding the tab), in every beta page: the
 * site's own tab-end watch (src/tabEnds.ts), whose ends the next page in the tab posts to the beta service
 * (`/api/tab-end`, logged as `beta-tab-end`) instead of a load report: the beta sends none (src/loadReport.ts), and on
 * 2026-12-21 an out-of-memory crash on it left no trace.
 */
function reportTabEnds() {
  void watchTabEnds((location.pathname + location.search).slice(0, MAX_PAGE), null).then(() => {
    const ended = pendingTabEnds();
    if (!ended.length) return;
    clearTabEnds();
    for (const end of ended) {
      void fetch("/api/tab-end", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        body: JSON.stringify({ ...end, build: __BETA_SHA__ }),
      }).catch(() => {});
    }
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

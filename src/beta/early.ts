// The beta build's first steps (docs/beta.md), run by each entry before anything else, behind `if (__BETA__)`: the
// site's own build drops this module (nothing else uses it). The feedback button itself loads later (./index.tsx).

const MAX_ERRORS = 20;
/** The last few errors on this page, for a feedback report: uncaught ones, rejected promises, console.error. */
export const recentErrors: string[] = [];

export function betaEarly() {
  keepErrors();
  keepDrawingBuffers();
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

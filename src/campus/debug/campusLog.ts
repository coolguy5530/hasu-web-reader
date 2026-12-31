/**
 * The campus walk's log (docs/campus.md, "Debug mode"): what happened on this visit, newest last, for the diagnostics
 * panel, its Copy report and `window.__campusLog()`. It keeps the walk's own console lines (every `[campus]` one: a place
 * that didn't load, a member who didn't stand), the page's warnings and errors, and the walk's events (places, who she
 * walks as, talks, members built and freed, hitches). Kept in memory only: the last MAX_LINES.
 */

export type LogLevel = "info" | "warn" | "error";

export interface LogLine {
  /** Seconds since the page opened (performance.now()). */
  t: number;
  level: LogLevel;
  text: string;
  /** The walk's own event (campusLog), not a console line. */
  own: boolean;
}

const MAX_LINES = 400;
const lines: LogLine[] = [];
const listeners = new Set<(line: LogLine) => void>();

function keep(level: LogLevel, text: string, own = false) {
  const line = { t: performance.now() / 1000, level, text: text.slice(0, 600), own };
  lines.push(line);
  if (lines.length > MAX_LINES) lines.shift();
  for (const f of listeners) f(line);
}

/** An event of the walk's: kept, and said in the console as `[campus] …`. */
export function campusLog(text: string, level: LogLevel = "info") {
  keep(level, text, true);
  (level === "info" ? consoleInfo : level === "warn" ? consoleWarn : consoleError)(`[campus] ${text}`);
}

export function logLines(): readonly LogLine[] {
  return lines;
}

/** Each line as it's kept (the crash guard's notes); the returned function stops. */
export function onLogLine(f: (line: LogLine) => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** The log as text, one line each ("  12.3 warn  …"). */
export function logText(from: readonly LogLine[] = lines): string {
  return from.map((l) => `${l.t.toFixed(1).padStart(7)} ${l.level.padEnd(5)} ${l.text}`).join("\n");
}

/** A console argument as words: an object's JSON cut short (a big one isn't written out whole first). */
const str = (a: unknown): string => {
  if (typeof a === "string") return a;
  if (a instanceof Error) return a.message;
  if (typeof a !== "object" || a === null) return String(a);
  if (ArrayBuffer.isView(a) || a instanceof ArrayBuffer) return Object.prototype.toString.call(a);
  let keys = 0;
  try {
    return JSON.stringify(a, (_k, v) => {
      if (++keys > 40) throw new Error("long");
      return ArrayBuffer.isView(v) ? Object.prototype.toString.call(v) : v;
    })?.slice(0, 200) ?? String(a);
  } catch {
    return Object.prototype.toString.call(a);
  }
};

// the console as it was, for campusLog's own lines (not kept twice)
let consoleInfo = console.info.bind(console);
let consoleWarn = console.warn.bind(console);
let consoleError = console.error.bind(console);
let tapped = false;

/**
 * Keep the console's `[campus]` lines (the walk's code says what went wrong there) and every warning and error, and
 * the page's uncaught errors. Once per page; the beta's own error log (src/beta/early.ts) wraps console.error first.
 */
export function tapConsole() {
  if (tapped) return;
  tapped = true;
  consoleInfo = console.info.bind(console);
  consoleWarn = console.warn.bind(console);
  consoleError = console.error.bind(console);
  const strip = (args: unknown[]) => args.map(str).join(" ").replace(/^\[campus\] /, "");
  console.info = (...args: unknown[]) => {
    if (typeof args[0] === "string" && args[0].startsWith("[campus]")) keep("info", strip(args));
    consoleInfo(...args);
  };
  console.warn = (...args: unknown[]) => {
    keep("warn", strip(args));
    consoleWarn(...args);
  };
  console.error = (...args: unknown[]) => {
    keep("error", strip(args));
    consoleError(...args);
  };
  window.addEventListener("error", (e) => keep("error", `${e.message} (${e.filename?.split("/").pop() ?? "?"}:${e.lineno ?? "?"})`));
  window.addEventListener("unhandledrejection", (e) => keep("error", `unhandled: ${str(e.reason)}`));
}

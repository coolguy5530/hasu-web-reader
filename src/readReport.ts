/**
 * Reading reports: how far people get through each story part they open. Per part opened in a page load: the line
 * it opened at, the furthest line reached, the last line shown, and the seconds spent on it with the page in front.
 * Sent to the signer's `/read-report` (services/asset-signer/loadReport.mjs) for the admin site's Reading tab
 * (docs/monitoring.md) each time the page is hidden or another part opens, with the totals so far (`n` counts the
 * sends); the admin keeps a part's last report. `s` tells one page load's reports apart: random, made per page load,
 * never stored. Same rules as the load reports (src/loadReport.ts): no localhost, nothing that identifies anyone.
 */
import { deviceClass, reportsOn, sendReport } from "./loadReport";

interface Part {
  part: string;
  lines: number;
  start: number;
  max: number;
  last: number;
  /** ms with the page in front, up to `since` */
  ms: number;
  since: number | null;
  n: number;
  /** a line was reached since the last send */
  dirty: boolean;
}

const tag = Math.random().toString(36).slice(2, 10).padEnd(8, "0");
let current: Part | null = null;
let listening = false;

function flush() {
  const p = current;
  if (!p || !p.dirty) return;
  const now = performance.now();
  if (p.since !== null) (p.ms += now - p.since), (p.since = document.visibilityState === "visible" ? now : null);
  p.dirty = false;
  sendReport("/read-report", {
    v: 1, s: tag, n: ++p.n, part: p.part, lines: p.lines, start: p.start, max: p.max, last: p.last,
    secs: Math.round(p.ms / 1000), ...deviceClass(),
  });
}

function listen() {
  if (listening) return;
  listening = true;
  document.addEventListener("visibilitychange", () => {
    const p = current;
    if (document.visibilityState === "hidden") return flush();
    if (p && p.since === null) p.since = performance.now();
  });
  window.addEventListener("pagehide", flush);
}

/** The reader shows `line` (1-based) of `part`, which has `lines` lines. */
export function readLine(part: string, lines: number, line: number) {
  if (!reportsOn() || !(lines > 0)) return;
  listen();
  if (current?.part !== part) {
    flush();
    const visible = document.visibilityState === "visible";
    current = { part, lines, start: line, max: line, last: line, ms: 0, since: visible ? performance.now() : null, n: 0, dirty: true };
    return;
  }
  current.last = line;
  if (line > current.max) current.max = line;
  current.dirty = true;
}

/**
 * School Idol Stage's reports (#543, docs/monitoring.md "Stage reports"), to the signer's `/stage-report` for the admin
 * site's Stage tab. One run is a Play (or a Start over) to how it ended: its stage, song and deck, how long it took to
 * load, the frames while it played (how many, how many over 50 ms and over 250 ms), script errors and a lost WebGL
 * context. The run's report goes out again, cumulative (`n` counting up), when it fails to load, starts, is hidden and
 * ends, so the admin keeps each run's last.
 *
 * A run that's on (loading, at the Start button, playing) keeps a marker in the tab's sessionStorage (as src/tabEnds.ts
 * does for the story and live pages), so the next stage page in the tab can tell a reload (the marker closed by
 * `pagehide`, the next page a `reload`) from a page that ended without closing (killed, in the background or on screen,
 * or discarded): the phone's memory limit hits hardest while a live loads. The beta's own tab-end report has the page
 * only, not how the run stood.
 *
 * Nothing identifies the player: the game's ids, counts, the device class, OS, browser family and connection type, as
 * the site's other reports; a random tag per run, kept in the tab only while it's on. Sent from the beta (the game is
 * beta only) and the site; not from localhost (VITE_LOAD_REPORT_LOCAL=1 to test).
 */
import { browserFamily, deviceClass, sendReport } from "../loadReport";

export type RunOutcome =
  | "load-failed" | "left-loading" | "not-started" | "playing" | "left" | "retired" | "restarted" | "cleared" | "missed"
  | "reloaded" | "killed" | "killed-hidden" | "discarded";
/** what didn't load: the stage lists, the song's chart, the stage or deck (something the engine doesn't port), the live */
export type LoadStep = "stages" | "chart" | "set" | "live";

/** what was played: the game's ids */
export interface RunInfo {
  mode: string;
  stage?: number;
  song?: number;
  /** each slot's main and side cards (0 for none) */
  deck?: number[];
  ace?: number;
  support?: number;
  lent?: boolean;
  songS?: number;
}

interface Run extends RunInfo {
  s: string;
  n: number;
  phase: "loading" | "ready" | "live" | "ended";
  again?: boolean;
  step?: LoadStep;
  t0: number;
  loadMs?: number;
  /** the page was hidden while it loaded: its time isn't a load time */
  loadHidden?: boolean;
  /** song seconds reached */
  t?: number;
  /** seconds played, frames drawn while playing, ones over SLOW_MS and LONG_MS */
  secs: number;
  frames: number;
  slow: number;
  long: number;
  skipped?: boolean;
  stars?: number;
  errors: number;
  error?: string;
  glLost?: boolean;
  /** the page was in the background (for the marker) */
  hidden?: boolean;
  /** closed by pagehide (for the marker), and when */
  closed?: number;
}

const SLOW_MS = 50;
const LONG_MS = 250;
const MARKER = "idol-stage:run";
const CHANNEL = "idol-stage-run";
const SAVE_MS = 5000;
/** how long a copy of this tab waits for the page its marker names to answer (as src/tabEnds.ts) */
const ALIVE_WAIT_MS = 500;
/** a reload this long after the page closed still counts as one mid-live */
const RELOAD_WITHIN_MS = 5 * 60_000;

let run: Run | null = null;
let lastSave = 0;
let channel: BroadcastChannel | null = null;
/** the page went (pagehide; Chrome fires visibilitychange after it, which mustn't send `playing` over its `left`) */
let gone = false;

function on(): boolean {
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  return !!import.meta.env.VITE_ASSET_BASE_URL && typeof navigator.sendBeacon === "function" &&
    (!local || import.meta.env.VITE_LOAD_REPORT_LOCAL === "1");
}

const tag = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0").slice(0, 8);
const navType = () => (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type;
/** an error's message, without addresses (a failed fetch's can carry a signed link) */
const message = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/\b\w+:\/\/\S+/g, "<url>").slice(0, 200);

function send(r: Run, outcome: RunOutcome, n = ++r.n) {
  if (!on()) return;
  const { device, os } = deviceClass();
  const net = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection?.effectiveType;
  sendReport("/stage-report", {
    v: 1, page: "stage", s: r.s, n, outcome, phase: r.phase === "ended" ? undefined : r.phase,
    mode: r.mode, stage: r.stage, song: r.song, deck: r.deck, ace: r.ace, support: r.support, lent: r.lent, again: r.again,
    step: r.step, loadMs: r.loadMs, t: r.t === undefined ? undefined : Math.round(r.t), songS: r.songS,
    secs: r.phase === "live" || r.frames ? Math.round(r.secs) : undefined, frames: r.frames || undefined,
    slow: r.frames ? r.slow : undefined, long: r.frames ? r.long : undefined,
    skipped: r.skipped, stars: r.stars, errors: r.errors || undefined, error: r.error, glLost: r.glLost,
    device, os, browser: browserFamily(), net, nav: navType(),
  });
  // the marker keeps the run's `n`, so a next page's report counts on from this one
  if (r === run) save(true);
}

function save(force = false) {
  if (!run || run.phase === "ended") return;
  const now = Date.now();
  if (!force && now - lastSave < SAVE_MS) return;
  lastSave = now;
  try {
    sessionStorage.setItem(MARKER, JSON.stringify(run));
  } catch {
    // no sessionStorage: a reload or a crash mid-live goes untold
  }
}
function unmark() {
  try {
    sessionStorage.removeItem(MARKER);
  } catch {
    // (none to remove)
  }
}

/** a new run of `info` */
const fresh = (info: RunInfo, phase: Run["phase"], again?: boolean): Run =>
  ({ ...info, again, s: tag(), n: 0, phase, t0: performance.now(), secs: 0, frames: 0, slow: 0, long: 0, errors: 0 });
/** what the run played, for another run of the same */
const infoOf = ({ mode, stage, song, deck, ace, support, lent, songS }: Run): RunInfo => ({ mode, stage, song, deck, ace, support, lent, songS });

/** how a run that's still open ends when it's left now */
const leftAs = (r: Run): RunOutcome => (r.phase === "loading" ? "left-loading" : r.phase === "ready" ? "not-started" : "left");

function end(outcome: RunOutcome) {
  const r = run;
  if (!r || r.phase === "ended") return;
  send(r, outcome);
  r.phase = "ended";
  unmark();
}

/**
 * Once, as the stage page starts: tells how the last run in this tab ended if it was on when its page went (reloaded,
 * killed, discarded), and listens for errors and the page going.
 */
export function watchStageRuns() {
  try {
    channel = new BroadcastChannel(CHANNEL);
    // a copy of this tab (duplicated, or window.open) asks whether the run its marker names still plays here
    channel.addEventListener("message", (e) => {
      if (run && run.phase !== "ended" && !run.closed && e.data?.ask === run.s) channel?.postMessage({ alive: run.s });
    });
  } catch {
    // no BroadcastChannel (Safari before 15.4): a duplicated tab mid-live counts as a kill
  }
  let prev: Run | null = null;
  try {
    prev = JSON.parse(sessionStorage.getItem(MARKER) ?? "null") as Run | null;
  } catch {
    prev = null;
  }
  if (prev?.s) {
    unmark();
    const p = prev;
    const discarded = (document as Document & { wasDiscarded?: boolean }).wasDiscarded === true;
    if (p.closed) {
      // closed by pagehide, which sent how it was left: a reload says why
      if (navType() === "reload" && Date.now() - p.closed < RELOAD_WITHIN_MS) send(p, "reloaded", p.n + 1);
    } else {
      void stillAlive(p.s).then((alive) => !alive && send(p, discarded ? "discarded" : p.hidden ? "killed-hidden" : "killed", p.n + 1));
    }
  }

  const error = (e: unknown) => {
    if (!run || run.phase === "ended") return;
    run.errors++;
    run.error ??= message(e);
  };
  // the page's own scripts only: not an extension's, nor another origin's opaque "Script error."
  addEventListener("error", (e) => e.filename?.startsWith(location.origin) && error(e.error ?? e.message));
  addEventListener("unhandledrejection", (e) => error(e.reason));
  document.addEventListener("visibilitychange", () => {
    if (!run || run.phase === "ended" || gone) return;
    run.hidden = document.visibilityState === "hidden";
    if (run.hidden && run.phase === "loading") run.loadHidden = true;
    if (run.hidden) send(run, run.phase === "live" ? "playing" : leftAs(run));
    else save(true);
  });
  addEventListener("pagehide", () => {
    gone = true;
    if (!run || run.phase === "ended") return;
    run.closed = Date.now();
    send(run, leftAs(run));
  });
  // back from the back-forward cache: on again
  addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    gone = false;
    if (!run || run.phase === "ended") return;
    run.closed = undefined;
    save(true);
  });
}

function stillAlive(s: string): Promise<boolean> {
  const c = channel;
  if (!c) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => (c.removeEventListener("message", reply), resolve(false)), ALIVE_WAIT_MS);
    const reply = (e: MessageEvent) => {
      if (e.data?.alive !== s) return;
      window.clearTimeout(timer);
      c.removeEventListener("message", reply);
      resolve(true);
    };
    c.addEventListener("message", reply);
    c.postMessage({ ask: s });
  });
}

/** The Play button: a new run, loading. */
export function runOpened(info: RunInfo) {
  end(run ? leftAs(run) : "left");
  run = fresh(info, "loading");
  save(true);
}

/** Something didn't load: the open run's chart or live, or the stages themselves (no run yet). */
export function runFailed(step: LoadStep, e: unknown, info?: RunInfo) {
  if (step === "stages" || !run || run.phase === "ended") {
    if (!info) return;
    run = fresh(info, "loading");
  }
  run.step = step;
  run.error = message(e);
  if (step !== "stages" && !run.loadHidden) run.loadMs = Math.round(performance.now() - run.t0);
  end("load-failed");
}

/** The live starts loading: the open run, or a new one of the same after a load that failed (Try again). */
export function runLoading() {
  if (run?.phase !== "ended") return;
  run = fresh(infoOf(run), "loading", true);
  save(true);
}

/** The live is ready: its Start button shows. */
export function runLoaded() {
  if (!run || run.phase !== "loading") return;
  if (!run.loadHidden) run.loadMs = Math.round(performance.now() - run.t0);
  run.phase = "ready";
  save(true);
}

/** The countdown starts: the run's live, or, from the menu's Start over or the result, a new run of the same. */
export function runStarted() {
  if (!run) return;
  if (run.phase === "live") end("restarted");
  if (run.phase === "ended") run = fresh(infoOf(run), "live", true);
  run.phase = "live";
  run.t = 0;
  send(run, "playing");
}

/** A frame while the live plays: the song's time, and the frame's own length. */
export function runFrame(t: number, ms: number) {
  if (!run || run.phase !== "live") return;
  run.t = t;
  run.frames++;
  run.secs += Math.min(ms, 1000) / 1000;
  if (ms > SLOW_MS) run.slow++;
  if (ms > LONG_MS) run.long++;
  save();
}

/** The skip button. */
export function runSkipped() {
  if (run?.phase === "live") run.skipped = true;
}

/** The result: cleared (the first target reached) or not, and how many targets. */
export function runFinished(t: number, stars: number) {
  if (!run || run.phase !== "live") return;
  run.t = t;
  run.stars = stars;
  end(stars > 0 ? "cleared" : "missed");
}

/** Quit in the live's menu. */
export const runRetired = () => end("retired");

/** The live closed (Back, or the result's button): a run still open was left. */
export function runClosed() {
  if (run) end(leftAs(run));
}

/** The browser took the canvas's WebGL context away: told at once. */
export function runContextLost() {
  if (!run || run.phase === "ended") return;
  run.glLost = true;
  send(run, run.phase === "live" ? "playing" : leftAs(run));
}

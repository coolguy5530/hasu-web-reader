/**
 * On-device crash detection for the choreo viewer. iOS kills a tab that runs out of memory and
 * reloads it ("A problem repeatedly occurred"), with no error the page can catch, and Safari has no
 * memory API. So each open viewer leaves a marker in localStorage (one per page load) while it's on
 * screen, refreshed every HEARTBEAT_MS with its latest stats and recent actions, and removes it when
 * the page is hidden or closed normally. At the next load, a marker that no open tab claims belongs to
 * a visit that died on screen: other tabs answer a BroadcastChannel ping for theirs (without
 * BroadcastChannel, a marker with no heartbeat for STALE_MS counts). It becomes a crash report kept on
 * this device only (the last MAX_REPORTS), which the viewer reacts to (lighter quality) and the debug
 * overlay (`?debug=1`) shows. The campus walk keeps its own (`ns` "campus", its stats its own: src/campus/debug/).
 */
import type { StageDiagnostics } from "./LiveStage";
import type { PerfSnapshot } from "../engine/perfInfo";

/** The viewer whose visits these are: its markers, reports and channel are kept apart from other viewers'. */
const LIVE_NS = "live-viewer";
const markerPrefix = (ns: string) => `${ns}:session:`;
const reportsKey = (ns: string) => `${ns}:crash-reports`;
const MAX_REPORTS = 5;
const MAX_ACTIONS = 12;
const HEARTBEAT_MS = 3000;
const PING_WAIT_MS = 400;
const STALE_MS = 15_000;

export interface CrashReport<S = StageDiagnostics> {
  /** When the crashed visit was last heard from (ms since epoch). */
  at: number;
  live: string;
  /** Seconds the visit had been open. */
  uptime: number;
  quality: string;
  stats: S | null;
  /** The GPU, frame timings and hints at the last heartbeat (perfInfo.ts); absent in older reports. */
  perf?: PerfSnapshot | null;
  /** The last few actions, newest last ("seek 47:32 (2 s before)", …). */
  actions: string[];
  userAgent: string;
}

interface Session<S> {
  id: string;
  startedAt: number;
  beatAt: number;
  live: string;
  quality: string;
  stats: S | null;
  perf?: PerfSnapshot | null;
  actions: { at: number; what: string }[];
}

function read<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or blocked: diagnostics are best effort
  }
}

function remove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function crashReports(): CrashReport[] {
  return crashReportsOf<StageDiagnostics>(LIVE_NS);
}

/** Another viewer's crash reports (its `ns`, as its CrashGuard's). */
export function crashReportsOf<S>(ns: string): CrashReport<S>[] {
  return read<CrashReport<S>[]>(reportsKey(ns)) ?? [];
}

export function clearCrashReports(ns = LIVE_NS) {
  remove(reportsKey(ns));
}

/** Keeps this visit's marker; reports (through onCrash) visits that died on screen. stop() on unmount. */
export class CrashGuard<S = StageDiagnostics> {
  private session: Session<S>;
  private key: string;
  private visible = document.visibilityState === "visible";
  private timer: ReturnType<typeof setInterval>;
  private pingTimer: ReturnType<typeof setTimeout> | null = null;
  private channel: BroadcastChannel | null;

  constructor(live: string, quality: string, onCrash: (report: CrashReport<S>) => void, private ns = LIVE_NS) {
    this.channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(`${ns}:crash-guard`) : null;
    const id = Math.random().toString(36).slice(2, 10);
    this.key = markerPrefix(ns) + id;
    const now = Date.now();
    this.session = { id, startedAt: now, beatAt: now, live, quality, stats: null, actions: [] };
    this.findDeadVisits(onCrash);
    this.channel?.addEventListener("message", this.onMessage);
    if (this.visible) write(this.key, this.session);
    this.timer = setInterval(() => this.writeBeat(), HEARTBEAT_MS);
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("pagehide", this.onHide);
  }

  /** Something the user did, kept in the marker (the last MAX_ACTIONS). */
  note(what: string) {
    this.session.actions.push({ at: Date.now(), what });
    if (this.session.actions.length > MAX_ACTIONS) this.session.actions.shift();
  }

  /** The latest stats, written with the next heartbeat. */
  beat(stats: S, quality: string, perf?: PerfSnapshot) {
    this.session.stats = stats;
    this.session.quality = quality;
    if (perf) this.session.perf = perf;
  }

  stop() {
    clearInterval(this.timer);
    if (this.pingTimer !== null) clearTimeout(this.pingTimer); // a stopped guard reports nothing
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("pagehide", this.onHide);
    this.channel?.removeEventListener("message", this.onMessage);
    this.channel?.close();
    remove(this.key);
  }

  private writeBeat() {
    if (!this.visible) return;
    this.session.beatAt = Date.now();
    write(this.key, this.session);
  }

  /** Markers left by other visits: ask the open tabs which are theirs; the rest died on screen. */
  private findDeadVisits(onCrash: (report: CrashReport<S>) => void) {
    const others: Session<S>[] = [];
    const prefix = markerPrefix(this.ns);
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(prefix) && k !== this.key) {
          const s = read<Session<S>>(k);
          if (s) others.push(s);
        }
      }
    } catch {
      return;
    }
    if (others.length === 0) return;
    const alive = new Set<string>();
    const listen = (e: MessageEvent) => {
      if (e.data?.type === "alive") alive.add(e.data.id);
    };
    this.channel?.addEventListener("message", listen);
    this.channel?.postMessage({ type: "ping" });
    this.pingTimer = setTimeout(() => {
      this.pingTimer = null;
      this.channel?.removeEventListener("message", listen);
      const now = Date.now();
      for (const s of others) {
        const dead = this.channel ? !alive.has(s.id) : now - s.beatAt > STALE_MS;
        // another guard (a remount, a second tab loading) may have reported it already
        if (!dead || read<Session<S>>(prefix + s.id) === null) continue;
        remove(prefix + s.id);
        const report = toReport(s);
        write(reportsKey(this.ns), [...crashReportsOf<S>(this.ns), report].slice(-MAX_REPORTS));
        onCrash(report);
      }
    }, this.channel ? PING_WAIT_MS : 0);
  }

  // other tabs checking for dead visits: this one is alive
  private onMessage = (e: MessageEvent) => {
    if (e.data?.type === "ping") this.channel?.postMessage({ type: "alive", id: this.session.id });
  };

  // a hidden tab can be discarded by the system without having crashed: only an on-screen death counts
  private onVisibility = () => {
    this.visible = document.visibilityState === "visible";
    if (this.visible) this.writeBeat();
    else remove(this.key);
  };

  private onHide = () => remove(this.key);
}

function toReport<S>(s: Session<S>): CrashReport<S> {
  return {
    at: s.beatAt,
    live: s.live,
    uptime: Math.round((s.beatAt - s.startedAt) / 1000),
    quality: s.quality,
    stats: s.stats,
    perf: s.perf ?? null,
    actions: s.actions.map((a) => `${a.what} (${Math.max(0, Math.round((s.beatAt - a.at) / 1000))} s before)`),
    userAgent: navigator.userAgent,
  };
}

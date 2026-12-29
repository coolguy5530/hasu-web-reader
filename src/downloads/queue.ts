import { useSyncExternalStore } from "react";
import {
  downloadsAvailable,
  listDownloads,
  onDownloadsAvailable,
  planDownload,
  removeDownload,
  runDownload,
  type DownloadKind,
  type DownloadMeta,
  type DownloadPlan,
  type DownloadProgress,
} from "./downloads";
import { downloadId } from "./format";
import { downloadSettings, knowsConnectionType, onConnectionChange, onDownloadSettingsChange, onMobileData } from "./settings";

/**
 * The download queue (docs/asset-server.md, "Downloads"): what the buttons and the Downloads tab ask for, fetched one at
 * a time in order, as a phone's video app does. A download can be paused, resumed and cancelled; the queue waits while
 * offline, and on mobile data when Wi-Fi only is on (src/downloads/settings.ts). Kept in localStorage, so a queue the
 * app was closed on goes on when it's opened again (a download picks up where it stopped: runDownload).
 *
 * Every window of the app sees the queue (a BroadcastChannel); one download runs at a time across them (a Web Lock),
 * in whichever window took it, and a pause or cancel from another window reaches it through the channel.
 */
export type JobStatus = "queued" | "running" | "paused" | "failed";

export interface Job extends DownloadMeta {
  id: string;
  kind: DownloadKind;
  key: string;
  title: string;
  status: JobStatus;
  /** Smart Downloads: the finished part this one stands in for, removed once this one is in */
  replaces?: string;
}

/** Why queued downloads aren't running: no connection, or mobile data with Wi-Fi only on */
export type Blocked = "offline" | "wifi" | null;

export interface QueueState {
  jobs: Job[];
  /** the running download's bytes, by id */
  progress: Record<string, DownloadProgress>;
  blocked: Blocked;
}

const KEY = "hasu-downloads-v1.queue";
const LOCK = "hasu-downloads-run";
const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("hasu-downloads-queue") : null;

let state: QueueState = { jobs: readJobs(), progress: {}, blocked: null };
const listeners = new Set<() => void>();
/** the plans the confirm popup made, used for a job's first run (later runs plan again) */
const plans = new Map<string, DownloadPlan>();
/** the download running in this window */
let mine: { id: string; abort: AbortController } | null = null;

function readJobs(): Job[] {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "[]") as Job[]).filter((j) => j && j.id);
  } catch {
    return [];
  }
}

function set(next: Partial<QueueState>) {
  state = { ...state, ...next };
  listeners.forEach((f) => f());
}

/** Change the jobs: stored, shown here, and told to the other windows. */
function writeJobs(jobs: Job[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(jobs));
  } catch {
    // storage blocked: the queue lasts this page
  }
  set({ jobs });
  channel?.postMessage({ type: "jobs" });
}

const update = (id: string, change: Partial<Job>) => writeJobs(state.jobs.map((j) => (j.id === id ? { ...j, ...change } : j)));
const drop = (id: string) => writeJobs(state.jobs.filter((j) => j.id !== id));

channel?.addEventListener("message", (e: MessageEvent) => {
  const m = e.data as { type: string; id?: string; done?: number; total?: number };
  if (m.type === "jobs") {
    set({ jobs: readJobs() });
    void pump();
  } else if (m.type === "progress" && m.id) {
    set({ progress: { ...state.progress, [m.id]: { done: m.done ?? 0, total: m.total ?? 0 } } });
  } else if (m.type === "stop" && m.id && mine?.id === m.id) {
    mine.abort.abort();
  }
});

function blockedNow(): Blocked {
  if (!navigator.onLine) return "offline";
  if (downloadSettings().wifiOnly && knowsConnectionType() && onMobileData()) return "wifi";
  return null;
}

/** Start the next download, if nothing runs, there's one queued, and the connection allows it. */
async function pump(): Promise<void> {
  if (mine || !downloadsAvailable()) return;
  const blocked = blockedNow();
  if (blocked !== state.blocked) set({ blocked });
  if (blocked) return;
  // (holding the lock, a job marked running is one a closed window left: it goes on here)
  const next = () => state.jobs.find((j) => j.status === "queued" || j.status === "running");
  if (!next()) return;
  const run = async () => {
    const job = next();
    if (!job || mine) return;
    const abort = new AbortController();
    mine = { id: job.id, abort };
    update(job.id, { status: "running" });
    try {
      const plan = plans.get(job.id) ?? (await planDownload(job.kind, job.key, job.title, { thumb: job.thumb, group: job.group }));
      plans.delete(job.id);
      // (four times a second at most: every button on the page draws again with it)
      let shown = 0;
      await runDownload(
        plan,
        (p) => {
          const now = performance.now();
          if (now - shown < 250 && p.done < p.total) return;
          shown = now;
          set({ progress: { ...state.progress, [job.id]: p } });
          channel?.postMessage({ type: "progress", id: job.id, ...p });
        },
        abort.signal
      );
      drop(job.id);
      if (job.replaces) await removeDownload(job.replaces);
    } catch (e) {
      const stopped = abort.signal.aborted;
      if (!stopped) console.warn("[downloads] stopped:", e);
      // a pause or cancel changed the job already; a failure without one marks it (offline: it waits instead)
      const still = state.jobs.find((j) => j.id === job.id);
      if (still?.status === "running") update(job.id, { status: stopped || !navigator.onLine ? "queued" : "failed" });
      // cancelled (from any window): what it fetched goes, after its last write
      else if (!still) await removeDownload(job.id).catch(() => {});
    } finally {
      mine = null;
      const { [job.id]: _, ...rest } = state.progress;
      set({ progress: rest });
    }
  };
  // another window holding the lock runs the queue: this one goes on when it says the jobs changed (the channel)
  let ran = false;
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (locks) await locks.request(LOCK, { ifAvailable: true }, async (lock) => (lock ? ((ran = true), run()) : undefined));
  else await ((ran = true), run());
  if (ran && !mine) void pump();
}

/** What to queue: a part or a live, planned when its turn comes (offline, it waits like the rest). */
export interface QueueItem extends DownloadMeta {
  kind: DownloadKind;
  key: string;
  title: string;
}

/** Queue downloads, after any already queued; `plans` (the confirm popup's) are used for their first run. */
export function enqueue(list: (QueueItem | DownloadPlan)[], replaces?: string): void {
  const have = new Set(state.jobs.map((j) => j.id));
  const ids = new Set<string>();
  const added: Job[] = [];
  for (const p of list) {
    const id = downloadId(p.kind, p.key);
    ids.add(id);
    if ("files" in p) plans.set(id, p);
    if (have.has(id)) continue;
    added.push({ id, kind: p.kind, key: p.key, title: p.title, thumb: p.thumb, group: p.group, status: "queued", replaces });
  }
  // a paused or failed one asked for again goes on
  writeJobs([...state.jobs.map((j) => (ids.has(j.id) && j.status !== "running" ? { ...j, status: "queued" as const } : j)), ...added]);
  void pump();
}

/** Stop a download where it is; Resume goes on from there. */
export function pauseJob(id: string): void {
  update(id, { status: "paused" });
  stop(id);
}

export function resumeJob(id: string): void {
  update(id, { status: "queued" });
  void pump();
}

/** Stop a download and remove what it fetched (the window running it removes it too, after its last write). */
export async function cancelJob(id: string): Promise<void> {
  drop(id);
  stop(id);
  await removeDownload(id);
}

function stop(id: string) {
  if (mine?.id === id) mine.abort.abort();
  else channel?.postMessage({ type: "stop", id });
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
const snapshot = () => state;
export const useQueue = (): QueueState => useSyncExternalStore(subscribe, snapshot);

/**
 * Smart Downloads (src/downloads/settings.ts): a downloaded story part read to its end. The next part is queued (on
 * the queue's terms: Wi-Fi only), and the finished one removed once it's in; with no next part, removed now. Nothing
 * when Smart Downloads is off or the part wasn't downloaded.
 */
export async function smartAdvance(finishedKey: string, next: { key: string; title: string; meta?: DownloadMeta } | null): Promise<void> {
  if (!downloadSettings().smart || !downloadsAvailable()) return;
  const finished = downloadId("story", finishedKey);
  const all = await listDownloads();
  if (!all.some((r) => r.id === finished && r.complete)) return;
  if (!next) return removeDownload(finished);
  const nextId = downloadId("story", next.key);
  if (all.some((r) => r.id === nextId && r.complete)) return removeDownload(finished);
  // queued already (asked for, or by an earlier call): the finished part goes once it's in
  const queued = state.jobs.find((j) => j.id === nextId);
  if (queued) return queued.replaces ? undefined : update(nextId, { replaces: finished });
  enqueue([{ kind: "story", key: next.key, title: next.title, ...next.meta }], finished);
}

// a queue left from before goes on once downloads can run, and whenever the connection or the settings change
if (typeof window !== "undefined") {
  queueMicrotask(() => void pump());
  onDownloadsAvailable(() => void pump());
  const changed = () => {
    // mobile data with Wi-Fi only on, or offline: the running download stops (and goes on when it may)
    if (mine && blockedNow()) mine.abort.abort();
    void pump();
  };
  onConnectionChange(changed);
  onDownloadSettingsChange(changed);
}

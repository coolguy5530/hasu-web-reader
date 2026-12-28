import { CheckCircle2, Download, Loader2, Pause, RotateCw } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { ActionPopup, ConfirmPopup } from "../components/GamePopup";
import { INSTALL_HINT, promptInstall, useInstallKind } from "../app/install";
import {
  downloadHref,
  downloadsAvailable,
  formatMB,
  listDownloads,
  onDownloadsAvailable,
  onDownloadsChange,
  planDownload,
  removeDownload,
  type DownloadKind,
  type DownloadMeta,
  type DownloadPlan,
  type DownloadRecord,
} from "./downloads";
import { downloadId } from "./format";
import { cancelJob, enqueue, pauseJob, resumeJob, useQueue, type Job } from "./queue";

/**
 * Download a story part, an episode's parts or a live for offline (src/downloads/downloads.ts), the game's way: the size
 * first, a confirmation with it (TPopupConfirmMovieDownload), then progress, here as a ring on the button, the way a
 * phone's video app shows it. Through the queue (queue.ts): one at a time, with Pause, Resume and Cancel on a tap while
 * it's queued or running, and Play and Remove once it's in.
 *
 * Downloads run in the installed app (where the service worker answers: downloadsAvailable). In a browser tab that can
 * install the site, the button says downloads are in the app and how to install it; in one that can't, there's none.
 */
export interface DownloadItem extends DownloadMeta {
  /** a part's slug or a live's id */
  key: string;
  title: string;
}

/** Whether downloads can run here, kept current (the worker takes the page a moment after its load). */
export function useDownloadsAvailable(): boolean {
  const [ok, setOk] = useState(downloadsAvailable);
  useEffect(() => onDownloadsAvailable(() => setOk(downloadsAvailable())), []);
  return ok;
}

// every download's record, read once for all the buttons on the page and again when downloads change
let records: DownloadRecord[] | null = null;
let reading = false;
/** a change came while reading: read again after (what was read may be from before it) */
let again = false;
const recordListeners = new Set<() => void>();
function readRecords() {
  if (reading) {
    again = true;
    return;
  }
  reading = true;
  again = false;
  void listDownloads()
    .then((r) => (records = r))
    .catch(() => (records = []))
    .finally(() => {
      reading = false;
      recordListeners.forEach((f) => f());
      if (again) readRecords();
    });
}
let watching = false;
const subscribeRecords = (f: () => void) => {
  if (!watching) {
    watching = true;
    onDownloadsChange(readRecords);
  }
  recordListeners.add(f);
  if (records === null) readRecords();
  return () => void recordListeners.delete(f);
};
/** Every download's record (null until read), kept current; nothing is read where downloads can't run. */
export function useRecords(enabled = true): DownloadRecord[] | null {
  return useSyncExternalStore(enabled ? subscribeRecords : noSubscribe, () => (enabled ? records : null));
}
const noSubscribe = () => () => {};

/** What a download (or a set of them) is doing, for its button. */
export type DownloadState =
  | { s: "none" }
  | { s: "queued" }
  | { s: "running"; pct: number }
  | { s: "paused" }
  | { s: "failed" }
  | { s: "done" };

/** One download's state: its job in the queue, else its record (a record left unfinished with no job: paused). */
export function downloadState(id: string, jobs: Job[], progress: Record<string, { done: number; total: number }>, recs: DownloadRecord[] | null): DownloadState {
  const job = jobs.find((j) => j.id === id);
  if (job) {
    if (job.status === "running") {
      const p = progress[id];
      return { s: "running", pct: p && p.total ? Math.floor((100 * p.done) / p.total) : 0 };
    }
    return { s: job.status };
  }
  const rec = recs?.find((r) => r.id === id);
  return rec ? (rec.complete ? { s: "done" } : { s: "paused" }) : { s: "none" };
}

/** A ring filling with `pct`, round the button's icon. */
export function ProgressRing({ pct, size = 32 }: { pct: number; size?: number }) {
  const r = size / 2 - 2;
  const c = 2 * Math.PI * r;
  return (
    <svg aria-hidden width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 -rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeOpacity={0.25} strokeWidth={2.5} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - pct / 100)}
        className="text-action transition-[stroke-dashoffset] duration-300"
      />
    </svg>
  );
}

const STATE_LABEL: Record<DownloadState["s"], string> = {
  none: "Download",
  queued: "Waiting to download",
  running: "Downloading",
  paused: "Paused",
  failed: "Download stopped",
  done: "Downloaded",
};

export function DownloadButton({
  kind,
  items,
  what,
  compact = false,
  small = false,
  bare = false,
  plain,
  here = false,
  resolveItems,
  label = "Download",
  className = "",
}: {
  kind: DownloadKind;
  items: DownloadItem[];
  /** what the popup says it is: "4 parts", "this live" */
  what: string;
  /** an icon in a ring alone (a part's or a live's picture) */
  compact?: boolean;
  /** compact, 28 px rather than 32 */
  small?: boolean;
  /** compact without its dark disc, for a spot beside a picture rather than over it (a story part, under its banner) */
  bare?: boolean;
  /** a viewer's own toolbar look: `button` its classes whole, `label` its word's (e.g. hidden on a phone), `icon` its
   * icons' size (16 px; the ring round it, overhanging the button's height rather than adding to it) */
  plain?: { button: string; label: string; icon?: number };
  /** the viewer showing it: no Play (it's on screen; opening it again would start it over) */
  here?: boolean;
  /** the items as they should be saved, fetched when Download is tapped (the live viewer's archive entry, which loads
   * once the page is idle: its picture); `items` until then, and if it fails */
  resolveItems?: () => Promise<DownloadItem[]>;
  /** the full button's word before anything is downloaded ("Download all" for an episode) */
  label?: string;
  className?: string;
}) {
  const available = useDownloadsAvailable();
  const install = useInstallKind();
  const recs = useRecords(available);
  const { jobs, progress } = useQueue();
  const [popup, setPopup] = useState<null | "checking" | "menu" | "install" | "failed" | { plans: DownloadPlan[] }>(null);

  const ids = items.map((i) => downloadId(kind, i.key));
  const states = ids.map((id) => downloadState(id, jobs, progress, recs));
  // a set (an episode's parts) as one: done when all are, else what the busiest of them is doing
  const state: DownloadState = !states.length
    ? { s: "none" }
    : states.every((x) => x.s === "done")
      ? { s: "done" }
      : (states.find((x) => x.s === "running") ??
        states.find((x) => x.s === "queued") ??
        states.find((x) => x.s === "failed") ??
        states.find((x) => x.s === "paused") ?? { s: "none" });
  const doneCount = states.filter((x) => x.s === "done").length;
  const waiting = states.filter((x) => x.s === "queued").length;

  const check = useCallback(async () => {
    setPopup("checking");
    try {
      // the ones not downloaded whole yet (an episode with some done: only the rest)
      const done = new Set((await listDownloads()).filter((r) => r.complete).map((r) => r.id));
      const want = resolveItems ? await resolveItems().catch(() => items) : items;
      const plans = await Promise.all(
        want.filter((i) => !done.has(downloadId(kind, i.key))).map((i) => planDownload(kind, i.key, i.title, { thumb: i.thumb, group: i.group }))
      );
      setPopup({ plans });
    } catch (e) {
      console.warn("[downloads] couldn't size the download:", e);
      setPopup("failed");
    }
  }, [items, kind, resolveItems]);

  if (!items.length || (!available && !install)) return null;

  const onClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!available) setPopup("install");
    else if (state.s === "none") void check();
    else setPopup("menu");
  };

  const pct = state.s === "running" ? state.pct : 0;
  const spinning = popup === "checking";
  // (the toolbar look's icons at its toolbar's size)
  const big = plain?.icon ?? 16;
  const sm = plain?.icon ?? 14;
  const icon = spinning ? (
    <Loader2 size={big} aria-hidden className="animate-spin" />
  ) : state.s === "done" ? (
    <CheckCircle2 size={big} aria-hidden className="text-action" />
  ) : state.s === "paused" ? (
    <Pause size={sm} aria-hidden />
  ) : state.s === "failed" ? (
    <RotateCw size={sm} aria-hidden />
  ) : state.s === "running" || state.s === "queued" ? (
    <Download size={sm} aria-hidden className={state.s === "queued" ? "opacity-60" : ""} />
  ) : (
    <Download size={big} aria-hidden />
  );
  const ring = state.s === "running" || state.s === "queued" || state.s === "paused" || state.s === "failed";
  const many = items.length > 1;
  const words =
    state.s === "running"
      ? many
        ? `Downloading · ${pct}%${waiting ? ` · ${waiting} more` : ""}`
        : `${pct}%`
      : state.s === "done"
        ? "Downloaded"
        : state.s === "none"
          ? label
          : many && doneCount
            ? `${STATE_LABEL[state.s]} · ${doneCount} of ${items.length}`
            : STATE_LABEL[state.s];
  const aria = compact || plain ? (state.s === "running" ? `Downloading, ${pct}%` : STATE_LABEL[state.s]) : undefined;

  // the menu's actions, for every download of the set not done
  const active = ids.filter((id, i) => states[i].s !== "done" && states[i].s !== "none");
  const actions: { label: string; onClick: () => void; danger?: boolean }[] = [];
  if (state.s === "done") {
    if (!many && !here) actions.push({ label: "Play", onClick: () => location.assign(downloadHref(kind, items[0].key)) });
    actions.push({ label: many ? "Remove these downloads" : "Remove download", danger: true, onClick: () => void Promise.all(ids.map(removeDownload)) });
  } else {
    if (state.s === "running" || state.s === "queued") actions.push({ label: "Pause", onClick: () => active.forEach(pauseJob) });
    if (state.s === "paused" || state.s === "failed")
      actions.push({
        label: "Resume",
        onClick: () => {
          // a job in the queue goes on; an unfinished record with none (the app closed on it before the queue) is queued
          const queued = new Set(jobs.map((j) => j.id));
          active.filter((id) => queued.has(id)).forEach(resumeJob);
          enqueue(items.filter((i) => active.includes(downloadId(kind, i.key)) && !queued.has(downloadId(kind, i.key))).map((i) => ({ kind, ...i })));
        },
      });
    if (many && states.some((x) => x.s === "none")) actions.push({ label: "Download the rest", onClick: () => void check() });
    actions.push({ label: many ? "Cancel downloads" : "Cancel download", danger: true, onClick: () => void Promise.all(active.map(cancelJob)) });
  }

  return (
    <>
      <button
        type="button"
        onClick={onClick}
        aria-label={aria}
        title={compact ? aria : undefined}
        className={
          plain
            ? `${plain.button} ${className}`
            : compact
            ? // no position of its own, so the caller's (absolute on a picture's corner) holds: a relative here came after
              // absolute in Tailwind's CSS and won, leaving the button in the row beside a part's picture
              `flex ${small ? "h-7 w-7" : "h-8 w-8"} items-center justify-center rounded-full ${
                bare ? "text-slate-400 hover:text-white" : "bg-black/60 text-white backdrop-blur-sm"
              } ${className}`
            : `inline-flex items-center gap-1.5 rounded-full border border-slate-600 px-3 py-1 text-xs text-slate-200 hover:bg-slate-800 ${className}`
        }
      >
        {compact ? (
          <span className="relative flex h-full w-full items-center justify-center">
            {ring && <ProgressRing pct={pct} size={small ? 28 : 32} />}
            {icon}
          </span>
        ) : plain ? (
          <>
            <span className="relative flex shrink-0 items-center justify-center" style={{ width: big + 8, height: big + 8, margin: "-4px 0" }}>
              {/* (clear of the icon: the ring's stroke starts past its half-width) */}
              {ring && <ProgressRing pct={pct} size={big + 8} />}
              {icon}
            </span>
            <span aria-hidden className={plain.label}>
              {words}
            </span>
          </>
        ) : (
          <>
            <span className="relative flex h-5 w-5 items-center justify-center">
              {ring && <ProgressRing pct={pct} size={20} />}
              {icon}
            </span>
            <span>{words}</span>
          </>
        )}
      </button>
      {popup && typeof popup === "object" && (
        <ConfirmPopup title="Download" labels={{ cancel: "Cancel", ok: "Download" }} onCancel={() => setPopup(null)} onOk={() => (setPopup(null), enqueue(popup.plans))}>
          {(() => {
            const bytes = popup.plans.reduce((n, p) => n + p.bytes, 0);
            // (some of an episode done already: what's left)
            const left = popup.plans.length;
            const what2 = left === items.length ? what : left === 1 ? "the part left" : `the ${left} parts left`;
            return bytes > 0 ? (
              <>
                Download {what2} to play without a connection? <span className="whitespace-nowrap font-medium text-white">{formatMB(bytes)}</span>
              </>
            ) : (
              <>Everything {what2} needs is already on this device. Save it for offline?</>
            );
          })()}
        </ConfirmPopup>
      )}
      {popup === "menu" && (
        <ActionPopup title={many ? what.replace(/^these /, "These ").replace(/^this /, "This ") : items[0].title} actions={actions} onClose={() => setPopup(null)}>
          {state.s === "running" ? words : state.s === "done" ? null : STATE_LABEL[state.s]}
        </ActionPopup>
      )}
      {popup === "failed" && (
        <ActionPopup title="Download" actions={[{ label: "Try again", onClick: () => void check() }]} onClose={() => setPopup(null)}>
          Couldn&apos;t get the download&apos;s size. Check the connection and try again.
        </ActionPopup>
      )}
      {popup === "install" && install && (
        <ActionPopup
          title="Download"
          actions={install === "prompt" ? [{ label: "Install the app", onClick: promptInstall }] : []}
          onClose={() => setPopup(null)}
        >
          Downloads are in the app: install Hasu Archive to watch stories and lives without a connection.
          {install !== "prompt" && <span className="mt-2 block font-medium text-white">{INSTALL_HINT[install]}</span>}
        </ActionPopup>
      )}
    </>
  );
}

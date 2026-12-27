import { CheckCircle2, Download, Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmPopup } from "../components/GamePopup";
import {
  downloadsAvailable,
  formatMB,
  listDownloads,
  onDownloadsAvailable,
  onDownloadsChange,
  planDownload,
  runDownload,
  type DownloadKind,
  type DownloadPlan,
} from "./downloads";
import { downloadId } from "./format";

/**
 * Download a story episode's parts or a live for offline (src/downloads/downloads.ts), the game's way: the size first,
 * a confirmation with it (TPopupConfirmMovieDownload), then progress. Shown only in the installed app (where the
 * service worker answers: downloadsAvailable). Done, it says so; removing is on the Downloads screen.
 */
export interface DownloadItem {
  /** a part's slug or a live's id */
  key: string;
  title: string;
}

type State =
  | { s: "idle" }
  | { s: "checking" }
  | { s: "confirm"; plans: DownloadPlan[] }
  | { s: "running"; done: number; total: number }
  | { s: "failed" };

/** Whether downloads can run here, kept current (the worker takes the page a moment after its load). */
export function useDownloadsAvailable(): boolean {
  const [ok, setOk] = useState(downloadsAvailable);
  useEffect(() => onDownloadsAvailable(() => setOk(downloadsAvailable())), []);
  return ok;
}

/** Whether every one of `ids` is downloaded whole, kept current; nothing is read where downloads can't run (a browser
 * tab: the live list's cells would each open the cache). */
function useComplete(ids: string[], enabled: boolean): boolean {
  const [complete, setComplete] = useState(false);
  const key = ids.join("|");
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const check = () =>
      void listDownloads().then((all) => {
        const done = new Set(all.filter((r) => r.complete).map((r) => r.id));
        if (alive) setComplete(ids.length > 0 && ids.every((id) => done.has(id)));
      });
    check();
    const off = onDownloadsChange(check);
    return () => {
      alive = false;
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);
  return complete;
}

export function DownloadButton({
  kind,
  items,
  what,
  compact = false,
  className = "",
}: {
  kind: DownloadKind;
  items: DownloadItem[];
  /** what the popup says it is: "4 parts", "this live" */
  what: string;
  /** an icon alone (the live list's cells) */
  compact?: boolean;
  className?: string;
}) {
  const available = useDownloadsAvailable();
  const complete = useComplete(items.map((i) => downloadId(kind, i.key)), available);
  const [state, setState] = useState<State>({ s: "idle" });
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const check = useCallback(async () => {
    setState({ s: "checking" });
    try {
      // the parts not downloaded whole yet (an episode with some done: only the rest)
      const done = new Set((await listDownloads()).filter((r) => r.complete).map((r) => r.id));
      const plans = await Promise.all(items.filter((i) => !done.has(downloadId(kind, i.key))).map((i) => planDownload(kind, i.key, i.title)));
      setState({ s: "confirm", plans });
    } catch (e) {
      console.warn("[downloads] couldn't size the download:", e);
      setState({ s: "failed" });
    }
  }, [items, kind]);

  const start = useCallback(async (plans: DownloadPlan[]) => {
    const total = plans.reduce((n, p) => n + p.files.reduce((m, f) => m + f.size, 0), 0);
    let before = 0;
    setState({ s: "running", done: 0, total });
    abort.current = new AbortController();
    try {
      for (const plan of plans) {
        await runDownload(plan, (p) => setState({ s: "running", done: before + p.done, total }), abort.current.signal);
        before += plan.files.reduce((m, f) => m + f.size, 0);
      }
      setState({ s: "idle" });
    } catch (e) {
      if ((e as Error).name !== "AbortError") console.warn("[downloads] stopped:", e);
      setState({ s: "failed" });
    }
  }, []);

  if (!available || !items.length) return null;
  const busy = state.s === "checking" || state.s === "running";
  const pct = state.s === "running" && state.total ? Math.floor((state.done / state.total) * 100) : 0;
  const label = complete && !busy ? "Downloaded" : state.s === "running" ? `${pct}%` : state.s === "failed" ? "Retry download" : "Download";
  const icon = complete && !busy ? <CheckCircle2 size={16} aria-hidden /> : busy ? <Loader2 size={16} aria-hidden className="animate-spin" /> : <Download size={16} aria-hidden />;

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!busy && !complete) void check();
        }}
        disabled={busy || complete}
        aria-label={compact ? label : undefined}
        title={compact ? label : undefined}
        className={
          compact
            ? `flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm disabled:opacity-90 ${className}`
            : `inline-flex items-center gap-1.5 rounded-full border border-slate-600 px-3 py-1 text-xs text-slate-200 enabled:hover:bg-slate-800 disabled:opacity-80 ${className}`
        }
      >
        {icon}
        {compact ? (state.s === "running" ? <span className="sr-only">{label}</span> : null) : <span>{label}</span>}
      </button>
      {state.s === "confirm" && (
        <ConfirmPopup
          title="Download"
          labels={{ cancel: "Cancel", ok: "Download" }}
          onCancel={() => setState({ s: "idle" })}
          onOk={() => void start(state.plans)}
        >
          {(() => {
            const bytes = state.plans.reduce((n, p) => n + p.bytes, 0);
            // (some of an episode done already: what's left)
            const left = state.plans.length;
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
    </>
  );
}

import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { waitEnded, waitStarted, type WaitKind } from "./telemetry";

/** each task's wait, for the load reports (telemetry.ts) */
const WAIT_OF: Record<string, WaitKind> = { pull: "pull", card: "card", bgm: "bgm", top: "top", result: "result" };

/**
 * What the gacha is waiting for, shown as one loading pill in the bottom-right corner (#156, docs/gacha.md "Loading").
 * After Project SEKAI's client (7.2.0): one small indicator in that corner while something loads, and its full loading
 * screen's gauge for a batch that blocks the screen (here the pull's files, over a white screen as the game's
 * NodeWhiteOutLoading). Its progress counts what has arrived and only goes up; where nothing reports progress (a
 * movie buffering) the bar slides. It shows after 200 ms, so what comes from the cache doesn't flash, and stays at least
 * 400 ms once shown.
 */

/** the pill's label (Project SEKAI's text_nowloading) */
export const NOW_LOADING = "Now Loading";

export interface LoadingTask {
  label: string;
  /** 0..1, or null when it can't tell */
  progress: number | null;
}

const SetTask = createContext<(id: string, task: LoadingTask | null) => void>(() => {});

export function LoadingHub({ children }: { children: ReactNode }) {
  const [tasks, setTasks] = useState<Map<string, LoadingTask>>(new Map());
  const set = useCallback((id: string, task: LoadingTask | null) => {
    setTasks((m) => {
      const old = m.get(id);
      if (!task && !old) return m;
      if (task && old && old.label === task.label && old.progress === task.progress) return m;
      const next = new Map(m);
      if (task) next.set(id, task);
      else next.delete(id);
      if (task && !old && WAIT_OF[id]) waitStarted(id, WAIT_OF[id]);
      if (!task && old) waitEnded(id);
      return next;
    });
  }, []);
  return (
    <SetTask.Provider value={set}>
      {children}
      <LoadingPill tasks={[...tasks.values()]} />
    </SetTask.Provider>
  );
}

/** Report a load while `active`: its label and progress (0..1, or null). */
export function useLoadingTask(id: string, active: boolean, progress: number | null, label: string) {
  const set = useContext(SetTask);
  useEffect(() => {
    set(id, active ? { label, progress: progress === null ? null : Math.max(0, Math.min(1, progress)) } : null);
  }, [set, id, active, progress, label]);
  useEffect(() => () => set(id, null), [set, id]);
}

/**
 * Shown for a wait the user can see: 200 ms after `busy` begins (so what comes from the cache doesn't flash), and once
 * shown, at least 400 ms.
 */
export function usePillShown(busy: boolean): boolean {
  const [shown, setShown] = useState(false);
  const shownAt = useRef(0);
  useEffect(() => {
    if (busy) {
      const id = setTimeout(() => {
        shownAt.current = performance.now();
        setShown(true);
      }, 200);
      return () => clearTimeout(id);
    }
    const left = shownAt.current ? 400 - (performance.now() - shownAt.current) : 0;
    const id = setTimeout(() => {
      setShown(false);
      shownAt.current = 0;
    }, Math.max(0, left));
    return () => clearTimeout(id);
  }, [busy]);
  return shown;
}

/**
 * The pill itself: the label with its three dots, and a bar filled to `pct` (0..100) with the percent beside it, or
 * sliding where nothing reports progress (`pct` null). Placed by `className` / `style` (the screen's corner for the
 * LoadingHub, a box's corner for a local wait such as the card viewer's).
 */
export function PillView({ shown, label, pct, announcePct = pct !== null, className = "", style }: {
  shown: boolean;
  label: string;
  pct: number | null;
  /** say the percent to screen readers (the hub's pill doesn't while one of its tasks can't tell) */
  announcePct?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={shown ? `${label} ${announcePct && pct !== null ? `${pct}%` : ""}`.trim() : undefined}
      className={`pointer-events-none flex items-center gap-2.5 rounded-full bg-white/95 py-2 pl-3.5 pr-3 shadow-lg transition-opacity duration-200 ${shown ? "opacity-100" : "opacity-0"} ${className}`}
      style={style}
    >
      <span className="font-sans text-[11px] font-medium tracking-wide text-[#5E6C75]">
        {label}
        <span aria-hidden className="ml-0.5 inline-flex gap-0.5">
          {[0, 1, 2].map((i) => (
            <span key={i} className="inline-block h-1 w-1 rounded-full bg-[#5E6C75] motion-safe:animate-pulse" style={{ animationDelay: `${i * 333}ms` }} />
          ))}
        </span>
      </span>
      <span className="relative h-1.5 w-20 overflow-hidden rounded-full bg-[#5E6C75]/15">
        {pct === null ? (
          <span className="absolute inset-y-0 w-1/3 rounded-full bg-action-gradient motion-safe:animate-[gachaLoadSlide_1.1s_ease-in-out_infinite]" />
        ) : (
          <span className="absolute inset-y-0 left-0 rounded-full bg-action-gradient transition-[width] duration-200" style={{ width: `${pct}%` }} />
        )}
      </span>
      {pct !== null && <span className="w-8 text-right font-sans text-[11px] tabular-nums text-[#5E6C75]">{pct}%</span>}
    </div>
  );
}

function LoadingPill({ tasks }: { tasks: LoadingTask[] }) {
  const busy = tasks.length > 0;
  const shown = usePillShown(busy);
  // what it showed last, kept through the fade out
  const last = useRef<LoadingTask | null>(null);
  // progress only goes up while one batch runs (PJSK draws its gauge from finished + current / count, never down)
  const peak = useRef(0);
  useEffect(() => {
    if (!busy && !shown) peak.current = 0;
  }, [busy, shown]);
  const known = tasks.filter((t) => t.progress !== null) as { label: string; progress: number }[];
  const indeterminate = tasks.length > 0 && known.length < tasks.length;
  const progress = known.length ? known.reduce((a, t) => a + t.progress, 0) / known.length : 0;
  if (busy) {
    peak.current = Math.max(peak.current, progress);
    last.current = tasks[0];
  }
  const pct = Math.round(peak.current * 100);
  return (
    <PillView
      shown={shown}
      label={last.current?.label ?? ""}
      pct={indeterminate && !known.length ? null : pct}
      announcePct={!indeterminate}
      className="fixed z-[70]"
      style={{ right: "calc(env(safe-area-inset-right) + 14px)", bottom: "calc(env(safe-area-inset-bottom) + 14px)" }}
    />
  );
}

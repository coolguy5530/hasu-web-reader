import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { PillView } from "../components/LoadingPill";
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

import { useEffect, useRef, useState } from "react";
import { FOCUS } from "../../components/readerFocus";
import type { StageSet } from "../engine/data";
import { type Phase, Play } from "../play";
import type { StageCast } from "../view/stage";
import { artUrl } from "./parts";

const big = `h-12 min-w-48 rounded-md px-5 text-sm font-medium ${FOCUS}`;

/** The live itself: the game's own screen on a canvas, with the page's few buttons over it (loading, start, pause) */
export function LiveView({ set, cast, onLeave }: { set: StageSet; cast: StageCast; onLeave: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const play = useRef<Play | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [appeals, setAppeals] = useState<ReturnType<Play["appeals"]> | null>(null);
  const leave = useRef(onLeave);
  leave.current = onLeave;

  // while the list's open, its costs and waits go on
  const listing = !!appeals;
  useEffect(() => {
    if (!listing) return;
    const t = setInterval(() => setAppeals(play.current?.appeals() ?? null), 250);
    return () => clearInterval(t);
  }, [listing]);

  useEffect(() => {
    const stop = new AbortController();
    setError(null);
    setPhase("loading");
    const held = new URLSearchParams(location.search).get("t");
    Play.open(root.current!, canvas.current!, { set, cast, onPhase: setPhase, onLeave: () => leave.current(), onAppeals: () => setAppeals(play.current?.appeals() ?? null) }, stop.signal, held !== null)
      .then((p) => {
        play.current = p;
        if (held !== null) p.reach(Number(held));
        if (import.meta.env.DEV) Object.assign(window, { __stage: { hold: (t: number) => p.reach(t), now: () => p.now(), view: p.view, play: p } });
      })
      .catch((e: unknown) => {
        if (stop.signal.aborted) return;
        console.error(e);
        root.current!.dataset.error = String(e);
        setError("The live didn't load.");
      });
    return () => {
      stop.abort();
      play.current?.close();
      play.current = null;
    };
  }, [set, cast, tries]);

  const over = phase === "loading" || phase === "ready" || phase === "paused";
  return (
    // the game is portrait: the whole screen on a phone, 9:16 in the middle of a wide one
    <div className="fixed inset-0 z-50 flex justify-center bg-black">
      <div id="stage" ref={root} className="relative h-dvh w-[min(100vw,calc(100dvh*9/16))]">
        {/* a new canvas a try: one whose context is gone can't have another */}
        <canvas key={tries} ref={canvas} className="absolute inset-0 h-full w-full touch-none select-none" />
        {appeals && phase === "playing" && (
          <div className="absolute inset-0 flex items-end bg-black/40" onClick={(e) => e.target === e.currentTarget && setAppeals(null)}>
            {/* the game's own list of them (TPopupQuestLiveExSpecialAppeal) is a prefab this doesn't rebuild */}
            <ul aria-label="Special appeals" className="max-h-[60%] w-full overflow-y-auto rounded-t-lg bg-ink pb-[max(12px,env(safe-area-inset-bottom))] pt-2 text-white">
              {appeals.map((a, i) => (
                <li key={`${a.card}-${a.name}`}>
                  <button type="button" disabled={!a.can} onClick={() => (play.current?.appeal(i), setAppeals(null))}
                    className={`flex min-h-14 w-full items-center gap-3 px-4 py-1.5 text-left text-sm disabled:opacity-45 ${FOCUS}`}>
                    <img src={artUrl(a.card)} alt="" className="h-12 w-[34px] rounded object-cover" />
                    <span className="min-w-0 flex-1 truncate font-jp">{a.name}</span>
                    <span className="tabular-nums text-white/80">{a.left > 0 ? `${Math.ceil(a.left)} s` : `${a.cost} AP`}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {over && !new URLSearchParams(location.search).has("t") && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/55 px-6 text-center text-white">
            <p className="font-jp text-lg font-medium">{phase === "paused" ? "Paused" : set.music.title}</p>
            {phase === "loading" && <p role="status" className="text-sm text-white/80">{error ?? "Loading…"}</p>}
            {phase === "loading" && error && <button type="button" onClick={() => setTries(tries + 1)} className={`${big} bg-action-gradient`}>Try again</button>}
            {phase === "ready" && <button type="button" autoFocus onClick={() => void play.current?.start()} className={`${big} bg-action-gradient`}>Start</button>}
            {phase === "paused" && (
              <>
                <button type="button" autoFocus onClick={() => play.current?.resume()} className={`${big} bg-action-gradient`}>Resume</button>
                <button type="button" onClick={() => void play.current?.start()} className={`${big} bg-white/15`}>Start over</button>
              </>
            )}
            <button type="button" onClick={onLeave} className={`${big} bg-white/15`}>{phase === "paused" ? "Quit" : "Back"}</button>
          </div>
        )}
      </div>
    </div>
  );
}

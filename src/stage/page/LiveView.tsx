import { type RefObject, useEffect, useRef, useState } from "react";
import { FOCUS } from "../../components/readerFocus";
import type { StageSet } from "../engine/data";
import { type Phase, Play } from "../play";
import type { StageCast } from "../view/stage";
import type { CardModel } from "../engine/cards";
import type { Library } from "../library";
import { CardDetail } from "./CardPicker";
import { SectionList, Sheet, Words, artUrl } from "./parts";
import { en } from "../english";
import { type CardDetail as CardData, loadCardDetail, voiceCuesFor } from "../../gacha/cardDetail";
import { type Shown, VoiceSubBox } from "../../gacha/CardVoiceSubtitles";

const SUBTITLES = "idol-stage:subtitles";
/** Whether the cards' lines show as subtitles in a live (the page's own switch, on unless turned off) */
export const subtitlesOn = (): boolean => localStorage.getItem(SUBTITLES) !== "off";
export const showSubtitles = (on: boolean): void => localStorage.setItem(SUBTITLES, on ? "on" : "off");

/**
 * The cards' lines as subtitles over the live (#545): what a card says as its skill or special appeal is used, from the
 * card pages' timed transcripts (`voiceSubs`, English over the Japanese on the beta), in their box, timed off the line's
 * audio clock (held while paused). The singers' cheers and section words have none: the dump only labels them
 * (MemberVoices), no transcript.
 */
function LineSubtitles({ play, set }: { play: RefObject<Play | null>; set: StageSet }) {
  const [wanted, setWanted] = useState<Shown | null>(null);
  const details = useRef(new Map<number, CardData>());
  useEffect(() => {
    const charas = new Map<number, number>();
    for (const d of set.deck) for (const c of [d.main, ...d.sides]) if (c?.chara) charas.set(c.series, c.chara);
    // the deck's cards' lines, fetched as the live loads (a few KB each)
    for (const series of charas.keys()) void loadCardDetail(series).then((x) => details.current.set(series, x)).catch(() => {});
    let raf = 0;
    let last = "";
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const s = play.current?.sound?.saying();
      const m = s && /^card\/(\d+)\/(.+)$/.exec(s.cue);
      let next: Shown | null = null;
      if (s && m) {
        const series = Number(m[1]);
        const cues = voiceCuesFor(details.current.get(series) ?? null, m[2], charas.get(series) ?? null);
        const i = cues.findIndex((c) => s.t >= c.s && s.t <= c.e);
        if (i >= 0) next = { voiceId: s.at, cueIdx: i, cue: cues[i] };
      }
      const key = next ? `${next.voiceId}/${next.cueIdx}` : "";
      if (key !== last) setWanted(next);
      last = key;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [play, set]);
  // under the LOVE counter: the lower half is the game's controls and gauges, the middle the cut-ins
  return <VoiceSubBox wanted={wanted} lang="en" lift="77%" />;
}

const big = `h-12 min-w-48 rounded-md px-5 text-sm font-medium ${FOCUS}`;

/** The live itself: the game's own screen on a canvas, with the page's few buttons over it (loading, start, pause) */
export function LiveView({ lib, set, cast, onLeave }: { lib: Library; set: StageSet; cast: StageCast; onLeave: () => void }) {
  const [subtitles] = useState(subtitlesOn);
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const play = useRef<Play | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  /** what's over the menu: a question before the live's given up, the stage's hints, or a card of the deck */
  const [sheet, setSheet] = useState<"retry" | "retire" | "hint" | CardModel | null>(null);
  const leave = useRef(onLeave);
  leave.current = onLeave;

  // the game's menu holds the live; Escape goes back a page of it, then on with the live
  const asked = !!sheet;
  useEffect(() => {
    if (phase !== "paused" || asked) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && play.current?.escape();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [phase, asked]);

  useEffect(() => {
    const stop = new AbortController();
    setError(null);
    setPhase("loading");
    const held = new URLSearchParams(location.search).get("t");
    Play.open(root.current!, canvas.current!, { set, cast, onPhase: setPhase, onLeave: () => leave.current(), onAsk: setSheet, onHint: () => setSheet("hint"), onCard: setSheet }, stop.signal, held !== null)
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

  const over = phase === "loading" || phase === "ready";
  const close = () => setSheet(null);
  return (
    // the game is portrait: the whole screen on a phone, 9:16 in the middle of a wide one
    <div className="fixed inset-0 z-50 flex justify-center bg-black">
      <div id="stage" ref={root} className="relative h-dvh w-[min(100vw,calc(100dvh*9/16))]">
        {/* a new canvas a try: one whose context is gone can't have another */}
        <canvas key={tries} ref={canvas} className="absolute inset-0 h-full w-full touch-none select-none" />
        {subtitles && <LineSubtitles play={play} set={set} />}
        {over && !new URLSearchParams(location.search).has("t") && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/55 px-6 text-center text-white">
            <p className="text-lg font-medium"><Words ja={set.music.title} /></p>
            {phase === "loading" && <p role="status" className="text-sm text-white/80">{error ?? "Loading…"}</p>}
            {phase === "loading" && error && <button type="button" onClick={() => setTries(tries + 1)} className={`${big} bg-action-gradient`}>Try again</button>}
            {phase === "ready" && <button type="button" autoFocus onClick={() => void play.current?.start()} className={`${big} bg-action-gradient`}>Start</button>}
            <button type="button" onClick={onLeave} className={`${big} bg-white/15`}>Back</button>
          </div>
        )}
        {phase === "paused" && (
          // the menu is drawn on the canvas: the same buttons for a keyboard or a screen reader
          <div className="sr-only">
            <p role="status">Paused</p>
            <button type="button" onClick={() => play.current?.closeMenu()}>Resume</button>
            <button type="button" onClick={() => setSheet("retry")}>Start over</button>
            <button type="button" onClick={() => setSheet("retire")}>Quit</button>
          </div>
        )}
        {(sheet === "retry" || sheet === "retire") && (
          <div role="alertdialog" aria-modal="true" aria-label={sheet === "retry" ? "Start over?" : "Quit this live?"} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), close())}
            className="absolute inset-0 flex items-center justify-center bg-black/60 px-6">
            <div className="w-full max-w-sm rounded-lg bg-ink p-5 text-center text-white">
              <p className="text-base font-medium">{sheet === "retry" ? "Start over?" : "Quit this live?"}</p>
              <p className="mt-1 text-sm text-white/70">{sheet === "retry" ? "The live begins again from the top." : "This play won’t be kept."}</p>
              <div className="mt-5 flex gap-2">
                <button type="button" autoFocus onClick={close} className={`h-12 flex-1 rounded-md bg-white/15 text-sm font-medium ${FOCUS}`}>Keep playing</button>
                <button type="button" onClick={() => (close(), sheet === "retry" ? void play.current?.start() : onLeave())} className={`h-12 flex-1 rounded-md bg-action-gradient text-sm font-medium ${FOCUS}`}>{sheet === "retry" ? "Start over" : "Quit"}</button>
              </div>
            </div>
          </div>
        )}
      </div>
      {sheet === "hint" && <Sheet title="This stage" onClose={close}><div className="px-4 py-3"><SectionList texts={set.sections.map((s) => s.text)} fever={set.music.fever} /></div></Sheet>}
      {sheet && typeof sheet !== "string" && <LiveCard lib={lib} card={sheet} onClose={close} />}
    </div>
  );
}

/** A card of the deck as it is now: what it costs and what it does. A card a skill made has only its skill */
function LiveCard({ lib, card, onClose }: { lib: Library; card: CardModel; onClose: () => void }) {
  const own = lib.cards.cards.find((c) => c.id === card.def.id);
  return (
    <Sheet title={en(own?.name || card.skill?.data.name || "") || "Card"} onClose={onClose}>
      <div className="p-4">
        <p className="mb-3 text-sm">Costs <span className="font-medium tabular-nums">{card.cost} AP</span> now</p>
        {own ? <CardDetail lib={lib} card={own} cost={card.cost} /> : (
          <div className="flex gap-4">
            <img src={artUrl(card.def.id)} alt="" className="h-[136px] w-24 shrink-0 rounded-md object-cover" />
            <p className="min-w-0 flex-1 text-sm"><Words ja={card.skill?.data.text ?? ""} /></p>
          </div>
        )}
      </div>
    </Sheet>
  );
}

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { KeyCap } from "./KeyCap";
import { fmtClock } from "../../live/format";
import type { PerformanceSession, PickerItem } from "../performance";

const KEY_CAP = 28;
/** The bar's box and pills (CampusHud.cs's `song` box: rgba(6, 9, 23, 0.74)). */
const BOX = "bg-[#060917]/75";

/** Re-render on the session's changes, and while it plays (its clock) or its failure's words are up, a few times a second. */
function useSession(session: PerformanceSession) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    const stop = session.subscribe(bump);
    const t = setInterval(() => (session.active || session.error) && bump(), 250);
    return () => {
      clearInterval(t);
      stop();
    };
  }, [session]);
}

/**
 * The show playing (CampusHud.cs's concert bar): the song's title, subtitle, clock and progress, and its note chip at the
 * top left; on the right the show's view (V), walking in its crowd (G), its songs to pick from (L), the crowd on or off
 * (B, off by default), Replay (R), Next song (N) and Leave (Esc); Leave
 * asks first (Enter or Leave go, Esc, Stay or a tap round it play on); "Getting ready…" (or the show's own words) in the
 * middle while it prepares, or while its audio has kept it waiting half a second. Its failure's words for 4 s after.
 */
export function ConcertBar({ session, touch }: { session: PerformanceSession; touch: boolean }) {
  useSession(session);
  const [waitingSince, setWaitingSince] = useState<number | null>(null);
  const cap = (k: string) => (touch ? null : <KeyCap k={k} height={KEY_CAP} />);
  // (taps on the bar aren't drags of the camera)
  const stop = (e: React.PointerEvent) => e.stopPropagation();
  // (a button let go of focus, so Space doesn't press it again: Space isn't a show key)
  const press = (fn: () => unknown) => (e: React.MouseEvent<HTMLElement>) => {
    e.currentTarget.blur();
    fn();
  };
  const active = session.active;
  const second = active && session.duration > 0 ? Math.floor(session.seconds) : -1;
  useEffect(() => {
    if (second >= 0 || !active) setWaitingSince(null);
    else setWaitingSince((w) => w ?? performance.now());
  }, [second, active]);

  if (!active) {
    const error = session.error;
    return error ? (
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center">
        <p className="rounded-full bg-black/50 px-4 py-2 text-sm">{error}</p>
      </div>
    ) : null;
  }
  // getting ready, in the middle as the campus's own loading is: while the show prepares, or its audio has kept it
  // waiting half a second (not the moment a Replay's track takes to start); not under Leave's question
  const slow = second < 0 && (session.preparing || (waitingSince !== null && performance.now() - waitingSince > 500));
  const waiting = slow && !session.confirmingLeave ? (session.prepareStatus ?? "Getting ready…") : null;
  const viewWords = session.offersViews && !session.walking ? session.viewName : null;
  const walkWords = session.canWalk ? (session.walking ? "Back to the view" : "Walk in the crowd") : null;
  const pill = `flex min-h-11 items-center gap-2 rounded-full ${BOX} px-4 text-sm text-white shadow`;

  return (
    <>
      <div className="pointer-events-none absolute inset-x-[max(0.75rem,env(safe-area-inset-left))] top-[max(0.75rem,env(safe-area-inset-top))] flex items-start justify-between gap-3">
        <div className={`min-w-0 max-w-[60%] rounded-2xl ${BOX} px-4 py-2.5 text-white`}>
          <p className="text-base sm:text-lg">{session.title}</p>
          {/* (one line: on a phone the concert and its date would take three under the title) */}
          {session.subtitle && <p className="truncate text-sm text-white/75">{session.subtitle}</p>}
          {second >= 0 && <p className="text-sm text-[#d9e6ff]">{fmtClock(second, session.duration)}  /  {fmtClock(session.duration, session.duration)}</p>}
          <div className="mt-1.5 h-1 bg-game-grad" style={{ width: `${second < 0 ? 0 : (100 * second) / session.duration}%` }} />
          {session.note && <p className="mt-2 inline-block rounded-xl border border-white/40 bg-white/15 px-3 py-0.5 text-xs">{session.note}</p>}
        </div>
        <div className="pointer-events-auto flex max-w-[55%] flex-wrap justify-end gap-2">
          {viewWords && (
            <button className={pill} onPointerDown={stop} onClick={press(() => session.nextView())}>
              {cap("V")}
              {viewWords}
            </button>
          )}
          {walkWords && (
            <button className={pill} onPointerDown={stop} onClick={press(() => session.setWalking(!session.walking))}>
              {cap("G")}
              {walkWords}
            </button>
          )}
          {session.offersSongs && (
            <button className={pill} onPointerDown={stop} onClick={press(() => session.openSongs())}>
              {cap("L")}
              Songs
            </button>
          )}
          {session.offersCrowd && (
            <button
              className={`flex min-h-11 items-center gap-2 rounded-full px-4 text-sm shadow ${session.crowdOn ? "bg-game-grad text-white" : `${BOX} text-white`}`}
              aria-pressed={session.crowdOn}
              onPointerDown={stop}
              onClick={press(() => session.toggleCrowd())}
            >
              {cap("B")}
              {/* (as the walk's pill: just "Crowd" on touch screens, its colour saying on or off) */}
              {touch ? <>Crowd{session.crowdOn && <Check size={16} aria-hidden />}</> : session.crowdOn ? "Crowd: On" : "Crowd: Off"}
            </button>
          )}
          {session.offersSongs && (
            <button className={pill} onPointerDown={stop} onClick={press(() => session.replay())}>
              {cap("R")}
              Replay
            </button>
          )}
          {session.hasNextSong && (
            <button className={pill} onPointerDown={stop} onClick={press(() => session.nextSong())}>
              {cap("N")}
              Next song
            </button>
          )}
          <button className={pill} onPointerDown={stop} onClick={press(() => session.askLeave())}>
            {cap("Esc")}
            Leave
          </button>
        </div>
      </div>

      {waiting && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="rounded-full bg-black/50 px-4 py-2 text-sm">{waiting}</p>
          {/* (the song's audio slow to start: the choreo viewer's offer) */}
          {session.slowAudio && (
            <button className="pointer-events-auto min-h-11 rounded-full bg-white px-5 text-sm text-ink" onPointerDown={stop} onClick={press(() => session.playWithoutSound())}>
              Play without sound
            </button>
          )}
        </div>
      )}

      {session.confirmingLeave && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/50 p-4" onPointerDown={stop} onClick={() => session.stayOn()}>
          <div className={`flex flex-col items-center rounded-3xl ${BOX} px-8 py-6 text-white`} onClick={(e) => e.stopPropagation()}>
            <p className="mb-5 text-xl">Leave the performance?</p>
            <div className="flex gap-3">
              <button className="flex min-h-11 items-center gap-2 rounded-full bg-white px-5 text-ink" onClick={press(() => session.stayOn())}>
                {cap("Esc")}
                Stay
              </button>
              <button className="flex min-h-11 items-center gap-2 rounded-full bg-game-grad px-5 text-white" onClick={() => session.leave()}>
                {cap("Enter")}
                Leave
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * A list to pick from (CampusMenu.cs as the shows use it): a venue's shows, or a show's songs with their subtitles,
 * lengths and note chips (the one playing marked, opened from the concert bar). A tap round it, or Esc, closes it (its own `menu` layer has the keys meanwhile).
 */
export function ShowPicker({ title, items, close }: { title: string; items: PickerItem[]; close: () => void }) {
  const stop = (e: React.PointerEvent) => e.stopPropagation();
  return (
    <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/60 p-4" onPointerDown={stop} onClick={close}>
      <p className="mb-4 text-xl text-white">{title}</p>
      <div className="flex max-h-[70dvh] w-full max-w-md flex-col gap-2 overflow-y-auto">
        {items.map((item, i) => (
          <button
            key={i}
            className={`flex flex-col items-start rounded-xl px-4 py-3 text-left text-white hover:bg-white/20 ${item.current ? "bg-white/20 ring-1 ring-white/60" : "bg-white/10"}`}
            aria-current={item.current || undefined}
            onClick={(e) => {
              e.stopPropagation();
              item.pick();
            }}
          >
            <span className="text-base">
              {item.label}
              {item.current && <span className="ml-2 text-xs text-white/75">Playing</span>}
            </span>
            {item.sub && <span className="text-sm text-white/75">{item.sub}</span>}
            {item.chip && <span className="mt-1 rounded-xl border border-white/40 bg-white/15 px-3 py-0.5 text-xs">{item.chip}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

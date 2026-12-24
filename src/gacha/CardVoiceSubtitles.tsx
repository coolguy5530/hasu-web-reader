import { useEffect, useMemo, useRef, useState } from "react";
import { atLeast } from "../live/LiveSubtitles";
import { MEMBER_COLORS } from "../live/memberColors";
import { voiceCuesFor, type CardDetail, type VoiceSubCue } from "./cardDetail";
import { gachaSound, useActiveVoice } from "./sound";

/**
 * A card's voice lines as subtitles over its picture (#156): the get movie's and training movie's lines and one played
 * from the Voices list, all on gachaSound's one voice channel, timed off its audio clock (scripts/align_card_voices.py
 * --ja-only). The box is LiveSubtitles' (the speaker's colour on black), Japanese only: the English is beta's.
 */

function cueAt(cues: VoiceSubCue[], t: number): number {
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (t < cues[mid].s) hi = mid - 1;
    else if (t > cues[mid].e) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/** The line of `series` playing now, its subtitles, and the one being said (-1 between them, or while `enabled` is
 *  off, when nothing ticks); state changes only when that index does, not every frame. */
export function useActiveVoiceSub(series: number, detail: CardDetail | null, defaultCid: number | null, enabled = true) {
  const voice = useActiveVoice();
  const active = voice && voice.series === series ? voice : null;
  const cues = useMemo(() => (active ? voiceCuesFor(detail, active.cue, defaultCid) : []), [active?.cue, detail, defaultCid]);
  const [cueIdx, setCueIdx] = useState(-1);
  useEffect(() => {
    setCueIdx(-1);
    if (!enabled || !active || active.startedAt === null || !cues.length) return;
    let raf = 0;
    const tick = () => {
      setCueIdx(cueAt(cues, gachaSound.voiceTime(active)));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active?.id, active?.startedAt, cues, enabled]);
  return { active, cues, cueIdx };
}

type Shown = { voiceId: number; cueIdx: number; cue: VoiceSubCue };

/** The subtitle over the picture: the outgoing line fades out before the next fades in, a quicker fade between two
 *  phrases of one line than when another line takes over. `lift` keeps it above the picture's bottom buttons. */
export function HeroVoiceSubtitles({ series, detail, defaultCid, enabled = true, lift = 12 }: {
  series: number;
  detail: CardDetail | null;
  defaultCid: number | null;
  enabled?: boolean;
  lift?: number;
}) {
  const { active, cues, cueIdx } = useActiveVoiceSub(series, detail, defaultCid, enabled);
  const wanted: Shown | null = enabled && active && cueIdx >= 0 && cues[cueIdx] ? { voiceId: active.id, cueIdx, cue: cues[cueIdx] } : null;
  const [shown, setShown] = useState<Shown | null>(null);
  const [visible, setVisible] = useState(false);
  const timer = useRef<number | null>(null);
  const raf = useRef(0);

  useEffect(() => {
    // a fade-in queued by the last swap mustn't land after this run hides the box
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    cancelAnimationFrame(raf.current);
    if (!wanted) {
      setVisible(false);
      timer.current = window.setTimeout(() => setShown(null), 220);
      return;
    }
    if (shown && shown.voiceId === wanted.voiceId && shown.cueIdx === wanted.cueIdx) {
      setVisible(true);
      return;
    }
    if (shown && visible) {
      setVisible(false);
      timer.current = window.setTimeout(() => {
        timer.current = null;
        setShown(wanted);
        raf.current = requestAnimationFrame(() => setVisible(true));
      }, shown.voiceId !== wanted.voiceId ? 180 : 110);
      return;
    }
    setShown(wanted);
    raf.current = requestAnimationFrame(() => setVisible(true));
  }, [wanted?.voiceId, wanted?.cueIdx, enabled]);
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
    cancelAnimationFrame(raf.current);
  }, []);

  if (!shown?.cue.ja) return null;
  const hex = shown.cue.c !== null ? MEMBER_COLORS[shown.cue.c] : undefined;
  return (
    <div aria-live="polite" className="pointer-events-none absolute inset-x-0 z-20 flex justify-center px-4 sm:px-14" style={{ bottom: lift }}>
      <div className={`max-w-[min(92%,42rem)] text-center transition-opacity duration-200 ease-out motion-reduce:transition-none ${visible ? "opacity-100" : "opacity-0"}`}>
        <p
          lang="ja"
          className="inline-block whitespace-pre-line rounded-lg bg-black/80 px-3 py-1.5 font-jp text-[clamp(12px,1.7vw,15px)] font-medium leading-snug shadow-lg"
          style={{ color: hex ? atLeast(hex, 0.48) : "#ffffff" }}
        >
          {shown.cue.ja}
        </p>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { atLeast } from "../live/LiveSubtitles";
import { MEMBER_COLORS } from "../live/memberColors";
import { voiceCuesFor, type CardDetail, type VoiceSubCue } from "./cardDetail";
import { gachaSound, useActiveVoice } from "./sound";
import type { Lang } from "./strings";

/**
 * A card's voice lines as subtitles over its picture (#156): the get movie's and training movie's lines and one played
 * from the Voices list, all on gachaSound's one voice channel, timed off its audio clock (scripts/align_card_voices.py
 * --ja-only). The box is LiveSubtitles' (the speaker's colour on black). On the beta the English line shows over the
 * Japanese in the English UI, and each row in Voices has its transcript (VoiceRowBody).
 */

export function cueAt(cues: VoiceSubCue[], t: number): number {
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

/** The line of `series` on the voice channel, its subtitles, and the one being said where its clock stands (-1 between
 *  them, or while `enabled` is off, when nothing ticks); state changes only when that index does, not every frame. */
export function useActiveVoiceSub(series: number, detail: CardDetail | null, defaultCid: number | null, enabled = true) {
  const voice = useActiveVoice();
  const active = voice && voice.series === series ? voice : null;
  const cues = useMemo(() => (active ? voiceCuesFor(detail, active.cue, defaultCid) : []), [active?.cue, detail, defaultCid]);
  const [cueIdx, setCueIdx] = useState(-1);
  // a row's thin progress line (VoiceRowBody), its width set each frame
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!enabled || !active || !cues.length) return setCueIdx(-1);
    // where the clock stands now (held while paused, moved by a seek), then each frame while it runs
    const at = () => {
      const v = gachaSound.activeVoice();
      if (v?.id !== active.id) return -1;
      const s = gachaSound.voiceTime(v);
      if (barRef.current) barRef.current.style.width = `${v.length ? Math.min(100, Math.max(0, (s / v.length) * 100)) : 0}%`;
      return cueAt(cues, s);
    };
    setCueIdx(at());
    if (!active.playing) return;
    let raf = 0;
    const tick = () => {
      setCueIdx(at());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active?.id, active?.playing, active?.seeks, active?.length, cues, enabled]);
  return { active, cues, cueIdx, barRef };
}

export type Shown = { voiceId: number; cueIdx: number; cue: VoiceSubCue };

/** The subtitle over the picture: the outgoing line fades out before the next fades in, a quicker fade between two
 *  phrases of one line than when another line takes over. `lift` keeps it above the picture's bottom buttons. */
export function HeroVoiceSubtitles({ series, detail, defaultCid, lang, enabled = true, lift = 12, fullscreen = false }: {
  series: number;
  detail: CardDetail | null;
  defaultCid: number | null;
  /** the English line, where there is one, over the Japanese in the English UI */
  lang: Lang;
  enabled?: boolean;
  lift?: number;
  /** over a full-screen movie: larger */
  fullscreen?: boolean;
}) {
  const { active, cues, cueIdx } = useActiveVoiceSub(series, detail, defaultCid, enabled);
  const wanted: Shown | null = enabled && active && cueIdx >= 0 && cues[cueIdx] ? { voiceId: active.id, cueIdx, cue: cues[cueIdx] } : null;
  return <VoiceSubBox wanted={wanted} lang={lang} lift={lift} fullscreen={fullscreen} />;
}

/** The box itself (LiveSubtitles' look: the speaker's colour on black, the English over the Japanese), fading between
 *  the lines it's given; the card game's live shows its cards' lines in it too (src/stage/page/LiveView.tsx). */
export function VoiceSubBox({ wanted, lang, lift = 12, top, fullscreen = false }: {
  wanted: Shown | null;
  lang: Lang;
  lift?: number;
  /** hung from this far down instead (a longer line grows down, not into what's above): the card game's live */
  top?: string;
  fullscreen?: boolean;
}) {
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
  }, [wanted?.voiceId, wanted?.cueIdx]);
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
    cancelAnimationFrame(raf.current);
  }, []);

  if (!shown) return null;
  const { cue } = shown;
  const en = lang === "en" ? cue.en : "";
  if (!en && !cue.ja) return null;
  const hex = cue.c !== null ? MEMBER_COLORS[cue.c] : undefined;
  const big = fullscreen ? "text-[clamp(14px,2.4vmin,22px)]" : "text-[clamp(12px,1.7vw,15px)]";
  return (
    <div aria-live="polite" className={`pointer-events-none absolute inset-x-0 z-20 flex justify-center px-4 transition-[bottom] duration-200 ease-out ${top ? "" : "sm:px-14"}`} style={top ? { top } : { bottom: lift }}>
      <div className={`max-w-[min(92%,42rem)] text-center transition-opacity duration-200 ease-out motion-reduce:transition-none ${visible ? "opacity-100" : "opacity-0"}`}>
        <div className="inline-block rounded-lg bg-black/80 px-3 py-1.5 shadow-lg">
          <p lang={en ? "en" : "ja"} className={`whitespace-pre-line font-medium leading-snug ${en ? "" : "font-jp"} ${big}`} style={{ color: hex ? atLeast(hex, 0.48) : "#ffffff" }}>
            {en || cue.ja}
          </p>
          {en && cue.ja && (
            <p lang="ja" className={`mt-0.5 whitespace-pre-line font-jp leading-snug text-white/80 ${fullscreen ? "text-[clamp(11px,1.7vmin,16px)]" : "text-[clamp(10px,1.3vw,12px)]"}`}>
              {cue.ja}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Live synced subtitle strip + phrase-highlighted transcript inside the playing voice line row.
 * Ensures users scrolled down to the Voices section (especially on phones) see the live synced subtitle
 * right where they tapped Play, with smooth fade transitions and active-phrase highlighting.
 */
export function VoiceRowBody({
  cues,
  active,
  expanded,
  cueIdx,
  barRef,
  ja,
  en,
  lang,
  defaultCid,
  source,
}: {
  cues: VoiceSubCue[];
  active: boolean;
  expanded: boolean;
  cueIdx: number;
  barRef: React.RefObject<HTMLDivElement>;
  ja?: string;
  en?: string;
  lang: Lang;
  defaultCid: number | null;
  /** Per-line English translation attribution (shown conditionally when expanded in EN mode). */
  source?: { kind: "human"; href: string } | { kind: "ai" };
}) {
  const liveCue = active && cueIdx >= 0 ? cues[cueIdx] : null;
  const [shownCue, setShownCue] = useState<VoiceSubCue | null>(null);
  const [shownVisible, setShownVisible] = useState(false);

  useEffect(() => {
    if (!active || !liveCue) {
      setShownVisible(false);
      const id = window.setTimeout(() => setShownCue(null), 180);
      return () => clearTimeout(id);
    }
    setShownCue(liveCue);
    const raf = requestAnimationFrame(() => setShownVisible(true));
    return () => cancelAnimationFrame(raf);
  }, [active, liveCue]);

  if (!active && !expanded) return null;

  const rawHex = (shownCue?.c ?? defaultCid) !== null ? MEMBER_COLORS[(shownCue?.c ?? defaultCid) as number] : undefined;
  const tint = rawHex ? atLeast(rawHex, 0.48) : "#ffffff";
  const isMulti = cues.length > 1;
  // Show the live synced subtitle strip while playing: always when collapsed (so playing lines show live subs
  // without expanding the whole monologue), and for multi-phrase cues when expanded.
  const showLiveStrip = active && !!shownCue && (!expanded || isMulti);

  return (
    <div className="border-t border-line/60">
      {/* Thin playback progress bar while active */}
      {active && (
        <div className="h-0.5 w-full overflow-hidden bg-white/10">
          <div ref={barRef} className="h-full bg-action transition-none" style={{ width: "0%" }} />
        </div>
      )}

      {/* Live synced subtitle strip inside the active voice row */}
      {showLiveStrip && shownCue && (
        <div className={`${expanded ? "border-b border-line/40" : ""} bg-black/45 px-3 py-2`}>
          <div
            className={`transition-opacity duration-150 ease-out motion-reduce:transition-none ${
              shownVisible ? "opacity-100" : "opacity-0"
            }`}
          >
            {lang === "en" && shownCue.en ? (
              <>
                <p className="text-[13px] font-medium leading-snug" style={{ color: tint }}>
                  {shownCue.en}
                </p>
                {shownCue.ja && (
                  <p lang="ja" className="mt-0.5 font-jp text-[11px] leading-snug text-white/75">
                    {shownCue.ja}
                  </p>
                )}
              </>
            ) : (
              <p lang="ja" className="font-jp text-[13px] font-medium leading-snug" style={{ color: tint }}>
                {shownCue.ja}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Full transcript when expanded (highlights the currently spoken phrase inline while playing) */}
      {expanded && (
        <div className="px-3 py-2">
          {active && isMulti ? (
            <>
              {lang === "en" && en && (
                <p className="text-[13px] leading-relaxed">
                  {cues.map((c, i) => {
                    const hit = i === cueIdx;
                    const cHex = c.c !== null ? MEMBER_COLORS[c.c] : undefined;
                    const cTint = cHex ? atLeast(cHex, 0.48) : undefined;
                    return (
                      <span
                        key={i}
                        className={`transition-colors duration-200 ${
                          hit ? "rounded bg-white/10 px-0.5 font-medium" : "text-fg/55"
                        }`}
                        style={hit ? { color: cTint } : undefined}
                      >
                        {c.en}
                        {i < cues.length - 1 ? " " : ""}
                      </span>
                    );
                  })}
                </p>
              )}
              {ja && (
                <p
                  lang="ja"
                  className={`font-jp leading-relaxed ${
                    lang === "en" && en ? "mt-1.5 text-[11px]" : "text-[13px]"
                  }`}
                >
                  {cues.map((c, i) => {
                    const hit = i === cueIdx;
                    const cHex = c.c !== null ? MEMBER_COLORS[c.c] : undefined;
                    const cTint = cHex ? atLeast(cHex, 0.48) : undefined;
                    return (
                      <span
                        key={i}
                        className={`transition-colors duration-200 ${
                          hit
                            ? lang === "en" && en
                              ? "text-fg/95 font-medium"
                              : "rounded bg-white/10 px-0.5 font-medium"
                            : lang === "en" && en
                              ? "text-muted/65"
                              : "text-fg/55"
                        }`}
                        style={hit && !(lang === "en" && en) ? { color: cTint } : undefined}
                      >
                        {c.ja}
                      </span>
                    );
                  })}
                </p>
              )}
            </>
          ) : (
            <>
              {en && (
                <p
                  className="whitespace-pre-line text-[13px] leading-relaxed transition-colors duration-200"
                  style={active ? { color: tint } : undefined}
                >
                  {en}
                </p>
              )}
              {ja && (
                <p
                  lang="ja"
                  className={`whitespace-pre-line font-jp leading-relaxed transition-colors duration-200 ${
                    en ? "mt-1.5 text-[11px] text-muted" : "text-[13px] text-fg/85"
                  }`}
                  style={active && !en ? { color: tint } : undefined}
                >
                  {ja}
                </p>
              )}
            </>
          )}
          {lang === "en" && source && (
            <div className="mt-1.5 text-[10px] text-muted">
              {source.kind === "human" ? (
                <a
                  href={source.href}
                  target="_blank"
                  rel="noreferrer"
                  className="text-action underline underline-offset-2"
                >
                  LLLL Voices
                </a>
              ) : (
                "AI translation"
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { atLeast } from "../live/LiveSubtitles";
import { MEMBER_COLORS } from "../live/memberColors";
import { voiceCuesFor, type CardDetail, type VoiceSubCue } from "./cardDetail";
import { gachaSound, useActiveVoice, type ActiveVoice } from "./sound";
import type { Lang } from "./strings";

/**
 * Timed subtitle overlay and inline voice-row highlight for card voice lines (#156, #412).
 *
 * Uses the same member-tinted translucent dark box styling as `LiveSubtitles` (`atLeast(color, 0.42)` on
 * `bg-black/80`), driven off `gachaSound`'s Web Audio clock (`gachaSound.voiceTime`) with zero 60 fps React
 * churn (state updates only when the active phrase index changes). Handles seamless fade-out -> fade-in
 * transitions both between phrases and when a manual voice overrides an active get movie.
 */

interface ActiveSubtitleSnapshot {
  voiceId: number;
  cueIdx: number;
  cue: VoiceSubCue;
}

function findCueIndex(cues: VoiceSubCue[], t: number): number {
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = cues[mid];
    if (t < c.s) hi = mid - 1;
    else if (t > c.e) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/**
 * Tracks the currently spoken phrase of `series`'s active voice line (get movie or manual).
 * Returns the active `ActiveVoice`, its expanded `cues`, the active `cueIdx` (-1 during silence),
 * and a `progressEl` callback ref to animate an inline progress bar directly in rAF.
 */
export function useActiveVoiceSub(series: number, detail: CardDetail | null, defaultCid: number | null) {
  const rawActive = useActiveVoice();
  const active: ActiveVoice | null = rawActive && rawActive.series === series ? rawActive : null;
  const cues = useMemo(
    () => (active ? voiceCuesFor(detail, active.cue, defaultCid) : []),
    [active?.cue, detail, defaultCid],
  );
  // the line's length from the card's data (sound.ts's ActiveVoice carries none), for the progress bar
  const duration = active ? detail?.voiceLen?.[active.cue] ?? 0 : 0;
  const [cueIdx, setCueIdx] = useState(-1);
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!active || active.startedAt === null || !cues.length) {
      setCueIdx(-1);
      if (barRef.current) barRef.current.style.width = "0%";
      return;
    }
    let raf = 0;
    let lastIdx = -2;
    const tick = () => {
      const t = gachaSound.voiceTime(active);
      const idx = findCueIndex(cues, t);
      if (idx !== lastIdx) {
        lastIdx = idx;
        setCueIdx(idx);
      }
      if (barRef.current && duration > 0) {
        const pct = Math.min(100, Math.max(0, (t / duration) * 100));
        barRef.current.style.width = `${pct.toFixed(2)}%`;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active?.id, active?.startedAt, duration, cues]);

  return { active, cues, cueIdx, barRef };
}

/** Smoothly transitioning subtitle box over the hero stage / get movie (inline and fullscreen). */
export function HeroVoiceSubtitles({
  series,
  detail,
  defaultCid,
  lang,
  enabled = true,
  lift = 12,
  fullscreen = false,
}: {
  series: number;
  detail: CardDetail | null;
  defaultCid: number | null;
  lang: Lang;
  enabled?: boolean;
  /** Bottom clearance in px (above bottom corner controls or fullscreen chrome). */
  lift?: number;
  fullscreen?: boolean;
}) {
  const { active, cues, cueIdx } = useActiveVoiceSub(series, detail, defaultCid);
  const wanted: ActiveSubtitleSnapshot | null =
    enabled && active && cueIdx >= 0 && cues[cueIdx]
      ? { voiceId: active.id, cueIdx, cue: cues[cueIdx] }
      : null;

  // Two-phase smooth fade: when switching voices (e.g. get movie -> manual override) or clearing,
  // fade the outgoing line to opacity 0 first (~180 ms), then swap and fade the incoming line in cleanly.
  const [shown, setShown] = useState<ActiveSubtitleSnapshot | null>(null);
  const [visible, setVisible] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (!wanted) {
      setVisible(false);
      timer.current = window.setTimeout(() => {
        setShown(null);
        timer.current = null;
      }, 220);
      return;
    }
    // Same phrase already visible: keep steady
    if (shown && shown.voiceId === wanted.voiceId && shown.cueIdx === wanted.cueIdx) {
      setVisible(true);
      return;
    }
    // Voice override or phrase swap while another line is visible: brief fade-out -> swap -> fade-in
    if (shown && visible) {
      const fadeMs = shown.voiceId !== wanted.voiceId ? 180 : 110;
      setVisible(false);
      timer.current = window.setTimeout(() => {
        setShown(wanted);
        requestAnimationFrame(() => setVisible(true));
        timer.current = null;
      }, fadeMs);
      return;
    }
    // Appearing from silence
    setShown(wanted);
    const raf = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(raf);
  }, [wanted?.voiceId, wanted?.cueIdx, enabled]);

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  if (!shown) return null;
  const { cue } = shown;
  const primary = lang === "en" && cue.en ? cue.en : cue.ja;
  const secondary = lang === "en" && cue.en && cue.ja ? cue.ja : null;
  if (!primary) return null;

  const rawHex = cue.c !== null ? MEMBER_COLORS[cue.c] : undefined;
  const tint = rawHex ? atLeast(rawHex, 0.48) : "#ffffff";

  return (
    <div
      aria-live="polite"
      className="pointer-events-none absolute inset-x-0 z-20 flex justify-center px-4 transition-[bottom] duration-200 ease-out sm:px-14"
      style={{ bottom: lift }}
    >
      <div
        className={`max-w-[min(92%,42rem)] text-center transition-opacity duration-200 ease-out motion-reduce:transition-none ${
          visible ? "opacity-100" : "opacity-0"
        }`}
      >
        <div
          className={`inline-block rounded-lg bg-black/80 px-3 py-1.5 shadow-lg backdrop-blur-[2px] ${
            fullscreen ? "px-4 py-2" : ""
          }`}
        >
          <p
            lang={lang === "en" && cue.en ? "en" : "ja"}
            className={`whitespace-pre-line font-medium leading-snug ${
              lang === "en" && cue.en ? "" : "font-jp"
            } ${fullscreen ? "text-[clamp(14px,2.4vmin,22px)]" : "text-[clamp(12px,1.7vw,15px)]"}`}
            style={{ color: tint }}
          >
            {primary}
          </p>
          {secondary && (
            <p
              lang="ja"
              className={`mt-0.5 whitespace-pre-line font-jp leading-snug text-white/80 ${
                fullscreen ? "text-[clamp(11px,1.7vmin,16px)]" : "text-[clamp(10px,1.3vw,12px)]"
              }`}
            >
              {secondary}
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

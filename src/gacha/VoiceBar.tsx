import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { LoaderCircle, Pause, Play, RotateCcw, Square } from "lucide-react";
import { gachaSound, useLineLoading, type ActiveVoice } from "./sound";
import type { Lang } from "./strings";

/**
 * The card page's voice line controls on the picture (#156): YouTube's play bar in one row (play / pause, stop, the
 * playhead to drag, the time), the menu of lines to play out of its button, and the same bar docked at the bottom of
 * the screen when the picture is scrolled away. They drive gachaSound's line clock: a movie's line with its movie
 * (sound.ts, ActiveVoice).
 */

export const BAR_TEXT = {
  ja: { play: "再生", pause: "一時停止", stop: "停止", replay: "もう一度", seek: "再生位置", lines: "ボイス", back: "カードへ戻る" },
  en: { play: "Play", pause: "Pause", stop: "Stop", replay: "Replay", seek: "Seek", lines: "Voices", back: "Back to the card" },
};

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** a line's length, in Voices and the list on the picture: tenths under a minute (a 1 s line isn't "0:00"), m:ss above */
export const fmtLength = (s: number) => (s < 60 ? `${s.toFixed(1)}s` : fmt(Math.round(s)));

/** Where the clock stands over its whole run (a movie's from its start), 0..1, and the run's length. */
function span(v: ActiveVoice) {
  const total = v.lead + v.length;
  return { total, at: total ? Math.min(total, gachaSound.position()) : 0 };
}

/** A download's fill (useLineLoading): how wide, and pulsing while there's no size to go by or it's being decoded. */
function downloadFill(p: number | null): { width: string; pulse: boolean } {
  return p === null ? { width: "100%", pulse: true } : { width: `${Math.max(0, p) * 100}%`, pulse: false };
}

/** Taps and drags on a control stay off the picture (its swipe to the next card, its tap to show or hide the bar). */
const keep = { onPointerDown: (e: React.PointerEvent) => e.stopPropagation(), onPointerUp: (e: React.PointerEvent) => e.stopPropagation(), onClick: (e: React.MouseEvent) => e.stopPropagation() };

/** The play bar for `voice`: drawn from the clock each frame while it runs (no re-render per frame). `children`: more
 *  buttons at its end (the picture's own, so the picture keeps one row of controls). */
export function VoiceBar({ voice, lang, name, onInteract, className = "", children }: {
  voice: ActiveVoice;
  lang: Lang;
  /** the line's name, shown at the bar's start (the docked bar) */
  name?: ReactNode;
  /** any use of the bar (it stays shown a while longer) */
  onInteract?: () => void;
  className?: string;
  children?: ReactNode;
}) {
  const t = BAR_TEXT[lang];
  const track = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const knob = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const length = useRef<HTMLSpanElement>(null);
  // a drag's point, s: the knob and time follow it, and the line seeks there once, on release (a seek per move would
  // restart the voice and re-render the page a hundred times a second)
  const drag = useRef<number | null>(null);
  const draw = useRef(() => {});
  // its file still coming in (it can take seconds on a slow link), and nothing running yet: the track fills with the
  // download and the time says how far it is (a movie already playing keeps its time; its line joins when it's in)
  const loading = useLineLoading();
  const downloading = loading !== -1 && !voice.playing;
  useEffect(() => {
    draw.current = () => {
      if (downloading) {
        const d = downloadFill(loading);
        if (fill.current) {
          fill.current.style.width = d.width;
          fill.current.style.opacity = d.pulse ? "" : "0.6";
          fill.current.classList.toggle("animate-pulse", d.pulse);
        }
        if (knob.current) knob.current.style.visibility = "hidden";
        if (time.current) time.current.textContent = loading === null ? "…" : `${Math.round(loading * 100)}%`;
        if (length.current) length.current.textContent = "";
        return;
      }
      if (fill.current) {
        fill.current.style.opacity = "";
        fill.current.classList.remove("animate-pulse");
      }
      if (knob.current) knob.current.style.visibility = "";
      const { total, at: now } = span(voice);
      const at = drag.current ?? now;
      const f = total ? at / total : 0;
      if (fill.current) fill.current.style.width = `${f * 100}%`;
      if (knob.current) knob.current.style.left = `${f * 100}%`;
      // (the total rounded up, so a 1.8 s line ends at 0:02, not past its own 0:01)
      if (time.current) time.current.textContent = fmt(at);
      if (length.current) length.current.textContent = ` / ${total ? fmt(Math.ceil(total)) : "-:--"}`;
      track.current?.setAttribute("aria-valuenow", String(Math.round(at)));
    };
    draw.current();
    if (!voice.playing) return;
    let raf = 0;
    const tick = () => {
      draw.current();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [voice, downloading, loading]);

  /** the point under `x` on the playhead, s */
  const pointAt = (x: number) => {
    const el = track.current;
    const { total } = span(voice);
    if (!el || !total) return null;
    const r = el.getBoundingClientRect();
    return Math.min(total, Math.max(0, ((x - r.left) / r.width) * total));
  };
  // a line about to start on its own (its file downloading, its movie not started): the button spins, and pressing it
  // holds the line
  const waiting = gachaSound.waiting(voice);
  const toggle = () => {
    gachaSound.toggle();
    onInteract?.();
  };
  const icon = "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white hover:bg-white/15";
  return (
    <div data-voice-bar className={`flex items-center gap-1 ${className}`} {...keep}>
      {name}
      <button type="button" onClick={toggle} aria-label={voice.ended ? t.replay : voice.playing || waiting ? t.pause : t.play} title={voice.ended ? t.replay : voice.playing || waiting ? t.pause : t.play} aria-busy={waiting || undefined} className={`${icon} ${FOCUS}`}>
        {voice.ended ? <RotateCcw size={16} /> : waiting ? <LoaderCircle size={16} className="animate-spin" /> : voice.playing ? <Pause size={16} className="fill-white" /> : <Play size={16} className="ml-0.5 fill-white" />}
      </button>
      <button
        type="button"
        onClick={() => {
          gachaSound.stop();
          onInteract?.();
        }}
        aria-label={t.stop}
        title={t.stop}
        className={`${icon} ${FOCUS}`}
      >
        <Square size={13} className="fill-white" />
      </button>
      {/* the playhead: a tap or a drag anywhere on it (the live viewer's scrub bar) */}
      <div
        ref={track}
        role="slider"
        tabIndex={0}
        aria-label={t.seek}
        aria-valuemin={0}
        aria-valuemax={Math.round(voice.lead + voice.length)}
        className={`relative mx-1.5 h-9 min-w-0 flex-1 cursor-pointer touch-none ${voice.length ? "" : "pointer-events-none"} ${FOCUS}`}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = pointAt(e.clientX);
          draw.current();
          onInteract?.();
        }}
        onPointerMove={(e) => {
          if (drag.current === null) return;
          drag.current = pointAt(e.clientX);
          draw.current();
          onInteract?.();
        }}
        onPointerUp={(e) => {
          e.stopPropagation();
          const to = drag.current;
          drag.current = null;
          if (to !== null) gachaSound.seek(to);
        }}
        onPointerCancel={() => {
          drag.current = null;
          draw.current();
        }}
        onKeyDown={(e) => {
          const step = e.key === "ArrowLeft" ? -5 : e.key === "ArrowRight" ? 5 : 0;
          if (!step) return;
          e.preventDefault();
          e.stopPropagation(); // not the page's previous / next card
          gachaSound.seek(gachaSound.position() + step);
          onInteract?.();
        }}
      >
        <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded bg-white/30" />
        <div ref={fill} className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded bg-action-gradient" />
        <div ref={knob} className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow" />
      </div>
      {/* the time: on a phone, where the playhead shares the row with the picture's buttons, only where it stands (none
          under 375 px); the whole length from 640 px */}
      <span className="hidden shrink-0 pr-1 font-sans text-[11px] tabular-nums text-white/85 xs:inline">
        <span ref={time} />
        <span ref={length} className="hidden sm:inline" />
      </span>
      {children}
    </div>
  );
}

/**
 * The card's lines in a menu that opens out of the line list button, above it (rendered in a `relative` box with the
 * button): one tapped plays (the one on the channel pauses or plays) and the menu closes. A tap outside it only closes
 * it (a tap on the picture goes no further: not its show/hide, not the full screen's close; elsewhere on the page it
 * does what it does), as does the focus leaving it; closed, the focus goes back to the button. It fits in the picture
 * (`[data-picture]`) above the button and below any `[data-picture-top]` controls, shifted in from the picture's left
 * edge on a narrow phone, the list scrolling where the lines don't.
 */
export function VoicePicker({ lines, current, lang, onPick, onClose }: {
  lines: { cue: string; name: string; length?: number }[];
  current: ActiveVoice | null;
  lang: Lang;
  onPick: (cue: string) => void;
  onClose: () => void;
}) {
  const t = BAR_TEXT[lang];
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // where it fits (measured as it opens and as the screen changes), and opened (it grows out of the button on the
  // frame after it's placed)
  const [place, setPlace] = useState<{ maxHeight: number; width: number; right: number }>();
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const menu = ref.current;
    const box = menu?.parentElement;
    if (!menu || !box) return;
    const measure = () => {
      const b = box.getBoundingClientRect();
      const picture = box.closest("[data-picture]");
      const p = picture?.getBoundingClientRect() ?? { top: 0, left: 0, width: innerWidth };
      const top = Math.max(p.top, picture?.querySelector("[data-picture-top]")?.getBoundingClientRect().bottom ?? 0);
      const width = Math.min(256, p.width - 16);
      setPlace({ maxHeight: Math.max(112, b.top - top - 16), width, right: -Math.max(0, p.left + 8 - (b.right - width)) });
    };
    measure();
    addEventListener("resize", measure);
    // the line on the channel (else the first) takes the focus, for the keyboard
    (menu.querySelector<HTMLElement>("[aria-pressed=true]") ?? menu.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
    const raf = requestAnimationFrame(() => setOpen(true));
    return () => {
      removeEventListener("resize", measure);
      cancelAnimationFrame(raf);
      // (the button is the box's first)
      if (menu.contains(document.activeElement)) box.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const box = ref.current?.parentElement;
      if (!box || box.contains(e.target as Node)) return;
      close.current();
      if (!box.closest("[data-picture]")?.contains(e.target as Node)) return;
      // a press on the picture: its click is the menu's alone (none comes from a drag: the next press or a cancel
      // disarms it)
      const disarm = () => {
        removeEventListener("click", eat, true);
        removeEventListener("pointerdown", disarm, true);
        removeEventListener("pointercancel", disarm, true);
      };
      const eat = (c: MouseEvent) => {
        c.stopPropagation();
        c.preventDefault();
        disarm();
      };
      addEventListener("click", eat, true);
      addEventListener("pointercancel", disarm, true);
      setTimeout(() => addEventListener("pointerdown", disarm, true));
    };
    addEventListener("pointerdown", onDown, true);
    return () => removeEventListener("pointerdown", onDown, true);
  }, []);
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={t.lines}
      style={place}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.parentElement?.contains(e.relatedTarget as Node)) close.current();
      }}
      className={`absolute bottom-full right-0 z-40 mb-2 flex w-64 origin-[calc(100%-1.25rem)_100%] flex-col overflow-hidden rounded-xl border border-white/10 bg-[#10141c]/95 shadow-2xl backdrop-blur transition duration-150 ease-out motion-reduce:transition-none ${open ? "scale-100 opacity-100" : "scale-75 opacity-0"}`}
      {...keep}
    >
      <div className="shrink-0 px-3 pb-1 pt-2.5 font-jp text-xs font-medium text-white/60">{t.lines}</div>
      <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-1.5">
        {lines.map((l) => {
          const on = current?.cue === l.cue;
          return (
            <li key={l.cue}>
              <button
                type="button"
                onClick={() => onPick(l.cue)}
                aria-pressed={on}
                className={`flex h-10 w-full items-center gap-2.5 rounded-lg px-2 text-left font-jp text-[13px] text-white ${on ? "bg-white/15" : "hover:bg-white/10"} ${FOCUS}`}
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-action-gradient" aria-hidden>
                  {on && gachaSound.waiting(current) ? <LoaderCircle size={12} className="animate-spin" /> : on && current?.playing ? <Pause size={11} className="fill-white" /> : <Play size={11} className="ml-px fill-white" />}
                </span>
                <span className="min-w-0 flex-1 truncate">{l.name}</span>
                {l.length !== undefined && <span className="shrink-0 font-sans text-[11px] tabular-nums text-white/60">{fmtLength(l.length)}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The bar docked at the bottom of the screen while the picture is scrolled away: the subtitle being said over it,
 *  the line's name; a tap on either goes back to the picture. */
export function VoiceDock({ voice, lang, name, subtitle, subtitleLang = "ja", onBack }: {
  voice: ActiveVoice;
  lang: Lang;
  name: string;
  subtitle: string | null;
  subtitleLang?: Lang;
  onBack: () => void;
}) {
  const t = BAR_TEXT[lang];
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-[#0b0e14]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
      <div className="mx-auto max-w-6xl px-2 pt-1.5">
        <button type="button" onClick={onBack} aria-label={t.back} title={t.back} className={`block w-full rounded px-1.5 text-left ${FOCUS}`}>
          <span className="block truncate font-jp text-[11px] text-muted">{name}</span>
          <span lang={subtitleLang} className="line-clamp-2 min-h-[2.5em] font-jp text-[13px] leading-snug text-white">{subtitle ?? ""}</span>
        </button>
        <VoiceBar voice={voice} lang={lang} />
      </div>
    </div>
  );
}

/** A thin download line along the bottom of a voice row while its line's file comes in (Voices): it fills with the
 *  download, pulsing while there's no size to go by or it's being decoded. */
export function LineDownload() {
  const loading = useLineLoading();
  if (loading === -1) return null;
  const d = downloadFill(loading);
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-white/10" aria-hidden>
      <div className={`h-full bg-action-gradient ${d.pulse ? "animate-pulse" : ""}`} style={{ width: d.width }} />
    </div>
  );
}

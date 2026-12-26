/**
 * The player chrome the Fes×LIVE viewer (LiveViewer) and the Project SEKAI MV player (src/mv/MvViewer) share, so the
 * two behave alike: the layout's breakpoints, full screen's safe-area insets, the skip step and the double tap, the
 * skip buttons and the "‹ −5" flash a skip shows. YouTube is the reference (CLAUDE.md, "What this is for").
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Info, Minus, Plus, RotateCcw, RotateCw } from "lucide-react";
import { Keycap } from "../components/Keycap";
import { GameRange } from "../components/GameRange";
import { isTouch } from "./touch";

/** tailwind.config's `wide`: the side-by-side layout. */
export const WIDE_QUERY = "(min-width: 768px) and (min-height: 520px)";
/** A phone (touch and not the wide layout): the play bar is one row, like YouTube's mobile player. */
export const isPhone = () => matchMedia("(pointer: coarse)").matches && !matchMedia(WIDE_QUERY).matches;
/** isPhone, kept current as the window crosses the wide breakpoint or the pointer changes (a tablet's keyboard). */
export function usePhone(): boolean {
  const [phone, setPhone] = useState(isPhone);
  useEffect(() => {
    const mqs = [matchMedia(WIDE_QUERY), matchMedia("(pointer: coarse)")];
    const on = () => setPhone(isPhone());
    for (const mq of mqs) mq.addEventListener("change", on);
    return () => mqs.forEach((mq) => mq.removeEventListener("change", on));
  }, []);
  return phone;
}
/** The skip buttons' and arrow keys' step in seconds: 5, or 1 with Shift. */
export const skipFor = (shift: boolean) => (shift ? 1 : 5);
/** A second tap within this of the first is a double tap (Android's ViewConfiguration.DOUBLE_TAP_TIMEOUT). */
export const DOUBLE_TAP_MS = 300;
/** Playback speeds, the speed slider's stops and [ / ]'s steps. */
export const RATES = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
/**
 * Full screen's overlays sit at least 12 px (1 rem at the bottom) in from each edge, and clear of an iPhone's
 * status bar, notch, rounded corners and home indicator (env(safe-area-inset-*), with viewport-fit=cover):
 * on phones the camera row's Front button ran off the left edge, and the transport sat on the home indicator.
 */
export const SAFE_TOP_LEFT = "left-[max(0.75rem,env(safe-area-inset-left))] top-[max(0.75rem,env(safe-area-inset-top))]";
export const SAFE_LEFT = "left-[max(0.75rem,env(safe-area-inset-left))]";
/** Below the full-screen camera bar (its buttons are about 2.5 rem tall on touch screens). */
export const SAFE_BELOW_BAR = "top-[calc(max(0.75rem,env(safe-area-inset-top))+3rem)]";
export const SAFE_TOP_RIGHT =
  "left-[max(0.75rem,env(safe-area-inset-left))] right-[max(0.75rem,env(safe-area-inset-right))] top-[max(0.75rem,env(safe-area-inset-top))]";
export const SAFE_BOTTOM =
  "pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] wide:pl-[max(1rem,env(safe-area-inset-left))] wide:pr-[max(1rem,env(safe-area-inset-right))]";
export const HOME_TIP_STORAGE_KEY = "live-viewer:home-screen-tip";

export const fullscreenElement = () =>
  document.fullscreenElement ?? (document as unknown as { webkitFullscreenElement?: Element | null }).webkitFullscreenElement ?? null;

/** A ±seconds skip button: the circular arrow with the step inside it, popping when the step changes. */
export function SkipButton({ seconds, onClick, large = false }: { seconds: number; onClick: (e: React.MouseEvent) => void; large?: boolean }) {
  const back = seconds < 0;
  const n = Math.abs(seconds);
  const Icon = back ? RotateCcw : RotateCw;
  // pop only once the step has changed, not when the page first draws the buttons
  const first = useRef(n);
  const changed = useRef(false);
  changed.current ||= n !== first.current;
  return (
    <button
      onClick={onClick}
      className={large ? "rounded-full bg-black/35 p-2 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]" : "text-slate-300 hover:text-white touch:p-2.5"}
      aria-label={`${back ? "Back" : "Forward"} ${n} second${n === 1 ? "" : "s"}`}
      title={`${back ? "Back" : "Forward"} ${n} s (${back ? "←" : "→"}); hold Shift for 1 s`}
    >
      <span key={n} className={`relative flex items-center justify-center ${changed.current ? "animate-skip-pop" : ""}`}>
        <Icon size={large ? 30 : 24} strokeWidth={1.75} />
        <span className={`absolute pt-px font-medium leading-none ${large ? "text-[11px]" : "text-[9px]"}`}>{n}</span>
      </span>
    </button>
  );
}

export type SeekFlashState = { amount: number; n: number; fading: boolean } | null;

/**
 * A skip's YouTube-style "‹ −5" on that side of the stage: `flash(moved, repeat)` after each skip (skips the same way
 * while it shows add up, a held key's repeats without popping it in again); shown 0.6 s after the last, then faded.
 */
export function useSeekFlash(): [SeekFlashState, (moved: number, repeat?: boolean) => void] {
  const [seekFlash, setSeekFlash] = useState<SeekFlashState>(null);
  useEffect(() => {
    if (!seekFlash) return;
    const fade = window.setTimeout(() => setSeekFlash((f) => f && { ...f, fading: true }), 600);
    const clear = window.setTimeout(() => setSeekFlash(null), 850);
    return () => {
      window.clearTimeout(fade);
      window.clearTimeout(clear);
    };
  }, [seekFlash?.n, seekFlash?.amount]);
  const flash = (moved: number, repeat = false) => {
    if (Math.abs(moved) < 0.05) return;
    setSeekFlash((f) => ({
      amount: f && Math.sign(f.amount) === Math.sign(moved) ? f.amount + moved : moved,
      n: (f?.n ?? 0) + (repeat && f ? 0 : 1),
      fading: false,
    }));
  };
  return [seekFlash, flash];
}

export function SeekFlash({ flash }: { flash: SeekFlashState }) {
  if (!flash) return null;
  return (
    <div className={`pointer-events-none absolute top-1/2 z-10 -translate-y-1/2 ${flash.amount < 0 ? "left-[4%]" : "right-[4%]"}`}>
      <div
        key={flash.n} // pops in again on every tap
        className={`flex animate-seek-pop items-center gap-0.5 rounded-full bg-black/40 px-2 py-0.5 text-sm font-medium text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)] transition-opacity duration-200 ${flash.fading ? "opacity-0" : ""}`}
      >
        {flash.amount < 0 && <ChevronLeft size={16} strokeWidth={2.5} />}
        {flash.amount < 0 ? `−${Math.round(-flash.amount)}` : `+${Math.round(flash.amount)}`}
        {flash.amount > 0 && <ChevronRight size={16} strokeWidth={2.5} />}
      </div>
    </div>
  );
}

/**
 * Phones' speed control (the gear panel), like YouTube's and Netflix's: the speed in large type, a slider
 * that snaps to RATES with a notch and label at each, and − / + a notch at a time. The notches are evenly
 * spaced by index, not value, so 0.1× and 0.25× aren't crammed together.
 */
export function SpeedSlider({ rate, onChange }: { rate: number; onChange: (rate: number) => void }) {
  const i = Math.max(0, RATES.findIndex((r) => Math.abs(rate - r) < 1e-6));
  const at = (k: number) => onChange(RATES[Math.min(RATES.length - 1, Math.max(0, k))]);
  // the notches sit under the thumb's centre, which travels half a thumb (7 px: .game-range's 14 px thumb) in from each end
  const notch = (k: number) => `calc(7px + (100% - 14px) * ${k / (RATES.length - 1)})`;
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <button onClick={() => at(i - 1)} disabled={i === 0} className="rounded-full bg-slate-800 p-2 disabled:opacity-40" aria-label="Slower">
          <Minus size={14} />
        </button>
        <span className="font-mono text-lg font-medium text-slate-100">{RATES[i]}×</span>
        <button onClick={() => at(i + 1)} disabled={i === RATES.length - 1} className="rounded-full bg-slate-800 p-2 disabled:opacity-40" aria-label="Faster">
          <Plus size={14} />
        </button>
      </div>
      <div className="relative">
        <div className="pointer-events-none absolute inset-x-0 top-1/2 h-0">
          {RATES.map((r, k) => (
            <span
              key={r}
              className={`absolute h-2 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded ${k <= i ? "bg-action" : "bg-slate-500"}`}
              style={{ left: notch(k) }}
            />
          ))}
        </div>
        <GameRange
          min={0}
          max={RATES.length - 1}
          step={1}
          value={i}
          onChange={(e) => at(Number(e.target.value))}
          className="relative h-6 w-full"
          aria-label="Speed"
          aria-valuetext={`${RATES[i]}×`}
        />
      </div>
      <div className="relative h-4 text-[10px] text-slate-400">
        {RATES.map((r, k) => (
          <button
            key={r}
            onClick={() => at(k)}
            className={`absolute -translate-x-1/2 ${k === i ? "font-medium text-action" : ""}`}
            style={{ left: notch(k) }}
            tabIndex={-1}
          >
            {r}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Full screen: the element's own when the browser allows it, else (iPhone Safari) the page's whole window ("fake",
 * with a one-time tip to add the page to the Home Screen for the real thing); either way just the stage, with the
 * transport over it. Phones turn to the picture's shape like a video app (`portrait`: an upright stream).
 */
export function useFullscreen(rootRef: React.RefObject<HTMLElement | null>, portrait = false) {
  const [fs, setFs] = useState<"native" | "fake" | null>(null);
  const [homeTip, setHomeTip] = useState(false);
  useEffect(() => {
    const sync = () => setFs((f) => (fullscreenElement() ? "native" : f === "native" ? null : f));
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
    };
  }, []);
  useEffect(() => {
    if (fs !== "fake") return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setFs(null);
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [fs]);
  const toggleFullscreen = () => {
    if (fs === "native") {
      const d = document as unknown as { exitFullscreen?: () => Promise<void>; webkitExitFullscreen?: () => void };
      void (d.exitFullscreen ?? d.webkitExitFullscreen)?.call(document);
      return;
    }
    if (fs === "fake") return setFs(null);
    const el = rootRef.current as (HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | undefined }) | null;
    if (!el) return;
    const fake = () => {
      setFs("fake");
      const homeScreen = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone;
      const iOS = /iP(hone|od|ad)/.test(navigator.userAgent);
      if (iOS && !homeScreen && !localStorage.getItem(HOME_TIP_STORAGE_KEY)) setHomeTip(true);
    };
    const req = el.requestFullscreen ?? el.webkitRequestFullscreen;
    if (!req) return fake();
    const done = req.call(el);
    // phones turn to the stream's shape like a video app: sideways, or upright for an upright stream
    // (Android; browsers that can't lock refuse quietly)
    const lock = () => {
      if (isTouch()) (screen.orientation as { lock?: (o: string) => Promise<void> }).lock?.(portrait ? "portrait" : "landscape").catch(() => {});
    };
    if (done) done.then(lock, fake);
    else window.setTimeout(() => !fullscreenElement() && fake(), 150); // old WebKit returns nothing
  };
  const dismissHomeTip = () => {
    setHomeTip(false);
    localStorage.setItem(HOME_TIP_STORAGE_KEY, "1");
  };
  return { fs, toggleFullscreen, homeTip, setHomeTip, dismissHomeTip };
}

/**
 * The controls over the picture fade 3 s after the last poke (a tap, the mouse moving), as in the YouTube app:
 * `pokeChrome` shows them and restarts the timer, `hideChrome` hides them now.
 */
export function useAutoHideChrome() {
  const [chromeShown, setChromeShown] = useState(true);
  const timer = useRef(0);
  const pokeChrome = useCallback(() => {
    setChromeShown(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setChromeShown(false), 3000);
  }, []);
  const hideChrome = useCallback(() => {
    window.clearTimeout(timer.current);
    setChromeShown(false);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return { chromeShown, pokeChrome, hideChrome };
}

/** The key that toggles a View panel setting, as a key cap after its label; touch screens have no keyboard. */
export const ShortcutKey = ({ k }: { k?: string }) => (k ? <Keycap k={k} aria-hidden="true" className="touch:hidden" /> : null);

export function LabeledCheckbox({ label, shortcut, title, checked, onChange, disabled }: {
  label: string;
  shortcut?: string;
  title: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="relative flex items-center gap-2" title={title}>
      <label className={`flex min-w-0 flex-1 items-center gap-2 ${disabled ? "opacity-60" : ""}`}>
        <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-keyshortcuts={shortcut} className="game-check touch:h-6 touch:w-6" />
        {label}
        <ShortcutKey k={shortcut} />
      </label>
      <Help />
    </div>
  );
}

/** A labelled select in the View panel; the value keeps its type (option values are matched by index). */
export function LabeledSelect<T extends string | number>({ label, shortcut, title, help, value, options, onChange }: {
  label: string;
  shortcut?: string;
  title: string;
  /** What the (i) button shows on touch screens, if not the title. */
  help?: string;
  value: T;
  options: { value: T; label: string; title?: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="relative flex items-center gap-2" title={title}>
      <label className="flex min-w-0 flex-1 items-center gap-2">
        <span className="flex w-24 shrink-0 items-center gap-2">{label}<ShortcutKey k={shortcut} /></span>
        <select
          aria-keyshortcuts={shortcut}
          value={options.findIndex((o) => o.value === value)}
          onChange={(e) => {
            onChange(options[Number(e.target.value)].value);
            e.currentTarget.blur();
          }}
          className="min-w-0 flex-1 rounded bg-slate-900 px-1 py-0.5 text-slate-200 ring-1 ring-slate-700 touch:py-2"
        >
          {options.map((o, i) => (
            <option key={i} value={i} title={o.title}>{o.label}</option>
          ))}
        </select>
      </label>
      <Help text={help} />
    </div>
  );
}

/**
 * Touch screens can't hover for a title: an (i) button that shows its children, else the text, else the
 * enclosing element's title, in a box under its row, until tapped again or anywhere else. Put it in a
 * `relative` row, outside the row's label (or the label's control would be named after it).
 */
export function Help({ text, children }: { text?: string; children?: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  /** What the open box shows; null while closed. */
  const [shown, setShown] = useState<ReactNode>(null);
  useEffect(() => {
    if (shown === null) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setShown(null);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [shown]);
  return (
    <span ref={ref} className="hidden touch:contents">
      <button
        type="button"
        onClick={() => {
          const title = () => (ref.current?.parentElement?.closest("[title]") as HTMLElement | null)?.title ?? "";
          setShown((s: ReactNode) => (s === null ? children ?? text ?? title() : null));
        }}
        className={`-my-1.5 ml-auto shrink-0 p-1.5 ${shown !== null ? "text-action" : "text-slate-500"}`}
        aria-label="What's this?"
        aria-expanded={shown !== null}
      >
        <Info size={15} />
      </button>
      {shown !== null && (
        <span
          role="tooltip"
          className="absolute inset-x-0 top-full z-30 mt-1 rounded bg-slate-800 px-2.5 py-2 text-xs font-normal leading-snug text-slate-200 shadow-lg ring-1 ring-slate-700"
        >
          {shown}
        </span>
      )}
    </span>
  );
}

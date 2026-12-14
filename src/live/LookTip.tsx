import { MousePointer2, Pointer } from "lucide-react";

/**
 * The "swipe to look around" tip over the stage after the first load, and when it's shown, kept per device in
 * localStorage:
 * - never again once the visitor has turned the view themselves (a drag that orbits the camera, before or after the
 *   tip): they know the gesture;
 * - otherwise at most once a day (DAY_MS since the last showing), and MAX_SHOWS times in all: someone who has seen it
 *   that often and still hasn't dragged has chosen not to;
 * - once per visit at most, and only on the free camera (not On air, the Arena / Stand views or the idol camera,
 *   where a drag does something else or nothing). LiveViewer decides the rest (nothing else open over the stage).
 * The YouTube app is less sparing (Android emulator, 2026-12-13): its 360° hint came up on the first 360° video after
 * every app launch, however often the view had been turned before, and not on the next one in the same session.
 */
const STORAGE_KEY = "live-viewer:look-tip";
const DAY_MS = 24 * 3600_000;
const MAX_SHOWS = 3;
/** Turning the view by this much (radians, about 10°) in one drag counts as looking around; a zoom or pan doesn't. */
export const LOOKED_AROUND_RAD = 0.17;

type State = { shown: number[]; looked: number | null };

function load(): State {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (s && Array.isArray(s.shown)) {
      return { shown: s.shown.filter((t: unknown) => typeof t === "number"), looked: typeof s.looked === "number" ? s.looked : null };
    }
  } catch {
    // unreadable: like a first visit
  }
  return { shown: [], looked: null };
}

function store(s: State) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // storage blocked or full: the tip may show again next time
  }
}

export function lookTipDue(now = Date.now()): boolean {
  // automated renders (CI, scripts/compare_archive.py) get the bare stage
  if (navigator.webdriver) return false;
  const { shown, looked } = load();
  if (looked !== null || shown.length >= MAX_SHOWS) return false;
  const last = shown.length ? Math.max(...shown) : -Infinity;
  // (a showing dated after now: the clock was set ahead then; it doesn't hold the tip back until that date)
  return now - last >= DAY_MS || last > now;
}

/** The visitor has turned the view on this device before (no need to watch for it again). */
export function lookedAround(): boolean {
  return load().looked !== null;
}

export function noteLookTipShown(now = Date.now()) {
  const s = load();
  store({ ...s, shown: [...s.shown, now] });
}

export function noteLookedAround(now = Date.now()) {
  const s = load();
  if (s.looked === null) store({ ...s, looked: now });
}

/**
 * The tip itself: a hand (or the mouse pointer) swinging along an arc in the middle of the stage, white with a shadow
 * and no box, as the YouTube app's 360° hint ("Move device to explore video", an animated phone over the picture for
 * about 4 s when a 360° video starts). Taps and drags go through it to the stage: doing the gesture dismisses it.
 */
export function LookTip({ touch, leaving }: { touch: boolean; leaving: boolean }) {
  return (
    <div
      className={`pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-[radial-gradient(closest-side,rgba(0,0,0,0.45),transparent)] transition-opacity duration-300 ${leaving ? "opacity-0" : "animate-seek-pop"}`}
      role="status"
    >
      <div className="flex flex-col items-center text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
        <svg width="84" height="16" viewBox="0 0 84 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="opacity-60" aria-hidden>
          <path d="M6 4 Q42 18 78 4" />
          <path d="M11 1.5 L6 4 L9.5 8.5" />
          <path d="M73 1.5 L78 4 L74.5 8.5" />
        </svg>
        <span className="-mt-0.5 animate-look-swipe motion-reduce:animate-none">
          {touch ? <Pointer size={30} /> : <MousePointer2 size={26} fill="currentColor" />}
        </span>
        <span className="mt-1.5 text-sm font-medium">{touch ? "Swipe to look around" : "Drag to look around"}</span>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PillView } from "../components/LoadingPill";
import { usePillShown, NOW_LOADING } from "./loading";

/**
 * Switching what a card's picture shows (the card viewer popup and the card page, #156): the view on screen stays until
 * the next one has a frame, so a switch never shows an empty box (the user's report, 2026-12-20: each switch remounted
 * its picture or movie, and the box showed only its blurred backdrop for 1–7 frames, or a get movie's white first frame
 * while it buffered). The next view loads under it at 1 % opacity, then takes over in one render; a small loading pill in
 * the box's corner says the tap was taken while it waits.
 */

/** A ref for an <img> that calls `onReady` once it's decoded (or failed), so it can be shown without a blank frame. */
export function useImageReady(onReady?: () => void) {
  const cb = useRef(onReady);
  cb.current = onReady;
  return useCallback((img: HTMLImageElement | null) => {
    if (!img || !cb.current) return;
    const done = () => cb.current?.();
    const decode = () => void img.decode().then(done, done);
    if (img.complete) decode();
    else {
      img.addEventListener("load", decode, { once: true });
      img.addEventListener("error", done, { once: true });
    }
  }, []);
}

/**
 * The view on screen and the wanted one: `layers` to draw (the shown one, then the wanted one loading under it),
 * `hidden(l)` for the one not shown yet, `reveal(l)` when a layer has its first frame (only the wanted one takes over),
 * `waiting` while a switch waits, and its download `progress` (0..1, or null where it can't tell) from `report`.
 */
export function useHeldView<T extends { key: string }>(wanted: T | null) {
  const [shown, setShown] = useState<T | null>(null);
  const [progress, setProgress] = useState<{ key: string; p: number } | null>(null);
  const wantedKey = useRef("");
  const shownKey = useRef("");
  // the committed render's wanted and shown layers, for reveals and reports that come in later
  useLayoutEffect(() => {
    wantedKey.current = wanted?.key ?? "";
    shownKey.current = shown?.key ?? "";
  });
  const reveal = useCallback((l: T) => setShown((s) => (s?.key === l.key ? s : l.key === wantedKey.current ? l : s)), []);
  // progress matters only for the wanted layer still loading (the one on screen keeps buffering: no re-render for it)
  const report = useCallback((l: T, p: number) => {
    if (l.key !== wantedKey.current || l.key === shownKey.current) return;
    setProgress((x) => (x?.key === l.key && Math.abs(x.p - p) < 0.01 ? x : { key: l.key, p }));
  }, []);
  const layers = !wanted ? [] : shown && shown.key !== wanted.key ? [shown, wanted] : [wanted];
  const waiting = !!wanted && !!shown && shown.key !== wanted.key;
  return {
    layers,
    shown,
    hidden: (l: T) => !!shown && l.key !== shown.key,
    reveal,
    report,
    waiting,
    progress: waiting && progress?.key === wanted?.key ? progress.p : null,
    /** whether `key` is the wanted layer now (an old card's movie mustn't move the new one on) */
    isWanted: (key: string) => key === wantedKey.current,
  };
}

/**
 * The layers of a held view, each in a box filling the picture, the one not shown yet at 1 % opacity and hidden from
 * screen readers; `render` draws a layer and gets its callbacks: `onReady` (it has a frame), `onProgress` (its download)
 * and `isWanted` (whether it's still the one wanted, so a previous card's intro doesn't move the new one to its loop).
 */
export function HeldLayers<T extends { key: string }>({ held, render }: {
  held: ReturnType<typeof useHeldView<T>>;
  render: (l: T, cb: { onReady: () => void; onProgress: (p: number) => void; isWanted: () => boolean }) => ReactNode;
}) {
  return (
    <>
      {held.layers.map((l) => {
        const hidden = held.hidden(l);
        return (
          <div key={l.key} aria-hidden={hidden || undefined} className="absolute inset-0 flex items-center justify-center" style={hidden ? { opacity: 0.01 } : undefined}>
            {render(l, { onReady: () => held.reveal(l), onProgress: (p) => held.report(l, p), isWanted: () => held.isWanted(l.key) })}
          </div>
        );
      })}
    </>
  );
}

/** The loading pill in a corner of the picture while a switch waits (loading.tsx's look and timing). */
export function CornerLoading({ waiting, progress, className = "bottom-3 right-3" }: { waiting: boolean; progress: number | null; className?: string }) {
  const shown = usePillShown(waiting);
  const pct = progress === null ? null : Math.round(Math.min(1, Math.max(0, progress)) * 100);
  return <PillView shown={shown} label={NOW_LOADING} pct={pct} className={`absolute z-10 ${className}`} />;
}

/**
 * A movie in the picture, `onReady` once it plays from its start with enough of it in to go on without stopping: a get
 * movie opens on white, and one that started before it had buffered sat on that white frame (1.5 s on the user's link,
 * 2026-12-20). It plays while hidden (a paused movie stops loading in Safari), and once it can play through
 * (canplaythrough) it goes back to its start and is shown when that seek lands, so its picture and its sound cue start
 * together. After 3 s it's shown from its start if it's playing at all; where it can't play (autoplay refused: Low Power
 * Mode) its first frame is shown paused at once; and after 8 s, or on an error, it's shown whatever it has. `onPlaying`
 * once, when it starts on screen (the get movie's sound cue); `onProgress`, the fraction downloaded, for the corner pill.
 * `startAt`: where it's shown from instead of its start (the card page's play bar seeking into a part not loaded yet);
 * `elRef`: its element, for the play bar to pause, play and move it.
 */
export function ViewVideo({ src, loop, className = "h-full w-full object-contain", startAt = 0, elRef, onReady, onEnded, onPlaying, onProgress }: {
  src: string;
  loop: boolean;
  className?: string;
  startAt?: number;
  elRef?: (el: HTMLVideoElement | null) => void;
  onReady: () => void;
  onEnded?: () => void;
  onPlaying?: () => void;
  onProgress?: (fraction: number) => void;
}) {
  const el = useRef<HTMLVideoElement | null>(null);
  const from = useRef(startAt);
  const onEl = useRef(elRef);
  onEl.current = elRef;
  // one callback for the element's life (a new one each render would detach and reattach it every render)
  const setEl = useCallback((v: HTMLVideoElement | null) => {
    el.current = v;
    onEl.current?.(v);
  }, []);
  const st = useRef({ shown: false, seeking: false });
  const cbs = useRef({ onReady, onPlaying });
  cbs.current = { onReady, onPlaying };
  const show = useCallback((playing: boolean) => {
    if (st.current.shown) return;
    st.current.shown = true;
    cbs.current.onReady();
    if (playing) cbs.current.onPlaying?.();
  }, []);
  // ready to be seen: back to its start (or `startAt`), shown when the seek lands (one already there shows at once)
  const restart = useCallback(() => {
    const v = el.current;
    if (!v || st.current.shown || st.current.seeking) return;
    if (Math.abs(v.currentTime - from.current) < 0.05) return show(true);
    st.current.seeking = true;
    v.currentTime = from.current;
  }, [show]);
  useEffect(() => {
    const v = el.current;
    // autoplay can be refused without an event: ask, and show its first frame where it's refused
    v?.play().catch(() => {
      if (v && !st.current.shown) {
        v.pause();
        show(false);
      }
    });
    const soft = setTimeout(() => el.current && !el.current.paused && restart(), 3000);
    const hard = setTimeout(() => show(!!el.current && !el.current.paused), 8000);
    return () => {
      clearTimeout(soft);
      clearTimeout(hard);
    };
  }, [restart, show]);
  const progress = (v: HTMLVideoElement) => {
    if (!onProgress || !v.duration || !v.buffered.length) return;
    onProgress(v.buffered.end(v.buffered.length - 1) / v.duration);
  };
  return (
    <video
      ref={setEl}
      src={src}
      muted
      autoPlay
      loop={loop}
      playsInline
      preload="auto"
      onProgress={(e) => progress(e.currentTarget)}
      onLoadedMetadata={(e) => progress(e.currentTarget)}
      onPlaying={(e) => {
        if (!st.current.shown && e.currentTarget.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) restart();
      }}
      onCanPlayThrough={(e) => {
        if (!e.currentTarget.paused) restart();
      }}
      onSeeked={() => {
        if (st.current.seeking) {
          st.current.seeking = false;
          show(true);
        }
      }}
      onEnded={onEnded}
      onError={() => show(false)}
      className={className}
    />
  );
}

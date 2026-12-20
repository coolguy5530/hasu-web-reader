import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { PillView, usePillShown, NOW_LOADING } from "./loading";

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
  // the committed render's wanted layer, for reveals that come in later
  useLayoutEffect(() => {
    wantedKey.current = wanted?.key ?? "";
  });
  const reveal = useCallback((l: T) => setShown((s) => (s?.key === l.key ? s : l.key === wantedKey.current ? l : s)), []);
  const report = useCallback((l: T, p: number) => setProgress((x) => (x?.key === l.key && x.p === p ? x : { key: l.key, p })), []);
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

/** The loading pill in a corner of the picture while a switch waits (loading.tsx's look and timing). */
export function CornerLoading({ waiting, progress, className = "bottom-3 right-3" }: { waiting: boolean; progress: number | null; className?: string }) {
  const shown = usePillShown(waiting);
  const pct = progress === null ? null : Math.round(Math.min(1, Math.max(0, progress)) * 100);
  return <PillView shown={shown} label={NOW_LOADING} pct={pct} className={`absolute z-10 ${className}`} />;
}

/**
 * A movie in the picture, `onReady` once it plays from its start with enough of it in to go on without stopping: a get
 * movie opens on white, and one that started before it had buffered sat on that white frame (1.5 s on the user's link,
 * 2026-12-20). So it starts playing (which is what makes Safari load it), and if it isn't buffered through yet it waits
 * paused at its start until it is (canplaythrough), or 3 s. Where it can't play (autoplay refused: Low Power Mode), its
 * first frame is shown paused. `onPlaying` once, when it starts on screen (the get movie's sound cue); `onProgress`, the
 * fraction downloaded, for the corner pill.
 */
export function ViewVideo({ src, loop, className = "h-full w-full object-contain", onReady, onEnded, onPlaying, onProgress }: {
  src: string;
  loop: boolean;
  className?: string;
  onReady: () => void;
  onEnded?: () => void;
  onPlaying?: () => void;
  onProgress?: (fraction: number) => void;
}) {
  const el = useRef<HTMLVideoElement>(null);
  const st = useRef({ shown: false, forced: false });
  const cbs = useRef({ onReady, onPlaying });
  cbs.current = { onReady, onPlaying };
  const show = useCallback((playing: boolean) => {
    if (st.current.shown) return;
    st.current.shown = true;
    cbs.current.onReady();
    if (playing) cbs.current.onPlaying?.();
  }, []);
  const play = useCallback(() => void el.current?.play().catch(() => show(false)), [show]);
  useEffect(() => {
    const id = setTimeout(() => {
      st.current.forced = true;
      if (el.current?.paused) play();
    }, 3000);
    return () => clearTimeout(id);
  }, [play]);
  const progress = (v: HTMLVideoElement) => {
    if (!onProgress || !v.duration || !v.buffered.length) return;
    onProgress(v.buffered.end(v.buffered.length - 1) / v.duration);
  };
  return (
    <video
      ref={el}
      src={src}
      muted
      autoPlay
      loop={loop}
      playsInline
      preload="auto"
      onProgress={(e) => progress(e.currentTarget)}
      onLoadedMetadata={(e) => progress(e.currentTarget)}
      onPlaying={(e) => {
        if (st.current.shown) return;
        const v = e.currentTarget;
        if (st.current.forced || v.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) return show(true);
        // not buffered through: back to its start, paused, until it is
        v.pause();
        v.currentTime = 0;
      }}
      onCanPlayThrough={(e) => {
        if (!st.current.shown && e.currentTarget.paused) play();
      }}
      onEnded={onEnded}
      onError={() => show(false)}
      className={className}
    />
  );
}

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { drawKaraoke, onKaraokeFontsLoaded } from "./karaokeCanvas";
import type { KaraokeFile, KaraokeMode } from "./karaoke";

export interface KaraokeHandle {
  /** Imperatively paint the karaoke overlay at playback time `t` (called from LiveViewer's rAF loop). */
  draw(t: number): void;
}

/**
 * Transparent DPR-scaled 2D Canvas karaoke overlay over the Fes×LIVE 3D picture.
 *
 * Driven directly from LiveViewer's requestAnimationFrame loop via `KaraokeHandle.draw(t)` for
 * 60/120 fps silky mid-glyph wipes with zero React re-render overhead. Mirrors the active lyric
 * text into an `sr-only` region for accessibility.
 */
export const LiveKaraoke = forwardRef<
  KaraokeHandle,
  {
    karaoke: KaraokeFile;
    mode: KaraokeMode;
    /** Pixels to keep clear at the bottom (play bar height + any overlapping MC subtitles). */
    lift?: number;
  }
>(function LiveKaraoke({ karaoke, mode, lift = 0 }, ref) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const propsRef = useRef({ karaoke, mode, lift });
  propsRef.current = { karaoke, mode, lift };

  const lastTimeRef = useRef(0);
  const lastDrawKeyRef = useRef("");
  const lastSrRef = useRef("");
  const onIconLoadRef = useRef<(() => void) | null>(null);
  const [srText, setSrText] = useState("");

  const paint = (t: number, force = false) => {
    lastTimeRef.current = t;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { w, h, dpr } = sizeRef.current;
    if (w <= 0 || h <= 0) return;

    const { karaoke: k, mode: m, lift: l } = propsRef.current;
    // Quantize time to ~1 ms so paused/static frames skip canvas redraw completely
    const key = `${Math.round(t * 1000)}|${m}|${l}|${w}x${h}@${dpr}`;
    if (!force && key === lastDrawKeyRef.current) return;
    lastDrawKeyRef.current = key;
    // one callback for the component's life, so an icon still loading collects one repaint, not one per frame
    // (paint only reads refs, so the first render's paint will do)
    onIconLoadRef.current ??= () => paint(lastTimeRef.current, true);

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const activeText =
      m === "off"
        ? ""
        : drawKaraoke(ctx, w, h, k, m, t, { lift: l, onIconLoad: onIconLoadRef.current! });
    if (activeText !== lastSrRef.current) {
      lastSrRef.current = activeText;
      setSrText(activeText);
    }
  };

  useImperativeHandle(ref, () => ({
    draw(t: number) {
      paint(t, false);
    },
  }));

  const active = mode !== "off";

  // Track container dimensions & DPR cleanly (re-runs whenever canvas mounts after toggling Off -> On)
  useEffect(() => {
    if (!active) return;
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const syncSize = () => {
      const rect = wrap.getBoundingClientRect();
      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (w <= 0 || h <= 0) return;
      sizeRef.current = { w, h, dpr };
      const bw = Math.round(w * dpr);
      const bh = Math.round(h * dpr);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
      paint(lastTimeRef.current, true);
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [active]);

  // Redraw lines drawn in a fallback once the karaoke's web font arrives (even while paused)
  useEffect(() => {
    if (active) return onKaraokeFontsLoaded(() => paint(lastTimeRef.current, true));
  }, [active]);

  // Redraw immediately when mode, lift, or karaoke data changes (even while paused)
  useEffect(() => {
    if (active) paint(lastTimeRef.current, true);
  }, [karaoke, mode, lift, active]);

  if (!active) return null;

  return (
    <div ref={wrapRef} className="pointer-events-none absolute inset-0">
      <canvas ref={canvasRef} className="h-full w-full" aria-hidden="true" />
      <span className="sr-only" aria-live="polite">
        {srText}
      </span>
    </div>
  );
});

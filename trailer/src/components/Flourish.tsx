// Graphic flourishes: emphasis bursts, the game's diamond sparkles, a corner label per section, flashes and the
// ribbon wipe that covers a section change.
import React from "react";
import { Easing, interpolate, random, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { HEIGHT, WIDTH } from "../beats";
import { FONT, GRAD_FROM, GRAD_TO, GRADIENT, INK } from "../theme";
import { useBeats } from "./beat";

/** Speed lines bursting out of a point (an emphasis hit). */
export function Burst({ at, x = 960, y = 540, rays = 26, inner = 120, outer = 760, dur = 12, seed = "b" }: {
  at: number; x?: number; y?: number; rays?: number; inner?: number; outer?: number; dur?: number; seed?: string;
}) {
  const frame = useCurrentFrame();
  const { f } = useBeats();
  const t = frame - f(at);
  if (t < 0 || t > dur) return null;
  const k = Easing.out(Easing.cubic)(t / dur);
  return (
    <svg width={WIDTH} height={HEIGHT} style={{ position: "absolute", inset: 0, zIndex: 15, pointerEvents: "none", mixBlendMode: "screen" }}>
      {Array.from({ length: rays }, (_, i) => {
        const a = (i / rays) * Math.PI * 2 + random(`${seed}${i}`) * 0.2;
        const r0 = inner + (outer - inner) * k * 0.55 + random(`${seed}r${i}`) * 40;
        const r1 = r0 + (outer - inner) * (0.25 + 0.35 * random(`${seed}l${i}`)) * (1 - k * 0.6);
        const w = 3 + 9 * random(`${seed}w${i}`);
        return (
          <line key={i} x1={x + Math.cos(a) * r0} y1={y + Math.sin(a) * r0} x2={x + Math.cos(a) * r1} y2={y + Math.sin(a) * r1}
            stroke={i % 3 === 0 ? GRAD_FROM : i % 3 === 1 ? "#ffffff" : GRAD_TO} strokeWidth={w * (1 - k)} strokeLinecap="round" opacity={1 - k * 0.8} />
        );
      })}
    </svg>
  );
}

/** A diamond (the game's ◆), outline or filled. */
export function Diamond({ size, fill, stroke, strokeWidth = 4, style }: { size: number; fill?: string; stroke?: string; strokeWidth?: number; style?: React.CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="-50 -50 100 100" style={{ overflow: "visible", ...style }}>
      <path d="M0 -50 L32 0 L0 50 L-32 0 Z" fill={fill ?? "none"} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" />
    </svg>
  );
}

/** Four-point sparkles and diamonds popping round a point. */
export function Sparkles({ at, x, y, spread = 260, count = 9, dur = 22, seed = "s" }: {
  at: number; x: number; y: number; spread?: number; count?: number; dur?: number; seed?: string;
}) {
  const frame = useCurrentFrame();
  const { f } = useBeats();
  const t = frame - f(at);
  if (t < 0 || t > dur + 8) return null;
  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 25, pointerEvents: "none" }}>
      {Array.from({ length: count }, (_, i) => {
        const d = i * 1.4;
        const k = interpolate(t - d, [0, dur], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
        if (k <= 0 || k >= 1) return null;
        const a = random(`${seed}a${i}`) * Math.PI * 2;
        const r = spread * (0.45 + 0.55 * random(`${seed}r${i}`)) * Easing.out(Easing.cubic)(k);
        const s = (18 + 36 * random(`${seed}s${i}`)) * Math.sin(k * Math.PI);
        const star = i % 2 === 0;
        return (
          <div key={i} style={{ position: "absolute", left: x + Math.cos(a) * r - s / 2, top: y + Math.sin(a) * r - s / 2, width: s, height: s,
            transform: `rotate(${k * 90 * (i % 3 === 0 ? -1 : 1)}deg)`, filter: "drop-shadow(0 0 6px rgba(255,255,255,.9))" }}>
            {star ? (
              <svg viewBox="-50 -50 100 100" width={s} height={s}>
                <path d="M0 -50 C6 -10 10 -6 50 0 C10 6 6 10 0 50 C-6 10 -10 6 -50 0 C-10 -6 -6 -10 0 -50 Z" fill="#fff" />
              </svg>
            ) : (
              <Diamond size={s} fill={i % 4 === 1 ? GRAD_FROM : GRAD_TO} stroke="#fff" strokeWidth={8} />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** The section's corner label, as a TV programme keeps one up: a number and a few words. */
export function CornerLabel({ index, label, at = 0, until }: { index: string; label: string; at?: number; until: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { f } = useBeats();
  const a = f(at), b = f(until);
  if (frame < a || frame > b) return null;
  const k = spring({ frame: frame - a - 3, fps, config: { damping: 16, stiffness: 170 } });
  const out = interpolate(frame, [b - 7, b], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.in(Easing.cubic) });
  const x = interpolate(k, [0, 1], [-520, 0]) - out * 520;
  return (
    <div style={{ position: "absolute", left: 46 + x, top: 40, zIndex: 30, display: "flex", alignItems: "stretch", filter: `drop-shadow(0 5px 0 ${INK}) drop-shadow(0 8px 14px rgba(0,0,0,.35))` }}>
      <div style={{ background: "#fff", color: INK, fontFamily: FONT, fontWeight: 900, fontStyle: "italic", fontSize: 44, padding: "6px 18px 4px 16px",
        transform: "skewX(-14deg)", borderRadius: "8px 0 0 8px", display: "flex", alignItems: "center" }}>
        <span style={{ transform: "skewX(14deg)", backgroundImage: GRADIENT, WebkitBackgroundClip: "text", color: "transparent" }}>{index}</span>
      </div>
      <div style={{ background: GRADIENT, color: "#fff", fontFamily: FONT, fontWeight: 800, fontSize: 30, letterSpacing: "0.12em", padding: "0 26px 0 20px",
        transform: "skewX(-14deg)", borderRadius: "0 8px 8px 0", display: "flex", alignItems: "center", textTransform: "uppercase" }}>
        <span style={{ transform: "skewX(14deg)", textShadow: `0 2px 0 rgba(21,26,54,.55)` }}>{label}</span>
      </div>
    </div>
  );
}

/** A white flash on a hit. */
export function Flash({ at, dur = 5, strength = 0.85 }: { at: number; dur?: number; strength?: number }) {
  const frame = useCurrentFrame();
  const { f } = useBeats();
  const t = frame - f(at);
  if (t < 0 || t > dur) return null;
  return <div style={{ position: "absolute", inset: 0, background: "#fff", opacity: strength * (1 - t / dur), zIndex: 40, pointerEvents: "none" }} />;
}

/**
 * Diagonal ribbons in the game's gradient sweeping across the frame, covering the cut at `frame` (a frame number in
 * the parent's time, not beats: it sits at section boundaries).
 */
export function RibbonWipe({ frame: at, dir = 1 }: { frame: number; dir?: 1 | -1 }) {
  const frame = useCurrentFrame();
  const t = frame - at;
  if (t < -8 || t > 9) return null;
  const bands = [
    { d: 0, h: 520, c: GRADIENT },
    { d: 1.5, h: 160, c: "#ffffff" },
    { d: 3, h: 300, c: `linear-gradient(100deg, ${GRAD_TO}, ${GRAD_FROM})` },
  ];
  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 60, pointerEvents: "none", overflow: "hidden" }}>
      {bands.map((b, i) => {
        const k = interpolate(t - b.d + 4, [-6, 12], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.cubic) });
        const xPos = interpolate(k, [0, 1], [-2600, 2600]) * dir;
        return (
          <div key={i} style={{ position: "absolute", left: "50%", top: "50%", width: 3200, height: b.h, marginLeft: -1600, marginTop: -b.h / 2 + (i - 1) * 260,
            background: b.c, transform: `translateX(${xPos}px) rotate(-24deg)`, boxShadow: "0 0 40px rgba(0,0,0,.25)" }} />
        );
      })}
      <div style={{ position: "absolute", left: "50%", top: "50%", transform: `translate(-50%, -50%) rotate(${t * 9}deg) scale(${interpolate(Math.abs(t), [0, 8], [1, 0.2], { extrapolateRight: "clamp" })})`,
        opacity: interpolate(Math.abs(t), [0, 6], [1, 0], { extrapolateRight: "clamp" }) }}>
        <Diamond size={200} fill="#fff" stroke={INK} strokeWidth={5} />
      </div>
    </div>
  );
}

/** A slow field of outline diamonds drifting (title and end card backgrounds). */
export function DiamondField({ count = 26, seed = "df", opacity = 0.5 }: { count?: number; seed?: string; opacity?: number }) {
  const frame = useCurrentFrame();
  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden", opacity }}>
      {Array.from({ length: count }, (_, i) => {
        const x = random(`${seed}x${i}`) * WIDTH;
        const y0 = random(`${seed}y${i}`) * (HEIGHT + 300) - 150;
        const s = 30 + 140 * random(`${seed}s${i}`) ** 2;
        const v = 0.4 + 1.4 * random(`${seed}v${i}`);
        const y = ((y0 - frame * v) % (HEIGHT + 300) + HEIGHT + 300) % (HEIGHT + 300) - 150;
        return (
          <div key={i} style={{ position: "absolute", left: x, top: y, transform: `rotate(${frame * 0.3 * (i % 2 ? 1 : -1)}deg)` }}>
            <Diamond size={s} stroke={i % 3 === 0 ? GRAD_FROM : i % 3 === 1 ? GRAD_TO : "rgba(255,255,255,.7)"} strokeWidth={5} fill={i % 7 === 0 ? "rgba(147,138,255,.25)" : undefined} />
          </div>
        );
      })}
    </div>
  );
}

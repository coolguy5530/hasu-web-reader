// Japanese-TV-style telops: bold captions with a dark outline and shadow over a band in the game's gradient, popped,
// stamped, slid or raised in on springs, character by character.
import React from "react";
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { GRAD_FROM, GRAD_TO, GRADIENT, INK } from "../theme";
import { useBeats } from "./beat";

export type TelopVariant = "pop" | "stamp" | "slide" | "rise";

export type TelopProps = {
  text: string;
  /** Local beats: on and off. */
  at: number;
  until: number;
  variant?: TelopVariant;
  /** Anchor point in the frame (px) and how the text sits on it. */
  x?: number;
  y?: number;
  align?: "left" | "center" | "right";
  size?: number;
  /** The gradient band behind the words. */
  band?: boolean;
  /** Text colour: white, or the game's gradient with a white edge. */
  fill?: "white" | "grad";
  /** A smaller second line under it. */
  sub?: string;
  /** A slight slant, degrees. */
  tilt?: number;
  italic?: boolean;
};

const OUTLINE = (size: number) => Math.max(6, Math.round(size * 0.12));

let measureCtx: CanvasRenderingContext2D | null = null;
/** A run of text's advance and the font's ascent / descent in Inter 900 (canvas metrics; the fonts load before a frame is drawn). */
function measure(text: string, size: number, italic: boolean) {
  measureCtx ??= document.createElement("canvas").getContext("2d")!;
  measureCtx.font = `${italic ? "italic " : ""}900 ${size}px Inter`;
  const m = measureCtx.measureText(text);
  return { w: m.width, asc: m.fontBoundingBoxAscent, desc: m.fontBoundingBoxDescent };
}

/**
 * Text drawn three times in one SVG from one set of glyph positions: a thick dark outline, a white edge (gradient fill
 * only), the fill; the shadow on the whole. One element, so the fill can't come apart from its outline. (They were three
 * HTML spans, the outline with its own drop-shadow filter and the fill a background-clip:text gradient: Chrome
 * rasterised them as separate layers, so under a stamp's scale the fill drew offset from its outline, and in some frames
 * a background-clip:text glyph didn't paint at all: the "E" of "Every card" missing from 20 of 146 frames.)
 */
export function OutlinedText({ text, size, fill, italic, outline, edge, spacing = -0.01, shadow = true, layer = "all" }: {
  text: string; size: number; fill: "white" | "grad"; italic: boolean;
  /**
   * Which pass: "outline" (the dark outline, the white edge, the shadow), "fill", or both. A telop draws every glyph's
   * outline, then every glyph's fill over them, so no glyph's outline covers its neighbour's fill.
   */
  layer?: "all" | "outline" | "fill";
  /** The dark outline's width outside the glyph (px) and the white edge's (gradient fill). */
  outline: number; edge?: number;
  /** Letter spacing, em. */
  spacing?: number;
  shadow?: boolean;
}) {
  const id = React.useId().replace(/:/g, "");
  const { w, asc, desc } = measure(text, size, italic);
  const ls = spacing * size;
  const width = w + ls * [...text].length;
  const base = (size - (asc + desc)) / 2 + asc;
  const t = (extra: React.SVGProps<SVGTextElement>) => (
    <text x={0} y={base} fontFamily="Inter" fontWeight={900} fontStyle={italic ? "italic" : "normal"} fontSize={size} letterSpacing={ls}
      strokeLinejoin="round" style={{ whiteSpace: "pre" }} {...extra}>{text}</text>
  );
  return (
    <span style={{ position: "relative", display: "inline-block", width, height: size }}>
      <svg width={width} height={size} style={{ position: "absolute", left: 0, top: 0, overflow: "visible",
        filter: shadow && layer !== "fill" ? `drop-shadow(0 ${outline * 0.7}px 0 ${INK}) drop-shadow(0 ${outline}px ${outline * 1.6}px rgba(0,0,0,.45))` : undefined }}>
        {fill === "grad" && layer !== "outline" && (
          <defs>
            <linearGradient id={id} x1="0" y1="0.41" x2="1" y2="0.59">
              <stop offset="0" stopColor={GRAD_FROM} />
              <stop offset="1" stopColor={GRAD_TO} />
            </linearGradient>
          </defs>
        )}
        {layer !== "fill" && t({ fill: INK, stroke: INK, strokeWidth: outline * 2 })}
        {layer !== "fill" && fill === "grad" && edge ? t({ fill: "#fff", stroke: "#fff", strokeWidth: edge }) : null}
        {layer !== "outline" && t({ fill: fill === "grad" ? `url(#${id})` : "#fff" })}
      </svg>
    </span>
  );
}

/** One character of a telop, one pass of it (each its own, for the per-character animations). */
function Glyph({ ch, size, fill, italic, layer }: { ch: string; size: number; fill: "white" | "grad"; italic: boolean; layer: "outline" | "fill" }) {
  const o = OUTLINE(size);
  return <OutlinedText text={ch} size={size} fill={fill} italic={italic} outline={o} edge={Math.round(o * 0.9)} layer={layer} />;
}

export function Telop({ text, at, until, variant = "pop", x = 960, y = 900, align = "center", size = 96, band = true,
  fill = "white", sub, tilt = -3, italic = true }: TelopProps) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { f } = useBeats();
  const a = f(at), b = f(until);
  if (frame < a - 1 || frame > b) return null;
  const t = frame - a;
  const exit = interpolate(frame, [b - 6, b], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.in(Easing.cubic) });
  const chars = [...text];
  const lineOf = (s: string) => [...s];
  void lineOf;

  // the whole line's move
  let lineTf = "";
  let lineOpacity = 1;
  if (variant === "stamp") {
    const k = spring({ frame: t, fps, config: { damping: 11, stiffness: 260, mass: 0.6 } });
    lineTf = `scale(${interpolate(k, [0, 1], [2.6, 1])}) rotate(${interpolate(k, [0, 1], [-10, 0])}deg)`;
    lineOpacity = interpolate(t, [0, 3], [0, 1], { extrapolateRight: "clamp" });
  } else if (variant === "slide") {
    const k = spring({ frame: t, fps, config: { damping: 16, stiffness: 180 } });
    lineTf = `translateX(${interpolate(k, [0, 1], [align === "right" ? 260 : -260, 0])}px)`;
    lineOpacity = interpolate(t, [0, 4], [0, 1], { extrapolateRight: "clamp" });
  }
  const exitTf = variant === "slide" ? `translateX(${exit * (align === "right" ? -160 : 160)}px)` : `scale(${1 - 0.25 * exit}) translateY(${-14 * exit}px)`;

  // the band: wipes in under the words
  const bandIn = spring({ frame: t - (variant === "stamp" ? 2 : 0), fps, config: { damping: 18, stiffness: 220 } });
  const anchor = align === "center" ? "-50%" : align === "right" ? "-100%" : "0%";
  const subIn = spring({ frame: t - 5, fps, config: { damping: 15, stiffness: 200 } });

  return (
    <div style={{ position: "absolute", left: x, top: y, transform: `translate(${anchor}, -50%) rotate(${tilt}deg)`, opacity: 1 - exit, zIndex: 20 }}>
      <div style={{ transform: `${lineTf} ${exitTf}`, opacity: lineOpacity, transformOrigin: align === "center" ? "50% 50%" : align === "right" ? "100% 50%" : "0% 50%", position: "relative" }}>
        {band && (
          <div style={{
            position: "absolute", left: -size * 0.45, right: -size * 0.45, top: "50%", height: size * 0.92, marginTop: -size * 0.42,
            transform: `skewX(-14deg) scaleX(${bandIn})`, transformOrigin: align === "right" ? "100% 50%" : "0% 50%",
            background: GRADIENT, borderRadius: size * 0.08,
            boxShadow: `0 ${size * 0.08}px 0 ${INK}, 0 ${size * 0.14}px ${size * 0.3}px rgba(0,0,0,.35), inset 0 0 0 ${Math.max(3, size * 0.035)}px rgba(255,255,255,.85)`,
          }} />
        )}
        {/* the line twice, the same layout and per-character moves: every outline, then every fill over them */}
        {(["outline", "fill"] as const).map((layer) => (
          <div key={layer} style={{ position: layer === "outline" ? "relative" : "absolute", inset: layer === "fill" ? 0 : undefined, display: "flex", alignItems: "baseline",
            justifyContent: align === "center" ? "center" : align === "right" ? "flex-end" : "flex-start", whiteSpace: "nowrap" }}>
            {chars.map((ch, i) => {
              let tf = "";
              let op = 1;
              if (variant === "pop") {
                const k = spring({ frame: t - i * 1.1, fps, config: { damping: 9, stiffness: 240, mass: 0.55 } });
                tf = `translateY(${interpolate(k, [0, 1], [size * 0.45, 0])}px) scale(${k})`;
                op = k > 0.02 ? 1 : 0;
              } else if (variant === "rise") {
                const k = spring({ frame: t - i * 0.9, fps, config: { damping: 14, stiffness: 200 } });
                tf = `translateY(${interpolate(k, [0, 1], [size * 0.8, 0])}px) rotate(${interpolate(k, [0, 1], [12, 0])}deg)`;
                op = interpolate(k, [0, 0.3], [0, 1], { extrapolateRight: "clamp" });
              } else if (variant === "slide") {
                const k = spring({ frame: t - i * 0.6, fps, config: { damping: 14, stiffness: 220 } });
                tf = `translateX(${interpolate(k, [0, 1], [-40, 0])}px) skewX(${interpolate(k, [0, 1], [-20, 0])}deg)`;
                op = interpolate(k, [0, 0.25], [0, 1], { extrapolateRight: "clamp" });
              }
              return (
                <span key={i} style={{ display: "inline-block", transform: tf, opacity: op, transformOrigin: "50% 90%" }}>
                  <Glyph ch={ch} size={size} fill={fill} italic={italic} layer={layer} />
                </span>
              );
            })}
          </div>
        ))}
        {sub && (
          <div style={{
            position: "absolute", top: "100%", marginTop: size * 0.34, whiteSpace: "nowrap",
            ...(align === "center" ? { left: "50%", transform: `translateX(-50%) translateY(${(1 - subIn) * 30}px)` } : align === "right" ? { right: 0, transform: `translateY(${(1 - subIn) * 30}px)` } : { left: 0, transform: `translateY(${(1 - subIn) * 30}px)` }),
            opacity: subIn,
          }}>
            <span style={{ display: "inline-flex", position: "relative" }}>
              {[...sub].map((ch, i) => <Glyph key={i} ch={ch} size={Math.round(size * 0.42)} fill="white" italic={false} layer="outline" />)}
              <span style={{ display: "inline-flex", position: "absolute", left: 0, top: 0 }}>
                {[...sub].map((ch, i) => <Glyph key={i} ch={ch} size={Math.round(size * 0.42)} fill="white" italic={false} layer="fill" />)}
              </span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

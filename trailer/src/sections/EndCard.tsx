// 9. End card: the site and the viewer, over the three dancing; the link is a placeholder for the user to fill in.
import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { Backdrop } from "../components/Backdrop";
import { useBeats } from "../components/beat";
import { Diamond, Sparkles } from "../components/Flourish";
import { CLIPS } from "../clips";
import { FONT, GRADIENT, INK } from "../theme";

// The end card's words. URL: a placeholder on purpose (no address has been decided); put the real link here.
const END = {
  site: "Hasunosora Archive",
  viewer: "Character viewer (beta)",
  url: "[ SITE URL HERE ]",
};

export const EndCard: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { f } = useBeats();
  const k = (b: number, d = 14, s = 180) => spring({ frame: frame - f(b), fps, config: { damping: d, stiffness: s } });
  const fadeOut = interpolate(frame, [f(11), f(12)], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const a = k(0.5), b = k(1.5), c = k(3);
  return (
    <div style={{ position: "absolute", inset: 0 }}>
      <Backdrop src={CLIPS.stream.src} from={CLIPS.stream.end} blur={8} dim={0.45} />
      <div style={{ position: "absolute", left: 960, top: 470, transform: `translate(-50%, -50%) rotate(${frame * 0.25}deg) scale(${a})` }}>
        <Diamond size={900} stroke="rgba(255,255,255,.35)" strokeWidth={1.6} />
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 300, textAlign: "center", transform: `translateY(${(1 - a) * 60}px)`, opacity: a }}>
        <span style={{ fontFamily: FONT, fontWeight: 900, fontStyle: "italic", fontSize: 128, letterSpacing: "-0.02em", color: "#fff",
          WebkitTextStroke: `20px ${INK}`, paintOrder: "stroke fill", filter: `drop-shadow(0 10px 0 ${INK}) drop-shadow(0 16px 26px rgba(0,0,0,.5))` }}>
          {END.site}
        </span>
      </div>
      <div style={{ position: "absolute", left: "50%", top: 520, transform: `translateX(-50%) skewX(-12deg) scaleX(${b})`, background: GRADIENT, padding: "10px 46px 14px",
        borderRadius: 14, border: "5px solid #fff", boxShadow: `0 8px 0 ${INK}, 0 12px 30px rgba(0,0,0,.4)` }}>
        <div style={{ transform: "skewX(12deg)", fontFamily: FONT, fontWeight: 800, fontSize: 64, color: "#fff", whiteSpace: "nowrap", textShadow: "0 3px 0 rgba(21,26,54,.5)" }}>
          {END.viewer}
        </div>
      </div>
      <div style={{ position: "absolute", left: "50%", top: 720, transform: `translateX(-50%) translateY(${(1 - c) * 40}px)`, opacity: c,
        fontFamily: FONT, fontWeight: 700, fontSize: 48, color: "#fff", padding: "12px 40px", borderRadius: 999, border: "4px dashed rgba(255,255,255,.85)",
        background: "rgba(11,14,31,.55)", letterSpacing: "0.04em", whiteSpace: "nowrap" }}>
        {END.url}
      </div>
      <Sparkles at={1.5} x={960} y={560} spread={700} count={12} />
      <div style={{ position: "absolute", inset: 0, background: "#000", opacity: fadeOut }} />
    </div>
  );
};

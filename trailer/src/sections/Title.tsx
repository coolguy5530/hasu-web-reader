// 0. Title card: the site's name, the viewer's name stamped in, a line on what it is. Over the showpiece dance, blurred.
import React from "react";
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { Backdrop } from "../components/Backdrop";
import { useBeats } from "../components/beat";
import { Burst, Diamond, Flash, Sparkles } from "../components/Flourish";
import { Telop } from "../components/Telop";
import { CLIPS } from "../clips";
import { FONT, GRADIENT, INK } from "../theme";

// telop text and beats (from the section's start)
const T = {
  site: { text: "Hasunosora Archive", at: 0.5 },
  name: { text: "Character Viewer", at: 2 },
  beta: { text: "beta", at: 3.5 },
  line: { text: "The whole club, in 3D", at: 6, until: 11.6 },
};

export const Title: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { f } = useBeats();
  const k = (b: number, d = 14, s = 200) => spring({ frame: frame - f(b), fps, config: { damping: d, stiffness: s } });
  const out = interpolate(frame, [f(11), f(12)], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.in(Easing.cubic) });
  const zoom = 1 + 0.04 * (frame / f(12)) + out * 0.25;
  const big = k(T.name.at, 10, 260);
  return (
    <div style={{ position: "absolute", inset: 0 }}>
      <div style={{ position: "absolute", inset: 0, transform: `scale(${zoom})` }}>
        <Backdrop src={CLIPS.stream.src} from={CLIPS.stream.title} blur={10} dim={0.5} />
      </div>
      {/* a big diamond frame that spins into place behind the name */}
      <div style={{ position: "absolute", left: 960, top: 500, transform: `translate(-50%, -50%) rotate(${interpolate(k(0, 18, 90), [0, 1], [-140, 0])}deg) scale(${interpolate(k(0, 18, 90), [0, 1], [0.2, 1]) * (1 + out)})`, opacity: 1 - out }}>
        <Diamond size={760} stroke="rgba(255,255,255,.75)" strokeWidth={2.2} />
      </div>
      <div style={{ position: "absolute", left: 960, top: 500, transform: `translate(-50%, -50%) rotate(${interpolate(k(0.5, 18, 90), [0, 1], [120, 0])}deg) scale(${interpolate(k(0.5, 18, 90), [0, 1], [0.1, 0.86]) * (1 + out)})`, opacity: 1 - out }}>
        <Diamond size={760} stroke="#65defc" strokeWidth={3} />
      </div>
      <div style={{ opacity: 1 - out, transform: `scale(${1 + out * 0.3})`, position: "absolute", inset: 0 }}>
        <Telop text={T.site.text} at={T.site.at} until={12} variant="slide" y={330} size={58} band={false} tilt={0} italic={false} />
        {/* the name: stamped in with the game's gradient */}
        <div style={{ position: "absolute", left: 960, top: 505, transform: `translate(-50%, -50%) scale(${interpolate(big, [0, 1], [2.8, 1])}) rotate(${interpolate(big, [0, 1], [-8, -3])}deg)`,
          opacity: frame >= f(T.name.at) ? interpolate(frame - f(T.name.at), [0, 3], [0, 1], { extrapolateRight: "clamp" }) : 0 }}>
          <BigWord text={T.name.text} />
        </div>
        <div style={{ position: "absolute", left: 1500, top: 620, transform: `translate(-50%, -50%) rotate(8deg) scale(${k(T.beta.at, 8, 300)})` }}>
          <div style={{ fontFamily: FONT, fontWeight: 900, fontSize: 52, color: "#fff", background: GRADIENT, padding: "4px 26px 8px", borderRadius: 999,
            border: "5px solid #fff", boxShadow: `0 6px 0 ${INK}, 0 10px 24px rgba(0,0,0,.4)`, letterSpacing: "0.04em" }}>{T.beta.text}</div>
        </div>
        <Telop text={T.line.text} at={T.line.at} until={T.line.until} variant="pop" y={790} size={76} />
      </div>
      <Flash at={0} dur={8} />
      <Burst at={T.name.at} x={960} y={505} inner={260} outer={1100} rays={34} dur={14} />
      <Sparkles at={T.name.at + 0.25} x={960} y={505} spread={620} count={14} />
      <Flash at={T.name.at} dur={4} strength={0.6} />
    </div>
  );
};

/** The viewer's name: huge, gradient-filled, white edge, dark outline and drop. */
function BigWord({ text }: { text: string }) {
  const size = 172;
  const base: React.CSSProperties = { fontFamily: FONT, fontWeight: 900, fontStyle: "italic", fontSize: size, lineHeight: 1, letterSpacing: "-0.02em", whiteSpace: "nowrap" };
  return (
    <div style={{ position: "relative" }}>
      <div style={{ ...base, color: INK, WebkitTextStroke: `34px ${INK}`, filter: `drop-shadow(0 14px 0 ${INK}) drop-shadow(0 20px 30px rgba(0,0,0,.5))` }}>{text}</div>
      <div style={{ ...base, position: "absolute", inset: 0, color: "#fff", WebkitTextStroke: "16px #fff" }}>{text}</div>
      <div style={{ ...base, position: "absolute", inset: 0, backgroundImage: GRADIENT, WebkitBackgroundClip: "text", color: "transparent" }}>{text}</div>
    </div>
  );
}

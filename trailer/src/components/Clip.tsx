// A stretch of a captured take, with a virtual camera over it: zooms and pans to the part of the UI that matters.
// Keys are in beats from the section's start; x, y are the point (in the take's 1920x1080 pixels) put in the middle of
// the frame, s the zoom. Overlays given as children sit in the take's own pixels, so they follow the zoom.
import React from "react";
import { Video } from "@remotion/media";
import { Easing, Img, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { FPS, HEIGHT, WIDTH } from "../beats";
import { useBeats } from "./beat";
import { CaptionsOnly } from "./captionsOnly";

export type CamKey = { b: number; x?: number; y?: number; s?: number; snap?: boolean };

const EASE = Easing.bezier(0.7, 0, 0.18, 1);

export function camAt(keys: CamKey[], frame: number, f: (b: number) => number) {
  let x = WIDTH / 2, y = HEIGHT / 2, s = 1;
  if (!keys.length) return { x, y, s };
  const ks = keys.map((k, i) => {
    const prev = keys.slice(0, i + 1).reduce((a, c) => ({ x: c.x ?? a.x, y: c.y ?? a.y, s: c.s ?? a.s }), { x, y, s });
    return { ...prev, frame: f(k.b), snap: !!k.snap };
  });
  if (frame <= ks[0].frame) return ks[0];
  for (let i = 1; i < ks.length; i++) {
    const a = ks[i - 1], c = ks[i];
    if (frame < c.frame) {
      if (c.snap) return a;
      // a move takes the last third of the gap, at most 0.5 s, so the frame holds then whips
      const dur = Math.min(c.frame - a.frame, Math.round(FPS * 0.55));
      const start = c.frame - dur;
      if (frame < start) return a;
      const k = EASE((frame - start) / dur);
      // zoom in log space, so in and out feel the same
      const sz = Math.exp(Math.log(a.s) + (Math.log(c.s) - Math.log(a.s)) * k);
      return { x: a.x + (c.x - a.x) * k, y: a.y + (c.y - a.y) * k, s: sz };
    }
  }
  return ks[ks.length - 1];
}

/** Keep the zoomed picture covering the frame. */
function clamp(x: number, y: number, s: number) {
  const hw = WIDTH / 2 / s, hh = HEIGHT / 2 / s;
  return { x: Math.min(WIDTH - hw, Math.max(hw, x)), y: Math.min(HEIGHT - hh, Math.max(hh, y)) };
}

export function Clip({ src, from, at, until, keys = [], rate = 1, punch = true, children, style, still }: {
  /** Clip file in the public dir, `clips/<name>.mp4`. */
  src: string;
  /** Seconds into the clip where this stretch starts. */
  from: number;
  /** Local beats: when it's on screen. */
  at: number;
  until: number;
  keys?: CamKey[];
  rate?: number;
  /** A small zoom-settle on the cut. */
  punch?: boolean;
  children?: React.ReactNode;
  style?: React.CSSProperties;
  /** A still image (public dir) shown instead of the video: a frame of the take held. */
  still?: string;
}) {
  const { f } = useBeats();
  const start = f(at);
  const dur = Math.max(1, f(until) - start);
  return (
    <Sequence from={start} durationInFrames={dur} layout="none">
      <ClipBody src={src} from={from} start={start} keys={keys} rate={rate} punch={punch} style={style} still={still}>
        {children}
      </ClipBody>
    </Sequence>
  );
}

function ClipBody({ src, from, start, keys, rate, punch, children, style, still }: {
  src: string; from: number; start: number; keys: CamKey[]; rate: number; punch: boolean; children?: React.ReactNode;
  style?: React.CSSProperties; still?: string;
}) {
  const local = useCurrentFrame();
  const { f } = useBeats();
  const bare = React.useContext(CaptionsOnly);
  const cam = camAt(keys, start + local, f);
  const settle = punch ? interpolate(local, [0, 7], [1.07, 1], { extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) }) : 1;
  const s = cam.s * settle;
  const c = clamp(cam.x, cam.y, s);
  const tx = WIDTH / 2 - c.x * s;
  const ty = HEIGHT / 2 - c.y * s;
  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden", background: bare ? "#000" : "#0d1020", ...style }}>
      <div style={{ position: "absolute", left: 0, top: 0, width: WIDTH, height: HEIGHT, transformOrigin: "0 0", transform: `translate(${tx}px, ${ty}px) scale(${s})` }}>
        {!bare && still && <Img src={staticFile(still)} style={{ width: WIDTH, height: HEIGHT, display: "block" }} />}
        {!bare && !still && <Video disallowFallbackToOffthreadVideo src={src.startsWith("http") ? src : staticFile(src)} trimBefore={Math.round(from * FPS)} playbackRate={rate} muted
          style={{ width: WIDTH, height: HEIGHT, display: "block" }} />}
        <ClipStart.Provider value={start}>{children}</ClipStart.Provider>
      </div>
    </div>
  );
}

const ClipStart = React.createContext(0);

/**
 * A highlight drawn round a part of the UI (in the take's pixels): a rounded box in the game's gradient that draws
 * itself in, with a soft glow, from local beat `at` to `until`.
 */
export function Spot({ x, y, w, h, at, until, r = 14, round = false }: {
  x: number; y: number; w: number; h: number; at: number; until: number; r?: number; round?: boolean;
}) {
  const local = useCurrentFrame();
  const start = React.useContext(ClipStart);
  const { f } = useBeats();
  const frame = start + local;
  const a = f(at), b = f(until);
  if (frame < a || frame > b) return null;
  const draw = interpolate(frame, [a, a + 9], [0, 1], { extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) });
  const out = interpolate(frame, [b - 5, b], [1, 0], { extrapolateLeft: "clamp" });
  const pulse = 1 + 0.04 * Math.sin(((frame - a) / 30) * Math.PI * 2);
  const per = round ? Math.PI * Math.max(w, h) : 2 * (w + h);
  const id = `g${x}-${y}`;
  return (
    <svg style={{ position: "absolute", left: x - 12, top: y - 12, width: w + 24, height: h + 24, overflow: "visible", opacity: out,
      transform: `scale(${pulse})`, transformOrigin: "50% 50%", filter: "drop-shadow(0 0 10px rgba(120,170,255,.9))" }}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#65defc" />
          <stop offset="1" stopColor="#938aff" />
        </linearGradient>
      </defs>
      {round ? (
        <ellipse cx={w / 2 + 12} cy={h / 2 + 12} rx={w / 2 + 6} ry={h / 2 + 6} fill="none" stroke={`url(#${id})`} strokeWidth={6}
          strokeDasharray={per} strokeDashoffset={per * (1 - draw)} strokeLinecap="round" />
      ) : (
        <rect x={6} y={6} width={w + 12} height={h + 12} rx={r} fill="none" stroke={`url(#${id})`} strokeWidth={6}
          strokeDasharray={per} strokeDashoffset={per * (1 - draw)} strokeLinecap="round" />
      )}
    </svg>
  );
}

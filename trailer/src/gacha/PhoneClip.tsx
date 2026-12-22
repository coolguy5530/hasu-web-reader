// A phone take (430 x 932 CSS px at 2x: 860 x 1864 frames) in a phone's frame, standing in the 16:9 picture: the
// gacha is phone-first, so its pull and its own top screen are shown the way people see them. Keys zoom into the
// phone's screen (x, y in the take's pixels, s the zoom), on the same beat timing as Clip.
import React from "react";
import { Video } from "@remotion/media";
import { Easing, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { FPS } from "../beats";
import { useBeats } from "../components/beat";
import { camAt, type CamKey } from "../components/Clip";
import { CaptionsOnly } from "../components/captionsOnly";
import { Touches } from "./Touch";

export const PHONE_W = 860;
export const PHONE_H = 1864;

/**
 * A movie file put over the recorded screen where the page played it: the UR / LR get movie, which the screencast
 * caught at about 14 distinct frames a second (the file has 27 in the same stretch). start / end: seconds of the take
 * (events.json's playing / ended), so it lands on the frame the page started it; drawn where GachaAnimation's <video>
 * sits (the column's width, 9:16, centred).
 */
export type Movie = { src: string; start: number; end?: number; loop?: boolean };
const MOVIE_H = (PHONE_W * 1920) / 1080;

export function PhoneClip({ src, from, at, until, x = 960, height = 1000, keys = [], tilt = 0, enter = true, movies = [], touches }: {
  src: string;
  /** Seconds into the take. */
  from: number;
  at: number;
  until: number;
  /** Where the phone's middle stands (px), and its screen's height. */
  x?: number;
  height?: number;
  keys?: CamKey[];
  tilt?: number;
  /** Slides up into place on its first beat. */
  enter?: boolean;
  movies?: Movie[];
  /** The take whose logged pointer events to draw (Touch.tsx). */
  touches?: string;
}) {
  const { f } = useBeats();
  const start = f(at);
  if (React.useContext(CaptionsOnly)) return null;
  return (
    <Sequence from={start} durationInFrames={Math.max(1, f(until) - start)} layout="none">
      <Phone src={src} from={from} start={start} x={x} height={height} keys={keys} tilt={tilt} enter={enter} movies={movies} dur={f(until) - start} touches={touches} />
    </Sequence>
  );
}

function Phone({ src, from, start, x, height, keys, tilt, enter, movies, dur, touches }: {
  src: string; from: number; start: number; x: number; height: number; keys: CamKey[]; tilt: number; enter: boolean;
  movies: Movie[]; dur: number; touches?: string;
}) {
  const local = useCurrentFrame();
  const { f } = useBeats();
  const k = enter ? interpolate(local, [0, 9], [0, 1], { extrapolateRight: "clamp", easing: Easing.out(Easing.cubic) }) : 1;
  const scale = height / PHONE_H;
  const w = PHONE_W * scale;
  // the zoom inside the screen: the take's point (x, y) kept in the screen's middle at zoom s
  const cam = keys.length ? camAt(keys, start + local, (b) => f(b)) : { x: PHONE_W / 2, y: PHONE_H / 2, s: 1 };
  const s = Math.max(1, cam.s);
  const hw = PHONE_W / 2 / s, hh = PHONE_H / 2 / s;
  const cx = Math.min(PHONE_W - hw, Math.max(hw, cam.x)), cy = Math.min(PHONE_H - hh, Math.max(hh, cam.y));
  const tx = PHONE_W / 2 - cx * s, ty = PHONE_H / 2 - cy * s;
  const bezel = 22;
  return (
    <div style={{ position: "absolute", left: x - w / 2 - bezel, top: (1080 - height) / 2 - bezel + (1 - k) * 160, width: w + bezel * 2, height: height + bezel * 2,
      borderRadius: 58, background: "linear-gradient(160deg, #2a3150, #0f1326)", padding: bezel, boxSizing: "border-box", opacity: k,
      transform: `rotate(${tilt}deg)`, boxShadow: "0 30px 80px rgba(0,0,0,.55), 0 0 0 3px rgba(255,255,255,.18) inset" }}>
      <div style={{ position: "relative", width: w, height, borderRadius: 38, overflow: "hidden", background: "#000" }}>
        <div style={{ position: "absolute", left: 0, top: 0, width: PHONE_W, height: PHONE_H, transformOrigin: "0 0", transform: `scale(${scale}) translate(${tx}px, ${ty}px) scale(${s})` }}>
          <Video disallowFallbackToOffthreadVideo src={staticFile(src)} trimBefore={Math.round(from * FPS)} muted style={{ width: PHONE_W, height: PHONE_H, display: "block" }} />
          {movies.map((m, i) => {
            // the frames of this stretch the movie covers (it may have started before the stretch)
            const a = Math.round((m.start - from) * FPS);
            const b = m.end === undefined ? dur : Math.min(dur, Math.round((m.end - from) * FPS));
            const s0 = Math.max(0, a);
            if (b <= s0) return null;
            return (
              <Sequence key={i} from={s0} durationInFrames={b - s0} layout="none">
                <Video disallowFallbackToOffthreadVideo src={staticFile(m.src)} trimBefore={Math.max(0, -a)} loop={m.loop} muted
                  style={{ position: "absolute", left: 0, top: (PHONE_H - MOVIE_H) / 2, width: PHONE_W, height: MOVIE_H }} />
              </Sequence>
            );
          })}
          {touches && <Touches clip={touches} from={from} r={50} />}
        </div>
      </div>
    </div>
  );
}

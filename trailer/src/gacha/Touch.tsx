// The trailer's touch indicator, the same for every tap and swipe: a soft circle that comes in where the pointer is a
// moment before a press, dips and sends out a ripple on the press, leaves a short trail while it's dragged, and fades
// after the release. Drawn from the takes' logged pointer events (inputs.json, capture/gacha-inputs.mjs), in the
// take's own pixels, so it sits where the page got the touch and follows any zoom over it.
import React from "react";
import { useCurrentFrame } from "remotion";
import { FPS } from "../beats";
import { CaptionsOnly } from "../components/captionsOnly";
import { GRAD_FROM, GRAD_TO } from "../theme";
import INPUTS from "./inputs.json";

type Ev = [number, string, number, number];
type Press = { down: number; up: number; path: Ev[] };

const APPROACH = 0.35;
const LEAVE = 0.3;
const RIPPLE = 0.5;
const TRAIL = 0.22;

const pressesOf = new Map<string, Press[]>();
function presses(clip: string): Press[] {
  let p = pressesOf.get(clip);
  if (p) return p;
  const ev = (INPUTS as unknown as Record<string, Ev[]>)[clip] ?? [];
  p = [];
  for (let i = 0; i < ev.length; i++) {
    if (ev[i][1] !== "d") continue;
    const down = ev[i][0];
    const j = ev.findIndex((e, k) => k > i && e[1] === "u");
    const up = j < 0 ? down + 0.1 : ev[j][0];
    // the pointer's path from a little before the press to a little after the release
    const path = ev.filter((e) => e[0] >= down - APPROACH - 0.1 && e[0] <= up + LEAVE + 0.1);
    p.push({ down, up, path });
  }
  pressesOf.set(clip, p);
  return p;
}

/** Where the pointer was at take time t (linear between logged points). */
function at(path: Ev[], t: number): [number, number] {
  if (!path.length) return [0, 0];
  if (t <= path[0][0]) return [path[0][2], path[0][3]];
  for (let i = 1; i < path.length; i++) {
    if (t <= path[i][0]) {
      const a = path[i - 1], b = path[i];
      const k = b[0] > a[0] ? (t - a[0]) / (b[0] - a[0]) : 1;
      return [a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k];
    }
  }
  const l = path[path.length - 1];
  return [l[2], l[3]];
}

const clamp = (x: number) => Math.min(1, Math.max(0, x));

/** The indicator for a stretch of a take: `from` is the stretch's first second of the clip; r the circle's radius (take px). */
export function Touches({ clip, from, r }: { clip: string; from: number; r: number }) {
  const t = from + useCurrentFrame() / FPS;
  // not in the captions-only render: it's part of the picture, which caption_check.py leaves out
  const bare = React.useContext(CaptionsOnly);
  if (bare) return null;
  const live = presses(clip).filter((p) => t >= p.down - APPROACH && t <= p.up + Math.max(LEAVE, RIPPLE));
  if (!live.length) return null;
  return (
    <svg style={{ position: "absolute", left: 0, top: 0, width: 1, height: 1, overflow: "visible", pointerEvents: "none" }}>
      <defs>
        <linearGradient id="touch-ring" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={GRAD_FROM} />
          <stop offset="1" stopColor={GRAD_TO} />
        </linearGradient>
      </defs>
      {live.map((p) => {
        const [x, y] = at(p.path, t);
        const pressed = t >= p.down && t <= p.up;
        const inK = clamp((t - (p.down - APPROACH)) / APPROACH);
        const outK = t > p.up ? clamp((t - p.up) / LEAVE) : 0;
        const op = 0.9 * inK * (1 - outK);
        const dip = pressed ? 0.8 : t < p.down ? 1.12 - 0.12 * inK : 0.8 + 0.2 * outK;
        const rk = clamp((t - p.down) / RIPPLE);
        // the trail: the last TRAIL s of the drag, thinning and fading toward its tail
        const trail: [number, number, number][] = [];
        if (t >= p.down) {
          const t1 = Math.min(t, p.up);
          for (let s = 0; s <= 8; s++) {
            const ts = t1 - (TRAIL * s) / 8;
            if (ts < p.down) break;
            trail.push([...at(p.path, ts), s / 8]);
          }
        }
        const moved = trail.length > 1 && Math.hypot(trail[0][0] - trail[trail.length - 1][0], trail[0][1] - trail[trail.length - 1][1]) > r * 0.3;
        return (
          <g key={p.down}>
            {moved && trail.slice(1).map(([tx, ty, k], i) => (
              <circle key={i} cx={tx} cy={ty} r={r * 0.75 * (1 - k * 0.7)} fill="#fff" opacity={op * 0.45 * (1 - k)} />
            ))}
            {t >= p.down && rk < 1 && (
              <circle cx={at(p.path, p.down)[0]} cy={at(p.path, p.down)[1]} r={r * (1 + 1.4 * rk)} fill="none" stroke="url(#touch-ring)"
                strokeWidth={r * 0.16 * (1 - rk) + 1} opacity={0.95 * (1 - rk)} />
            )}
            <circle cx={x} cy={y} r={r * dip} fill="rgba(255,255,255,.38)" stroke="url(#touch-ring)" strokeWidth={r * 0.18} opacity={op}
              style={{ filter: `drop-shadow(0 ${r * 0.08}px ${r * 0.25}px rgba(0,0,0,.45))` }} />
          </g>
        );
      })}
    </svg>
  );
}

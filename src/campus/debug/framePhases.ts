/**
 * Where the campus walk's frames go (docs/campus.md, "Debug mode"): each frame's main-thread work split into the walk's
 * phases, with perfInfo.ts's frame stats (the frame's interval against that work: the GPU and the browser are the rest),
 * and the hitches: a frame that took more than HITCH_MS, logged with its phases so a stall says what it was.
 *
 * The phases, in the order CampusStage.tick runs them:
 * - `walk`: her step, the living campus (who goes where), the members built and freed, their steps;
 * - `members`: everyone's animation, faces, cloth and spring bones, and the talk's staging;
 * - `venue`: the camera, the hour's light and sky, the venue's lighting and crowd, the story ground;
 * - `draw`: issuing the frame's draw calls (the GPU's own time isn't in it: it shows in the interval).
 */
import { FrameStats, type FrameSummary } from "../../engine/perfInfo";

export const PHASES = ["walk", "members", "venue", "draw"] as const;
export type Phase = (typeof PHASES)[number];

export interface PhaseSummary {
  phase: Phase;
  /** ms, over the last WINDOW frames */
  p50: number;
  p95: number;
  mean: number;
}

/** A frame longer than this (ms) is a hitch, logged; and one at most every HITCH_GAP_MS. */
export const HITCH_MS = 100;
const HITCH_GAP_MS = 2000;
/** Longer than this is the page coming back from hidden or a debugger pause, not a frame. */
const NOT_A_FRAME_MS = 10_000;
const WINDOW = 180;

export class FramePhases {
  readonly frames = new FrameStats();
  private samples: number[][] = PHASES.map(() => []);
  private current = new Array<number>(PHASES.length).fill(0);
  private started = 0;
  private lastMark = 0;
  private lastFrame = 0;
  private lastHitch = 0;
  /** The last frame's interval (ms; 0 for the first after a gap) and its phases (ms). */
  lastInterval = 0;
  readonly last = new Array<number>(PHASES.length).fill(0);
  /** Frames drawn since the page opened (the panel's frames per second). */
  drawn = 0;
  /** A hitch: its interval (ms) and the frame's phases. */
  onHitch?: (ms: number, phases: readonly number[]) => void;

  constructor() {
    // (a hidden page draws no frames: the first one back isn't a hitch)
    document.addEventListener("visibilitychange", this.gap);
  }

  /** The frame's start (its rAF time). */
  begin(now: number) {
    this.lastInterval = this.lastFrame ? now - this.lastFrame : 0;
    this.lastFrame = now;
    this.started = this.lastMark = performance.now();
    this.current.fill(0);
  }

  /** The phase that ran since the last mark (or the frame's start). */
  mark(phase: Phase) {
    const t = performance.now();
    this.current[PHASES.indexOf(phase)] += t - this.lastMark;
    this.lastMark = t;
  }

  /** The frame's end: its work recorded, a hitch reported. */
  end(now: number) {
    const work = performance.now() - this.started;
    this.frames.record(now, work);
    this.drawn++;
    for (let i = 0; i < PHASES.length; i++) {
      const s = this.samples[i];
      s.push(this.current[i]);
      if (s.length > WINDOW) s.shift();
      this.last[i] = this.current[i];
    }
    const iv = this.lastInterval;
    if (iv > HITCH_MS && iv < NOT_A_FRAME_MS && now - this.lastHitch > HITCH_GAP_MS) {
      this.lastHitch = now;
      this.onHitch?.(iv, this.last);
    }
  }

  /** A frame that doesn't count (the page hidden, a minigame's place): the next one starts a new interval. */
  gap = () => {
    this.lastFrame = 0;
    this.frames.gap();
  };

  summary(): FrameSummary | null {
    return this.frames.summary();
  }

  phases(): PhaseSummary[] {
    const r = (x: number) => Math.round(x * 100) / 100;
    return PHASES.map((phase, i) => {
      const s = [...this.samples[i]].sort((a, b) => a - b);
      const at = (p: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0);
      return { phase, p50: r(at(0.5)), p95: r(at(0.95)), mean: r(s.reduce((a, b) => a + b, 0) / Math.max(1, s.length)) };
    });
  }

  dispose() {
    document.removeEventListener("visibilitychange", this.gap);
  }
}

/** The phases as words ("walk 0.8 · members 2.1 · venue 0.6 · draw 0.7"). */
export function phaseWords(ms: readonly number[]): string {
  return PHASES.map((p, i) => `${p} ${ms[i].toFixed(1)}`).join(" · ");
}

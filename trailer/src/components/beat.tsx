// Beats inside a section: every component takes its times in beats from the section's start, and this context turns
// them into frames on the trailer's grid (beats.ts), so a music track with another tempo retimes everything.
import React, { createContext, useContext } from "react";
import { useCurrentFrame } from "remotion";
import { beatFrame, beatSeconds, FPS, type Music } from "../beats";

const Ctx = createContext<{ music: Music | null; base: number }>({ music: null, base: 0 });

export function BeatProvider({ music, base, children }: { music: Music | null; base: number; children: React.ReactNode }) {
  return <Ctx.Provider value={{ music, base }}>{children}</Ctx.Provider>;
}

export function useBeats() {
  const { music, base } = useContext(Ctx);
  const baseFrame = beatFrame(base, music);
  /** The frame (from the section's start) of local beat b. */
  const f = (b: number) => beatFrame(base + b, music) - baseFrame;
  /** Frames per beat around local beat b. */
  const perBeat = (b = 0) => (beatSeconds(base + b + 1, music) - beatSeconds(base + b, music)) * FPS;
  return { f, perBeat, music, base };
}

/** The current local beat (fractional), for beat-synced pulses. */
export function useBeatNow(): number {
  const frame = useCurrentFrame();
  const { f } = useBeats();
  // invert f by walking (sections are short)
  let b = 0;
  while (f(b + 1) <= frame && b < 400) b++;
  const a = f(b);
  const c = f(b + 1);
  return b + (c > a ? (frame - a) / (c - a) : 0);
}

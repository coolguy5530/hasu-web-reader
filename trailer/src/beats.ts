// The beat grid every cut and telop sits on. All timing in the trailer is in beats; this file turns beats into frames.
// With no music it's a fixed 120 BPM grid. A `music` prop (Root.tsx) retimes everything: give its BPM (and the offset
// of its first downbeat), or a list of beat times in seconds (from a beat tracker), and the sections stretch to fit.

export const FPS = 30;
export const WIDTH = 1920;
export const HEIGHT = 1080;
export const DEFAULT_BPM = 120;

export type Music = {
  /** An audio file in the public dir (`music/track.mp3`), or a URL. */
  src: string;
  /** Tempo, when the track keeps a steady one. */
  bpm?: number;
  /** Seconds into the track of the first downbeat: the trailer's beat 0 lands there. */
  offset?: number;
  /** Every beat's time in seconds (overrides bpm/offset): for tracks that drift or change tempo. */
  beats?: number[];
  /** 0..1, default 0.9. */
  volume?: number;
  /** Seconds of fade-out at the end, default 2. */
  fadeOut?: number;
};

/**
 * The sections in order, with their length in beats (4 beats = one bar). 248 beats at 120 BPM = 124 s (slowed down and with fewer camera moves: the user, 2026-12-24, as on the
 * gacha trailer: each point held 6-9 s, one run of a take where it was several cuts). In the order the user asked for (2026-12-24): the
 * members and placing them, then the places around them, then motions, then lives.
 * Change a length here and everything after it moves.
 */
export const SECTIONS = [
  { id: "title", beats: 12 },
  { id: "members", beats: 36 },
  { id: "group", beats: 26 },
  { id: "place", beats: 12 },
  { id: "rooms", beats: 28 },
  { id: "lightVoice", beats: 12 },
  { id: "motion", beats: 26 },
  { id: "lives", beats: 30 },
  { id: "own", beats: 14 },
  { id: "save", beats: 26 },
  { id: "touches", beats: 14 },
  { id: "end", beats: 12 },
] as const;

export type SectionId = (typeof SECTIONS)[number]["id"];
export const TOTAL_BEATS = SECTIONS.reduce((n, s) => n + s.beats, 0);

/** The beat a section starts on. */
export const sectionStart = (id: SectionId): number => {
  let b = 0;
  for (const s of SECTIONS) {
    if (s.id === id) return b;
    b += s.beats;
  }
  throw new Error(`no section ${id}`);
};

/** Seconds from the trailer's start at which beat `b` falls (fractional beats allowed). */
export function beatSeconds(b: number, music: Music | null): number {
  const list = music?.beats;
  if (list && list.length >= 2) {
    const t0 = list[0];
    const i = Math.floor(b);
    if (i < 0) return (list[1] - list[0]) * b;
    if (i + 1 < list.length) return list[i] + (list[i + 1] - list[i]) * (b - i) - t0;
    // past the list: carry on at its last spacing
    const last = list.length - 1;
    const step = list[last] - list[last - 1];
    return list[last] + step * (b - last) - t0;
  }
  return (b * 60) / (music?.bpm ?? DEFAULT_BPM);
}

/** The frame beat `b` falls on. */
export const beatFrame = (b: number, music: Music | null): number => Math.round(beatSeconds(b, music) * FPS);

/** The whole trailer's length in frames. */
export const totalFrames = (music: Music | null): number => beatFrame(TOTAL_BEATS, music);

/** Seconds into the music file at which the trailer starts. */
export const musicStartSeconds = (music: Music | null): number => (music?.beats?.length ? music.beats[0] : music?.offset ?? 0);

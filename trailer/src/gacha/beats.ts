// The gacha trailer's sections, in beats on the same grid as the character viewer's (../beats.ts: 120 BPM with no
// track, a music prop retimes it). 192 beats = 96 s (the pull is half of it: the reveals held, the LR's cut-in and whole get movie).
import { beatFrame, type Music } from "../beats";

export const GACHA_SECTIONS = [
  { id: "title", beats: 8 },
  { id: "top", beats: 16 },
  { id: "pull", beats: 88 },
  { id: "result", beats: 8 },
  { id: "exchange", beats: 12 },
  { id: "tickets", beats: 10 },
  { id: "petal", beats: 8 },
  { id: "cards", beats: 8 },
  { id: "card", beats: 16 },
  { id: "share", beats: 8 },
  { id: "end", beats: 10 },
] as const;

export type GachaSectionId = (typeof GACHA_SECTIONS)[number]["id"];
export const GACHA_TOTAL_BEATS = GACHA_SECTIONS.reduce((n, s) => n + s.beats, 0);
export const gachaTotalFrames = (music: Music | null): number => beatFrame(GACHA_TOTAL_BEATS, music);

/** The beat a section starts on. */
export function gachaSectionStart(id: GachaSectionId): number {
  let b = 0;
  for (const s of GACHA_SECTIONS) {
    if (s.id === id) return b;
    b += s.beats;
  }
  throw new Error(`no section ${id}`);
}

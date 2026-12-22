// The gacha trailer's sections, in beats on the same grid as the character viewer's (../beats.ts: 120 BPM with no
// track, a music prop retimes it). 154 beats = 77 s.
import { beatFrame, type Music } from "../beats";

export const GACHA_SECTIONS = [
  { id: "title", beats: 10 },
  { id: "top", beats: 20 },
  { id: "pull", beats: 34 },
  { id: "result", beats: 8 },
  { id: "exchange", beats: 14 },
  { id: "tickets", beats: 12 },
  { id: "petal", beats: 10 },
  { id: "cards", beats: 10 },
  { id: "card", beats: 18 },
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

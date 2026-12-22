// The gacha trailer's sections, in beats on the same grid as the character viewer's (../beats.ts: 120 BPM with no
// track, a music prop retimes it). 249 beats = 124.5 s: banners with a slow phone swipe and a search shown working;
// the pull with the reveals held, the LR's cut-in and its get movie to the end of her first line; after it, 6-9 s a
// point (the card page 13 s), each screen held a beat after it acts.
import { beatFrame, type Music } from "../beats";

export const GACHA_SECTIONS = [
  { id: "title", beats: 8 },
  { id: "top", beats: 27 },
  { id: "pull", beats: 72 },
  { id: "result", beats: 14 },
  { id: "exchange", beats: 18 },
  { id: "prizes", beats: 12 },
  { id: "tickets", beats: 17 },
  { id: "petal", beats: 16 },
  { id: "cards", beats: 15 },
  { id: "card", beats: 26 },
  { id: "share", beats: 14 },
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

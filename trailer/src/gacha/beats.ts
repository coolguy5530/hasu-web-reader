// The gacha trailer's sections, in beats on the same grid as the character viewer's (../beats.ts: 120 BPM with no
// track, a music prop retimes it). 226 beats = 113 s: banners with a phone flick and a search shown working;
// the pull with the reveals held, the LR's cut-in and its get movie to the end of her first line; after it, 6-9 s a
// point (the card page 13 s), each screen held a beat after it acts.
import { beatFrame, type Music } from "../beats";

// (pull-count prizes and the petal coin exchange are out for now, the user 2026-12-22: their cuts, sections and takes
// stay, for putting back as { id: "prizes", beats: 12 } after exchange and { id: "petal", beats: 16 } after tickets)
export const GACHA_SECTIONS = [
  { id: "title", beats: 8 },
  { id: "top", beats: 31 },
  { id: "pull", beats: 72 },
  { id: "result", beats: 14 },
  { id: "exchange", beats: 18 },
  { id: "tickets", beats: 17 },
  { id: "cards", beats: 15 },
  { id: "card", beats: 27 },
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

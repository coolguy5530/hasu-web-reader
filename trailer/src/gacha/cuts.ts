// Every stretch of a take the gacha trailer shows, section by section, and its soundtrack's plan: the sections
// (sections.tsx) draw the cuts, capture/gacha-sound.mjs builds the sound from the game's files on the same timeline.
// Plain data, no imports with values: the sound script bundles this file on its own.
//
// at / until: local beats in the section. from: seconds into the take's clip (clips/<clip>.mp4, from encode.mjs).
// keys: the virtual camera (Clip.tsx; x, y in the take's pixels: 1920 x 1080 for desk takes, 860 x 1864 for phone ones).
// phone: shown in a phone's frame (PhoneClip.tsx); movies: the get movie's files over it where the page played them.
import type { CamKey } from "../components/Clip";
import type { Movie } from "./PhoneClip";

export type Cut = {
  clip: string;
  from: number;
  at: number;
  until: number;
  keys?: CamKey[];
  phone?: { x?: number; height?: number; tilt?: number; enter?: boolean };
  /** Movie files over a phone take where the page played them (PhoneClip.tsx). */
  movies?: Movie[];
  punch?: boolean;
};

// the game column of a desk take (the page centres the game's 9:16 screen: x 476-1248)
const COL = 862;
// the pull's phone, right of centre (PHC: a cut inside it, so no slide-up)
const PH = { x: 1460, height: 980, tilt: 2 };
const PHC = { ...PH, enter: false };

// The pull take (g03_pull_phone, 2026-12-21; its events.json): the LR's card back at 113.9 s, its start voice at
// 116.43, the cut-in until the get movie's intro plays at 121.44 (the voice's end), the get voice at 126.49 (5 s into
// Start), the intro ending and its loop starting at 138.22, the tap to the results at 141.8.
const LR_IN = 121.44;
const LR_LOOP = 138.22;

export const CUTS = {
  title: [] as Cut[],
  top: [
    // four banners' own top movies, a beat pair each, via the 前のガチャ arrow
    { clip: "g01_top_desk", from: 0.3, at: 0, until: 2, keys: [{ b: 0, x: 960, y: 540, s: 1 }, { b: 1.6, x: 980, y: 520, s: 1.08 }] },
    { clip: "g01_top_desk", from: 4.4, at: 2, until: 4, keys: [{ b: 2, x: COL, y: 540, s: 1.25 }] },
    { clip: "g01_top_desk", from: 7.6, at: 4, until: 6, keys: [{ b: 4, x: 1100, y: 500, s: 1.25 }] },
    { clip: "g01_top_desk", from: 11.3, at: 6, until: 8, keys: [{ b: 6, x: COL, y: 560, s: 1.25 }] },
    // the same screen on a phone, swiped
    { clip: "g02_top_phone", from: 2.9, at: 8, until: 13, phone: { x: 1330, height: 980, tilt: 2 } },
    // search & filters
    { clip: "g01_top_desk", from: 23.6, at: 13, until: 16, keys: [{ b: 13, x: 960, y: 540, s: 1.2 }, { b: 14.2, x: 960, y: 520, s: 1.45 }] },
  ],
  pull: [
    // 10回引く, then 引く in the confirm (a cold dev server's minute of loading after it is left out)
    { clip: "g03_pull_phone", from: 1.9, at: 0, until: 3, phone: PH },
    { clip: "g03_pull_phone", from: 4.5, at: 3, until: 5, phone: PHC },
    // the pack: TOUCH, the tear, the burst, the first card's reveal
    { clip: "g03_pull_phone", from: 66.3, at: 5, until: 8, phone: PHC },
    { clip: "g03_pull_phone", from: 67.9, at: 8, until: 12, phone: PHC },
    { clip: "g03_pull_phone", from: 71.8, at: 12, until: 18, phone: PHC },
    // three SRs, each from its flip to its plate (3 s a card)
    { clip: "g03_pull_phone", from: 77.8, at: 18, until: 24, phone: PHC },
    { clip: "g03_pull_phone", from: 91.6, at: 24, until: 30, phone: PHC },
    { clip: "g03_pull_phone", from: 105.2, at: 30, until: 36, phone: PHC },
    // the LR whole: its card, the unit's cut-in with the start voice, the get movie's intro (16.8 s), into its loop
    {
      clip: "g03_pull_phone", from: 113.8, at: 36, until: 88, phone: PHC,
      movies: [{ src: "movies/1022702_in.mp4", start: LR_IN, end: LR_LOOP }, { src: "movies/1022702_loop.mp4", start: LR_LOOP, loop: true }],
    },
  ],
  result: [
    { clip: "g03_pull_phone", from: 143.1, at: 0, until: 4, phone: PH },
    { clip: "g03_pull_phone", from: 149.3, at: 4, until: 8, phone: PHC },
  ],
  exchange: [
    { clip: "g04_exchange_desk", from: 2.9, at: 0, until: 3, keys: [{ b: 0, x: COL, y: 560, s: 1.2 }, { b: 1.8, x: COL, y: 500, s: 1.55 }] },
    { clip: "g04_exchange_desk", from: 9.5, at: 3, until: 5, keys: [{ b: 3, x: COL, y: 560, s: 1.5 }] },
    { clip: "g04_exchange_desk", from: 21.0, at: 5, until: 8, keys: [{ b: 5, x: 960, y: 540, s: 1.15 }] },
    // pull-count prizes: the list, then one claimed
    { clip: "g05_prize_desk", from: 1.5, at: 8, until: 10, keys: [{ b: 8, x: COL, y: 540, s: 1.45 }] },
    { clip: "g05_prize_desk", from: 5.5, at: 10, until: 12, keys: [{ b: 10, x: COL, y: 500, s: 1.6 }] },
  ],
  tickets: [
    { clip: "g06_ticket_desk", from: 7.6, at: 0, until: 3, keys: [{ b: 0, x: COL, y: 400, s: 1.7 }] },
    { clip: "g06_ticket_desk", from: 11.4, at: 3, until: 5, keys: [{ b: 3, x: COL, y: 540, s: 1.3 }] },
    { clip: "g06_ticket_desk", from: 15.5, at: 5, until: 7, keys: [{ b: 5, x: COL, y: 560, s: 1.5 }] },
    { clip: "g06_ticket_desk", from: 25.0, at: 7, until: 10, keys: [{ b: 7, x: 960, y: 540, s: 1.1 }] },
  ],
  petal: [
    { clip: "g07_menu_petal_desk", from: 3.0, at: 0, until: 3, keys: [{ b: 0, x: COL, y: 640, s: 1.55 }] },
    { clip: "g07_menu_petal_desk", from: 16.9, at: 3, until: 8, keys: [{ b: 3, x: COL, y: 600, s: 1.75 }] },
  ],
  cards: [
    { clip: "g08_cards_desk", from: 0.4, at: 0, until: 3, keys: [{ b: 0, x: 960, y: 620, s: 1.25 }, { b: 2.6, x: 960, y: 640, s: 1.4 }] },
    { clip: "g08_cards_desk", from: 6.3, at: 3, until: 5, keys: [{ b: 3, x: 960, y: 540, s: 1.6 }] },
    { clip: "g08_cards_desk", from: 10.4, at: 5, until: 8, keys: [{ b: 5, x: 960, y: 600, s: 1.3 }] },
  ],
  card: [
    // the card page (card/1021501.html): trained, then untrained art
    { clip: "g09_card_desk", from: 1.6, at: 0, until: 2, keys: [{ b: 0, x: 722, y: 300, s: 1.9 }] },
    { clip: "g09_card_desk", from: 4.9, at: 2, until: 4, keys: [{ b: 2, x: 722, y: 300, s: 1.9 }] },
    // on a phone: its home movie
    { clip: "g10_card_phone", from: 1.3, at: 4, until: 7, phone: { x: 1360, height: 980, tilt: -2 } },
    // full screen, turned round
    { clip: "g09_card_desk", from: 22.8, at: 7, until: 9, punch: false },
    { clip: "g09_card_desk", from: 25.8, at: 9, until: 11, punch: false },
    // the level slider, then ガチャ 2 clicked (its voice: SOUND.cardVoice) and the skills
    { clip: "g09_card_desk", from: 31.0, at: 11, until: 13, keys: [{ b: 11, x: 1300, y: 360, s: 2.0 }] },
    { clip: "g09_card_desk", from: 33.5, at: 13, until: 16, keys: [{ b: 13, x: 1060, y: 720, s: 1.6 }] },
  ],
  share: [] as Cut[],
  end: [] as Cut[],
};

export type CutSection = keyof typeof CUTS;

/** The soundtrack (capture/gacha-sound.mjs): the game's own files, on the trailer's timeline. */
export const SOUND = {
  /** BGMs by section, each from its start, crossfaded over xfade s; the last fades out from fadeFrom's start. */
  bgm: [
    { bgm: "bgm_gacha_home_0001", from: "title", to: "top" },
    { bgm: "bgm_gacha_start_0001", from: "pull", to: "pull" },
    { bgm: "bgm_gacha_result_0001", from: "result", to: "result" },
    { bgm: "bgm_gacha_home_0001", from: "exchange", to: "end" },
  ],
  xfade: 0.8,
  fadeFrom: "end",
  /** The LR's start and get voices (voice/<series>_1, _2) where the pull take played them, cut at the section's end. */
  lr: { clip: "g03_pull_phone", series: 1022702, until: "pull", duck: 0.2 },
  /** The card page's ガチャ 2 (voice/<series>_2), its first sentence, from the click (the take's mark) on. */
  cardVoice: { clip: "g09_card_desk", mark: "voice", lag: 0.1, series: 1021501, n: 2, duck: 0.7 },
};

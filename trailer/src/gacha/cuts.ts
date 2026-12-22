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

// The pull take (g03_pull_phone, 2026-12-22; its events.json and input.json): the pack swiped open at 68.43 s, the LR's
// card back at 114.3, its start voice at 116.87, the cut-in until the get movie's intro plays at 121.87 (the voice's
// end), the get voice at 126.92 (5 s into Start), the intro ending and its loop starting at 138.66.
const LR_IN = 121.87;
const LR_LOOP = 138.66;

export const CUTS = {
  title: [] as Cut[],
  top: [
    // four banners via the 前のガチャ arrow, each on its movie's last shot: the take seeks each movie to 2.6 s before its
    // end (marks end0-end4) and the cut shows 0.4-1.4 s after (the last ~0.6 s of these movies fade to white); the
    // third, 2026 謹賀新年, is a still
    { clip: "g01_top_desk", from: 0.3, at: 0, until: 2, keys: [{ b: 0, x: 960, y: 540, s: 1 }, { b: 1.6, x: 980, y: 520, s: 1.08 }] },
    { clip: "g01_top_desk", from: 4.1, at: 2, until: 4, keys: [{ b: 2, x: COL, y: 540, s: 1.25 }] },
    { clip: "g01_top_desk", from: 7.87, at: 4, until: 6, keys: [{ b: 4, x: 1100, y: 500, s: 1.25 }] },
    { clip: "g01_top_desk", from: 17.36, at: 6, until: 8, keys: [{ b: 6, x: COL, y: 560, s: 1.25 }] },
    // the same screen on a phone: its first banner held 2 s, one slow swipe (0.9 s, 2.49-3.40), the next banner settling
    { clip: "g02_top_phone", from: 0.4, at: 8, until: 17, phone: { x: 1330, height: 980, tilt: 2 } },
    // search: 検索, a member's name typed (夕霧綴理), the list narrowing to her 87 banners, held
    { clip: "g01_top_desk", from: 20.63, at: 17, until: 27, keys: [{ b: 17, x: 760, y: 540, s: 1.2 }, { b: 18, x: 480, y: 270, s: 2.0 }] },
  ],
  pull: [
    // 10回引く, then 引く in the confirm (a cold dev server's minute of loading after it is left out)
    { clip: "g03_pull_phone", from: 1.88, at: 0, until: 3, phone: PH },
    { clip: "g03_pull_phone", from: 4.48, at: 3, until: 5, phone: PHC },
    // the pack: TOUCH, the tear, the burst, the first card's reveal
    { clip: "g03_pull_phone", from: 66.53, at: 5, until: 8, phone: PHC },
    { clip: "g03_pull_phone", from: 67.98, at: 8, until: 12, phone: PHC },
    { clip: "g03_pull_phone", from: 72.28, at: 12, until: 18, phone: PHC },
    // three SRs, each from its flip to its plate (3 s a card)
    { clip: "g03_pull_phone", from: 78.23, at: 18, until: 24, phone: PHC },
    { clip: "g03_pull_phone", from: 92.08, at: 24, until: 30, phone: PHC },
    { clip: "g03_pull_phone", from: 105.71, at: 30, until: 36, phone: PHC },
    // the LR: its card, the unit's cut-in with the start voice, its get movie until her get voice's first line ends
    // (the voice's pause at 4.63 s, take 131.55; the user's mark, 2026-12-21: the close-up looking up, hair blowing)
    {
      clip: "g03_pull_phone", from: 114.24, at: 36, until: 72, phone: PHC,
      movies: [{ src: "movies/1022702_in.mp4", start: LR_IN, end: LR_LOOP }, { src: "movies/1022702_loop.mp4", start: LR_LOOP, loop: true }],
    },
  ],
  // from here on each screen is held a beat after it acts (the user, 2026-12-21: "stay longer on each point")
  result: [
    // the ten cards coming in and held, then 次へ: the cards off and the gifts in
    { clip: "g03_pull_phone", from: 143.43, at: 0, until: 8, phone: PH },
    { clip: "g03_pull_phone", from: 149.54, at: 8, until: 14, phone: PHC },
  ],
  exchange: [
    // the list of cards the points buy, the confirm, the card coming out, its movie with the plate
    { clip: "g04_exchange_desk", from: 2.99, at: 0, until: 5, keys: [{ b: 0, x: COL, y: 560, s: 1.2 }, { b: 2.2, x: COL, y: 500, s: 1.55 }] },
    { clip: "g04_exchange_desk", from: 9.59, at: 5, until: 9, keys: [{ b: 5, x: COL, y: 560, s: 1.5 }] },
    { clip: "g04_exchange_desk", from: 14.06, at: 9, until: 12, keys: [{ b: 9, x: 960, y: 540, s: 1.1 }] },
    { clip: "g04_exchange_desk", from: 23.58, at: 12, until: 18, keys: [{ b: 12, x: 960, y: 540, s: 1.15 }] },
  ],
  prizes: [
    // pull-count prizes: the list, then one claimed
    { clip: "g05_prize_desk", from: 0.34, at: 0, until: 6, keys: [{ b: 0, x: COL, y: 540, s: 1.45 }] },
    { clip: "g05_prize_desk", from: 4.85, at: 6, until: 12, keys: [{ b: 6, x: COL, y: 500, s: 1.6 }] },
  ],
  tickets: [
    // the tickets: 受け取る claims one (its count goes 0 -> 1), 選択 lists its cards, the confirm, the cut-in
    { clip: "g06_ticket_desk", from: 7.83, at: 0, until: 6, keys: [{ b: 0, x: COL, y: 400, s: 1.7 }] },
    { clip: "g06_ticket_desk", from: 11.88, at: 6, until: 10, keys: [{ b: 6, x: COL, y: 540, s: 1.3 }] },
    { clip: "g06_ticket_desk", from: 15.9, at: 10, until: 14, keys: [{ b: 10, x: COL, y: 560, s: 1.5 }] },
    { clip: "g06_ticket_desk", from: 23.98, at: 14, until: 17, keys: [{ b: 14, x: 960, y: 540, s: 1.1 }] },
  ],
  petal: [
    // the menu, the petal coin exchange, a card's confirm with MAX (1 -> 82), the list after
    { clip: "g07_menu_petal_desk", from: 2.84, at: 0, until: 5, keys: [{ b: 0, x: COL, y: 640, s: 1.55 }] },
    { clip: "g07_menu_petal_desk", from: 11.35, at: 5, until: 8, keys: [{ b: 5, x: COL, y: 560, s: 1.3 }] },
    { clip: "g07_menu_petal_desk", from: 18.53, at: 8, until: 13, keys: [{ b: 8, x: COL, y: 600, s: 1.75 }] },
    { clip: "g07_menu_petal_desk", from: 22.1, at: 13, until: 16, keys: [{ b: 13, x: COL, y: 560, s: 1.3 }] },
  ],
  cards: [
    // the list, 絞り込み, LR picked, OK: the list narrows to the 9 LR cards (the count reads 9枚), held
    { clip: "g08_cards_desk", from: 0.94, at: 0, until: 15, keys: [{ b: 0, x: 960, y: 560, s: 1.2 }, { b: 2, x: 960, y: 570, s: 1.45 }, { b: 10.4, x: 700, y: 450, s: 1.25 }] },
  ],
  card: [
    // the card page (card/1021501.html): trained, then untrained art
    { clip: "g09_card_desk", from: 1.65, at: 0, until: 4, keys: [{ b: 0, x: 722, y: 300, s: 1.9 }] },
    { clip: "g09_card_desk", from: 4.85, at: 4, until: 7, keys: [{ b: 4, x: 722, y: 300, s: 1.9 }] },
    // on a phone: its home movie
    { clip: "g10_card_phone", from: 1.3, at: 7, until: 12, phone: { x: 1360, height: 980, tilt: -2 } },
    // full screen, turned round
    { clip: "g09_card_desk", from: 23.29, at: 12, until: 15, punch: false },
    { clip: "g09_card_desk", from: 26.38, at: 15, until: 18, punch: false },
    // the level slider, then ガチャ 2 clicked (its voice: SOUND.cardVoice) and the skills
    { clip: "g09_card_desk", from: 31.77, at: 18, until: 22, keys: [{ b: 18, x: 1300, y: 360, s: 2.0 }] },
    { clip: "g09_card_desk", from: 34.58, at: 22, until: 26, keys: [{ b: 22, x: 1060, y: 720, s: 1.6 }] },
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
  /**
   * The LR's start and get voices (voice/<series>_1, _2) where the pull take played them; the get voice faded out on its
   * first line's end: the first pause over `pause` s after `minSpeech` s of it (its first pause, at 2.1 s, follows a
   * short opening phrase; the line the user marked ends at 4.63 s, 1.7 s of silence after it).
   */
  lr: { clip: "g03_pull_phone", series: 1022702, until: "pull", duck: 0.2, getLine: { minSpeech: 3, pause: 0.35 } },
  /** The card page's ガチャ 2 (voice/<series>_2), its first sentence, from the click (the take's mark) on. */
  cardVoice: { clip: "g09_card_desk", mark: "voice", lag: 0.1, series: 1021501, n: 2, duck: 0.7 },
};

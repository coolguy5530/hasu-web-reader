// Every stretch of a take the gacha trailer shows, section by section: the sections (sections/*.tsx) draw them and
// capture/gacha-sound.mjs lays each one's recorded sound under it, so picture and sound come from the same table.
// Plain data, no imports with values: the sound script bundles this file on its own.
//
// at / until: local beats in the section. from: seconds into the take's clip (clips/<clip>.mp4, from encode.mjs).
// keys: the virtual camera (Clip.tsx; x, y in the take's pixels: 1920 x 1080 for desk takes, 860 x 1864 for phone ones).
// phone: shown in a phone's frame (PhoneClip.tsx). vol: its sound's level in the sound version (0 = silent, default 1).
import type { CamKey } from "../components/Clip";

export type Cut = {
  clip: string;
  from: number;
  at: number;
  until: number;
  keys?: CamKey[];
  phone?: { x?: number; height?: number; tilt?: number; enter?: boolean };
  punch?: boolean;
  vol?: number;
};

// the game column of a desk take (the page centres the game's 9:16 screen: x 476-1248)
const COL = 862;
// the pull's phone, right of centre (PHC: a cut inside it, so no slide-up)
const PH = { x: 1400, height: 980, tilt: 2 };
const PHC = { ...PH, enter: false };

export const CUTS = {
  title: [] as Cut[],
  top: [
    // five banners' own top movies, one a beat pair, via the 前のガチャ arrow
    { clip: "g01_top_desk", from: 0.3, at: 0, until: 2, keys: [{ b: 0, x: 960, y: 540, s: 1 }, { b: 1.6, x: 980, y: 520, s: 1.08 }] },
    { clip: "g01_top_desk", from: 4.4, at: 2, until: 4, keys: [{ b: 2, x: COL, y: 540, s: 1.25 }] },
    { clip: "g01_top_desk", from: 7.6, at: 4, until: 6, keys: [{ b: 4, x: 1100, y: 500, s: 1.25 }] },
    { clip: "g01_top_desk", from: 11.3, at: 6, until: 8, keys: [{ b: 6, x: COL, y: 560, s: 1.25 }] },
    { clip: "g01_top_desk", from: 15.9, at: 8, until: 10, keys: [{ b: 8, x: 1100, y: 520, s: 1.25 }] },
    // the same screen on a phone, swiped
    { clip: "g02_top_phone", from: 2.9, at: 10, until: 16, phone: { x: 1330, height: 980, tilt: 2 } },
    // search & filters
    { clip: "g01_top_desk", from: 23.4, at: 16, until: 20, keys: [{ b: 16, x: 960, y: 540, s: 1.15 }, { b: 17.6, x: 960, y: 520, s: 1.45 }] },
  ],
  pull: [
    // 10回引く, then 引く in the confirm (a cold dev server's minute of loading after it is left out)
    { clip: "g03_pull_phone", from: 1.9, at: 0, until: 3, phone: PH },
    { clip: "g03_pull_phone", from: 4.5, at: 3, until: 5, phone: PHC },
    // the pack: TOUCH, the tear, the burst, the first card
    { clip: "g03_pull_phone", from: 66.3, at: 5, until: 8, phone: PHC },
    { clip: "g03_pull_phone", from: 67.9, at: 8, until: 12, phone: PHC },
    { clip: "g03_pull_phone", from: 71.6, at: 12, until: 16, phone: PHC },
    // two SRs
    { clip: "g03_pull_phone", from: 76.6, at: 16, until: 18, phone: PHC },
    { clip: "g03_pull_phone", from: 96.4, at: 18, until: 20, phone: PHC },
    // the LR: its card, the unit's cut-in, its movie
    { clip: "g03_pull_phone", from: 101.8, at: 20, until: 22, phone: PHC },
    { clip: "g03_pull_phone", from: 104.6, at: 22, until: 24, phone: PHC },
    { clip: "g03_pull_phone", from: 112.4, at: 24, until: 34, phone: PHC },
  ],
  result: [
    { clip: "g03_pull_phone", from: 176.7, at: 0, until: 4, phone: PH },
    { clip: "g03_pull_phone", from: 182.4, at: 4, until: 8, phone: PHC },
  ],
  exchange: [
    { clip: "g04_exchange_desk", from: 2.9, at: 0, until: 4, keys: [{ b: 0, x: COL, y: 560, s: 1.2 }, { b: 2.4, x: COL, y: 500, s: 1.55 }] },
    { clip: "g04_exchange_desk", from: 9.5, at: 4, until: 6, keys: [{ b: 4, x: COL, y: 560, s: 1.5 }] },
    { clip: "g04_exchange_desk", from: 21.0, at: 6, until: 9, keys: [{ b: 6, x: 960, y: 540, s: 1.15 }] },
    // pull-count prizes: the list, then one claimed
    { clip: "g05_prize_desk", from: 1.5, at: 9, until: 12, keys: [{ b: 9, x: COL, y: 540, s: 1.45 }] },
    { clip: "g05_prize_desk", from: 5.5, at: 12, until: 14, keys: [{ b: 12, x: COL, y: 500, s: 1.6 }] },
  ],
  tickets: [
    { clip: "g06_ticket_desk", from: 7.4, at: 0, until: 4, keys: [{ b: 0, x: COL, y: 400, s: 1.7 }] },
    { clip: "g06_ticket_desk", from: 11.4, at: 4, until: 7, keys: [{ b: 4, x: COL, y: 540, s: 1.3 }] },
    { clip: "g06_ticket_desk", from: 15.5, at: 7, until: 9, keys: [{ b: 7, x: COL, y: 560, s: 1.5 }] },
    { clip: "g06_ticket_desk", from: 25.0, at: 9, until: 12, keys: [{ b: 9, x: 960, y: 540, s: 1.1 }] },
  ],
  petal: [
    { clip: "g07_menu_petal_desk", from: 3.0, at: 0, until: 3, keys: [{ b: 0, x: COL, y: 640, s: 1.55 }] },
    { clip: "g07_menu_petal_desk", from: 11.0, at: 3, until: 5, keys: [{ b: 3, x: COL, y: 560, s: 1.3 }] },
    { clip: "g07_menu_petal_desk", from: 17.3, at: 5, until: 10, keys: [{ b: 5, x: COL, y: 600, s: 1.75 }] },
  ],
  cards: [
    { clip: "g08_cards_desk", from: 0.4, at: 0, until: 4, keys: [{ b: 0, x: 960, y: 620, s: 1.25 }, { b: 3.6, x: 960, y: 640, s: 1.4 }] },
    { clip: "g08_cards_desk", from: 6.3, at: 4, until: 7, keys: [{ b: 4, x: 960, y: 540, s: 1.6 }] },
    { clip: "g08_cards_desk", from: 10.4, at: 7, until: 10, keys: [{ b: 7, x: 960, y: 600, s: 1.3 }] },
  ],
  card: [
    // the card page (card/1021501.html): trained, then untrained art
    { clip: "g09_card_desk", from: 1.6, at: 0, until: 2, keys: [{ b: 0, x: 722, y: 300, s: 1.9 }] },
    { clip: "g09_card_desk", from: 4.9, at: 2, until: 4, keys: [{ b: 2, x: 722, y: 300, s: 1.9 }] },
    // on a phone: its home movie
    { clip: "g10_card_phone", from: 1.3, at: 4, until: 8, phone: { x: 1360, height: 980, tilt: -2 }, vol: 0 },
    // full screen, turned round
    { clip: "g09_card_desk", from: 22.8, at: 8, until: 10, punch: false },
    { clip: "g09_card_desk", from: 25.8, at: 10, until: 12, punch: false },
    // the level slider, then a voice and the skills
    { clip: "g09_card_desk", from: 30.9, at: 12, until: 15, keys: [{ b: 12, x: 1300, y: 360, s: 2.0 }] },
    { clip: "g09_card_desk", from: 33.6, at: 15, until: 18, keys: [{ b: 15, x: 1060, y: 720, s: 1.6 }] },
  ],
  share: [] as Cut[],
  end: [] as Cut[],
};

export type CutSection = keyof typeof CUTS;

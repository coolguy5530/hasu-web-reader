import { dataUrl } from "../remoteAssets";
import type { LimitedType } from "./catalog";
import { urGetMovie } from "./movieVariant";

/**
 * Every card series (public/data/cards.json, scripts/build_gacha_catalog.py), for the card viewer (cards.html) and the
 * hover preview: its art before and after training (image_card_full), its home movies (picture_ur_home: the art
 * animated, a 4 s loop) and the banners it was on.
 */

import type { Lang } from "./strings";

export interface CardEntry {
  name: string;
  /** English card title (when different from `name`) */
  en?: string;
  m: number[];
  r: string;
  /** rarity frame, `<rarity>_<style>` */
  f: string;
  lt: LimitedType | null;
  /** card ids with full art: [before training, after] (one where the series has a single art) */
  art: number[];
  /** each limit break's 解放Pt. cost, in order (cardlimitbreakmaterials; limitBreak.ts) */
  lbc?: number[];
  /** has a UR get movie (picture_ur_get_<series>_in / _loop) */
  movie?: 1;
  /** StyleMovies.OverrideBgm for the acquisition movie, when different from the standard cue */
  getBgm?: number;
  /** StyleMovies.OverrideBgm for the training movie, when it has one (DR cards, and the 11 URs whose dump rows set a getBgm) */
  trainBgm?: number;
  /** card ids with a home movie (picture_ur_home), before and after training */
  home?: number[];
  /** banners that featured it (PickUpCardSeriesId) */
  fb?: number[];
  /** banners whose pool had it */
  pool?: number[];
  // what the list filters and sorts on (scripts/card_details.py), as the game's card list (FilterList*, CardSortModel):
  /** style (1 Performer, 2 Moodmaker, 3 Cheerleader, 4 Trickstar) and mood (1 Happy, 2 Neutral, 3 Mellow) */
  st: number;
  mo: number;
  /** スマイル, ピュア, クール, メンタル at the top of the last training stage */
  x: number[];
  /** its School Idol Stage skill's icon at the last stage (icon_skill_<id>), for CardView's corner */
  sk?: number;
  /** AP of its School Idol Stage skill and its rhythm-game skill, at the last stage */
  ap?: number;
  rap?: number;
  /** its skill names, both modes, for the search */
  sn: string[];
  /** English skill names (excluding ones identical to `sn`), for search */
  sne?: string[];
  /** first in a gacha (YYYY-MM-DD) */
  d?: string;
  /** given out as a GP PRIZE exchange, for a select ticket */
  gp?: 1;
  tk?: 1;
}

export interface CardsFile {
  members: Record<string, string>;
  /** each member's own colour (CharactersRecord), which the game frames her face in (CharaIcon) */
  colors?: Record<string, string>;
  cards: Record<string, CardEntry>;
}

let cardsPromise: Promise<CardsFile> | null = null;
export function loadCards(): Promise<CardsFile> {
  if (!cardsPromise) {
    cardsPromise = fetch(dataUrl("cards.json")).then((r) => {
      if (!r.ok) throw new Error(`cards.json: HTTP ${r.status}`);
      return r.json() as Promise<CardsFile>;
    });
    cardsPromise.catch(() => {
      cardsPromise = null;
    });
  }
  return cardsPromise;
}

export const fullArt = (cardId: number) => `/assets/gacha/card-full/${cardId}.webp`;
export const homeMovie = (cardId: number) => `/assets/gacha/ur-home/${cardId}.mp4`;
/** a UR card's get movie, in the copy this visitor gets (movieVariant.ts) */
export const getMovie = (series: number, part: "in" | "loop") => urGetMovie(series, part);
export const thumb = (series: number | string) => `/assets/gacha/card/${series}.webp`;
/** the same art after training (the series' last card), as the game's card list shows a card at its training stage */
export const thumbTrained = (series: number | string) => `/assets/gacha/card/${series}_after.webp`;
/** what a list shows of a card: its art after training, or its one art where training doesn't change it */
export const listThumb = (series: number | string, card: { art: number[] }) => (card.art.length > 1 ? thumbTrained(series) : thumb(series));
export const frameOf = (card: { f: string }) => `/assets/gacha/frame/${card.f}.webp`;

/** The home movie that goes with an art (the before art's own id, or the after art's `…1`). */
export function homeFor(card: CardEntry, after: boolean): number | null {
  if (!card.home?.length) return null;
  return after ? (card.home[card.home.length - 1] ?? null) : card.home[0];
}

export const cardTitle = (card: { name: string; en?: string }, lang: Lang) => (lang === "en" && card.en ? card.en : card.name);

export const RARITY_ORDER = ["LR", "BR", "mBR", "UR", "mUR", "DR", "SR", "mSR", "R", "mR"];
export const RARITY_TEXT: Record<string, string> = {
  UR: "text-amber-300", BR: "text-pink-300", LR: "text-fuchsia-300", mUR: "text-amber-300", DR: "text-emerald-300", SR: "text-sky-300", mSR: "text-sky-300",
};

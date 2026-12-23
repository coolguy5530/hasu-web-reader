import type { GachaBanner } from "./catalog";
import { isMobilePhone, loadDataSaverAnswer, meteredConnection } from "../live/dataSaver";
import { slowLink } from "../engine/slowLink";

/**
 * Which copy of the gacha's movies a visitor gets (docs/gacha.md "Movies"): the banners' top movies and the UR get
 * movies come in two, 720 px wide at CRF 30 (`top-movie/`, `ur-get/`) and 540 px at CRF 34 (`top-movie-sm/`, `ur-get-sm/`,
 * about half the size), the small one for phones on mobile data, the user's call (2026-12-20). In order:
 *  - the live viewer's data-saver answer, where the visitor gave one (live/dataSaver.ts): "1" small, "0" large;
 *  - mobile data or the browser's data saver where the browser says (meteredConnection): small; Wi-Fi / Ethernet: large;
 *  - where it can't tell (Safari never says): a phone (isMobilePhone) gets the small one;
 *  - and any device whose downloads came under 16 Mbps (engine/slowLink, the story reader's measure) gets it too.
 * Decided once per browser tab and kept (sessionStorage), so the gacha page, the card pages and a pull's prefetch
 * (anim/assets.ts loadPull, by the same URL it plays) ask for the same copy and the HTTP cache serves it.
 */
const KEY = "gacha:small-movies";
let small: boolean | null = null;

function decide(): boolean {
  const answer = loadDataSaverAnswer();
  if (answer) return answer === "1";
  const metered = meteredConnection();
  if (metered === true) return true;
  // measured slow; not measured (every file from the cache) falls through to the rules below
  if (slowLink(false)) return true;
  return metered === null && isMobilePhone();
}

export function smallMovies(): boolean {
  if (small === null) {
    try {
      const kept = sessionStorage.getItem(KEY);
      small = kept === null ? decide() : kept === "1";
      sessionStorage.setItem(KEY, small ? "1" : "0");
    } catch {
      small = decide(); // storage blocked: decided for this page alone
    }
  }
  return small;
}

/** A banner's top movie (picture_gacha_top_<id>). */
export const topMovie = (id: number) => `/assets/gacha/${smallMovies() ? "top-movie-sm" : "top-movie"}/${id}.mp4`;
/** A UR (BR, LR, mUR) card's get movie (picture_ur_get_<series>_in / _loop). */
export const urGetMovie = (series: number, part: "in" | "loop") => `/assets/gacha/${smallMovies() ? "ur-get-sm" : "ur-get"}/${series}_${part}.mp4`;

/** The top screen's background (GachaTopUI.SetGachaInfoUI): BgType 0 plays picture_gacha_top_<id>, the featured cards'
 * art in turn; 1 shows image_gacha_top_<id>. A select ticket's entry the same with picture_selectticket_top_<id:D7>
 * (in top-movie/ too: no ticket id is a gacha id) or image_selectticket_top_<id:D7>. */
export const topMedia = (b: GachaBanner) =>
  b.bg === 0
    ? { kind: "movie" as const, url: topMovie(b.id) }
    : { kind: "still" as const, url: `/assets/gacha/${b.select ? "ticket/top" : "top"}/${b.id}.webp` };

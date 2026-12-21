import { isMobilePhone, meteredConnection } from "../live/dataSaver";
import { linkBytesPerSec } from "../linkSpeed";

/**
 * Which copy of the gacha's movies a visitor gets (docs/gacha.md "Movies"): the banners' top movies and the UR get
 * movies come in two, 720 px wide at CRF 30 (`top-movie/`, `ur-get/`) and 540 px at CRF 34 (`top-movie-sm/`, `ur-get-sm/`,
 * about 44 % of the size), the small one for phones on mobile data, the user's call (2026-12-20). Mobile data can't be
 * read on an iPhone (Safari has no navigator.connection), so: a phone (isMobilePhone), mobile data or the browser's data
 * saver where it can be read (meteredConnection), or a link measured under 2 MB/s (16 Mbps, the story reader's slow
 * link, linkBytesPerSec) gets the small copy; a computer or tablet on a fast or unmeasured link gets the large one.
 * Decided once, at the first movie the page asks for (by then the page's own scripts have come, so the link is
 * measured), and kept for the page's life: a pull's movies are fetched ahead (anim/assets.ts loadPull) by the same URL
 * they're played by, and a movie shouldn't change copies (and caches) between views.
 */
const SLOW_LINK_BYTES_PER_SEC = 2e6;
let small: boolean | null = null;

export function smallMovies(): boolean {
  if (small === null) {
    const speed = linkBytesPerSec();
    small = isMobilePhone() || meteredConnection() === true || (speed !== null && speed < SLOW_LINK_BYTES_PER_SEC);
  }
  return small;
}

/** A banner's top movie (picture_gacha_top_<id>). */
export const topMovie = (id: number) => `/assets/gacha/${smallMovies() ? "top-movie-sm" : "top-movie"}/${id}.mp4`;
/** A UR (BR, LR, mUR) card's get movie (picture_ur_get_<series>_in / _loop). */
export const urGetMovie = (series: number, part: "in" | "loop") => `/assets/gacha/${smallMovies() ? "ur-get-sm" : "ur-get"}/${series}_${part}.mp4`;

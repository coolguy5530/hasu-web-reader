import { assetUrl } from "../../remoteAssets";
import { cardArt, cardFrame, type GachaCard, type GachaIndex } from "../catalog";
import { skillIcon } from "../cardDetail";
import { apSheet, GIFT_SHEET } from "../sheets";
import { fullArt } from "../cards";
import { fetchWithProgress } from "../../engine/download";
import { bgmPath, gachaSound, loadSoundJson } from "../sound";
import { loadFailed } from "../telemetry";
import { loadResultAnim } from "../resultAnim";
import type { PulledCard } from "../state";
import type { ParticlesJson } from "./scene";
import type { SceneJson } from "./timeline";
import { urGetMovie } from "../movieVariant";

/**
 * What the pull animation loads, and when (#156, docs/gacha.md "Loading"), after Project SEKAI's and Link! Like!'s
 * clients: neither downloads in the middle of a pull. The shared files (the scene, its particles, the run-time sprites'
 * sizes, the sound list and the animation's own code) load in the background while you browse; the banner's pack when
 * its confirm opens (CreateAssetBundleList / InitializeGachaAnimation's preload); every pulled card's files (its art,
 * info plate, cut-in background and unit logo, a UR's get movies, the SEs and voices) right after the roll, all of it
 * before the pull starts (loadPull). Only loadPull needs three.js's texture cache (scene.ts), and the animation's code
 * loads it; the page's own prefetches don't.
 */

export type Geo = Record<string, [number, number, number, number, number]>;

let scenePromise: Promise<SceneJson> | null = null;
export function loadScene(): Promise<SceneJson> {
  if (!scenePromise) {
    scenePromise = fetch(assetUrl("/assets/gacha/anim/scene.json")).then((r) => {
      if (!r.ok) throw new Error(`scene.json: HTTP ${r.status}`);
      return r.json();
    });
    scenePromise.catch(() => (scenePromise = null));
  }
  return scenePromise;
}

let particlesPromise: Promise<ParticlesJson | null> | null = null;
export function loadParticles(): Promise<ParticlesJson | null> {
  particlesPromise ??= fetch(assetUrl("/assets/gacha/anim/particles.json")).then((r) => (r.ok ? r.json() : null), () => null);
  return particlesPromise;
}

/** the run-time sprites' sizes, pivots and pixels per unit (export_gacha_art.py: anim-art/anim-art.json) */
let artGeoPromise: Promise<Geo> | null = null;
export function loadArtGeo(): Promise<Geo> {
  artGeoPromise ??= fetch(assetUrl("/assets/gacha/anim-art/anim-art.json")).then((r) => (r.ok ? r.json() : {}), () => ({}));
  return artGeoPromise;
}

/** a banner's pack sprites (pack/<id>/pack.json) */
const packGeo = new Map<number, Promise<Geo | null>>();
export function loadPackGeo(bannerId: number): Promise<Geo | null> {
  let p = packGeo.get(bannerId);
  if (!p) {
    p = fetch(assetUrl(`/assets/gacha/pack/${bannerId}/pack.json`)).then((r) => (r.ok ? r.json() : null), () => null);
    packGeo.set(bannerId, p);
  }
  return p;
}

export const animArt = (name: string) => `/assets/gacha/anim-art/${name}.webp`;
/** that art's sprite: 1728 × 1120 px at 100 a unit for all but 15 gacha cards' first cards (5.1.0; the catalog's `fs`
 * gives the others' for the cards whose face the pull shows), which the crop's fit and offset are worked out from */
export const CARD_FULL = { w: 1728, h: 1120, ppu: 100 };
/** The art the crop's fit and offset are worked out from (cardFocus.ts): the card's own full-art sprite size. */
export const cardArtSize = (card: Pick<GachaCard, "fs">) => (card.fs ? { w: card.fs[0], h: card.fs[1], ppu: 100 } : CARD_FULL);
/**
 * The card's face in the pull: its first card's full art (image_card_full), which CardFullFocusView3d crops
 * (cardFocus.ts). Where the catalog has the part the card shape shows (`fb`: the R and SR cards, whose face the pull
 * shows), that part alone at the game's resolution (card-face/<card id>.webp, about the bytes of the 1280-wide whole
 * art), its pivot moved to the whole art's centre so it lands where the whole art would; else the whole art (1280 wide).
 */
export function cardFace(card: Pick<GachaCard, "c" | "fb" | "fs">): { url: string; w: number; h: number; pivot: [number, number]; ppu: number } {
  if (!card.fb) return { url: fullArt(card.c), ...cardArtSize(card), pivot: [0.5, 0.5] };
  const [x0, y0, x1, y1] = card.fb;
  const { w: W, h: H } = cardArtSize(card);
  const w = x1 - x0;
  const h = y1 - y0;
  // (Unity's pivot: from the bottom left; the box: from the top left)
  return { url: `/assets/gacha/card-face/${card.c}.webp`, w, h, pivot: [(W / 2 - x0) / w, (y1 - H / 2) / h], ppu: 100 };
}
export const effectBgName = (ebg: number) => `image_gacha_effect_bg_${String(ebg).padStart(5, "0")}`;
export const cardInfoName = (chara: number, frame: string) => `image_gacha_cardinfo_${chara}_${frame.slice(0, 2)}`;
/** in the copy this visitor gets (movieVariant.ts) */
export const urMovie = (series: number, part: "in" | "loop") => urGetMovie(series, part);

const warmed = new Set<string>();
/** Fetch images into the browser's cache (the texture loader and <img> then find them there). */
function warmImages(paths: string[]): void {
  for (const p of paths) {
    if (warmed.has(p)) continue;
    warmed.add(p);
    const img = new Image();
    img.decoding = "async";
    img.src = assetUrl(p);
  }
}

/** The shared files, in the background (after the page has settled). */
export function prefetchAnimation(): void {
  const go = () => {
    void import("./GachaAnimation");
    void loadScene().catch(() => {});
    void loadParticles();
    void loadArtGeo();
    void loadSoundJson();
    void loadResultAnim();
    // the BGMs, so the music comes with the screen instead of after it (sound.ts shows a bar while one is still loading)
    if (gachaSound.on) gachaSound.preload(["bgm_gacha_home_0001", "bgm_gacha_start_0001", "bgm_gacha_result_0001"].map(bgmPath));
    warmImages([animArt("image_gacha_card_back"), "/assets/gacha/ui/ui_gacha_btn_skip.webp"]);
  };
  const idle = (window as unknown as { requestIdleCallback?: (fn: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (idle) idle(go, { timeout: 4000 });
  else setTimeout(go, 1500);
}

/** The banner's pack (its confirm is open). */
export function prefetchPack(bannerId: number): void {
  void loadPackGeo(bannerId).then((geo) => geo && warmImages(Object.keys(geo).map((k) => `/assets/gacha/pack/${bannerId}/${k}.webp`)));
}

/** The UR movies of the pull on screen, downloaded whole and played from memory (blob URLs), by bucket path. */
const movies = new Map<string, string>();

/** A pulled card's movie: its blob URL once loadPull has it, else its address. */
export function movieSrc(path: string): string {
  return movies.get(path) ?? assetUrl(path);
}

/**
 * Everything a pull plays, before it starts, as Link! Like! does: the game downloads the result cards' files right
 * after the purchase, before the animation (and its InitializeGachaAnimation preloads the rest). Every pulled card's
 * face, info plate, and for a UR / LR its cut-in background, unit logo and get movie (intro and loop, whole, kept as
 * blob URLs so they can't stall), plus the SEs, the cards' voices and the start BGM when the sound is on. `onProgress`
 * reports the share arrived (each file counted as its fraction downloaded, where that's known).
 */
/** the result screen's own sprites (GameResult.tsx) */
const RESULT_UI = [
  "ui_gacha_result_bg_image", "ui_gacha_result_card_base", "ui_common_new_batch", "ui_gacha_limitbreak_icon", "ui_common_obi_white_h40",
  "ui_itemlist_base_blue", "ui_gacha_result10_continue_change_box", "ui_gacha_result_10_continue_arrow", "ui_common_btn_390x120_positive",
  "ui_common_btn_negative",
];

export async function loadPull(cards: PulledCard[], index: GachaIndex, onProgress: (fraction: number) => void, audio: string[]): Promise<void> {
  // three.js's texture cache: the animation's chunk, already loaded when a pull starts (a static import would put
  // three.js in the page's own chunk, which imports this module for its prefetches)
  const { preloadTexture } = await import("./scene");
  const parts = new Map<string, number>();
  const report = () => onProgress([...parts.values()].reduce((a, b) => a + b, 0) / Math.max(1, parts.size));
  const track = (key: string, p: Promise<unknown>) => {
    parts.set(key, 0);
    return p.then(
      () => {
        parts.set(key, 1);
        report();
      },
      () => {
        parts.set(key, 1);
        report();
      },
    );
  };
  const jobs: Promise<unknown>[] = [track("result-anim", loadResultAnim())];
  const images = new Set<string>();
  const textures = new Set<string>();
  for (const c of new Set(cards.map((x) => x.series))) {
    const card = index.cards[c];
    if (!card) continue;
    images.add(animArt(cardInfoName(card.ch, card.f)));
    // the face only for a card that turns it up: one that plays its get movie never does (GachaAnimation setupCard)
    if (card.ebg === undefined) {
      textures.add(cardFace(card).url);
      continue;
    }
    if (card.ebg) textures.add(animArt(effectBgName(card.ebg)));
    if (card.unit) textures.add(animArt(`image_gacha_unit_logo_${card.unit}`));
    for (const part of ["in", "loop"] as const) {
      const path = urMovie(c, part);
      if (movies.has(path)) continue;
      parts.set(path, 0);
      jobs.push(
        fetchWithProgress(assetUrl(path), (loaded, total) => {
          parts.set(path, total ? loaded / total : 0);
          report();
        })
          .then((buf) => {
            if (buf) movies.set(path, URL.createObjectURL(new Blob([buf], { type: "video/mp4" })));
            else loadFailed(path);
          })
          .catch(() => loadFailed(path))
          .finally(() => {
            parts.set(path, 1);
            report();
          }),
      );
    }
  }
  // and the result screen's (GameResult), so it shows at once when the last card is done, as Link! Like! has the
  // result's files before the animation: each card's portrait art, frame and CardView corner (skill icon, AP digits),
  // its gift's icon, frame and rank badge, and the screen's own sprites
  for (const c of cards) {
    const card = index.cards[c.series];
    if (card) {
      images.add(cardArt(c.series)).add(cardFrame(card));
      if (card.sk !== undefined) images.add(skillIcon(card.sk));
      if (card.md && card.ap !== undefined) images.add(apSheet(card.md));
    }
    const [, , rank, id, rarity] = c.item ?? [];
    if (id) images.add(`/assets/gacha/item/${id}.webp`);
    if (rarity || (rank && rank <= 6)) images.add(GIFT_SHEET);
  }
  for (const n of RESULT_UI) images.add(`/assets/gacha/ui/${n}.webp`);
  for (const t of textures) jobs.push(track(t, preloadTexture(t)));
  for (const i of images) jobs.push(track(i, new Promise((resolve) => {
    const img = new Image();
    img.onload = img.onerror = () => resolve(undefined);
    img.src = assetUrl(i);
  })));
  if (audio.length) {
    for (const a of audio) parts.set(a, 0);
    jobs.push(gachaSound.preload(audio, (path, f) => {
      parts.set(path, f);
      report();
    }));
  }
  report();
  await Promise.all(jobs);
}

/** Let the pull's movies go (it's over). */
export function releasePull(): void {
  for (const url of movies.values()) URL.revokeObjectURL(url);
  movies.clear();
}

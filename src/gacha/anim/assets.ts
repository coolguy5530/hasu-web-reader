import { assetUrl } from "../../remoteAssets";
import type { GachaIndex } from "../catalog";
import { bgmPath, gachaSound, loadSoundJson } from "../sound";
import type { PulledCard } from "../state";
import type { ParticlesJson } from "./scene";
import type { SceneJson } from "./timeline";

/**
 * What the pull animation loads, and when (#156, docs/gacha.md "Loading"), after Project SEKAI's and Link! Like!'s
 * clients: neither downloads in the middle of a pull. The shared files (the scene, its particles, the run-time sprites'
 * sizes, the sound list and the animation's own code) load in the background while you browse; the banner's pack when
 * its confirm opens (CreateAssetBundleList / InitializeGachaAnimation's preload); every pulled card's files (its art,
 * info plate, cut-in background and unit logo, and a UR's get movie intro) right after the roll, while the pack's entry
 * plays. No module here imports three.js, so the page can warm these without the animation's code.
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
export const cardFace = (series: number) => `/assets/gacha/card/${series}.webp`;
export const effectBgName = (ebg: number) => `image_gacha_effect_bg_${String(ebg).padStart(5, "0")}`;
export const cardInfoName = (chara: number, frame: string) => `image_gacha_cardinfo_${chara}_${frame.slice(0, 2)}`;
export const urMovie = (series: number, part: "in" | "loop") => `/assets/gacha/ur-get/${series}_${part}.mp4`;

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

/** UR get movie intros, buffered ahead (a detached <video preload="auto">; the player's own element then plays from
 * the cache). Kept until the pull ends. */
const movies = new Map<string, HTMLVideoElement>();

/** Every pulled card's files, right after the roll. */
export function prefetchPull(cards: PulledCard[], index: GachaIndex): void {
  const paths: string[] = [];
  for (const c of new Set(cards.map((x) => x.series))) {
    const card = index.cards[c];
    if (!card) continue;
    paths.push(cardFace(c), animArt(cardInfoName(card.ch, card.f)));
    // a card with a movie setting (UR / LR): its cut-in's background and unit logo, and its get movie
    if (card.ebg === undefined) continue;
    if (card.ebg) paths.push(animArt(effectBgName(card.ebg)));
    if (card.unit) paths.push(animArt(`image_gacha_unit_logo_${card.unit}`));
    if (!movies.has(urMovie(c, "in"))) {
      const v = document.createElement("video");
      v.preload = "auto";
      v.muted = true;
      v.src = assetUrl(urMovie(c, "in"));
      movies.set(urMovie(c, "in"), v);
    }
  }
  warmImages(paths);
}

/** Let the buffered movies go (the pull is over). */
export function releasePull(): void {
  for (const v of movies.values()) {
    v.removeAttribute("src");
    v.load();
  }
  movies.clear();
}

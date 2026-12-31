/** The cards' own pictures (scripts/export_stage_cards.py): frames, icons and cost digits from one sheet, art one by one; the skill icons
 *  are the card pages' (gacha/icon/skill/). */
import * as THREE from "three";
import { assetUrl } from "../../../remoteAssets";
import { cardFrame, type CardDef, type StageSet } from "../../engine/data";
import type { ScreenJson } from "./data";
import type { Picture } from "./pictures";
import { Screen } from "./screen";

const base = "/assets/live/idol-stage/cards";
/** the skill icons are the card pages' (scripts/export_card_icons.py): one copy, each sprite's 320 × 320 rect as a 144 px file */
export const SKILL_ICONS = "/assets/gacha/icon/skill";
/** what those sprites measure in the game (every icon_skill_*: 320 × 320 at 100 pixels a unit), whatever the file's size */
const SKILL_ICON_RECT = 320;
const artFile = (c: CardDef) => `${base}/art/${c.id}.webp`;
const iconFile = (i: number) => `${SKILL_ICONS}/${i}.webp`;
const fullFile = (c: CardDef) => `/assets/gacha/card-full/${c.full ?? c.id}.webp`;
const stageFile = (id: number) => `${STAGE_BG}/${id}/image_quest_bg_${id}.webp`;
/** the stages' backgrounds (scripts/export_stage_background.py): each one's folder holds its flat picture too */
const STAGE_BG = "/assets/live/idol-stage/bg";

/** a card's small frame: GameDefine.CardFrameSmallAddress (0x3F1A538), and the token cards' (no member) by GetTokenCardFrameSmallAddress */
export function frameName(c: CardDef, set: Pick<StageSet, "skills" | "effects">): string {
  const kind = cardFrame(set, c);
  const n = (v: number) => String(v).padStart(2, "0");
  return c.chara
    ? kind ? `image_card_frame_small_gauge_${n(c.rarity)}_${n(kind)}_${n(c.style)}` : `image_card_frame_small_${n(c.rarity)}_${n(c.style)}`
    : kind ? `image_card_frame_small_gauge_token_${n(kind)}_${n(c.style)}` : `image_card_frame_small_token_${n(c.style)}`;
}

export class CardPictures {
  private readonly pictures = new Map<string, Picture>();
  private constructor(private readonly sprites: Map<string, Picture>, readonly digits: ScreenJson["digits"]) {}

  static async load(): Promise<CardPictures> {
    const r = await fetch(assetUrl(`${base}/cards.json`));
    if (!r.ok) throw new Error(`no card pictures: ${r.status}`);
    const json = (await r.json()) as Pick<ScreenJson, "sprites" | "digits" | "pages">;
    const pages = await Promise.all(json.pages.map(([n]) => texture(`${base}/${n}.webp`)));
    const sprites = new Map(Object.entries(json.sprites).map(([k, s]): [string, Picture] => {
      const [, w, h] = json.pages[s.pg];
      return [k, { ...s, map: pages[s.pg], size: [w, h] }];
    }));
    return new CardPictures(sprites, json.digits);
  }
  /** Fetch what these cards show, before they're needed. */
  async ready(cards: CardDef[], icons: number[]): Promise<void> {
    await Promise.all([
      ...cards.map((c) => this.fetch(artFile(c))),
      // 33 skills name an icon the game has no picture for; they show none. A SpriteRenderer sizes one by its rect.
      ...icons.map((i) => this.fetch(iconFile(i), SKILL_ICON_RECT).catch(() => {})),
    ]);
  }
  /** one load a file, however often it's asked for; one that failed isn't asked for again. `rect`: the sprite's size in the
   *  game when the file is smaller */
  private readonly loads = new Map<string, Promise<void>>();
  private fetch(url: string, rect?: number): Promise<void> {
    let load = this.loads.get(url);
    if (!load) {
      load = texture(url, true).then((map) => {
        const { width, height } = map.image as HTMLImageElement;
        this.pictures.set(url, Screen.whole(map, rect ?? width, rect ?? height));
      });
      this.loads.set(url, load);
    }
    return load;
  }
  /** the play report's: members' deck frames (frame/<name>) and cards' cut-outs (chara/<CardSeriesId>); one the game has none of stays out */
  async readyReport(names: string[]): Promise<void> {
    await Promise.all(names.map((n) => this.fetch(`${base}/${n}.webp`).catch(() => {})));
  }
  /**
   * The result's backgrounds: a card's full art (the card pages' gacha/card-full/, image_card_full: 1728 × 1120 in the game, which
   * only its shape matters to) and the stage's picture (image_quest_bg_<id>); one that doesn't come stays out.
   */
  async readyResult(card: CardDef | null, stage: number): Promise<void> {
    await Promise.all([card ? this.fetch(fullFile(card)).catch(() => {}) : null, this.fetch(stageFile(stage)).catch(() => {})]);
  }
  full(card: CardDef): Picture | null {
    return this.pictures.get(fullFile(card)) ?? null;
  }
  stageBg(stage: number): Picture | null {
    return this.pictures.get(stageFile(stage)) ?? null;
  }
  /** one of those */
  single(name: string): Picture | null {
    return this.pictures.get(`${base}/${name}.webp`) ?? null;
  }
  art(c: CardDef): Picture | null {
    return this.pictures.get(artFile(c)) ?? null;
  }
  icon(i: number): Picture | null {
    return this.pictures.get(iconFile(i)) ?? null;
  }
  section(i: number): Picture | null {
    return this.sprites.get(`icon_section_${String(i).padStart(8, "0")}`) ?? null;
  }
  frame(c: CardDef, set: StageSet): Picture {
    const name = frameName(c, set);
    const p = this.sprites.get(name);
    if (!p) throw new Error(`no card frame ${name}`);
    return p;
  }
  /** the digits a card's cost is written with (CardDatasRecord.GetCardViewSpriteAssetAddress): by its mood */
  costDigits(c: CardDef): string {
    return `spriteasset_card_view_num_card_ap_${c.mood}`;
  }
  /** what a card's gauge is drawn with, which the live's screen has */
  gauge: (name: string) => Picture = () => {
    throw new Error("no gauge pictures yet");
  };
  sprite(name: string): Picture | undefined {
    return this.sprites.get(name);
  }
}

async function texture(url: string, small = false): Promise<THREE.Texture> {
  const t = await new THREE.TextureLoader().loadAsync(assetUrl(url));
  t.colorSpace = THREE.NoColorSpace;
  // (a card's picture is drawn at a quarter of its size and less)
  t.generateMipmaps = small;
  t.minFilter = small ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  return t;
}

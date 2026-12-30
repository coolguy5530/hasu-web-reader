import { dataUrl } from "../remoteAssets";

/**
 * The gacha simulator's data (#156, docs/gacha.md): public/data/gacha_index.json and public/data/gacha/<id>.json,
 * built by scripts/build_gacha_catalog.py from the game's rates (gacha_details) and masterdata.
 */

/** A card series (cardseries id; its art is under the carddatas id `series * 10 + evolution`). */
export interface GachaCard {
  name: string;
  /** the series' first card (carddatas id): what a pull gives */
  c: number;
  /** its rarity frame, `<rarity>_<style>` (image_card_frame_small_…) */
  f: string;
  /** members (characters ids); a duo or trio card has each of them */
  m: number[];
  /** rarity as the game names it: R, SR, UR, BR, LR, mR, mSR, mUR, mBR */
  r: string;
  /** the card's limited type (CardSeriesMaster.eLimitedType), if it's a limited card */
  lt: LimitedType | null;
  /** 解放Pt. a copy you already have turns into (limitbreakmaterialrate) */
  lb: number;
  /** the 解放Pt. it needs to reach its last limit break (cardlimitbreakmaterials' CostNum, summed): what the petal coin
   * exchange sells up to */
  lbMax?: number;
  /** each limit break's 解放Pt. cost, in order (cardlimitbreakmaterials) */
  lbc?: number[];
  /** CharactersId (a duo or trio card has its group's: 1020, 1030, 1044, 1053) */
  ch: number;
  /** UR cut-in background (image_gacha_effect_bg_<ebg:D5>) */
  ebg?: number;
  /** CardView's corner: the skill icon (icon_skill_<sk:D8>), the card's mood (its AP digits' colour), the skill's AP cost */
  sk?: number;
  md?: number;
  ap?: number;
  /** its character's colour (characters.tsv), the card info's name colour */
  col?: string;
  /** ms after the get movie starts that its card info comes up (CardGetMovieSettingsRecord.CardInfoDisplayStartTimeSeconds) */
  info?: number;
  /** the unit whose logo the UR cut-in shows (image_gacha_unit_logo_<unit:D3>) */
  unit?: number;
  /** where the pull crops its full art: CardCoordinatesRecord XCoord, YCoord, Scale for the CardGetAnimation scene */
  fc?: [number, number, number];
  /** the part of its full art the pull's card shape shows, [x0, y0, x1, y1] in the art's 1728 × 1120 px (cards with no
   * get movie, whose face the pull shows): card-face/<card id>.webp, cropped to it at the game's resolution */
  fb?: [number, number, number, number];
  /** its full art's size in px where that isn't 1728 × 1120 (3 of the face cards: scripts/gacha_face_rects.json) */
  fs?: [number, number];
}

export type LimitedType = "spring" | "summer" | "autumn" | "winter" | "graduation" | "birthday" | "party" | "gp" | "collab";

export interface GachaPrice {
  /** in giftbonusgachas (gift bonus draws with each card) rather than giftlessgachas / ticketonlygachas */
  gift: boolean;
  /** SIsCa for one card */
  single?: number;
  /** [SIsCa, cards] */
  multi?: [number, number];
  /** the paid-SIsCa-only button: [SIsCa, cards] */
  paid?: [number, number];
  /** [times, LimitedPaidGachaResetType: 1 a day, 0 ever] */
  paidLimit?: [number, number];
  /** [GachaTicketId, tickets, cards] */
  ticket?: [number, number, number];
  /** each button's pop (image_gacha_pop_<id>) */
  pops?: Partial<Record<"one" | "ten" | "paid" | "ticket", number>>;
  /** LimitedPaidButtonDesignType: the paid-only button's picture (image_limited_paid_gacha_button_<n>) */
  paidButton?: number;
}

export interface GachaBanner {
  id: number;
  title: string;
  /** GachaSeriesRecord.Description */
  short: string;
  /** UTC; null where the masterdata lost the dates (1040401, 1040402) */
  start: string | null;
  /** UTC; null for the banners that never closed */
  end: string | null;
  /** what the list sorts by: `start`, or the banner before it for the two without dates */
  sort: string;
  /** school year, 103期 = April 2023 – March 2024 */
  term: number;
  /** GachaSeriesRecord.OrderId, the carousel's order */
  order: number;
  /** BgType: 0 the top screen plays a video, 1 a still */
  bg: number;
  /** the rarest rarity it gives */
  top: string;
  /** every rarity it gives, rarest first */
  rarities: string[];
  price: GachaPrice;
  kinds: ("ticket" | "paid" | "guaranteed" | "standard" | "select")[];
  limited: LimitedType[];
  /** the featured cards (PickUpCardSeriesId_1..6), in the game's order */
  featured: number[];
  /** their members */
  fm: number[];
  /** every member in the pool */
  members: number[];
  /** [GachaExchangePointId, ExchangePointNoticeNum] */
  exchange?: [number, number];
  /** the 10th card's guaranteed rarity */
  guaranteed?: string;
  /** GachaStartBgm: the pull's own BGM (6 banners), bgm_gacha_start_<id:D7> */
  startBgm?: number;
  /** IsGachaPrize: it has pull-count prizes (the detail's `prizes`; 1050318 and 1050408) */
  prize?: 1;
  /** a select ticket's entry in the list (GachaInfoData InfoType 1; ticketBanner), not a gacha: no prices or rates */
  select?: SelectTicketEntry;
}

/** A select ticket as the gacha screen lists it (build_gacha_catalog.py ticket_entries; docs/gacha.md "Select tickets"). */
export interface SelectTicketEntry {
  id: number;
  title: string;
  /** SelectTicketSeriesRecord.Description: what the 説明 button's page (a web page in the game) said */
  desc: string;
  /** UTC; null for the tickets that never closed */
  start: string;
  end: string | null;
  sort: string;
  term: number;
  order: number;
  /** BgType: 0 the top screen plays a movie (4030013), 1 a still */
  bg: number;
  top: string;
  rarities: string[];
  featured: number[];
  fm: number[];
  members: number[];
  limited: LimitedType[];
}

/** A select ticket's entry shaped as a banner, so the strip, the carousel, the filters and prev / next take it as one. */
export function ticketBanner(t: SelectTicketEntry): GachaBanner {
  return {
    id: t.id, title: t.title, short: t.desc, start: t.start, end: t.end, sort: t.sort, term: t.term, order: t.order, bg: t.bg,
    top: t.top, rarities: t.rarities, price: { gift: false }, kinds: ["select"], limited: t.limited, featured: t.featured,
    fm: t.fm, members: t.members, select: t,
  };
}

export interface GachaIndex {
  /** characters id → name as the cards write it */
  members: Record<string, string>;
  /** characters id → the member's own colour (CharactersRecord), which the game frames her face in */
  colors?: Record<string, string>;
  /** petal coins a copy you already have turns into, per rarity (petalcoinexchangerate) */
  petal: Record<string, number>;
  /** the petal coin exchange's unit prices by rarity: [lower, upper, price] by the 解放Pt. the card has had from it */
  petalRates: Record<string, [number, number, number][]>;
  cards: Record<string, GachaCard>;
  banners: GachaBanner[];
  /** the select tickets' entries in the list (InfoType 1) */
  tickets?: SelectTicketEntry[];
  /** the home screen's BGM by period, which the select-ticket exchange plays (homebgms): [start, end (UTC), day, night] */
  homeBgm?: [string, string, number, number][];
}

export interface GachaTier {
  /** the card slots of one purchase this tier draws (1–9, 10) */
  min: number;
  max: number;
  rarities: [string, number][];
  /** [card series, odds in 1/10,000,000, 1 if a rate-up card] */
  cards: [number, number, 1?][];
  /** gift bonus: [item name, quantity, odds, rank (the result's 1等–6等), item id (icon_item_<id>), item rarity (its frame)] */
  items: [string, number, number, number, number, number][];
}

export interface GachaNotice {
  mainTitle?: string;
  mainMessages?: string[];
  noteTitle?: string;
  noteMessages?: string[];
  guaranteeMessages?: string[];
  limitBreakMessages?: string[];
  giftBonusMessages?: string[];
}

/** A pull-count prize: [GachaPrizesRecord.Id, GachaPlayCount, its items as [item id, quantity, rarity, name]]. */
export type GachaPrize = [number, number, [number, number, number, string][]];

export interface GachaDetail {
  id: number;
  title: string;
  tiers: GachaTier[];
  notice: GachaNotice;
  /** exchangepointrate: the cards points buy */
  exchange: { card: number; price: number; limit?: number }[];
  /** the pull-count prizes (gachaprizes / gachaprizedatas), in OrderId order */
  prizes?: GachaPrize[];
  /** 解放Pt. the 10th card of a UR-guaranteed banner also gives (only its notice says so) */
  bonusLimitBreak?: number;
}

function loader<T>(file: string): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () => {
    if (!p) {
      p = fetch(dataUrl(file)).then((r) => {
        if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`);
        return r.json() as Promise<T>;
      });
      // a failed load isn't kept, so trying again fetches it again
      p.catch(() => {
        p = null;
      });
    }
    return p;
  };
}

export const loadGachaIndex = loader<GachaIndex>("gacha_index.json");

/** Where the game gave a select ticket out, from the reward tables that name its item (build_gacha_catalog.py
 * select_tickets): a login bonus (`n` its name), an event mission, a grade (`v`), a rhythm-game class mission (`n` the
 * class, `v` 1 clears / 2 total score / 3 high score), a chapter's points (`n`, `v`), a gacha's pull-count prize
 * (`g` the gacha, `v` the pulls) or the item exchange (`n` the item paid, `v` how many). */
export interface TicketSource {
  k: "login" | "mission" | "grade" | "class" | "chapter" | "prize" | "exchange";
  n?: string;
  v?: number;
  g?: number;
  /** the prize (GachaPrizesRecord.Id) */
  p?: number;
  day?: number;
}

/** A select ticket (SelectTicketSeriesRecord) and the cards it can be exchanged for (SelectTicketExchangeRateRecord). */
export interface SelectTicket {
  id: number;
  /** its item (ExchangeTicketId: icon_item_<id>) and the item's rarity (its icon frame) */
  item: number;
  r: number;
  name: string;
  /** card series, in the masterdata's order */
  cards: number[];
  from?: TicketSource[];
}

export interface SelectTicketFile {
  /** their cards are in gacha_index.json's card table (87 of them no gacha had) */
  tickets: SelectTicket[];
}

export const loadSelectTickets = loader<SelectTicketFile>("gacha_select_tickets.json");
/** A select ticket's icon (icon_item_<id>, export_gacha_art.py gift) and its rarity frame. */
export const itemIcon = (id: number) => `/assets/gacha/item/${id}.webp`;
export const itemFrame = (rarity: number) => `/assets/gacha/item/frame_${rarity}.webp`;

const details = new Map<number, () => Promise<GachaDetail>>();
export function loadGachaDetail(id: number): Promise<GachaDetail> {
  if (!details.has(id)) details.set(id, loader<GachaDetail>(`gacha/${id}.json`));
  return details.get(id)!();
}

/** The carousel's banner: a gacha's (image_gacha_banner_<id>) or a select ticket's (image_selectticket_banner_<id:D7>). */
export const bannerArt = (id: number, ticket?: boolean) => `/assets/gacha/${ticket ? "ticket/banner" : "banner"}/${id}.webp`;

/** The home BGM the shop plays now (GameDefine.GetHomeBGM: the homebgms row whose period holds the time, its daytime cue
 * from 06:00 to 17:59 local time, else its nighttime one; bgm_home_<id:D7>), or null outside every period. */
export function homeBgmNow(rows: GachaIndex["homeBgm"], now = new Date()): string | null {
  const t = now.getTime();
  const row = rows?.find(([start, end]) => Date.parse(start) <= t && t <= Date.parse(end));
  if (!row) return null;
  const h = now.getHours();
  return `bgm_home_${String(h >= 6 && h <= 17 ? row[2] : row[3]).padStart(7, "0")}`;
}

/** The members the site lists, in the club's order (the 101st term's Sachi only appears on one card). */
export const MEMBER_ORDER = [1021, 1022, 1023, 1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052, 1011];

/** A card's art as the game's top, pickup and exchange lists show it (image_card_middle_vertical, 512 × 704). */
export const cardArt = (series: number) => `/assets/gacha/card/${series}.webp`;

/** A card's rarity frame (image_card_frame_small_<rarity>_<style>), drawn over its art. */
export const cardFrame = (card: GachaCard) => `/assets/gacha/frame/${card.f}.webp`;

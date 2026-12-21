import type { LimitedType } from "./catalog";
import { RARITY_ORDER, type CardEntry } from "./cards";
import type { Lang } from "./strings";

/**
 * The card lists' shared parts (cards.html's CardsPage and collection.html's CollectionPage, #156): the game's card-list
 * filters (rarity, style, mood, skill AP, limited type: FilterList*) plus member, how it was given out and "pulled", its
 * sorts (CardSortModel.SortType: rarity, the four stats, AP; here also the first gacha), and their labels.
 */

export type Source = "" | "gacha" | "gp" | "ticket" | "other";
export type Sort = "" | "date" | "rarity" | "smile" | "pure" | "cool" | "mental" | "ap";
export const SORTS: Sort[] = ["", "date", "rarity", "smile", "pure", "cool", "mental", "ap"];
export const SOURCES: Source[] = ["", "gacha", "gp", "ticket", "other"];
export const RARITIES = ["UR", "BR", "LR", "DR", "SR", "R", "mUR", "mSR"];
export const APS = [0, 1, 2, 3, 4, 5, 6, 7, 8];

export interface Filters {
  q: string;
  member: number | null;
  rarity: string;
  limited: LimitedType | "";
  style: number;
  mood: number;
  /** the skill's AP; 8 is 8 and up (FilterListSkillAP.AP8Plus) */
  ap: number;
  source: Source;
  own: boolean;
  sort: Sort;
  asc: boolean;
}

export const EMPTY: Filters = { q: "", member: null, rarity: "", limited: "", style: 0, mood: 0, ap: 0, source: "", own: false, sort: "", asc: false };

export const LIST_TEXT = {
  ja: {
    title: "カード", search: "カード名・メンバー・スキル", count: (n: number) => `${n}枚`, empty: "該当するカードはありません", clear: "絞り込みを解除", loading: "読み込み中…", gacha: "ガチャ",
    filter: "絞り込み", sort: "並び替え", any: "すべて", rarity: "レアリティ", limited: "限定", style: "スタイル", mood: "ムード", ap: "スキルAP", source: "入手", own: "ガチャ", owned: "引いたカード",
    sorts: { "": "メンバー順", date: "初登場", rarity: "レアリティ", smile: "スマイル", pure: "ピュア", cool: "クール", mental: "メンタル", ap: "消費AP" } as Record<Sort, string>,
    sources: { "": "すべて", gacha: "ガチャ", gp: "GP PRIZE", ticket: "セレクトチケット", other: "その他" } as Record<Source, string>,
    cardSection: "カード", obtainSection: "入手", asc: "昇順", desc: "降順",
  },
  en: {
    title: "Cards", search: "Card, member or skill", count: (n: number) => `${n} cards`, empty: "No cards match", clear: "Clear the filter", loading: "Loading…", gacha: "Gacha",
    filter: "Filter", sort: "Sort", any: "Any", rarity: "Rarity", limited: "Limited", style: "Style", mood: "Mood", ap: "Skill AP", source: "Given out", own: "Gacha", owned: "Pulled",
    sorts: { "": "By member", date: "First out", rarity: "Rarity", smile: "Smile", pure: "Pure", cool: "Cool", mental: "Mental", ap: "AP" } as Record<Sort, string>,
    sources: { "": "Any", gacha: "Gacha", gp: "GP PRIZE", ticket: "Select ticket", other: "Other" } as Record<Source, string>,
    cardSection: "Card", obtainSection: "Given out", asc: "Ascending", desc: "Descending",
  },
};

export const sourceOf = (c: CardEntry): Source[] => {
  const s: Source[] = [];
  if (c.fb?.length || c.pool?.length) s.push("gacha");
  if (c.gp) s.push("gp");
  if (c.tk) s.push("ticket");
  return s.length ? s : ["other"];
};

export const SORT_KEY: Record<Exclude<Sort, "">, (c: CardEntry) => number> = {
  date: (c) => (c.d ? Date.parse(c.d) : -Infinity),
  rarity: (c) => -RARITY_ORDER.indexOf(c.r),
  smile: (c) => c.x?.[0] ?? 0,
  pure: (c) => c.x?.[1] ?? 0,
  cool: (c) => c.x?.[2] ?? 0,
  mental: (c) => c.x?.[3] ?? 0,
  ap: (c) => c.ap ?? -1,
};

export function sortValue(sort: Sort, c: CardEntry, lang: Lang): string {
  switch (sort) {
    case "date":
      return c.d ? (lang === "en" ? c.d : c.d.replace(/-0?/g, "/")) : "–";
    case "ap":
      return c.ap !== undefined ? `AP ${c.ap}` : "–";
    case "smile":
    case "pure":
    case "cool":
    case "mental":
      return (c.x?.[["smile", "pure", "cool", "mental"].indexOf(sort)] ?? 0).toLocaleString();
    default:
      return "";
  }
}

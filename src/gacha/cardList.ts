import { MEMBER_ORDER, type LimitedType } from "./catalog";
import { LIMITED } from "./listState";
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
export type Group = "rarity" | "member" | "none";
export const GROUPS: Group[] = ["rarity", "member", "none"];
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
  /** cards.html's sections: by rarity unless the user picks another (the user, 2026-12-23); the sort orders each one */
  group: Group;
}

export const EMPTY: Filters = { q: "", member: null, rarity: "", limited: "", style: 0, mood: 0, ap: 0, source: "", own: false, sort: "", asc: false, group: "rarity" };

/** A list's filters and sort from the address's query (`q`, `m`, `r`, `lt`, `st`, `mo`, `ap`, `src`, `own`, `sort`,
 * `dir=asc`, `group`), for cards.html and collection.html alike (collection.html keeps its own sort values under `sort`). */
export function filtersFromParams(p: URLSearchParams): Filters {
  const num = (k: string, lo: number, hi: number) => (Number(p.get(k)) >= lo && Number(p.get(k)) <= hi ? Number(p.get(k)) : 0);
  const sort = p.get("sort") as Sort;
  const group = p.get("group") as Group;
  const source = p.get("src") as Source;
  const limited = p.get("lt") as LimitedType;
  return {
    q: p.get("q") ?? "",
    member: MEMBER_ORDER.includes(Number(p.get("m"))) ? Number(p.get("m")) : null,
    rarity: RARITIES.includes(p.get("r") ?? "") ? p.get("r")! : "",
    limited: [...LIMITED, "gp"].includes(limited) ? limited : "",
    style: num("st", 1, 4),
    mood: num("mo", 1, 3),
    ap: num("ap", 1, 8),
    source: SOURCES.includes(source) ? source : "",
    own: p.get("own") === "1",
    sort: SORTS.includes(sort) ? sort : "",
    asc: p.get("dir") === "asc",
    group: GROUPS.includes(group) ? group : "rarity",
  };
}

/** The filters (and cards.html's sort) into a query, the other way. */
export function filtersToParams(f: Filters, s = new URLSearchParams()): URLSearchParams {
  if (f.q) s.set("q", f.q);
  if (f.member) s.set("m", String(f.member));
  if (f.rarity) s.set("r", f.rarity);
  if (f.limited) s.set("lt", f.limited);
  if (f.style) s.set("st", String(f.style));
  if (f.mood) s.set("mo", String(f.mood));
  if (f.ap) s.set("ap", String(f.ap));
  if (f.source) s.set("src", f.source);
  if (f.own) s.set("own", "1");
  if (f.sort) s.set("sort", f.sort);
  if (f.sort && f.asc) s.set("dir", "asc");
  if (f.group !== "rarity") s.set("group", f.group);
  return s;
}

export const LIST_TEXT = {
  ja: {
    title: "カード", search: "カード名・メンバー・スキル", count: (n: number) => `${n}枚`, empty: "該当するカードはありません", clear: "絞り込みを解除", loading: "読み込み中…", loadFailed: "カードを読み込めませんでした", retry: "もう一度", gacha: "ガチャ",
    filter: "絞り込み", sort: "並び替え", any: "すべて", rarity: "レアリティ", limited: "限定", style: "スタイル", mood: "ムード", ap: "スキルAP", source: "入手", own: "ガチャ", owned: "引いたカード",
    group: "グループ", groups: { rarity: "レアリティ別", member: "メンバー別", none: "グループなし" } as Record<Group, string>,
    sorts: { "": "標準", date: "初登場", rarity: "レアリティ", smile: "スマイル", pure: "ピュア", cool: "クール", mental: "メンタル", ap: "消費AP" } as Record<Sort, string>,
    sources: { "": "すべて", gacha: "ガチャ", gp: "GP PRIZE", ticket: "セレクトチケット", other: "その他" } as Record<Source, string>,
    cardSection: "カード", obtainSection: "入手", asc: "昇順", desc: "降順",
  },
  en: {
    title: "Cards", search: "Card, member or skill", count: (n: number) => `${n} cards`, empty: "No cards match", clear: "Clear the filter", loading: "Loading…", loadFailed: "Couldn't load the cards", retry: "Try again", gacha: "Gacha",
    filter: "Filter", sort: "Sort", any: "Any", rarity: "Rarity", limited: "Limited", style: "Style", mood: "Mood", ap: "Skill AP", source: "Given out", own: "Gacha", owned: "Pulled",
    group: "Group", groups: { rarity: "By rarity", member: "By member", none: "No groups" } as Record<Group, string>,
    sorts: { "": "Default", date: "First out", rarity: "Rarity", smile: "Smile", pure: "Pure", cool: "Cool", mental: "Mental", ap: "AP" } as Record<Sort, string>,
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

/** Whether a card passes a list's filters (member, rarity, limited type, style, mood, skill AP with 8 as 8 and up, how it
 * was given out); cards.html's search and "pulled" are its own. */
export function matchesFilters(c: CardEntry, f: Filters): boolean {
  if (f.member && !c.m.includes(f.member)) return false;
  if (f.rarity && c.r !== f.rarity) return false;
  if (f.limited && c.lt !== f.limited) return false;
  if (f.style && c.st !== f.style) return false;
  if (f.mood && c.mo !== f.mood) return false;
  if (f.ap && (f.ap === 8 ? (c.ap ?? 0) < 8 : c.ap !== f.ap)) return false;
  if (f.source && !sourceOf(c).includes(f.source)) return false;
  return true;
}

/** When a card was first obtained, as the game writes times (yyyy/M/d H:mm, local time: GachaTopUI's DateTime format) */
export const obtainedAt = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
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

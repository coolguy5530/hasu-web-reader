import { CAST_NAMES_EN, MEMBER_NAMES_EN } from "../live/memberColors";
import { MEMBER_ORDER, type GachaBanner, type GachaIndex, type LimitedType } from "./catalog";

/**
 * The banner strip's sort, filters and search (#156, docs/gacha.md), and the banner on screen: all of it in the
 * address (`?g=<id>&q=&m=&pool=&kind=&lt=&top=&g10=&sort=asc`, the page writing the banner as its path instead,
 * `gacha/<id>.html`: src/gacha/share.ts), so a link opens the same screen.
 */

export type Kind = "" | "normal" | "standard" | "paid" | "ticket" | "select";
export type Tri = 0 | 1 | 2;
/** per member: 1 featured, 2 anywhere in the pool */
export type MemberWant = 0 | 1 | 2;

export interface ListState {
  q: string;
  members: Record<number, MemberWant>;
  kind: Kind;
  limited: LimitedType | "";
  top: string;
  guaranteed: Tri;
  descending: boolean;
}

export const EMPTY: ListState = { q: "", members: {}, kind: "", limited: "", top: "", guaranteed: 0, descending: true };
export const LIMITED: LimitedType[] = ["spring", "summer", "autumn", "winter", "graduation", "birthday", "party", "collab"];
export const TOPS = ["UR", "BR", "LR", "mUR"];
export const KINDS: Kind[] = ["", "normal", "standard", "paid", "ticket"];
/** the gacha page's, which lists the select tickets too (the calendar, sharing KINDS, has only gachas) */
export const LIST_KINDS: Kind[] = [...KINDS, "select"];

/** with the card members outside the lives' cast: Sachi, and the 106th term's Maika and Aoi (1054, 1055; the cast's
 * 9012, 9013; their one card is B.G.P. 撮影係, #477) */
export const NAMES_EN: Record<number, string> = { ...MEMBER_NAMES_EN, 1011: "Sachi", 1054: CAST_NAMES_EN[9012], 1055: CAST_NAMES_EN[9013] };

/** The list's state and the banner from the address, field by field over the defaults (a hand-edited link can't
 * break the page). */
export function fromUrl(search: string): { state: ListState; g: number | null } {
  const p = new URLSearchParams(search);
  const members: Record<number, MemberWant> = {};
  for (const [key, want] of [["m", 1], ["pool", 2]] as const) {
    for (const id of (p.get(key) ?? "").split(",").map(Number)) if (MEMBER_ORDER.includes(id)) members[id] = want;
  }
  const kind = p.get("kind") as Kind;
  const limited = p.get("lt") as LimitedType;
  return {
    state: {
      q: p.get("q") ?? "",
      members,
      kind: LIST_KINDS.includes(kind) ? kind : "",
      limited: LIMITED.includes(limited) ? limited : "",
      top: TOPS.includes(p.get("top") ?? "") ? p.get("top")! : "",
      guaranteed: p.get("g10") === "1" ? 1 : p.get("g10") === "0" ? 2 : 0,
      descending: p.get("sort") !== "asc",
    },
    g: Number(p.get("g")) || null,
  };
}

export function toSearch(s: ListState, g: number | null): string {
  const p = new URLSearchParams();
  if (g) p.set("g", String(g));
  if (s.q) p.set("q", s.q);
  const want = (w: MemberWant) => MEMBER_ORDER.filter((id) => s.members[id] === w).join(",");
  if (want(1)) p.set("m", want(1));
  if (want(2)) p.set("pool", want(2));
  if (s.kind) p.set("kind", s.kind);
  if (s.limited) p.set("lt", s.limited);
  if (s.top) p.set("top", s.top);
  if (s.guaranteed) p.set("g10", s.guaranteed === 1 ? "1" : "0");
  if (!s.descending) p.set("sort", "asc");
  const q = p.toString();
  return q ? `?${q}` : "";
}

/** For search: NFKC (full-width letters, half-width kana), lower case, no spaces. */
export const fold = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

export function kindOf(b: Pick<GachaBanner, "kinds">): Exclude<Kind, ""> {
  // a select ticket's entry (GachaInfoData InfoType 1)
  if (b.kinds.includes("select")) return "select";
  if (b.kinds.includes("ticket")) return "ticket";
  if (b.kinds.includes("paid")) return "paid";
  if (b.kinds.includes("standard")) return "standard";
  return "normal";
}

/** The popup's filters (the member row and the search box show their own state). */
export function popupFiltering(s: ListState): boolean {
  return !!(s.kind || s.limited || s.top || s.guaranteed || Object.values(s.members).some((w) => w === 2));
}

export function isFiltering(s: ListState): boolean {
  return !!(s.q || popupFiltering(s) || Object.values(s.members).some(Boolean));
}

/** What the search looks through: the title, and the names of the cards and members it features (JA and EN). */
export function searchText(b: GachaBanner, index: GachaIndex): string {
  const names = b.fm.flatMap((m) => [index.members[m] ?? "", NAMES_EN[m] ?? ""]);
  const cards = [...new Set(b.featured.map((c) => index.cards[c]?.name ?? ""))];
  return fold([b.title, b.short, ...names, ...cards].join("\u0000"));
}

/** The fields the filters read (the calendar's banners, gacha_calendar.json, have these and not the rest). */
export type FilterableBanner = Pick<GachaBanner, "kinds" | "limited" | "rarities" | "guaranteed" | "fm" | "members">;

/** Every word of the search has to be in the banner's search text. */
export function matches(b: FilterableBanner, s: ListState, haystack: string): boolean {
  if (s.kind && kindOf(b) !== s.kind) return false;
  if (s.limited && !b.limited.includes(s.limited)) return false;
  if (s.top && !b.rarities.includes(s.top)) return false;
  // (a select ticket's entry has no pulls: the guarantee filter leaves it out either way)
  if (s.guaranteed && (b.kinds.includes("select") || !!b.guaranteed !== (s.guaranteed === 1))) return false;
  for (const [id, want] of Object.entries(s.members)) {
    if (want === 1 && !b.fm.includes(Number(id))) return false;
    if (want === 2 && !b.members.includes(Number(id))) return false;
  }
  for (const word of s.q.split(/\s+/).map(fold).filter(Boolean)) {
    if (!haystack.includes(word)) return false;
  }
  return true;
}

/** The banners (and select tickets' entries) that match, sorted by start date (the two without dates after the banner
 * before them by id). */
export function filterAndSort(banners: GachaBanner[], s: ListState, haystacks: Map<number, string>): GachaBanner[] {
  const list = banners.filter((b) => matches(b, s, haystacks.get(b.id) ?? ""));
  const time = (b: GachaBanner) => Date.parse(b.sort);
  return list.sort((a, b) => (s.descending ? time(b) - time(a) || b.id - a.id : time(a) - time(b) || a.id - b.id));
}

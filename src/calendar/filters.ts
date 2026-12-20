import { MEMBER_ORDER, type LimitedType } from "../gacha/catalog";
import { EMPTY, KINDS, LIMITED, matches, type Kind } from "../gacha/listState";
import type { LiveIndexEntry } from "../live/LiveBrowser";
import { alwaysOn, type CalendarBanner } from "./model";

/**
 * The calendar's filters, in the address with the gacha list's names where they mean the same (`kind=`, `lt=`;
 * `m=` is any of these members here, as a calendar's people toggles are, where the gacha list wants each one featured)
 * plus `show=`: g gacha, a the always-on banners in the grid too, f Fes×LIVE, w With×MEETS, b birthdays, l lives not
 * in the viewer. A link without them shows the default: everything but `a`.
 */
export type Show = "g" | "a" | "f" | "w" | "b" | "l";
const SHOWS: Show[] = ["g", "a", "f", "w", "b", "l"];
const DEFAULT_SHOW: Show[] = ["g", "f", "w", "b", "l"];

export interface CalendarFilter {
  show: Show[];
  members: number[];
  kind: Kind;
  limited: LimitedType | "";
}

export const DEFAULT_FILTER: CalendarFilter = { show: DEFAULT_SHOW, members: [], kind: "", limited: "" };

export function filterFromUrl(p: URLSearchParams): CalendarFilter {
  const show = p.has("show") ? SHOWS.filter((s) => (p.get("show") ?? "").split(",").includes(s)) : DEFAULT_SHOW;
  const members = MEMBER_ORDER.filter((id) => (p.get("m") ?? "").split(",").map(Number).includes(id));
  const kind = p.get("kind") as Kind;
  const limited = p.get("lt") as LimitedType;
  return { show, members, kind: KINDS.includes(kind) ? kind : "", limited: LIMITED.includes(limited) ? limited : "" };
}

export function filterToUrl(f: CalendarFilter, p: URLSearchParams): void {
  const show = SHOWS.filter((s) => f.show.includes(s));
  if (show.join() !== DEFAULT_SHOW.join()) p.set("show", show.join(","));
  if (f.members.length) p.set("m", MEMBER_ORDER.filter((id) => f.members.includes(id)).join(","));
  if (f.kind) p.set("kind", f.kind);
  if (f.limited) p.set("lt", f.limited);
}

export const isFiltering = (f: CalendarFilter) => filterToUrlString(f) !== "";
const filterToUrlString = (f: CalendarFilter) => {
  const p = new URLSearchParams();
  filterToUrl(f, p);
  return p.toString();
};

const anyMember = (f: CalendarFilter, ids: number[]) => !f.members.length || ids.some((id) => f.members.includes(id));

/** Whether the banner is shown at all (the grid or the "Always on" line). */
export const bannerShown = (b: CalendarBanner, f: CalendarFilter) =>
  f.show.includes("g") && matches(b, { ...EMPTY, kind: f.kind, limited: f.limited }, "") && anyMember(f, b.fm);

/** Whether it gets a bar in the grid: not the always-on ones, unless asked for (or the kind asked for is theirs). */
export const bannerInGrid = (b: CalendarBanner, f: CalendarFilter) =>
  !alwaysOn(b) || f.show.includes("a") || f.kind === "standard" || f.kind === "ticket";

export const liveShown = (l: LiveIndexEntry, f: CalendarFilter) =>
  f.show.includes((l.liveType ?? 1) === 1 ? "f" : "w") && (f.show.includes("l") || !!l.viewer) && anyMember(f, l.characters);

export const birthdayShown = (c: number, f: CalendarFilter) => f.show.includes("b") && anyMember(f, [c]);

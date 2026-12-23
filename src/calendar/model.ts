import type { GachaBanner } from "../gacha/catalog";

/**
 * The calendar page's dates (calendar.html; docs/ui.md "Calendar"). Every date is a Japan day number,
 * floor((time + 9 h) / 1 day): the game ran on Japan time, so a browser in any time zone shows the same days. Only
 * Date's UTC methods are used here, never the local ones. Type imports only, so the tests run it under plain Node
 * (model.test.mjs).
 */

export const DAY_MS = 86_400_000;
const JST_MS = 9 * 3_600_000;

/** Days since 1970-01-01, in Japan. */
export type Day = number;
/** A month as year × 12 + (month − 1). */
export type Month = number;

/** One banner of public/data/gacha_calendar.json (scripts/build_gacha_catalog.py `write_calendar`). */
export type CalendarBanner = Pick<GachaBanner, "id" | "title" | "short" | "kinds" | "limited" | "fm" | "members" | "rarities" | "guaranteed"> & {
  /** UTC */
  start: string;
  /** UTC; null for the banners that never closed */
  end: string | null;
};

/** A school year (期) as the game switched them: generations.tsv's StartTime and EndTime, UTC. */
export interface Term {
  id: number;
  name: string;
  start: string;
  end: string;
}

export interface GachaCalendar {
  /** the game's last day, 2026-06-30 12:00 JST: where the never-closed banners are drawn to */
  serviceEnd: string;
  terms: Term[];
  /** member (characters id) → when she was in the game from (characters.tsv ShowSeasonFanLvStartTime, UTC): her
   * birthdays show from then on */
  joined: Record<string, string>;
  banners: CalendarBanner[];
  /** the two whose dates the final masterdata lost (1040401, 1040402) */
  undated: Omit<CalendarBanner, "start" | "end">[];
}

const pad = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const jstDay = (iso: string): Day => Math.floor((Date.parse(iso) + JST_MS) / DAY_MS);
export const dayOf = (y: number, m: number, d: number): Day => Date.UTC(y, m - 1, d) / DAY_MS;

export function ymd(day: Day): [number, number, number] {
  const t = new Date(day * DAY_MS);
  return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
}

/** 0 Sunday … 6 Saturday (1970-01-01 was a Thursday). */
export const weekday = (day: Day) => (((day + 4) % 7) + 7) % 7;

/** "20:20", Japan time. */
export function jstTime(iso: string): string {
  const t = new Date(Date.parse(iso) + JST_MS);
  return `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
}

export const monthOfDay = (day: Day): Month => {
  const [y, m] = ymd(day);
  return y * 12 + m - 1;
};
export const monthYm = (mo: Month): [number, number] => [Math.floor(mo / 12), (mo % 12) + 1];
export const monthFirst = (mo: Month): Day => dayOf(Math.floor(mo / 12), (mo % 12) + 1, 1);
export const monthLast = (mo: Month): Day => monthFirst(mo + 1) - 1;

/** The Sundays the month's grid rows start on (weeks run Sunday to Saturday, as the game's Japan does). */
export function weeksOf(mo: Month): Day[] {
  const first = monthFirst(mo);
  const out: Day[] = [];
  for (let d = first - weekday(first); d <= monthLast(mo); d += 7) out.push(d);
  return out;
}

/** "December 2025" */
export const monthName = (mo: Month) => `${MONTHS[mo % 12]} ${Math.floor(mo / 12)}`;
export const shortMonth = (mo: Month) => MONTHS[mo % 12].slice(0, 3);
/** "Saturday 20 December 2025" */
export function dayName(day: Day): string {
  const [y, m, d] = ymd(day);
  return `${WEEKDAYS[weekday(day)]} ${d} ${MONTHS[m - 1]} ${y}`;
}
/** "Sat 20 Dec" */
export function shortDay(day: Day): string {
  const [, m, d] = ymd(day);
  return `${WEEKDAYS[weekday(day)].slice(0, 3)} ${d} ${MONTHS[m - 1].slice(0, 3)}`;
}
/** "20 December 2025" */
export function dateName(day: Day): string {
  const [y, m, d] = ymd(day);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
/** "18 – 24 Dec 2025", "28 Feb – 6 Mar 2025", "29 Dec 2025 – 4 Jan 2026" */
export function daysName(a: Day, b: Day): string {
  const [ya, ma, da] = ymd(a);
  const [yb, mb, db] = ymd(b);
  const mon = (m: number) => MONTHS[m - 1].slice(0, 3);
  if (ya !== yb) return `${da} ${mon(ma)} ${ya} – ${db} ${mon(mb)} ${yb}`;
  return ma === mb ? `${da} – ${db} ${mon(mb)} ${yb}` : `${da} ${mon(ma)} – ${db} ${mon(mb)} ${yb}`;
}
/** "10 Dec 12:00", Japan time. */
export function shortTime(iso: string): string {
  const [, m, d] = ymd(jstDay(iso));
  return `${d} ${MONTHS[m - 1].slice(0, 3)} ${jstTime(iso)}`;
}

/** A banner's days: the Japan day it opened to the Japan day it closed (a close at 11:59:59 JST is during that day);
 * a banner that never closed runs to the end of service. */
export function bannerSpan(b: Pick<CalendarBanner, "start" | "end">, serviceEnd: string): [Day, Day] {
  return [jstDay(b.start), jstDay(b.end ?? serviceEnd)];
}

/** A birthday banner's member: the one featured (`fm`) on a banner of the birthday type. */
export const birthdayOf = (b: Pick<CalendarBanner, "limited" | "fm">) => (b.limited.includes("birthday") && b.fm.length === 1 ? b.fm[0] : null);

/** Standard banners and the ones that never closed (Welcome, the UR card-pack tickets, PARTY! for You, the last
 * three DREAM INTERLUDE): on for months at a time, so the grid leaves them to an "Always on" line (the user,
 * 2026-12-19) unless the filter asks for them. */
export const alwaysOn = (b: Pick<CalendarBanner, "kinds" | "end">) => b.end === null || b.kinds.includes("standard");

/** "10 Dec 12:00 – 20 Feb 11:59", or "From 20 Nov 2024 12:00" for one that never closed. */
export function period(b: Pick<CalendarBanner, "start" | "end">): string {
  if (!b.end) {
    const [y] = ymd(jstDay(b.start));
    return `From ${shortTime(b.start).replace(/ (\d\d:)/, ` ${y} $1`)}`;
  }
  return `${shortTime(b.start)} – ${shortTime(b.end)}`;
}

export interface Placed<T> {
  item: T;
  /** its real first and last days */
  a: Day;
  b: Day;
  lane: number;
}

/**
 * Lanes for the month's banners, so a banner keeps its row from week to week: by the day it shows from in the month
 * (its start, or the 1st), longer first, each in the lowest lane free by then.
 */
export const packLanes = <T>(items: { item: T; a: Day; b: Day }[], mo: Month): Placed<T>[] => packDays(items, monthFirst(mo), monthLast(mo));

/** The same for any run of days (the front page's week strip, WeekStrip.tsx). */
export function packDays<T>(items: { item: T; a: Day; b: Day }[], lo: Day, hi: Day): Placed<T>[] {
  const shown = items
    .filter((x) => x.a <= hi && x.b >= lo)
    .map((x, i) => ({ ...x, i, from: Math.max(x.a, lo), to: Math.min(x.b, hi) }))
    .sort((x, y) => x.from - y.from || y.to - y.from - (x.to - x.from) || x.i - y.i);
  const ends: Day[] = [];
  return shown.map((x) => {
    let lane = ends.findIndex((e) => e < x.from);
    if (lane < 0) lane = ends.length;
    ends[lane] = x.to;
    return { item: x.item, a: x.a, b: x.b, lane };
  });
}

/**
 * Where the week strip's two-day live tiles go (WeekStrip.tsx): each day in `days` (those with lives, lo ≤ day ≤ hi)
 * gets a tile from it on ([day, day + 1]) or up to it ([day − 1, day]), whichever way gives the fewest rows (the most
 * tiles over one day), then the most tiles from their day on; rows as packDays' lanes. Every way is tried: a week has
 * at most seven.
 */
export function placeTiles(days: Day[], lo: Day, hi: Day): { day: Day; a: Day; lane: number }[] {
  const ways = days.map((d) => [d, d - 1].filter((a) => a >= lo && a + 1 <= hi));
  let best: Day[] = [];
  let key = Infinity;
  const pick = (i: number, chosen: Day[]) => {
    if (i === days.length) {
      const load = new Map<Day, number>();
      for (const a of chosen) for (const d of [a, a + 1]) load.set(d, (load.get(d) ?? 0) + 1);
      const k = Math.max(0, ...load.values()) * 100 + chosen.filter((a, j) => a !== days[j]).length;
      if (k < key) [key, best] = [k, [...chosen]];
      return;
    }
    for (const a of ways[i]) pick(i + 1, [...chosen, a]);
  };
  pick(0, []);
  const placed = packDays(best.map((a, j) => ({ item: days[j], a, b: a + 1 })), lo, hi);
  return placed.map((p) => ({ day: p.item, a: p.a, lane: p.lane }));
}

export interface Segment<T> {
  p: Placed<T>;
  /** 0 … 6, Sunday first */
  col: number;
  span: number;
  /** where it really starts / ends (the bar's rounded ends), not where the week or month cuts it */
  first: boolean;
  last: boolean;
  /** its row in this week */
  row: number;
}

/**
 * The week row's pieces of the placed banners (within the month: days of the next month aren't drawn), each in the
 * lowest row free in the week, taken in the month's lane order. The month's lanes alone left rows empty: on
 * 10 December 2025 three autumn banners had their last day as seven others opened, so the seven took lanes 3–9 and
 * kept them after the autumn ones were gone. This way the banners carried over from last week come first, then the
 * new ones, each in the month's lane order: a banner keeps its place among the others and moves up into a row a
 * closed banner left.
 */
export function weekSegments<T>(placed: Placed<T>[], sunday: Day, mo: Month): Segment<T>[] {
  const lo = Math.max(sunday, monthFirst(mo));
  const hi = Math.min(sunday + 6, monthLast(mo));
  const out: Segment<T>[] = [];
  // the ones carried over from the week before first, so a banner stays put where it can
  const carried = (p: Placed<T>) => (p.a < lo ? 0 : 1);
  for (const p of [...placed].sort((x, y) => carried(x) - carried(y) || x.lane - y.lane || x.a - y.a)) {
    const s = Math.max(p.a, lo);
    const e = Math.min(p.b, hi);
    if (s > e) continue;
    const col = s - sunday;
    const span = e - s + 1;
    let row = 0;
    while (out.some((o) => o.row === row && o.col < col + span && col < o.col + o.span)) row++;
    out.push({ p, col, span, first: s === p.a, last: e === p.b, row });
  }
  return out;
}

/** How many of the day's banners sit in rows past the ones drawn ("+N"), from the week's segments. */
export const hiddenOn = <T>(segs: Segment<T>[], col: number, rows: number) => segs.filter((s) => s.row >= rows && s.col <= col && col < s.col + s.span).length;

/** The school years any part of the days falls in. */
export const termsIn = (terms: Term[], a: Day, b: Day) => terms.filter((t) => jstDay(t.start) <= b && jstDay(t.end) >= a);

/** The school year holding most of the month (the month picker's rows: April 2024 is 104期's, which began on the
 * 13th), or null after the last one generations.tsv has. */
export function termOfMonth(terms: Term[], mo: Month): Term | null {
  const lo = monthFirst(mo);
  const hi = monthLast(mo);
  let best: Term | null = null;
  let most = 0;
  for (const t of terms) {
    const n = Math.min(hi, jstDay(t.end)) - Math.max(lo, jstDay(t.start)) + 1;
    if (n > most) {
      most = n;
      best = t;
    }
  }
  return best;
}

/** The school year that began on the day (not the first one: 103期's start, 1 January 2023, is before anything here). */
export const termStartingOn = (terms: Term[], day: Day) => terms.find((t, i) => i > 0 && jstDay(t.start) === day) ?? null;

/** `?d=2025-12` (a month) or `?d=2025-12-20` (a day in it). */
export function parseD(d: string | null): { month: Month; day: Day | null } | null {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(d ?? "");
  if (!m) return null;
  const [y, mo, dd] = [Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : null];
  if (mo < 1 || mo > 12) return null;
  const month = y * 12 + mo - 1;
  if (dd === null) return { month, day: null };
  const day = dayOf(y, mo, dd);
  return dd >= 1 && monthOfDay(day) === month ? { month, day } : { month, day: null };
}

export function formatD(month: Month, day: Day | null): string {
  if (day !== null) {
    const [y, m, d] = ymd(day);
    return `${y}-${pad(m)}-${pad(d)}`;
  }
  const [y, m] = monthYm(month);
  return `${y}-${pad(m)}`;
}

/** The days the calendar covers: the first banner or live to the end of service. */
export function daysCovered(cal: GachaCalendar, liveStarts: string[]): { first: Day; last: Day } {
  const lives = liveStarts.map(jstDay);
  return { first: Math.min(...cal.banners.map((b) => jstDay(b.start)), ...lives), last: Math.max(jstDay(cal.serviceEnd), ...lives) };
}

/** "Today" on a calendar of past years: this month and day in the latest year the calendar has it (29 February
 * falls on 1 March in other years). */
export function todayIn([y, m, d]: [number, number, number], first: Day, last: Day): Day {
  for (let yy = y; yy >= y - 50; yy--) {
    const day = dayOf(yy, m, d);
    if (day <= last) return Math.max(day, first);
  }
  return first;
}

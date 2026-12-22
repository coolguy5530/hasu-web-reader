import type { LiveIndexEntry } from "../live/LiveBrowser";
import type { HomeCalendar } from "../home/calendar";
import { MEMBER_NAMES_EN } from "../live/memberColors";
import { bannerSpan, dateName, jstDay, termStartingOn, ymd, type CalendarBanner, type Day, type GachaCalendar, type Placed } from "./model";
import { bannerShown, birthdayShown, liveShown, type CalendarFilter } from "./filters";
import type { DayItems } from "./DayPanel";

/** What the calendar draws, for the calendar page's month and the front page's week strip alike. */
export interface CalendarData {
  cal: GachaCalendar;
  lives: LiveIndexEntry[];
  home: HomeCalendar | null;
}

/** The banners the filter shows (the grid's and the "Always on" line's), with their days. */
export const shownBanners = (cal: GachaCalendar, filter: CalendarFilter) =>
  cal.banners
    .filter((b) => bannerShown(b, filter))
    .map((b) => {
      const [a, z] = bannerSpan(b, cal.serviceEnd);
      return { item: b, a, b: z };
    });

/** What each day from lo to hi has, after the filter (days with nothing aren't in the map). */
export function collectDays({ cal, lives, home }: CalendarData, banners: { item: CalendarBanner; a: Day; b: Day }[], lo: Day, hi: Day, filter: CalendarFilter): Map<Day, DayItems> {
  const items = new Map<Day, DayItems>();
  const at = (d: Day) => {
    let it = items.get(d);
    if (!it) items.set(d, (it = { births: [], lives: [], starts: [], lasts: [], term: null }));
    return it;
  };
  for (let d = lo; d <= hi; d++) {
    const [, m, dd] = ymd(d);
    for (const b of home?.birthdays ?? []) {
      // from when she was in the game (no birthday for Izumi in 2023)
      const from = cal.joined[b.c];
      if (b.month === m && b.day === dd && birthdayShown(b.c, filter) && (!from || d >= jstDay(from))) at(d).births.push(b);
    }
    const t = termStartingOn(cal.terms, d);
    if (t) at(d).term = t;
  }
  for (const l of lives) {
    if (!l.liveStart) continue;
    const d = jstDay(l.liveStart);
    if (d >= lo && d <= hi && liveShown(l, filter)) at(d).lives.push(l);
  }
  for (const x of banners) {
    if (x.a >= lo && x.a <= hi) at(x.a).starts.push(x.item);
    if (x.item.end && x.b >= lo && x.b <= hi) at(x.b).lasts.push(x.item);
  }
  for (const it of items.values()) {
    it.lives.sort((a, b) => a.liveStart!.localeCompare(b.liveStart!));
    it.starts.sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id);
  }
  return items;
}

/** "20 December 2025: 1 With×MEETS, 3 banners, Megumi's birthday" */
export function dayLabel(d: Day, it: DayItems | undefined, placed: Pick<Placed<CalendarBanner>, "a" | "b">[]): string {
  const parts: string[] = [];
  const fes = it?.lives.filter((l) => (l.liveType ?? 1) === 1).length ?? 0;
  const wm = (it?.lives.length ?? 0) - fes;
  if (fes) parts.push(`${fes} Fes×LIVE`);
  if (wm) parts.push(`${wm} With×MEETS`);
  const banners = placed.filter((p) => p.a <= d && d <= p.b).length;
  if (banners) parts.push(`${banners} banner${banners === 1 ? "" : "s"}`);
  for (const b of it?.births ?? []) parts.push(`${MEMBER_NAMES_EN[b.c] ?? b.given}’s birthday`);
  return parts.length ? `${dateName(d)}: ${parts.join(", ")}` : dateName(d);
}

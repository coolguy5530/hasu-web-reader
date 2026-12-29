import { useMemo, type CSSProperties, type ReactNode } from "react";
import { assetUrl } from "../remoteAssets";
import type { LiveIndexEntry } from "../live/LiveBrowser";
import { MEMBER_NAMES_EN } from "../live/memberColors";
import { MemberBadge } from "../components/MemberBadge";
import { jstDate } from "../live/format";
import { clipPoster, liveLink, type HomeClip } from "./clips";
import { useLiveName } from "../i18n/liveNames";

/**
 * The front page's calendar: lives and streams from this week in earlier years, the members' birthdays, and the
 * With×MEETS whose anniversary is nearest. Dates are Japan's, where everything was streamed. public/data/home_calendar.json
 * (scripts/build_home_calendar.py) has the birthdays (the game's member profiles) and where each live's main part starts.
 */
export interface HomeCalendar {
  birthdays: { c: number; month: number; day: number; given: string }[];
  /** live id → live seconds where its main part begins (past the waiting before the show) */
  starts: Record<string, number>;
}

/** Today in Japan as [year, month, day]. */
export type Today = [number, number, number];

/** How far "this week" reaches either side of today. */
export const WEEK_DAYS = 3;
const DAY_MS = 86400000;

/** Today in Japan (read once by the page: Home). */
export const jstToday = (): Today => jstDate(new Date().toISOString()).split(".").map(Number) as Today;

/**
 * Days from today to the next or last time it's this month and day (−182 … +183): a December 30 stream is 2 days ago
 * on January 1. Feb 29 counts as Mar 1 in other years (Date does that).
 */
export function daysToDate(month: number, day: number, [y, m, d]: Today): number {
  const today = Date.UTC(y, m - 1, d);
  const near = [y - 1, y, y + 1].map((yy) => Math.round((Date.UTC(yy, month - 1, day) - today) / DAY_MS));
  return near.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
}

/** Days from today to the live's anniversary. */
export function daysToAnniversary(iso: string, today: Today): number {
  const [, m, d] = jstDate(iso).split(".").map(Number);
  return daysToDate(m, d, today);
}

/** "1 day", "3 days". */
const dayCount = (n: number) => `${Math.abs(n)} day${Math.abs(n) === 1 ? "" : "s"}`;

/** "2 years ago today", "2 days from now in 2025", "3 days ago in 2024". */
export function anniversaryLabel(iso: string, today: Today): string {
  const n = daysToAnniversary(iso, today);
  const year = Number(jstDate(iso).slice(0, 4));
  if (n === 0) return today[0] - year === 1 ? "A year ago today" : `${today[0] - year} years ago today`;
  return `${n > 0 ? `${dayCount(n)} from now` : `${dayCount(n)} ago`} in ${year}`;
}

/** "Today is Kosuzu’s birthday", "Kosuzu’s birthday is in 2 days", "… was 2 days ago". */
const birthdayLine = (name: string, n: number) =>
  n === 0 ? `Today is ${name}’s birthday` : n > 0 ? `${name}’s birthday is in ${dayCount(n)}` : `${name}’s birthday was ${dayCount(n)} ago`;

/** The viewer at the live's main part, or its beginning when that isn't known. */
export const fromTheStart = (id: string, cal: HomeCalendar | null) => liveLink(id, cal?.starts[id]);

/**
 * The With×MEETS to feature: the one whose anniversary is nearest (today first, then the closer day, the later year), so
 * the spot follows the calendar.
 */
export function featuredStream(streams: LiveIndexEntry[], today: Today): LiveIndexEntry | null {
  let best: LiveIndexEntry | null = null;
  let key = Infinity;
  for (const l of streams) {
    if (!l.viewer || !l.liveStart) continue;
    const k = Math.abs(daysToAnniversary(l.liveStart, today)) * 1e6 - Number(jstDate(l.liveStart).replace(/\./g, "")) / 1e3;
    if (k < key) {
      key = k;
      best = l;
    }
  }
  return best;
}

/**
 * This week: lives and streams on these days in earlier years (not the featured stream, shown above), and the members
 * whose birthday falls in them, each birthday with her birthday streams in the viewer (found by title:
 * 「徒町小鈴生誕祭 ~17歳編~」; more appear as streams are uploaded). A stream appears once: the featured one not at all, a
 * birthday stream under its birthday.
 */
export function ThisWeek({ lives, cal, clips, skip, today, calendarHref, strip, className, style }: {
  lives: LiveIndexEntry[];
  cal: HomeCalendar | null;
  clips: HomeClip[];
  skip: string | null;
  today: Today;
  /** the calendar page, beside the heading (the beta only while the gacha is, docs/beta.md) */
  calendarHref?: string;
  /** the mini calendar under the heading (src/calendar/WeekStrip.tsx, the beta only as the calendar is) */
  strip?: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const liveName = useLiveName();
  const { birthdays, events } = useMemo(() => {
    const birthdays = (cal?.birthdays ?? [])
      .map((b) => {
        const all = lives
          .filter((l) => l.viewer && l.name.includes("生誕祭") && l.name.replace(/\s/g, "").includes(b.given))
          .sort((x, y) => (y.liveStart ?? "").localeCompare(x.liveStart ?? ""));
        return { ...b, n: daysToDate(b.month, b.day, today), all, streams: all.filter((l) => l.viewer!.id !== skip).slice(0, 2) };
      })
      .filter((b) => Math.abs(b.n) <= WEEK_DAYS)
      .sort((a, b) => Math.abs(a.n) - Math.abs(b.n));
    const listed = new Set([skip, ...birthdays.flatMap((b) => b.all.map((l) => l.viewer!.id))]);
    const events = lives
      .filter((l) => l.viewer && l.liveStart && !listed.has(l.viewer.id))
      .map((l) => ({ l, n: daysToAnniversary(l.liveStart!, today) }))
      .filter((e) => Math.abs(e.n) <= WEEK_DAYS)
      .sort((a, b) => Math.abs(a.n) - Math.abs(b.n) || b.l.liveStart!.localeCompare(a.l.liveStart!))
      .slice(0, 3)
      .map((e) => e.l);
    return { birthdays, events };
  }, [lives, cal, skip, today]);
  // with the calendar link the heading stays, so the link does
  if (!events.length && !birthdays.length && !calendarHref) return null;
  // a landscape clip's first frame where there is one (an upright With×MEETS clip would be cropped to a strip in this
  // 16:9 box: the archive thumbnail then)
  const poster = (id: string) => clips.find((c) => c.live === id && !c.portrait);
  return (
    <section className={className} style={style}>
      <h2 className="flex items-baseline gap-3">
        <span className="text-lg font-medium">This week</span>
        {calendarHref && (
          <a href={calendarHref} className="ml-auto py-2 text-sm font-medium text-fg underline decoration-line underline-offset-4 hover:decoration-fg">
            Calendar
          </a>
        )}
      </h2>
      {strip}
      {(birthdays.length > 0 || events.length > 0) && (
      <ul className={`${strip ? "mt-5" : "mt-3"} space-y-4`}>
        {birthdays.map((b) => (
          <li key={b.c} className="flex items-start gap-3">
            <MemberBadge characterId={b.c} size={28} decorative className="mt-0.5" />
            <div className="min-w-0">
              <p className="font-medium">{birthdayLine(MEMBER_NAMES_EN[b.c] ?? b.given, b.n)}</p>
              <p className="text-xs text-muted">
                <span lang="ja" className="font-jp">
                  {b.month}月{b.day}日
                </span>
                {b.streams.map((l) => (
                  <span key={l.viewer!.id}>
                    {" · "}
                    <a href={fromTheStart(l.viewer!.id, cal)} className="font-jp text-fg underline decoration-line underline-offset-2 hover:decoration-fg">
                      {liveName(l.name)}
                    </a>
                  </span>
                ))}
              </p>
            </div>
          </li>
        ))}
        {events.map((l) => {
          const clip = poster(l.viewer!.id);
          const src = clip ? clipPoster(clip) : l.thumbnail ? assetUrl(`/assets/${l.thumbnail}`) : null;
          return (
            <li key={l.viewer!.id}>
              <a href={fromTheStart(l.viewer!.id, cal)} className="group flex items-center gap-3">
                {src ? (
                  <img src={src} alt="" loading="lazy" className="aspect-video w-28 shrink-0 rounded-md bg-surface light:bg-line object-cover" />
                ) : (
                  <span className="aspect-video w-28 shrink-0 rounded-md bg-surface light:bg-line" />
                )}
                <span className="min-w-0">
                  <span className="block text-xs text-muted">{anniversaryLabel(l.liveStart!, today)}</span>
                  <span className="line-clamp-2 font-jp text-sm leading-snug group-hover:underline group-hover:underline-offset-4">{liveName(l.name)}</span>
                  <span className="block text-xs text-muted">{(l.liveType ?? 1) === 1 ? "Fes×LIVE" : "With×MEETS"} · from the start</span>
                </span>
              </a>
            </li>
          );
        })}
      </ul>
      )}
    </section>
  );
}

import type { CSSProperties } from "react";
import { assetUrl } from "../remoteAssets";
import type { LiveIndexEntry } from "../live/LiveBrowser";
import { MEMBER_COLORS, MEMBER_NAMES_EN } from "../live/memberColors";
import { jstDate } from "../live/format";
import { clipPoster, type HomeClip } from "./clips";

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

/** How far "this week" reaches either side of today. */
export const WEEK_DAYS = 3;
const BASE = import.meta.env.BASE_URL;
const DAY_MS = 86400000;

/** Today in Japan as [year, month, day]. */
function jstToday(): [number, number, number] {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
}

/**
 * Days from today to the next or last time it's this month and day (−182 … +183): a December 30 stream is 2 days ago
 * on January 1. Feb 29 counts as Mar 1 in other years (Date does that).
 */
export function daysToDate(month: number, day: number): number {
  const [y, m, d] = jstToday();
  const today = Date.UTC(y, m - 1, d);
  const best = [y - 1, y, y + 1].map((yy) => Math.round((Date.UTC(yy, month - 1, day) - today) / DAY_MS));
  return best.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
}

/** A live's month and day in Japan. */
const monthDay = (iso: string): [number, number] => {
  const [, m, d] = jstDate(iso).split(".").map(Number);
  return [m, d];
};

/** Days from today to the live's anniversary. */
export const daysToAnniversary = (iso: string) => daysToDate(...monthDay(iso));

/** "Today", "in 2 days", "2 days ago". */
function relDay(n: number): string {
  if (n === 0) return "Today";
  const days = `${Math.abs(n)} day${Math.abs(n) === 1 ? "" : "s"}`;
  return n > 0 ? `${days} from now` : `${days} ago`;
}

/** "2 years ago today", "2 days from now in 2025", "3 days ago in 2024". */
export function anniversaryLabel(iso: string): string {
  const n = daysToAnniversary(iso);
  const year = Number(jstDate(iso).slice(0, 4));
  if (n === 0) {
    const ago = jstToday()[0] - year;
    return ago === 1 ? "A year ago today" : `${ago} years ago today`;
  }
  return `${relDay(n)} in ${year}`;
}

/** The viewer at the live's main part, or its beginning when that isn't known. */
export const fromTheStart = (id: string, cal: HomeCalendar | null) => {
  const t = cal?.starts[id];
  return `${BASE}live.html?live=${encodeURIComponent(id)}${t ? `&t=${Math.floor(t)}` : ""}`;
};

/**
 * The With×MEETS to feature: the one whose anniversary is nearest (today first, then the closer day, the later year), so
 * the spot follows the calendar; every stream with a 3D member has a clip (pick_withmeets_lines.py).
 */
export function featuredStream(clips: HomeClip[]): HomeClip | null {
  let best: HomeClip | null = null;
  let key = Infinity;
  for (const c of clips) {
    const n = Math.abs(daysToAnniversary(c.liveStart));
    // nearer first; on the same day, a line before a silent room, then the later stream
    const k = n * 1e6 + (c.quote?.length ? 0 : 5e5) - Number(jstDate(c.liveStart).replace(/\./g, "")) / 1e3;
    if (k < key) {
      key = k;
      best = c;
    }
  }
  return best;
}

/**
 * This week: lives and streams on these days in earlier years (not the featured stream, shown above), and the members
 * whose birthday falls in them, each birthday with her birthday streams in the viewer (found by title:
 * 「徒町小鈴生誕祭 ~17歳編~」; more appear as streams are uploaded).
 */
export function ThisWeek({ lives, cal, clips, skip, className, style }: {
  lives: LiveIndexEntry[];
  cal: HomeCalendar | null;
  clips: HomeClip[];
  skip: string | null;
  className?: string;
  style?: CSSProperties;
}) {
  const events = lives
    .filter((l) => l.viewer && l.liveStart && l.viewer.id !== skip && Math.abs(daysToAnniversary(l.liveStart)) <= WEEK_DAYS)
    .sort((a, b) => Math.abs(daysToAnniversary(a.liveStart!)) - Math.abs(daysToAnniversary(b.liveStart!)) || b.liveStart!.localeCompare(a.liveStart!))
    .slice(0, 3);
  const birthdays = (cal?.birthdays ?? [])
    .map((b) => ({ ...b, n: daysToDate(b.month, b.day) }))
    .filter((b) => Math.abs(b.n) <= WEEK_DAYS)
    .sort((a, b) => Math.abs(a.n) - Math.abs(b.n));
  if (!events.length && !birthdays.length) return null;
  const poster = (id: string) => clips.find((c) => c.live === id);
  return (
    <section className={className} style={style}>
      <h2 className="text-lg font-semibold">This week</h2>
      <ul className="mt-3 space-y-4">
        {birthdays.map((b) => {
          const name = MEMBER_NAMES_EN[b.c] ?? b.given;
          const streams = lives
            .filter((l) => l.viewer && l.name.includes("生誕祭") && l.name.replace(/\s/g, "").includes(b.given))
            .sort((x, y) => (y.liveStart ?? "").localeCompare(x.liveStart ?? ""))
            .slice(0, 2);
          return (
            <li key={b.c} className="border-l-2 pl-3" style={{ borderColor: MEMBER_COLORS[b.c] }}>
              <p className="font-medium">
                {b.n === 0 ? `Today is ${name}’s birthday` : b.n > 0 ? `${name}’s birthday is in ${b.n} day${b.n === 1 ? "" : "s"}` : `${name}’s birthday was ${-b.n} day${b.n === -1 ? "" : "s"} ago`}
              </p>
              <p className="text-xs text-muted">
                <span lang="ja" className="font-jp">
                  {b.month}月{b.day}日
                </span>
                {streams.map((l) => (
                  <span key={l.viewer!.id}>
                    {" · "}
                    <a href={fromTheStart(l.viewer!.id, cal)} className="font-jp text-fg underline decoration-line underline-offset-2 hover:decoration-fg">
                      {l.name}
                    </a>
                  </span>
                ))}
              </p>
            </li>
          );
        })}
        {events.map((l) => {
          const clip = poster(l.viewer!.id);
          const src = clip ? clipPoster(clip) : l.thumbnail ? assetUrl(`/assets/${l.thumbnail}`) : null;
          return (
            <li key={l.viewer!.id}>
              <a href={fromTheStart(l.viewer!.id, cal)} className="group flex items-center gap-3">
                {src ? (
                  <img src={src} alt="" loading="lazy" className="aspect-video w-28 shrink-0 rounded-md bg-surface object-cover" />
                ) : (
                  <span className="aspect-video w-28 shrink-0 rounded-md bg-surface" />
                )}
                <span className="min-w-0">
                  <span className="block text-xs text-muted">{anniversaryLabel(l.liveStart!)}</span>
                  <span className="line-clamp-2 font-jp text-sm leading-snug group-hover:underline group-hover:underline-offset-4">{l.name}</span>
                  <span className="block text-xs text-muted">{(l.liveType ?? 1) === 1 ? "Fes×LIVE" : "With×MEETS"} · from the start</span>
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

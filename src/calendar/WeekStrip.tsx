import { useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { MemberBadge } from "../components/MemberBadge";
import { bannerArt } from "../gacha/catalog";
import type { Today } from "../home/calendar";
import { birthdayOf, daysCovered, daysName, formatD, monthOfDay, packDays, placeTiles, todayIn, weekday, ymd, type Day } from "./model";
import { bannerInGrid, DEFAULT_FILTER } from "./filters";
import { collectDays, dayLabel, shownBanners, type CalendarData } from "./days";

const BASE = import.meta.env.BASE_URL;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Rows of bars for the banners opening or closing in the week, before "+N". */
const LANES = 3;
const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";

/**
 * The front page's mini calendar (This week, beta only while the calendar is; docs/ui.md "Calendar"): seven days in
 * the calendar's look (the date, birthdays, a live's thumbnail two days wide, the banners as bars of their art, the ones
 * running all week in one bar of their pictures), today in the middle,
 * in the latest year the game ran it: the days This week lists, which gathers them from every year. ‹ › or a swipe step
 * a week; a day opens the calendar on it. With the calendar's default filter.
 */
export function WeekStrip({ data, today: [y, m, d] }: { data: CalendarData; today: Today }) {
  const [weeks, setWeeks] = useState(0);
  const range = useMemo(() => {
    const { first, last } = daysCovered(data.cal, data.lives.flatMap((l) => (l.liveStart ? [l.liveStart] : [])));
    return { first, last, today: todayIn([y, m, d], first, last) };
  }, [data, y, m, d]);
  const lo = range.today - 3 + 7 * weeks;
  const hi = lo + 6;

  const view = useMemo(() => {
    const banners = shownBanners(data.cal, DEFAULT_FILTER);
    const grid = banners.filter((x) => bannerInGrid(x.item, DEFAULT_FILTER) && x.a <= hi && x.b >= lo);
    const items = collectDays(data, banners, lo, hi, DEFAULT_FILTER);
    // a day's lives as a tile two days wide: a day's column (50 px on a 390 px phone) made a With×MEETS thumbnail too
    // small to read
    const tiles = placeTiles(
      Array.from({ length: 7 }, (_, i) => lo + i).filter((day) => items.get(day)?.lives.length),
      lo,
      hi,
    ).map((t) => ({ ...t, lives: items.get(t.day)!.lives }));
    // the banners on all seven days share one bar of their art; the ones opening or closing in the week get their own
    const allWeek = grid.filter((x) => x.a <= lo && x.b >= hi).map((x) => x.item);
    const bars = packDays(grid.filter((x) => x.a > lo || x.b < hi), lo, hi);
    return { grid, items, tiles, allWeek, bars };
  }, [data, lo, hi]);

  const canBack = lo > range.first;
  const canOn = hi < range.last;
  const step = (n: number) => {
    if ((n < 0 && canBack) || (n > 0 && canOn)) setWeeks((w) => w + n);
  };
  const days = Array.from({ length: 7 }, (_, i) => lo + i);
  const liveRows = Math.max(0, ...view.tiles.map((t) => t.lane + 1));
  const barRows = Math.min(LANES, Math.max(0, ...view.bars.map((p) => p.lane + 1)));
  const barRow = 2 + liveRows;
  const allWeekRow = barRow + barRows;
  const touch = useRef<[number, number] | null>(null);
  const dayHref = (day: Day) => `${BASE}calendar.html?d=${formatD(monthOfDay(day), day)}`;

  return (
    <div>
      <div className="flex items-center">
        <p className="text-sm tabular-nums text-muted" aria-live="polite">
          {daysName(lo, hi)}
        </p>
        <button type="button" onClick={() => step(-1)} disabled={!canBack} aria-label="Week before" className={`ml-auto flex h-11 w-11 items-center justify-center rounded-md text-muted hover:text-fg disabled:opacity-30 ${FOCUS}`}>
          <ChevronLeft className="h-5 w-5" aria-hidden />
        </button>
        <button type="button" onClick={() => step(1)} disabled={!canOn} aria-label="Week after" className={`-mr-2.5 flex h-11 w-11 items-center justify-center rounded-md text-muted hover:text-fg disabled:opacity-30 ${FOCUS}`}>
          <ChevronRight className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <div
        className="relative grid select-none border-l border-t border-line"
        style={{
          gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
          // the days' heads, the lives' rows, the banners' rows, the all-week bar, "+N"
          gridTemplateRows: `auto ${liveRows ? `repeat(${liveRows}, auto)` : ""} ${barRows ? `repeat(${barRows}, 20px)` : ""} ${view.allWeek.length ? "auto" : ""} minmax(6px, auto)`,
        }}
        onTouchStart={(e) => (touch.current = e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null)}
        onTouchEnd={(e) => {
          const t = touch.current;
          touch.current = null;
          if (!t) return;
          const dx = e.changedTouches[0].clientX - t[0];
          const dy = e.changedTouches[0].clientY - t[1];
          if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) step(dx < 0 ? 1 : -1);
        }}
      >
        {days.map((day, i) => {
          const off = day < range.first || day > range.last;
          return (
            <a
              key={day}
              href={off ? undefined : dayHref(day)}
              aria-label={dayLabel(day, view.items.get(day), view.grid)}
              aria-current={day === range.today ? "date" : undefined}
              className={`block min-h-11 border-b border-r border-line transition-colors hover:bg-surface focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-action ${off ? "pointer-events-none opacity-40" : ""}`}
              style={{ gridColumn: i + 1, gridRow: "1 / -1" }}
            />
          );
        })}
        {/* what's on each day, over its link (the link's label says it) */}
        {days.map((day, i) => {
          const it = view.items.get(day);
          const [, , date] = ymd(day);
          // a day after the game closed (the strip around 30 June 2026) is drawn faded, as its link is
          const off = day < range.first || day > range.last;
          return (
            <div key={`h${day}`} aria-hidden className={`pointer-events-none z-10 flex min-w-0 flex-col items-center px-0.5 pt-1 ${off ? "opacity-40" : ""}`} style={{ gridColumn: i + 1, gridRow: 1 }}>
              <span className="text-[10px] leading-none text-muted">{WEEKDAYS[weekday(day)]}</span>
              <span className={`mt-1 text-xs tabular-nums leading-none ${day === range.today ? "font-medium text-action underline decoration-2 underline-offset-[3px]" : ""}`}>{date}</span>
              {/* a fixed height, so a birthday doesn't push its day's bars below the others' */}
              <span className="mt-0.5 flex h-[14px] -space-x-1">
                {it?.births.map((b) => <MemberBadge key={b.c} characterId={b.c} size={14} decorative />)}
              </span>
            </div>
          );
        })}
        {view.tiles.map(({ day, lives, a, lane }) => {
          const l = lives[0];
          const fromDay = day === a;
          return (
            // its day's link too (a tap on either half opens its day; the day links under it are the ones for the
            // keyboard and screen readers)
            <a
              key={`l${day}`}
              href={dayHref(day)}
              aria-hidden
              tabIndex={-1}
              className={`relative z-10 min-w-0 pt-1 ${fromDay ? "pl-0.5 pr-px" : "pl-px pr-0.5"}`}
              style={{ gridColumn: `${a - lo + 1} / span 2`, gridRow: 2 + lane }}
            >
              {l.thumbnail ? (
                <img
                  src={assetUrl(`/assets/${l.thumbnail}`)}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className={`aspect-video w-full rounded-[3px] bg-surface object-cover light:bg-line ${l.viewer ? "" : "opacity-50 grayscale"}`}
                />
              ) : (
                <span className="block aspect-video w-full rounded-[3px] bg-surface light:bg-line" />
              )}
              {/* its day, on its day's side (and how many lives past one) */}
              <span className={`absolute top-1.5 rounded-sm bg-ink/85 px-1 text-[10px] font-medium leading-tight tabular-nums ${fromDay ? "left-1" : "right-1"}`}>
                {ymd(day)[2]}
                {lives.length > 1 ? ` · ${lives.length}` : ""}
              </span>
            </a>
          );
        })}
        {view.bars
          .filter((p) => p.lane < LANES)
          .map((p) => {
            const b = p.item;
            const s = Math.max(p.a, lo);
            const e = Math.min(p.b, hi);
            const member = birthdayOf(b);
            return (
              <span
                key={b.id}
                aria-hidden
                className={`pointer-events-none z-10 my-px flex h-[18px] min-w-0 items-center gap-1 overflow-hidden border border-line bg-surface text-[10px] leading-none ${
                  p.a >= lo ? "ml-0.5 rounded-l-[4px]" : ""
                } ${p.b <= hi ? "mr-0.5 rounded-r-[4px]" : ""}`}
                style={{ gridColumn: `${s - lo + 1} / span ${e - s + 1}`, gridRow: barRow + p.lane }}
              >
                {member !== null && <MemberBadge characterId={member} size={14} decorative className="ml-0.5 shrink-0" />}
                {/* the art gives way in a one-day bar on a phone (a ~50 px day): cropped from its left, with the member's badge first */}
                <img src={assetUrl(bannerArt(b.id))} alt="" loading="lazy" decoding="async" className="h-full min-w-0 object-cover object-left" style={{ aspectRatio: "480 / 168" }} />
                {/* a one-day bar has room for its picture only */}
                {e > s && <span className="min-w-0 flex-1 truncate pr-1 font-jp">{b.short}</span>}
              </span>
            );
          })}
        {view.allWeek.length > 0 && (
          // open at both ends, as a bar running on past the week is
          // in one row, up to 60 px each (on a phone), smaller in the 320 px column beside the concerts or with more of them
          <div
            aria-hidden
            className="pointer-events-none z-10 my-px grid gap-1 border-y border-line bg-surface p-[3px]"
            style={{ gridColumn: "1 / -1", gridRow: allWeekRow, gridTemplateColumns: `repeat(${view.allWeek.length}, minmax(0, 60px))` }}
          >
            {view.allWeek.map((b) => {
              const member = birthdayOf(b);
              return (
                <span key={b.id} className="relative">
                  <img src={assetUrl(bannerArt(b.id))} alt="" loading="lazy" decoding="async" className="w-full rounded-[2px]" style={{ aspectRatio: "480 / 168" }} />
                  {member !== null && <MemberBadge characterId={member} size={14} decorative className="absolute -left-0.5 -top-0.5" />}
                </span>
              );
            })}
          </div>
        )}
        {days.map((day, i) => {
          const n = view.bars.filter((p) => p.lane >= LANES && p.a <= day && day <= p.b).length;
          return n ? (
            <div key={`m${day}`} aria-hidden className="pointer-events-none z-10 pb-0.5 text-center text-[9px] leading-tight text-muted" style={{ gridColumn: i + 1, gridRow: -2 }}>
              +{n}
            </div>
          ) : null;
        })}
      </div>
    </div>
  );
}

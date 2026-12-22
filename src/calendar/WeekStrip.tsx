import { useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { MemberBadge } from "../components/MemberBadge";
import { bannerArt } from "../gacha/catalog";
import type { Today } from "../home/calendar";
import { birthdayOf, daysCovered, daysName, formatD, monthOfDay, packDays, todayIn, weekday, ymd, type Day } from "./model";
import { bannerInGrid, DEFAULT_FILTER } from "./filters";
import { collectDays, dayLabel, shownBanners, type CalendarData } from "./days";

const BASE = import.meta.env.BASE_URL;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Rows of bars for the banners opening or closing in the week, before "+N". */
const LANES = 3;
const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";

/**
 * A day's lives as a tile two days wide (a seventh of a phone's width made a With×MEETS thumbnail too small to read),
 * in the first row with room: from that day on, unless the next day has lives of its own, then up to it from the day
 * before (Sunday's and Monday's side by side), else whichever of the two fits.
 */
function placeTiles<T>(lo: Day, hi: Day, livesOn: (day: Day) => T[]) {
  const rows: Set<Day>[] = [];
  const out: { day: Day; lives: T[]; a: Day; lane: number }[] = [];
  for (let day = lo; day <= hi; day++) {
    const lives = livesOn(day);
    if (!lives.length) continue;
    const right = day < hi ? day : null;
    const left = day > lo ? day - 1 : null;
    const order = (right !== null && !livesOn(day + 1).length ? [right, left] : [left, right]).filter((a): a is Day => a !== null);
    for (let lane = 0; ; lane++) {
      const row = (rows[lane] ??= new Set());
      const a = order.find((x) => !row.has(x) && !row.has(x + 1));
      if (a === undefined) continue;
      row.add(a).add(a + 1);
      out.push({ day, lives, a, lane });
      break;
    }
  }
  return out;
}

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
    const placed = packDays(banners.filter((x) => bannerInGrid(x.item, DEFAULT_FILTER)), lo, hi);
    const items = collectDays(data, banners, lo, hi, DEFAULT_FILTER);
    const tiles = placeTiles(lo, hi, (day) => items.get(day)?.lives ?? []);
    // the banners on all seven days share one bar of their art; the ones opening or closing in the week get their own
    const allWeek = placed.filter((p) => p.a <= lo && p.b >= hi).map((p) => p.item);
    const bars = packDays(
      placed.filter((p) => p.a > lo || p.b < hi).map((p) => ({ item: p.item, a: p.a, b: p.b })),
      lo,
      hi,
    );
    return { placed, items, tiles, allWeek, bars };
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
              href={off ? undefined : `${BASE}calendar.html?d=${formatD(monthOfDay(day), day)}`}
              aria-label={dayLabel(day, view.items.get(day), view.placed)}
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
          return (
            <div
              key={`l${day}`}
              aria-hidden
              className={`pointer-events-none relative z-10 min-w-0 pt-1 ${day === a ? "pl-0.5 pr-px" : "pl-px pr-0.5"}`}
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
              {lives.length > 1 && (
                <span className={`absolute bottom-0.5 rounded-sm bg-ink/85 px-1 text-[10px] leading-tight tabular-nums ${day === a ? "right-px" : "right-0.5"}`}>{lives.length}</span>
              )}
            </div>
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
          // in one row where they fit at up to 60 px (on a phone), smaller in the 320 px column beside the concerts
          <div
            aria-hidden
            className="pointer-events-none z-10 my-px grid gap-1 border-y border-line bg-surface p-[3px]"
            style={{ gridColumn: "1 / -1", gridRow: allWeekRow, gridTemplateColumns: `repeat(${Math.min(view.allWeek.length, 7)}, minmax(0, 60px))` }}
          >
            {view.allWeek.map((b) => (
              <img key={b.id} src={assetUrl(bannerArt(b.id))} alt="" loading="lazy" decoding="async" className="w-full rounded-[2px]" style={{ aspectRatio: "480 / 168" }} />
            ))}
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

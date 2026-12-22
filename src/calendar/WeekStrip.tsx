import { useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { MemberBadge } from "../components/MemberBadge";
import type { LiveIndexEntry } from "../live/LiveBrowser";
import type { HomeCalendar, Today } from "../home/calendar";
import { bannerSpan, daysCovered, daysName, formatD, jstDay, monthOfDay, packDays, todayIn, weekday, ymd, type Day, type GachaCalendar } from "./model";
import { bannerInGrid, bannerShown, birthdayShown, DEFAULT_FILTER, liveShown } from "./filters";
import { bannerArt } from "../gacha/catalog";
import { birthdayOf, dayLabel } from "./MonthGrid";
import type { DayItems } from "./DayPanel";

const BASE = import.meta.env.BASE_URL;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Rows of banners before "+N", as the calendar's wide grid (one week has the height for its banners' art, where the
 * phone's month grid draws thin bars). */
const LANES = 4;
const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";

/**
 * The front page's mini calendar (This week, beta only while the calendar is; docs/ui.md "Calendar"): seven days in
 * the calendar's look (the date, birthdays, a live's thumbnail, the banners as bars of their art), today in the middle (the days
 * This week lists) in the latest year the game ran it. ‹ › or a swipe step a week; a day opens the calendar on it. With
 * the calendar's default filter.
 */
export function WeekStrip({ cal, lives, home, today: [y, m, d] }: {
  cal: GachaCalendar;
  lives: LiveIndexEntry[];
  home: HomeCalendar | null;
  today: Today;
}) {
  const [weeks, setWeeks] = useState(0);
  const range = useMemo(() => {
    const { first, last } = daysCovered(cal, lives.flatMap((l) => (l.liveStart ? [l.liveStart] : [])));
    return { first, last, today: todayIn([y, m, d], first, last) };
  }, [cal, lives, y, m, d]);
  const lo = range.today - 3 + 7 * weeks;
  const hi = lo + 6;

  const view = useMemo(() => {
    const placed = packDays(
      cal.banners
        .filter((b) => bannerShown(b, DEFAULT_FILTER) && bannerInGrid(b, DEFAULT_FILTER))
        .map((b) => {
          const [a, z] = bannerSpan(b, cal.serviceEnd);
          return { item: b, a, b: z };
        }),
      lo,
      hi,
    );
    const items = new Map<Day, DayItems>();
    const at = (day: Day) => {
      let it = items.get(day);
      if (!it) items.set(day, (it = { births: [], lives: [], starts: [], lasts: [], term: null }));
      return it;
    };
    for (let day = lo; day <= hi; day++) {
      const [, mm, dd] = ymd(day);
      for (const b of home?.birthdays ?? []) {
        // from when she was in the game, as the calendar
        const from = cal.joined[b.c];
        if (b.month === mm && b.day === dd && birthdayShown(b.c, DEFAULT_FILTER) && (!from || day >= jstDay(from))) at(day).births.push(b);
      }
    }
    for (const l of lives) {
      if (!l.liveStart || !liveShown(l, DEFAULT_FILTER)) continue;
      const day = jstDay(l.liveStart);
      if (day >= lo && day <= hi) at(day).lives.push(l);
    }
    for (const it of items.values()) it.lives.sort((a, b) => a.liveStart!.localeCompare(b.liveStart!));
    return { placed, items };
  }, [cal, lives, home, lo, hi]);

  const canBack = lo > range.first;
  const canOn = hi < range.last;
  const step = (n: number) => {
    if ((n < 0 && canBack) || (n > 0 && canOn)) setWeeks((w) => w + n);
  };
  const used = Math.min(LANES, Math.max(0, ...view.placed.map((p) => p.lane + 1)));
  const days = Array.from({ length: 7 }, (_, i) => lo + i);
  const hasLives = days.some((day) => view.items.get(day)?.lives.length);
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
          gridTemplateRows: `auto ${hasLives ? "auto" : "0px"} ${used ? `repeat(${used}, 24px)` : ""} minmax(12px, auto)`,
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
          return (
            <div key={`h${day}`} aria-hidden className="pointer-events-none z-10 flex min-w-0 flex-col items-center px-0.5 pt-1" style={{ gridColumn: i + 1, gridRow: 1 }}>
              <span className="text-[10px] leading-none text-muted">{WEEKDAYS[weekday(day)]}</span>
              <span className={`mt-1 text-xs tabular-nums leading-none ${day === range.today ? "font-medium text-action underline decoration-2 underline-offset-[3px]" : ""}`}>{date}</span>
              {/* a fixed height, so a birthday doesn't push its day's bars below the others' */}
              <span className="mt-0.5 flex h-[14px] -space-x-1">
                {it?.births.map((b) => <MemberBadge key={b.c} characterId={b.c} size={14} decorative />)}
              </span>
            </div>
          );
        })}
        {days.map((day, i) => {
          const dayLives = view.items.get(day)?.lives ?? [];
          if (!dayLives.length) return null;
          const l = dayLives[0];
          return (
            <div key={`l${day}`} aria-hidden className="pointer-events-none relative z-10 min-w-0 px-0.5 pt-0.5" style={{ gridColumn: i + 1, gridRow: 2 }}>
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
              {dayLives.length > 1 && <span className="absolute bottom-0 right-0.5 rounded-sm bg-ink/85 px-0.5 text-[9px] leading-tight tabular-nums">{dayLives.length}</span>}
            </div>
          );
        })}
        {view.placed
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
                className={`pointer-events-none z-10 my-px flex h-[22px] min-w-0 items-center gap-1 overflow-hidden border border-line bg-surface text-[11px] leading-none ${
                  p.a >= lo ? "ml-0.5 rounded-l-[4px]" : ""
                } ${p.b <= hi ? "mr-0.5 rounded-r-[4px]" : ""}`}
                style={{ gridColumn: `${s - lo + 1} / span ${e - s + 1}`, gridRow: 3 + p.lane }}
              >
                {member !== null && <MemberBadge characterId={member} size={16} decorative className="ml-0.5 shrink-0" />}
                <img src={assetUrl(bannerArt(b.id))} alt="" loading="lazy" decoding="async" className="h-full shrink-0" style={{ aspectRatio: "480 / 168" }} />
                <span className="truncate pr-1 font-jp">{b.short}</span>
              </span>
            );
          })}
        {days.map((day, i) => {
          const n = view.placed.filter((p) => p.lane >= LANES && p.a <= day && day <= p.b).length;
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

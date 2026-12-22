import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { assetUrl } from "../remoteAssets";
import { bannerArt } from "../gacha/catalog";
import { MemberBadge } from "../components/MemberBadge";
import { MEMBER_NAMES_EN } from "../live/memberColors";
import { hiddenOn, monthFirst, monthLast, weekday, weekSegments, weeksOf, ymd, dateName, monthName, type CalendarBanner, type Day, type Month, type Placed } from "./model";
import type { DayItems } from "./DayPanel";

const BASE = import.meta.env.BASE_URL;
const WEEKDAYS = [["S", "Sunday"], ["M", "Monday"], ["T", "Tuesday"], ["W", "Wednesday"], ["T", "Thursday"], ["F", "Friday"], ["S", "Saturday"]];

export const gachaLink = (id: number) => `${BASE}gacha.html?g=${id}`;
/** A birthday banner's member: the one featured (`fm`) on a banner of the birthday type. */
export const birthdayOf = (b: CalendarBanner) => (b.limited.includes("birthday") && b.fm.length === 1 ? b.fm[0] : null);

/**
 * The month as a Sunday-first grid (docs/ui.md "Calendar"). Each day is a button in a `role="grid"` (arrow keys move,
 * Page Up / Down change month); what's drawn on it is decoration over the button, and the day's label says it in words.
 * Banners are bars in lanes packed for the month (model.ts `packLanes`): on a phone thin bars (`rich` false), from md up
 * the banner's own art and name, each a link to it. Days of the months either side are left blank.
 */
export function MonthGrid({ month, placed, items, selected, today, first, last, rich, hoverId, onHover, onSelect, onMonth }: {
  month: Month;
  placed: Placed<CalendarBanner>[];
  items: Map<Day, DayItems>;
  selected: Day | null;
  today: Day;
  first: Day;
  last: Day;
  rich: boolean;
  hoverId: number | null;
  onHover: (id: number | null, el?: HTMLElement) => void;
  onSelect: (day: Day) => void;
  onMonth: (delta: number, focus?: Day) => void;
}) {
  const lanes = rich ? 4 : 3;
  const lo = monthFirst(month);
  const hi = monthLast(month);
  const weeks = weeksOf(month);
  // roving focus: one day in the tab order, the selected one, else today, else the 1st
  const [focusDay, setFocusDay] = useState<Day>(selected ?? (today >= lo && today <= hi ? today : lo));
  const wantFocus = useRef(false);
  const buttons = useRef(new Map<Day, HTMLButtonElement>());
  useEffect(() => {
    setFocusDay((d) => (selected !== null && selected >= lo && selected <= hi ? selected : d >= lo && d <= hi ? d : today >= lo && today <= hi ? today : lo));
  }, [selected, lo, hi, today]);
  useEffect(() => {
    if (wantFocus.current) {
      wantFocus.current = false;
      buttons.current.get(focusDay)?.focus();
    }
  }, [focusDay]);
  const running = new Set(selected === null ? [] : placed.filter((p) => p.a <= selected && selected <= p.b).map((p) => p.item.id));

  const move = (to: Day) => {
    wantFocus.current = true;
    if (to < lo || to > hi) onMonth(to < lo ? -1 : 1, to);
    setFocusDay(to);
  };
  const onKey = (e: KeyboardEvent) => {
    const d = Number((e.target as HTMLElement).dataset.day);
    if (!Number.isFinite(d) || e.altKey || e.ctrlKey || e.metaKey) return;
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    let to: Day | null = null;
    if (e.key in step) to = d + step[e.key];
    else if (e.key === "Home") to = d - weekday(d);
    else if (e.key === "End") to = d + 6 - weekday(d);
    else if (e.key === "PageUp" || e.key === "PageDown") {
      const [y, m, dd] = ymd(d);
      const mo = y * 12 + m - 1 + (e.key === "PageUp" ? -1 : 1);
      to = Math.min(monthFirst(mo) + dd - 1, monthLast(mo));
    }
    if (to === null || to < first || to > last) return;
    e.preventDefault();
    move(to);
  };

  // a horizontal swipe over the grid changes month
  const touch = useRef<[number, number] | null>(null);

  return (
    <div
      role="grid"
      aria-label={monthName(month)}
      onKeyDown={onKey}
      onTouchStart={(e) => (touch.current = e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null)}
      onTouchEnd={(e) => {
        const t = touch.current;
        touch.current = null;
        if (!t) return;
        const dx = e.changedTouches[0].clientX - t[0];
        const dy = e.changedTouches[0].clientY - t[1];
        if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) onMonth(dx < 0 ? 1 : -1);
      }}
      className="select-none border-l border-t border-line"
    >
      <div role="row" className="grid grid-cols-7">
        {WEEKDAYS.map(([s, name], i) => (
          <div key={i} role="columnheader" aria-label={name} className="border-b border-r border-line py-1 text-center text-[11px] text-muted md:text-xs">
            <abbr title={name} className="no-underline">
              {rich ? name.slice(0, 3) : s}
            </abbr>
          </div>
        ))}
      </div>
      {weeks.map((sunday) => {
        const all = weekSegments(placed, sunday, month);
        const segs = all.filter((s) => s.row < lanes);
        const used = Math.min(lanes, Math.max(0, ...all.map((s) => s.row + 1)));
        const days = Array.from({ length: 7 }, (_, i) => sunday + i);
        const more = days.map((d, i) => (d >= lo && d <= hi ? hiddenOn(all, i, lanes) : 0));
        const hasLives = days.some((d) => d >= lo && d <= hi && items.get(d)?.lives.length);
        const laneH = rich ? 24 : 7;
        const style: CSSProperties = {
          gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
          gridTemplateRows: `auto ${hasLives ? "auto" : "0px"} ${used ? `repeat(${used}, ${laneH}px)` : ""} minmax(${rich ? 18 : 12}px, auto)`,
        };
        return (
          <div key={sunday} role="row" className="relative grid" style={style}>
            {days.map((d, i) => {
              const inMonth = d >= lo && d <= hi;
              const it = items.get(d);
              return (
                <div key={d} role="gridcell" aria-selected={inMonth ? selected === d : undefined} className="border-b border-r border-line" style={{ gridColumn: i + 1, gridRow: "1 / -1" }}>
                  {inMonth && (
                    <button
                      type="button"
                      ref={(el) => {
                        if (el) buttons.current.set(d, el);
                        else buttons.current.delete(d);
                      }}
                      data-day={d}
                      tabIndex={d === focusDay ? 0 : -1}
                      aria-label={dayLabel(d, it, placed)}
                      aria-current={d === today ? "date" : undefined}
                      onClick={() => {
                        setFocusDay(d);
                        onSelect(d);
                      }}
                      className={`block h-full min-h-11 w-full transition-colors hover:bg-surface focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-action ${
                        d < first || d > last ? "cursor-default opacity-40" : ""
                      }`}
                    />
                  )}
                </div>
              );
            })}
            {/* what's on each day, over its button */}
            {days.map((d, i) => {
              if (d < lo || d > hi) return null;
              const it = items.get(d);
              const [, , date] = ymd(d);
              return (
                <Over key={`h${d}`} col={i} row="1" className={`flex items-center gap-1 ${rich ? "px-1.5 pt-1" : "justify-center px-0.5 pt-1"}`}>
                  <span className={`tabular-nums leading-none ${rich ? "text-xs" : "text-[11px]"} ${d === today ? "font-medium text-action underline decoration-2 underline-offset-[3px]" : d < first || d > last ? "text-muted/50" : ""}`}>
                    {date}
                  </span>
                  {!!it?.births.length && (
                    <span className={`flex -space-x-1 ${rich ? "ml-auto" : ""}`}>
                      {it.births.map((b) => (
                        <MemberBadge key={b.c} characterId={b.c} size={rich ? 16 : 14} decorative />
                      ))}
                    </span>
                  )}
                </Over>
              );
            })}
            {days.map((d, i) => {
              const lives = d >= lo && d <= hi ? items.get(d)?.lives ?? [] : [];
              if (!lives.length) return null;
              const shown = rich ? lives.slice(0, 2) : lives.slice(0, 1);
              return (
                <Over key={`l${d}`} col={i} row="2" className={`relative grid gap-0.5 ${rich ? "px-1 pt-1" : "px-0.5 pt-0.5"} ${shown.length === 2 ? "grid-cols-2" : ""}`}>
                  {shown.map((l) =>
                    l.thumbnail ? (
                    <img
                      key={l.archiveId ?? l.name}
                      src={assetUrl(`/assets/${l.thumbnail}`)}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className={`aspect-video w-full rounded-[3px] bg-surface object-cover ${l.viewer ? "" : "opacity-50 grayscale"}`}
                    />
                    ) : (
                      <span key={l.archiveId ?? l.name} className="aspect-video w-full rounded-[3px] bg-surface" />
                    ),
                  )}
                  {!rich && lives.length > 1 && (
                    <span className="absolute bottom-0 right-0.5 rounded-sm bg-ink/85 px-0.5 text-[9px] leading-tight tabular-nums">{lives.length}</span>
                  )}
                </Over>
              );
            })}
            {segs.map((s) => {
              const b = s.p.item;
              const lit = running.has(b.id) || hoverId === b.id;
              const row = String(3 + s.row);
              const round = `${s.first ? (rich ? "ml-1 rounded-l-[4px]" : "ml-0.5 rounded-l-full") : ""} ${s.last ? (rich ? "mr-1 rounded-r-[4px]" : "mr-0.5 rounded-r-full") : ""}`;
              if (!rich) {
                return (
                  <span
                    key={`${b.id}-${sunday}`}
                    aria-hidden
                    className={`pointer-events-none z-10 my-[1px] h-[5px] ${round} ${lit ? "bg-action" : "bg-muted/45"}`}
                    style={{ gridColumn: `${s.col + 1} / span ${s.span}`, gridRow: row }}
                  />
                );
              }
              const member = birthdayOf(b);
              return (
                <a
                  key={`${b.id}-${sunday}`}
                  href={gachaLink(b.id)}
                  // the panel lists the same banners as links for the keyboard and screen readers
                  aria-hidden
                  tabIndex={-1}
                  onPointerEnter={(e) => e.pointerType === "mouse" && onHover(b.id, e.currentTarget)}
                  onPointerLeave={() => onHover(null)}
                  className={`z-10 my-px flex h-[22px] min-w-0 items-center gap-1 overflow-hidden border text-[11px] leading-none transition-colors ${round} ${
                    lit ? "border-action bg-[#1b2436]" : "border-line bg-surface hover:border-muted"
                  }`}
                  style={{ gridColumn: `${s.col + 1} / span ${s.span}`, gridRow: row }}
                >
                  {member !== null && <MemberBadge characterId={member} size={16} decorative className="ml-0.5" />}
                  <img src={assetUrl(bannerArt(b.id))} alt="" loading="lazy" decoding="async" className="h-full shrink-0" style={{ aspectRatio: "480 / 168" }} />
                  <span className="truncate pr-1 font-jp">{b.short}</span>
                </a>
              );
            })}
            {more.map((n, i) =>
              n ? (
                <Over key={`m${i}`} col={i} row="-2" className={`px-1 pb-0.5 text-muted ${rich ? "text-[11px]" : "text-center text-[9px] leading-tight"}`}>
                  +{n}
                  {rich ? " more" : ""}
                </Over>
              ) : null,
            )}
            {selected !== null && selected >= sunday && selected < sunday + 7 && selected >= lo && selected <= hi && (
              <span aria-hidden className="pointer-events-none z-20 outline outline-2 -outline-offset-1 outline-action" style={{ gridColumn: selected - sunday + 1, gridRow: "1 / -1" }} />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Decoration over a day's button (hidden from screen readers; the button's label says it). */
function Over({ col, row, className, children }: { col: number; row: string; className?: string; children: ReactNode }) {
  return (
    <div aria-hidden className={`pointer-events-none z-10 min-w-0 ${className ?? ""}`} style={{ gridColumn: col + 1, gridRow: row }}>
      {children}
    </div>
  );
}

/** "20 December 2025: 1 With×MEETS, 3 banners, Megumi's birthday" */
export function dayLabel(d: Day, it: DayItems | undefined, placed: Placed<CalendarBanner>[]): string {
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

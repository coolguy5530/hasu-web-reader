import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Filter, X } from "lucide-react";
import { assetUrl, dataUrl } from "../remoteAssets";
import { HomeLink } from "../components/HomeLink";
import { PHONE_BAR_SPACE, useSiteNav } from "../home/HomeNav";
import { MemberBadge } from "../components/MemberBadge";
import { Popup, RadioRow, SectionLabel } from "../components/GamePopup";
import { bannerArt, MEMBER_ORDER, type LimitedType } from "../gacha/catalog";
import { KINDS, LIMITED, NAMES_EN } from "../gacha/listState";
import { STRINGS } from "../gacha/strings";
import { loadLiveIndex, type LiveIndexEntry } from "../live/LiveBrowser";
import { jstToday, type HomeCalendar } from "../home/calendar";
import {
  alwaysOn, bannerSpan, formatD, jstDay, monthFirst, monthLast, monthName, monthOfDay, monthYm, packLanes, parseD, period,
  shortMonth, termOfMonth, termStartingOn, termsIn, todayIn, type CalendarBanner, type Day, type GachaCalendar, type Month,
} from "./model";
import { bannerInGrid, bannerShown, birthdayShown, DEFAULT_FILTER, filterFromUrl, filterToUrl, isFiltering, liveShown, type CalendarFilter, type Show } from "./filters";
import { MonthGrid } from "./MonthGrid";
import { AlwaysOn, DayEntry, isEmpty, type DayItems } from "./DayPanel";

/**
 * The calendar (calendar.html; docs/ui.md "Calendar"): the gacha banners, Fes×LIVE and With×MEETS and the members'
 * birthdays, a month at a time, in Japan's days. The address holds the month or day (`?d=2025-12`, `?d=2025-12-20`) and
 * the filters (filters.ts): a month change replaces the entry, opening a day adds one, so Back closes the day.
 */

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action";
const ICON_BUTTON = `flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface hover:text-fg disabled:opacity-30 disabled:hover:bg-transparent ${FOCUS}`;
const T = STRINGS.en;

function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const update = () => setOn(mq.matches);
    mq.addEventListener("change", update);
    update();
    return () => mq.removeEventListener("change", update);
  }, [query]);
  return on;
}

async function fetchJson<T>(file: string): Promise<T> {
  const r = await fetch(dataUrl(file));
  if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`);
  return r.json() as Promise<T>;
}

interface Data {
  cal: GachaCalendar;
  lives: LiveIndexEntry[];
  home: HomeCalendar | null;
}

function readUrl() {
  const p = new URLSearchParams(location.search);
  return { d: parseD(p.get("d")), filter: filterFromUrl(p) };
}

export default function CalendarPage() {
  const nav = useSiteNav(null);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const initial = useMemo(readUrl, []);
  const [month, setMonth] = useState<Month | null>(initial.d?.month ?? null);
  const [day, setDay] = useState<Day | null>(initial.d?.day ?? null);
  const [filter, setFilter] = useState<CalendarFilter>(initial.filter);
  const [draft, setDraft] = useState<CalendarFilter | null>(null);
  const [picker, setPicker] = useState(false);
  const [hover, setHover] = useState<{ id: number; rect: DOMRect } | null>(null);
  const rich = useMedia("(min-width: 768px)");
  const side = useMedia("(min-width: 1024px)");
  const gridRef = useRef<HTMLDivElement>(null);
  // whether the open day added the history entry we're on (then ✕ goes Back, as the phone's Back button does)
  const pushed = useRef(false);

  useEffect(() => {
    setError(null);
    Promise.all([
      fetchJson<GachaCalendar>("gacha_calendar.json"),
      loadLiveIndex().then((f) => f.lives),
      // the birthdays and the lives' "from the start" times: the calendar works without them
      fetchJson<HomeCalendar>("home_calendar.json").catch(() => null),
    ]).then(([cal, lives, home]) => setData({ cal, lives: lives.filter((l) => l.liveStart), home }), (e) => setError(String(e?.message ?? e)));
  }, [attempt]);

  // the days the calendar covers: the first banner or live to the end of service
  const range = useMemo(() => {
    if (!data) return null;
    const first = Math.min(...data.cal.banners.map((b) => jstDay(b.start)), ...data.lives.map((l) => jstDay(l.liveStart!)));
    const last = Math.max(jstDay(data.cal.serviceEnd), ...data.lives.map((l) => jstDay(l.liveStart!)));
    return { first, last, today: todayIn(jstToday(), first, last) };
  }, [data]);
  const shownMonth = range ? Math.min(Math.max(month ?? monthOfDay(range.today), monthOfDay(range.first)), monthOfDay(range.last)) : null;

  const writeUrl = useCallback((mo: Month, d: Day | null, f: CalendarFilter, push: boolean) => {
    const p = new URLSearchParams();
    p.set("d", formatD(mo, d));
    filterToUrl(f, p);
    // commas as they are, so a shared link reads ?d=2025-12&show=g,f,w
    const url = `${location.pathname}?${p.toString().replace(/%2C/g, ",")}`;
    if (push) history.pushState(null, "", url);
    else history.replaceState(null, "", url);
  }, []);

  useEffect(() => {
    const onPop = () => {
      pushed.current = false;
      const { d, filter: f } = readUrl();
      setMonth(d?.month ?? null);
      setDay(d?.day ?? null);
      setFilter(f);
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);

  const goMonth = useCallback(
    (mo: Month) => {
      if (!range) return;
      const m = Math.min(Math.max(mo, monthOfDay(range.first)), monthOfDay(range.last));
      setMonth(m);
      setDay(null);
      setHover(null);
      pushed.current = false;
      writeUrl(m, null, filter, false);
    },
    [range, filter, writeUrl],
  );

  const selectDay = (d: Day | null) => {
    if (shownMonth === null) return;
    const mo = d === null ? shownMonth : monthOfDay(d);
    // opening a day adds a history entry (Back closes it); moving to another day replaces it
    const push = d !== null && day === null;
    writeUrl(mo, d, filter, push);
    if (push) pushed.current = true;
    if (d === null) pushed.current = false;
    setMonth(mo);
    setDay(d);
  };
  // Back or ✕ on a day: on a phone, back up to the grid
  const closeDay = () => {
    if (day === null) return;
    if (pushed.current) history.back();
    else selectDay(null);
  };

  // a phone's list: the day opened scrolls into view (a shared day link too, once the list is there); closed, the grid
  const prevDay = useRef<Day | null | undefined>(undefined);
  const ready = data !== null;
  useEffect(() => {
    if (!ready) return;
    const was = prevDay.current;
    prevDay.current = day;
    if (side || was === day) return;
    const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    if (day !== null) document.getElementById(`day-${day}`)?.scrollIntoView({ behavior, block: "start" });
    else if (was != null) gridRef.current?.scrollIntoView({ behavior, block: "start" });
  }, [day, side, ready]);

  // ← → change month on a desktop, unless the focus is somewhere that uses them; Esc closes the day (the grid too)
  const onKeyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  onKeyRef.current = (e: KeyboardEvent) => {
    if (shownMonth === null || picker || draft || e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select, [role=dialog]")) return;
    if (e.key === "Escape" && day !== null) closeDay();
    else if (t.closest("[role=grid]")) return;
    else if (e.key === "ArrowLeft") goMonth(shownMonth - 1);
    else if (e.key === "ArrowRight") goMonth(shownMonth + 1);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => onKeyRef.current(e);
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  // the month's banners, lanes and days
  const view = useMemo(() => {
    if (!data || shownMonth === null) return null;
    const { cal, lives, home } = data;
    const lo = monthFirst(shownMonth);
    const hi = monthLast(shownMonth);
    const banners = cal.banners
      .filter((b) => bannerShown(b, filter))
      .map((b) => {
        const [a, z] = bannerSpan(b, cal.serviceEnd);
        return { item: b, a, b: z };
      });
    const grid = banners.filter((x) => bannerInGrid(x.item, filter));
    const placed = packLanes(grid, shownMonth);
    const always = banners.filter((x) => !bannerInGrid(x.item, filter) && x.a <= hi && x.b >= lo);
    const items = new Map<Day, DayItems>();
    const at = (d: Day) => {
      let it = items.get(d);
      if (!it) items.set(d, (it = { births: [], lives: [], starts: [], lasts: [], term: null }));
      return it;
    };
    const [, m] = monthYm(shownMonth);
    for (const b of home?.birthdays ?? []) {
      const d = monthFirst(shownMonth) + b.day - 1;
      // from when she was in the game (no birthday for Izumi in 2023)
      const from = cal.joined[b.c];
      if (b.month === m && birthdayShown(b.c, filter) && (!from || d >= jstDay(from))) at(d).births.push(b);
    }
    for (const l of lives) {
      const d = jstDay(l.liveStart!);
      if (d >= lo && d <= hi && liveShown(l, filter)) at(d).lives.push(l);
    }
    for (const x of banners) {
      if (x.a >= lo && x.a <= hi) at(x.a).starts.push(x.item);
      if (x.item.end && x.b >= lo && x.b <= hi) at(x.b).lasts.push(x.item);
    }
    for (let d = lo; d <= hi; d++) {
      const t = termStartingOn(cal.terms, d);
      if (t) at(d).term = t;
    }
    for (const it of items.values()) {
      it.lives.sort((a, b) => a.liveStart!.localeCompare(b.liveStart!));
      it.starts.sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id);
    }
    return { lo, hi, banners, placed, always, items };
  }, [data, shownMonth, filter]);

  const running = (d: Day) => view?.banners.filter((x) => x.a <= d && d <= x.b && bannerInGrid(x.item, filter)).map((x) => x.item) ?? [];
  const alwaysOnDay = (d: Day) => view?.banners.filter((x) => x.a <= d && d <= x.b && !bannerInGrid(x.item, filter)).map((x) => x.item) ?? [];

  if (error || !data || !range || shownMonth === null || !view) {
    return (
      <div
        className="min-h-screen bg-ink text-fg supports-[height:100dvh]:min-h-dvh"
        style={nav.wide ? undefined : { paddingBottom: PHONE_BAR_SPACE }}
      >
        {nav.header}
        <div className="px-4 py-6">
          <div className="flex items-center gap-2">
            <HomeLink className={ICON_BUTTON} />
            <h1 className="text-xl font-medium">Calendar</h1>
          </div>
          <p role="status" className="mt-6 text-sm text-muted">
            {error ? (
              <>
                Couldn’t load the calendar: {error}.{" "}
                <button type="button" onClick={() => setAttempt((n) => n + 1)} className="text-fg underline underline-offset-2">
                  Try again
                </button>
              </>
            ) : (
              "Loading…"
            )}
          </p>
        </div>
        {nav.phoneBar}
        {nav.menu}
      </div>
    );
  }

  const terms = termsIn(data.cal.terms, view.lo, view.hi).map((t) => t.name);
  const firstMonth = monthOfDay(range.first);
  const lastMonth = monthOfDay(range.last);
  const selected = day !== null && day >= view.lo && day <= view.hi ? day : null;
  const listDays: Day[] = [];
  for (let d = view.lo; d <= view.hi; d++) if (!isEmpty(view.items.get(d)) || d === selected) listDays.push(d);
  const hoverBanner = hover ? data.cal.banners.find((b) => b.id === hover.id) : null;

  const monthList = (
    <div>
      <AlwaysOn banners={view.always.map((x) => x.item)} className="mb-5" />
      {listDays.length ? (
        <div className="space-y-6">
          {listDays.map((d) => (
            <DayEntry
              key={d}
              day={d}
              it={view.items.get(d)}
              home={data.home}
              {...(d === selected ? { running: running(d), onClose: closeDay } : {})}
            />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted">Nothing this month{isFiltering(filter) ? " with this filter" : ""}.</p>
      )}
    </div>
  );

  return (
    <div
      className="min-h-screen bg-ink pb-16 text-fg supports-[height:100dvh]:min-h-dvh"
      style={nav.wide ? undefined : { paddingBottom: `calc(${PHONE_BAR_SPACE} + 4rem)` }}
    >
      {nav.header}
      <div className="mx-auto max-w-[1440px] px-3 sm:px-5 lg:px-6">
        <header className="pb-3 pt-3 md:pt-6">
          <div className="flex items-center gap-1">
            <HomeLink className={`-ml-2 ${ICON_BUTTON}`} />
            <h1 className="text-xl font-medium">Calendar</h1>
            <button
              type="button"
              onClick={() => setDraft(filter)}
              className={`ml-auto flex h-11 items-center gap-1.5 rounded-md px-3 text-sm transition-colors hover:bg-surface ${isFiltering(filter) ? "text-action" : "text-muted hover:text-fg"} ${FOCUS}`}
            >
              <Filter className="h-4 w-4" aria-hidden fill={isFiltering(filter) ? "currentColor" : "none"} />
              Filter
            </button>
          </div>
          <div className="mt-2 flex items-center gap-1">
            <button type="button" onClick={() => goMonth(shownMonth - 1)} disabled={shownMonth <= firstMonth} aria-label="Previous month" className={`-ml-2 ${ICON_BUTTON}`}>
              <ChevronLeft className="h-5 w-5" aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => setPicker(true)}
              aria-haspopup="dialog"
              className={`flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-left hover:bg-surface ${FOCUS}`}
            >
              <span className="flex min-w-0 flex-col leading-tight sm:flex-row sm:items-baseline sm:gap-2">
                <span className="whitespace-nowrap text-base font-medium xs:text-lg" aria-live="polite">
                  {monthName(shownMonth)}
                </span>
                {terms.length > 0 && (
                  <span lang="ja" className="font-jp text-xs text-muted sm:text-sm">
                    {terms.join(" → ")}
                  </span>
                )}
              </span>
              <ChevronDown className="hidden h-4 w-4 shrink-0 text-muted xs:block" aria-hidden />
            </button>
            <button type="button" onClick={() => goMonth(shownMonth + 1)} disabled={shownMonth >= lastMonth} aria-label="Next month" className={ICON_BUTTON}>
              <ChevronRight className="h-5 w-5" aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => selectDay(range.today)}
              title="This day in the latest year the game ran it"
              className={`ml-auto h-11 shrink-0 rounded-md border border-line px-2.5 text-sm hover:bg-surface xs:px-3 ${FOCUS}`}
            >
              Today
            </button>
          </div>
        </header>

        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start lg:gap-6">
          <div ref={gridRef} className="-mx-3 scroll-mt-2 sm:mx-0">
            <MonthGrid
              month={shownMonth}
              placed={view.placed}
              items={view.items}
              selected={selected}
              today={range.today}
              first={range.first}
              last={range.last}
              rich={rich}
              hoverId={hover?.id ?? null}
              onHover={(id, el) => setHover(id !== null && el ? { id, rect: el.getBoundingClientRect() } : null)}
              onSelect={(d) => (d === selected && !side ? closeDay() : selectDay(d))}
              onMonth={(delta) => goMonth(shownMonth + delta)}
            />
            {data.cal.undated.length > 0 && filter.show.includes("g") && (
              <p className="mt-2 px-3 text-xs text-muted sm:px-0">
                Not on the calendar: {data.cal.undated.map((b) => b.short).join(" · ")} (the game’s data lost their dates).
              </p>
            )}
          </div>
          <aside className="mt-8 lg:sticky lg:top-[72px] lg:mt-0 lg:max-h-[calc(100dvh-5.5rem)] lg:overflow-y-auto lg:pr-1 [scrollbar-width:thin]">
            {side && selected !== null ? (
              <DayEntry day={selected} it={view.items.get(selected)} home={data.home} running={running(selected)} always={alwaysOnDay(selected)} full onClose={closeDay} />
            ) : (
              <>
                {side && <h2 className="mb-3 text-lg font-medium">{monthName(shownMonth)}</h2>}
                {monthList}
              </>
            )}
          </aside>
        </div>
      </div>

      {hover && hoverBanner && <BannerPopover rect={hover.rect} b={hoverBanner} />}
      {picker && (
        <MonthPicker
          data={data}
          first={firstMonth}
          last={lastMonth}
          current={shownMonth}
          onPick={(mo) => {
            setPicker(false);
            goMonth(mo);
          }}
          onClose={() => setPicker(false)}
        />
      )}
      {draft && (
        <div className="fixed inset-0 z-50">
          <FilterDialog
            draft={draft}
            setDraft={setDraft}
            onCancel={() => setDraft(null)}
            onOk={() => {
              setFilter(draft);
              writeUrl(shownMonth, selected, draft, false);
              // the entry before the day's has the old filter: ✕ mustn't go Back to it
              pushed.current = false;
              setDraft(null);
            }}
          />
        </div>
      )}
      {nav.phoneBar}
      {nav.menu}
    </div>
  );
}

/** A bar's banner on hover (a mouse): its art and dates. */
function BannerPopover({ rect, b }: { rect: DOMRect; b: CalendarBanner }) {
  const W = 288;
  const left = Math.min(Math.max(8, rect.left), innerWidth - W - 8);
  const below = rect.bottom + 180 < innerHeight;
  return (
    <div
      role="tooltip"
      className="pointer-events-none fixed z-50 rounded-lg border border-line bg-surface p-2 shadow-2xl"
      style={{ left, width: W, ...(below ? { top: rect.bottom + 6 } : { bottom: innerHeight - rect.top + 6 }) }}
    >
      <img src={assetUrl(bannerArt(b.id))} alt="" className="w-full rounded-md" style={{ aspectRatio: "480 / 168" }} />
      <p className="mt-1.5 font-jp text-sm leading-snug">{b.title}</p>
      <p className="text-xs tabular-nums text-muted">{period(b)}</p>
    </div>
  );
}

/**
 * The months by school year (期, as generations.tsv switched them; a month goes to the year holding most of it), April
 * first, each row's months in their columns. Months with no banner or live are off.
 */
function MonthPicker({ data, first, last, current, onPick, onClose }: {
  data: Data;
  first: Month;
  last: Month;
  current: Month;
  onPick: (mo: Month) => void;
  onClose: () => void;
}) {
  const rows = useMemo(() => {
    const busy = new Set<Month>();
    for (const b of data.cal.banners) {
      const [a, z] = bannerSpan(b, data.cal.serviceEnd);
      if (!alwaysOn(b)) for (let mo = monthOfDay(a); mo <= monthOfDay(z); mo++) busy.add(mo);
    }
    for (const l of data.lives) busy.add(monthOfDay(jstDay(l.liveStart!)));
    const out: { label: string; years: string; months: Month[] }[] = [];
    for (let mo = first; mo <= last; mo++) {
      const t = termOfMonth(data.cal.terms, mo);
      const label = t?.name ?? String(monthYm(mo)[0]);
      // a new row at each school year, and each April (rows run April to March)
      if (!out.length || out[out.length - 1].label !== label || mo % 12 === 3) out.push({ label, years: "", months: [] });
      out[out.length - 1].months.push(mo);
    }
    for (const r of out) {
      const ys = [...new Set(r.months.map((m) => monthYm(m)[0]))];
      r.years = ys.length > 1 ? `${ys[0]}–${String(ys[ys.length - 1]).slice(2)}` : String(ys[0]);
      // past the last school year the row is labelled by its year already
      if (r.years === r.label) r.years = "";
    }
    return { rows: out, busy };
  }, [data, first, last]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    (ref.current?.querySelector("[aria-current=true]") as HTMLElement | null)?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-3 pt-16" onClick={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Choose a month"
        onClick={(e) => e.stopPropagation()}
        className="max-h-full w-full max-w-3xl overflow-y-auto rounded-xl border border-line bg-surface p-3 shadow-2xl sm:p-4"
      >
        <div className="flex items-center">
          <h2 className="text-base font-medium">Choose a month</h2>
          <button type="button" onClick={onClose} aria-label="Close" className={`-mr-2 ml-auto ${ICON_BUTTON}`}>
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <div className="mt-2 space-y-4">
          {rows.rows.map((r) => (
            <div key={`${r.label}-${r.months[0]}`} className="sm:flex sm:items-start sm:gap-3">
              <div className="mb-1 flex items-baseline gap-2 sm:mb-0 sm:w-20 sm:shrink-0 sm:flex-col sm:gap-0 sm:pt-2.5">
                <span lang="ja" className="font-jp text-sm">
                  {r.label}
                </span>
                <span className="text-xs tabular-nums text-muted">{r.years}</span>
              </div>
              <div className="grid flex-1 grid-cols-6 gap-1 sm:grid-cols-12">
                {r.months.map((mo) => {
                  const on = rows.busy.has(mo);
                  return (
                    <button
                      key={mo}
                      type="button"
                      disabled={!on}
                      aria-current={mo === current}
                      aria-label={monthName(mo)}
                      onClick={() => onPick(mo)}
                      className={`h-11 rounded-md text-sm transition-colors disabled:text-muted/40 enabled:hover:bg-ink ${FOCUS} ${
                        mo === current ? "outline outline-2 -outline-offset-2 outline-action" : ""
                      }`}
                    >
                      {shortMonth(mo)}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const SHOW_ROWS: [Show, string][] = [
  ["g", "Gacha banners"],
  ["a", "Always-on banners in the grid"],
  ["f", "Fes×LIVE"],
  ["w", "With×MEETS"],
  ["l", "Lives not in the viewer"],
  ["b", "Birthdays"],
];

/** The archive list's popup (the game's ArchiveFilterPopup look): what to show, the banner kind and limited type, members. */
function FilterDialog({ draft, setDraft, onCancel, onOk }: {
  draft: CalendarFilter;
  setDraft: (f: CalendarFilter) => void;
  onCancel: () => void;
  onOk: () => void;
}) {
  const toggle = <K,>(list: K[], v: K) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  return (
    <Popup title="Filter" labels={T} onCancel={onCancel} onReset={() => setDraft(DEFAULT_FILTER)} onOk={onOk}>
      <SectionLabel>Show</SectionLabel>
      <div className="grid grid-cols-1 gap-x-3 xs:grid-cols-2">
        {SHOW_ROWS.map(([s, label]) => (
          <label key={s} className="flex min-h-9 cursor-pointer items-center gap-2 text-xs text-slate-200">
            <input type="checkbox" className="game-check" checked={draft.show.includes(s)} onChange={() => setDraft({ ...draft, show: toggle(draft.show, s) })} />
            {label}
          </label>
        ))}
      </div>
      <SectionLabel>{T.kindSection}</SectionLabel>
      <RadioRow label={T.kind} value={draft.kind} onChange={(kind) => setDraft({ ...draft, kind })} options={KINDS.map((value) => ({ value, label: value ? T.kinds[value] : T.any }))} />
      <RadioRow
        label={T.limited}
        value={draft.limited}
        onChange={(limited) => setDraft({ ...draft, limited })}
        options={(["", ...LIMITED] as (LimitedType | "")[]).map((value) => ({ value, label: value ? T.limiteds[value] : T.any }))}
      />
      <SectionLabel>Members</SectionLabel>
      <p className="mb-1 text-[11px] text-slate-400">Any of them: in the live, featured on the banner, her birthday.</p>
      <div className="flex flex-wrap gap-1 pb-1">
        {MEMBER_ORDER.map((m) => {
          const on = draft.members.includes(m);
          return (
            <button
              key={m}
              type="button"
              aria-pressed={on}
              title={NAMES_EN[m]}
              aria-label={NAMES_EN[m]}
              onClick={() => setDraft({ ...draft, members: toggle(draft.members, m) })}
              className={`flex h-11 w-11 items-center justify-center rounded-full ${on ? "outline outline-2 -outline-offset-2 outline-action" : "opacity-60 hover:opacity-100"} ${FOCUS}`}
            >
              <MemberBadge characterId={m} size={28} decorative />
            </button>
          );
        })}
      </div>
    </Popup>
  );
}

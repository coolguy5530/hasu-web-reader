import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { scrollCarouselTo } from "../components/scrollCarousel";
import type { StoryIndexPart, StoryIndexSeries } from "../types/storyIndex";

const BASE = import.meta.env.BASE_URL;
/** How long after the row's last scroll event it counts as settled (a swipe's momentum, a term's smooth jump). */
const SETTLE_MS = 150;
/** How long each chapter stays before the row moves on by itself. */
const AUTO_MS = 6000;
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/**
 * The front page's Story row: the chapters as the game's own cards (its 活動記録 screen: the main story's monthly cards,
 * then the special chapters' wide ones), each with its term and month and its title in Japanese and English, in order,
 * swiped sideways (arrows where the pointer is a mouse). Above it, the terms (102期 to 105期 with their school year, then
 * the two special chapters, "Specials") jump to their first card and mark the one the row is in. Under
 * it, the synopsis of the chapter the row is on (the game's Japanese; English by Hasu-KO where there is one): once the
 * row settles, the first card in full view, else the one a mouse points at or a term jumped to. "More" adds the
 * Japanese and the parts as the game's own part thumbnails (a frame from each), each opening its part; it closes when
 * the chapter changes, so the page below doesn't jump. A card opens the chapter's first part in the reader, the one
 * being read continues it (?resume=1); the heading opens the reader's chapter menu. The row starts at the chapter being
 * read, marked. The pictures load lazily.
 *
 * Like the montage above it (home/clips.tsx), the row moves on by itself: the next chapter every AUTO_MS, back to the
 * first after the last. Not with reduced motion (it starts paused), and it waits while it's off screen or the tab is
 * hidden, while a mouse is over it, a finger on it or keyboard focus in it, and while More is open; a swipe, a term or a
 * card pointed at starts the count over.
 * The pause button stops it for good (the user asked for the movement, 2026-12-18; WCAG 2.2.2 asks for the button).
 */
export function StoryCarousel({ series, reading, summary, className, style }: {
  /** the chapters with a card, in order */
  series: StoryIndexSeries[];
  /** the chapter of the part left mid-way (readerLibrary.lastRead) */
  reading: number | null;
  /** "398 parts, 102期–105期, voiced and in 3D" */
  summary: string;
  className?: string;
  style?: CSSProperties;
}) {
  const row = useRef<HTMLOListElement>(null);
  const box = useRef<HTMLElement>(null);
  // whether there's more to either side, for the arrows
  const [ends, setEnds] = useState({ start: true, end: false });
  // the chapter the synopsis is about (null: the one being read, or the first), and whether More is open
  const [view, setView] = useState<{ id: number | null; more: boolean }>({ id: null, more: false });
  const shown = series.find((s) => s.id === view.id) ?? series.find((s) => s.id === reading) ?? series[0];
  // for the settle timer, which outlives the render that set it
  const shownId = useRef<number | null>(null);
  shownId.current = shown?.id ?? null;
  const settle = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(settle.current), []);
  const terms = useMemo(() => termsOf(series), [series]);
  const cardOf = (id: number) => row.current?.querySelector<HTMLElement>(`[data-series="${id}"]`) ?? null;
  /** Another chapter for the synopsis (More closes, so the page below keeps its place). */
  const pick = (id: number) => setView((v) => (v.id === id ? v : { id, more: false }));

  const measure = () => {
    const el = row.current;
    if (!el) return;
    const start = el.scrollLeft <= 1;
    const end = el.scrollLeft >= el.scrollWidth - el.clientWidth - 1;
    setEnds((e) => (e.start === start && e.end === end ? e : { start, end }));
  };
  /** Once the row settles: the chapter stays while its card is in full view, else it's the first card that is. */
  const follow = () => {
    const el = row.current;
    if (!el) return;
    const inView = (li: HTMLElement) => li.offsetLeft >= el.scrollLeft - 1 && li.offsetLeft + li.offsetWidth <= el.scrollLeft + el.clientWidth + 1;
    // the row was moved: the count starts over, whether or not the chapter changes
    setKick((k) => k + 1);
    const here = shownId.current != null ? cardOf(shownId.current) : null;
    if (here && inView(here)) return;
    const first = [...el.querySelectorAll<HTMLElement>("[data-series]")].find(inView);
    if (first) pick(Number(first.dataset.series));
  };
  const onScroll = () => {
    measure();
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(follow, SETTLE_MS);
  };
  // start at the chapter being read, before the first paint (the cards' sizes are fixed, so the layout is known)
  useLayoutEffect(() => {
    const el = row.current;
    const card = reading != null ? cardOf(reading) : null;
    if (el && card) scrollCarouselTo(el, card, "start", false);
    measure();
  }, [reading, series.length]);
  const page = (d: number) => {
    const el = row.current;
    if (el) el.scrollBy({ left: d * el.clientWidth * 0.8, behavior: matchMedia(REDUCED_MOTION).matches ? "auto" : "smooth" });
  };
  /**
   * A chapter's card to the row's start, for the synopsis (a term's first, or the next one by itself); the row then
   * settles with it in view, which the synopsis keeps.
   */
  const goTo = (s: StoryIndexSeries) => {
    const el = row.current;
    const card = cardOf(s.id);
    if (!el || !card) return;
    scrollCarouselTo(el, card, "start", true);
    pick(s.id);
  };
  // moving on by itself: whether it's on (the pause button), and what it waits for
  const [auto, setAuto] = useState(() => !matchMedia(REDUCED_MOTION).matches);
  const [hover, setHover] = useState(false);
  const [touching, setTouching] = useState(false);
  // bumped when the row is moved by hand (and once it settles after moving by itself): the count starts over
  const [kick, setKick] = useState(0);
  const [onScreen, setOnScreen] = useState(false);
  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0.25 });
    if (box.current) io.observe(box.current);
    const vis = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", vis);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", vis);
    };
  }, []);
  const moving = auto && !hover && !touching && !view.more && onScreen && visible && series.length > 1;
  // the next chapter after AUTO_MS, counted again whenever the chapter changes or the row is moved. Keyboard focus in
  // the row is looked at when it's due (tracking it would miss a focused link removed with More): then it waits again
  useEffect(() => {
    if (!moving || !shown) return;
    const t = window.setTimeout(() => {
      const active = document.activeElement;
      if (active && box.current?.contains(active) && active.matches(":focus-visible")) return setKick((k) => k + 1);
      goTo(series[(series.findIndex((s) => s.id === shown.id) + 1) % series.length]);
    }, AUTO_MS);
    return () => window.clearTimeout(t);
  }, [moving, shown?.id, series, kick]); // eslint-disable-line react-hooks/exhaustive-deps
  const arrow = "h-11 w-11 items-center justify-center rounded-md enabled:hover:text-fg disabled:opacity-30";
  const shownTerm = shown ? termKey(shown) : null;
  // the synopsis in English where there's a translation (102期 has none), the game's Japanese under it with More
  const en = shown?.descriptionEn || null;
  const lead = en ?? shown?.description;
  return (
    <section
      ref={box}
      className={className}
      style={style}
      onPointerEnter={(e) => e.pointerType === "mouse" && setHover(true)}
      onPointerLeave={() => setHover(false)}
      // touch events, not pointer ones: a pointer is cancelled as soon as the finger starts scrolling the row
      onTouchStart={() => setTouching(true)}
      onTouchEnd={() => setTouching(false)}
      onTouchCancel={() => setTouching(false)}
    >
      <div className="flex items-end gap-2">
        <a href={`${BASE}?menu=1`} className="group min-w-0 flex-1">
          <h2 className="flex items-baseline gap-2">
            <span className="text-lg font-semibold group-hover:underline group-hover:underline-offset-4">Story</span>
            <span className="font-jp text-sm text-muted">活動記録</span>
          </h2>
          <span className="mt-0.5 block text-sm text-muted">{summary}</span>
        </a>
        <div className="-mr-2 flex shrink-0 text-muted">
          {series.length > 1 && (
            <button type="button" onClick={() => setAuto((a) => !a)} aria-label={auto ? "Stop moving through the chapters" : "Move through the chapters"} className={`flex ${arrow}`}>
              {auto ? <Pause size={18} /> : <Play size={18} />}
            </button>
          )}
          {/* a mouse can't swipe: arrows where the pointer is fine */}
          <button type="button" onClick={() => page(-1)} disabled={ends.start} aria-label="Earlier chapters" className={`hidden [@media(pointer:fine)]:flex ${arrow}`}>
            <ChevronLeft size={20} />
          </button>
          <button type="button" onClick={() => page(1)} disabled={ends.end} aria-label="Later chapters" className={`hidden [@media(pointer:fine)]:flex ${arrow}`}>
            <ChevronRight size={20} />
          </button>
        </div>
      </div>

      {/* the terms, as the 活動記録 screen's year row (pills joined by a line, the reader's drawer copies it): a tap jumps
          to the term's first chapter; the term the row is in is filled. The special chapters stand apart */}
      {terms.length > 1 && (
        <div className="-mx-1 mt-3 flex items-start" role="group" aria-label="Jump to a term">
          {terms.map((t, i) => {
            const on = t.key === shownTerm;
            const joined = !!terms[i + 1]?.year;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => goTo(t.first)}
                aria-current={on ? "true" : undefined}
                className={`group flex min-h-11 flex-col items-center rounded-md pt-1 pb-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-action ${t.year ? "flex-1 basis-0" : "ml-1 flex-none px-0.5 xs:ml-2 xs:px-1"}`}
              >
                <span className="relative flex w-full justify-center">
                  {/* the line to the next term, from this pill's centre to the next one's (the years' tabs are equally wide) */}
                  {joined && <span aria-hidden className="absolute left-1/2 top-1/2 h-px w-full bg-line" />}
                  <span
                    className={`relative whitespace-nowrap rounded-full border px-1.5 py-px text-[11px] font-bold xs:px-2 xs:text-xs ${t.year ? "font-jp" : ""} ${
                      on ? "border-action bg-action text-ink" : "border-line bg-ink text-muted group-hover:border-muted group-hover:text-fg"
                    }`}
                  >
                    {t.label}
                  </span>
                </span>
                <span className="mt-0.5 text-[10px] tabular-nums text-muted">{t.sub}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* padded a little all round so the cards' outline (the chapter being read, keyboard focus) isn't clipped */}
      <ol
        ref={row}
        onScroll={onScroll}
        className="relative -mx-5 mt-3 flex snap-x snap-mandatory scroll-px-5 gap-3 overflow-x-auto px-5 py-1 [scrollbar-width:none] md:-mx-1 md:scroll-px-1 md:px-1 [&::-webkit-scrollbar]:hidden"
      >
        {series.map((s) => {
          const first = s.parts.find((p) => p.available);
          const here = s.id === reading;
          const wide = s.cardShape === "wide";
          const on = s.id === shown?.id;
          return (
            <li
              key={s.id}
              data-series={s.id}
              className={`shrink-0 snap-start ${wide ? "w-56" : "w-28"}`}
              // a mouse pointing at a card shows its synopsis (a tap opens the card anyway); the keyboard by focus
              onPointerEnter={(e) => e.pointerType === "mouse" && pick(s.id)}
              onFocus={(e) => e.target.matches(":focus-visible") && pick(s.id)}
            >
              <a href={here ? `${BASE}?resume=1` : first ? `${BASE}?story=${first.slug}` : `${BASE}?menu=1`} className="group block focus-visible:outline-none">
                <img
                  src={assetUrl(s.card!)}
                  alt=""
                  loading="lazy"
                  className={`w-full rounded-lg bg-surface object-cover group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-action ${wide ? "aspect-[1000/380]" : "aspect-[657/1115]"} ${here ? "outline outline-2 outline-offset-2 outline-action" : ""}`}
                />
                {/* the chapter the synopsis below is about, marked as the terms mark theirs */}
                <span className={`mt-2 block h-0.5 rounded-full ${on ? "bg-action" : "bg-transparent"}`} />
                <span className="mt-1.5 block text-xs text-muted">
                  {here ? <span className="font-medium text-action">Reading · </span> : null}
                  {s.yearText} {s.monthText}
                </span>
                <span lang="ja" className="mt-0.5 line-clamp-2 font-jp text-sm leading-snug group-hover:underline group-hover:underline-offset-4">
                  {s.title}
                </span>
                {s.titleEn && <span className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted">{s.titleEn}</span>}
              </a>
            </li>
          );
        })}
      </ol>

      {shown && lead && (
        <div className="mt-3 border-t border-line pt-3">
          <p className="text-xs text-muted">
            {[shown.yearText, shown.monthText].filter(Boolean).join(" ")} · {shown.parts.length} {shown.parts.length === 1 ? "part" : "parts"}
          </p>
          {/* three lines while closed, kept at three so the page doesn't jump between chapters */}
          <p lang={en ? "en" : "ja"} className={`mt-1 text-sm leading-snug ${en ? "" : "font-jp"} ${view.more ? "" : "line-clamp-3 min-h-[3lh]"}`}>
            {lead}
          </p>
          {view.more && (
            <>
              {en && (
                <p lang="ja" className="mt-2 font-jp text-sm leading-snug text-muted">
                  {shown.description}
                </p>
              )}
              <ol className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2">
                {shown.parts.map((p) => (
                  <li key={p.scriptId}>
                    <a
                      href={p.available ? `${BASE}?story=${p.slug}` : `${BASE}?menu=1`}
                      className="group block focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action"
                    >
                      <PartThumb part={p} lazy className="aspect-[828/238] w-full rounded-md" />
                      <span className="mt-1 block truncate text-xs text-muted group-hover:text-fg group-hover:underline group-hover:underline-offset-4">{p.label}</span>
                    </a>
                  </li>
                ))}
              </ol>
            </>
          )}
          <button
            type="button"
            onClick={() => setView((v) => ({ ...v, id: shown.id, more: !v.more }))}
            aria-expanded={view.more}
            className="-ml-2 mt-1 inline-flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-action hover:underline hover:underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-action"
          >
            {view.more ? "Less" : "More"}
          </button>
        </div>
      )}
    </section>
  );
}

const termKey = (s: StoryIndexSeries) => (s.segment === 0 ? `y${s.fiscalYear}` : `s${s.segment}`);

/**
 * The row's terms in order: the main story's years (102期 with its school year, 2022 from April), then the two special
 * chapters (AdvSeries segment 1, "Chapter PERENNIAL" and "Chapter BRIGHT SEEDS") as one, "Specials" (the user found
 * "Chapter" on its own unclear). Each with its first chapter, where its tab jumps.
 */
function termsOf(series: StoryIndexSeries[]) {
  const out: { key: string; label: string; sub: string; year: boolean; first: StoryIndexSeries }[] = [];
  for (const s of series) {
    const key = termKey(s);
    if (out.some((t) => t.key === key)) continue;
    out.push(
      s.segment === 0
        ? { key, label: s.yearText, sub: String(s.fiscalYear), year: true, first: s }
        : { key, label: "Specials", sub: "\u00a0", year: false, first: s },
    );
  }
  return out;
}

/** A part's thumbnail (the game's 828x238 frame from it), or a placeholder where the index has none. */
export function PartThumb({ part, lazy = false, className }: { part: StoryIndexPart; lazy?: boolean; className: string }) {
  if (!part.thumbnail) return <span className={`block bg-surface ${className}`} />;
  return <img src={assetUrl(part.thumbnail)} alt="" loading={lazy ? "lazy" : undefined} className={`bg-surface object-cover ${className}`} />;
}

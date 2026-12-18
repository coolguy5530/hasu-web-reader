import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { scrollCarouselTo } from "../components/scrollCarousel";
import type { StoryIndexSeries } from "../types/storyIndex";

const BASE = import.meta.env.BASE_URL;

/**
 * The front page's Story row: the chapters as the game's own cards (its 活動記録 screen: the main story's monthly cards,
 * then the special chapters' wide ones), each with its term and month and its title in Japanese and English, in order,
 * swiped sideways (arrows where the pointer is a mouse). A card opens the chapter's first part in the reader, the one
 * being read continues it (?resume=1); the heading opens the reader's chapter menu. The row starts at the chapter being
 * read, marked. The cards load lazily: the few on screen first.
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
  // whether there's more to either side, for the arrows
  const [ends, setEnds] = useState({ start: true, end: false });
  const measure = () => {
    const el = row.current;
    if (el) setEnds({ start: el.scrollLeft <= 1, end: el.scrollLeft >= el.scrollWidth - el.clientWidth - 1 });
  };
  // start at the chapter being read, before the first paint (the cards' sizes are fixed, so the layout is known)
  useLayoutEffect(() => {
    const el = row.current;
    const card = reading != null ? el?.querySelector<HTMLElement>(`[data-series="${reading}"]`) : null;
    if (el && card) scrollCarouselTo(el, card, "start", false);
    measure();
  }, [reading, series.length]);
  const page = (d: number) => {
    const el = row.current;
    if (el) el.scrollBy({ left: d * el.clientWidth * 0.8, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const arrow = "flex h-11 w-11 items-center justify-center rounded-md enabled:hover:text-fg disabled:opacity-30";
  return (
    <section className={className} style={style}>
      <div className="flex items-end gap-2">
        <a href={`${BASE}?menu=1`} className="group min-w-0 flex-1">
          <h2 className="flex items-baseline gap-2">
            <span className="text-lg font-semibold group-hover:underline group-hover:underline-offset-4">Story</span>
            <span className="font-jp text-sm text-muted">活動記録</span>
          </h2>
          <span className="mt-0.5 block text-sm text-muted">{summary}</span>
        </a>
        {/* a mouse can't swipe: arrows where the pointer is fine */}
        <div className="-mr-2 hidden shrink-0 text-muted [@media(pointer:fine)]:flex">
          <button type="button" onClick={() => page(-1)} disabled={ends.start} aria-label="Earlier chapters" className={arrow}>
            <ChevronLeft size={20} />
          </button>
          <button type="button" onClick={() => page(1)} disabled={ends.end} aria-label="Later chapters" className={arrow}>
            <ChevronRight size={20} />
          </button>
        </div>
      </div>
      {/* padded a little all round so the cards' outline (the chapter being read, keyboard focus) isn't clipped */}
      <ol
        ref={row}
        onScroll={measure}
        className="-mx-5 mt-2 flex snap-x snap-mandatory scroll-px-5 gap-3 overflow-x-auto px-5 py-1 [scrollbar-width:none] md:-mx-1 md:scroll-px-1 md:px-1 [&::-webkit-scrollbar]:hidden"
      >
        {series.map((s) => {
          const first = s.parts.find((p) => p.available);
          const here = s.id === reading;
          const wide = s.cardShape === "wide";
          return (
            <li key={s.id} data-series={s.id} className={`shrink-0 snap-start ${wide ? "w-56" : "w-28"}`}>
              <a href={here ? `${BASE}?resume=1` : first ? `${BASE}?story=${first.slug}` : `${BASE}?menu=1`} className="group block focus-visible:outline-none">
                <img
                  src={assetUrl(s.card!)}
                  alt=""
                  loading="lazy"
                  className={`w-full rounded-lg bg-surface object-cover group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-action ${wide ? "aspect-[1000/380]" : "aspect-[657/1115]"} ${here ? "outline outline-2 outline-offset-2 outline-action" : ""}`}
                />
                <span className="mt-2 block text-xs text-muted">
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
    </section>
  );
}

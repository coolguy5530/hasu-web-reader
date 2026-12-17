import { useEffect, useRef, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import type { StoryIndexSeries } from "../types/storyIndex";

const BASE = import.meta.env.BASE_URL;

/**
 * The front page's Story row: the main story's chapters as the game's own monthly cards (its 活動記録 screen), each with
 * its term and month and its title in Japanese and English, in order, swiped sideways (arrows on a wide screen). A card
 * opens the chapter's first part in the reader; the heading opens the reader's chapter menu. It starts at the chapter
 * being read, marked, when there is one.
 */
export function StoryCarousel({ series, reading, summary, className, style }: {
  /** the main story's chapters with a card, in order */
  series: StoryIndexSeries[];
  /** the chapter of the part left mid-way (readerLibrary.lastRead) */
  reading: number | null;
  /** "398 parts, 102期–105期, voiced and in 3D" */
  summary: string;
  className?: string;
  style?: CSSProperties;
}) {
  const row = useRef<HTMLOListElement>(null);
  // start at the chapter being read: sideways only (scrollIntoView would also scroll the page)
  useEffect(() => {
    const el = row.current;
    const card = reading != null ? el?.querySelector<HTMLElement>(`[data-series="${reading}"]`) : null;
    if (el && card) el.scrollLeft += card.getBoundingClientRect().left - el.getBoundingClientRect().left - parseFloat(getComputedStyle(el).paddingLeft);
  }, [reading, series.length]);
  const page = (d: number) => row.current?.scrollBy({ left: d * row.current.clientWidth * 0.8, behavior: "smooth" });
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
          <button type="button" onClick={() => page(-1)} aria-label="Earlier chapters" className="flex h-11 w-11 items-center justify-center rounded-md hover:text-fg">
            <ChevronLeft size={20} />
          </button>
          <button type="button" onClick={() => page(1)} aria-label="Later chapters" className="flex h-11 w-11 items-center justify-center rounded-md hover:text-fg">
            <ChevronRight size={20} />
          </button>
        </div>
      </div>
      <ol ref={row} className="-mx-5 mt-3 flex snap-x snap-mandatory scroll-px-5 gap-3 overflow-x-auto px-5 pb-2 [scrollbar-width:none] md:mx-0 md:scroll-px-0 md:px-0">
        {series.map((s) => {
          const first = s.parts.find((p) => p.available);
          const here = s.id === reading;
          return (
            <li key={s.id} data-series={s.id} className="w-28 shrink-0 snap-start">
              <a href={first ? `${BASE}?story=${first.slug}` : `${BASE}?menu=1`} className="group block focus-visible:outline-none">
                <img
                  src={assetUrl(s.card!)}
                  alt=""
                  loading="lazy"
                  className={`aspect-[657/1115] w-full rounded-lg bg-surface object-cover group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-action ${here ? "outline outline-2 outline-offset-2 outline-action" : ""}`}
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

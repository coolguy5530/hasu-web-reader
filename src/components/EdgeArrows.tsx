import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { FOCUS } from "./readerFocus";
import { pageRow, rowEnds } from "./scrollCarousel";

/**
 * Paging arrows over a sideways-scrolling row's edges, for a mouse, which can't swipe (the story menu's monthly cards and
 * a chapter's parts, in the reader and on the front page's Story tab; the user, 2026-12-21: "need an arrow"). Shown only
 * where the pointer is a mouse that hovers, and only on a side with more to scroll; a click pages most of a width
 * (rowEnds / pageRow, shared with useCarouselPaging in src/components/scrollCarousel.ts; this one also watches the row
 * resize and its cards change, as the story menu swaps years and chapters). `useEdgeEnds` tracks the row's ends as it scrolls, resizes
 * or gets new content; give it the row element (a callback ref's state: the row may mount later, with the data); the
 * row's parent must be `relative`.
 */
export function useEdgeEnds(el: HTMLElement | null) {
  const [ends, setEnds] = useState({ start: true, end: true });
  const measure = useCallback(() => {
    if (!el) return;
    const { start, end } = rowEnds(el);
    setEnds((e) => (e.start === start && e.end === end ? e : { start, end }));
  }, [el]);
  useEffect(() => {
    if (!el) return;
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    el.addEventListener("transitionend", measure); // a chosen card grows
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    // new cards (another year, another chapter) change the width without a resize of the row itself
    const content = new MutationObserver(measure);
    content.observe(el, { childList: true, subtree: true });
    return () => {
      el.removeEventListener("scroll", measure);
      el.removeEventListener("transitionend", measure);
      resize.disconnect();
      content.disconnect();
    };
  }, [el, measure]);
  const page = useCallback(
    (d: number) => {
      if (el) pageRow(el, d);
    },
    [el]
  );
  return { ends, page };
}

export function EdgeArrows({
  ends,
  page,
  labels,
  className = "top-1/2 -translate-y-1/2",
}: {
  ends: { start: boolean; end: boolean };
  page: (d: number) => void;
  /** what each arrow goes to, for screen readers ("Earlier chapters", "Later chapters") */
  labels: [string, string];
  /** where on the row they sit (vertically) */
  className?: string;
}) {
  const arrow = `absolute z-10 hidden h-11 w-11 items-center justify-center rounded-full bg-black/65 text-white shadow-lg backdrop-blur-sm transition hover:bg-black/85 [@media(hover:hover)_and_(pointer:fine)]:flex ${FOCUS} ${className}`;
  return (
    <>
      {!ends.start && (
        <button type="button" onClick={() => page(-1)} aria-label={labels[0]} className={`${arrow} left-1`}>
          <ChevronLeft size={22} />
        </button>
      )}
      {!ends.end && (
        <button type="button" onClick={() => page(1)} aria-label={labels[1]} className={`${arrow} right-1`}>
          <ChevronRight size={22} />
        </button>
      )}
    </>
  );
}

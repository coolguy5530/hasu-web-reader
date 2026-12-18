import { useCallback, useRef, useState } from "react";

/**
 * Scroll a horizontal carousel (never the page, as scrollIntoView would) so that `card` sits at its start (after its
 * padding) or its centre. Smooth only when asked and the user hasn't asked for reduced motion. The story drawer's
 * monthly cards (StorySelector) and the front page's chapter row (home/story.tsx) use it.
 */
export function scrollCarouselTo(row: HTMLElement, card: HTMLElement, align: "start" | "center", smooth: boolean) {
  const offset = card.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft;
  const left = align === "center" ? offset - (row.clientWidth - card.clientWidth) / 2 : offset - parseFloat(getComputedStyle(row).paddingLeft);
  const motion = smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  row.scrollTo({ left: Math.max(0, left), behavior: motion ? "smooth" : "auto" });
}

/**
 * A front-page row's paging for a mouse, which can't swipe (home/story.tsx, home/members.tsx): `row` goes on the
 * scrolling element, `measure` on its scroll (and after its content changes), `ends` says whether there's more to
 * either side (for the arrows' disabled state), and `page(±1)` scrolls by most of a width.
 */
export function useCarouselPaging<T extends HTMLElement>() {
  const row = useRef<T>(null);
  const [ends, setEnds] = useState({ start: true, end: false });
  const measure = useCallback(() => {
    const el = row.current;
    if (el) setEnds({ start: el.scrollLeft <= 1, end: el.scrollLeft >= el.scrollWidth - el.clientWidth - 1 });
  }, []);
  const page = useCallback((d: number) => {
    const el = row.current;
    if (el) el.scrollBy({ left: d * el.clientWidth * 0.8, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, []);
  return { row, ends, measure, page };
}

/** The paging arrows' look (shown only where the pointer is fine). */
export const CAROUSEL_ARROW = "flex h-11 w-11 items-center justify-center rounded-md enabled:hover:text-fg disabled:opacity-30";

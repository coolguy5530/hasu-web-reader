import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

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
 * When part of `el` is off screen, scroll it up or down (never sideways) to the middle of what's visible: inside its
 * nearest scrolling ancestor (the story drawer's body) or the page, kept clear of the page's pinned bars by the root's
 * scroll-padding (src/Home.tsx). Taller than the space, its top goes to the top. Smooth unless motion is reduced.
 */
export function revealInMiddle(el: HTMLElement) {
  let box: HTMLElement | null = el.parentElement;
  // (a sideways row computes overflow-y auto too, and may overflow by a rounding pixel: not a scroller to use)
  while (box && !(/(auto|scroll)/.test(getComputedStyle(box).overflowY) && box.scrollHeight - box.clientHeight > 2)) box = box.parentElement;
  if (box === document.body || box === document.documentElement) box = null;
  const pad = getComputedStyle(box ?? document.documentElement);
  const area = box ? box.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  const top = Math.max(area.top, 0) + (parseFloat(pad.scrollPaddingTop) || 0);
  const bottom = Math.min(area.bottom, window.innerHeight) - (parseFloat(pad.scrollPaddingBottom) || 0);
  const r = el.getBoundingClientRect();
  if (r.top >= top && r.bottom <= bottom) return;
  const d = r.height > bottom - top ? r.top - top : (r.top + r.bottom) / 2 - (top + bottom) / 2;
  const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  (box ?? window).scrollBy({ top: d, behavior });
}

/** A sideways row's ends: whether it's scrolled to its start and to its end (1 px of slack). */
export function rowEnds(el: HTMLElement): { start: boolean; end: boolean } {
  return { start: el.scrollLeft <= 1, end: el.scrollLeft >= el.scrollWidth - el.clientWidth - 1 };
}
/** One page of a sideways row: most of its width, smooth unless motion is reduced. */
export function pageRow(el: HTMLElement, d: number) {
  el.scrollBy({ left: d * el.clientWidth * 0.8, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

/**
 * A front-page row's paging for a mouse, which can't swipe (home/members.tsx): `row` goes on the
 * scrolling element, `measure` on its scroll (and after its content changes), `ends` says whether there's more to
 * either side (for the arrows' disabled state), and `page(±1)` scrolls by most of a width.
 */
export function useCarouselPaging<T extends HTMLElement>() {
  const row = useRef<T>(null);
  const [ends, setEnds] = useState({ start: true, end: false });
  const measure = useCallback(() => {
    const el = row.current;
    if (el) setEnds(rowEnds(el));
  }, []);
  const page = useCallback((d: number) => {
    const el = row.current;
    if (el) pageRow(el, d);
  }, []);
  return { row, ends, measure, page };
}

/**
 * A row of chips that scrolls sideways with no scrollbar (the character viewer's), for a mouse whose wheel only turns
 * up and down: the wheel scrolls the row while it has further to go that way (then the list or page under it scrolls
 * as ever), and the row fades out at an edge with more behind it. `ref` goes on the scrolling element, `style` on it too.
 */
export function useSideScrollRow<T extends HTMLElement>() {
  const [el, ref] = useState<T | null>(null);
  const [ends, setEnds] = useState({ start: true, end: true });
  useEffect(() => {
    if (!el) return;
    const measure = () => {
      const { start, end } = rowEnds(el);
      setEnds((e) => (e.start === start && e.end === end ? e : { start, end }));
    };
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return; // a pinch, or a trackpad's own sideways swipe
      const d = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1);
      if ((d > 0 ? el.scrollWidth - el.clientWidth - el.scrollLeft : el.scrollLeft) < 1) return;
      e.preventDefault();
      el.scrollLeft += d;
    };
    // the row's width changes with the screen, its content's with the chips in it (a member added to the stage)
    const sized = new ResizeObserver(measure);
    const watch = () => {
      sized.disconnect();
      sized.observe(el);
      for (const c of el.children) sized.observe(c);
    };
    const changed = new MutationObserver(() => (watch(), measure()));
    watch();
    changed.observe(el, { childList: true });
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      sized.disconnect();
      changed.disconnect();
      el.removeEventListener("scroll", measure);
      el.removeEventListener("wheel", wheel);
    };
  }, [el]);
  const mask = ends.start && ends.end
    ? undefined
    : `linear-gradient(to right, ${ends.start ? "#000" : "transparent"}, #000 28px, #000 calc(100% - 28px), ${ends.end ? "#000" : "transparent"})`;
  const style: CSSProperties = { maskImage: mask, WebkitMaskImage: mask };
  return { ref, style };
}

/** The paging arrows' look (shown only where the pointer is fine). */
export const CAROUSEL_ARROW = "flex h-11 w-11 items-center justify-center rounded-md enabled:hover:text-fg disabled:opacity-30";

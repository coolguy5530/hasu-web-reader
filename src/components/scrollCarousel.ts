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

import { useLayoutEffect, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { CAROUSEL_ARROW, useCarouselPaging } from "../components/scrollCarousel";
import { UNITS, cardUrl } from "../characters/cast";
import { letterOf } from "../live/castLetters";

const BASE = import.meta.env.BASE_URL;

/**
 * The front page's Members row: the members as the game's own select cards (the sprites the character viewer's
 * member picker shows, live/ui/chara/), by unit in the game's order with the unit's name over each group, swiped
 * sideways like the Story row (arrows where the pointer is a mouse). A card opens the character viewer on her
 * (characters.html?who=<her letter>, in the outfit the viewer gives her); the heading opens it as it starts. The unit
 * logos aren't used: they're drawn for a light background (DOLLCHESTRA's is black), and the page is dark.
 */
export function MembersRow({ className, style }: { className?: string; style?: CSSProperties }) {
  const { row, ends, measure, page } = useCarouselPaging<HTMLDivElement>();
  useLayoutEffect(measure, [measure]);
  return (
    <section className={className} style={style}>
      <div className="flex items-end gap-2">
        <a href={`${BASE}characters.html`} className="group min-w-0 flex-1">
          <h2 className="flex items-baseline gap-2">
            <span className="text-lg font-semibold group-hover:underline group-hover:underline-offset-4">Members</span>
            <span className="font-jp text-sm text-muted">メンバー</span>
          </h2>
          <span className="mt-0.5 block text-sm text-muted">In 3D, in any outfit, pose or live part</span>
        </a>
        {/* a mouse can't swipe: arrows where the pointer is fine */}
        <div className="-mr-2 hidden shrink-0 text-muted [@media(pointer:fine)]:flex">
          <button type="button" onClick={() => page(-1)} disabled={ends.start} aria-label="Earlier members" className={CAROUSEL_ARROW}>
            <ChevronLeft size={20} />
          </button>
          <button type="button" onClick={() => page(1)} disabled={ends.end} aria-label="Later members" className={CAROUSEL_ARROW}>
            <ChevronRight size={20} />
          </button>
        </div>
      </div>
      {/* padded a little all round so a card's focus outline isn't clipped */}
      <div
        ref={row}
        onScroll={measure}
        className="-mx-5 mt-2 flex snap-x snap-mandatory scroll-px-5 gap-6 overflow-x-auto px-5 py-1 [scrollbar-width:none] md:-mx-1 md:scroll-px-1 md:px-1 [&::-webkit-scrollbar]:hidden"
      >
        {UNITS.map((u) => (
          <div key={u.en} className="shrink-0">
            <p className="mb-1.5 flex items-baseline gap-1.5 whitespace-nowrap text-xs">
              <span lang="ja" className="font-jp">{u.ja}</span>
              {u.en !== u.ja && <span className="text-muted">{u.en}</span>}
            </p>
            <ul className="flex gap-4" aria-label={u.en}>
              {u.members.map((m) => (
                <li key={m.cid} className="w-24 shrink-0 snap-start">
                  <a href={`${BASE}characters.html?who=${letterOf(m.cid)}`} aria-label={`${m.ja} ${m.en} in 3D`} className="group block focus-visible:outline-none">
                    {/* the sprite has a transparent margin round its frame (its drop shadow): drawn wider than the column
                        so the frame meets the column's edges and the name under it lines up */}
                    <span className="block rounded-lg group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-action">
                      <img src={assetUrl(cardUrl(m))} alt="" loading="lazy" width={263} height={323} className="-ml-[9%] h-auto w-[118%] max-w-none" />
                    </span>
                    <span className="mt-1 block truncate text-xs text-muted group-hover:text-fg group-hover:underline group-hover:underline-offset-4">{m.en.split(" ")[0]}</span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

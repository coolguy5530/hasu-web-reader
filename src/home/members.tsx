import { useLayoutEffect, type CSSProperties } from "react";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { CAROUSEL_ARROW, useCarouselPaging } from "../components/scrollCarousel";
import { UNITS, cardUrl, unitLogoUrl } from "../characters/cast";
import { letterOf } from "../live/castLetters";
import { MEMBER_COLORS } from "../live/memberColors";
import { MemberOutfitsButton } from "./memberOutfits";

const BASE = import.meta.env.BASE_URL;

/**
 * The front page's Members row: the members as the game's own select cards (the sprites the character viewer's
 * member picker shows, live/ui/chara/; the 106th term's from the official site, OFFICIAL_FACES), by unit in the game's order with the unit's name over each group, swiped
 * sideways like the Story row (arrows where the pointer is a mouse). A card opens the character viewer on her
 * (characters.html?who=<her letter>, in the outfit the viewer gives her) in her own room (HOME_ROOM), her name under it
 * a menu of her outfits (memberOutfits.tsx); the heading opens it as it starts.
 */

/**
 * Her room in the story, where her card opens the viewer (the user's ask, 2026-12-22): a story set's link id
 * (src/characters/room.ts), of a room with several the one that opens with no void at the picture's edges on a desktop
 * or a phone (Kaho's 201 is a bare corner; Sayaka's 212 and 213, Megumi's 241 and Rurino's 251 show the dark outside
 * of the set; picked from renders of each). Kosuzu has none in the dump; Izumi's (ppadv295) has no floor to stand her
 * on (make_story_sets.py, LEFT_OUT), so both open as the viewer starts.
 */
const HOME_ROOM: Partial<Record<number, string>> = {
  1021: "221_kozueroom", 1022: "236_tuzurihouse", 1023: "242_megumiroom",
  1031: "202_kahoroom", 1032: "211_sayakaroom", 1033: "252_rurinoroom",
  1041: "261_ginkoroom", 1043: "281_himeroom", 1052: "290_cerasroom",
};

/**
 * Each unit's logo over its group, at the sprites' own sizes (so the row doesn't shift as they load): the game's unit
 * logos, and for DOLLCHESTRA, whose unit logo is black and lost on the dark page, the game's white one from its gacha
 * banners (image_gacha_unit_logo_102, scripts/export_character_ui.py). The wide ones are 28 px tall; Edel Note's
 * square emblem 44 px, which it needs to read. Every heading is as tall as the tallest, logos centred at its foot, so
 * the cards' tops line up across the groups. On the front page's light mode (src/home/theme.ts) DOLLCHESTRA's is its
 * unit logo again (`light`), which reads there and the white one doesn't.
 */
type Logo = { url: string; w: number; h: number; tall?: boolean };
const LOGOS: Record<string, Logo & { light?: Logo }> = {
  "101": { url: unitLogoUrl("101"), w: 636, h: 193 },
  "102": { url: unitLogoUrl("102", "gacha"), w: 720, h: 130, light: { url: unitLogoUrl("102"), w: 720, h: 131 } },
  "103": { url: unitLogoUrl("103"), w: 413, h: 242 },
  "105": { url: unitLogoUrl("105"), w: 266, h: 263, tall: true },
};

/**
 * The official site's face close-ups from its member list (member/<n>_thumb.png, in assets/official/), drawn as cards
 * in the shape of the game's (DrawnCard): for Maika and Aoi in place of their game cards, and for members who joined
 * after the game ended, so the dump has no card, colour or model for them: the 106th term's Mion Shinowa (紫輪 みおん),
 * greyed out as not in the game, opening her page on the official site (user's requests, 2026-12-19;
 * docs/data-not-from-the-dump.md).
 */
const OFFICIAL_FACES: Record<number, string> = {
  9012: "/assets/assets/official/member_12_face.webp",
  9013: "/assets/assets/official/member_13_face.webp",
};
const NOT_IN_GAME: Record<string, { ja: string; en: string; face: string; href: string }[]> = {
  "106th term": [
    { ja: "紫輪 みおん", en: "Mion Shinowa", face: "/assets/assets/official/member_14_face.webp", href: "https://www.lovelive-anime.jp/hasunosora/member/14/" },
  ],
};
const NO_COLOUR = "#94a3b8";

/**
 * Each group's box, in its members' colours (the game has no unit colour: UnitsRecord has none): a band of each along
 * the top, and a wash of them left to right, so each colour sits over her card, fading towards the names (to the page's
 * dark, or in light mode to white: --home-unit-fade, src/index.css).
 */
function unitBox(colours: string[]): CSSProperties {
  const bands = colours.map((c, i) => `${c} ${(i / colours.length) * 100}% ${((i + 1) / colours.length) * 100}%`).join(", ");
  const wash = colours.length > 1 ? colours.map((c) => `${c}40`).join(", ") : `${colours[0]}40, ${colours[0]}40`;
  return {
    backgroundImage: `linear-gradient(to right, ${bands}), linear-gradient(to bottom, transparent, var(--home-unit-fade)), linear-gradient(to right, ${wash})`,
    backgroundSize: "100% 3px, 100% 100%, 100% 100%",
    backgroundRepeat: "no-repeat",
  };
}

/**
 * A card drawn in the game's select card's proportions (its frame 223 × 283 px of the 263 × 323 sprite, 12 px down;
 * 3 px border, grey name plate) around a picture, so it lines up with the sprites beside it. Its <li> is the container.
 */
function DrawnCard({ ja, face, inactive }: { ja: string; face: string; inactive?: boolean }) {
  return (
    <span className="block pb-[12.56%] pt-[5.38%]">
      <span
        className={`relative block aspect-[223/283] overflow-hidden rounded-[6.3cqw] bg-[#9a9a9a] shadow-[0_1.8cqw_9cqw_rgb(226_226_226/0.45)] group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-action ${inactive ? "opacity-60 grayscale transition-opacity group-hover:opacity-90" : ""}`}
      >
        <img src={assetUrl(face)} alt="" loading="lazy" width={300} height={300} className="absolute left-[1.35cqw] top-[1.35cqw] h-[98.65cqw] w-[97.3cqw] rounded-t-[5cqw] object-cover" />
        <span lang="ja" className="absolute inset-x-0 bottom-0 flex h-[26.5cqw] items-center justify-center font-jp text-[10.8cqw] font-medium text-white">{ja}</span>
      </span>
    </span>
  );
}

/** A unit's logo, and its light-mode one where it has one (only the shown one loads: a lazy image that isn't drawn isn't fetched). */
function UnitLogo({ logo, alt }: { logo: Logo & { light?: Logo }; alt: string }) {
  const img = (l: Logo, className = "") => (
    <img src={assetUrl(l.url)} alt={alt} loading="lazy" width={l.w} height={l.h} className={`${l.tall ? "h-11" : "h-7"} w-auto ${className}`} />
  );
  return logo.light ? (
    <>
      {img(logo, "light:hidden")}
      {img(logo.light, "hidden light:block")}
    </>
  ) : (
    img(logo)
  );
}

/**
 * `wrapWide`: from 1536 px the boxes wrap (no paging), for the column beside the 3D Viewer's demo (Home.tsx). That column
 * is 43rem (688 px) for two boxes of three a row: 3 cards of 96 px, 2 gaps of 12, 24 px of padding, and 12 between the
 * boxes make 684. A wider card, gap or padding here drops it to one box a row.
 */
export function MembersRow({ className, style, wrapWide = false }: { className?: string; style?: CSSProperties; wrapWide?: boolean }) {
  const { row, ends, measure, page } = useCarouselPaging<HTMLDivElement>();
  useLayoutEffect(measure, [measure]);
  return (
    // a container, so the cards size to the row: a whole box fits on the narrowest phone and in the wide layout's sidebar
    <section className={className} style={{ containerType: "inline-size", ...style }}>
      <div className="flex items-end gap-2">
        <a href={`${BASE}characters.html`} className="group min-w-0 flex-1">
          <h2 className="flex items-baseline gap-2">
            <span className="text-lg font-semibold group-hover:underline group-hover:underline-offset-4">Member 3D viewer</span>
            <span className="font-jp text-sm text-muted">メンバー</span>
          </h2>
          <span className="mt-0.5 block text-sm text-muted">Any outfit, pose or live part</span>
        </a>
        {/* a mouse can't swipe: arrows where the pointer is fine */}
        <div className={`-mr-2 hidden shrink-0 text-muted [@media(pointer:fine)]:flex ${wrapWide ? "2xl:[@media(pointer:fine)]:hidden" : ""}`}>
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
        className={`-mx-5 mt-3 flex snap-x snap-mandatory scroll-px-5 gap-3 overflow-x-auto px-5 py-1 [scrollbar-width:none] md:-mx-1 md:scroll-px-1 md:px-1 [&::-webkit-scrollbar]:hidden ${wrapWide ? "2xl:flex-wrap 2xl:overflow-visible" : ""}`}
      >
        {UNITS.map((u) => (
          <div key={u.en} style={unitBox([...u.members.map((m) => MEMBER_COLORS[m.cid] ?? NO_COLOUR), ...(NOT_IN_GAME[u.en] ?? []).map(() => NO_COLOUR)])} className="shrink-0 snap-start overflow-hidden rounded-2xl bg-white/[0.03] px-3 pb-2.5 pt-3 ring-1 ring-inset ring-white/10 light:bg-surface light:ring-line">
            <div className="mb-2 flex h-11 items-end justify-center">
              {u.logo && LOGOS[u.logo] ? (
                <UnitLogo logo={LOGOS[u.logo]} alt={u.en} />
              ) : (
                // the 106th term has no unit, so no logo
                <p className="flex items-baseline gap-1.5 whitespace-nowrap text-xs">
                  <span lang="ja" className="font-jp">{u.ja}</span>
                  {u.en !== u.ja && <span className="text-muted">{u.en}</span>}
                </p>
              )}
            </div>
            <ul className="flex gap-3" aria-label={u.en}>
              {u.members.map((m) => (
                // 96 px, narrower where a box of three (3 cards, 2 gaps, its padding: 48 px) would overflow the row
                <li key={m.cid} className="w-[min(6rem,calc((100cqw-3rem)/3))] shrink-0 [container-type:inline-size]">
                  <a href={`${BASE}characters.html?who=${letterOf(m.cid)}${HOME_ROOM[m.cid] ? `&room=${HOME_ROOM[m.cid]}` : ""}`} aria-label={`${m.ja} ${m.en} in 3D`} className="group block focus-visible:outline-none">
                    {OFFICIAL_FACES[m.cid] ? (
                      <DrawnCard ja={m.ja} face={OFFICIAL_FACES[m.cid]} />
                    ) : (
                      // the sprite has a transparent margin round its frame (its drop shadow): drawn wider than the
                      // column so the frame meets the column's edges and the name under it lines up
                      <span className="block rounded-lg group-focus-visible:outline group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-action">
                        <img src={assetUrl(cardUrl(m))} alt="" loading="lazy" width={263} height={323} className="-ml-[9%] h-auto w-[118%] max-w-none" />
                      </span>
                    )}
                  </a>
                  {/* her name opens a menu of her outfits (memberOutfits.tsx) */}
                  <MemberOutfitsButton cid={m.cid} name={m.en.split(" ")[0]} ja={m.ja} />
                </li>
              ))}
              {NOT_IN_GAME[u.en]?.map((m) => (
                <li key={m.en} className="w-[min(6rem,calc((100cqw-3rem)/3))] shrink-0 [container-type:inline-size]">
                  <a href={m.href} target="_blank" rel="noopener noreferrer" aria-label={`${m.ja} ${m.en}, not in the game (official site)`} className="group block focus-visible:outline-none">
                    <DrawnCard ja={m.ja} face={m.face} inactive />
                    <span className="mt-1 flex items-center gap-1 text-xs text-muted group-hover:text-fg">
                      <span className="truncate group-hover:underline group-hover:underline-offset-4">{m.en.split(" ")[0]}</span>
                      <ExternalLink size={11} className="shrink-0" aria-hidden />
                    </span>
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

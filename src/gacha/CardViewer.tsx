import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowUpRight, Play, Sparkles, X } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { MemberBadge } from "../components/MemberBadge";
import { NAMES_EN } from "./listState";
import { frameOf, fullArt, getMovie, homeFor, loadCards, RARITY_TEXT, thumb, type CardEntry, type CardsFile } from "./cards";
import type { GachaSave } from "./state";
import type { Lang } from "./strings";

/**
 * A card's art and animation (#156): the hover preview (the full art before training beside its home movie, the art
 * animated as the game's home screen loops it) wherever a card is listed, and the card viewer (art before / after
 * training, the home movie, the UR get movie, its banners), opened by a click in the gacha page as a popup, so a
 * result stays behind it; it links to the card's own page (cards.html?c=<series>, CardPage).
 */

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";

const VIEWER = {
  ja: {
    before: "特訓前", after: "特訓後", art: "イラスト", home: "ホーム", get: "獲得演出", close: "閉じる",
    featured: "ピックアップされたガチャ", pool: "排出されたガチャ", none: "ガチャには登場しません", owned: (d: string) => `${d}に獲得`,
    notOwned: "未獲得", lb: (n: number) => `解放Pt. ${n}`, view: "クリックで詳細", more: (n: number) => `ほか${n}件`, page: "カードのページ",
  },
  en: {
    before: "Before training", after: "After training", art: "Art", home: "Home", get: "Get movie", close: "Close",
    featured: "Featured on", pool: "In the pool of", none: "Not in any gacha", owned: (d: string) => `Pulled ${d}`,
    notOwned: "Not pulled yet", lb: (n: number) => `${n} 解放Pt.`, view: "Click for details", more: (n: number) => `${n} more`, page: "Card page",
  },
};

// ---------------------------------------------------------------------------------------------------------------
// hover preview

type HoverState = { series: number; x: number; y: number } | null;
let hover: HoverState = null;
const listeners = new Set<() => void>();
const emit = (h: HoverState) => {
  hover = h;
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Pointer handlers for a card on screen: a fine pointer hovering shows the preview (touch screens open the viewer
 * on a tap instead). */
export function cardHover(series: number) {
  const fine = () => matchMedia("(hover: hover) and (pointer: fine)").matches;
  return {
    onPointerEnter: (e: ReactPointerEvent) => {
      if (e.pointerType === "mouse" && fine()) emit({ series, x: e.clientX, y: e.clientY });
    },
    onPointerMove: (e: ReactPointerEvent) => {
      if (e.pointerType === "mouse" && hover?.series === series) emit({ series, x: e.clientX, y: e.clientY });
    },
    onPointerLeave: () => {
      if (hover?.series === series) emit(null);
    },
  };
}

export const hideCardHover = () => emit(null);

/** The preview itself, once per page, following the pointer and kept on screen. */
export function CardHoverLayer({ lang }: { lang: Lang }) {
  const h = useSyncExternalStore(subscribe, () => hover);
  const [cards, setCards] = useState<CardsFile | null>(null);
  useEffect(() => {
    if (h && !cards) loadCards().then(setCards, () => {});
  }, [h, cards]);
  const card = h && cards?.cards[h.series];
  if (!h || !card) return null;
  const movie = homeFor(card, false);
  const W = movie ? 520 : 420;
  const H = 300;
  const left = Math.min(h.x + 18, innerWidth - W - 8);
  const top = h.y + 18 + H > innerHeight ? Math.max(8, h.y - H - 18) : h.y + 18;
  return (
    <div className="pointer-events-none fixed z-50 overflow-hidden rounded-lg bg-[#0b0e14]/95 shadow-2xl ring-1 ring-white/15" style={{ left, top, width: W }} lang={lang}>
      <div className="flex">
        <img src={assetUrl(fullArt(card.art[0]))} alt="" className="block min-w-0 flex-1 object-cover" style={{ aspectRatio: "1280 / 830" }} />
        {movie && <video key={movie} src={assetUrl(homeMovie(movie))} muted autoPlay loop playsInline className="block w-[118px] shrink-0 object-cover" />}
      </div>
      <Caption card={card} cards={cards} lang={lang} />
      <div className="px-2.5 pb-2 font-jp text-[10px] text-white/50">{VIEWER[lang].view}</div>
    </div>
  );
}

const homeMovie = (id: number) => `/assets/gacha/ur-home/${id}.mp4`;

function Caption({ card, cards, lang }: { card: CardEntry; cards: CardsFile; lang: Lang }) {
  return (
    <div className="flex items-center gap-2 px-2.5 pt-2">
      <span className={`text-xs font-bold ${RARITY_TEXT[card.r] ?? "text-white/80"}`}>{card.r}</span>
      <span className="flex -space-x-1">
        {card.m.map((m) => (
          <MemberBadge key={m} characterId={m} size={18} decorative />
        ))}
      </span>
      <span className="min-w-0 truncate font-jp text-sm font-semibold text-white">{card.name}</span>
      <span className="ml-auto shrink-0 font-jp text-[11px] text-white/60">
        {card.m.map((m) => (lang === "en" ? NAMES_EN[m] : (cards.members[m] ?? "").replace(/\s+/g, ""))).join("・")}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// the viewer

type View = { kind: "art"; after: boolean } | { kind: "home"; after: boolean } | { kind: "get" };

/**
 * A card, big: its art before / after training, its home movie, its UR get movie (intro, then the loop, as the pull
 * plays it), what it is and the banners it was on (links to the gacha), and whether you've pulled it here.
 */
export function CardViewer({ series, lang, save, titles, onClose, gachaHref }: {
  series: number;
  lang: Lang;
  save?: GachaSave;
  /** banner titles, for its banner list */
  titles?: Map<number, string>;
  onClose: () => void;
  /** the gacha page's address for a banner */
  gachaHref: (g: number) => string;
}) {
  const v = VIEWER[lang];
  const [cards, setCards] = useState<CardsFile | null>(null);
  const [view, setView] = useState<View>({ kind: "art", after: false });
  const [getPart, setGetPart] = useState<"in" | "loop">("in");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    loadCards().then(setCards, () => {});
    hideCardHover();
  }, []);
  useEffect(() => {
    setView({ kind: "art", after: false });
    setGetPart("in");
  }, [series]);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);
  const card = cards?.cards[series];
  const owned = save?.owned[series];
  const banners = useMemo(() => {
    if (!card) return { fb: [], pool: [] };
    const fb = card.fb ?? [];
    return { fb, pool: (card.pool ?? []).filter((g) => !fb.includes(g)) };
  }, [card]);
  if (!card || !cards) return null;
  const after = view.kind !== "get" && view.after;
  const home = homeFor(card, after);
  const hasAfter = card.art.length > 1;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-2 sm:p-4" onClick={onClose} lang={lang}>
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={card.name}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-full w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-[#0b0e14] text-fg shadow-2xl outline-none ring-1 ring-white/10 md:flex-row"
      >
        {/* the picture: art (landscape) or a movie (portrait), over the art blurred */}
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black" style={{ minHeight: "min(56vw, 60vh)" }}>
          <img src={assetUrl(fullArt(after ? card.art[card.art.length - 1] : card.art[0]))} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-xl" />
          {view.kind === "art" && <img src={assetUrl(fullArt(after ? card.art[card.art.length - 1] : card.art[0]))} alt={card.name} className="relative max-h-[70vh] w-full object-contain" />}
          {view.kind === "home" && home && (
            <video key={home} src={assetUrl(homeMovie(home))} muted autoPlay loop playsInline className="relative max-h-[70vh] h-full object-contain" />
          )}
          {view.kind === "get" && (
            <video
              key={getPart}
              src={assetUrl(getMovie(series, getPart))}
              muted
              autoPlay
              playsInline
              loop={getPart === "loop"}
              onEnded={() => getPart === "in" && setGetPart("loop")}
              className="relative max-h-[70vh] h-full object-contain"
            />
          )}
          <button type="button" onClick={onClose} aria-label={v.close} title={v.close} className={`absolute right-2 top-2 flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70 ${FOCUS}`}>
            <X size={18} />
          </button>
        </div>
        {/* what it is */}
        <div className="flex w-full shrink-0 flex-col gap-3 overflow-y-auto p-4 md:w-80">
          <div className="flex items-start gap-3">
            <div className="relative w-16 shrink-0 overflow-hidden rounded" style={{ aspectRatio: "512 / 704" }}>
              <img src={assetUrl(thumb(series))} alt="" className="absolute inset-0 h-full w-full object-cover" />
              <img src={assetUrl(frameOf(card))} alt="" className="absolute inset-0 h-full w-full" />
            </div>
            <div className="min-w-0">
              <div className={`text-sm font-bold ${RARITY_TEXT[card.r] ?? "text-white/80"}`}>{card.r}</div>
              <h2 className="font-jp text-base font-bold leading-snug">{card.name}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 font-jp text-xs text-white/70">
                {card.m.map((m) => (
                  <span key={m} className="flex items-center gap-1">
                    <MemberBadge characterId={m} size={16} decorative />
                    {lang === "en" ? NAMES_EN[m] : (cards.members[m] ?? "").replace(/\s+/g, "")}
                  </span>
                ))}
              </div>
            </div>
          </div>
          {/* the card's own page: stats, skills, voices (cards.html?c=) */}
          <a href={`${import.meta.env.BASE_URL}cards.html?c=${series}`} className={`flex h-10 items-center justify-center gap-1.5 rounded-full bg-action-gradient font-jp text-xs font-medium text-white ${FOCUS}`}>
            {v.page}
            <ArrowUpRight size={14} aria-hidden />
          </a>
          {/* the views */}
          <div className="flex flex-wrap gap-1.5">
            <ViewButton on={view.kind === "art" && !view.after} onClick={() => setView({ kind: "art", after: false })}>{hasAfter ? v.before : v.art}</ViewButton>
            {hasAfter && <ViewButton on={view.kind === "art" && view.after} onClick={() => setView({ kind: "art", after: true })}>{v.after}</ViewButton>}
            {card.home?.map((id, i) => (
              <ViewButton key={id} on={view.kind === "home" && view.after === (i > 0)} onClick={() => setView({ kind: "home", after: i > 0 })}>
                <Sparkles size={12} aria-hidden />
                {v.home}
                {card.home!.length > 1 && <span className="text-white/60">{i === 0 ? v.before : v.after}</span>}
              </ViewButton>
            ))}
            {card.movie && (
              <ViewButton
                on={view.kind === "get"}
                onClick={() => {
                  setGetPart("in");
                  setView({ kind: "get" });
                }}
              >
                <Play size={12} aria-hidden />
                {v.get}
              </ViewButton>
            )}
          </div>
          {save && (
            <div className="font-jp text-xs text-white/70">
              {owned ? v.owned(new Date(owned).toLocaleDateString()) : v.notOwned}
              {!!save.lb[series] && <span className="ml-2">{v.lb(save.lb[series])}</span>}
            </div>
          )}
          <BannerLinks label={v.featured} ids={banners.fb} titles={titles} href={gachaHref} more={v.more} />
          <BannerLinks label={v.pool} ids={banners.pool} titles={titles} href={gachaHref} more={v.more} />
          {!banners.fb.length && !banners.pool.length && <p className="font-jp text-xs text-white/50">{v.none}</p>}
        </div>
      </div>
    </div>
  );
}

function ViewButton({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`flex h-8 items-center gap-1 rounded-full border px-3 font-jp text-xs transition touch:h-9 ${FOCUS} ${on ? "border-action bg-action/15 text-white" : "border-white/20 text-white/80 hover:text-white"}`}
    >
      {children}
    </button>
  );
}

function BannerLinks({ label, ids, titles, href, more }: { label: string; ids: number[]; titles?: Map<number, string>; href: (g: number) => string; more: (n: number) => string }) {
  const [all, setAll] = useState(false);
  if (!ids.length) return null;
  const shown = all ? ids : ids.slice(0, 8);
  return (
    <div>
      <div className="mb-1 font-jp text-[11px] font-semibold text-white/60">{label}</div>
      <ul className="grid grid-cols-2 gap-1.5">
        {shown.map((g) => (
          <li key={g}>
            <a href={href(g)} title={titles?.get(g)} className={`block overflow-hidden rounded ${FOCUS}`}>
              <img src={assetUrl(`/assets/gacha/banner/${g}.webp`)} alt={titles?.get(g) ?? String(g)} loading="lazy" className="block w-full" style={{ aspectRatio: "480 / 168" }} />
            </a>
          </li>
        ))}
      </ul>
      {ids.length > shown.length && (
        <button type="button" onClick={() => setAll(true)} className={`mt-1 font-jp text-[11px] text-action underline underline-offset-2 ${FOCUS}`}>
          {more(ids.length - shown.length)}
        </button>
      )}
    </div>
  );
}

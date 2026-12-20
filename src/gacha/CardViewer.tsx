import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, Play, Sparkles, X } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { MemberBadge } from "../components/MemberBadge";
import { NAMES_EN } from "./listState";
import { CardCorner } from "./CardCorner";
import { frameOf, fullArt, getMovie, homeFor, loadCards, RARITY_TEXT, listThumb, type CardEntry, type CardsFile } from "./cards";
import type { GachaSave } from "./state";
import type { Lang } from "./strings";
import { gachaSound } from "./sound";

/**
 * A card's art and animation (#156): the hover preview (the full art before training beside its home movie, the art
 * animated as the game's home screen loops it) wherever a card is listed, and the card viewer (art before / after
 * training, the home movie, the UR get movie, its banners), opened by a click in the gacha page as a popup, so a
 * result stays behind it; it links to the card's own page (card/<series>.html, CardPage).
 */

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";

const VIEWER = {
  ja: {
    before: "特訓前", after: "特訓後", art: "イラスト", home: "ホーム", get: "獲得演出", close: "閉じる",
    show: "表示", version: "特訓",
    featured: "ピックアップされたガチャ", pool: "排出されたガチャ", none: "ガチャには登場しません", owned: (d: string) => `${d}に獲得`,
    notOwned: "未獲得", lb: (n: number) => `解放Pt. ${n}`, view: "クリックで詳細", more: (n: number) => `ほか${n}件`, page: "カードのページ",
    prev: "前のカード", next: "次のカード",
  },
  en: {
    before: "Before training", after: "After training", art: "Art", home: "Home", get: "Get movie", close: "Close",
    show: "Show", version: "Training",
    featured: "Featured on", pool: "In the pool of", none: "Not in any gacha", owned: (d: string) => `Pulled ${d}`,
    notOwned: "Not pulled yet", lb: (n: number) => `${n} 解放Pt.`, view: "Click for details", more: (n: number) => `${n} more`, page: "Card page",
    prev: "Previous card", next: "Next card",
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
  // the animated version where the card has one (its home movie, portrait), else the art (portrait for a vertical card)
  const movie = homeFor(card, false);
  const vertical = isVertical(card);
  const W = movie ? 240 : vertical ? 260 : 420;
  const H = (movie ? W * 16 / 9 : vertical ? W * 1280 / 830 : W * 830 / 1280) + 52;
  const left = Math.min(h.x + 18, innerWidth - W - 8);
  const top = h.y + 18 + H > innerHeight ? Math.max(8, h.y - H - 18) : h.y + 18;
  return (
    <div className="pointer-events-none fixed z-50 overflow-hidden rounded-lg bg-[#0b0e14]/95 shadow-2xl ring-1 ring-white/15" style={{ left, top, width: W }} lang={lang}>
      {movie ? (
        <video key={movie} src={assetUrl(homeMovie(movie))} muted autoPlay loop playsInline className="block w-full object-cover" style={{ aspectRatio: "9 / 16" }} />
      ) : (
        <CardArt id={card.art[0]} vertical={vertical} />
      )}
      <Caption card={card} cards={cards} lang={lang} />
      <div className="px-2.5 pb-2 font-jp text-[10px] text-white/50">{VIEWER[lang].view}</div>
    </div>
  );
}

const homeMovie = (id: number) => `/assets/gacha/ur-home/${id}.mp4`;

/**
 * A BR (or mBR) card's full art is a vertical picture stored a quarter turn anticlockwise (image_card_full is 1280 × 830
 * for every card; its portrait crop, image_card_middle_vertical, stands upright): it's drawn turned back, in portrait.
 * No flag in the card data says so; the art does, on every BR checked (2026-12-19).
 */
export const isVertical = (card: CardEntry) => card.r === "BR" || card.r === "mBR";

/** A card's full art filling its box's width (`fit`: fitted inside its box): landscape, or a vertical card turned upright
 * in a portrait box. `onReady` once it's decoded. */
function CardArt({ id, vertical, alt = "", className = "", fit = false, onReady }: { id: number; vertical: boolean; alt?: string; className?: string; fit?: boolean; onReady?: () => void }) {
  const ready = useImageReady(onReady);
  if (!vertical && fit) return <img ref={ready} src={assetUrl(fullArt(id))} alt={alt} className={`h-full w-full object-contain ${className}`} />;
  if (!vertical) return <img ref={ready} src={assetUrl(fullArt(id))} alt={alt} className={`block w-full object-cover ${className}`} style={{ aspectRatio: "1280 / 830" }} />;
  // the landscape image sized to the box turned on its side (its width the box's height), rotated about its centre
  return (
    <div className={`relative w-full overflow-hidden ${className}`} style={{ aspectRatio: "830 / 1280" }}>
      <img
        ref={ready}
        src={assetUrl(fullArt(id))}
        alt={alt}
        className="absolute max-w-none"
        style={{ width: `${(1280 / 830) * 100}%`, height: `${(830 / 1280) * 100}%`, left: `${((1 - 1280 / 830) / 2) * 100}%`, top: `${((1 - 830 / 1280) / 2) * 100}%`, transform: "rotate(90deg)" }}
      />
    </div>
  );
}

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
/** what the viewer's picture shows: a full art, a home movie, or a part of the get movie, of one card (a layer kept on
 * screen while ‹ › loads the next card draws its own card, not the new one) */
type Layer = { key: string; series: number; vertical: boolean; name: string } & ({ kind: "art" | "home"; id: number } | { kind: "get"; part: "in" | "loop" });

/** A ref for an <img> that calls `onReady` once it's decoded (or failed), so it can be shown without a blank frame. */
function useImageReady(onReady?: () => void) {
  const cb = useRef(onReady);
  cb.current = onReady;
  return useCallback((img: HTMLImageElement | null) => {
    if (!img || !cb.current) return;
    const done = () => cb.current?.();
    const decode = () => void img.decode().then(done, done);
    if (img.complete) decode();
    else {
      img.addEventListener("load", decode, { once: true });
      img.addEventListener("error", done, { once: true });
    }
  }, []);
}

/**
 * A movie in the viewer's box, `onReady` once it plays from its start with enough of it in to go on without stopping:
 * a get movie opens on white, and one that started before it had buffered sat on that white frame (1.5 s on the user's
 * link, 2026-12-20). So it starts playing (which is what makes Safari load it), and if it isn't buffered through yet it
 * waits paused at its start until it is (canplaythrough), or 3 s. Where it can't play (autoplay refused: Low Power
 * Mode), its first frame is shown paused. `onPlaying` once, when it starts on screen (the get movie's sound cue).
 */
function ViewVideo({ src, loop, onReady, onEnded, onPlaying }: { src: string; loop: boolean; onReady: () => void; onEnded?: () => void; onPlaying?: () => void }) {
  const el = useRef<HTMLVideoElement>(null);
  const st = useRef({ shown: false, forced: false });
  const cbs = useRef({ onReady, onPlaying });
  cbs.current = { onReady, onPlaying };
  const show = useCallback((playing: boolean) => {
    if (st.current.shown) return;
    st.current.shown = true;
    cbs.current.onReady();
    if (playing) cbs.current.onPlaying?.();
  }, []);
  const play = useCallback(() => void el.current?.play().catch(() => show(false)), [show]);
  useEffect(() => {
    const id = setTimeout(() => {
      st.current.forced = true;
      if (el.current?.paused) play();
    }, 3000);
    return () => clearTimeout(id);
  }, [play]);
  return (
    <video
      ref={el}
      src={src}
      muted
      autoPlay
      loop={loop}
      playsInline
      preload="auto"
      onPlaying={(e) => {
        if (st.current.shown) return;
        const v = e.currentTarget;
        if (st.current.forced || v.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) return show(true);
        // not buffered through: back to its start, paused, until it is
        v.pause();
        v.currentTime = 0;
      }}
      onCanPlayThrough={(e) => {
        if (!st.current.shown && e.currentTarget.paused) play();
      }}
      onEnded={onEnded}
      onError={() => show(false)}
      className="h-full w-full object-contain"
    />
  );
}

/**
 * A card, big: its art before / after training, its home movie, its UR get movie (intro, then the loop, as the pull
 * plays it), what it is and the banners it was on (links to the gacha), and whether you've pulled it here.
 */
export function CardViewer({ series, lang, save, titles, onClose, gachaHref, nav, action }: {
  series: number;
  lang: Lang;
  save?: GachaSave;
  /** banner titles, for its banner list */
  titles?: Map<number, string>;
  onClose: () => void;
  /** the gacha page's address for a banner */
  gachaHref: (g: number) => string;
  /** stepping through a list (the exchange's 詳細, like the game's GachaExchangeCardDetailUI _prevButton / _nextButton) */
  nav?: { prev: () => void; next: () => void };
  /** a button for the card (the exchange's 引き換え: _exchangeButtonOn, or the grey _exchangeButtonOff when disabled) */
  action?: { label: string; disabled?: boolean; onClick: () => void };
}) {
  const v = VIEWER[lang];
  const [cards, setCards] = useState<CardsFile | null>(null);
  const [view, setView] = useState<View>({ kind: "art", after: false });
  const [getPart, setGetPart] = useState<"in" | "loop">("in");
  // the picture on screen (it stays until the wanted one has a frame), and the wanted one's key, for the reveal
  const [shown, setShown] = useState<Layer | null>(null);
  const wantedKey = useRef("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    loadCards().then(setCards, () => {});
    hideCardHover();
  }, []);
  // another card (‹ ›): its art, before training, from its first render (reset during render, so no render for the new
  // card runs with the old card's view: its movie isn't fetched and its sound doesn't start)
  const [viewSeries, setViewSeries] = useState(series);
  if (viewSeries !== series) {
    setViewSeries(series);
    setView({ kind: "art", after: false });
    setGetPart("in");
  }
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  // the get movie's sound: its BGM over the screen's (faded) and the card's get voice (sound.ts); ends when the view
  // changes or the viewer closes
  useEffect(() => {
    if (view.kind !== "get") return;
    gachaSound.startMoment(series);
    return () => gachaSound.endMoment();
  }, [view.kind, series]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (nav && e.key === "ArrowLeft") nav.prev();
      else if (nav && e.key === "ArrowRight") nav.next();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose, nav]);
  const card = cards?.cards[series];
  const owned = save?.owned[series];
  const banners = useMemo(() => {
    if (!card) return { fb: [], pool: [] };
    const fb = card.fb ?? [];
    return { fb, pool: (card.pool ?? []).filter((g) => !fb.includes(g)) };
  }, [card]);
  const after = view.kind !== "get" && view.after;
  const home = card ? homeFor(card, after) : null;
  const artId = card ? (after ? card.art[card.art.length - 1] : card.art[0]) : 0;
  const base = card ? { series, vertical: isVertical(card), name: card.name } : null;
  const wanted: Layer | null = !base
    ? null
    : view.kind === "get"
      ? { ...base, key: `${series}:get:${getPart}`, kind: "get", part: getPart }
      : view.kind === "home" && home
        ? { ...base, key: `${series}:home:${home}`, kind: "home", id: home }
        : { ...base, key: `${series}:art:${artId}`, kind: "art", id: artId };
  // which layer a reveal may bring up: the committed render's wanted one
  useLayoutEffect(() => {
    wantedKey.current = wanted?.key ?? "";
  });
  if (!card || !cards || !wanted) return null;
  const hasAfter = card.art.length > 1;
  // the one on screen, and the wanted one loading under it (invisible) until it has a frame
  const layers = shown && shown.key !== wanted.key ? [shown, wanted] : [wanted];
  const reveal = (l: Layer) => setShown((s) => (s?.key === l.key ? s : l.key === wantedKey.current ? l : s));
  const shownArt = shown?.kind === "art" && shown.series === series ? shown.id : artId;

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
        {/* the picture: art (landscape) or a movie (portrait), over the art blurred. One box size for every view, so
            switching doesn't resize the popup, and the view on screen stays until the next one has its first frame (a
            movie that has started playing, a picture decoded), so a switch never shows an empty box */}
        <div className="relative h-[min(56vh,110vw)] min-h-[min(56vw,60vh)] w-full shrink overflow-hidden bg-black md:h-[min(70vh,640px)] md:min-h-0 md:w-auto md:flex-1">
          <img src={assetUrl(fullArt(shownArt))} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-xl" />
          {layers.map((l) => {
            const hidden = !!shown && l.key !== shown.key;
            return (
              <div key={l.key} aria-hidden={hidden || undefined} className="absolute inset-0 flex items-center justify-center" style={hidden ? { opacity: 0.01 } : undefined}>
                {l.kind === "art" &&
                  (l.vertical ? (
                    <div className="relative h-full" style={{ aspectRatio: "830 / 1280" }}>
                      <CardArt id={l.id} vertical alt={l.name} onReady={() => reveal(l)} />
                    </div>
                  ) : (
                    <CardArt id={l.id} vertical={false} fit alt={l.name} onReady={() => reveal(l)} />
                  ))}
                {l.kind === "home" && <ViewVideo src={assetUrl(homeMovie(l.id))} loop onReady={() => reveal(l)} />}
                {l.kind === "get" && (
                  <ViewVideo
                    src={assetUrl(getMovie(l.series, l.part))}
                    loop={l.part === "loop"}
                    // the intro hands over to the loop only while it's the wanted one (not a previous card's, kept on screen)
                    onEnded={() => l.part === "in" && l.key === wantedKey.current && setGetPart("loop")}
                    onPlaying={() => l.part === "in" && gachaSound.movieStarted()}
                    onReady={() => reveal(l)}
                  />
                )}
              </div>
            );
          })}
          <button type="button" onClick={onClose} aria-label={v.close} title={v.close} className={`absolute right-2 top-2 flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70 ${FOCUS}`}>
            <X size={18} />
          </button>
          {nav &&
            ([["left-2", v.prev, nav.prev, ChevronLeft], ["right-2", v.next, nav.next, ChevronRight]] as const).map(([side, label, go, Icon]) => (
              <button key={side} type="button" onClick={go} aria-label={label} title={label} className={`absolute ${side} top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70 ${FOCUS}`}>
                <Icon size={22} />
              </button>
            ))}
        </div>
        {/* what it is */}
        <div className="flex w-full shrink-0 flex-col gap-3 overflow-y-auto p-4 md:w-80">
          <div className="flex items-start gap-3">
            <div className="relative w-16 shrink-0 overflow-hidden rounded" style={{ aspectRatio: "512 / 704" }}>
              <img src={assetUrl(listThumb(series, card))} alt="" className="absolute inset-0 h-full w-full object-cover" />
              <img src={assetUrl(frameOf(card))} alt="" className="absolute inset-0 h-full w-full" />
              <CardCorner sk={card.sk} mood={card.mo} ap={card.ap} />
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
          {action && (
            <button
              type="button"
              onClick={action.onClick}
              disabled={action.disabled}
              className={`h-10 rounded-full font-jp text-sm font-bold text-white enabled:bg-action-gradient disabled:bg-[#9cacb4] ${FOCUS}`}
            >
              {action.label}
            </button>
          )}
          {/* the card's own page: stats, skills, voices (card/<series>.html) */}
          <a href={`${import.meta.env.BASE_URL}card/${series}.html`} className={`flex h-10 items-center justify-center gap-1.5 rounded-full bg-action-gradient font-jp text-xs font-medium text-white ${FOCUS}`}>
            {v.page}
            <ArrowUpRight size={14} aria-hidden />
          </a>
          {/* the views: what to show (art, home movie, get movie) and, where there are two, before / after training */}
          <div className="flex flex-col items-start gap-2">
            {(card.home?.length || card.movie) && (
              <Segmented
                label={v.show}
                value={view.kind}
                options={[
                  { value: "art", label: v.art },
                  ...(card.home?.length ? [{ value: "home" as const, label: v.home, icon: <Sparkles size={12} aria-hidden /> }] : []),
                  ...(card.movie ? [{ value: "get" as const, label: v.get, icon: <Play size={12} aria-hidden /> }] : []),
                ]}
                onChange={(kind) => {
                  if (kind === "get") {
                    setGetPart("in");
                    gachaSound.unlock(); // a tap: browsers let sound start from one (the card page has no other)
                  }
                  setView(kind === "get" ? { kind } : { kind, after: view.kind !== "get" && view.after && (kind === "art" ? hasAfter : (card.home?.length ?? 0) > 1) });
                }}
              />
            )}
            {view.kind !== "get" && (view.kind === "art" ? hasAfter : (card.home?.length ?? 0) > 1) && (
              <Segmented
                label={v.version}
                value={view.after ? "after" : "before"}
                options={[
                  { value: "before", label: v.before },
                  { value: "after", label: v.after },
                ]}
                onChange={(x) => setView({ kind: view.kind, after: x === "after" })}
              />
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

/** One choice of several, as one pill split into segments (the chosen one in the game's gradient). */
export function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: { value: T; label: string; icon?: React.ReactNode }[];
  onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full rounded-full bg-white/[0.06] p-0.5 ring-1 ring-inset ring-white/15">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={`flex h-8 min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-full px-3 font-jp text-xs transition touch:h-9 ${FOCUS} ${
              on ? "bg-action-gradient font-medium text-white shadow" : "text-white/75 hover:text-white"
            }`}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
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

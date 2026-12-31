import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { assetUrl } from "../remoteAssets";
import { ArrowLeft } from "lucide-react";
import { HEADER_OUTER_PX, useSiteNav } from "../home/HomeNav";
import { CharaIcon } from "./CharaIcon";
import { Popup, RadioRow } from "../components/GamePopup";
import { MEMBER_ORDER, loadGachaIndex, type GachaIndex } from "./catalog";
import { NAMES_EN } from "./listState";
import { CardCorner } from "./CardCorner";
import { cardTitle, frameOf, loadCards, RARITY_ORDER, thumb, type CardEntry, type CardsFile } from "./cards";
import { CardHoverLayer, cardHover, hideCardHover } from "./CardViewer";
import { CardPage } from "./CardPage";
import { CardFilterRows } from "./CardFilterRows";
import { EMPTY, LIST_TEXT, SORT_KEY, filtersFromParams, filtersToParams, matchesFilters, sortValue, type Filters } from "./cardList";
import { loadSave, onSaveChangedElsewhere, storageWorks, storeSave, type GachaSave } from "./state";
import { useEscape } from "./escape";
import { sliced as slice9, ui } from "./TPopup";

/** a sprite 9-sliced at `u` px a unit, its borders as ui.json lists them ([left, bottom, right, top]) */
const sliced = (name: string, u: number, [l, b, r, t]: number[]): CSSProperties => slice9(u, name, l, t, r, b);
import { storeLang, STRINGS, type Lang } from "./strings";
import { setUiLang, useUiLang } from "../i18n/lang";

/**
 * The card collection (collection.html, #156; docs/card-viewer.md "The collection"): the cards you have in the simulator
 * (the save's `owned`, src/gacha/state.ts), as the game's own list of them shows them: the Training scene's カード一覧
 * (TrainingCardListPanel, level37 of the APK's data.unity3d), which lists only the cards you own (its empty text is
 * 「条件に合うカードを所持していません。」; the Member scene's card list likewise says 「表示するカードがありません。」),
 * as CardView cells, with the members in a column down its side that scrolls up and down (全員 and one icon each),
 * 所持数, 絞り込み and the sort button (CardSortModel.SortType), at the scene's rects and with its sprites (ui_sukusute_*,
 * scripts/export_gacha_ui.py), on every screen: the scene is landscape, so a wide screen gets it as the game shows it and
 * an upright phone the same layout scaled down. A tap opens the card's page, stepping through the same list.
 */

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";
/** a tap area larger than the control (the scene scaled to a phone draws some at under 40 px) */
const HIT = "before:absolute before:-inset-2 before:content-['']";
const BASE = import.meta.env.BASE_URL;
const INK = "#312933";
/** the Training scene's background: top_background_000000001, live select's Top (scripts/export_gacha_art.py, bg) */
const BG = "/assets/gacha/bg/top_background_1.webp";

/** CardSortModel.SortType, the ones the simulator has the data for: Time (入手順: when first drawn), Rarity,
 * LimitBreak (解放Lv.: the save's limit breaks, LimitBreakPanel.tsx), the four stats (the card's at the top of its last
 * stage, cards.json), ConsumeAP. Level and skill level need training, which the simulator doesn't have (left out, #375) */
type CSort = "time" | "rarity" | "lb" | "smile" | "pure" | "cool" | "mental" | "ap";
const CSORTS: CSort[] = ["time", "rarity", "lb", "smile", "pure", "cool", "mental", "ap"];

const TEXT = {
  ja: {
    title: "カード一覧", all: "全員", having: "所持数", empty: "表示するカードがありません。", filterEmpty: "条件に合うカードを\n所持していません。",
    toGacha: "ガチャへ", filter: "絞り込み", sort: "並び替え", asc: "昇順", desc: "降順",
    noStorage: "このブラウザはこのサイトの記録を残さないため、ガチャで引いたカードはここに出ません。", close: "閉じる",
    sorts: { time: "入手順", rarity: "レアリティ", lb: "解放Lv.", smile: "スマイル", pure: "ピュア", cool: "クール", mental: "メンタル", ap: "消費AP" } as Record<CSort, string>,
  },
  en: {
    title: "Your cards", all: "All", having: "Owned", empty: "No cards yet.", filterEmpty: "You have no cards\nthat match.",
    toGacha: "To the gacha", filter: "Filter", sort: "Sort", asc: "Ascending", desc: "Descending",
    noStorage: "This browser isn't keeping this site's data, so cards you pull on the gacha page can't show up here.", close: "Close",
    sorts: { time: "Newest", rarity: "Rarity", lb: "Limit break", smile: "Smile", pure: "Pure", cool: "Cool", mental: "Mental", ap: "AP" } as Record<CSort, string>,
  },
};

interface State {
  f: Filters;
  sort: CSort;
  asc: boolean;
  card: number | null;
}

function fromUrl(search: string): State {
  const p = new URLSearchParams(search);
  const sort = p.get("sort") as CSort;
  // (cards.html's q, own and sort don't apply here)
  return { f: { ...filtersFromParams(p), q: "", own: false, sort: "", asc: false }, sort: CSORTS.includes(sort) ? sort : "time", asc: p.get("dir") === "asc", card: Number(p.get("c")) || null };
}

function toUrl(s: State): string {
  const q = filtersToParams({ ...s.f, q: "", own: false, sort: "", asc: false, group: "rarity" });
  if (s.sort !== "time") q.set("sort", s.sort);
  if (s.asc) q.set("dir", "asc");
  if (s.card) q.set("c", String(s.card));
  return `${BASE}collection.html${q.toString() ? `?${q}` : ""}`;
}

const sortKey = (sort: CSort, series: number, c: CardEntry, save: GachaSave): number =>
  sort === "time" ? (save.owned[series] ?? 0) : sort === "lb" ? (save.lbLv[series] ?? 0) : SORT_KEY[sort](c);

/** the cell's sort view (TrainingCardListCell.SetSortView: the value the list is sorted by, under the card); 解放Lv.'s is
 * the limit-break marks (LimitBreakMarks) */
function sortView(sort: Exclude<CSort, "time" | "lb">, c: CardEntry, lang: Lang): string {
  return sort === "rarity" ? c.r : sortValue(sort, c, lang);
}

/**
 * TrainingCardListCell's LimitBreakCount sort view: a ui_sukusute_icon_limitbreak (50 at ×1.2) per break, from the right
 * (LimitBreak1 at x 68.6 off the cell's centre, then 25 to the left each), 86.7 below the centre of its 162 × 220 cell.
 */
function LimitBreakMarks({ n, cellW }: { n: number; cellW: number }) {
  const c = cellW / 162;
  const xs = [68.6, 43.6, 18.6, -6.4, -31.4];
  return (
    <>
      {xs.slice(0, Math.min(n, xs.length)).map((x, i) => (
        <img key={i} src={ui("ui_sukusute_icon_limitbreak")} alt="" className="pointer-events-none absolute" style={{ left: (81 + x - 30) * c, top: (110 + 86.7 - 30) * c, width: 60 * c, height: 60 * c }} />
      ))}
    </>
  );
}

/**
 * `embedded`: the gacha page's own copy when this browser won't keep the save (storageWorks false): the collection over it,
 * reading and changing the save it holds in memory and following its language, its address left alone, ガチャ closing it.
 */
export default function CollectionPage({ embedded }: {
  embedded?: { save: GachaSave; onSave: (next: GachaSave) => void; lang: Lang; onLang: () => void; onClose: () => void };
} = {}) {
  const nav = useSiteNav("cards", { enabled: !embedded });
  const stageRef = useRef<HTMLDivElement>(null);
  // the site's UI language, kept in step with Settings and the other pages (src/i18n/lang.ts)
  const ownLang: Lang = useUiLang();
  const setLang = setUiLang;
  const lang = embedded?.lang ?? ownLang;
  const t = TEXT[lang];
  const lt = LIST_TEXT[lang];
  const s = STRINGS[lang];
  const [cards, setCards] = useState<CardsFile | null>(null);
  const [index, setIndex] = useState<GachaIndex | null>(null);
  const [st, setSt] = useState<State>(() => fromUrl(embedded ? "" : location.search));
  const [draft, setDraft] = useState<Filters | null>(null);
  const [sorting, setSorting] = useState<{ sort: CSort; asc: boolean } | null>(null);
  const [ownSave, setSave] = useState(loadSave);
  const save = embedded?.save ?? ownSave;
  // a limit break on a card's page: kept (and stored, where the browser keeps it)
  const keepSave = (next: GachaSave) => {
    if (embedded) embedded.onSave(next);
    else {
      setSave(next);
      storeSave(next);
    }
  };
  const [storage] = useState(storageWorks);
  const [failed, setFailed] = useState(false);
  const [listScroll, setListScroll] = useState(0);
  const [vw, setVw] = useState(() => innerWidth);
  const [vh, setVh] = useState(() => Math.max(1, innerHeight - (!embedded && nav.wide ? HEADER_OUTER_PX : 0)));
  // the card window scrolls, not the page (as the game's grid): where it was is kept for coming back from a card
  const gridRef = useRef<HTMLDivElement>(null);

  // the gacha page's copy tries again in place: a reload would lose the save it holds
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    loadCards().then(setCards, () => setFailed(true));
  }, [attempt]);
  useEffect(() => {
    loadGachaIndex().then(setIndex, () => {});
    const onResize = () => {
      const el = stageRef.current;
      if (el && el.clientWidth > 0 && el.clientHeight > 0) {
        setVw(el.clientWidth);
        setVh(el.clientHeight);
      } else {
        setVw(innerWidth);
        setVh(Math.max(1, innerHeight - (!embedded && nav.wide ? HEADER_OUTER_PX : 0)));
      }
    };
    // another tab pulling, or back from the gacha in this tab: the list follows the save
    const off = onSaveChangedElsewhere(setSave);
    addEventListener("resize", onResize);
    return () => {
      removeEventListener("resize", onResize);
      off();
    };
  }, [embedded, nav.wide]);
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const sync = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setVw(el.clientWidth);
        setVh(el.clientHeight);
      }
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [embedded, nav.wide, st.card]);
  useEffect(() => {
    if (embedded) return;
    const url = toUrl(st);
    if (url !== location.pathname + location.search) history.replaceState(history.state, "", url);
  }, [st, embedded]);
  // the gacha page's copy: Escape closes a card's page, then the collection (escape.ts)
  // (and the filter and sort popups, which don't take Escape themselves, first)
  useEscape(
    () => (draft ? setDraft(null) : sorting ? setSorting(null) : st.card ? setSt((x) => ({ ...x, card: null })) : embedded?.onClose()),
    !!embedded || !!draft || !!sorting,
  );
  // the gacha page's copy scrolls in its overlay, not the window CardPage scrolls to the top: a new card starts at the top
  useEffect(() => {
    if (embedded && st.card) document.querySelector("[data-collection-overlay]")?.scrollTo({ top: 0 });
  }, [embedded, st.card]);
  useEffect(() => {
    // the gacha page's copy leaves the address (and the title) to the gacha page
    if (embedded) return;
    const onPop = () => setSt(fromUrl(location.search));
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, [embedded]);
  useEffect(() => {
    if (embedded) return;
    document.title = `${st.card && cards?.cards[st.card] ? `${cardTitle(cards.cards[st.card], lang)} · ` : ""}${t.title} — Hasunosora Archive`;
  }, [st.card, cards, lang, t.title, embedded]);
  useLayoutEffect(() => {
    if (!st.card && gridRef.current) gridRef.current.scrollTop = listScroll;
  }, [st.card, listScroll, cards]);
  // a card the catalog doesn't have (an old or mistyped link): the list, without it in the address
  useEffect(() => {
    if (cards && st.card && !cards.cards[st.card]) setSt((x) => ({ ...x, card: null }));
  }, [cards, st.card]);

  const order = useMemo(() => {
    if (!cards) return [] as number[];
    const f = st.f;
    const list = Object.keys(save.owned)
      .map(Number)
      .filter((k) => {
        const c = cards.cards[k];
        return !!c && matchesFilters(c, f);
      });
    const dir = st.asc ? 1 : -1;
    const byRarity = (a: number, b: number) => RARITY_ORDER.indexOf(cards.cards[a].r) - RARITY_ORDER.indexOf(cards.cards[b].r) || a - b;
    return list.sort((a, b) => dir * (sortKey(st.sort, a, cards.cards[a], save) - sortKey(st.sort, b, cards.cards[b], save)) || byRarity(a, b));
  }, [cards, st, save]);

  const ownedCount = cards ? Object.keys(save.owned).filter((k) => cards.cards[k]).length : 0;
  const filterCount = [st.f.rarity, st.f.limited, st.f.style, st.f.mood, st.f.ap, st.f.source].filter(Boolean).length;

  const open = useCallback(
    (series: number) => {
      hideCardHover();
      if (!st.card) setListScroll(gridRef.current?.scrollTop ?? 0);
      const next = { ...st, card: series };
      if (embedded) {
        setSt(next);
        return;
      }
      if (st.card) history.replaceState({ fromList: history.state?.fromList ?? false }, "", toUrl(next));
      else history.pushState({ fromList: true }, "", toUrl(next));
      setSt(next);
    },
    [st, embedded],
  );
  const back = useCallback(() => {
    if (embedded) setSt({ ...st, card: null });
    else if (history.state?.fromList) history.back();
    else {
      history.replaceState(null, "", toUrl({ ...st, card: null }));
      setSt({ ...st, card: null });
    }
  }, [st, embedded]);
  const toggleLang = () => {
    if (embedded) return embedded.onLang();
    const next: Lang = lang === "ja" ? "en" : "ja";
    storeLang(next);
    setLang(next);
  };

  if (st.card && cards?.cards[st.card]) {
    return (
      <>
        {nav.header}
        <CardPage
          series={st.card}
          cards={cards}
          index={index}
          lang={lang}
          save={save}
          onSave={keepSave}
          list={order.includes(st.card) ? order : [st.card]}
          onBack={back}
          onOpen={open}
          onMember={(m) => {
            setListScroll(0);
            const next = { ...st, f: { ...EMPTY, member: m }, card: null };
            if (!embedded) history.pushState(null, "", toUrl(next));
            setSt(next);
          }}
          gachaHref={(g) => `${BASE}gacha.html?g=${g}`}
          topOffset={!embedded && nav.wide ? HEADER_OUTER_PX : 0}
          header={
            <>
              <button type="button" onClick={toggleLang} className={`h-11 shrink-0 rounded-md px-2.5 font-jp text-xs text-muted hover:bg-surface hover:text-fg ${FOCUS}`}>
                {s.switchLang}
              </button>
              {!embedded && nav.mobileMenuButton({ size: 18, className: `h-11 w-11 rounded-md text-muted hover:bg-surface hover:text-fg ${FOCUS}` })}
            </>
          }
        />
        {nav.menu}
      </>
    );
  }

  // TrainingCardListPanel's rects, in the scene's units (the canvas is landscape, 1920 × 1080), fitted to a wide screen.
  // An upright phone, which the landscape scene doesn't fit, keeps its column and window (the user's pick, 2026-12-21):
  // the side menu narrowed to 16 % of the width (its icons smaller, still one across, scrolling up and down), the card
  // window the rest, three cells across, and the window's bottom row moved under it, so it never covers a card
  const portrait = vw < vh;
  // a phone on its side (the scene's own orientation, but short): the scene fitted to it as on a wide screen, except the
  // cards, which keep about 90 px rather than shrinking with it (at 844 × 390 the scene's 162 would be 58 px: the user's
  // pick, 2026-12-21), more of them to a row and the card window scrolling
  const sideways = !portrait && vh < 520;
  const u = portrait ? vw / 877 : Math.min(vw / 1920, vh / 1080);
  const px = (n: number) => n * u;
  const font = (n: number) => Math.max(10, n * u);
  const jp: CSSProperties = { fontFamily: '"Noto Sans JP", sans-serif', fontWeight: 500 };
  const setF = (f: Filters) => setSt({ ...st, f });
  const abs = (style: CSSProperties): CSSProperties => ({ position: "absolute", ...style });

  const head = px(156);
  const bgSize = Math.ceil(Math.max(px(2048), vw, vh));
  // the phone's bar under the window: the bottom row's tallest control (絞り込み, 99) and a margin
  const bar = portrait ? px(99) + 16 : 0;
  const side = portrait ? Math.round(vw * 0.16) : px(259);
  const icon = portrait ? side - 16 : px(140);
  const winLeft = portrait ? side - 4 : px(241);
  // the window's bottom row (所持数, 絞り込み, the sort) tops out 172.5 up (絞り込み: 99 tall, centred 123 up). The game's grid
  // scrolls under it, its 125 of padding clearing the last row; on a phone on its side, where that row is a third of the
  // window, the grid stops above it instead, so no card is ever under it
  const rowTop = px(123 - 49.5 + 99);
  const gridInset = portrait
    ? { left: 12, right: 8, top: 10, bottom: 10 }
    : { left: px(85), right: px(37), top: px(40), bottom: sideways ? rowTop + 6 : px(40) };
  const gap = portrait ? (vw < 360 ? 6 : 8) : sideways ? 8 : px(14);
  const cellW = portrait ? Math.floor((vw - winLeft - gridInset.left - gridInset.right - 2 * gap) / 3) : sideways ? 90 : px(162);
  const cellH = cellW * (220 / 162);

  // the bottom row's controls (HavingNum 252 × 72, FilterButton 93 × 99, SortButton 290.7 × 80), each at its own size
  const having = (
    <div className="relative shrink-0" style={{ width: px(252), height: px(72) }}>
      <div style={abs({ inset: 0, boxSizing: "border-box", ...sliced("ui_sukusute_obi_card_num", u, [140, 0, 100, 0]) })} />
      <span className="whitespace-nowrap text-white" style={abs({ left: px(36), top: "50%", transform: "translateY(-50%)", ...jp, fontSize: font(26) })}>
        {t.having}
      </span>
      <span className="flex items-baseline justify-center whitespace-nowrap tabular-nums text-white" style={abs({ left: px(140), width: px(112), top: "50%", transform: "translateY(-50%)", ...jp, fontSize: font(32), lineHeight: 1 })}>
        {ownedCount}
      </span>
    </div>
  );
  const filterButton = (
    <button type="button" onClick={() => setDraft(st.f)} aria-label={t.filter} title={t.filter} className={`relative shrink-0 ${HIT} ${FOCUS}`} style={{ width: px(93), height: px(99) }}>
      <img src={ui(filterCount ? "ui_sukusute_btn_filter" : "ui_sukusute_btn_filter_off")} alt="" className="h-full w-full" />
    </button>
  );
  const sortButton = (
    <div className="relative shrink-0" style={{ width: px(290.7), height: px(80) }}>
      <div style={abs({ inset: 0, boxSizing: "border-box", ...sliced("ui_sukusute_btn_07_on", u, [40, 0, 40, 0]) })} />
      <button type="button" onClick={() => setSorting({ sort: st.sort, asc: st.asc })} className={`truncate text-left text-white ${FOCUS}`} style={abs({ left: px(25), top: 0, bottom: 0, width: px(290.7 - 115), ...jp, fontSize: font(32) })}>
        {t.sorts[st.sort]}
      </button>
      <button
        type="button"
        onClick={() => setSt({ ...st, asc: !st.asc })}
        aria-label={st.asc ? t.asc : t.desc}
        title={st.asc ? t.asc : t.desc}
        className={`flex items-center justify-end ${HIT} ${FOCUS}`}
        style={abs({ right: px(4.5), top: 0, bottom: 0, width: px(76.5) })}
      >
        <img src={ui(st.asc ? "ui_sukusute_icon_sort_01" : "ui_sukusute_icon_sort_02")} alt="" style={{ width: px(48), height: px(40), marginRight: px(18.9) }} />
      </button>
    </div>
  );

  return (
    <div
      className={`${embedded ? "absolute" : "fixed"} inset-0 flex flex-col overflow-hidden bg-ink text-[#312933]`}
      lang={lang}
    >
      {nav.header}
      <div
        ref={stageRef}
        className="relative min-h-0 flex-1 overflow-hidden"
        style={{
          paddingTop: !embedded && nav.wide ? undefined : "env(safe-area-inset-top)",
          paddingBottom: "env(safe-area-inset-bottom)",
          paddingLeft: "env(safe-area-inset-left)",
          paddingRight: "env(safe-area-inset-right)",
          // the scene's background (DeckEditBackground: BG_LiveTop, a 2048-unit square at the centre, untinted, over
          // ImgBack's white), which the window's translucent rim is drawn to sit on; at least covering the screen, where
          // the scene's scale would leave white at the sides of a wide phone
          // (the old pale gradient under it, should the picture not load)
          background: `url(${assetUrl(BG)}) center / ${bgSize}px ${bgSize}px no-repeat, linear-gradient(#eef1f7, #dfe5f0)`,
        }}
      >
      <div className="relative h-full w-full">
        {/* Title (429 × 156 at the top left): ui_sukusute_obi_title, sliced, 「カード一覧」 */}
        <div className="flex items-center" style={abs({ left: 0, top: 0, height: head, minWidth: px(429), ...sliced("ui_sukusute_obi_title", u, [10, 0, 90, 0]), paddingLeft: px(14), paddingRight: px(30) })}>
          {embedded ? (
            // the gacha page's copy: back to the gacha (home would leave the page holding the only save)
            <button type="button" onClick={embedded.onClose} aria-label={t.close} title={t.close} className={`mr-1 flex items-center justify-center rounded-md text-[#312933] ${FOCUS}`}>
              <ArrowLeft size={Math.round(Math.max(22, px(48)))} />
            </button>
          ) : (
            nav.homeOrMenu({ size: Math.round(Math.max(22, px(48))), className: `mr-1 flex items-center justify-center rounded-md text-[#312933] ${FOCUS}` })
          )}
          <h1 style={{ ...jp, fontSize: font(50), lineHeight: 1 }} className="whitespace-nowrap">
            {t.title}
          </h1>
        </div>
        {/* where the game's 期 dropdown (Generation, 266 × 156, top right) sits: the site's links */}
        <div className="flex items-center gap-1" style={abs({ right: px(20), top: 0, height: head })}>
          {embedded ? (
            <button type="button" onClick={embedded.onClose} className={`whitespace-nowrap rounded-md px-2 py-2 font-jp text-[#312933]/70 hover:text-[#312933] ${FOCUS}`} style={{ fontSize: Math.max(12, px(28)) }}>
              {lt.gacha}
            </button>
          ) : (
            <a href={`${BASE}gacha.html`} className={`whitespace-nowrap rounded-md px-2 py-2 font-jp text-[#312933]/70 hover:text-[#312933] ${FOCUS}`} style={{ fontSize: Math.max(12, px(28)) }}>
              {lt.gacha}
            </a>
          )}
          <button type="button" onClick={toggleLang} className={`whitespace-nowrap rounded-md px-2 py-2 font-jp text-[#312933]/70 hover:text-[#312933] ${FOCUS}`} style={{ fontSize: Math.max(12, px(28)) }}>
            {s.switchLang}
          </button>
        </div>

        {/* SideMenu (259 wide, from 155 down to the bottom): ui_sukusute_window_03, 全員, the line, and the members in a
            column that scrolls up and down (TrainingCharaIconListView: Scroller vertical, 140 cells, one across). A phone
            gets it narrowed: 全員 over the line, then the icons */}
        <div style={abs({ left: 0, top: head, bottom: portrait ? bar : px(-20), width: side })}>
          <div style={abs({ inset: 0, boxSizing: "border-box", ...sliced("ui_sukusute_window_03", portrait ? side / 420 : u, [80, 195, 130, 195]) })} />
          <button
            type="button"
            aria-pressed={st.f.member === null}
            onClick={() => setF({ ...st.f, member: null })}
            className={`flex items-center rounded-md ${HIT} ${FOCUS}`}
            style={portrait ? abs({ left: 6, right: 8, top: 10, height: 26, gap: 4, justifyContent: "center" }) : abs({ left: px(41), top: px(80), height: px(60), gap: px(14) })}
          >
            <span className="relative shrink-0" style={{ ...sliced("ui_sukusute_base_07", portrait ? 0.8 : u, [9, 9, 9, 9]), boxSizing: "border-box", width: portrait ? 16 : px(48), height: portrait ? 16 : px(48) }}>
              {st.f.member === null && (
                // CheckImage on CheckBase's centre (−38, 2 against −38.3, 1.4)
                <img src={ui("ui_sukusute_icon_check")} alt="" className="absolute left-1/2 top-1/2 max-w-none -translate-x-1/2 -translate-y-1/2" style={portrait ? { width: 18, height: 15 } : { width: px(52), height: px(42) }} />
              )}
            </span>
            <span className="whitespace-nowrap" style={{ ...jp, fontSize: portrait ? 11 : font(30), color: INK }}>
              {t.all}
            </span>
          </button>
          <img src={ui("ui_sukusute_line_01")} alt="" style={portrait ? abs({ left: 0, top: 42, width: side - 8, height: 2 }) : abs({ left: 0, top: px(178), width: px(210), height: Math.max(1, px(6)) })} />
          <div className="overflow-y-auto overflow-x-hidden [scrollbar-width:none]" style={portrait ? abs({ left: 0, right: 4, top: 48, bottom: 10 }) : abs({ left: px(27), right: px(67), top: px(209), bottom: px(110) })}>
            <div className="flex flex-col items-center" style={{ width: portrait ? "100%" : px(160.9), paddingTop: portrait ? 4 : px(10), gap: portrait ? 6 : px(10), paddingBottom: portrait ? 6 : px(10) }}>
              {MEMBER_ORDER.map((m) => {
                const on = st.f.member === m;
                return (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setF({ ...st.f, member: on ? null : m })}
                    title={lang === "en" ? NAMES_EN[m] : cards?.members[m]}
                    className={`relative flex shrink-0 items-center justify-center rounded-full ${FOCUS}`}
                    style={{ width: icon, height: icon }}
                  >
                    {/* IconHilite (150 at ×1.1, 5 below the centre) behind CommonCharaIcon (256 at ×0.6), as the cell draws them */}
                    {on && <img src={ui("ui_sukusute_icon_frame_01_on")} alt="" className="pointer-events-none absolute max-w-none" style={{ width: (icon * 165) / 140, height: (icon * 165) / 140, left: (icon * (140 - 165)) / 280, top: (icon * (140 - 165 + 10)) / 280 }} />}
                    <span className="relative">
                      <CharaIcon chara={m} color={cards?.colors?.[m]} size={(icon * 153.6) / 140} />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Cards (from 241 to the right edge, 155 down to 20 above the bottom): ui_sukusute_window_03_re, the grid inside
            it (TrainingCardListView: 162 × 220 cells, 14 apart across and 10 down, as many across as fit; a phone's three),
            and its bottom row: 所持数 (HavingNum) at the left, 絞り込み and the sort button at the right, 123 up */}
        <div style={abs({ left: winLeft, right: 0, top: head, bottom: portrait ? bar : px(20) })}>
          <div style={abs({ inset: 0, boxSizing: "border-box", ...sliced("ui_sukusute_window_03_re", portrait ? side / 420 : u, [130, 195, 80, 195]) })} />
          <div ref={gridRef} className="overflow-y-auto overflow-x-hidden overscroll-contain [scrollbar-width:thin]" style={abs(gridInset)}>
            {!cards && (
              <p className="text-center font-jp text-sm text-[#312933]/70" style={{ paddingTop: portrait ? 60 : px(160) }}>
                {failed ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (!embedded) return location.reload();
                      setFailed(false);
                      setAttempt((n) => n + 1);
                    }}
                    className={`underline underline-offset-4 ${FOCUS}`}
                  >
                    {s.retry}
                  </button>
                ) : (
                  lt.loading
                )}
              </p>
            )}
            {cards && ownedCount === 0 && (
              <div className="flex flex-col items-center gap-4 text-center" style={{ paddingTop: portrait ? 60 : px(160) }}>
                <p style={{ ...jp, fontSize: font(40), color: INK }}>{t.empty}</p>
                {/* opened by itself in a browser that won't keep the save: why it's empty (the gacha page opens its own copy) */}
                {!storage && !embedded && <p className="max-w-[28em] px-4 font-jp text-xs leading-relaxed text-[#312933]/70">{t.noStorage}</p>}
                {embedded ? (
                  <button type="button" onClick={embedded.onClose} className={`rounded-full bg-action-gradient px-5 py-2 font-jp text-sm text-white ${FOCUS}`}>
                    {t.toGacha}
                  </button>
                ) : (
                  <a href={`${BASE}gacha.html`} className={`rounded-full bg-action-gradient px-5 py-2 font-jp text-sm text-white ${FOCUS}`}>
                    {t.toGacha}
                  </a>
                )}
              </div>
            )}
            {cards && ownedCount > 0 && order.length === 0 && (
              <p className="whitespace-pre-line text-center" style={{ ...jp, fontSize: font(50), color: INK, paddingTop: portrait ? 60 : px(160) }}>
                {t.filterEmpty}
              </p>
            )}
            <ul
              className="grid justify-center"
              style={{
                gridTemplateColumns: portrait ? `repeat(3, ${cellW}px)` : `repeat(auto-fill, ${cellW}px)`,
                columnGap: gap,
                rowGap: portrait || sideways ? gap : px(10),
                paddingTop: portrait ? 2 : sideways ? 8 : px(60),
                paddingBottom: portrait ? 4 : sideways ? 8 : px(125),
              }}
            >
              {cards &&
                order.map((k) => {
                  const c = cards.cards[k];
                  // the sort view: the value sorted by, but not the time for 入手順 (the card's page tells when it came)
                  // 解放Lv.'s sort view is its marks
                  const view = st.sort === "time" || st.sort === "lb" ? null : sortView(st.sort, c, lang);
                  return (
                    <li key={k} className="[content-visibility:auto]" style={{ containIntrinsicSize: `auto ${cellH}px` }}>
                      <a
                        href={toUrl({ ...st, card: k })}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                          e.preventDefault();
                          open(k);
                        }}
                        {...cardHover(k)}
                        className={`group relative block w-full overflow-hidden rounded-md shadow-sm ${FOCUS}`}
                        style={{ height: cellH }}
                        title={`${c.r} ${cardTitle(c, lang)}`}
                      >
                        {/* CardView: the art you have (before training: the simulator doesn't train), its frame and corner */}
                        <img src={assetUrl(thumb(k))} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
                        <img src={assetUrl(frameOf(c))} alt="" loading="lazy" className="absolute inset-0 h-full w-full" />
                        <CardCorner sk={c.sk} mood={c.mo} ap={c.ap} />
                        {st.sort === "lb" && <LimitBreakMarks n={save.lbLv[k] ?? 0} cellW={cellW} />}
                        {view && (
                          <span className="absolute inset-x-[6%] bottom-[5%] truncate rounded-full bg-[#312933]/85 text-center font-sans tabular-nums text-white" style={{ fontSize: Math.max(8, cellW * 0.12), padding: `${cellW * 0.012}px ${cellW * 0.04}px` }}>
                            {view}
                          </span>
                        )}
                      </a>
                    </li>
                  );
                })}
            </ul>
          </div>
          {!portrait && (
            <>
              {/* HavingNum, centred 221 across and 123 up */}
              <div style={abs({ left: px(221 - 126), bottom: px(123 - 36) })}>{having}</div>
              {/* SortFilter: 絞り込み right against the sort button, its right edge 3 in from the window's */}
              <div className="flex items-center" style={abs({ right: px(3), bottom: px(123 - 49.5), height: px(99) })}>
                {filterButton}
                {sortButton}
              </div>
            </>
          )}
        </div>
        {portrait && (
          <div className="flex items-center gap-2" style={abs({ left: 8, right: 8, bottom: 0, height: bar })}>
            {having}
            <span className="flex-1" />
            {filterButton}
            {sortButton}
          </div>
        )}
      </div>

      {/* the gacha page draws its own for its copy */}
      {!embedded && <CardHoverLayer lang={lang} />}
      {draft && (
        <div className="fixed inset-0 z-50">
          <Popup
            title={t.filter}
            labels={s}
            onCancel={() => setDraft(null)}
            onReset={() => setDraft({ ...EMPTY, member: draft.member })}
            onOk={() => {
              setF(draft);
              setDraft(null);
            }}
          >
            <CardFilterRows draft={draft} setDraft={setDraft} lang={lang} />
          </Popup>
        </div>
      )}
      {sorting && (
        <div className="fixed inset-0 z-50">
          <Popup
            title={t.sort}
            labels={s}
            onCancel={() => setSorting(null)}
            onReset={() => setSorting({ sort: "time", asc: false })}
            onOk={() => {
              setSt({ ...st, ...sorting });
              setSorting(null);
            }}
          >
            <RadioRow label={t.sort} value={sorting.sort} onChange={(sort) => setSorting({ ...sorting, sort })} options={CSORTS.map((v) => ({ value: v, label: t.sorts[v] }))} />
            <RadioRow
              label={`${t.asc} / ${t.desc}`}
              value={sorting.asc ? 1 : 0}
              onChange={(v) => setSorting({ ...sorting, asc: v === 1 })}
              options={[
                { value: 0, label: t.desc },
                { value: 1, label: t.asc },
              ]}
            />
          </Popup>
        </div>
      )}
      </div>
      {nav.menu}
    </div>
  );
}

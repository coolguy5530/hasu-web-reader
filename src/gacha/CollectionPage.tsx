import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { assetUrl } from "../remoteAssets";
import { HomeLink } from "../components/HomeLink";
import { MemberBadge } from "../components/MemberBadge";
import { Popup, RadioRow } from "../components/GamePopup";
import { MEMBER_ORDER, loadGachaIndex, type GachaIndex } from "./catalog";
import { NAMES_EN } from "./listState";
import { CardCorner } from "./CardCorner";
import { frameOf, loadCards, RARITY_ORDER, thumb, type CardEntry, type CardsFile } from "./cards";
import { CardHoverLayer, cardHover, hideCardHover } from "./CardViewer";
import { CardPage } from "./CardPage";
import { CardFilterRows } from "./CardFilterRows";
import { EMPTY, LIST_TEXT, SORT_KEY, filtersFromParams, filtersToParams, sourceOf, type Filters } from "./cardList";
import { loadSave, type GachaSave } from "./state";
import { ui } from "./TPopup";
import { loadLang, storeLang, STRINGS, type Lang } from "./strings";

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
const BASE = import.meta.env.BASE_URL;
const INK = "#312933";

/** CardSortModel.SortType, the ones the simulator has the data for: Time (入手順: when first drawn), Rarity,
 * LimitBreak (here the card's 解放Pt.), the four stats (the card's at the top of its last stage, cards.json), ConsumeAP */
type CSort = "time" | "rarity" | "lb" | "smile" | "pure" | "cool" | "mental" | "ap";
const CSORTS: CSort[] = ["time", "rarity", "lb", "smile", "pure", "cool", "mental", "ap"];

const TEXT = {
  ja: {
    title: "カード一覧", all: "全員", having: "所持数", empty: "表示するカードがありません。", filterEmpty: "条件に合うカードを\n所持していません。",
    toGacha: "ガチャへ", filter: "絞り込み", sort: "並び替え", asc: "昇順", desc: "降順", lb: (n: number) => `解放Pt. ${n.toLocaleString()}`,
    sorts: { time: "入手順", rarity: "レアリティ", lb: "解放Pt.", smile: "スマイル", pure: "ピュア", cool: "クール", mental: "メンタル", ap: "消費AP" } as Record<CSort, string>,
  },
  en: {
    title: "Your cards", all: "All", having: "Owned", empty: "No cards yet.", filterEmpty: "You have no cards\nthat match.",
    toGacha: "To the gacha", filter: "Filter", sort: "Sort", asc: "Ascending", desc: "Descending", lb: (n: number) => `${n.toLocaleString()} pt`,
    sorts: { time: "Newest", rarity: "Rarity", lb: "Points", smile: "Smile", pure: "Pure", cool: "Cool", mental: "Mental", ap: "AP" } as Record<CSort, string>,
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
  const q = filtersToParams({ ...s.f, q: "", own: false, sort: "", asc: false });
  if (s.sort !== "time") q.set("sort", s.sort);
  if (s.asc) q.set("dir", "asc");
  if (s.card) q.set("c", String(s.card));
  return `${BASE}collection.html${q.toString() ? `?${q}` : ""}`;
}

const sortKey = (sort: CSort, series: number, c: CardEntry, save: GachaSave): number =>
  sort === "time" ? (save.owned[series] ?? 0) : sort === "lb" ? (save.lb[series] ?? 0) : SORT_KEY[sort](c);

/** the cell's sort view (TrainingCardListCell.SetSortView: the value the list is sorted by, under the card) */
function sortView(sort: CSort, series: number, c: CardEntry, save: GachaSave, lang: Lang): string {
  const t = TEXT[lang];
  switch (sort) {
    case "time": {
      const d = new Date(save.owned[series] ?? 0);
      return d.getFullYear() === new Date().getFullYear()
        ? `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`
        : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
    }
    case "rarity":
      return c.r;
    case "lb":
      return t.lb(save.lb[series] ?? 0);
    case "ap":
      return c.ap !== undefined ? `AP ${c.ap}` : "–";
    default:
      return (c.x?.[["smile", "pure", "cool", "mental"].indexOf(sort)] ?? 0).toLocaleString();
  }
}

/** A sprite 9-sliced by its borders (gacha/ui/ui.json), at `u` px a unit. */
function sliced(name: string, u: number, [l, b, r, t]: number[]): CSSProperties {
  return {
    borderStyle: "solid",
    borderWidth: `${t * u}px ${r * u}px ${b * u}px ${l * u}px`,
    borderImage: `url("${ui(name)}") ${t} ${r} ${b} ${l} fill / ${t * u}px ${r * u}px ${b * u}px ${l * u}px stretch`,
  };
}

export default function CollectionPage() {
  const [lang, setLang] = useState<Lang>(loadLang);
  const t = TEXT[lang];
  const lt = LIST_TEXT[lang];
  const s = STRINGS[lang];
  const [cards, setCards] = useState<CardsFile | null>(null);
  const [index, setIndex] = useState<GachaIndex | null>(null);
  const [st, setSt] = useState<State>(() => fromUrl(location.search));
  const [draft, setDraft] = useState<Filters | null>(null);
  const [sorting, setSorting] = useState<{ sort: CSort; asc: boolean } | null>(null);
  const [save, setSave] = useState(loadSave);
  const [listScroll, setListScroll] = useState(0);
  const [vw, setVw] = useState(() => innerWidth);
  const [vh, setVh] = useState(() => innerHeight);
  // the card window scrolls, not the page (as the game's grid): where it was is kept for coming back from a card
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    loadCards().then(setCards, () => {});
    loadGachaIndex().then(setIndex, () => {});
    const onResize = () => {
      setVw(innerWidth);
      setVh(innerHeight);
    };
    // another tab pulling: the list follows the save
    const onStorage = () => setSave(loadSave());
    addEventListener("resize", onResize);
    addEventListener("storage", onStorage);
    return () => {
      removeEventListener("resize", onResize);
      removeEventListener("storage", onStorage);
    };
  }, []);
  useEffect(() => {
    const url = toUrl(st);
    if (url !== location.pathname + location.search) history.replaceState(history.state, "", url);
  }, [st]);
  useEffect(() => {
    const onPop = () => setSt(fromUrl(location.search));
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    document.title = `${st.card && cards?.cards[st.card] ? `${cards.cards[st.card].name} · ` : ""}${t.title} — Hasunosora Archive`;
  }, [st.card, cards, t.title]);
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
        if (!c) return false;
        if (f.member && !c.m.includes(f.member)) return false;
        if (f.rarity && c.r !== f.rarity) return false;
        if (f.limited && c.lt !== f.limited) return false;
        if (f.style && c.st !== f.style) return false;
        if (f.mood && c.mo !== f.mood) return false;
        if (f.ap && (f.ap === 8 ? (c.ap ?? 0) < 8 : c.ap !== f.ap)) return false;
        if (f.source && !sourceOf(c).includes(f.source)) return false;
        return true;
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
      if (st.card) history.replaceState({ fromList: history.state?.fromList ?? false }, "", toUrl(next));
      else history.pushState({ fromList: true }, "", toUrl(next));
      setSt(next);
    },
    [st],
  );
  const back = useCallback(() => {
    if (history.state?.fromList) history.back();
    else {
      history.replaceState(null, "", toUrl({ ...st, card: null }));
      setSt({ ...st, card: null });
    }
  }, [st]);
  const toggleLang = () => {
    const next: Lang = lang === "ja" ? "en" : "ja";
    storeLang(next);
    setLang(next);
  };

  if (st.card && cards?.cards[st.card]) {
    return (
      <CardPage
        series={st.card}
        cards={cards}
        index={index}
        lang={lang}
        save={save}
        list={order.includes(st.card) ? order : [st.card]}
        onBack={back}
        onOpen={open}
        onMember={(m) => {
          setListScroll(0);
          const next = { ...st, f: { ...EMPTY, member: m }, card: null };
          history.pushState(null, "", toUrl(next));
          setSt(next);
        }}
        gachaHref={(g) => `${BASE}gacha.html?g=${g}`}
        header={
          <button type="button" onClick={toggleLang} className={`h-11 shrink-0 rounded-md px-2.5 font-jp text-xs text-muted hover:bg-surface hover:text-fg ${FOCUS}`}>
            {s.switchLang}
          </button>
        }
      />
    );
  }

  // TrainingCardListPanel's rects, in the scene's units (the canvas is landscape, 1920 × 1080): fitted to a wide screen;
  // an upright phone, which the landscape layout doesn't fit, gets the same layout scaled to 1000 units across, the
  // narrowest the window's bottom row fits (所持数 to 347, 絞り込み and the sort 387 in from the right), which still holds
  // three of its 162-unit cells
  const portrait = vw < vh;
  const u = portrait ? vw / 1000 : Math.min(vw / 1920, vh / 1080);
  const px = (n: number) => n * u;
  const font = (n: number) => Math.max(10, n * u);
  const jp: CSSProperties = { fontFamily: '"Noto Sans JP", sans-serif', fontWeight: 500 };
  const setF = (f: Filters) => setSt({ ...st, f });
  const abs = (style: CSSProperties): CSSProperties => ({ position: "absolute", ...style });

  return (
    <div
      className="fixed overflow-hidden text-[#312933]"
      lang={lang}
      style={{
        inset: 0,
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
        paddingLeft: "env(safe-area-inset-left)",
        paddingRight: "env(safe-area-inset-right)",
        background: "linear-gradient(#eef1f7, #dfe5f0)",
      }}
    >
      <div className="relative h-full w-full">
        {/* Title (429 × 156 at the top left): ui_sukusute_obi_title, sliced, 「カード一覧」 */}
        <div className="flex items-center" style={abs({ left: 0, top: 0, height: px(156), minWidth: px(429), ...sliced("ui_sukusute_obi_title", u, [10, 0, 90, 0]), paddingLeft: px(14), paddingRight: px(30) })}>
          <HomeLink size={Math.round(Math.max(18, px(48)))} className={`mr-1 flex items-center justify-center rounded-md text-[#312933] ${FOCUS}`} />
          <h1 style={{ ...jp, fontSize: font(50), lineHeight: 1 }} className="whitespace-nowrap">
            {t.title}
          </h1>
        </div>
        {/* where the game's 期 dropdown (Generation, 266 × 156, top right) sits: the site's links */}
        <div className="flex items-center gap-1" style={abs({ right: px(20), top: 0, height: px(156) })}>
          <a href={`${BASE}gacha.html`} className={`whitespace-nowrap rounded-md px-2 py-2 font-jp text-[#312933]/70 hover:text-[#312933] ${FOCUS}`} style={{ fontSize: Math.max(12, px(28)) }}>
            {lt.gacha}
          </a>
          <button type="button" onClick={toggleLang} className={`whitespace-nowrap rounded-md px-2 py-2 font-jp text-[#312933]/70 hover:text-[#312933] ${FOCUS}`} style={{ fontSize: Math.max(12, px(28)) }}>
            {s.switchLang}
          </button>
        </div>

        {/* SideMenu (259 wide, from 155 down to the bottom): ui_sukusute_window_03, 全員, the line, and the members in a
            column that scrolls up and down (TrainingCharaIconListView: Scroller vertical, 140 cells, one across) */}
        <div style={abs({ left: 0, top: px(155), bottom: px(-20), width: px(259) })}>
          <div style={abs({ inset: 0, boxSizing: "border-box", ...sliced("ui_sukusute_window_03", u, [80, 195, 130, 195]) })} />
          <button
            type="button"
            aria-pressed={st.f.member === null}
            onClick={() => setF({ ...st.f, member: null })}
            className={`flex items-center rounded-md ${FOCUS}`}
            style={abs({ left: px(41), top: px(80), height: px(60), gap: px(14) })}
          >
            <span className="relative shrink-0" style={{ ...sliced("ui_sukusute_base_07", u, [9, 9, 9, 9]), boxSizing: "border-box", width: px(48), height: px(48) }}>
              {st.f.member === null && <img src={ui("ui_sukusute_icon_check")} alt="" className="absolute max-w-none" style={{ width: px(52), height: px(42), left: px(-2), top: px(-2) }} />}
            </span>
            <span className="whitespace-nowrap" style={{ ...jp, fontSize: font(30), color: INK }}>
              {t.all}
            </span>
          </button>
          <img src={ui("ui_sukusute_line_01")} alt="" style={abs({ left: 0, top: px(178), width: px(210), height: Math.max(1, px(6)) })} />
          <div className="overflow-y-auto overflow-x-hidden [scrollbar-width:none]" style={abs({ left: px(27), right: px(67), top: px(209), bottom: px(110) })}>
            <div className="flex flex-col items-center" style={{ width: px(160.9), paddingTop: px(10), gap: px(10), paddingBottom: px(10) }}>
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
                    style={{ width: px(140), height: px(140) }}
                  >
                    {/* IconHilite (150, 5 below) behind CommonCharaIcon (140), as the game draws them */}
                    {on && <img src={ui("ui_sukusute_icon_frame_01_on")} alt="" className="pointer-events-none absolute max-w-none" style={{ width: px(150), height: px(150), left: px(-5), top: px(0) }} />}
                    <span className="relative">
                      <MemberBadge characterId={m} size={Math.round(px(124))} decorative />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Cards (from 241 to the right edge, 155 down to 20 above the bottom): ui_sukusute_window_03_re, the grid inside
            it (TrainingCardListView: 162 × 220 cells, 14 apart across and 10 down, as many across as fit), and its bottom
            row: 所持数 (HavingNum) at the left, 絞り込み and the sort button at the right, 123 up */}
        <div style={abs({ left: px(241), right: 0, top: px(155), bottom: px(20) })}>
          <div style={abs({ inset: 0, boxSizing: "border-box", ...sliced("ui_sukusute_window_03_re", u, [130, 195, 80, 195]) })} />
          <div ref={gridRef} className="overflow-y-auto overflow-x-hidden overscroll-contain" style={abs({ left: px(85), right: px(37), top: px(40), bottom: px(40) })}>
            {cards && ownedCount === 0 && (
              <div className="flex flex-col items-center gap-4 text-center" style={{ paddingTop: px(160) }}>
                <p style={{ ...jp, fontSize: font(40), color: INK }}>{t.empty}</p>
                <a href={`${BASE}gacha.html`} className={`rounded-full bg-action-gradient px-5 py-2 font-jp text-sm text-white ${FOCUS}`}>
                  {t.toGacha}
                </a>
              </div>
            )}
            {cards && ownedCount > 0 && order.length === 0 && (
              <p className="whitespace-pre-line text-center" style={{ ...jp, fontSize: font(50), color: INK, paddingTop: px(160) }}>
                {t.filterEmpty}
              </p>
            )}
            <ul
              className="grid justify-center"
              style={{ gridTemplateColumns: `repeat(auto-fill, ${px(162)}px)`, columnGap: px(14), rowGap: px(10), paddingTop: px(60), paddingBottom: px(125) }}
            >
              {cards &&
                order.map((k) => {
                  const c = cards.cards[k];
                  return (
                    <li key={k} className="[content-visibility:auto]" style={{ containIntrinsicSize: `auto ${px(220)}px` }}>
                      <a
                        href={toUrl({ ...st, card: k })}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                          e.preventDefault();
                          open(k);
                        }}
                        {...cardHover(k)}
                        className={`group relative block w-full overflow-hidden rounded-md shadow-sm ${FOCUS}`}
                        style={{ height: px(220) }}
                        title={`${c.r} ${c.name}`}
                      >
                        {/* CardView: the art you have (before training: the simulator doesn't train), its frame and corner */}
                        <img src={assetUrl(thumb(k))} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
                        <img src={assetUrl(frameOf(c))} alt="" loading="lazy" className="absolute inset-0 h-full w-full" />
                        <CardCorner sk={c.sk} mood={c.mo} ap={c.ap} />
                        {/* the sort view (TrainingCardListCell.SetSortView), over the cell's foot as the 220-high cell has no room under it */}
                        <span className="absolute inset-x-[6%] bottom-[5%] truncate rounded-full bg-[#312933]/85 text-center font-sans tabular-nums text-white" style={{ fontSize: Math.max(7, px(20)), padding: `${px(2)}px ${px(6)}px` }}>
                          {sortView(st.sort, k, c, save, lang)}
                        </span>
                      </a>
                    </li>
                  );
                })}
            </ul>
          </div>
          {/* HavingNum: 252 × 72, centred 221 across and 123 up: 所持数 (36 in) on its light part, the count on its dark one
              (from 140 to 252) */}
          <div style={abs({ left: px(221 - 126), bottom: px(123 - 36), width: px(252), height: px(72) })}>
            <div style={abs({ inset: 0, boxSizing: "border-box", ...sliced("ui_sukusute_obi_card_num", u, [140, 0, 100, 0]) })} />
            <span className="whitespace-nowrap text-white" style={abs({ left: px(36), top: "50%", transform: "translateY(-50%)", ...jp, fontSize: font(26) })}>
              {t.having}
            </span>
            <span className="flex items-baseline justify-center whitespace-nowrap tabular-nums text-white" style={abs({ left: px(140), width: px(112), top: "50%", transform: "translateY(-50%)", ...jp, fontSize: font(32), lineHeight: 1 })}>
              {ownedCount}
            </span>
          </div>
          {/* SortFilter: 絞り込み (93 × 99) right against the sort button (290.7 × 80), its right edge 3 in from the window's */}
          <button type="button" onClick={() => setDraft(st.f)} aria-label={t.filter} title={t.filter} className={FOCUS} style={abs({ right: px(293.7), bottom: px(123 - 49.5), width: px(93), height: px(99) })}>
            <img src={ui(filterCount ? "ui_sukusute_btn_filter" : "ui_sukusute_btn_filter_off")} alt="" className="h-full w-full" />
          </button>
          <div style={abs({ right: px(3), bottom: px(123 - 40), width: px(290.7), height: px(80), boxSizing: "border-box", ...sliced("ui_sukusute_btn_07_on", u, [40, 0, 40, 0]) })}>
            <button
              type="button"
              onClick={() => setSorting({ sort: st.sort, asc: st.asc })}
              className={`truncate text-left text-white ${FOCUS}`}
              style={abs({ left: px(25 - 40), top: 0, bottom: 0, width: px(290.7 - 115), ...jp, fontSize: font(32) })}
            >
              {t.sorts[st.sort]}
            </button>
            <button
              type="button"
              onClick={() => setSt({ ...st, asc: !st.asc })}
              aria-label={st.asc ? t.asc : t.desc}
              title={st.asc ? t.asc : t.desc}
              className={`flex items-center justify-end ${FOCUS}`}
              style={abs({ right: px(4.5 - 40), top: 0, bottom: 0, width: px(76.5) })}
            >
              <img src={ui(st.asc ? "ui_sukusute_icon_sort_01" : "ui_sukusute_icon_sort_02")} alt="" style={{ width: px(48), height: px(40), marginRight: px(18.9) }} />
            </button>
          </div>
        </div>
      </div>

      <CardHoverLayer lang={lang} />
      {draft && (
        <div className="fixed inset-0 z-40">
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
        <div className="fixed inset-0 z-40">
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
  );
}

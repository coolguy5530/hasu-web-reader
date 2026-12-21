import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type CSSProperties } from "react";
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
import { EMPTY, LIST_TEXT, RARITIES, SORT_KEY, SOURCES, sourceOf, type Filters, type Source } from "./cardList";
import { loadSave, type GachaSave } from "./state";
import { loadLang, storeLang, STRINGS, type Lang } from "./strings";

/**
 * The card collection (collection.html, #156; docs/card-viewer.md "The collection"): the cards you have in the simulator
 * (the save's `owned`, src/gacha/state.ts), as the game's own list of them shows them: the Training scene's カード一覧
 * (TrainingCardListPanel, level37 of the APK's data.unity3d), which lists only the cards you own (its empty text is
 * 「条件に合うカードを所持していません。」; the Member scene's card list likewise says 「表示するカードがありません。」),
 * as CardView cells, with the members down its side (全員 and one icon each), 所持数, 絞り込み and the sort button
 * (CardSortModel.SortType). Its sprites are the scene's (ui_sukusute_*, scripts/export_gacha_ui.py); on a phone the side
 * menu becomes a row across the top. A tap opens the card's page, stepping through the same list.
 */

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";
const BASE = import.meta.env.BASE_URL;
const INK = "#312933";
const ui = (name: string) => assetUrl(`/assets/gacha/ui/${name}.webp`);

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
    sorts: { time: "Newest", rarity: "Rarity", lb: "解放Pt.", smile: "Smile", pure: "Pure", cool: "Cool", mental: "Mental", ap: "AP" } as Record<CSort, string>,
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
  const num = (k: string, lo: number, hi: number) => (Number(p.get(k)) >= lo && Number(p.get(k)) <= hi ? Number(p.get(k)) : 0);
  const sort = p.get("sort") as CSort;
  const source = p.get("src") as Source;
  return {
    f: {
      ...EMPTY,
      member: MEMBER_ORDER.includes(Number(p.get("m"))) ? Number(p.get("m")) : null,
      rarity: RARITIES.includes(p.get("r") ?? "") ? p.get("r")! : "",
      style: num("st", 1, 4),
      mood: num("mo", 1, 3),
      ap: num("ap", 1, 8),
      source: SOURCES.includes(source) ? source : "",
    },
    sort: CSORTS.includes(sort) ? sort : "time",
    asc: p.get("dir") === "asc",
    card: Number(p.get("c")) || null,
  };
}

function toUrl(s: State): string {
  const q = new URLSearchParams();
  if (s.f.member) q.set("m", String(s.f.member));
  if (s.f.rarity) q.set("r", s.f.rarity);
  if (s.f.style) q.set("st", String(s.f.style));
  if (s.f.mood) q.set("mo", String(s.f.mood));
  if (s.f.ap) q.set("ap", String(s.f.ap));
  if (s.f.source) q.set("src", s.f.source);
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
      return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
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
  const [sorting, setSorting] = useState(false);
  const [save, setSave] = useState(loadSave);
  const [listScroll, setListScroll] = useState(0);
  const [vw, setVw] = useState(() => innerWidth);

  useEffect(() => {
    loadCards().then(setCards, () => {});
    loadGachaIndex().then(setIndex, () => {});
    const onResize = () => setVw(innerWidth);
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
    if (!st.card) scrollTo({ top: listScroll });
  }, [st.card, listScroll]);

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
  const total = cards ? Object.keys(cards.cards).length : 0;
  const filterCount = [st.f.rarity, st.f.limited, st.f.style, st.f.mood, st.f.ap, st.f.source].filter(Boolean).length;

  const open = useCallback(
    (series: number) => {
      hideCardHover();
      if (!st.card) setListScroll(scrollY);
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

  // the scene is landscape in the game (1920 × 1080): an upright phone gets its chrome at about the size a phone on its
  // side shows it, so 所持数 and the sort stay readable; a desktop's is capped
  const u = Math.min(0.62, Math.max(0.4, vw / 820));
  const jp: CSSProperties = { fontFamily: '"Noto Sans JP", sans-serif', fontWeight: 500 };
  const setF = (f: Filters) => setSt({ ...st, f });

  return (
    <div className="min-h-dvh text-[#312933]" lang={lang} style={{ background: "linear-gradient(#eef1f7, #dfe5f0)" }}>
      <header className="sticky top-0 z-20 bg-[#eef1f7]/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-1 pr-2" style={{ height: 156 * u }}>
          {/* Title: ui_sukusute_obi_title (sliced), 「カード一覧」 */}
          <div className="flex h-full items-center" style={{ ...sliced("ui_sukusute_obi_title", u, [10, 0, 90, 0]), paddingLeft: 24 * u, paddingRight: 30 * u }}>
            <HomeLink size={Math.round(48 * u)} className={`mr-1 flex items-center justify-center rounded-md text-[#312933] ${FOCUS}`} />
            <h1 style={{ ...jp, fontSize: 50 * u, lineHeight: 1 }} className="whitespace-nowrap">
              {t.title}
            </h1>
          </div>
          <a href={`${BASE}gacha.html`} className={`ml-auto whitespace-nowrap rounded-md px-2 py-2 font-jp text-xs text-[#312933]/70 hover:text-[#312933] ${FOCUS}`}>
            {lt.gacha}
          </a>
          <button type="button" onClick={toggleLang} className={`whitespace-nowrap rounded-md px-2 py-2 font-jp text-xs text-[#312933]/70 hover:text-[#312933] ${FOCUS}`}>
            {s.switchLang}
          </button>
        </div>
        {/* SideMenu: 全員 and the members (TrainingCharaIconListView), a row across the top here */}
        <div className="mx-auto flex max-w-6xl items-center gap-1 overflow-x-auto px-2 pb-1 [scrollbar-width:none]">
          <button
            type="button"
            aria-pressed={st.f.member === null}
            onClick={() => setF({ ...st.f, member: null })}
            className={`flex shrink-0 items-center gap-1.5 rounded-md px-1 ${FOCUS}`}
            style={{ height: 120 * u }}
          >
            <span className="relative" style={{ ...sliced("ui_sukusute_base_07", u, [9, 9, 9, 9]), width: 48 * u, height: 48 * u }}>
              {st.f.member === null && <img src={ui("ui_sukusute_icon_check")} alt="" className="absolute" style={{ width: 52 * u, height: 42 * u, left: -9 * u, top: -9 * u }} />}
            </span>
            <span style={{ ...jp, fontSize: 30 * u }}>{t.all}</span>
          </button>
          {MEMBER_ORDER.map((m) => {
            const on = st.f.member === m;
            const size = 104 * u;
            return (
              <button
                key={m}
                type="button"
                aria-pressed={on}
                onClick={() => setF({ ...st.f, member: on ? null : m })}
                title={lang === "en" ? NAMES_EN[m] : cards?.members[m]}
                className={`relative flex shrink-0 items-center justify-center rounded-full ${FOCUS}`}
                style={{ width: 120 * u, height: 120 * u }}
              >
                {/* IconHilite (150) behind CommonCharaIcon (140), as the game draws them */}
                {on && <img src={ui("ui_sukusute_icon_frame_01_on")} alt="" className="pointer-events-none absolute inset-0 h-full w-full" />}
                <span className="relative">
                  <MemberBadge characterId={m} size={Math.round(size)} decorative />
                </span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Cards: ui_sukusute_window_03_re (sliced) around the grid */}
      <main className="mx-auto max-w-6xl px-2" style={{ paddingBottom: `calc(${100 * u + 24}px + env(safe-area-inset-bottom))` }}>
        <div style={{ ...sliced("ui_sukusute_window_03_re", u * 0.6, [130, 195, 80, 195]) }} className="min-h-[50vh]">
          {cards && ownedCount === 0 && (
            <div className="flex flex-col items-center gap-4 py-16 text-center">
              <p style={{ ...jp, fontSize: Math.max(14, 40 * u) }}>{t.empty}</p>
              <a href={`${BASE}gacha.html`} className={`rounded-full bg-action-gradient px-5 py-2 font-jp text-sm text-white ${FOCUS}`}>
                {t.toGacha}
              </a>
            </div>
          )}
          {cards && ownedCount > 0 && order.length === 0 && (
            <p className="whitespace-pre-line py-16 text-center" style={{ ...jp, fontSize: Math.max(14, 40 * u) }}>
              {t.filterEmpty}
            </p>
          )}
          <ul className="grid gap-x-2 gap-y-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(110px, calc(33% - 6px)), 1fr))" }}>
            {cards &&
              order.map((k) => {
                const c = cards.cards[k];
                return (
                  <li key={k} className="[contain-intrinsic-size:auto_190px] [content-visibility:auto]">
                    <a
                      href={toUrl({ ...st, card: k })}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                        e.preventDefault();
                        open(k);
                      }}
                      {...cardHover(k)}
                      className={`group block w-full ${FOCUS}`}
                      title={`${c.r} ${c.name}`}
                    >
                      {/* CardView: the art you have (before training: the simulator doesn't train), its frame and corner */}
                      <div className="relative overflow-hidden rounded-md shadow-sm" style={{ aspectRatio: "512 / 704" }}>
                        <img src={assetUrl(thumb(k))} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover" />
                        <img src={assetUrl(frameOf(c))} alt="" loading="lazy" className="absolute inset-0 h-full w-full" />
                        <CardCorner sk={c.sk} mood={c.mo} ap={c.ap} />
                      </div>
                      {/* the sort view */}
                      <div className="mt-1 truncate rounded-full bg-[#312933]/85 px-2 py-0.5 text-center font-sans text-[10px] tabular-nums text-white">{sortView(st.sort, k, c, save, lang)}</div>
                    </a>
                  </li>
                );
              })}
          </ul>
        </div>
      </main>

      {/* the bottom row: 所持数 (HavingNum), 絞り込み (FilterButton) and the sort button (SortButton) */}
      <footer className="fixed inset-x-0 bottom-0 z-20 border-t border-[#312933]/10 bg-[#eef1f7]/95 backdrop-blur" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        <div className="mx-auto flex max-w-6xl items-center gap-2 px-2 py-2">
          <div className="relative flex shrink-0 items-center" style={{ ...sliced("ui_sukusute_obi_card_num", u, [140, 0, 100, 0]), height: 72 * u, minWidth: 252 * u }}>
            <span className="absolute text-white" style={{ ...jp, fontSize: 26 * u, left: -104 * u }}>
              {t.having}
            </span>
            <span className="flex-1 text-center tabular-nums text-white" style={{ ...jp, fontSize: 32 * u, marginRight: -60 * u, marginLeft: 0 }}>
              {ownedCount}
              <span style={{ fontSize: 22 * u }} className="opacity-70">
                /{total}
              </span>
            </span>
          </div>
          <button type="button" onClick={() => setDraft(st.f)} aria-label={t.filter} title={t.filter} className={`ml-auto shrink-0 ${FOCUS}`}>
            <img src={ui(filterCount ? "ui_sukusute_btn_filter" : "ui_sukusute_btn_filter_off")} alt="" style={{ width: 93 * u, height: 99 * u }} />
          </button>
          <div className="relative flex shrink-0 items-center" style={{ ...sliced("ui_sukusute_btn_07_on", u, [40, 0, 40, 0]), height: 80 * u, width: 290 * u }}>
            <button type="button" onClick={() => setSorting(true)} className={`h-full flex-1 truncate text-left text-white ${FOCUS}`} style={{ ...jp, fontSize: 32 * u, marginLeft: -15 * u }}>
              {t.sorts[st.sort]}
            </button>
            <button
              type="button"
              onClick={() => setSt({ ...st, asc: !st.asc })}
              aria-label={st.asc ? t.asc : t.desc}
              title={st.asc ? t.asc : t.desc}
              className={`flex h-full items-center ${FOCUS}`}
              style={{ marginRight: -20 * u }}
            >
              <img src={ui(st.asc ? "ui_sukusute_icon_sort_01" : "ui_sukusute_icon_sort_02")} alt="" style={{ width: 48 * u, height: 40 * u }} />
            </button>
          </div>
        </div>
      </footer>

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
          <Popup title={t.sort} labels={s} onCancel={() => setSorting(false)} onReset={() => setSt({ ...st, sort: "time", asc: false })} onOk={() => setSorting(false)}>
            <RadioRow label={t.sort} value={st.sort} onChange={(sort) => setSt({ ...st, sort })} options={CSORTS.map((v) => ({ value: v, label: t.sorts[v] }))} />
            <RadioRow
              label={`${t.asc} / ${t.desc}`}
              value={st.asc ? 1 : 0}
              onChange={(v) => setSt({ ...st, asc: v === 1 })}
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

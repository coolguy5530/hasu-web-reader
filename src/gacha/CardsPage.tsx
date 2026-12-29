import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Search, SlidersHorizontal, X } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { MemberBadge } from "../components/MemberBadge";
import { Popup } from "../components/GamePopup";
import { MEMBER_ORDER, loadGachaIndex, type GachaIndex } from "./catalog";
import { NAMES_EN } from "./listState";
import { CardCorner } from "./CardCorner";
import { cardTitle, frameOf, loadCards, RARITY_ORDER, RARITY_TEXT, listThumb, type CardEntry, type CardsFile } from "./cards";
import { CardHoverLayer, cardHover, hideCardHover } from "./CardViewer";
import { CardPage } from "./CardPage";
import { CardFilterRows } from "./CardFilterRows";
import { loadSave, onSaveChangedElsewhere, storeSave, type GachaSave } from "./state";
import { EMPTY, GROUPS, LIST_TEXT, RARITIES, SORTS, SORT_KEY, filtersFromParams, filtersToParams, matchesFilters, sortValue, type Filters, type Group, type Sort } from "./cardList";
import { storeLang, STRINGS, type Lang } from "./strings";
import { HEADER_OUTER_PX, useSiteNav } from "../home/HomeNav";
import { setUiLang, useUiLang } from "../i18n/lang";

/**
 * The cards (cards.html, #156, docs/card-viewer.md): every card series the game had (public/data/cards.json; the two
 * 「？？？」 placeholders without art left out), with search (card, member and skill names), the game's card-list
 * filters (rarity, style, mood, skill AP, limited type: FilterList*) plus member, how it was given out and "pulled in
 * the gacha", and its sorts (CardSortModel.SortType: rarity, the four stats, AP; here also the first gacha). Sections by
 * rarity unless the user picks by member or none (`group`); the sort orders each. card/<series>.html is a card's own page (CardPage), over the same list: prev / next step through it,
 * and the list's state rides in the address too, so a shared link opens the same list and card.
 */

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";

/** A chip that opens a native picker. The choice is shown as text with the select an invisible layer over the chip (a
 * select's own text sits left of centre, the select being as wide as its longest option); every option's text shares one
 * grid cell, so the chip keeps the longest one's width and nothing after it moves on a pick. The select's 16 px text
 * stops iOS zooming the page on focus. */
function SelectChip<T extends string>({ className, label, value, options, text, onChange }: {
  className: string; label: string; value: T; options: readonly T[]; text: Record<T, string>; onChange: (v: T) => void;
}) {
  return (
    <label className={`${className} relative has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-action`}>
      <span className="sr-only">{label}</span>
      <span aria-hidden className="grid justify-items-center">
        {options.map((o) => (
          <span key={o} className={`[grid-area:1/1] ${o === value ? "" : "invisible"}`}>{text[o]}</span>
        ))}
      </span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)} className="absolute inset-0 cursor-pointer text-base opacity-0">
        {options.map((o) => (
          <option key={o} value={o} className="bg-surface text-fg">
            {text[o]}
          </option>
        ))}
      </select>
    </label>
  );
}

const BASE = import.meta.env.BASE_URL;

/** A group's members: "Kozue, Tsuzuri & Megumi"; in Japanese 乙宗梢・夕霧綴理・藤島慈, as the site writes them elsewhere. */
const joinNames = (names: string[], lang: Lang) =>
  lang === "en" && names.length > 1 ? `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}` : names.join("・");

/** The list's state and the card from the address: a card is card/<series>.html (its own page, with its link preview;
 * cards.html?c=<series>, the first version's links, still opens it), the list's state rides in the query. */
function fromUrl(pathname: string, search: string): { f: Filters; card: number | null } {
  const p = new URLSearchParams(search);
  return { card: Number(/\/card\/(\d{7})\.html$/.exec(pathname)?.[1]) || Number(p.get("c")) || null, f: filtersFromParams(p) };
}

function toUrl(f: Filters, card: number | null): string {
  const s = filtersToParams(f);
  return `${BASE}${card ? `card/${card}.html` : "cards.html"}${s.toString() ? `?${s}` : ""}`;
}

export default function CardsPage() {
  const nav = useSiteNav("cards");
  const initial = useMemo(() => fromUrl(location.pathname, location.search), []);
  // the site's UI language, kept in step with Settings and the other pages (src/i18n/lang.ts)
  const lang: Lang = useUiLang();
  const setLang = setUiLang;
  const t = LIST_TEXT[lang];
  const s = STRINGS[lang];
  const [cards, setCards] = useState<CardsFile | null>(null);
  const [index, setIndex] = useState<GachaIndex | null>(null);
  const [f, setF] = useState<Filters>(initial.f);
  const [card, setCard] = useState<number | null>(initial.card);
  const [draft, setDraft] = useState<Filters | null>(null);
  const [save, setSave] = useState(loadSave);
  // a limit break on a card's page: kept here and stored
  const keepSave = (next: GachaSave) => {
    setSave(next);
    storeSave(next);
  };
  // another tab pulling, or back from the gacha in this tab: a limit break here mustn't write an old copy back
  useEffect(() => onSaveChangedElsewhere(setSave), []);
  const listScroll = useRef(0);

  // a failed load (a phone's link dropping, a deploy mid-way) says so, with a retry; the loaders forget a failed fetch
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setFailed(false);
    loadCards().then(setCards, () => setFailed(true));
    loadGachaIndex().then(setIndex, () => setFailed(true));
  }, [attempt]);
  // the address follows the filters (replaced: typing a search isn't a history entry); opening a card pushes one
  useEffect(() => {
    const url = toUrl(f, card);
    if (url !== location.pathname + location.search) history.replaceState(history.state, "", url);
  }, [f, card]);
  useEffect(() => {
    const onPop = () => {
      const u = fromUrl(location.pathname, location.search);
      setF(u.f);
      setCard(u.card);
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    document.title = `${card && cards?.cards[card] ? `${cardTitle(cards.cards[card], lang)} · ` : ""}${t.title} — Hasunosora Archive`;
  }, [card, cards, lang, t.title]);
  // back on the list where it was left
  useLayoutEffect(() => {
    if (!card) scrollTo({ top: listScroll.current });
  }, [card]);

  const open = useCallback(
    (series: number) => {
      hideCardHover();
      if (!card) listScroll.current = scrollY;
      // from the list: a new entry, so Back returns to it; card to card: replaced, so Back still goes to the list
      if (card) history.replaceState({ fromList: history.state?.fromList ?? false }, "", toUrl(f, series));
      else history.pushState({ fromList: true }, "", toUrl(f, series));
      setCard(series);
    },
    [card, f],
  );
  const back = useCallback(() => {
    if (history.state?.fromList) history.back();
    else {
      history.replaceState(null, "", toUrl(f, null));
      setCard(null);
    }
  }, [f]);
  const toggleLang = () => {
    const next: Lang = lang === "ja" ? "en" : "ja";
    storeLang(next);
    setLang(next);
  };

  const { groups, order } = useMemo(() => {
    if (!cards) return { groups: [], order: [] as number[] };
    const fold = (x: string) => x.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
    const words = f.q.split(/\s+/).map(fold).filter(Boolean);
    const list = Object.entries(cards.cards)
      .map(([k, c]) => [Number(k), c] as const)
      .filter(([k, c]) => {
        if (!matchesFilters(c, f)) return false;
        if (f.own && !(k in save.owned)) return false;
        if (!words.length) return true;
        const hay = fold([c.name, c.en ?? "", ...c.m.flatMap((m) => [cards.members[m] ?? "", NAMES_EN[m] ?? ""]), ...(c.sn ?? []), ...(c.sne ?? [])].join("\u0000"));
        return words.every((w) => hay.includes(w));
      });
    // Sections by rarity (rarest first), by member or none, as the user picks (2026-12-23); each runs in the chosen sort,
    // else by member in a rarity's section, by rarity otherwise, then the game's series order. By member, a duo or trio
    // card is a section of its own ("Kozue, Tsuzuri & Megumi"), after the members' own, so a member's filter opens on her
    // cards, not on a section named for someone else (the user, 2026-12-23)
    const rank = (m: number) => {
      const i = MEMBER_ORDER.indexOf(m);
      return i < 0 ? MEMBER_ORDER.length + m : i;
    };
    const rarityRank = (r: string) => {
      const i = RARITY_ORDER.indexOf(r);
      return i < 0 ? RARITY_ORDER.length : i;
    };
    // each card's members in the game's order, and its place by them (solo first), worked out once, not per comparison
    const membersOf = new Map(list.map(([, c]) => [c, [...c.m].sort((a, b) => rank(a) - rank(b))]));
    const keys = new Map([...membersOf].map(([c, m]) => [c, [m.length > 1 ? 1 : 0, ...m.map(rank)]]));
    const memberKey = (c: CardEntry) => keys.get(c)!;
    const cmp = (a: number[], b: number[]) => {
      const i = a.findIndex((x, j) => x !== b[j]);
      return i < 0 ? a.length - b.length : a[i] - (b[i] ?? -1);
    };
    type Item = readonly [number, CardEntry];
    const byRarity = (a: Item, b: Item) => rarityRank(a[1].r) - rarityRank(b[1].r);
    const byMember = (a: Item, b: Item) => cmp(memberKey(a[1]), memberKey(b[1]));
    const standard = f.group === "rarity" ? byMember : f.group === "member" ? byRarity : (a: Item, b: Item) => byRarity(a, b) || byMember(a, b);
    const key = f.sort ? SORT_KEY[f.sort] : null;
    const dir = f.asc ? 1 : -1;
    const within = (a: Item, b: Item) => (key ? dir * (key(a[1]) - key(b[1])) : 0) || standard(a, b) || a[0] - b[0];
    type Section = { id: string; m?: number[]; r?: string; order: number[]; list: Item[] };
    const by = new Map<string, Section>();
    for (const e of list) {
      const c = e[1];
      const m = f.group === "member" ? membersOf.get(c) : undefined;
      const id = f.group === "rarity" ? c.r : m ? m.join() : "all";
      const g = by.get(id);
      if (g) g.list.push(e);
      else by.set(id, { id, m, r: f.group === "rarity" ? c.r : undefined, order: f.group === "rarity" ? [rarityRank(c.r)] : m ? memberKey(c) : [], list: [e] });
    }
    // rarity sections follow the sort's direction when it's the rarity sort (within them it has nothing to order)
    const flip = f.group === "rarity" && f.sort === "rarity" && f.asc ? -1 : 1;
    const groups = [...by.values()].sort((a, b) => flip * cmp(a.order, b.order));
    for (const g of groups) g.list.sort(within);
    return { groups, order: groups.flatMap((g) => g.list.map(([k]) => k)) };
  }, [cards, f, save]);
  const filtered = f.rarity || f.limited || f.style || f.mood || f.ap || f.source || f.own;
  const filterCount = [f.rarity, f.limited, f.style, f.mood, f.ap, f.source, f.own].filter(Boolean).length;

  if (card && cards?.cards[card]) {
    return (
      <>
        {nav.header}
        <CardPage
          series={card}
          cards={cards}
          index={index}
          lang={lang}
          save={save}
          onSave={keepSave}
          list={order.includes(card) ? order : [card]}
          onBack={back}
          onOpen={open}
          onMember={(m) => {
            listScroll.current = 0;
            history.pushState(null, "", toUrl({ ...EMPTY, member: m, group: f.group }, null));
            setF({ ...EMPTY, member: m, group: f.group });
            setCard(null);
          }}
          gachaHref={(g) => `${import.meta.env.BASE_URL}gacha.html?g=${g}`}
          topOffset={nav.wide ? HEADER_OUTER_PX : 0}
          header={
            <>
              <button type="button" onClick={toggleLang} className={`h-11 shrink-0 rounded-md px-2.5 font-jp text-xs text-muted hover:bg-surface hover:text-fg ${FOCUS}`}>
                {s.switchLang}
              </button>
              {nav.mobileMenuButton({ size: 18, className: `h-11 w-11 rounded-md text-muted hover:bg-surface hover:text-fg ${FOCUS}` })}
            </>
          }
        />
        {nav.menu}
      </>
    );
  }

  const chip = (on: boolean) => `flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 font-jp text-xs transition ${FOCUS} ${on ? "border-action bg-action/15 text-fg" : "border-line text-muted hover:text-fg"}`;

  return (
    <div className="min-h-dvh bg-ink text-fg" lang={lang}>
      {nav.header}
      <header className="sticky top-0 z-20 border-b border-line bg-ink/95 backdrop-blur" style={nav.wide ? { top: HEADER_OUTER_PX } : undefined}>
        <div className="mx-auto flex max-w-6xl items-center gap-2 px-2 py-1">
          {nav.homeOrMenu({ size: 18, className: `h-11 w-11 rounded-md text-muted hover:bg-surface hover:text-fg ${FOCUS}` })}
          <h1 className="font-jp text-base font-medium">{t.title}</h1>
          <span className="font-jp text-xs tabular-nums text-muted">{cards ? t.count(order.length) : t.loading}</span>
          <a href={`${import.meta.env.BASE_URL}gacha.html`} className={`ml-auto rounded-md px-3 py-3 font-jp text-xs text-muted hover:bg-surface hover:text-fg ${FOCUS}`}>
            {t.gacha}
          </a>
          <button type="button" onClick={toggleLang} className={`h-11 rounded-md px-3 font-jp text-xs text-muted hover:bg-surface hover:text-fg ${FOCUS}`}>
            {s.switchLang}
          </button>
        </div>
        <div className="mx-auto max-w-6xl px-3 pb-1">
          <label className="relative block">
            <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={f.q}
              onChange={(e) => setF({ ...f, q: e.target.value })}
              placeholder={t.search}
              aria-label={t.search}
              className={`h-10 w-full rounded-md border border-line bg-surface pl-9 pr-9 font-jp text-sm placeholder:text-muted ${FOCUS} [&::-webkit-search-cancel-button]:hidden`}
            />
            {f.q && (
              <button type="button" onClick={() => setF({ ...f, q: "" })} aria-label={s.clearSearch} className={`absolute right-0 top-0 flex h-10 w-10 items-center justify-center text-muted ${FOCUS}`}>
                <X size={15} />
              </button>
            )}
          </label>
          {/* room around both rows for the chosen member's ring and the focus ring, which the sideways scroll would clip */}
          <div className="-mx-1 mt-1 flex gap-1 overflow-x-auto p-1 [scrollbar-width:none]">
            {MEMBER_ORDER.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={f.member === m}
                onClick={() => setF({ ...f, member: f.member === m ? null : m })}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${FOCUS} ${f.member === m ? "ring-2 ring-action" : "opacity-70 hover:opacity-100"}`}
                title={lang === "en" ? NAMES_EN[m] : cards?.members[m]}
              >
                <MemberBadge characterId={m} size={30} decorative />
              </button>
            ))}
          </div>
          <div className="-mx-1 flex gap-1.5 overflow-x-auto p-1 [scrollbar-width:none]">
            <button type="button" className={chip(!!filtered)} onClick={() => setDraft(f)}>
              <SlidersHorizontal size={14} aria-hidden />
              {t.filter}
              {filterCount > 0 && <span className="rounded-full bg-action-gradient px-1.5 text-[10px] text-white">{filterCount}</span>}
            </button>
            <SelectChip className={chip(f.group !== "rarity")} label={t.group} value={f.group} options={GROUPS} text={t.groups} onChange={(group) => setF({ ...f, group })} />
            <SelectChip className={chip(!!f.sort)} label={t.sort} value={f.sort} options={SORTS} text={t.sorts} onChange={(sort) => setF({ ...f, sort, asc: false })} />
            {f.sort && (
              <button type="button" className={chip(false)} onClick={() => setF({ ...f, asc: !f.asc })} aria-label={f.asc ? t.asc : t.desc} title={f.asc ? t.asc : t.desc}>
                {f.asc ? <ArrowUpNarrowWide size={14} /> : <ArrowDownWideNarrow size={14} />}
              </button>
            )}
            {RARITIES.slice(0, 6).map((r) => (
              <button key={r} type="button" className={chip(f.rarity === r)} onClick={() => setF({ ...f, rarity: f.rarity === r ? "" : r })}>
                {r}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-3 pb-12">
        {failed && (!cards || !index) && (
          <p role="alert" className="py-12 text-center font-jp text-sm text-muted">
            {t.loadFailed}{" "}
            <button type="button" onClick={() => setAttempt((a) => a + 1)} className={`underline underline-offset-4 ${FOCUS}`}>
              {t.retry}
            </button>
          </p>
        )}
        {cards && order.length === 0 && (
          <p className="py-12 text-center font-jp text-sm text-muted">
            {t.empty}
            {(filtered || f.q || f.member) && (
              <>
                {" "}
                <button type="button" onClick={() => setF({ ...EMPTY, sort: f.sort, asc: f.asc, group: f.group })} className={`text-action underline underline-offset-2 ${FOCUS}`}>
                  {t.clear}
                </button>
              </>
            )}
          </p>
        )}
        {cards &&
          groups.map(({ id, m, r, list }) => (
            <section key={id} className="mt-4">
              {r && (
                <h2 className="mb-2 flex items-center gap-2 border-b border-line pb-1.5 text-sm font-semibold">
                  <span className={RARITY_TEXT[r] ?? "text-fg"}>{r}</span>
                  <span className="ml-auto text-xs font-normal tabular-nums text-muted">{list.length}</span>
                </h2>
              )}
              {m && (
                <h2 className="mb-2 flex items-center gap-2 border-b border-line pb-1.5 font-jp text-sm font-medium">
                  <span className="flex shrink-0 -space-x-1">
                    {m.map((x) => (
                      <MemberBadge key={x} characterId={x} size={18} decorative />
                    ))}
                  </span>
                  <span className="min-w-0 truncate">{joinNames(m.map((x) => (lang === "en" ? NAMES_EN[x] : cards.members[x]?.replace(/\s+/g, "")) ?? "").filter(Boolean), lang)}</span>
                  <span className="ml-auto text-xs font-normal tabular-nums text-muted">{list.length}</span>
                </h2>
              )}
              <ul className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(104px, calc(33% - 6px)), 1fr))" }}>
                {list.map(([k, c]) => (
                  <li key={k} className="[contain-intrinsic-size:auto_170px] [content-visibility:auto]">
                    <a
                      href={toUrl(f, k)}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                        e.preventDefault();
                        open(k);
                      }}
                      {...cardHover(k)}
                      className={`group block w-full ${FOCUS}`}
                      title={`${c.r} ${cardTitle(c, lang)}`}
                    >
                      <div className="relative overflow-hidden rounded-md" style={{ aspectRatio: "512 / 704" }}>
                        <img src={assetUrl(listThumb(k, c))} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover transition group-hover:scale-105" />
                        <img src={assetUrl(frameOf(c))} alt="" loading="lazy" className="absolute inset-0 h-full w-full" />
                        <CardCorner sk={c.sk} mood={c.mo} ap={c.ap} />
                      </div>
                      <div className="mt-1 truncate font-jp text-[11px] leading-tight text-fg/90 group-hover:underline">{cardTitle(c, lang)}</div>
                      {f.sort && f.sort !== "rarity" && <div className="font-sans text-[10px] tabular-nums text-muted">{sortValue(f.sort, c, lang)}</div>}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ))}
      </main>
      <CardHoverLayer lang={lang} />
      {draft && (
        <div className="fixed inset-0 z-50">
          <Popup
            title={t.filter}
            labels={s}
            onCancel={() => setDraft(null)}
            onReset={() => setDraft({ ...EMPTY, q: draft.q, member: draft.member, sort: draft.sort, asc: draft.asc, group: draft.group })}
            onOk={() => {
              setF(draft);
              setDraft(null);
            }}
          >
            <CardFilterRows draft={draft} setDraft={setDraft} lang={lang} showOwn />
          </Popup>
        </div>
      )}
      {nav.menu}
    </div>
  );
}

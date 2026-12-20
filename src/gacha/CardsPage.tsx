import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Search, SlidersHorizontal, X } from "lucide-react";
import { assetUrl } from "../remoteAssets";
import { HomeLink } from "../components/HomeLink";
import { MemberBadge } from "../components/MemberBadge";
import { Popup, RadioRow, SectionLabel } from "../components/GamePopup";
import { MEMBER_ORDER, loadGachaIndex, type GachaIndex, type LimitedType } from "./catalog";
import { NAMES_EN, LIMITED } from "./listState";
import { CardCorner } from "./CardCorner";
import { frameOf, loadCards, RARITY_ORDER, thumbTrained, type CardEntry, type CardsFile } from "./cards";
import { CardHoverLayer, cardHover, hideCardHover } from "./CardViewer";
import { CardPage, PAGE_TEXT } from "./CardPage";
import { loadSave } from "./state";
import { loadLang, storeLang, STRINGS, type Lang } from "./strings";

/**
 * The cards (cards.html, #156, docs/card-viewer.md): every card series the game had (public/data/cards.json; the two
 * 「？？？」 placeholders without art left out), with search (card, member and skill names), the game's card-list
 * filters (rarity, style, mood, skill AP, limited type: FilterList*) plus member, how it was given out and "pulled in
 * the gacha", and its sorts (CardSortModel.SortType: rarity, the four stats, AP; here also the first gacha). By member
 * when unsorted. card/<series>.html is a card's own page (CardPage), over the same list: prev / next step through it,
 * and the list's state rides in the address too, so a shared link opens the same list and card.
 */

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-action";

type Source = "" | "gacha" | "gp" | "ticket" | "other";
type Sort = "" | "date" | "rarity" | "smile" | "pure" | "cool" | "mental" | "ap";
const SORTS: Sort[] = ["", "date", "rarity", "smile", "pure", "cool", "mental", "ap"];
const SOURCES: Source[] = ["", "gacha", "gp", "ticket", "other"];
const RARITIES = ["UR", "BR", "LR", "DR", "SR", "R", "mUR", "mSR"];
const APS = [0, 1, 2, 3, 4, 5, 6, 7, 8];

interface Filters {
  q: string;
  member: number | null;
  rarity: string;
  limited: LimitedType | "";
  style: number;
  mood: number;
  /** the skill's AP; 8 is 8 and up (FilterListSkillAP.AP8Plus) */
  ap: number;
  source: Source;
  own: boolean;
  sort: Sort;
  asc: boolean;
}

const EMPTY: Filters = { q: "", member: null, rarity: "", limited: "", style: 0, mood: 0, ap: 0, source: "", own: false, sort: "", asc: false };

const BASE = import.meta.env.BASE_URL;

/** The list's state and the card from the address: a card is card/<series>.html (its own page, with its link preview;
 * cards.html?c=<series>, the first version's links, still opens it), the list's state rides in the query. */
function fromUrl(pathname: string, search: string): { f: Filters; card: number | null } {
  const p = new URLSearchParams(search);
  const num = (k: string, ok: (n: number) => boolean) => (ok(Number(p.get(k))) ? Number(p.get(k)) : 0);
  const sort = p.get("sort") as Sort;
  const source = p.get("src") as Source;
  const limited = p.get("lt") as LimitedType;
  return {
    card: Number(/\/card\/(\d{7})\.html$/.exec(pathname)?.[1]) || Number(p.get("c")) || null,
    f: {
      q: p.get("q") ?? "",
      member: MEMBER_ORDER.includes(Number(p.get("m"))) ? Number(p.get("m")) : null,
      rarity: RARITIES.includes(p.get("r") ?? "") ? p.get("r")! : "",
      limited: [...LIMITED, "gp"].includes(limited) ? limited : "",
      style: num("st", (n) => n >= 1 && n <= 4),
      mood: num("mo", (n) => n >= 1 && n <= 3),
      ap: num("ap", (n) => n >= 1 && n <= 8),
      source: SOURCES.includes(source) ? source : "",
      own: p.get("own") === "1",
      sort: SORTS.includes(sort) ? sort : "",
      asc: p.get("dir") === "asc",
    },
  };
}

function toUrl(f: Filters, card: number | null): string {
  const s = new URLSearchParams();
  if (f.q) s.set("q", f.q);
  if (f.member) s.set("m", String(f.member));
  if (f.rarity) s.set("r", f.rarity);
  if (f.limited) s.set("lt", f.limited);
  if (f.style) s.set("st", String(f.style));
  if (f.mood) s.set("mo", String(f.mood));
  if (f.ap) s.set("ap", String(f.ap));
  if (f.source) s.set("src", f.source);
  if (f.own) s.set("own", "1");
  if (f.sort) s.set("sort", f.sort);
  if (f.sort && f.asc) s.set("dir", "asc");
  return `${BASE}${card ? `card/${card}.html` : "cards.html"}${s.toString() ? `?${s}` : ""}`;
}

const LIST_TEXT = {
  ja: {
    title: "カード", search: "カード名・メンバー・スキル", count: (n: number) => `${n}枚`, empty: "該当するカードはありません", clear: "絞り込みを解除", loading: "読み込み中…", gacha: "ガチャ",
    filter: "絞り込み", sort: "並び替え", any: "すべて", rarity: "レアリティ", limited: "限定", style: "スタイル", mood: "ムード", ap: "スキルAP", source: "入手", own: "ガチャ", owned: "引いたカード",
    sorts: { "": "メンバー順", date: "初登場", rarity: "レアリティ", smile: "スマイル", pure: "ピュア", cool: "クール", mental: "メンタル", ap: "消費AP" } as Record<Sort, string>,
    sources: { "": "すべて", gacha: "ガチャ", gp: "GP PRIZE", ticket: "セレクトチケット", other: "その他" } as Record<Source, string>,
    cardSection: "カード", obtainSection: "入手", asc: "昇順", desc: "降順",
  },
  en: {
    title: "Cards", search: "Card, member or skill", count: (n: number) => `${n} cards`, empty: "No cards match", clear: "Clear the filter", loading: "Loading…", gacha: "Gacha",
    filter: "Filter", sort: "Sort", any: "Any", rarity: "Rarity", limited: "Limited", style: "Style", mood: "Mood", ap: "Skill AP", source: "Given out", own: "Gacha", owned: "Pulled",
    sorts: { "": "By member", date: "First out", rarity: "Rarity", smile: "Smile", pure: "Pure", cool: "Cool", mental: "Mental", ap: "AP" } as Record<Sort, string>,
    sources: { "": "Any", gacha: "Gacha", gp: "GP PRIZE", ticket: "Select ticket", other: "Other" } as Record<Source, string>,
    cardSection: "Card", obtainSection: "Given out", asc: "Ascending", desc: "Descending",
  },
};

const sourceOf = (c: CardEntry): Source[] => {
  const s: Source[] = [];
  if (c.fb?.length || c.pool?.length) s.push("gacha");
  if (c.gp) s.push("gp");
  if (c.tk) s.push("ticket");
  return s.length ? s : ["other"];
};

const SORT_KEY: Record<Exclude<Sort, "">, (c: CardEntry) => number> = {
  date: (c) => (c.d ? Date.parse(c.d) : -Infinity),
  rarity: (c) => -RARITY_ORDER.indexOf(c.r),
  smile: (c) => c.x?.[0] ?? 0,
  pure: (c) => c.x?.[1] ?? 0,
  cool: (c) => c.x?.[2] ?? 0,
  mental: (c) => c.x?.[3] ?? 0,
  ap: (c) => c.ap ?? -1,
};

export default function CardsPage() {
  const initial = useMemo(() => fromUrl(location.pathname, location.search), []);
  const [lang, setLang] = useState<Lang>(loadLang);
  const t = LIST_TEXT[lang];
  const s = STRINGS[lang];
  const [cards, setCards] = useState<CardsFile | null>(null);
  const [index, setIndex] = useState<GachaIndex | null>(null);
  const [f, setF] = useState<Filters>(initial.f);
  const [card, setCard] = useState<number | null>(initial.card);
  const [draft, setDraft] = useState<Filters | null>(null);
  const save = useMemo(loadSave, []);
  const listScroll = useRef(0);

  useEffect(() => {
    loadCards().then(setCards, () => {});
    loadGachaIndex().then(setIndex, () => {});
  }, []);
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
    document.title = `${card && cards?.cards[card] ? `${cards.cards[card].name} · ` : ""}${t.title} — Hasunosora Archive`;
  }, [card, cards, t.title]);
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
        if (f.member && !c.m.includes(f.member)) return false;
        if (f.rarity && c.r !== f.rarity) return false;
        if (f.limited && c.lt !== f.limited) return false;
        if (f.style && c.st !== f.style) return false;
        if (f.mood && c.mo !== f.mood) return false;
        if (f.ap && (f.ap === 8 ? (c.ap ?? 0) < 8 : c.ap !== f.ap)) return false;
        if (f.source && !sourceOf(c).includes(f.source)) return false;
        if (f.own && !(k in save.owned)) return false;
        if (!words.length) return true;
        const hay = fold([c.name, ...c.m.flatMap((m) => [cards.members[m] ?? "", NAMES_EN[m] ?? ""]), ...(c.sn ?? [])].join("\u0000"));
        return words.every((w) => hay.includes(w));
      });
    const byRarity = (a: readonly [number, CardEntry], b: readonly [number, CardEntry]) => RARITY_ORDER.indexOf(a[1].r) - RARITY_ORDER.indexOf(b[1].r) || a[0] - b[0];
    if (f.sort) {
      const key = SORT_KEY[f.sort];
      const dir = f.asc ? 1 : -1;
      list.sort((a, b) => dir * (key(a[1]) - key(b[1])) || byRarity(a, b));
      return { groups: [{ m: null as number | null, list }], order: list.map(([k]) => k) };
    }
    // by member (a duo or trio card under its first member), rarest first, then the game's series order
    const by = new Map<number, (readonly [number, CardEntry])[]>();
    for (const e of list) by.set(e[1].m[0], [...(by.get(e[1].m[0]) ?? []), e]);
    for (const l of by.values()) l.sort(byRarity);
    const groups = [...MEMBER_ORDER, ...[...by.keys()].filter((m) => !MEMBER_ORDER.includes(m))].filter((m) => by.has(m)).map((m) => ({ m: m as number | null, list: by.get(m)! }));
    return { groups, order: groups.flatMap((g) => g.list.map(([k]) => k)) };
  }, [cards, f, save]);
  const filtered = f.rarity || f.limited || f.style || f.mood || f.ap || f.source || f.own;
  const filterCount = [f.rarity, f.limited, f.style, f.mood, f.ap, f.source, f.own].filter(Boolean).length;

  if (card && cards?.cards[card]) {
    return (
      <>
        <CardPage
          series={card}
          cards={cards}
          index={index}
          lang={lang}
          save={save}
          list={order.includes(card) ? order : [card]}
          onBack={back}
          onOpen={open}
          onMember={(m) => {
            listScroll.current = 0;
            history.pushState(null, "", toUrl({ ...EMPTY, member: m }, null));
            setF({ ...EMPTY, member: m });
            setCard(null);
          }}
          gachaHref={(g) => `${import.meta.env.BASE_URL}gacha.html?g=${g}`}
          header={
            <button type="button" onClick={toggleLang} className={`h-11 shrink-0 rounded-md px-2.5 font-jp text-xs text-muted hover:bg-surface hover:text-fg ${FOCUS}`}>
              {s.switchLang}
            </button>
          }
        />
      </>
    );
  }

  const chip = (on: boolean) => `flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 font-jp text-xs transition ${FOCUS} ${on ? "border-action bg-action/15 text-fg" : "border-line text-muted hover:text-fg"}`;

  return (
    <div className="min-h-dvh bg-ink text-fg" lang={lang}>
      <header className="sticky top-0 z-20 border-b border-line bg-ink/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-2 px-2 py-1">
          <HomeLink size={18} className={`h-11 w-11 rounded-md text-muted hover:bg-surface hover:text-fg ${FOCUS}`} />
          <h1 className="font-jp text-base font-medium">{t.title}</h1>
          <span className="font-jp text-xs tabular-nums text-muted">{cards ? t.count(order.length) : t.loading}</span>
          <a href={`${import.meta.env.BASE_URL}gacha.html`} className={`ml-auto rounded-md px-3 py-3 font-jp text-xs text-muted hover:bg-surface hover:text-fg ${FOCUS}`}>
            {t.gacha}
          </a>
          <button type="button" onClick={toggleLang} className={`h-11 rounded-md px-3 font-jp text-xs text-muted hover:bg-surface hover:text-fg ${FOCUS}`}>
            {s.switchLang}
          </button>
        </div>
        <div className="mx-auto max-w-6xl space-y-2 px-3 pb-2">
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
          <div className="flex gap-1 overflow-x-auto [scrollbar-width:none]">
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
          <div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
            <button type="button" className={chip(!!filtered)} onClick={() => setDraft(f)}>
              <SlidersHorizontal size={14} aria-hidden />
              {t.filter}
              {filterCount > 0 && <span className="rounded-full bg-action-gradient px-1.5 text-[10px] text-white">{filterCount}</span>}
            </button>
            <label className={`${chip(!!f.sort)} relative pr-2`}>
              <span className="sr-only">{t.sort}</span>
              <select value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value as Sort, asc: false })} className="h-full appearance-none bg-transparent pr-1 font-jp text-xs outline-none">
                {SORTS.map((o) => (
                  <option key={o} value={o} className="bg-surface text-fg">
                    {t.sorts[o]}
                  </option>
                ))}
              </select>
            </label>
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
        {cards && order.length === 0 && (
          <p className="py-12 text-center font-jp text-sm text-muted">
            {t.empty}
            {(filtered || f.q || f.member) && (
              <>
                {" "}
                <button type="button" onClick={() => setF({ ...EMPTY, sort: f.sort, asc: f.asc })} className={`text-action underline underline-offset-2 ${FOCUS}`}>
                  {t.clear}
                </button>
              </>
            )}
          </p>
        )}
        {cards &&
          groups.map(({ m, list }) => (
            <section key={m ?? "all"} className="mt-4">
              {m !== null && (
                <h2 className="mb-2 flex items-center gap-2 border-b border-line pb-1.5 font-jp text-sm font-medium">
                  <MemberBadge characterId={m} size={18} decorative />
                  {lang === "en" ? NAMES_EN[m] : (cards.members[m] ?? "").replace(/\s+/g, "")}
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
                      title={`${c.r} ${c.name}`}
                    >
                      <div className="relative overflow-hidden rounded-md" style={{ aspectRatio: "512 / 704" }}>
                        <img src={assetUrl(thumbTrained(k))} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover transition group-hover:scale-105" />
                        <img src={assetUrl(frameOf(c))} alt="" loading="lazy" className="absolute inset-0 h-full w-full" />
                        <CardCorner sk={c.sk} mood={c.mo} ap={c.ap} />
                      </div>
                      <div className="mt-1 truncate font-jp text-[11px] leading-tight text-fg/90 group-hover:underline">{c.name}</div>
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
        <div className="fixed inset-0 z-40">
          <Popup
            title={t.filter}
            labels={s}
            onCancel={() => setDraft(null)}
            onReset={() => setDraft({ ...EMPTY, q: draft.q, member: draft.member, sort: draft.sort, asc: draft.asc })}
            onOk={() => {
              setF(draft);
              setDraft(null);
            }}
          >
            <SectionLabel>{t.cardSection}</SectionLabel>
            <RadioRow label={t.rarity} value={draft.rarity} onChange={(rarity) => setDraft({ ...draft, rarity })} options={["", ...RARITIES].map((v) => ({ value: v, label: v || t.any }))} />
            <RadioRow label={t.style} value={draft.style} onChange={(style) => setDraft({ ...draft, style })} options={[0, 1, 2, 3, 4].map((v) => ({ value: v, label: v ? PAGE_TEXT[lang].styles[v] : t.any }))} />
            <RadioRow label={t.mood} value={draft.mood} onChange={(mood) => setDraft({ ...draft, mood })} options={[0, 1, 2, 3].map((v) => ({ value: v, label: v ? PAGE_TEXT[lang].moods[v] : t.any }))} />
            <RadioRow label={t.ap} value={draft.ap} onChange={(ap) => setDraft({ ...draft, ap })} options={APS.map((v) => ({ value: v, label: v ? (v === 8 ? "8+" : String(v)) : t.any }))} />
            <RadioRow
              label={t.limited}
              value={draft.limited}
              onChange={(limited) => setDraft({ ...draft, limited })}
              options={(["", ...LIMITED, "gp"] as (LimitedType | "")[]).map((v) => ({ value: v, label: v ? s.limiteds[v] : t.any }))}
            />
            <SectionLabel>{t.obtainSection}</SectionLabel>
            <RadioRow label={t.source} value={draft.source} onChange={(source) => setDraft({ ...draft, source })} options={SOURCES.map((v) => ({ value: v, label: t.sources[v] }))} />
            <RadioRow label={t.own} value={draft.own ? 1 : 0} onChange={(v) => setDraft({ ...draft, own: v === 1 })} options={[{ value: 0, label: t.any }, { value: 1, label: t.owned }]} />
          </Popup>
        </div>
      )}
    </div>
  );
}

function sortValue(sort: Sort, c: CardEntry, lang: Lang): string {
  switch (sort) {
    case "date":
      return c.d ? (lang === "en" ? c.d : c.d.replace(/-0?/g, "/")) : "–";
    case "ap":
      return c.ap !== undefined ? `AP ${c.ap}` : "–";
    case "smile":
    case "pure":
    case "cool":
    case "mental":
      return (c.x?.[["smile", "pure", "cool", "mental"].indexOf(sort)] ?? 0).toLocaleString();
    default:
      return "";
  }
}

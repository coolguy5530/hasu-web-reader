import { useEffect, useMemo, useState } from "react";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, ChevronUp, Search, SlidersHorizontal } from "lucide-react";
import { assetUrl, dataUrl } from "../../remoteAssets";
import { FOCUS } from "../../components/readerFocus";
import { CAST_NAMES_EN } from "../../live/memberColors";
import { moodIcon, styleIcon } from "../../gacha/cardDetail";
import { RARITY_TEXT } from "../../gacha/cards";
import { useMedia } from "../../useMedia";
import { FRIEND } from "../engine/data";
import { type Deck, type Library, type LibraryCard, canPlace, isFree, sideSlots } from "../library";
import { CardFace, MOODS, RARITY, STYLES, Sheet, chip, plain, rarityName, skillIconUrl } from "./parts";

/** the game's sorts (GameDefine.CardSortType, less level and skill rank: every card here is at one level), and AP */
type Sort = "new" | "rarity" | "appeal" | "smile" | "pure" | "cool" | "mental" | "bp" | "cost";
const SORTS: Record<Sort, string> = {
  new: "Newest", rarity: "Rarity", appeal: "Appeal", smile: "Smile", pure: "Pure", cool: "Cool", mental: "Mental", bp: "BP", cost: "AP",
};
type Group = "none" | "rarity" | "style" | "mood";
const GROUPS: Record<Group, string> = { none: "No groups", rarity: "By rarity", style: "By style", mood: "By mood" };
/** the rarities as the game sorts them, highest first: by their number (PopupCardSelectSortFilterView b__17_2, 0x4000D74) */
const ORDER = [99, 95, 94, 93, 9, 8, 7, 5, 4, 3];
const appeal = (c: LibraryCard) => c.smile + c.pure + c.cool;
/** what each sort orders by, highest first; the AP the other way, the fewest first */
const sortValue = (sort: Sort, c: LibraryCard, cost: number): number =>
  sort === "new" ? c.series % 100000 : sort === "rarity" ? c.rarity : sort === "appeal" ? appeal(c) : sort === "cost" ? -cost : c[sort];
/** the card pages' colours for the stats (src/gacha/CardPage.tsx) */
const STATS = [
  { key: "smile", label: "Smile", color: "#ff7eb3" }, { key: "pure", label: "Pure", color: "#6fdca0" },
  { key: "cool", label: "Cool", color: "#73b9ff" }, { key: "mental", label: "Mental", color: "#c2a3ff" },
] as const;
const PLACE_NAMES: Record<1 | 2 | 3, string> = { 1: "Main", 2: "Side", 3: "Side 2" };

/** The cards that fit one place of a deck, to put one there */
export function CardPicker({ lib, deck, chara, place: first, onPick, onClose }: {
  lib: Library;
  deck: Deck;
  chara: number;
  /** 1 the main card, 2 and 3 the side ones */
  place: 1 | 2 | 3;
  onPick: (card: LibraryCard | null, place: 1 | 2 | 3) => void;
  onClose: () => void;
}) {
  const wide = useMedia("(min-width: 768px)");
  // the member's places, as the game's popup has them over its grid (CardSellDeckView): a free slot has only sides
  const sides = chara === FRIEND ? 1 : sideSlots(deck.term, chara);
  const places: (1 | 2 | 3)[] = chara === FRIEND ? [2] : [...(isFree(chara) ? [] : [1 as const]), ...([2, 3] as const).slice(0, sides)];
  const [place, setPlace] = useState(first);
  const slot = deck.slots.find((s) => s[0] === chara);
  const now = slot?.[place] ?? 0;
  const [chosen, setChosen] = useState<number>(now);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("new");
  const [flip, setFlip] = useState(false);
  const [group, setGroup] = useState<Group>("rarity");
  const [filtering, setFiltering] = useState(false);
  /** on a phone, the chosen card's whole detail over the grid, or just its line */
  const [reading, setReading] = useState(false);
  const [rarities, setRarities] = useState<number[]>([]);
  const [styles, setStyles] = useState<number[]>([]);
  const [moods, setMoods] = useState<number[]>([]);
  const byId = useMemo(() => new Map(lib.cards.cards.map((c) => [c.id, c])), [lib]);
  const costOf = (c: LibraryCard) => (c.skill ? lib.cards.skills[c.skill].cost : 0);
  const name = chara === FRIEND ? "Support card" : isFree(chara) ? "Free slot" : CAST_NAMES_EN[chara];

  /** where each series already is */
  const taken = useMemo(() => {
    const m = new Map<number, string>();
    for (const [who, ...ids] of deck.slots)
      ids.forEach((id, i) => {
        const c = byId.get(id);
        if (c) m.set(c.series, who === chara && i + 1 === place ? "Here" : `${CAST_NAMES_EN[who] ?? "Free slot"}, ${i ? "side" : "main"}`);
      });
    return m;
  }, [deck, byId, chara, place]);
  const fits = useMemo(() => lib.cards.cards.filter((c) => canPlace(lib, c, deck.term, chara, place > 1)), [lib, deck.term, chara, place]);
  const list = useMemo(() => {
    const words = q.trim().toLowerCase();
    const cost = (c: LibraryCard) => (c.skill ? lib.cards.skills[c.skill].cost : 0);
    const sorted = fits
      .filter((c) => (!rarities.length || rarities.includes(c.rarity)) && (!styles.length || styles.includes(c.style)) && (!moods.length || moods.includes(c.mood)))
      .filter((c) => !words || c.name.toLowerCase().includes(words) || (!!c.skill && lib.cards.skills[c.skill].text.toLowerCase().includes(words)))
      // the best first, ties in the cards' order (the game's ThenBy OrderId); the arrow turns the whole list round (its Reverse)
      .sort((a, b) => sortValue(sort, b, cost(b)) - sortValue(sort, a, cost(a)) || a.id - b.id);
    return flip ? sorted.reverse() : sorted;
  }, [fits, lib, q, rarities, styles, moods, sort, flip]);
  const groups = useMemo(() => {
    if (group === "none") return [{ title: "", key: 0, cards: list }];
    const of = (c: LibraryCard) => (group === "rarity" ? c.rarity : group === "style" ? c.style : c.mood);
    const known = group === "rarity" ? ORDER : group === "style" ? [1, 2, 3, 4] : [1, 2, 3];
    // a value the lists don't have still gets a group, after theirs
    const keys = [...known, ...new Set(list.map(of).filter((k) => !known.includes(k)))];
    const title = (k: number) => (group === "rarity" ? RARITY[k] : group === "style" ? STYLES[k] : MOODS[k]) ?? String(k);
    return keys.map((k) => ({ title: title(k), key: k, cards: list.filter((c) => of(c) === k) })).filter((g) => g.cards.length);
  }, [list, group]);
  const card = byId.get(chosen);
  const filters = rarities.length + styles.length + moods.length;
  const shown = (["smile", "pure", "cool", "mental", "bp", "appeal", "cost"] as Sort[]).includes(sort) ? sort : null;

  const switchTo = (p: 1 | 2 | 3) => {
    setPlace(p);
    setChosen(slot?.[p] ?? 0);
  };
  const detail = card ? <CardDetail lib={lib} card={card} /> : <p className="text-sm text-muted">Tap a card to see what it does.</p>;
  const actions = (
    <div className="flex gap-2">
      {now !== 0 && (
        <button type="button" onClick={() => onPick(null, place)} className={`h-11 rounded-md bg-surface px-4 text-sm text-muted hover:text-fg ${FOCUS}`}>Take out</button>
      )}
      <button type="button" disabled={!card || chosen === now} onClick={() => card && onPick(card, place)}
        className={`h-11 flex-1 rounded-md bg-action-gradient px-4 text-sm font-medium text-white disabled:opacity-40 ${FOCUS}`}>
        {chara !== FRIEND && card && taken.get(card.series) && chosen !== now ? "Move it here" : "Use this card"}
      </button>
    </div>
  );

  return (
    <Sheet title={name} onClose={onClose} wide foot={wide ? undefined : (
      <div className="space-y-3">
        {card ? (
          <>
            <button type="button" onClick={() => setReading((r) => !r)} aria-expanded={reading} className={`flex w-full items-center gap-3 rounded-md text-left ${FOCUS}`}>
              {!reading && <span className="w-9 shrink-0"><CardFace card={card} lib={lib} /></span>}
              <span className="min-w-0 flex-1">
                <span className="block text-xs text-muted">{reading ? "Less" : `${rarityName(card)} · ${costOf(card)} AP · ${STYLES[card.style]}`}</span>
                {!reading && <span className="block truncate font-jp text-sm">{card.name}</span>}
              </span>
              <ChevronUp size={18} aria-hidden className={`shrink-0 text-muted transition-transform ${reading ? "rotate-180" : ""}`} />
            </button>
            {reading && <div className="max-h-[52dvh] overflow-y-auto overscroll-contain">{detail}</div>}
          </>
        ) : detail}
        {actions}
      </div>
    )}>
      <div className="md:flex md:h-full">
        <div className="min-w-0 md:flex-1 md:overflow-y-auto md:overscroll-contain">
          {places.length > 1 && (
            <div className="px-4 pt-3">
              <div className="flex gap-2" role="group" aria-label="Place">
                {places.map((p) => {
                  const c = byId.get(slot?.[p] ?? 0);
                  return (
                    <button key={p} type="button" aria-pressed={p === place} onClick={() => switchTo(p)}
                      className={`flex h-12 min-w-0 flex-1 items-center gap-2 rounded-md border px-2 text-left text-xs ${FOCUS} ${p === place ? "border-action bg-action/10 text-fg" : "border-line text-muted hover:text-fg"}`}>
                      <span className="w-7 shrink-0">{c ? <CardFace card={c} lib={lib} /> : <span className="block aspect-[168/228] rounded-sm border border-dashed border-line" />}</span>
                      <span className="min-w-0">
                        <span className="block">{PLACE_NAMES[p]}</span>
                        <span className="block truncate font-jp text-[11px] text-muted">{c?.name ?? "Empty"}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="sticky top-0 z-10 space-y-2 border-b border-line bg-ink px-4 py-3">
            <label className="relative block">
              <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or skill text" aria-label="Search cards"
                className={`h-10 w-full rounded-md border border-line bg-surface pl-9 pr-3 font-jp text-sm placeholder:text-muted ${FOCUS}`} />
            </label>
            <div className="flex flex-wrap gap-1.5">
              <span className="flex">
                <Pick label="Sort by" value={sort} onChange={(v) => (setSort(v), setFlip(false))} options={SORTS} className="rounded-r-none" />
                <button type="button" onClick={() => setFlip((f) => !f)} aria-label={flip ? "Best last" : "Best first"} title={flip ? "Best last" : "Best first"}
                  className={`${chip(false)} rounded-l-none border-l border-line px-2.5`}>
                  {flip ? <ArrowUpNarrowWide size={15} aria-hidden /> : <ArrowDownWideNarrow size={15} aria-hidden />}
                </button>
              </span>
              <Pick label="Group" value={group} onChange={setGroup} options={GROUPS} />
              <button type="button" onClick={() => setFiltering((f) => !f)} aria-expanded={filtering} className={chip(filters > 0)}>
                <SlidersHorizontal size={14} aria-hidden /> Filter{filters > 0 && ` (${filters})`}
              </button>
            </div>
          </div>
          {filtering && (
            <div className="space-y-2 border-b border-line px-4 py-3">
              <Chips label="Rarity" all={ORDER.filter((r) => rarities.includes(r) || fits.some((c) => c.rarity === r))} on={rarities} set={setRarities} text={(r) => RARITY[r]} />
              <Chips label="Style" all={[1, 2, 3, 4]} on={styles} set={setStyles} text={(s) => STYLES[s]} icon={(s) => assetUrl(styleIcon(s))} />
              <Chips label="Mood" all={[1, 2, 3]} on={moods} set={setMoods} text={(m) => MOODS[m]} icon={(m) => assetUrl(moodIcon(m))} />
              {filters > 0 && (
                <button type="button" onClick={() => (setRarities([]), setStyles([]), setMoods([]))} className={`h-9 text-xs text-action ${FOCUS}`}>Clear filters</button>
              )}
            </div>
          )}
          {groups.map((g) => (
            <section key={g.title || "all"} aria-label={g.title || undefined} className="px-4 pt-3 last:pb-4">
              {g.title && (
                <h3 className="mb-2 flex items-center gap-2 text-xs text-muted">
                  {group === "style" && <img src={assetUrl(styleIcon(g.key))} alt="" className="h-4 w-4" />}
                  {group === "mood" && <img src={assetUrl(moodIcon(g.key))} alt="" className="h-4 w-4" />}
                  <span className={group === "rarity" ? `font-medium ${RARITY_TEXT[g.title] ?? "text-fg"}` : "text-fg"}>{g.title}</span>
                  <span>{g.cards.length}</span>
                </h3>
              )}
              <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-5 lg:grid-cols-6">
                {g.cards.map((c) => {
                  const where = taken.get(c.series);
                  return (
                    <li key={c.id}>
                      <button type="button" onClick={() => setChosen(c.id)} aria-pressed={chosen === c.id}
                        aria-label={`${c.name}, ${rarityName(c)}, ${costOf(c)} AP${where ? `, in the deck: ${where}` : ""}`}
                        className={`block w-full rounded-md ${FOCUS} ${chosen === c.id ? "outline outline-2 outline-offset-2 outline-action" : ""}`}>
                        <CardFace card={c} lib={lib} cost={costOf(c)} dim={!!where && where !== "Here"} label={where} />
                        {shown && <SortValue sort={shown} card={c} cost={costOf(c)} />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {!list.length && <p className="px-4 py-6 text-sm text-muted">No card matches.</p>}
        </div>
        {wide && (
          <aside className="flex w-80 shrink-0 flex-col border-l border-line lg:w-96" aria-label="Chosen card">
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">{detail}</div>
            <div className="border-t border-line p-4">{actions}</div>
          </aside>
        )}
      </div>
    </Sheet>
  );
}

/** what a card is sorted by, under it, as the game's grid writes it under its cards (PopupCardSelectGridCell's sort views) */
function SortValue({ sort, card, cost }: { sort: Sort; card: LibraryCard; cost: number }) {
  const stat = STATS.find((s) => s.key === sort);
  const v = Math.abs(sortValue(sort, card, cost));
  return (
    <span className="mt-0.5 flex items-center justify-center gap-1 text-[11px] tabular-nums text-muted">
      {stat && <span className="h-1.5 w-1.5 rounded-full" style={{ background: stat.color }} aria-hidden />}
      {v.toLocaleString("en-US")}{sort === "cost" ? " AP" : sort === "bp" ? " BP" : ""}
    </span>
  );
}

function Pick<T extends string>({ label, value, onChange, options, className = "" }: { label: string; value: T; onChange: (v: T) => void; options: Record<T, string>; className?: string }) {
  return (
    <label className={`${chip(false)} ${className} relative`}>
      <span className="hidden text-muted sm:inline">{label}</span>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)} className="h-full bg-transparent text-fg outline-none">
        {(Object.keys(options) as T[]).map((k) => <option key={k} value={k} className="bg-surface text-fg">{options[k]}</option>)}
      </select>
    </label>
  );
}

/** a filter's choices, any number on at once (the game's PopupCardSelectSortFilterParam lists) */
function Chips({ label, all, on, set, text, icon }: { label: string; all: number[]; on: number[]; set: (v: number[]) => void; text: (v: number) => string; icon?: (v: number) => string }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
      <span className="w-14 shrink-0 text-xs text-muted">{label}</span>
      {all.map((v) => {
        const lit = on.includes(v);
        return (
          <button key={v} type="button" aria-pressed={lit} onClick={() => set(lit ? on.filter((x) => x !== v) : [...on, v])}
            className={`flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs ${FOCUS} ${lit ? "border-action bg-action/15 text-fg" : "border-line text-muted hover:text-fg"}`}>
            {icon && <img src={icon(v)} alt="" className="h-4 w-4" />}
            {text(v)}
          </button>
        );
      })}
    </div>
  );
}

/** the English the card pages have for its skills (public/data/cards/<series>.json), with the level's own numbers put in */
function useEnglish(card: LibraryCard, lib: Library): Record<string, string> {
  const [en, setEn] = useState<Record<string, string>>({});
  useEffect(() => {
    let gone = false;
    setEn({});
    fetch(dataUrl(`cards/${card.series}.json`))
      .then((r) => (r.ok ? (r.json() as Promise<{ en?: { skills?: Record<string, { n: string; t: string }> } }>) : null))
      .then((d) => {
        if (gone || !d?.en?.skills) return;
        const out: Record<string, string> = {};
        for (const key of [card.sa, card.skill, card.ability]) {
          const e = key && d.en.skills[key.split(":")[0]];
          if (!key || !e) continue;
          const values = [...lib.cards.skills[key].text.matchAll(/\$([^$]*)\$/g)].map((m) => m[1].replace(/[^\d.+-]/g, "").replace(/^\+/, ""));
          if (values.length < (e.t.match(/\{\d+\}/g)?.length ?? 0)) continue;
          out[key] = e.t.replace(/\{(\d+)\}/g, (_, i: string) => values[Number(i)] ?? "");
        }
        setEn(out);
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [card, lib]);
  return en;
}

/** the highest of each stat among the cards, for the bars */
function useTops(lib: Library): Record<(typeof STATS)[number]["key"], number> {
  return useMemo(() => {
    const top = { smile: 1, pure: 1, cool: 1, mental: 1 };
    for (const c of lib.cards.cards) for (const s of STATS) top[s.key] = Math.max(top[s.key], c[s.key]);
    return top;
  }, [lib]);
}

/** a card as the game's popup shows the chosen one (PopupCardSelectParameterView): what it is, its stats, its skills */
export function CardDetail({ lib, card, cost }: { lib: Library; card: LibraryCard; /** the skill's AP now, in a live */ cost?: number }) {
  const en = useEnglish(card, lib);
  const tops = useTops(lib);
  const rows = [["Special appeal", card.sa], ["Skill", card.skill], ["Ability", card.ability]] as const;
  const r = rarityName(card);
  return (
    <div>
      <div className="flex gap-3">
        <span className="w-16 shrink-0"><CardFace card={card} lib={lib} cost={cost ?? (card.skill ? lib.cards.skills[card.skill].cost : undefined)} /></span>
        <div className="min-w-0">
          <p className="text-xs">
            <span className={`font-medium ${RARITY_TEXT[r] ?? "text-fg"}`}>{r}</span>
            {CAST_NAMES_EN[card.chara] && <span className="text-muted"> · {CAST_NAMES_EN[card.chara]}</span>}
          </p>
          <p className="font-jp text-sm font-medium leading-snug">{card.name}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Tag icon={assetUrl(styleIcon(card.style))}>{STYLES[card.style]}</Tag>
            <Tag icon={assetUrl(moodIcon(card.mood))}>{MOODS[card.mood]}</Tag>
          </div>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
        {STATS.map((s) => (
          <div key={s.key}>
            <div className="flex items-baseline justify-between text-xs text-muted">
              {s.label}
              <span className="text-sm tabular-nums text-fg">{card[s.key].toLocaleString("en-US")}</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface">
              <div className="h-full rounded-full" style={{ width: `${Math.min(100, (card[s.key] / tops[s.key]) * 100)}%`, background: s.color }} />
            </div>
          </div>
        ))}
      </div>
      <p className="mt-2 flex gap-4 text-xs text-muted">
        <span>Appeal <span className="tabular-nums text-fg">{appeal(card).toLocaleString("en-US")}</span></span>
        <span>BP <span className="tabular-nums text-fg">{card.bp}</span></span>
      </p>
      <ul className="mt-3 space-y-2">
        {rows.map(([label, key]) => key && (
          <li key={label} className="flex gap-2.5 rounded-md bg-surface p-2.5">
            <SkillIcon icon={lib.cards.skills[key].icon} />
            <div className="min-w-0 text-xs">
              <p className="flex items-center gap-2 text-muted">
                {label}
                {label !== "Ability" && (label === "Skill" && cost !== undefined ? cost : lib.cards.skills[key].cost) > 0 && (
                  <span className="rounded bg-black/40 px-1.5 text-[11px] tabular-nums text-fg">{label === "Skill" && cost !== undefined ? cost : lib.cards.skills[key].cost} AP</span>
                )}
              </p>
              <p className="mt-0.5 leading-relaxed">{en[key] ? en[key] : <span className="font-jp" lang="ja">{plain(lib.cards.skills[key].text)}</span>}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Tag({ icon, children }: { icon: string; children: string }) {
  return (
    <span className="flex h-7 items-center gap-1.5 rounded-full border border-line px-2.5 text-xs text-fg/90">
      <img src={icon} alt="" className="h-4 w-4" />
      {children}
    </span>
  );
}

/** 33 skills name an icon the game has no picture for; they show none */
function SkillIcon({ icon }: { icon: number }) {
  const [missing, setMissing] = useState(0);
  return (
    <span className="h-8 w-8 shrink-0">
      {icon > 0 && icon !== missing && <img src={skillIconUrl(icon)} alt="" loading="lazy" onError={() => setMissing(icon)} className="h-full w-full" />}
    </span>
  );
}

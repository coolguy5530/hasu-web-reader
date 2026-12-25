import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { dataUrl } from "../../remoteAssets";
import { FOCUS } from "../../components/readerFocus";
import { CAST_NAMES_EN } from "../../live/memberColors";
import { FRIEND } from "../engine/data";
import { type Deck, type Library, type LibraryCard, canPlace, isFree } from "../library";
import { CardFace, MOODS, STYLES, Sheet, chip, plain, rarityName } from "./parts";

type Sort = "new" | "rarity" | "cost" | "appeal";
const SORTS: { id: Sort; label: string }[] = [
  { id: "new", label: "Newest" }, { id: "rarity", label: "Rarity" }, { id: "cost", label: "AP" }, { id: "appeal", label: "Appeal" },
];
const ORDER = [9, 7, 8, 99, 5, 95, 94, 4, 93, 3];

/** The cards that fit one place of a deck, to put one there */
export function CardPicker({ lib, deck, chara, place, onPick, onClose }: {
  lib: Library;
  deck: Deck;
  chara: number;
  /** 1 the main card, 2 and 3 the side ones */
  place: 1 | 2 | 3;
  onPick: (card: LibraryCard | null) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [style, setStyle] = useState(0);
  const [mood, setMood] = useState(0);
  const [sort, setSort] = useState<Sort>("new");
  const now = deck.slots.find((s) => s[0] === chara)?.[place] ?? 0;
  const [chosen, setChosen] = useState<number>(now);
  const byId = useMemo(() => new Map(lib.cards.cards.map((c) => [c.id, c])), [lib]);
  const costOf = (c: LibraryCard) => (c.skill ? lib.cards.skills[c.skill].cost : 0);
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
  const list = useMemo(() => {
    const words = q.trim().toLowerCase();
    const key: Record<Sort, (c: LibraryCard) => number> = {
      new: (c) => -c.series % 100000, rarity: (c) => ORDER.indexOf(c.rarity), cost: (c) => costOf(c), appeal: (c) => -(c.smile + c.pure + c.cool),
    };
    return lib.cards.cards
      .filter((c) => canPlace(lib, c, deck.term, chara, place > 1) && (!style || c.style === style) && (!mood || c.mood === mood))
      .filter((c) => !words || c.name.toLowerCase().includes(words) || (!!c.skill && lib.cards.skills[c.skill].text.toLowerCase().includes(words)))
      .sort((a, b) => key[sort](a) - key[sort](b) || b.id - a.id);
  }, [lib, deck.term, chara, place, q, style, mood, sort]);
  const card = byId.get(chosen);

  return (
    <Sheet title={chara === FRIEND ? "Support card" : `${isFree(chara) ? "Free slot" : CAST_NAMES_EN[chara]}, ${place === 1 ? "main card" : "side card"}`} onClose={onClose}
      foot={
        <div>
          {card ? <CardText lib={lib} card={card} /> : <p className="text-sm text-muted">Tap a card to read what it does.</p>}
          <div className="mt-3 flex gap-2">
            {now !== 0 && (
              <button type="button" onClick={() => onPick(null)} className={`h-11 rounded-md bg-surface px-4 text-sm text-muted hover:text-fg ${FOCUS}`}>Take out</button>
            )}
            <button type="button" disabled={!card || chosen === now} onClick={() => card && onPick(card)}
              className={`h-11 flex-1 rounded-md bg-action-gradient px-4 text-sm font-medium text-white disabled:opacity-40 ${FOCUS}`}>
              {chara !== FRIEND && card && taken.get(card.series) && chosen !== now ? "Move it here" : "Use this card"}
            </button>
          </div>
        </div>
      }>
      <div className="sticky top-0 z-10 space-y-2 border-b border-line bg-ink px-4 py-3">
        <label className="relative block">
          <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or skill text" aria-label="Search cards"
            className={`h-10 w-full rounded-md border border-line bg-surface pl-9 pr-3 font-jp text-sm placeholder:text-muted ${FOCUS}`} />
        </label>
        <div className="flex flex-wrap gap-1.5">
          <Choice label="Style" value={style} onChange={setStyle} options={STYLES} />
          <Choice label="Mood" value={mood} onChange={setMood} options={MOODS} />
          <label className={`${chip(false)} relative`}>
            <span className="sr-only">Sort by</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="h-full bg-transparent outline-none">
              {SORTS.map((s) => <option key={s.id} value={s.id} className="bg-surface text-fg">{s.label}</option>)}
            </select>
          </label>
        </div>
      </div>
      <ul className="grid grid-cols-4 gap-2 p-4 sm:grid-cols-6 md:grid-cols-7">
        {list.map((c) => {
          const where = taken.get(c.series);
          return (
            <li key={c.id}>
              <button type="button" onClick={() => setChosen(c.id)} aria-pressed={chosen === c.id} aria-label={`${c.name}, ${rarityName(c)}, ${costOf(c)} AP${where ? `, in the deck: ${where}` : ""}`}
                className={`block w-full rounded-md ${FOCUS} ${chosen === c.id ? "outline outline-2 outline-offset-2 outline-action" : ""}`}>
                <CardFace card={c} lib={lib} cost={costOf(c)} dim={!!where && where !== "Here"} label={where} />
              </button>
            </li>
          );
        })}
      </ul>
      {!list.length && <p className="px-4 pb-6 text-sm text-muted">No card matches.</p>}
    </Sheet>
  );
}

function Choice({ label, value, onChange, options }: { label: string; value: number; onChange: (v: number) => void; options: Record<number, string> }) {
  return (
    <label className={`${chip(value !== 0)} relative`}>
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-full bg-transparent outline-none">
        <option value={0} className="bg-surface text-fg">{label}</option>
        {Object.entries(options).map(([k, v]) => <option key={k} value={k} className="bg-surface text-fg">{v}</option>)}
      </select>
    </label>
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

export function CardText({ lib, card }: { lib: Library; card: LibraryCard }) {
  const en = useEnglish(card, lib);
  const rows = [["Special appeal", card.sa], ["Skill", card.skill], ["Ability", card.ability]] as const;
  return (
    <div className="max-h-[30dvh] overflow-y-auto">
      <p className="font-jp text-sm font-medium">{card.name}</p>
      <p className="text-xs text-muted">{rarityName(card)}, {STYLES[card.style]}, {MOODS[card.mood]}. Appeal {(card.smile + card.pure + card.cool).toLocaleString("en-US")}, mental {card.mental}, BP {card.bp}</p>
      <dl className="mt-2 space-y-1.5 text-xs">
        {rows.map(([label, key]) => key && (
          <div key={label}>
            <dt className="text-muted">{label}{lib.cards.skills[key].cost > 0 && label !== "Ability" ? `, ${lib.cards.skills[key].cost} AP` : ""}</dt>
            <dd>{en[key] ? en[key] : <span className="font-jp" lang="ja">{plain(lib.cards.skills[key].text)}</span>}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

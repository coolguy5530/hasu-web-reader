import { type Deck, type DeckSlot, type Library, type LibraryCard, CLOSED, DR, canPlace, isFree, outBy, sideSlots } from "../library";

/** A deck as the page keeps it: the game's lent ones, or one made here */
export interface NamedDeck extends Deck {
  id: string;
  name: string;
  lent: boolean;
}
type Lent = { id: number; name: string; term: number; ace: number; slots: DeckSlot[] };

const KEY = "idol-stage:decks";
const chosenKey = (term: number) => `idol-stage:deck:${term}`;

export function savedDecks(): NamedDeck[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as NamedDeck[];
    return Array.isArray(v) ? v.filter((d) => d && typeof d.term === "number" && Array.isArray(d.slots)) : [];
  } catch {
    return [];
  }
}
export function saveDecks(decks: NamedDeck[]): void {
  localStorage.setItem(KEY, JSON.stringify(decks));
}
/** the deck last played with a generation */
export const chosenDeck = (term: number) => localStorage.getItem(chosenKey(term));
export const chooseDeck = (term: number, id: string) => localStorage.setItem(chosenKey(term), id);

/** the card a friend lends to every live, chosen apart from the deck as in the game; here it's any card there is */
const SUPPORT = "idol-stage:support";
export const supportCard = () => Number(localStorage.getItem(SUPPORT)) || 0;
export const chooseSupport = (id: number) => localStorage.setItem(SUPPORT, String(id));

const total = (c: LibraryCard) => c.smile + c.pure + c.cool;

/** every empty place filled with the highest numbers that fit it and aren't in the deck: main cards first, then the side ones */
/** `from`: a Live Grand Prix's start, for only the cards the game had then (library.ts outBy) */
export function fill(lib: Library, deck: Deck, from?: string): DeckSlot[] {
  const places = lib.cards.places[deck.term].map((p) => p[1]).filter((c) => c !== CLOSED);
  const slots = places.map((chara): DeckSlot => [...(deck.slots.find((s) => s[0] === chara) ?? [chara, 0, 0, 0])] as DeckSlot);
  const byId = new Map(lib.cards.cards.map((c) => [c.id, c]));
  const used = new Set(slots.flatMap((s) => s.slice(1)).map((id) => byId.get(id)?.series));
  // (a Grand Prix takes no DR card either)
  const best = [...lib.cards.cards].filter((c) => c.skill && (!from || (c.rarity !== DR && outBy(lib, c, from)))).sort((a, b) => total(b) - total(a));
  const put = (slot: DeckSlot, i: 1 | 2 | 3) => {
    if (slot[i]) return;
    const c = best.find((x) => !used.has(x.series) && canPlace(lib, x, deck.term, slot[0], i > 1));
    if (!c) return;
    slot[i] = c.id;
    used.add(c.series);
  };
  for (const s of slots) if (!isFree(s[0])) put(s, 1);
  for (const s of slots) for (let i = 0; i < sideSlots(deck.term, s[0]); i++) put(s, (2 + i) as 2 | 3);
  return slots;
}

/** the decks a generation can use: the lent ones (or a filled one where the game lends none), then the ones made here */
export function decksFor(lib: Library, lent: Lent[], saved: NamedDeck[], term: number): NamedDeck[] {
  const mine = saved.filter((d) => d.term === term);
  const given = lent.filter((d) => d.term === term).map((d): NamedDeck => ({ ...d, id: `lent-${d.id}`, lent: true }));
  if (!given.length) given.push({ id: `lent-filled-${term}`, name: "Strongest cards", term, ace: 0, slots: fill(lib, { term, ace: 0, slots: [] }), lent: true });
  return [...mine, ...given];
}
export type { Lent };

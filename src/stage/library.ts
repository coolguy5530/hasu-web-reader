import { FRIEND, type AppealToken, type CardDef, type EffectData, type MissionRow, type SkillData, type StageSet } from "./engine/data.ts";
import { RULES, rulesAt } from "./engine/rules.ts";

/** A card of the library: at its last training stage and highest level */
export interface LibraryCard extends CardDef {
  /** CardSeriesMaster.eStyleSettingType: 2 only goes in side slots, 3 in either; most have neither */
  fits?: 2 | 3;
  limited: number;
  spine: number;
}
export type Song = StageSet["music"];
export interface StageRef {
  id: number;
  name: string;
  live: number;
  /** GameDefine.eQuestMusicsType and its value: 0 any song, 2 that one, 3 any with that center, 4 any of that type, 5 and 6 those of
   *  a generation (its 期 and the center or type in one number) */
  songs: [number, number];
  sections: number[];
  scores: number[];
  /** a Live Grand Prix stage's (grandprix.json): its level, its clear-status bonus by targets reached (ten-thousandths), the stage
   *  that opens it (0: none) and whether it may be skipped */
  level?: number;
  clear?: number[];
  /** a Grade Challenge stage's medallion (StageIconId) and member (CharacterId) */
  icon?: number;
  chara?: number;
  after?: number;
  skip?: number;
}
/** A personal Live Grand Prix (scripts/build_stage_data.py grand_prix(); docs/grand-prix.md) */
export interface GrandPrix {
  id: number;
  name: string;
  /** the 期 it ran in (its id's), for the site's schedule */
  term: number;
  /** masterdata's times, UTC: when it was announced and ran */
  info: [string, string];
  times: [string, string];
  tabs: number[];
  limitBreak: Record<string, Record<string, number>>;
  fanLevel: Record<string, Record<string, number>>;
  series: { id: number; name: string; plays: number; retires: number; stages: StageRef[] }[];
}
export interface StageGroup {
  id: number;
  name: string;
  term?: number;
  chara?: number;
  song?: number;
  /** the skills a grade adds */
  skills?: number[];
  /** a Live Grand Prix's own data */
  grandPrix?: GrandPrix;
  /** a Grade Challenge season's: its period (masterdata's UTC), background (BgImageId) and the season's total LOVE each prize needs */
  times?: [string, string];
  bg?: number;
  prizes?: number[];
  /** a Dream Live member's card (the series' first) and its focus for the member popup (CardCoordinates, eCardCoordSceneType 4) */
  card?: number;
  focus?: [number, number, number];
  stages: StageRef[];
}
interface LiveStage {
  place: string;
  bg: number;
  mental: number;
  voltage: number;
  collectCooldown: number;
  stageSkills: NonNullable<StageSet["stageSkills"]>;
  text: string;
  /** the LIVE準備 window's dots, how many of three lit: 盛り上がりやすさ (VoltageStepClass), 疲れやすさ (MentalStepClass) */
  voltageStep: number;
  mentalStep: number;
}
/** What scripts/build_stage_data.py writes to public/data/idol-stage/ */
export interface Library {
  cards: {
    cards: LibraryCard[];
    side: Record<string, Record<string, number[]>>;
    units: Record<string, number[]>;
    missions: Record<string, MissionRow[]>;
    appealTokens: Record<string, AppealToken[]>;
    places: Record<string, [number, number][]>;
    skills: Record<string, SkillData>;
    effects: Record<string, EffectData>;
    voltageLevels: StageSet["voltageLevels"];
    voltageRanks: StageSet["voltageRanks"];
    scoreCaps: StageSet["scoreCaps"];
  };
  songs: Song[];
  sections: {
    sections: StageSet["sections"];
    lives: Record<string, LiveStage>;
    gradeSkills: Record<string, { name: string; text: string; effects: NonNullable<StageSet["gradeSkills"]> }>;
  };
}
/** who a slot is for, its main card and its side ones, by card id; 0 is empty */
export type DeckSlot = [chara: number, main: number, side1: number, side2: number];
export interface Deck {
  term: number;
  /** the エースカード, the first card drawn */
  ace: number;
  slots: DeckSlot[];
}

/** a place that takes no card (DeckCharaView.UpdateView 0x400B4C4) */
export const CLOSED = 99999;
/** a place with no member: no main card, and two side cards of anyone's */
export const isFree = (chara: number) => chara > 8999 && chara !== CLOSED;
/** two side cards a member in 103rd decks, one in every other (the 105期ft.… ones and 102期 too: get_SideStyleMax 0x434CB44) */
export const sideSlots = (term: number, chara: number) => (chara === CLOSED ? 0 : isFree(chara) || term <= 103 ? 2 : 1);

/**
 * Whether a card can go with a member. A main card is the member's own, and never a side-only one (PopupCardSelectGridCellData
 * 0x3FFE9C0); a side one is the member's, or one whose side-style row for the generation names them
 * (QuestLiveUtility.IsAvailableInCharacterDeckSlot 0x4357E58).
 */
export function canPlace(lib: Library, card: LibraryCard, term: number, chara: number, side: boolean): boolean {
  if (chara === CLOSED) return false;
  if (isFree(chara)) return side;
  if (card.chara === chara) return side || card.fits !== 2;
  return side && !!card.fits && !!lib.cards.side[card.series]?.[term]?.includes(chara);
}
/** The first thing wrong with a deck, or null: every card in a slot it can go in, none twice, and a main card for each member */
export function deckProblem(lib: Library, deck: Deck): string | null {
  const byId = new Map(lib.cards.cards.map((c) => [c.id, c]));
  const seen = new Set<number>();
  const places = lib.cards.places[deck.term];
  for (const [, chara] of places)
    if (chara !== CLOSED && !isFree(chara) && !deck.slots.find((s) => s[0] === chara)?.[1]) return `no main card for ${chara}`;
  for (const [chara, main, ...sides] of deck.slots) {
    if (!places.some((p) => p[1] === chara)) return `member ${chara} isn't in a ${deck.term} deck`;
    for (const [i, id] of [main, ...sides].entries()) {
      if (!id) continue;
      const c = byId.get(id);
      if (!c) return `no card ${id}`;
      if (i > sideSlots(deck.term, chara) || !canPlace(lib, c, deck.term, chara, i > 0)) return `${c.name} can't go there`;
      if (seen.has(c.series)) return `${c.name} is in the deck twice`;
      seen.add(c.series);
    }
  }
  return null;
}

/**
 * QuestLiveUtility.IsValidMusic (0x4356BAC), with every song learned (`from`: see below); the deck is always of the song's generation. 5 and 6 take the
 * center (value % 1000) or the type (value % 10) as it does; the rest of the value is the generation they name, whose songs alone
 * the game offered (its stage's music list), so it's checked here. (5 is the circle contests' only, whose values, 1041021, have a
 * four-digit center that % 1000 never matches: the game's code as it is; the site doesn't run them.)
 */
export function canPlay(stage: StageRef, song: Song, from?: string): boolean {
  const [kind, value] = stage.songs;
  if (kind === 1 || kind === 2) return song.id === value;
  // a Live Grand Prix's (its start: masterdata's UTC time) offers only the songs out by then where it names none: the game's server
  // gave those stages' list, which no dump has (the user's pick, 2026-12-27; docs/data-not-from-the-dump.md)
  if (from && song.since && song.since > from) return false;
  if (kind === 3) return song.center === value;
  if (kind === 4) return song.type === value;
  if (kind === 5) return song.center === value % 1000 && song.term === Math.floor(value / 1000);
  if (kind === 6) return song.type === value % 10 && song.term === Math.floor(value / 10);
  return kind === 0;
}

/** Every eActionType a card's skills can run: their effects, and the effects and skills those name in their details (a branch's
 *  children, a mode's two skills, a ドレスカード's, an extra special appeal set's) */
function reachedActions(lib: Library, c: LibraryCard): Set<number> {
  const { skills, effects } = lib.cards;
  let bySeries = skillKeys.get(skills);
  if (!bySeries) {
    bySeries = new Map<string, string[]>();
    for (const k of Object.keys(skills)) {
      const series = k.split(":")[0];
      bySeries.set(series, [...(bySeries.get(series) ?? []), k]);
    }
    skillKeys.set(skills, bySeries);
  }
  const out = new Set<number>();
  const seen = new Set<string>();
  const skill = (key: string) => {
    if (seen.has(key) || !skills[key]) return;
    seen.add(key);
    for (const id of skills[key].effects) effect(String(id));
  };
  const effect = (id: string) => {
    if (seen.has(id) || !effects[id]) return;
    seen.add(id);
    const e = effects[id];
    out.add(e.a);
    for (const n of [...Object.values(e.d).flat(), ...Object.values(e.p ?? {}).flat()]) {
      effect(String(n));
      for (const k of bySeries.get(String(n)) ?? []) skill(k);
      // an extra special appeal set's own skills (AddSpecialAppealTokenSkill)
      for (const r of lib.cards.appealTokens[String(n)] ?? []) for (const k of bySeries.get(String(r.skill)) ?? []) skill(k);
    }
  };
  for (const key of [c.sa, c.skill, c.ability]) if (key) skill(key);
  return out;
}
/** each library's skill keys by their series */
const skillKeys = new WeakMap<object, Map<string, string[]>>();

/**
 * A Live Grand Prix takes only the cards the game had when it ran (#686, the user's pick 2026-12-27; docs/grand-prix.md): out on a
 * banner by its start (`since`), and running no effect its client lacked (rules.ts `lacks`). The deck's and the lent card's that aren't.
 */
export function notOutYet(lib: Library, deck: Deck, support: number, from: string): LibraryCard[] {
  const byId = new Map(lib.cards.cards.map((c) => [c.id, c]));
  const ids = [...new Set([...deck.slots.flatMap((s) => s.slice(1)), support])];
  return ids.map((id) => byId.get(id)).filter((c): c is LibraryCard => !!c && !outBy(lib, c, from));
}
/** whether the game had `c` by `from` (notOutYet's test for one card) */
export function outBy(lib: Library, c: LibraryCard, from: string): boolean {
  if (c.since && c.since > from) return false;
  const lacks = RULES[rulesAt(from)].lacks;
  return ![...reachedActions(lib, c)].some((a) => lacks.includes(a));
}

/** DR is rarity 8 */
export const DR = 8;
/** A Live Grand Prix takes no DR card, the lent one neither (grandprix_description_dr_card_disable) */
export function hasDrCard(lib: Library, deck: Deck, support = 0): boolean {
  const byId = new Map(lib.cards.cards.map((c) => [c.id, c]));
  return [...deck.slots.flatMap((s) => s.slice(1)), support].some((id) => byId.get(id)?.rarity === DR);
}

/**
 * `support`: the card a friend lends, any one at all, in the deck beside your own (its id; 0 none). A Live Grand Prix's stage is
 * scored as the client of its time scored (rules.ts, docs/grand-prix.md): by `from`, the Grand Prix's start, or its group's.
 */
export function buildSet(
  lib: Library, song: Song, stage: StageRef, chart: StageSet["chart"], deck: Deck, group?: StageGroup, support = 0, from = group?.grandPrix?.times[0],
): StageSet {
  const wrong = deck.term === song.term ? deckProblem(lib, deck) : `a ${deck.term} deck can't play a ${song.term} song`;
  if (wrong) throw new Error(wrong);
  const { cards, sections } = lib;
  const byId = new Map(cards.cards.map((c) => [c.id, c]));
  const places = cards.places[deck.term].filter((p) => p[1] !== CLOSED);
  const live = sections.lives[stage.live];
  const order = (c: number) => places.findIndex((p) => p[1] === c);
  const lent = byId.get(support);
  const slots = [...deck.slots].sort((a, b) => order(a[0]) - order(b[0]));
  return {
    music: song,
    stage: { id: stage.id, name: stage.name, place: live.place, bg: live.bg, mental: live.mental, voltage: live.voltage, collectCooldown: live.collectCooldown, scores: stage.scores },
    sections: stage.sections.map((i) => sections.sections[i]),
    chart, ace: deck.ace || undefined,
    deck: [...places.map(([slot, chara]) => {
      const [, main = 0, ...sides] = slots.find((s) => s[0] === chara) ?? [chara, 0, 0, 0];
      const filled = sides.map((id, i) => [byId.get(id), i + 1] as const).filter(([c]) => c !== undefined);
      return { slot, chara, main: byId.get(main) ?? null, sides: filled.map(([c]) => c!), sideAt: filled.map(([, at]) => at) };
      // (a copy: it can be a card the deck has too)
    }), ...(lent ? [{ slot: FRIEND, chara: FRIEND, main: null, sides: [{ ...lent }] }] : [])],
    units: cards.units, missions: cards.missions,
    // in the members' places, and only the members the generation has (AddSpecialAppealTokenSkill 0x43835E4)
    appealTokens: Object.fromEntries(Object.entries(cards.appealTokens).map(([id, rows]) => [
      id, rows.filter((r) => order(r.chara) >= 0).sort((a, b) => order(a.chara) - order(b.chara)),
    ])),
    stageSkills: live.stageSkills,
    gradeSkills: group?.skills?.flatMap((id) => sections.gradeSkills[id]?.effects ?? []),
    skills: cards.skills, effects: cards.effects,
    voltageLevels: cards.voltageLevels, voltageRanks: cards.voltageRanks, scoreCaps: cards.scoreCaps,
    rules: from ? rulesAt(from) : undefined,
  };
}

import type { Rules } from "./rules.ts";
/** What scripts/build_stage_data.py writes: masterdata rows under the game's own names, and the song's chart */

/** an effect's details: the game's detail name -> [target mood, value, the last digit of the detail row's id, which is the effect's and that] */
export type Details = Record<string, [number, number, number?]>;
export interface EffectData {
  /** GameDefine.eActionType */
  a: number;
  d: Details;
  /** details that name a list of numbers (CardSkillEffectDetailParams) */
  p?: Record<string, number[]>;
}
export interface SkillData {
  name: string;
  cost: number;
  icon: number;
  /** CardSkillSeries.SkillMainEffect: what card searches and triggers match */
  main: number;
  ex: number | null;
  /** CardSkills.ApperanceType: which effect plays as it's used */
  look: number;
  text: string;
  effects: number[];
}
export interface CardDef {
  id: number;
  series: number;
  name: string;
  chara: number;
  /** 0 for a token card */
  rarity: number;
  mood: number;
  style: number;
  bp: number;
  smile: number;
  pure: number;
  cool: number;
  mental: number;
  /** keys into `skills`: スペシャルアピール, スキル, 特性 */
  sa?: string | null;
  skill?: string | null;
  ability?: string | null;
  tokenSeries?: number[];
  /** when it first came out on a gacha banner, masterdata's UTC "YYYY-MM-DD hh:mm:ss"; none for cards never on one */
  since?: string;
  /** its dancer's model, `<chara>_<spine>`; 0: none */
  spine?: number;
  /** the levels its スペシャルアピール and スキル are at */
  levels?: [number, number];
  /** the card whose full art stands for it, where it isn't its own (its series' twice-trained one: GetCardImageFullAddressExists) */
  full?: number;
  /** its CardCoordinates row for the result (x, y in millionths of the art, the zoom in ten-thousandths of a percent); none: 0, 0, 0 */
  focus?: [number, number, number];
}
/** IngameMissionSkillDetails: one of a card's own missions */
export interface MissionRow {
  rare: boolean;
  /** 1 hearts collected, 2 an effect, 3 a member's skills, 4 mental down, 5 voltage at 0 */
  type: number;
  param1: number;
  param2: number;
  addParam: number;
  baseScore: number;
  addScore: number;
  weight: number;
  text: string;
}
/** SpecialappealTokenCardSets, in the order of the members' places */
export interface AppealToken {
  id: number;
  card: number;
  chara: number;
  skill: number;
  mood: number;
  style: number;
}
export interface StageSet {
  music: {
    id: number; title: string; term: number; center: number; singers: number[]; type: number; beatPoint: number;
    apIncrement: number; songTime: number; playTime: number; fever: number; maxAp: number; sound: number; jacket?: number;
    /** the song's timeline in seconds: the live ends with it, or with the chart if that's first */
    timeline: number;
    /** when it was out at the earliest (UTC): Musics.StartTime or its term's start (Generations.StartTime), whichever is later;
     *  the dump dates a song no closer than its term */
    since?: string;
  };
  stage: {
    id: number; name: string; place: string; bg: number; mental: number; voltage: number;
    collectCooldown: number; scores: number[];
  };
  sections: { text: string; icon: number; effects: { a: number; d: Record<string, [number, number]> }[] }[];
  /** [song time in ms, GameDefine.eMusicScoreKey, value, heart ratio x 10000] */
  chart: [number, number, number, number][];
  /** the deck's エースカード, the first card drawn */
  ace?: number;
  /** `sideAt`: which side place each of `sides` is in, 1 or 2, when the deck leaves the first one empty (the play report shows them so) */
  deck: { slot: number; chara: number; main: CardDef | null; sides: CardDef[]; sideAt?: number[] }[];
  /** the units' members (UnitCharacters), for what names a unit */
  units?: Record<string, number[]>;
  missions?: Record<string, MissionRow[]>;
  appealTokens?: Record<string, AppealToken[]>;
  /** the stage's own skills: when, and what */
  stageSkills?: { when: { a: number; d: Record<string, number> }; effect: { a: number; d: Record<string, number> } }[];
  /** the grade's added skills: section effects that last the whole live */
  gradeSkills?: { a: number; d: Record<string, [number, number]> }[];
  skills: Record<string, SkillData>;
  effects: Record<string, EffectData>;
  voltageLevels: [number, number][];
  voltageRanks: [number, number, number, number][];
  scoreCaps: [number, number, number, number][];
  /** an older client's scoring, for a Live Grand Prix of its time (rules.ts); none is 5.1.0's */
  rules?: Rules;
}
/** whose place the card borrowed from a friend has: nobody's (DeckCardData.CreateDeckCardDataArray 0x42E8A78) */
export const FRIEND = 9999;
/** the song's center's main card in the deck (QuestLiveController's center; the result's _centerCharacterCard), if she's in it */
export const centerCard = (set: Pick<StageSet, "deck" | "music">): CardDef | null => set.deck.find((d) => d.chara === set.music.center)?.main ?? null;
/** what the account brought to a live: ログ get_live_info's character_bonus */
export interface LiveBonus {
  /** love_correction_value, in 1/10000 */
  love: number;
  /** each member's fan level, for the skills that go by it */
  fanLevels?: Record<number, number>;
}

/**
 * Which gauge a card's frame has room for (eCardFrame; CardSkill.GetCardFrame 0x42EA760, CardSkillEffect.GetCardFrame 0x42EB5D8):
 * by its 特性's first effect of a kind, and whether that one is limited.
 */
export function cardFrame(set: Pick<StageSet, "skills" | "effects">, c: CardDef): number {
  for (const id of c.ability ? set.skills[c.ability].effects : []) {
    const e = set.effects[id];
    const n = (k: string) => e.d[k]?.[1] ?? 0;
    if (e.a === 903) return Number(n("HAND_INDUCE_LIMIT_NUM") > 0);
    if (e.a === 905) return Number(n("USE_INDUCE_LIMIT_NUM") > 0);
    if (e.a === 906) return 2 + Number(n("USE_COUNT_INDUCE_LIMIT_NUM") > 0);
    if (e.a === 908) {
      const limited = n("EFFECT_INDUCE_LIMIT_NUM") > 0;
      return limited ? (n("EFFECT_INDUCE_REQUIRE_NUM") > 1 ? 3 : 1) : 2;
    }
  }
  return 0;
}

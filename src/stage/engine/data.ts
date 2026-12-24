/** What scripts/build_stage_data.py writes: masterdata rows under the game's own names, and the song's chart */

/** an effect's details: the game's detail name -> [target mood, value, the detail row's id] */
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
  text: string;
  effects: number[];
}
export interface CardDef {
  id: number;
  series: number;
  name: string;
  chara: number;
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
}
export interface StageSet {
  music: {
    id: number; title: string; term: number; center: number; singers: number[]; type: number; beatPoint: number;
    apIncrement: number; songTime: number; playTime: number; fever: number; maxAp: number; sound: number;
    /** the song's timeline in seconds: the live ends with it, or with the chart if that's first */
    timeline: number;
  };
  stage: {
    id: number; name: string; place: string; bg: number; mental: number; voltage: number; stageSkills: string;
    collectCooldown: number; scores: number[];
  };
  sections: { text: string; icon: number; effects: { a: number; d: Record<string, [number, number]> }[] }[];
  /** [song time in ms, GameDefine.eMusicScoreKey, value, heart ratio x 10000] */
  chart: [number, number, number, number][];
  /** the deck's エースカード, the first card drawn */
  ace?: number;
  deck: { slot: number; chara: number; main: CardDef | null; sides: CardDef[] }[];
  skills: Record<string, SkillData>;
  effects: Record<string, EffectData>;
  voltageLevels: [number, number][];
  voltageRanks: [number, number, number, number][];
  scoreCaps: [number, number, number, number][];
}
/** what the account brought to a live: ログ get_live_info's character_bonus */
export interface LiveBonus {
  /** love_correction_value, in 1/10000 */
  love: number;
}

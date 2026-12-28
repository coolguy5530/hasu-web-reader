/**
 * How older clients scored LOVE, for a Live Grand Prix played by the rules of its time (docs/grand-prix.md, "Scoring by client
 * version"). Each was read in that build's own code (APKPure's Android builds, dumped under .inspect-tmp/idol-stage/ver/); only the
 * scoring differs here, the rest of the live is 5.1.0's. A set with no rules is 5.1.0's.
 */
export type Rules = "2.4.30" | "2.4.40" | "4.3.0" | "4.7.0" | "4.10.2" | "4.11.1" | "4.12.0";

export interface RuleSet {
  /** CalculateScore in floats, cast to an int (`fcvtps w`): every collection stops at 2^31 - 1 (2.4.30, 0x22B3B04) */
  floatScore: boolean;
  /** GetAddScoreMax's heart term alone, `ceil(m × (2^31 - 1) / 10000)` (2.4.40 0x22B6078 … 4.2.0) */
  heartCapOnly: boolean;
  /** StageVoltageLevelThresholds / Settings: levels past 10, the level's heart-rank range and its share of the cap (from 4.3.0) */
  voltageTables: boolean;
  /** how many bands the Love Attract term of the cap has (1: at most 100, 2: 200, 4: 400, 6: 1600) */
  attractBands: number;
  /** the heart limit's BuffValue maximum (QuestLiveHeartController.Initialize) */
  heartLimitMax: number;
  /** BuffValue holds floats (until 4.10.0); the score's Love Attract is read as one */
  floatBuffs: boolean;
  /** the GameDefine.eActionType values 5.1.0 has and this client doesn't: a card using one wasn't in the game yet (#686) */
  lacks: number[];
}

/** The GameDefine.eActionType values a client lacked, from its own enum: 2.4.30 and 2.4.40 have up to 42, 4.3.0 and 4.7.0 up to 48,
 *  all three without 908 (CardMoveInduce); 4.10.2 up to 56, 4.11.1 up to 57, 4.12.0 all of 5.1.0's */
const UP_TO = (n: number) => [...Array.from({ length: 58 - n }, (_, i) => n + 1 + i), ...(n < 56 ? [908] : [])];
const FLOAT = { floatScore: false, heartCapOnly: false, voltageTables: true, floatBuffs: true };
const DOUBLE = { ...FLOAT, floatBuffs: false, attractBands: 6, heartLimitMax: 10000000 };

export const RULES: Record<Rules, RuleSet> = {
  "2.4.30": { ...FLOAT, floatScore: true, voltageTables: false, attractBands: 0, heartLimitMax: 999, lacks: UP_TO(42) },
  "2.4.40": { ...FLOAT, heartCapOnly: true, voltageTables: false, attractBands: 0, heartLimitMax: 9999, lacks: UP_TO(42) },
  "4.3.0": { ...FLOAT, attractBands: 1, heartLimitMax: 9999, lacks: UP_TO(48) },
  "4.7.0": { ...FLOAT, attractBands: 2, heartLimitMax: 100000, lacks: UP_TO(48) },
  "4.10.2": { ...DOUBLE, attractBands: 4, heartLimitMax: 200000, lacks: UP_TO(56) },
  "4.11.1": { ...DOUBLE, lacks: UP_TO(57) },
  "4.12.0": { ...DOUBLE, lacks: [] },
};

/** 5.1.0's, for a set with no rules */
export const LATEST: RuleSet = RULES["4.12.0"];
/** a client that scored as 5.1.0 does (the banner names the others) */
export const scoresAsLatest = (r: Rules) => RULES[r].attractBands === LATEST.attractBands && RULES[r].heartLimitMax === LATEST.heartLimitMax && !RULES[r].floatBuffs;

/**
 * When each build came out, UTC: 2.4.40's date is the user's notes' (2026-12-27; APKPure has it 2025-02-14), the others APKPure's
 * first upload, which can trail a release by days (docs/data-not-from-the-dump.md)
 */
const SINCE: [string, Rules][] = [
  ["2025-02-05", "2.4.40"],
  ["2025-07-18", "4.3.0"],
  ["2025-09-30", "4.7.0"],
  ["2026-03-05", "4.10.2"],
  ["2026-03-10", "4.11.1"],
  ["2026-04-02", "4.12.0"],
];

/** the client a Grand Prix starting at `start` (masterdata's "YYYY-MM-DD hh:mm:ss", UTC) was played on */
export function rulesAt(start: string): Rules {
  let rules: Rules = "2.4.30";
  for (const [from, r] of SINCE) if (start >= from) rules = r;
  return rules;
}

/** GameDefine.VoltageThresholds (2.4.30 … 4.2.0): the points for levels 1–10, before the masterdata table */
export const VOLTAGE_THRESHOLDS: [number, number][] = [1, 31, 61, 101, 151, 211, 281, 361, 451, 601].map((p, i) => [i + 1, p]);

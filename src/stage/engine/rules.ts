/**
 * How older clients scored LOVE, for a Live Grand Prix played by the rules of its time (docs/grand-prix.md, "Scoring by client
 * version"). Each was read in that build's own code (APKPure's Android builds, dumped under .inspect-tmp/idol-stage/ver/); only the
 * scoring differs here, the rest of the live is 5.1.0's. A set with no rules is 5.1.0's.
 */
export type Rules = "2.4.30" | "2.4.40" | "4.3.0" | "4.7.0" | "4.10.2" | "4.11.1";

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
}

export const RULES: Record<Rules, RuleSet> = {
  "2.4.30": { floatScore: true, heartCapOnly: false, voltageTables: false, attractBands: 0, heartLimitMax: 999, floatBuffs: true },
  "2.4.40": { floatScore: false, heartCapOnly: true, voltageTables: false, attractBands: 0, heartLimitMax: 9999, floatBuffs: true },
  "4.3.0": { floatScore: false, heartCapOnly: false, voltageTables: true, attractBands: 1, heartLimitMax: 9999, floatBuffs: true },
  "4.7.0": { floatScore: false, heartCapOnly: false, voltageTables: true, attractBands: 2, heartLimitMax: 100000, floatBuffs: true },
  "4.10.2": { floatScore: false, heartCapOnly: false, voltageTables: true, attractBands: 4, heartLimitMax: 200000, floatBuffs: false },
  "4.11.1": { floatScore: false, heartCapOnly: false, voltageTables: true, attractBands: 6, heartLimitMax: 10000000, floatBuffs: false },
};

/** 5.1.0's, for a set with no rules */
export const LATEST: RuleSet = RULES["4.11.1"];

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
];

/** the client a Grand Prix starting at `start` (masterdata's "YYYY-MM-DD hh:mm:ss", UTC) was played on */
export function rulesAt(start: string): Rules {
  let rules: Rules = "2.4.30";
  for (const [from, r] of SINCE) if (start >= from) rules = r;
  return rules;
}

/** GameDefine.VoltageThresholds (2.4.30 … 4.2.0): the points for levels 1–10, before the masterdata table */
export const VOLTAGE_THRESHOLDS: [number, number][] = [1, 31, 61, 101, 151, 211, 281, 361, 451, 601].map((p, i) => [i + 1, p]);

/**
 * A Live Grand Prix run's Grand Prix Pt. (docs/grand-prix.md, R1–R4, approved by the user 2026-12-27): the bonus rows the game's server
 * sent with a result (GrandPrixPointBonus: TargetType, TargetDetail, TargetNum, BonusValue in ten-thousandths) and the Pt. they make.
 * No DOM: the Grand Prix service runs it on its replayed runs too. Whole numbers throughout, so the page and the service agree.
 */

/** GrandPrixPointBonusType */
export const BonusType = { LimitBreak: 1, SeasonFanLevel: 2, ClearStatus: 3, SingerCount: 4, PlayCount: 5 } as const;
export const BONUS_TYPES = [1, 2, 3, 4, 5] as const;
export interface PointBonus { type: number; detail: number; num: number; value: number }

/** The bonus ladders a Grand Prix gives (grandprix.json): by rarity then limit break, by member then fan level */
export interface GrandPrixBonuses { limitBreak: Record<string, Record<string, number>>; fanLevel: Record<string, Record<string, number>> }

/** what the site plays everything at (the user, 2026-12-27): every card limit broken four times, every member at fan level 10 */
export const LIMIT_BREAK = 4;
export const FAN_LEVEL = 10;
const ONE = 10000n;

/**
 * The rows of a run. LimitBreak: one for each main card whose member sings the song (card_detail_bonus_limit_break_lv_description);
 * SeasonFanLevel: one for each member of the deck (card_detail_bonus_season_fan_lv_description); ClearStatus: the stage's value for the
 * targets reached (ScoreBonusValue0-3). SingerCount and PlayCount have none: their values were the game server's (R4).
 */
export function bonusRows(gp: GrandPrixBonuses, deck: { chara: number; main: { rarity: number } | null }[], singers: number[], clear: number[], stars: number): PointBonus[] {
  const rows: PointBonus[] = [];
  for (const d of deck) {
    const v = d.main && singers.includes(d.chara) ? gp.limitBreak[d.main.rarity]?.[LIMIT_BREAK] : undefined;
    if (v !== undefined) rows.push({ type: BonusType.LimitBreak, detail: d.main!.rarity, num: LIMIT_BREAK, value: v });
  }
  for (const d of deck) {
    const v = gp.fanLevel[d.chara]?.[FAN_LEVEL];
    if (v !== undefined) rows.push({ type: BonusType.SeasonFanLevel, detail: d.chara, num: FAN_LEVEL, value: v });
  }
  rows.push({ type: BonusType.ClearStatus, detail: 0, num: stars, value: clear[Math.min(stars, clear.length - 1)] });
  return rows;
}

/** A kind's multiplier in ten-thousandths: its rows add (GrandPrixPointLoveBonus.Initialize 0x42C4834: 1 + Σ(value − 1)), none is ×1 */
export function multiplier(rows: PointBonus[], type: number): bigint {
  const mine = rows.filter((r) => r.type === type);
  return mine.length ? ONE + mine.reduce((s, r) => s + BigInt(r.value) - ONE, 0n) : ONE;
}

/** What a bonus row's label shows: the kind's TargetNums added (all but ClearStatus, whose stars show instead) */
export const rowCount = (rows: PointBonus[], type: number) => rows.filter((r) => r.type === type).reduce((s, r) => s + r.num, 0);

/** R1: ⌊LOVE × every kind's multiplier⌋, the kinds multiplied together */
export function grandPrixPoints(love: bigint, rows: PointBonus[]): bigint {
  let n = love;
  let d = 1n;
  for (const t of BONUS_TYPES) {
    n *= multiplier(rows, t);
    d *= ONE;
  }
  return n / d;
}

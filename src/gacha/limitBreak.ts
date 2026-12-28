/**
 * Limit breaks (解放), as the game's Training scene works them (TrainingCardDetailPanel's 解放 button, TPopupTrainingLimitBreak;
 * docs/card-viewer.md "Limit breaks"): a card's breaks each cost its own 解放Pt. (cardlimitbreakmaterials: LimitBreakTimes 1…4,
 * CostNum; R 25 each, SR 50, BR 75, UR / LR / mUR 100, DR 200), paid from the 解放Pt. the card holds (copies and the petal coin
 * exchange add them); the popup picks how many steps to take (OnClickStepButton: one more, up to the last break;
 * OnClickBackButton: one less, down to the first ahead; Rewind and Forward to either end) and adds up their costs
 * (CreateTmpRequireItemList), and 解放 goes through only when the held Pt. cover it (DrawParameters: else the
 * 「素材が不足しています」 balloon and the button's off sprite). Each break raises the card's skill level cap by one, from
 * DefaultSkillLevelMax 10 to MaximumSkillLevelMax 14 (DrawParameters writes limitBreakLevelTmp + 10 as the "after").
 */

/** the skill level cap before any limit break (TPopupTrainingLimitBreak.DefaultSkillLevelMax) */
export const SKILL_LEVEL_BASE = 10;

/** 解放Pt. the card's first `level` breaks cost (spent: what the petal coin exchange's room leaves out) */
export function spentOn(costs: number[] | undefined, level: number): number {
  return (costs ?? []).slice(0, Math.max(0, level)).reduce((a, b) => a + b, 0);
}

/** 解放Pt. to go from `from` breaks to `to` (the steps' costs added up) */
export function needFor(costs: number[] | undefined, from: number, to: number): number {
  return (costs ?? []).slice(Math.max(0, from), Math.max(0, to)).reduce((a, b) => a + b, 0);
}

/** the card's last break (its cardlimitbreakmaterials rows: 4 for every card in 5.1.0) */
export const lastBreak = (costs: number[] | undefined) => costs?.length ?? 0;

import type { Live } from "./live.ts";
import type { CardModel } from "./cards.ts";
import type { StageSet } from "./data.ts";
import { Board, SectionAction } from "./actions.ts";
import { Buff, BuffGroup, BuffType } from "./buffs.ts";
import { f } from "./num.ts";

/**
 * QuestLiveSectionModel (SectionActivate 0x435BFEC, SectionDeactivate 0x435C458) and its effects, the ones ported so far;
 * QuestLiveSectionSkillEffectBase.NumToValue (0x435DC8C) divides by 10000.
 */
export interface Section {
  begin(): void;
  end(): void;
  newCard(c: CardModel): void;
}
interface Part {
  begin(): void;
  end?(): void;
}

export function createSection(live: Live, data: StageSet["sections"][number]): Section {
  const parts = data.effects.map((e) => part(live, e));
  return {
    begin() {
      for (const p of parts) p.begin();
      live.on.checkReloads.next();
      if (data.effects.some((e) => e.a === SectionAction.Reshuffle)) live.on.clearSearch.next();
    },
    end() {
      for (const p of parts) p.end?.();
    },
    newCard() {},
  };
}

/**
 * GetEffectValue (0x435DCF0) for a detail the data leaves out: each class's get_DefaultDetailParams, else 0. 34 of the
 * game's sections rely on them.
 */
const DEFAULTS: Record<string, number> = {
  CHANGE_VOLTAGE_LEVEL_CALC_TYPE: 1, CHANGE_VOLTAGE_LEVEL_NUM: 10000, // 0x437A454
  CHANGE_MENTAL_VALUE_CALC_TYPE: 1, CHANGE_MENTAL_VALUE_NUM: 500000, // 0x4377C54
  CHANGE_MENTAL_DECREASE_SPEED_CALC_TYPE: 1, CHANGE_MENTAL_DECREASE_SPEED_NUM: -200, // 0x43776D0
  CHANGE_VOLTAGE_INCREASE_SPEED_CALC_TYPE: 1, CHANGE_VOLTAGE_INCREASE_SPEED_NUM: -100, // 0x4379ED0
};
/** a calculation the game doesn't know does nothing */
const NOTHING: Part = { begin() {} };

function part(live: Live, e: StageSet["sections"][number]["effects"][number]): Part {
  const n = (k: string) => e.d[k]?.[1] ?? DEFAULTS[k] ?? 0;
  const value = (k: string) => f(f(n(k)) / 10000);
  const G = BuffGroup.Section;
  switch (e.a) {
    // QuestLiveChangeVoltageLevelSection 0x437A640
    case SectionAction.ChangeVoltageLevel: {
      const calc = n("CHANGE_VOLTAGE_LEVEL_CALC_TYPE");
      if (calc !== 1 && calc !== 2) return NOTHING;
      const b = new Buff(calc === 1 ? BuffType.Add : BuffType.Multiply, value("CHANGE_VOLTAGE_LEVEL_NUM"), G);
      return { begin: () => live.voltage.levelValue.add(b), end: () => live.voltage.levelValue.remove(b) };
    }
    // QuestLiveChangeMentalValueSection 0x4377E44
    case SectionAction.ChangeMentalValue: {
      const calc = n("CHANGE_MENTAL_VALUE_CALC_TYPE");
      if (calc !== 1 && calc !== 2) return NOTHING;
      const on = calc === 1 ? live.on.sectionMentalAdd : live.on.sectionMentalMultiply;
      return { begin: () => on.next(value("CHANGE_MENTAL_VALUE_NUM")) };
    }
    // QuestLiveChangeMentalDecreaseSpeedSection 0x43778BC: an add is in milliseconds, not divided
    case SectionAction.ChangeMentalDecreaseSpeed:
      return speed(live.mental, n("CHANGE_MENTAL_DECREASE_SPEED_CALC_TYPE"), n("CHANGE_MENTAL_DECREASE_SPEED_NUM"), value("CHANGE_MENTAL_DECREASE_SPEED_NUM"));
    // QuestLiveChangeVoltageIncreaseSpeedSection 0x437A0BC
    case SectionAction.ChangeVoltageIncreaseSpeed:
      return speed(live.voltage, n("CHANGE_VOLTAGE_INCREASE_SPEED_CALC_TYPE"), n("CHANGE_VOLTAGE_INCREASE_SPEED_NUM"), value("CHANGE_VOLTAGE_INCREASE_SPEED_NUM"));
    // QuestLiveReshuffleSection 0x437B640
    case SectionAction.Reshuffle:
      return {
        begin: () => live.on.reshuffle.next({
          to: n("RESHUFFLE_STASH_TYPE") !== 1 ? Board.Graveyard : Board.Deck,
          reload: n("RESHUFFLE_RECOVERY_TYPE") === 1, keepReloads: true, by: null,
        }),
      };
    default:
      throw new Error(`section effect ${e.a} isn't ported yet, so this stage can't be played`);
  }
}

function speed(gauge: Live["mental"] | Live["voltage"], calc: number, ms: number, times: number): Part {
  if (calc !== 1 && calc !== 2) return NOTHING;
  const b = calc === 1 ? new Buff(BuffType.Add, ms, BuffGroup.Section) : new Buff(BuffType.Multiply, times, BuffGroup.Section);
  return {
    begin: () => gauge.changeSpeed(() => gauge.speed.add(b)),
    end: () => gauge.changeSpeed(() => gauge.speed.remove(b)),
  };
}

import type { Live } from "./live.ts";
import type { CardModel } from "./cards.ts";
import type { StageSet } from "./data.ts";
import { Board, SectionAction } from "./actions.ts";
import { Buff, BuffGroup, BuffType } from "./buffs.ts";
import { f, toInt } from "./num.ts";

/**
 * QuestLiveSectionModel (SectionActivate 0x435BFEC, SectionDeactivate 0x435C458, OnNewDeckCardModel 0x435C620) and its effects;
 * QuestLiveSectionSkillEffectBase.NumToValue (0x435DC8C) divides by 10000. A grade's added skills are the same effects in
 * their own buff group (get_BuffGroup).
 */
export interface Section {
  begin(): void;
  end(): void;
  newCard(c: CardModel): void;
}
interface Part {
  begin(): void;
  end?(): void;
  newCard?(c: CardModel): void;
}

export function createSection(live: Live, data: StageSet["sections"][number], isSection = true): Section {
  const parts = data.effects.map((e) => part(live, e, isSection));
  const shows = data.effects.map((e) => look(e));
  return {
    begin() {
      parts.forEach((p, i) => {
        p.begin();
        // (OnStartSectionEffect: a grade's own skills show nothing)
        if (isSection && shows[i] !== null) live.on.sectionEffect.next({ action: data.effects[i].a, look: shows[i]! });
      });
      live.on.checkReloads.next();
      if (data.effects.some((e) => e.a === SectionAction.Reshuffle)) live.on.clearSearch.next();
    },
    end() {
      parts.forEach((p, i) => {
        p.end?.();
        if (isSection) live.on.sectionEffectEnd.next(data.effects[i].a);
      });
    },
    newCard(c) {
      for (const p of parts) p.newCard?.(c);
    },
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
  CHANGE_VOLTAGE_VALUE_CALC_TYPE: 1, CHANGE_VOLTAGE_VALUE_NUM: 100000,
  CHANGE_BEAT_POINT_CALC_TYPE: 1, CHANGE_BEAT_POINT_NUM: 100000,
  CHANGE_ADD_HEART_COUNT_CALC_TYPE: 1, CHANGE_ADD_HEART_COUNT_NUM: 100000,
  CHANGE_SKILL_VALUE_CALC_TYPE: 1, CHANGE_SKILL_VALUE_NUM: 50000,
  CHANGE_SKILL_INCREASE_SPEED_CALC_TYPE: 1, CHANGE_SKILL_INCREASE_SPEED_NUM: -1000,
  MULTIPLY_MOOD_VALUE_NUM: 20000, ADD_MOOD_VALUE_NUM: 50,
  CARD_SEARCH_TYPE: 1, CARD_SEARCH_ID: 1,
  CHANGE_SKILL_COST_CONDITION_TYPE: 1, CHANGE_SKILL_COST_CONDITION_VALUE: 4, CHANGE_SKILL_COST_CALC_TYPE: 1, CHANGE_SKILL_COST_NUM: -3,
  CHANGE_HAND_CARD_COUNT_CALC_TYPE: 1, CHANGE_HAND_CARD_COUNT_NUM: 2,
  CHANGE_MODE_TYPE: 1,
  COMPARE_LOVE_USAGE_TYPE: 1, COMPARE_LOVE_JUDGEMENT_VALUE: 1000,
};
/** Which of its pictures a section's effect shows: a raise or a fall for the voltage's and the gauges' speeds (each class's SkillActivate) */
function look(e: StageSet["sections"][number]["effects"][number]): number | null {
  const n = (k: string) => e.d[k]?.[1] ?? DEFAULTS[k] ?? 0;
  const two = (k: string, up: boolean, unit: number) => {
    const calc = n(`${k}_CALC_TYPE`);
    if (calc !== 1 && calc !== 2) return null;
    const v = calc === 1 ? n(`${k}_NUM`) / unit : n(`${k}_NUM`) / 10000 - 1;
    return up ? Number(v > 0) : Number(v <= 0);
  };
  switch (e.a) {
    case SectionAction.ChangeVoltageLevel: return two("CHANGE_VOLTAGE_LEVEL", false, 10000);
    case SectionAction.ChangeMentalDecreaseSpeed: return two("CHANGE_MENTAL_DECREASE_SPEED", false, 1);
    case SectionAction.ChangeVoltageIncreaseSpeed: return two("CHANGE_VOLTAGE_INCREASE_SPEED", true, 1);
    case SectionAction.ChangeSkillIncreaseSpeed: return two("CHANGE_SKILL_INCREASE_SPEED", true, 1);
    default: return 0;
  }
}

/** a calculation the game doesn't know does nothing */
const NOTHING: Part = { begin() {} };

function part(live: Live, e: StageSet["sections"][number]["effects"][number], isSection: boolean): Part {
  const n = (k: string) => e.d[k]?.[1] ?? DEFAULTS[k] ?? 0;
  const value = (k: string) => f(f(n(k)) / 10000);
  const G = isSection ? BuffGroup.Section : BuffGroup.Grade;
  /** an add or a multiply, or null for a calculation it doesn't know */
  const buff = (k: string, v = value(`${k}_NUM`)) => {
    const calc = n(`${k}_CALC_TYPE`);
    return calc === 1 || calc === 2 ? new Buff(calc === 1 ? BuffType.Add : BuffType.Multiply, v, G) : null;
  };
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
      return speed(live.mental, n("CHANGE_MENTAL_DECREASE_SPEED_CALC_TYPE"), n("CHANGE_MENTAL_DECREASE_SPEED_NUM"), value("CHANGE_MENTAL_DECREASE_SPEED_NUM"), G);
    // QuestLiveChangeVoltageIncreaseSpeedSection 0x437A0BC
    case SectionAction.ChangeVoltageIncreaseSpeed:
      return speed(live.voltage, n("CHANGE_VOLTAGE_INCREASE_SPEED_CALC_TYPE"), n("CHANGE_VOLTAGE_INCREASE_SPEED_NUM"), value("CHANGE_VOLTAGE_INCREASE_SPEED_NUM"), G);
    // QuestLiveReshuffleSection 0x437B640
    case SectionAction.Reshuffle:
      return {
        begin: () => live.on.reshuffle.next({
          to: n("RESHUFFLE_STASH_TYPE") !== 1 ? Board.Graveyard : Board.Deck,
          reload: n("RESHUFFLE_RECOVERY_TYPE") === 1, keepReloads: true, by: null, skill: null,
        }),
      };
    // QuestLiveChangeVoltageValueSection 0x437AB80
    case SectionAction.ChangeVoltageValue: {
      const calc = n("CHANGE_VOLTAGE_VALUE_CALC_TYPE");
      if (calc !== 1 && calc !== 2) return NOTHING;
      const on = calc === 1 ? live.on.sectionVoltageAdd : live.on.sectionVoltageMultiply;
      return { begin: () => on.next(value("CHANGE_VOLTAGE_VALUE_NUM")) };
    }
    // QuestLiveChangeBeatPointSection 0x4376EC4, QuestLiveChangeAddHeartCountSection 0x4376994
    case SectionAction.ChangeBeatPoint:
    case SectionAction.ChangeAddHeartCount: {
      const points = e.a === SectionAction.ChangeBeatPoint;
      const b = buff(points ? "CHANGE_BEAT_POINT" : "CHANGE_ADD_HEART_COUNT");
      if (!b) return NOTHING;
      const list = points ? live.hearts.beatPointBuffs : live.hearts.skillHeartBuffs;
      return { begin: () => void list.add(b), end: () => list.remove(b) };
    }
    // QuestLiveChangeSkillValueSection 0x4379C10
    case SectionAction.ChangeSkillValue: {
      const calc = n("CHANGE_SKILL_VALUE_CALC_TYPE");
      if (calc === 1) return { begin: () => void live.ap.add(toInt(value("CHANGE_SKILL_VALUE_NUM"))) };
      return calc === 2 ? { begin: () => live.on.sectionApMultiply.next(value("CHANGE_SKILL_VALUE_NUM")) } : NOTHING;
    }
    // QuestLiveChangeSkillIncreaseSpeedSection 0x43795F0: the add is milliseconds; a multiply is in the skills' group
    case SectionAction.ChangeSkillIncreaseSpeed: {
      const calc = n("CHANGE_SKILL_INCREASE_SPEED_CALC_TYPE");
      if (calc !== 1 && calc !== 2) return NOTHING;
      const b =
        calc === 1 ? new Buff(BuffType.Add, n("CHANGE_SKILL_INCREASE_SPEED_NUM"), G)
        : new Buff(BuffType.Multiply, value("CHANGE_SKILL_INCREASE_SPEED_NUM"), BuffGroup.Skill);
      let on = false;
      return {
        begin: () => (on = live.ap.changeTime(b) !== 0),
        end: () => {
          if (on) live.ap.endChangeTime(b);
        },
      };
    }
    // QuestLiveMultiplyMoodValueSection 0x437B228, QuestLiveAddMoodValueSection 0x43760AC
    case SectionAction.MultiplyMoodValue:
    case SectionAction.AddMoodValue: {
      const b =
        e.a === SectionAction.MultiplyMoodValue ? new Buff(BuffType.Multiply, value("MULTIPLY_MOOD_VALUE_NUM"), G)
        : new Buff(BuffType.Add, n("ADD_MOOD_VALUE_NUM"), G);
      let on = false;
      return {
        begin: () => (on = live.changeMoodSection(b)),
        end: () => {
          if (on) live.moodValue.remove(b);
        },
      };
    }
    // QuestLiveCardSearchSection 0x437646C; a grade's is asked before a section's
    case SectionAction.CardSearch: {
      const s = { type: n("CARD_SEARCH_TYPE"), id: n("CARD_SEARCH_ID") };
      const list = live.deck.searches[isSection ? 1 : 0];
      return {
        begin: () => void list.push(s),
        end: () => {
          const i = list.indexOf(s);
          if (i >= 0) list.splice(i, 1);
        },
      };
    }
    // QuestLiveChangeSkillCostSection 0x4378708
    case SectionAction.ChangeSkillCost: {
      const kind = n("CHANGE_SKILL_COST_CONDITION_TYPE");
      const v = n("CHANGE_SKILL_COST_CONDITION_VALUE");
      const calc = n("CHANGE_SKILL_COST_CALC_TYPE");
      const fits = (c: CardModel, cost = c.cost, main = c.main) =>
        kind === 1 ? v <= cost : kind === 2 ? v >= cost : kind === 3 ? main === v : kind === 4 && c.def.chara === v;
      let undo: (() => void)[] = [];
      const make = () => (calc === 1 ? new Buff(BuffType.Add, n("CHANGE_SKILL_COST_NUM"), G) : calc === 2 ? new Buff(BuffType.Multiply, value("CHANGE_SKILL_COST_NUM"), G) : null);
      const put = (c: CardModel) => {
        const b = make();
        if (!b) return;
        c.addCost(b);
        undo.push(() => c.removeCost(b));
      };
      return {
        begin() {
          undo = [];
          costTargets(live, (c) => fits(c), put);
          for (const a of live.appeals) {
            const b = make();
            if (!b || !fits(a.card, a.skill.cost, a.skill.data.main)) continue;
            a.addCost(b);
            undo.push(() => a.removeCost(b));
          }
        },
        end() {
          for (const u of undo.splice(0)) u();
        },
        newCard(c) {
          if (fits(c)) put(c);
        },
      };
    }
    // QuestLiveChangeHandCardCountSection 0x43773C4
    case SectionAction.ChangeHandCardCount: {
      let by = 0;
      return {
        begin() {
          if (n("CHANGE_HAND_CARD_COUNT_CALC_TYPE") !== 1) return;
          const p = { n: n("CHANGE_HAND_CARD_COUNT_NUM"), amount: 0 };
          live.on.handAdd.next(p);
          by = toInt(p.amount);
        },
        end() {
          if (by !== 0) live.on.handAddEnd.next(-by);
        },
      };
    }
    // QuestLiveChangeModeSection 0x4378240: every mode when it names none
    case SectionAction.ChangeMode:
      return {
        begin() {
          const id = n("CHANGE_MODE_ID");
          if (id) live.modes.change(id, n("CHANGE_MODE_TYPE"));
          else live.modes.changeAll(n("CHANGE_MODE_TYPE"));
        },
      };
    default:
      throw new Error(`section effect ${e.a} isn't ported yet, so this stage can't be played`);
  }
}

function speed(gauge: Live["mental"] | Live["voltage"], calc: number, ms: number, times: number, group: number): Part {
  if (calc !== 1 && calc !== 2) return NOTHING;
  const b = calc === 1 ? new Buff(BuffType.Add, ms, group) : new Buff(BuffType.Multiply, times, group);
  return {
    begin: () => gauge.changeSpeed(() => gauge.speed.add(b)),
    end: () => gauge.changeSpeed(() => gauge.speed.remove(b)),
  };
}

/**
 * The order the game changes costs in: every card but a 手札をすべて使用 one in the hand, whose cost is the whole hand's; then
 * those, once the others have changed (QuestLiveChangeSkillCostSection.SkillActivate and the two stage skills like it).
 */
export function costTargets(live: Live, fits: (c: CardModel) => boolean, put: (c: CardModel) => void): void {
  const whole = (c: CardModel) => !!c.skill?.usesAll && c.board === Board.Hand;
  for (const c of live.deck.all) if (!whole(c) && fits(c)) put(c);
  for (const c of live.deck.all.filter((x) => whole(x) && fits(x))) put(c);
}

import type { Live } from "./live.ts";
import type { CardModel } from "./cards.ts";
import { Action, Board, Lasts } from "./actions.ts";
import { Buff, BuffGroup, BuffType } from "./buffs.ts";
import { countDown, toFactor } from "./effect.ts";
import { Disposables } from "./events.ts";
import { ceilToInt, f, toInt } from "./num.ts";
import { costTargets } from "./sections.ts";

type Detail = (k: string) => number;
/** what each effect's get_DefaultDetailParams gives a detail the data leaves out; the rest are 0 */
const DEFAULTS: Record<string, number> = {
  ON_SKILL_ID_USE_TARGET_TYPE: 1, GET_HEART_CALC_TYPE: 1, GET_HEART_DISPLAY_TIME_TYPE: 1, LOVE_UP_BUFF_CALC_TYPE: 1,
  LOVE_UP_BUFF_DISPLAY_TIME_TYPE: 1, CHANGE_MENTAL_VALUE_CALC_TYPE: 1, CHANGE_VOLTAGE_VALUE_CALC_TYPE: 1, CHANGE_SKILL_VALUE_CALC_TYPE: 1,
  CHANGE_SKILL_COST_TARGET_TYPE: 1, CHANGE_SKILL_COST_CALC_TYPE: 1, CHANGE_SKILL_INCREASE_SPEED_CALC_TYPE: 1,
  CHANGE_HEART_LIMIT_CALC_TYPE: 1, CHANGE_HEART_LIMIT_DISPLAY_TIME_TYPE: 1,
};
const reader = (d: Record<string, number>): Detail => (k) => d[k] ?? DEFAULTS[k] ?? 0;
const toValue = (n: number) => f(f(n) / 10000);

interface CostChange {
  section: number;
  fits: (c: CardModel, cost?: number, main?: number) => boolean;
  buff: () => Buff | null;
}

/**
 * QuestLiveStageSkillManager (BindPresenter 0x4371CCC, CheckConditionAndSkillActivate 0x43722A8): a stage's own skills, one
 * condition and one effect each. Their buffs are in the Section group (3).
 */
export class StageSkills {
  private readonly live: Live;
  private readonly costs: CostChange[] = [];
  constructor(live: Live) {
    this.live = live;
    const { on } = live;
    for (const s of live.set.stageSkills ?? []) {
      const n = reader(s.when.d);
      const run = this.effect(s.effect.a, reader(s.effect.d));
      // GameDefine.eStageSkillConditionType
      if (s.when.a === 1) on.afterReload.subscribe(run);
      else if (s.when.a === 2) on.afterMentalDown.subscribe(run);
      else if (s.when.a === 3) {
        let used = 0;
        on.skillUsed.subscribe(() => {
          if (++used < n("ON_SKILL_USE_COUNT")) return;
          used = 0;
          run();
        });
      } else if (s.when.a === 4) on.afterCollect.subscribe(run);
      else if (s.when.a === 5) {
        const [kind, id] = [n("ON_SKILL_ID_USE_TARGET_TYPE"), n("ON_SKILL_ID_USE_TARGET_VALUE")];
        on.skillUsedBy.subscribe((u) => {
          if (kind === 1 ? u.main === id : kind === 2 ? u.chara === id : kind === 3 && live.isUnitMember(id, u.chara)) run();
        });
      } else if (s.when.a === 6) on.stageStart.subscribe(run);
      else throw new Error(`stage skill condition ${s.when.a} isn't ported yet, so this stage can't be played`);
    }
  }

  /** a card that joins later costs what the skills already used in those sections make it (OnNewDeckCardModel 0x4372468) */
  newCard(c: CardModel, from: number, to: number): void {
    for (const p of this.costs) {
      if (p.section < from || p.section > to || !p.fits(c)) continue;
      const b = p.buff();
      if (b) c.addCost(b);
    }
  }

  /** GameDefine.eStageSkillActionType */
  private effect(action: number, n: Detail): () => void {
    const { live } = this;
    const { on, boosts } = live;
    // no card is behind these, so only boosts for every card count
    const none = { chara: -1 } as CardModel["def"];
    const G = BuffGroup.Section;
    const lasting = (k: string, end: () => void) => {
      const off = new Disposables();
      const stop = () => {
        off.dispose();
        end();
      };
      const [lasts, time] = [n(`${k}_DISPLAY_TIME_TYPE`), n(`${k}_DISPLAY_TIME`)];
      // the change that starts the live isn't counted (EndEffectByDisplayTime 0x4372E28)
      if (lasts === Lasts.Section) {
        let left = time;
        off.add(on.sectionChange.subscribe((s) => {
          if (s !== 0 && --left <= 0) stop();
        }));
      } else countDown(live, lasts, time, off, stop);
      return { off, stop };
    };
    switch (action) {
      // QuestLiveStageSkillEffectGetHeart 0x43AC65C
      case 1:
        return () => {
          const v = toValue(n("GET_HEART_NUM_BASE"));
          const calc = n("GET_HEART_CALC_TYPE");
          const beats = calc === 1 ? Math.ceil(boosts.apply(Action.GetHeart, none, v)) : 0;
          const count = calc === 2 ? ceilToInt(boosts.apply(Action.GetHeart, none, ceilToInt(v))) : 0;
          on.skillHearts.next({ count, beats, lasts: n("GET_HEART_DISPLAY_TIME_TYPE"), time: n("GET_HEART_DISPLAY_TIME"), power: 1, made: 0 });
        };
      // QuestLiveStageSkillEffectLoveUpBuff 0x43ACC54
      case 2:
        return () => {
          if (n("LOVE_UP_BUFF_CALC_TYPE") !== 1) return;
          const v = Math.ceil(boosts.apply(Action.LoveUpBuff, none, Math.ceil(toValue(n("LOVE_UP_BUFF_NUM_BASE")))));
          const b = new Buff(BuffType.Add, v, G);
          if (live.score.addBonus(b) === 0) return;
          const { off, stop } = lasting("LOVE_UP_BUFF", () => live.score.endBonus(b));
          const until = n("LOVE_UP_BUFF_DISABLED_TYPE");
          if (until === 1 || until === 2) off.add(on.heartCollect.subscribe(stop));
        };
      // QuestLiveStageSkillEffectChangeMentalValue 0x43A9CA8: points, a share of the most, or of what's there
      case 3:
        return () => {
          const v = Math.ceil(boosts.apply(Action.RecoverMental, none, Math.ceil(toValue(n("CHANGE_MENTAL_VALUE_NUM")))));
          const calc = n("CHANGE_MENTAL_VALUE_CALC_TYPE");
          if (calc === 1) on.mentalAdd.next({ calc: 0, value: v, amount: 0 });
          else if (calc === 2 || calc === 3) on.mentalAdd.next({ calc: 1, ofNow: calc === 3, value: toFactor(v), amount: 0 });
        };
      // QuestLiveStageSkillEffectChangeVoltageValue 0x43AC1F4
      case 4:
        return () => {
          const v = Math.ceil(boosts.apply(Action.AddVoltage, none, Math.ceil(toValue(n("CHANGE_VOLTAGE_VALUE_NUM")))));
          const calc = n("CHANGE_VOLTAGE_VALUE_CALC_TYPE");
          if (calc !== 1 && calc !== 2) return;
          on.voltageAdd.next({
            calc: calc === 1 ? 0 : 1, value: calc === 1 ? v : toFactor(v), applyBuff: false, induce: true, absorb: true, amount: 0, skill: null,
          });
        };
      // QuestLiveStageSkillEffectReshuffle 0x43AD3E0: a reload it makes isn't counted as one
      case 5:
        return () =>
          on.reshuffle.next({
            to: n("RESHUFFLE_STASH_TYPE") !== 1 ? Board.Graveyard : Board.Deck,
            reload: n("RESHUFFLE_RECOVERY_TYPE") === 1, keepReloads: false, by: null, skill: null,
          });
      // QuestLiveStageSkillEffectChangeSkillValue 0x43ABEC0
      case 6:
        return () => {
          const v = toValue(n("CHANGE_SKILL_VALUE_NUM"));
          const calc = n("CHANGE_SKILL_VALUE_CALC_TYPE");
          if (calc === 1) live.ap.add(toInt(v));
          else if (calc === 2) on.sectionApMultiply.next(v);
        };
      // QuestLiveStageSkillEffectChangeSkillCost 0x43AA130 (until the card is used) and …Persistently 0x43AAEB4 (for good)
      case 7:
      case 8: {
        const kind = n("CHANGE_SKILL_COST_TARGET_TYPE");
        const v = n("CHANGE_SKILL_COST_TARGET_VALUE");
        const fits: CostChange["fits"] = (c, cost = c.cost, main = c.main) =>
          kind === 1 ? main === v : kind === 2 ? c.def.chara === v : kind === 3 ? live.isUnitMember(v, c.def.chara)
          : kind === 4 ? cost >= v : kind === 5 && cost <= v;
        const buff = () => {
          const calc = n("CHANGE_SKILL_COST_CALC_TYPE");
          const by = n("CHANGE_SKILL_COST_NUM");
          return calc === 1 ? new Buff(BuffType.Add, by, G) : calc === 2 ? new Buff(BuffType.Multiply, toValue(by), G) : null;
        };
        return () => {
          costTargets(live, (c) => fits(c), (c) => {
            const b = buff();
            if (b) action === 7 ? c.addOnceCost(b) : c.addCost(b);
          });
          for (const a of live.appeals) {
            const b = buff();
            if (b && fits(a.card, a.skill.cost, a.skill.data.main)) a.addCost(b);
          }
          if (action === 8) this.costs.push({ section: live.section, fits, buff });
        };
      }
      // QuestLiveStageSkillEffectChangeSkillIncreaseSpeed 0x43ABB74
      case 9:
        return () => {
          const by = n("CHANGE_SKILL_INCREASE_SPEED_NUM");
          const calc = n("CHANGE_SKILL_INCREASE_SPEED_CALC_TYPE");
          if (calc === 1) live.ap.changeTime(new Buff(BuffType.Add, by, G));
          else if (calc === 2) live.ap.changeTime(new Buff(BuffType.Multiply, toValue(by), BuffGroup.Skill));
        };
      // QuestLiveStageSkillEffectChangeHeartLimit 0x43A9658
      case 10:
        return () => {
          const calc = n("CHANGE_HEART_LIMIT_CALC_TYPE");
          if (calc !== 1 && calc !== 2) return;
          const b = new Buff(calc === 1 ? BuffType.Add : BuffType.Multiply, toValue(n("CHANGE_HEART_LIMIT_NUM")), G);
          if (live.hearts.changeLimit(b, true)) lasting("CHANGE_HEART_LIMIT", () => live.hearts.endLimit(b));
        };
    }
    throw new Error(`stage skill effect ${action} isn't ported yet, so this stage can't be played`);
  }
}

import { Action, Lasts } from "../actions.ts";
import { Buff, BuffGroup, BuffType } from "../buffs.ts";
import { Effect, childOf, counted, createEffect, toValue } from "../effect.ts";
import { ceilAtFirstDecimalPlace, ceilToInt, f, toInt } from "../num.ts";

/** 1: hearts, so many beats' worth or a set number (QuestLiveAddHeartSkill 0x4382EC0) */
export class GetHeart extends Effect {
  protected activate(): void {
    const { boosts, on } = this.live;
    const card = this.skill.card.def;
    const v = f(f(f(this.moodBonus("HEART_NUM_BONUS_MOOD") + this.value("HEART_NUM_BASE")) + this.addValue) * this.multiply);
    let beats = 0;
    let count = 0;
    if (this.num("HEART_CALC_TYPE") === 1) {
      const n = Math.ceil(boosts.apply(Action.GetHeart, card, v));
      beats = n <= 0 ? n : Math.ceil(this.boosted(n));
    } else {
      count = ceilToInt(boosts.apply(Action.GetHeart, card, ceilToInt(v)));
      if (count >= 1) count = ceilToInt(this.boosted(count));
    }
    const o = { count, beats, lasts: this.num("HEART_DISPLAY_TIME_TYPE"), time: this.num("HEART_DISPLAY_TIME"), power: this.power, made: 0 };
    on.skillHearts.next(o);
    this.amount = o.made;
  }
}

/** 2: ラブアトラクト, the LOVE hearts are worth goes up (QuestLiveLoveUpBuffSkill 0x439A72C) */
export class LoveUpBuff extends Effect {
  protected activate(): void {
    // the game's text for these two is LOVE_DISPLAY_TIME…, though its constants are named LOVE_UP_DISPLAY_TIME…
    const [LASTS, TIME] = ["LOVE_DISPLAY_TIME_TYPE", "LOVE_DISPLAY_TIME"];
    if (this.noTime(LASTS, TIME)) return;
    const { boosts, score, on } = this.live;
    let v = 0;
    if (this.num("LOVE_UP_CALC_TYPE") === 1)
      v = Math.ceil(f(f(f(this.moodBonus("LOVE_UP_NUM_BONUS_MOOD") + this.value("LOVE_UP_NUM_BASE")) + this.addValue) * this.multiply));
    v = Math.ceil(boosts.apply(Action.LoveUpBuff, this.skill.card.def, f(v * this.power)));
    if (v > 0) v = Math.ceil(this.boosted(v));
    const b = new Buff(BuffType.Add, v, BuffGroup.Skill);
    const amount = score.addBonus(b);
    if (amount === 0) return;
    this.amount = amount;
    const { end, off } = this.lasting(LASTS, TIME, () => score.endBonus(b));
    const until = this.num("LOVE_UP_DISABLED_TYPE");
    if (until === 1 || until === 2) off.add(on.heartCollect.subscribe(end));
  }
}

/** 3: beat points go up (QuestLiveBpUpBuffSkill 0x4387858) */
export class BpUpBuff extends Effect {
  protected activate(): void {
    let v = Math.ceil(f(f(f(this.moodBonus("BP_UP_NUM_BONUS_MOOD") + this.value("BP_UP_NUM_BASE")) + this.addValue) * this.multiply));
    if (v > 0) v = Math.ceil(this.boosted(v));
    const b = new Buff(BuffType.Add, v, BuffGroup.Skill);
    const { beatPointBuffs } = this.live.hearts;
    beatPointBuffs.add(b);
    // it only knows sections: any other time lasts to the end
    const timed = this.num("BP_UP_DISPLAY_TIME_TYPE") === Lasts.Section;
    this.lasting(timed ? "BP_UP_DISPLAY_TIME_TYPE" : "", "BP_UP_DISPLAY_TIME", () => beatPointBuffs.remove(b));
  }
}

/**
 * 16 and 30 to 33: the next hearts, LOVE, voltage, mental or barrier from a skill go up by a percentage
 * (QuestLiveHeartUpBuffSkill 0x4396B50, QuestLiveLoveUpAdditionalBuffSkill 0x4399A90 and the three like it: the same code
 * under other detail names).
 */
abstract class NextUp extends Effect {
  protected abstract readonly boosts: number;
  protected abstract readonly name: string;
  protected readonly base: string = "NUM";
  protected readonly mood: string = "BONUS_MOOD";
  protected activate(): void {
    const n = this.name;
    if (this.num(`${n}_CALC_TYPE`) !== 1) return;
    const { boosts } = this.live;
    const v = Math.ceil(f(f(f(this.moodBonus(`${n}_${this.mood}`) + this.value(`${n}_${this.base}`)) + this.addValue) * this.multiply));
    const b = boosts.add(this.boosts, {
      target: this.num(`${n}_TARGET_TYPE`), targetId: this.num(`${n}_TARGET_ID`), series: null,
      buff: new Buff(BuffType.Multiply2, Math.ceil(this.boosted(v)), BuffGroup.Skill),
      used: counted(this.num(`${n}_DISABLED_TYPE`) === 1, this.num(`${n}_DISABLED`), () => end()),
    });
    const { end } = this.lasting(`${n}_DISPLAY_TIME_TYPE`, `${n}_DISPLAY_TIME`, () => boosts.remove(this.boosts, b));
  }
}
export class HeartUp extends NextUp {
  protected readonly boosts = Action.GetHeart;
  protected readonly name = "HEART_UP";
  protected override readonly base = "NUM_BASE";
  protected override readonly mood = "NUM_BONUS_MOOD";
}
export class LoveUpAdditionalBuff extends NextUp {
  protected readonly boosts = Action.LoveUpBuff;
  protected readonly name = "LOVE_UP_ADDITIONAL_BUFF";
}
export class AddVoltageAdditionalBuff extends NextUp {
  protected readonly boosts = Action.AddVoltage;
  protected readonly name = "ADD_VOLTAGE_ADDITIONAL_BUFF";
}
export class RecoverMentalAdditionalBuff extends NextUp {
  protected readonly boosts = Action.RecoverMental;
  protected readonly name = "RECOVER_MENTAL_ADDITIONAL_BUFF";
}
export class MentalBarrierAdditionalBuff extends NextUp {
  protected readonly boosts = Action.MentalBarrier;
  protected readonly name = "MENTAL_BARRIER_ADDITIONAL_BUFF";
}

/** 23: mental that comes back brings hearts (QuestLiveMentalHeartInduceSkill 0x439D044) */
export class MentalHeartInduce extends Effect {
  protected activate(): void {
    const T = "MENTAL_HEART_INDUCE";
    if (this.noTime(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`)) return;
    const { boosts, on } = this.live;
    const card = this.skill.card.def;
    const n = ceilToInt(f(f(this.addValue + f(this.num(`${T}_NUM`))) * this.multiply));
    const limited = this.num(`${T}_DISABLED_TYPE`) === 1;
    const uses = this.num(`${T}_DISABLED`);
    let used = 0;
    const { end, off } = this.lasting(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`, () => {});
    off.add(on.mentalRecover.subscribe((got) => {
      const v = f(toInt(ceilAtFirstDecimalPlace(toValue(n * got))));
      const up = boosts.apply(Action.GetHeart, card, v);
      const count = ceilToInt(this.boosted(f(ceilToInt(up))));
      on.skillHearts.next({
        count, beats: 0, lasts: this.num(`${T}_HEART_DISPLAY_TIME_TYPE`), time: this.num(`${T}_HEART_DISPLAY_TIME`), power: 1, made: 0,
      });
      if (limited && ++used === uses) end();
    }));
  }
}

/** 24: once each named member has spent AP, the AP together powers an effect (QuestLiveComboInduceSkill 0x4391C84) */
export class ComboInduce extends Effect {
  readonly children = this.list("COMBO_INDUCE_EFFECT_PARAMS").map((id) => createEffect(this.live, this.skill, id));
  protected activate(): void {
    const T = "COMBO_INDUCE";
    if (this.noTime(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`)) return;
    const { combo, on } = this.live;
    const perAp = this.num(`${T}_AP_POWER`);
    const [add, multiply] = [this.addValue, this.multiply];
    const go = (total: number) => {
      const power = f(toValue(perAp * total) + 1);
      for (const e of this.children) e.run({ add, multiply, power, checkReloads: true });
    };
    if (!combo.show(this.list(`${T}_MEMBER_PARAMS`), this.num(`${T}_REPEAT_ACTION`), go)) return;
    const { off } = this.lasting(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`, () => combo.hide());
    off.add(on.apSpent.subscribe((p) => {
      if (p.isSkill) combo.spent(p.skill.card.def.chara, p.cost);
    }));
  }
}

/** 25: how many hearts fit on the stage (QuestLiveChangeHeartLimitSkill 0x438EC9C) */
export class ChangeHeartLimit extends Effect {
  protected activate(): void {
    const T = "CHANGE_HEART_LIMIT";
    const { hearts, boosts } = this.live;
    const now = hearts.limitWithoutLimit;
    const calc = this.num(`${T}_CALC_TYPE`);
    if (calc !== 1 && calc !== 2) return;
    const n = f(this.moodBonus(`${T}_NUM_BONUS_MOOD`) + this.value(`${T}_NUM`));
    let v =
      calc === 1 ? f(f(n + this.addValue) * this.multiply)
      : f(this.multiply * f(this.addValue + f(f(n * f(now)) - f(now))));
    v = boosts.apply(Action.ChangeHeartLimitBoost, this.skill.card.def, f(v * this.power));
    if (v > 0) v = ceilToInt(this.boosted(v));
    const b = new Buff(calc === 1 ? BuffType.Add : BuffType.Multiply, v, BuffGroup.Skill);
    if (!hearts.changeLimit(b, calc === 1 || n >= 1)) return;
    this.amount = hearts.limitWithoutLimit - now;
    this.lasting(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`, () => hearts.endLimit(b));
  }
}

/** 27: skills used from now on also bring hearts, by the AP they cost (QuestLiveGetAdditionalHeartSkill 0x4395B78) */
export class GetAdditionalHeart extends Effect {
  readonly child = childOf(this, "GET_ADDITIONAL_HEART_EFFECT_ID", 0);
  protected activate(): void {
    const T = "GET_ADDITIONAL_HEART";
    const { child, live } = this;
    if (!child || child.action !== Action.GetHeart) return;
    const kind = this.num(`${T}_INDUCE_TYPE`);
    const id = kind ? this.num(`${T}_INDUCE_VALUE`) : 0;
    const perAp = this.num(`${T}_AP_POWER`);
    const lasts = this.num(`${T}_DISPLAY_TIME_TYPE`);
    if ((lasts === Lasts.Msec || lasts === Lasts.Section) && this.num(`${T}_DISPLAY_TIME`) === 0) return;
    const [add, multiply] = [this.addValue, this.multiply];
    const { off } = this.lasting(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`, () => {});
    off.add(live.on.useSkill.subscribe(({ skill, cost, isSkill }) => {
      if (!isSkill || kind > 3) return;
      if (kind === 1 && skill.card.def.chara !== id) return;
      if (kind === 2 && skill.data.main !== id) return;
      if (kind === 3 && !live.isUnitMember(id, skill.card.def.chara)) return;
      child.run({ add, multiply, power: f(toValue(perAp * cost) + 1), checkReloads: true });
    }));
  }
}

/** 41: a gauge going up sets other effects off, by how much and by the deck's size (QuestLiveInduceSkillEffectSkill 0x4397B08) */
export class InduceSkillEffect extends Effect {
  readonly children = this.list("INDUCE_SKILL_EFFECT_PARAMS_ID").map((id) => createEffect(this.live, this.skill, id));
  protected activate(): void {
    const T = "INDUCE_SKILL_EFFECT";
    if (this.noTime(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`)) return;
    const { live } = this;
    const by = { 1: live.on.voltageInduce, 2: live.on.mentalInduce, 3: live.on.barrierInduce }[this.num(`${T}_CONDITION_TYPE`)];
    if (!by) return;
    const [add, multiply] = [this.addValue, this.multiply];
    const { off } = this.lasting(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`, () => {});
    off.add(by.subscribe((got) => {
      if (got < 0) return;
      const more = live.deck.all.length - live.deckMax;
      const side = more >= 0 ? "OVER" : "UNDER";
      const steps = Math.min(Math.abs(more), this.num(`${T}_DECK_${side}_LIMIT`));
      const power = f(toValue(f(f(this.num(`${T}_NUM`)) * got)) * f(f(toValue(this.num(`${T}_DECK_${side}_ADD`)) * f(steps)) + 1));
      for (const e of this.children) {
        if (e.action === Action.GetHeart || e.action === Action.LoveUpBuff || e.action === Action.RecoverAP) e.run({ add, multiply, power, checkReloads: true });
        else e.run({ checkReloads: true });
      }
    }));
  }
}

/** 47: each beat's hearts go up or down (QuestLiveChangeBeatHeartValueSkill 0x438B3C0) */
export class ChangeBeatHeartValue extends Effect {
  protected activate(): void {
    const T = "CHANGE_BEAT_HEART_VALUE";
    let v = f(f(f(this.moodBonus(`${T}_BONUS_MOOD`) + this.value(`${T}_NUM`)) + this.addValue) * this.multiply);
    if (v > 0) v = ceilToInt(this.boosted(v));
    const type = [BuffType.Add, BuffType.Multiply, BuffType.Fixed][this.num(`${T}_CALC_TYPE`) - 1];
    const b = new Buff(type, v, BuffGroup.Skill);
    this.live.on.beatHeartBuff.next(b);
    this.lasting(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`, () => this.live.on.beatHeartBuffEnd.next(b));
  }
}

/** the four that add to an effect's later uses, for the cards and token series they name (AdditionalBuff 0x433D0F8) */
abstract class Boosting extends Effect {
  protected boost(action: number, type: number, v: number, T: string, time: string, uses: string, id: string, usesType = "DISABLED_TYPE"): void {
    const { boosts } = this.live;
    const b = boosts.add(action, {
      target: this.num(`${T}_TARGET_TYPE`), targetId: this.num(`${T}_${id}`), series: this.listOrNull(`${T}_TOKEN_CARD_SERIES_ID`),
      buff: new Buff(type, v, BuffGroup.Skill),
      used: counted(this.num(`${T}_${usesType}`) === 1, this.num(`${T}_${uses}`), () => end()),
    });
    const { end } = this.lasting(`${T}_DISPLAY_TIME_TYPE`, `${T}_${time}`, () => boosts.remove(action, b));
  }
}

/** 38: the next ドレスカード come in greater numbers (QuestLiveBoostTokenCardSkill 0x4386BE8) */
export class BoostTokenCard extends Boosting {
  protected activate(): void {
    const T = "BOOST_TOKEN_CARD";
    if (this.noTime(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`)) return;
    const calc = this.num(`${T}_CALC_TYPE`);
    let v = f(f(this.value(`${T}_NUM`) + this.addValue) * this.multiply);
    if (v > 0) v = ceilToInt(this.boosted(v));
    if (calc !== 1 && calc !== 2) return;
    this.boost(Action.TokenCard, calc === 1 ? BuffType.Multiply2 : BuffType.Add, v, T, "DISPLAY_TIME", "DISABLED", "TARGET_ID");
  }
}

/** 49: bigger changes to the heart limit (QuestLiveChangeHeartLimitBoostSkill 0x438DC24) */
export class ChangeHeartLimitBoost extends Boosting {
  protected activate(): void {
    const T = "CHANGE_HEART_LIMIT_BOOST";
    const n = this.value(`${T}_PARAM`);
    const calc = this.num(`${T}_CALC_TYPE`);
    if (n < 0 || (calc !== 1 && calc !== 2)) return;
    const v = Math.ceil(f(f(f(this.moodBonus(`${T}_NUM_BONUS_MOOD`) + n) + this.addValue) * this.multiply));
    this.boost(Action.ChangeHeartLimitBoost, calc === 1 ? BuffType.Multiply2 : BuffType.Add, v, T, "DISPLAY_TIME_PARAM", "DISABLED_PARAM", "TARGET_TYPE_ID");
  }
}

/** 50: bigger changes to the mood (QuestLiveChangeMoodValueBoostSkill 0x438FEE8) */
export class ChangeMoodValueBoost extends Boosting {
  protected activate(): void {
    const T = "CHANGE_MOOD_VALUE_BOOST";
    const n = this.value(`${T}_PARAM`);
    const mood = this.moodBonus(`${T}_NUM_BONUS_MOOD`);
    const calc = this.num(`${T}_CALC_TYPE`);
    if (calc !== 1 && calc !== 2) return;
    let v = f(f(f((n >= 0 ? mood : -mood) + n) + this.addValue) * this.multiply);
    if (calc === 1) v = v > 0 ? Math.ceil(v) : Math.floor(v);
    if (v > 0) v = ceilToInt(this.boosted(v));
    this.boost(Action.ChangeMoodValueBoost, calc === 1 ? BuffType.Multiply2 : BuffType.Add, v, T, "DISPLAY_TIME_PARAM", "DISABLED_PARAM", "TARGET_TYPE_ID");
  }
}

/** 52: スキル効果 goes up (QuestLiveSkillBoostSkill 0x43A5D1C) */
export class SkillBoost extends Boosting {
  protected activate(): void {
    const T = "SKILL_BOOST";
    if (this.noTime(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME_VALUE`) || this.num(`${T}_TYPE`) !== 1) return;
    const v = f(this.moodBonus(`${T}_BONUS_MOOD`) + this.value(`${T}_NUM`));
    this.boost(Action.SkillBoost, BuffType.Multiply2, v, T, "DISPLAY_TIME_VALUE", "EXPIRE_VALUE", "TARGET_ID", "EXPIRE_TYPE");
  }
}

import { Action, Lasts } from "../actions.ts";
import { Buff, BuffGroup, BuffType, type MoodOrderBuff } from "../buffs.ts";
import { Disposables } from "../events.ts";
import { Effect, MOOD_RATE, SKILL_RATE, countDown, toFactor, toValue } from "../effect.ts";
import { ceilToInt, f, milliSecToSec } from "../num.ts";

/** 5: mental, a share of the maximum (QuestLiveRecoverMentalSkill 0x43A1CD4) */
export class RecoverMental extends Effect {
  protected activate(): void {
    const v = f(this.value("RECOVER_MENTAL_NUM") + this.moodBonus("RECOVER_MENTAL_BONUS_MOOD"));
    const up = this.live.boosts.apply(
      Action.RecoverMental, this.skill.card.def, f(Math.ceil(f(f(v + this.addValue) * this.multiply)) * this.power));
    const p = { calc: 1 as const, value: toFactor(this.boosted(Math.ceil(up))), amount: 0 };
    this.live.on.mentalAdd.next(p);
    this.amount = p.amount;
  }
}

/** 6 and 11: a gauge that comes back every so often (QuestLiveRegenMentalSkill 0x43A2A5C, QuestLiveRegenVoltageSkill 0x43A3B20) */
abstract class Regen extends Effect {
  protected abstract readonly name: string;
  protected abstract give(v: number): void;
  protected activate(): void {
    const n = this.name;
    const lasts = this.num(`${n}_DISPLAY_TIME_TYPE`);
    const time = this.num(`${n}_DISPLAY_TIME`);
    if (time === 0 && lasts === Lasts.Section) return;
    const kind = this.num(`${n}_INTERVAL_TYPE`);
    const every = this.num(`${n}_INTERVAL_NUM`);
    const v = this.boosted(f(f(f(f(this.moodBonus(`${n}_NUM_BONUS_MOOD`) + this.value(`${n}_NUM_BASE`)) + this.addValue) * this.multiply) * this.power));
    const give = () => {
      if (this.num(`${n}_TYPE`) === 1) this.give(v);
    };
    const off = new Disposables();
    const u = this.undoing;
    const end = () => {
      if (u) u.end = null;
      off.dispose();
    };
    give();
    if (kind === 1 || (!this.lastsWithCard && lasts === Lasts.Msec)) {
      let since = 0;
      let total = 0;
      const gap = f(f(every) / 1000);
      const limit = f(f(time) / 1000);
      off.add(this.live.on.update.subscribe((dt) => {
        if (kind === 1) {
          since = f(since + dt);
          if (since >= gap) {
            give();
            since = f(since - gap);
          }
        }
        if (this.lastsWithCard || lasts !== Lasts.Msec) return;
        total = f(total + dt);
        if (total >= limit) end();
      }));
    }
    if (kind === 2) {
      let beats = 0;
      off.add(this.live.on.beatHeart.subscribe(() => {
        if (++beats < every) return;
        beats = 0;
        give();
      }));
    }
    if (!this.lastsWithCard && lasts === Lasts.Section) countDown(this.live, lasts, time, off, end);
    if (u) u.end = end;
  }
}
export class RegenMental extends Regen {
  protected readonly name = "REGEN_MENTAL";
  protected give(v: number): void {
    this.live.mental.regen(toFactor(v));
  }
}
export class RegenVoltage extends Regen {
  protected readonly name = "REGEN_VOLTAGE";
  protected give(v: number): void {
    this.live.voltage.regen(v, this.skill);
  }
}

/** 7: stops or slows the loss of mental (QuestLiveMentalBarrierBuffSkill 0x439C40C) */
export class MentalBarrierBuff extends Effect {
  protected activate(): void {
    const { boosts, on, mental } = this.live;
    const card = this.skill.card.def;
    const kind = this.num("MENTAL_BARRIER_TYPE");
    const endType = this.num("MENTAL_BARRIER_ENDURANCE_TYPE");
    const base = this.value("MENTAL_BARRIER_ENDURANCE_NUM");
    const up = (v: number) => this.boosted(boosts.apply(Action.MentalBarrier, card, f(f(f(v + this.addValue) * this.multiply) * this.power)));
    const endurance =
      endType === 1 ? f(toFactor(up(f(base + this.moodBonus("MENTAL_BARRIER_ENDURANCE_BONUS_MOOD")))) * f(mental.max))
      : endType === 3 ? 0 : up(base);
    let slow = this.value("MENTAL_BARRIER_ATTENUATION_NUM");
    if (kind === 2) slow = f(slow + this.moodBonus("MENTAL_BARRIER_ATTENUATION_BONUS_MOOD"));
    const b = {
      kind, attenuation: toFactor(slow), endurance, used: 0, limit: 0, ended: false,
      lasts: this.lastsWithCard ? Lasts.FullEnd : this.num("MENTAL_BARRIER_DISPLAY_TIME_TYPE"), time: this.num("MENTAL_BARRIER_DISPLAY_TIME"),
    };
    on.mentalBarrier.next(b);
    if (endType !== 3 && b.endurance === 0) return;
    this.amount = b.endurance;
    if (this.undoing) this.undoing.end = () => (b.ended = true);
  }
}

/** 10: voltage points (QuestLiveAddVoltageSkill 0x43861EC) */
export class AddVoltage extends Effect {
  protected activate(): void {
    const v = f(this.value("ADD_VOLTAGE_NUM") + this.moodBonus("ADD_VOLTAGE_BONUS_MOOD"));
    const up = this.live.boosts.apply(
      Action.AddVoltage, this.skill.card.def, f(Math.ceil(f(f(v + this.addValue) * this.multiply)) * this.power));
    if (this.num("ADD_VOLTAGE_NUM_TYPE") !== 1) return;
    const p = {
      calc: 0 as const, value: Math.ceil(this.boosted(Math.ceil(up))), applyBuff: true, induce: true, absorb: true, amount: 0, skill: this.skill,
    };
    this.live.on.voltageAdd.next(p);
    this.amount = p.amount;
  }
}

/** 14: AP (QuestLiveRecoverSkillGaugeSkill 0x43A21E8) */
export class RecoverAP extends Effect {
  protected activate(): void {
    const v = f(this.value("RECOVER_AP_NUM_BASE") + this.moodBonus("RECOVER_AP_NUM_BONUS_MOOD"));
    this.amount = this.live.ap.add(Math.trunc(this.boosted(f(f(f(v + this.addValue) * this.multiply) * this.power))));
  }
}

/** 21: how fast AP comes back (QuestLiveChangeAPIncreaseSpeedSkill 0x438A7EC) */
export class ChangeAPIncreaseSpeed extends Effect {
  protected activate(): void {
    const T = "CHANGE_AP_INCREASE_SPEED";
    if (this.noTime(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`)) return;
    const n = this.num(`${T}_NUM`);
    const mood = this.moodBonus(`${T}_NUM_BONUS_MOOD`);
    let less = f(this.multiply * f(f(this.addValue * 100) + f(f(SKILL_RATE - n) - f(mood * MOOD_RATE))));
    if (less > 0) less = ceilToInt(this.boosted(less));
    const calc = this.num(`${T}_CALC_TYPE`);
    const b =
      calc === 1 ? new Buff(BuffType.Add, f(f(f(mood + f(n)) + this.addValue) * this.multiply), BuffGroup.Skill)
      : calc === 2 ? new Buff(BuffType.Multiply, toValue(f(SKILL_RATE - less)), BuffGroup.Skill) : null;
    if (!b) return;
    const amount = this.live.ap.changeTime(b);
    if (amount === 0) return;
    this.amount = amount;
    this.lasting(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`, () => this.live.ap.endChangeTime(b));
  }
}

/** 22: voltage from now on becomes something else (QuestLiveConvertVoltageUpSkill 0x43930E8) */
export class ConvertVoltageUp extends Effect {
  protected activate(): void {
    const T = "CONVERT_VOLTAGE_UP";
    if (this.noTime(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`)) return;
    const limited = this.num(`${T}_DISABLED_TYPE`) === 1;
    const uses = this.num(`${T}_DISABLED`);
    let used = 0;
    const until = this.num(`${T}_CONVERT_DISABLED_TYPE`);
    const c = {
      to: this.num(`${T}_CONVERT_TYPE`) - 1,
      num: ceilToInt(this.boosted(f(f(this.addValue + f(this.num(`${T}_NUM`))) * this.multiply))),
      lasts: this.num(`${T}_CONVERT_DISPLAY_TIME_TYPE`), time: this.num(`${T}_CONVERT_DISPLAY_TIME`),
      untilCollect: until === 1 || until === 2,
      used: () => {
        if (limited && ++used === uses) end();
      },
    };
    const { converts } = this.live;
    converts.list.push(c);
    const { end } = this.lasting(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`, () => converts.remove(c));
  }
}

/** 26: the voltage gauge stands still (QuestLiveStopVoltageIncreaseSkill 0x43A7814) */
export class StopVoltageIncrease extends Effect {
  protected activate(): void {
    const T = "STOP_VOLTAGE_INCREASE";
    const lasts = this.num(`${T}_DISPLAY_TIME_TYPE`);
    if ((lasts === Lasts.Msec || lasts === Lasts.Section) && this.num(`${T}_DISPLAY_TIME`) === 0) return;
    this.live.voltage.stop(true);
    this.lasting(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`, () => this.live.voltage.stop(false));
  }
}

/** 34: mental can reach 0 without going down (QuestLiveDisableMentalDownSkill 0x4393C0C) */
export class DisableMentalDown extends Effect {
  protected activate(): void {
    const T = "DISABLE_MENTAL_DOWN";
    if (this.noTime(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`)) return;
    const { live } = this;
    const lasts = this.num(`${T}_DISPLAY_TIME_TYPE`);
    const time = this.num(`${T}_DISPLAY_TIME`);
    // when it runs out, for the mark that blinks over its last 5 seconds; -1 without an end
    const d = { end: -1 };
    if (!this.lastsWithCard && lasts === Lasts.Msec) d.end = f(live.songTime + milliSecToSec(time));
    if (!this.lastsWithCard && lasts === Lasts.Section) d.end = live.sectionTimes[Math.max(0, live.section + time - 1)] ?? -1;
    live.mental.noDown.push(d);
    this.lasting(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`, () => {
      const i = live.mental.noDown.indexOf(d);
      if (i >= 0) live.mental.noDown.splice(i, 1);
    });
  }
}

/** 37: the voltage gauge set to so many points (QuestLiveChangeVoltageLevelSkill 0x43919D8) */
export class ChangeVoltageLevel extends Effect {
  protected activate(): void {
    this.live.on.voltageAdd.next({
      calc: 2, value: f(this.num("CHANGE_VOLTAGE_NUM")), applyBuff: false, induce: true, absorb: false, amount: 0, skill: this.skill,
    });
  }
}

/** 39: a gauge without end (QuestLiveInfinityGaugeSkill 0x4398978): 1 AP, 2 voltage, 3 mental */
export class InfinityGauge extends Effect {
  protected activate(): void {
    const T = "INFINITY_GAUGE";
    if (this.noTime(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`)) return;
    const { ap, voltage, mental } = this.live;
    const g = ({ 1: ap, 2: voltage, 3: mental } as const)[this.num(`${T}_TYPE`) as 1 | 2 | 3];
    g?.setInfinity(true);
    this.lasting(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`, () => g?.setInfinity(false));
  }
}

/** 48: moves the mood (QuestLiveChangeMoodValueSkill 0x4390BDC) */
export class ChangeMoodValue extends Effect {
  protected activate(): void {
    const { live } = this;
    const now = live.moodValue.valueWithoutLimit;
    const calc = this.num("CHANGE_MOOD_VALUE_CALC_TYPE");
    const n = this.value("CHANGE_MOOD_VALUE_NUM");
    const grown = (v: number) => f(f(f(v + this.addValue) * this.multiply) * this.power);
    let v: number;
    let type: number = BuffType.Add;
    let absorb = true;
    if (calc === 1) v = grown(n);
    else if (calc === 2) {
      v = grown(f(f(n * f(Math.trunc(now))) - f(Math.trunc(now))));
      absorb = n >= 1;
    } else if (calc === 3) {
      v = n;
      type = BuffType.Fixed;
    } else {
      if (Math.trunc(now) === 0) return;
      v = now < 0 ? -grown(n) : grown(n);
    }
    const signed = (x: number, up: (y: number) => number) => (x < 0 ? -up(-x) : up(x));
    v = signed(v, (x) => live.boosts.apply(Action.ChangeMoodValueBoost, this.skill.card.def, x));
    v = signed(v, (x) => ceilToInt(this.boosted(x)));

    const lasts = this.num("CHANGE_MOOD_VALUE_DISPLAY_TIME_TYPE");
    const time = this.num("CHANGE_MOOD_VALUE_DISPLAY_TIME");
    let until = live.endTime;
    if (!this.lastsWithCard) {
      if (lasts === Lasts.Msec) until = Math.min(until, f(f(f(time) / 1000) + live.songTime));
      if (lasts === Lasts.Section) until = live.sectionTimes[time + live.section - 1] ?? until;
    }
    const b: MoodOrderBuff = { buff: new Buff(type, v, BuffGroup.Skill), start: live.songTime, end: until };
    if (!live.changeMood(b, absorb)) return;
    this.lasting("CHANGE_MOOD_VALUE_DISPLAY_TIME_TYPE", "CHANGE_MOOD_VALUE_DISPLAY_TIME", () => live.moodValue.removeOrder(b));
  }
}

/** 51: 開花宣言: every gauge becomes flowers (QuestLiveGenesisSkill 0x439518C) */
export class GenesisSkill extends Effect {
  protected activate(): void {
    const lasts = this.num("GENESIS_DISPLAY_TIME_TYPE");
    const time = this.num("GENESIS_DISPLAY_TIME");
    if (lasts !== Lasts.FullEnd && time < 1) return;
    const { live } = this;
    const n = this.num("GENESIS_EFFECT_BASE_NUM");
    this.amount = f(n);
    const v = toValue(n);
    const info = { value: v > 0 ? this.boosted(v) : v };
    const off = new Disposables();
    countDown(live, lasts, time, off, () => {
      live.genesis.end(info);
      off.dispose();
    });
    live.genesis.start(info);
  }
}

/** 56: takes damage before mental does (QuestLiveMentalShield 0x439DEB8) */
export class MentalShield extends Effect {
  protected activate(): void {
    const T = "MENTAL_SHIELD_DURABILITY";
    const type = this.num(`${T}_TYPE`);
    const n = this.num(T);
    const card = this.skill.card.def;
    // the target mood only says there is a bonus: its size goes by the card's own mood
    const hasMood = (this.data.d[`${T}_MOOD_MODIFYER`]?.[0] ?? 0) >= 1;
    const mood = hasMood ? this.moodFor(card.mood, this.num(`${T}_MOOD_MODIFYER`)) : 0;
    let v: number;
    if (type === 1) {
      const share = f(f((hasMood ? toFactor(mood) : mood) + toFactor(toValue(n))) + toFactor(toValue(this.addValue)));
      v = f(f(this.multiply * f(share * f(this.live.mental.max))) * this.power);
    } else if (type === 2) v = f(f(f(f(mood + toValue(n)) + toValue(this.addValue)) * this.multiply) * this.power);
    else v = f(f(n) * this.power);
    this.live.mental.addShield({
      type, lasts: this.num("MENTAL_SHIELD_DISPLAY_TIME_TYPE"), time: this.num("MENTAL_SHIELD_DISPLAY_TIME"),
      durability: ceilToInt(this.boosted(v)), times: this.num("MENTAL_SHIELD_APPLY_COUNT"), limit: 0,
    });
  }
}

/** 58: a higher most for AP, the voltage level or mental (QuestLiveFixedParameterExtendSkill 0x4394818) */
export class FixedParameterExtend extends Effect {
  protected activate(): void {
    const calc = this.num("FIXED_PARAM_CALC_TYPE");
    const n = this.num("FIXED_PARAM_VALUE");
    const p = { target: this.num("FIXED_PARAM_TARGET"), calc, value: calc === 3 ? n : ceilToInt(this.boosted(f(n))) };
    this.live.limits.add(p);
    const off = new Disposables();
    countDown(this.live, this.num("FIXED_PARAM_DURATION_TYPE"), this.num("FIXED_PARAM_DURATION_VALUE"), off, () => {
      off.dispose();
      this.live.limits.remove(p);
    });
  }
}


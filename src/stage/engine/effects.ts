import type { Live } from "./live.ts";
import type { SkillModel } from "./cards.ts";
import type { EffectData } from "./data.ts";
import { Action, Board, Lasts, actionName } from "./actions.ts";
import { Buff, BuffGroup, BuffType, type MoodOrderBuff } from "./buffs.ts";
import { Disposables } from "./events.ts";
import type { AbsorbInfo } from "./proxy.ts";
import { ceilToInt, f, milliSecToSec } from "./num.ts";

/** QuestLiveSkillEffectBase.SKILL_RATE / MOOD_RATE / FACTOR_RATE (its static constructor, 0x4360994) */
const SKILL_RATE = 10000;
const MOOD_RATE = 10000;
export const toFactor = (percent: number) => f(f(percent) / 100);

/** QuestLiveSkillEffectBase.SkillEffectDeactivator: how to end an effect early */
export interface Undo {
  end: (() => void) | null;
}
export interface RunOptions {
  add?: number;
  multiply?: number;
  power?: number;
  notify?: boolean;
  checkReloads?: boolean;
  /** keep a way to undo it (abilities that last while the card is in the hand) */
  undo?: boolean;
}

/**
 * QuestLiveSkillEffectBase (constructor 0x435FC04, SkillActivateAndNotify 0x435FC94): one effect of a skill. Every
 * subclass is one of the game's, named in its comment. An effect without one here stops the deck from loading.
 */
export abstract class Effect {
  readonly live: Live;
  readonly skill: SkillModel;
  readonly data: EffectData;
  readonly id: number;
  /** the trigger it runs under (InvokeType): in-hand ones end with the card, not with a time */
  readonly invoke: number;
  protected addValue = 0;
  protected multiply = 1;
  protected power = 1;
  protected undoing: Undo | null = null;
  amount = 0;
  runs = 0;

  constructor(live: Live, skill: SkillModel, id: number, data: EffectData, invoke: number) {
    this.live = live;
    this.skill = skill;
    this.id = id;
    this.data = data;
    this.invoke = invoke;
  }
  get action(): number {
    return this.data.a;
  }
  run(o: RunOptions = {}): void {
    this.undoing = o.undo ? { end: null } : null;
    this.addValue = f(o.add ?? 0);
    this.multiply = f(o.multiply ?? 1);
    this.power = f(o.power ?? 1);
    this.amount = 0;
    this.activate();
    if (o.notify) this.live.on.skillEffect.next({ action: this.action, amount: this.amount });
    if (o.checkReloads) this.live.on.checkReloads.next();
    this.runs++;
  }
  undo(): void {
    this.undoing?.end?.();
    this.undoing = null;
  }
  protected abstract activate(): void;

  /** GetEffectValue (0x4360268): the number, after any 特性 that multiplies it; the effect's default when the data has none */
  protected num(type: string): number {
    const d = this.data.d[type];
    if (!d) return DEFAULTS[type] ?? 0;
    const b = this.skill.card.paramBuffs.get(paramKey(d[2]!));
    return b ? ceilToInt(b.apply(d[1])) : d[1];
  }
  protected has(type: string): boolean {
    return type in this.data.d;
  }
  protected list(type: string): number[] {
    return this.data.p?.[type] ?? [];
  }
  /** NumToValue (0x435FF84) */
  protected value(type: string): number {
    return f(f(this.num(type)) / SKILL_RATE);
  }
  /** GetCorrectionMoodValue (0x43601A4) for a detail with a target mood, 0 without one */
  protected moodBonus(type: string): number {
    const target = this.data.d[type]?.[0] ?? 0;
    if (target < 1) return 0;
    const mood = f(this.live.mood);
    const k = f(f(this.num(type)) / MOOD_RATE);
    if (target === 1) return mood > 0 ? f(k * mood) : 0;
    if (target === 2) return f(f(f(Math.abs(mood)) * k) * 0.5);
    return mood < 0 ? f(k * -mood) : 0;
  }
  /** スキル効果 bonuses (SkillBoost), the last step of most effects */
  protected boosted(v: number): number {
    return this.live.boosts.apply(Action.SkillBoost, this.skill.card.def, v);
  }
  /** EndEffectByDisplayTime (0x43606F4) */
  protected endAfter(lasts: number, time: number, off: Disposables, end: () => void): void {
    if (this.invoke === Action.HandPermanent || this.invoke === Action.EffectInduce) return;
    if (lasts === Lasts.Msec) {
      let left = milliSecToSec(time);
      off.add(this.live.on.update.subscribe((dt) => {
        left = f(left - dt);
        if (left <= 0) end();
      }));
    } else if (lasts === Lasts.Section) {
      let left = time;
      off.add(this.live.on.sectionChange.subscribe(() => {
        if (--left <= 0) end();
      }));
    }
  }
}

/**
 * DefaultDetailList: what each effect class's constructor fills in for a detail its data leaves out. The others are 0, and
 * every default's target mood is 0 (none).
 */
const DEFAULTS: Record<string, number> = {
  HEART_CALC_TYPE: 1, HEART_DISPLAY_TIME_TYPE: 1, HEART_DISPLAY_TIME: 1000, // 0x4382A94
  RECOVER_MENTAL_NUM_TYPE: 1,
  MENTAL_BARRIER_TYPE: 1, MENTAL_BARRIER_ENDURANCE_TYPE: 1, MENTAL_BARRIER_DISPLAY_TIME_TYPE: 1,
  ADD_VOLTAGE_NUM_TYPE: 1,
  HEART_UP_CALC_TYPE: 1, HEART_UP_DISPLAY_TIME_TYPE: 1, // 0x4396400
  CARD_MOVE_TYPE: 1,
  CHANGE_HAND_CARD_COUNT_CALC_TYPE: 1, CHANGE_HAND_CARD_COUNT_DISPLAY_TIME_TYPE: 3,
  TOKEN_CARD_CARD_COUNT: 1, // 0x43A8768
  PROXY_SKILL_ABSORB_LIMIT: 1, PROXY_SKILL_ABSORB_PERIOD_TYPE: 1, PROXY_SKILL_INDUCE_TIMING: 1, PROXY_SKILL_INDUCE_CONDITION: 1,
  PROXY_SKILL_INDUCE_POWER_TYPE: 1,
  CHANGE_BEAT_HEART_VALUE_CALC_TYPE: 1, CHANGE_BEAT_HEART_VALUE_DISPLAY_TIME_TYPE: 1,
  CHANGE_MOOD_VALUE_CALC_TYPE: 1, CHANGE_MOOD_VALUE_DISPLAY_TIME_TYPE: 1,
};

/** RemoveLevelFromDetailsId (0x4310828): a detail's id without its skill level's two digits */
export const paramKey = (id: number) => (id % 100) + Math.trunc(id / 10000) * 10000;

/** 1: hearts, so many beats' worth or a set number (QuestLiveAddHeartSkill 0x4382EC0) */
class GetHeart extends Effect {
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

/** 5: mental, a share of the maximum (QuestLiveRecoverMentalSkill 0x43A1CD4) */
class RecoverMental extends Effect {
  protected activate(): void {
    const v = f(this.value("RECOVER_MENTAL_NUM") + this.moodBonus("RECOVER_MENTAL_BONUS_MOOD"));
    const up = this.live.boosts.apply(
      Action.RecoverMental, this.skill.card.def, f(Math.ceil(f(f(v + this.addValue) * this.multiply)) * this.power));
    const p = { calc: 1 as const, value: toFactor(this.boosted(Math.ceil(up))), amount: 0 };
    this.live.on.mentalAdd.next(p);
    this.amount = p.amount;
  }
}

/** 7: stops or slows the loss of mental (QuestLiveMentalBarrierBuffSkill 0x439C40C) */
class MentalBarrierBuff extends Effect {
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
    const inHand = this.invoke === Action.EffectInduce || this.invoke === Action.HandPermanent;
    const b = {
      kind, attenuation: toFactor(slow), endurance, used: 0, limit: 0, ended: false,
      lasts: inHand ? Lasts.FullEnd : this.num("MENTAL_BARRIER_DISPLAY_TIME_TYPE"), time: this.num("MENTAL_BARRIER_DISPLAY_TIME"),
    };
    on.mentalBarrier.next(b);
    if (endType !== 3 && b.endurance === 0) return;
    this.amount = b.endurance;
    if (this.undoing) this.undoing.end = () => (b.ended = true);
  }
}

/** 10: voltage points (QuestLiveAddVoltageSkill 0x43861EC) */
class AddVoltage extends Effect {
  protected activate(): void {
    const v = f(this.value("ADD_VOLTAGE_NUM") + this.moodBonus("ADD_VOLTAGE_BONUS_MOOD"));
    const up = this.live.boosts.apply(
      Action.AddVoltage, this.skill.card.def, f(Math.ceil(f(f(v + this.addValue) * this.multiply)) * this.power));
    if (this.num("ADD_VOLTAGE_NUM_TYPE") !== 1) return;
    const p = { calc: 0 as const, value: Math.ceil(this.boosted(Math.ceil(up))), applyBuff: true, induce: true, absorb: true, amount: 0 };
    this.live.on.voltageAdd.next(p);
    this.amount = p.amount;
  }
}

/** 13: puts the hand back and draws as many again (QuestLiveReshuffleSkill 0x43A53F8) */
class Reshuffle extends Effect {
  protected activate(): void {
    this.live.on.reshuffle.next({
      to: this.num("RESHUFFLE_STASH_TYPE") !== 1 ? Board.Graveyard : Board.Deck,
      reload: this.num("RESHUFFLE_RECOVERY_TYPE") === 1, keepReloads: true, by: this.skill.card,
    });
    this.skill.card.reshuffled = true;
  }
}

/** 14: AP (QuestLiveRecoverSkillGaugeSkill 0x43A21E8) */
class RecoverAP extends Effect {
  protected activate(): void {
    const v = f(this.value("RECOVER_AP_NUM_BASE") + this.moodBonus("RECOVER_AP_NUM_BONUS_MOOD"));
    this.amount = this.live.ap.add(Math.trunc(this.boosted(f(f(f(v + this.addValue) * this.multiply) * this.power))));
  }
}

/** 16: later hearts from skills go up by a percentage (QuestLiveHeartUpBuffSkill 0x4396B50) */
class HeartUp extends Effect {
  protected activate(): void {
    if (this.num("HEART_UP_CALC_TYPE") !== 1) return;
    const { boosts, on } = this.live;
    const v = f(f(f(this.moodBonus("HEART_UP_NUM_BONUS_MOOD") + this.value("HEART_UP_NUM_BASE")) + this.addValue) * this.multiply);
    const uses = this.num("HEART_UP_DISABLED_TYPE") === 1;
    let left = this.num("HEART_UP_DISABLED");
    const off = new Disposables();
    const undo = this.undoing;
    const end = () => {
      if (undo) undo.end = null;
      off.dispose();
      boosts.remove(Action.GetHeart, b);
    };
    const b = boosts.add(Action.GetHeart, {
      target: this.num("HEART_UP_TARGET_TYPE"), targetId: this.num("HEART_UP_TARGET_ID"), series: null,
      buff: new Buff(BuffType.Multiply2, Math.ceil(this.boosted(Math.ceil(v))), BuffGroup.Skill),
      used: () => {
        if (uses && --left <= 0) end();
      },
    });
    const lasts = this.num("HEART_UP_DISPLAY_TIME_TYPE");
    if (this.invoke !== Action.HandPermanent && this.invoke !== Action.EffectInduce) {
      if (lasts === Lasts.Msec) {
        let sec = f(f(this.num("HEART_UP_DISPLAY_TIME")) / 1000);
        off.add(on.update.subscribe((dt) => {
          sec = f(sec - dt);
          if (sec <= 0) end();
        }));
      } else if (lasts === Lasts.Section) {
        let n = this.num("HEART_UP_DISPLAY_TIME");
        off.add(on.sectionChange.subscribe(() => {
          if (--n <= 0) end();
        }));
      }
    }
    if (undo) undo.end = end;
  }
}

/** 19: where the card goes once its skill is done (QuestLiveCardMoveSkill 0x4389D5C) */
class CardMove extends Effect {
  protected activate(): void {
    this.skill.card.setAfterUse(this.num("CARD_MOVE_TYPE") !== 1 ? Board.Exclusion : Board.Deck);
  }
}

/** 20: a bigger or smaller hand for a while (QuestLiveChangeHandCardCountSkill 0x438C9F8) */
class ChangeHandCardCount extends Effect {
  protected activate(): void {
    const n = ceilToInt(this.boosted(ceilToInt(f(f(this.addValue + f(this.num("CHANGE_HAND_CARD_COUNT_NUM"))) * this.multiply))));
    if (this.num("CHANGE_HAND_CARD_COUNT_CALC_TYPE") === 1) {
      const p = { n, amount: 0 };
      this.live.on.handAdd.next(p);
      if (p.amount === 0) return;
      this.skill.card.handChanged = true;
      this.skill.card.handChangeUp = p.amount >= 0;
      this.amount = p.amount;
    }
    const off = new Disposables();
    const undo = this.undoing;
    const end = () => {
      if (undo) undo.end = null;
      off.dispose();
      this.live.on.handAddEnd.next(-n);
    };
    this.endAfter(this.num("CHANGE_HAND_CARD_COUNT_DISPLAY_TIME_TYPE"), this.num("CHANGE_HAND_CARD_COUNT_DISPLAY_TIME"), off, end);
    if (undo) undo.end = end;
  }
}

/** 28: adds ドレスカード to the deck (QuestLiveTokenCardSkill 0x43A8934, CardData.CreateCardDataForTokenCard 0x42E9D74) */
class TokenCard extends Effect {
  protected activate(): void {
    const v = (k: string, none: number) => (this.has(k) ? this.data.d[k][1] : none);
    const level = this.skill.level;
    const series = this.list("TOKEN_CARD_SERIES_ID");
    const key = (s: number, l: number) => (s ? this.live.skillKey(s, l) : null);
    const def = {
      id: v("TOKEN_CARD_RESOURCE_ID", 0), series: 0, name: "", chara: 0, rarity: 0, mood: v("TOKEN_CARD_MOOD_TYPE", 1), style: v("TOKEN_CARD_STYLE_TYPE", 1),
      bp: 0, smile: 0, pure: 0, cool: 0, mental: 0, tokenSeries: series,
      skill: key(v("TOKEN_CARD_SKILL_CARD_SKILL_SERIES_ID", 0), level), ability: key(v("TOKEN_CARD_ABILITY_CARD_SKILL_SERIES_ID", 0), 1),
    };
    const count = this.num("TOKEN_CARD_CARD_COUNT");
    if (!this.skill.inTokenGroup) {
      const n = Math.min(this.live.tokenCount(this.skill.card.def, count, series), this.live.deck.room);
      if (n >= 1) this.live.addTokens(def, n);
      this.amount = n;
    } else if (count >= 1 && this.live.deck.room >= 1) (this.skill.tokens ??= []).push({ def, count, series });
  }
}

/** 46: the card stays on the stage taking in effects, and does its own once it has enough (QuestLiveProxySkill 0x439F1D4) */
class ProxySkill extends Effect {
  readonly children = this.list("PROXY_SKILL_INDUCE_EFFECT_PARAMS_ID").map((id) => createEffect(this.live, this.skill, id, Action.ProxySkill));
  protected activate(): void {
    const { proxy, on } = this.live;
    const limit = this.num("PROXY_SKILL_ABSORB_LIMIT");
    const kinds = this.list("PROXY_SKILL_ABSORB_EFFECT_PARAMS_ID");
    const amounts = this.list("PROXY_SKILL_ABSORB_AMOUNT_PARAMS_ID");
    const period = this.num("PROXY_SKILL_ABSORB_PERIOD_TYPE");
    let left = this.num("PROXY_SKILL_ABSORB_PERIOD_PARAM");
    const timing = this.num("PROXY_SKILL_INDUCE_TIMING");
    const condition = this.num("PROXY_SKILL_INDUCE_CONDITION");
    const powerType = this.num("PROXY_SKILL_INDUCE_POWER_TYPE");
    const powerParam = this.num("PROXY_SKILL_INDUCE_POWER_PARAM");
    // the game's own checks: with no end to wait for, it has to go off when it's full
    if (!kinds.length || kinds.length !== amounts.length || (period === Lasts.FullEnd ? timing !== 1 : left <= 0)) return;

    const off = new Disposables();
    const { card } = this.skill;
    const finish = () => {
      info.force = null;
      off.dispose();
      proxy.remove(info);
      card.finishUse();
    };
    const induce = () => {
      info.force = null;
      let power = 1;
      if (powerType === 3) for (const k of info.kinds) power = f(power * (k.total && k.target ? f(f(k.total) / f(k.target)) : 0));
      for (const e of this.children) {
        const i = kinds.indexOf(e.action);
        if (powerType === 3) e.run({ multiply: power, checkReloads: true });
        else if (i < 0 || powerType === 1) e.run({ checkReloads: true });
        else e.run({ add: info.kinds[i].total, multiply: f(f(powerParam) / SKILL_RATE), checkReloads: true });
      }
      finish();
    };
    const check = (periodOver: boolean) => {
      if (info.ended) return;
      if (timing === 1 || condition === 2) {
        const short = info.kinds.some((k) => !proxy.full(info, k));
        if (short && !periodOver) return;
        info.ended = true;
        if (short) return finish();
      } else info.ended = true;
      if (timing === 3 || (timing !== 1 && period === 2)) off.add(on.sectionStart.subscribe(induce));
      else induce();
    };
    const info: AbsorbInfo = {
      card, limited: limit === 1 || limit === 3, absolute: limit === 3 || limit === 4, ended: false,
      kinds: kinds.map((action, i) => ({ action, target: amounts[i], total: 0 })),
      absorbed: timing === 1 ? () => check(false) : null, force: induce,
    };
    card.setAfterUse(Board.Proxy);
    proxy.add(info);
    if (period === Lasts.Msec) {
      let sec = milliSecToSec(left);
      off.add(on.update.subscribe((dt) => {
        sec = f(sec - dt);
        if (sec <= 0) check(true);
      }));
    } else if (period === Lasts.Section)
      off.add(on.sectionChange.subscribe(() => {
        if (--left <= 0) check(true);
      }));
    else if (period === 4 || period === 5)
      off.add(on.useSkill.subscribe((u) => {
        if (u.skill === this.skill) return;
        left -= period === 4 ? 1 : u.cost;
        if (left <= 0) check(true);
      }));
  }
}

/** 47: each beat's hearts go up or down (QuestLiveChangeBeatHeartValueSkill 0x438B3C0) */
class ChangeBeatHeartValue extends Effect {
  protected activate(): void {
    let v = f(f(f(this.moodBonus("CHANGE_BEAT_HEART_VALUE_BONUS_MOOD") + this.value("CHANGE_BEAT_HEART_VALUE_NUM")) + this.addValue) * this.multiply);
    if (v > 0) v = ceilToInt(this.boosted(v));
    const type = [BuffType.Add, BuffType.Multiply, BuffType.Fixed][this.num("CHANGE_BEAT_HEART_VALUE_CALC_TYPE") - 1];
    const b = new Buff(type, v, BuffGroup.Skill);
    const off = new Disposables();
    const undo = this.undoing;
    const end = () => {
      if (undo) undo.end = null;
      off.dispose();
      this.live.on.beatHeartBuffEnd.next(b);
    };
    this.live.on.beatHeartBuff.next(b);
    if (undo) undo.end = end;
    this.endAfter(this.num("CHANGE_BEAT_HEART_VALUE_DISPLAY_TIME_TYPE"), this.num("CHANGE_BEAT_HEART_VALUE_DISPLAY_TIME"), off, end);
  }
}

/** 48: moves the mood (QuestLiveChangeMoodValueSkill 0x4390BDC) */
class ChangeMoodValue extends Effect {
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
    if (this.invoke !== Action.HandPermanent && this.invoke !== Action.EffectInduce) {
      if (lasts === Lasts.Msec) until = Math.min(until, f(f(f(time) / 1000) + live.songTime));
      if (lasts === Lasts.Section) until = live.sectionTimes[time + live.section - 1] ?? until;
    }
    const b: MoodOrderBuff = { buff: new Buff(type, v, BuffGroup.Skill), start: live.songTime, end: until };
    if (!live.changeMood(b, absorb)) return;
    const off = new Disposables();
    const undo = this.undoing;
    const end = () => {
      if (undo) undo.end = null;
      off.dispose();
      live.moodValue.removeOrder(b);
    };
    if (undo) undo.end = end;
    this.endAfter(lasts, time, off, end);
  }
}

/** 905: runs another effect as the card is used, up to so many times (QuestLiveUseInduceAbility 0x4382A10) */
class UseInduce extends Effect {
  readonly child = childOf(this, "USE_INDUCE_EFFECT_ID1", Action.UseInduce);
  protected activate(): void {
    const limit = this.num("USE_INDUCE_LIMIT_NUM");
    if (!this.child || (limit !== 0 && limit <= this.child.runs)) return;
    this.child.run();
  }
}

function childOf(e: Effect, detail: string, invoke: number): Effect | null {
  const id = e.data.d[detail]?.[1];
  return id && e.live.set.effects[id] ? createEffect(e.live, e.skill, id, invoke) : null;
}

/** QuestLiveSkillModel.CreateSkillEffect (0x4361300): what each action is, for the ones ported so far */
const EFFECTS: Record<number, new (live: Live, skill: SkillModel, id: number, data: EffectData, invoke: number) => Effect> = {
  [Action.GetHeart]: GetHeart,
  [Action.RecoverMental]: RecoverMental,
  [Action.MentalBarrier]: MentalBarrierBuff,
  [Action.AddVoltage]: AddVoltage,
  [Action.Reshuffle]: Reshuffle,
  [Action.RecoverAP]: RecoverAP,
  [Action.HeartUp]: HeartUp,
  [Action.CardMove]: CardMove,
  [Action.ChangeHandCardCount]: ChangeHandCardCount,
  [Action.TokenCard]: TokenCard,
  [Action.ProxySkill]: ProxySkill,
  [Action.ChangeBeatHeartValue]: ChangeBeatHeartValue,
  [Action.ChangeMoodValue]: ChangeMoodValue,
  [Action.UseInduce]: UseInduce,
};
export const isPorted = (action: number) => action in EFFECTS;

export function createEffect(live: Live, skill: SkillModel, id: number, invoke = 0): Effect {
  const data = live.set.effects[id];
  if (!data) throw new Error(`no effect ${id} in the data`);
  const C = EFFECTS[data.a];
  if (!C) throw new Error(`${actionName(data.a)} (effect ${id}, ${skill.data.name}) isn't ported yet, so this deck can't be played`);
  return new C(live, skill, id, data, invoke);
}

import type { Live } from "./live.ts";
import type { SkillModel } from "./cards.ts";
import type { EffectData } from "./data.ts";
import { Action, Lasts, actionName } from "./actions.ts";
import type { Boost } from "./proxy.ts";
import { Disposables } from "./events.ts";
import { ceilToInt, f, milliSecToSec } from "./num.ts";

/** QuestLiveSkillEffectBase.SKILL_RATE / MOOD_RATE / FACTOR_RATE (its static constructor, 0x4360994) */
export const SKILL_RATE = 10000;
export const MOOD_RATE = 10000;
/** ValueToFactor and FactorToValue */
export const toFactor = (percent: number) => f(f(percent) / 100);
export const toPercent = (factor: number) => f(f(factor) * 100);
/** NumToValue (0x435FF84) */
export const toValue = (n: number) => f(f(n) / SKILL_RATE);

/** QuestLiveSkillEffectBase.SkillEffectDeactivator: how to end an effect early */
export interface Undo {
  end: (() => void) | null;
}
/** SkillDeactivate: runs the way to end it, if it still has one */
export const undo = (u: Undo | null | undefined) => u?.end?.();

/** SkillActivateAndNotify's arguments (0x435FC94) */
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
  protected notify = false;
  protected checkReloads = false;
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
  /** Runs it; with `undo` the way to end it early comes back */
  run(o: RunOptions = {}): Undo | null {
    const u: Undo | null = (this.undoing = o.undo ? { end: null } : null);
    this.addValue = f(o.add ?? 0);
    this.multiply = f(o.multiply ?? 1);
    this.power = f(o.power ?? 1);
    this.amount = 0;
    this.notify = !!o.notify;
    this.checkReloads = !!o.checkReloads;
    this.activate();
    if (o.notify) this.live.on.skillEffect.next({ action: this.action, amount: this.amount });
    if (o.checkReloads) this.live.on.checkReloads.next();
    this.runs++;
    return u;
  }
  undo(): void {
    undo(this.undoing);
    this.undoing = null;
  }
  /** ResetActivateCount and ResetSkillEffect */
  reset(): void {
    this.runs = 0;
  }
  protected abstract activate(): void;

  /** GetEffectValue (0x4360268): the number, after any 特性 that multiplies it; the effect's default when the data has none */
  num(type: string): number {
    const d = this.data.d[type];
    if (!d) return DEFAULTS[type] ?? 0;
    const b = this.skill.card.paramBuffs.get(paramKey(this.id * 10 + d[2]!));
    return b ? ceilToInt(b.apply(d[1])) : d[1];
  }
  protected has(type: string): boolean {
    return type in this.data.d;
  }
  /** GetDetailParams: the list a detail names, or null */
  protected list(type: string): number[] {
    return this.data.p?.[type] ?? [];
  }
  protected listOrNull(type: string): number[] | null {
    return this.data.p?.[type] ?? null;
  }
  protected value(type: string): number {
    return toValue(this.num(type));
  }
  /** GetCorrectionMoodValue (0x43601A4) for a detail with a target mood, 0 without one */
  protected moodBonus(type: string): number {
    const target = this.data.d[type]?.[0] ?? 0;
    return target < 1 ? 0 : this.moodFor(target, this.num(type));
  }
  protected moodFor(target: number, n: number): number {
    const mood = f(this.live.mood);
    const k = f(f(n) / MOOD_RATE);
    if (target === 1) return mood > 0 ? f(k * mood) : 0;
    if (target === 2) return f(f(f(Math.abs(mood)) * k) * 0.5);
    return mood < 0 ? f(k * -mood) : 0;
  }
  /** スキル効果 bonuses (SkillBoost), the last step of most effects */
  protected boosted(v: number): number {
    return this.live.boosts.apply(Action.SkillBoost, this.skill.card.def, v);
  }
  /** an in-hand 特性's effect ends with it: HandPermanent and EffectInduce have no time of their own */
  protected get lastsWithCard(): boolean {
    return this.invoke === Action.HandPermanent || this.invoke === Action.EffectInduce;
  }
  /** a 〜2 of 0 sections: most classes do nothing at all */
  protected noTime(lasts: string, time: string): boolean {
    return this.num(lasts) === Lasts.Section && this.num(time) === 0;
  }
  /** EndEffectByDisplayTime (0x43606F4) */
  protected endAfter(lasts: number, time: number, off: Disposables, end: () => void): void {
    if (this.lastsWithCard) return;
    countDown(this.live, lasts, time, off, end);
  }
  /**
   * The shape every lasting effect has: `start` puts it in place; it ends once, by its time, by being undone or when
   * something calls what's returned.
   */
  protected lasting(lasts: string, time: string, stop: () => void): { end: () => void; off: Disposables } {
    const off = new Disposables();
    const u = this.undoing;
    const end = () => {
      if (u) u.end = null;
      off.dispose();
      stop();
    };
    this.endAfter(this.num(lasts), this.num(time), off, end);
    if (u) u.end = end;
    return { end, off };
  }
}

/** the two ways a time is given: milliseconds of the song, or section changes */
export function countDown(live: Live, lasts: number, time: number, off: Disposables, end: () => void): void {
  if (lasts === Lasts.Msec) {
    let left = milliSecToSec(time);
    off.add(live.on.update.subscribe((dt) => {
      left = f(left - dt);
      if (left <= 0) end();
    }));
  } else if (lasts === Lasts.Section) {
    let left = time;
    off.add(live.on.sectionChange.subscribe(() => {
      if (--left <= 0) end();
    }));
  }
}

/**
 * DefaultDetailList: what each effect class's constructor fills in for a detail its data leaves out. The others are 0, and
 * every default's target mood is 0 (none).
 */
const DEFAULTS: Record<string, number> = {
  HEART_CALC_TYPE: 1, HEART_DISPLAY_TIME_TYPE: 1, HEART_DISPLAY_TIME: 1000, // 0x4382A94
  LOVE_UP_CALC_TYPE: 1, LOVE_DISPLAY_TIME_TYPE: 1, LOVE_DISPLAY_TIME: 10000,
  BP_UP_DISPLAY_TIME_TYPE: 1,
  RECOVER_MENTAL_NUM_TYPE: 1,
  REGEN_MENTAL_TYPE: 1, REGEN_MENTAL_INTERVAL_TYPE: 1, REGEN_MENTAL_DISPLAY_TIME_TYPE: 1,
  MENTAL_BARRIER_TYPE: 1, MENTAL_BARRIER_ENDURANCE_TYPE: 1, MENTAL_BARRIER_DISPLAY_TIME_TYPE: 1,
  ADD_VOLTAGE_NUM_TYPE: 1,
  REGEN_VOLTAGE_TYPE: 1, REGEN_VOLTAGE_INTERVAL_TYPE: 1, REGEN_VOLTAGE_DISPLAY_TIME_TYPE: 1,
  BRANCH_TYPE: 1,
  CARD_SEARCH_TYPE: 1,
  HEART_UP_CALC_TYPE: 1, HEART_UP_DISPLAY_TIME_TYPE: 1, // 0x4396400
  CHANGE_AP_CONDITION_TYPE: 1, CHANGE_AP_DISPLAY_TIME_TYPE: 1,
  CHANGE_PARAM_VALUE_CALC_TYPE: 1, CHANGE_PARAM_VALUE_BASE_NUM: 10000,
  CARD_MOVE_TYPE: 1,
  CHANGE_HAND_CARD_COUNT_CALC_TYPE: 1, CHANGE_HAND_CARD_COUNT_DISPLAY_TIME_TYPE: 3,
  CHANGE_AP_INCREASE_SPEED_CALC_TYPE: 1, CHANGE_AP_INCREASE_SPEED_DISPLAY_TIME_TYPE: 3,
  CONVERT_VOLTAGE_UP_CONVERT_TYPE: 1, CONVERT_VOLTAGE_UP_CONVERT_DISPLAY_TIME_TYPE: 1, CONVERT_VOLTAGE_UP_DISPLAY_TIME_TYPE: 1,
  MENTAL_HEART_INDUCE_HEART_DISPLAY_TIME_TYPE: 1, MENTAL_HEART_INDUCE_DISPLAY_TIME_TYPE: 1,
  COMBO_INDUCE_AP_POWER: 10000, COMBO_INDUCE_DISPLAY_TIME_TYPE: 3,
  CHANGE_HEART_LIMIT_CALC_TYPE: 1, CHANGE_HEART_LIMIT_DISPLAY_TIME_TYPE: 1,
  STOP_VOLTAGE_INCREASE_DISPLAY_TIME_TYPE: 1,
  GET_ADDITIONAL_HEART_DISPLAY_TIME_TYPE: 1,
  TOKEN_CARD_CARD_COUNT: 1, // 0x43A8768
  CHANGE_DECK_AP_TARGET_RANGE: 1, CHANGE_DECK_AP_TARGET_TYPE: 1,
  LOVE_UP_ADDITIONAL_BUFF_CALC_TYPE: 1, LOVE_UP_ADDITIONAL_BUFF_DISPLAY_TIME_TYPE: 1,
  ADD_VOLTAGE_ADDITIONAL_BUFF_CALC_TYPE: 1, ADD_VOLTAGE_ADDITIONAL_BUFF_DISPLAY_TIME_TYPE: 1,
  RECOVER_MENTAL_ADDITIONAL_BUFF_CALC_TYPE: 1, RECOVER_MENTAL_ADDITIONAL_BUFF_DISPLAY_TIME_TYPE: 1,
  MENTAL_BARRIER_ADDITIONAL_BUFF_CALC_TYPE: 1, MENTAL_BARRIER_ADDITIONAL_BUFF_DISPLAY_TIME_TYPE: 1,
  DISABLE_MENTAL_DOWN_DISPLAY_TIME_TYPE: 1,
  CHANGE_MODE_TYPE: 1,
  BOOST_TOKEN_CARD_CALC_TYPE: 2, BOOST_TOKEN_CARD_DISPLAY_TIME_TYPE: 1,
  INFINITY_GAUGE_TYPE: 1, INFINITY_GAUGE_DISPLAY_TIME_TYPE: 1,
  SKILL_COOL_TIME_DISPLAY_TIME_TYPE: 1,
  INDUCE_SKILL_EFFECT_CONDITION_TYPE: 1, INDUCE_SKILL_EFFECT_DISPLAY_TIME_TYPE: 1,
  SWITCH_TOKEN_CARD_DECK_DISPLAY_TIME_TYPE: 1,
  PROXY_SKILL_ABSORB_LIMIT: 1, PROXY_SKILL_ABSORB_PERIOD_TYPE: 1, PROXY_SKILL_INDUCE_TIMING: 1, PROXY_SKILL_INDUCE_CONDITION: 1,
  PROXY_SKILL_INDUCE_POWER_TYPE: 1,
  CHANGE_BEAT_HEART_VALUE_CALC_TYPE: 1, CHANGE_BEAT_HEART_VALUE_DISPLAY_TIME_TYPE: 1,
  CHANGE_MOOD_VALUE_CALC_TYPE: 1, CHANGE_MOOD_VALUE_DISPLAY_TIME_TYPE: 1,
  CHANGE_HEART_LIMIT_BOOST_CALC_TYPE: 2, CHANGE_HEART_LIMIT_BOOST_DISPLAY_TIME_TYPE: 1,
  CHANGE_MOOD_VALUE_BOOST_CALC_TYPE: 2, CHANGE_MOOD_VALUE_BOOST_DISPLAY_TIME_TYPE: 1,
  GENESIS_DISPLAY_TIME_TYPE: 1,
  SKILL_BOOST_TYPE: 1, SKILL_BOOST_DISPLAY_TIME_TYPE: 1,
  SPECIAL_APPEAL_TOKEN_TARGET_TYPE: 1,
  CHANGE_HAND_CARD_TO_MAX_SKILL_DISPLAY_TIME_TYPE: 3,
  RESET_SPECIAL_APPEAL_COUNT_EFFECT_TYPE: 1, RESET_SPECIAL_APPEAL_COUNT_TARGET_TYPE: 1,
  MENTAL_SHIELD_DURABILITY_TYPE: 1, MENTAL_SHIELD_DISPLAY_TIME_TYPE: 1,
  FIXED_PARAM_TARGET: 1, FIXED_PARAM_CALC_TYPE: 1, FIXED_PARAM_DURATION_TYPE: 1,
  DRAW_SUCCESS_INDUCE_BRANCH_TYPE: 1,
  ON_DRAW_INDUCE_PROBABILITY_TYPE: 3, ON_DRAW_INDUCE_PROBABILITY_NUM: 50000, ON_DRAW_INDUCE_CONDITION_TYPE: 3,
  ON_DRAW_INDUCE_CONDITION_NOT_FLAG: 1, ON_DRAW_INDUCE_CONDITION_VALUE: 1,
  HAND_INDUCE_TYPE: 2, HAND_INDUCE_LIMIT_MEMOLY_TYPE: 1,
  EFFECT_INDUCE_TARGET_EFFECT: 1, EFFECT_INDUCE_TIMING: 1,
};

/** RemoveLevelFromDetailsId (0x4310828): a detail's id without its skill level's two digits */
export const paramKey = (id: number) => (id % 100) + Math.trunc(id / 10000) * 10000;

export type EffectClass = new (live: Live, skill: SkillModel, id: number, data: EffectData, invoke: number) => Effect;
/** QuestLiveSkillModel.CreateSkillEffect (0x4361300): what each action is; effects.ts fills it in */
export const EFFECTS: Record<number, EffectClass> = {};
export const isPorted = (action: number) => action in EFFECTS;

export function createEffect(live: Live, skill: SkillModel, id: number, invoke = 0): Effect {
  const data = live.set.effects[id];
  if (!data) throw new Error(`no effect ${id} in the data`);
  const C = EFFECTS[data.a];
  if (!C) throw new Error(`${actionName(data.a)} (effect ${id}, ${skill.data.name}) isn't ported yet, so this deck can't be played`);
  return new C(live, skill, id, data, invoke);
}
/** the effect a detail names, or null */
export function childOf(e: Effect, detail: string, invoke: number): Effect | null {
  const id = e.data.d[detail]?.[1];
  return id && e.live.set.effects[id] ? createEffect(e.live, e.skill, id, invoke) : null;
}

/** Puts a boost in place until its uses run out (when it counts them); the caller ends it by time */
export function counted(limited: boolean, uses: number, end: () => void): Boost["used"] {
  let left = uses;
  return () => {
    if (limited && --left <= 0) end();
  };
}

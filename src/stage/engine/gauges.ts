import type { Live } from "./live.ts";
import type { SkillModel } from "./cards.ts";
import { Buff, BuffGroup, BuffList, BuffType, BuffValue } from "./buffs.ts";
import { Action } from "./actions.ts";
import { ceilAtFirstDecimalPlace, ceilToInt, f, milliSecToSec, toInt } from "./num.ts";
import { VOLTAGE_THRESHOLDS } from "./rules.ts";
import { toFactor } from "./effect.ts";

/**
 * QuestLiveSkillGauge (AP). A point every `ApIncrement` ms, slower for every empty side style; none while mental is down.
 * Initialize 0x432BFD4, AlterUpdate 0x432C714, AddSkillPoint 0x432C7F4, SetValue 0x432C264, UseSkillPoint 0x432C960,
 * ChangeIncreaseTime 0x432BEE8, GetCurrentIncreaseTime 0x432BF50, SetSkillInfinity 0x432CA2C, ResetSkillMax 0x432C6C0.
 */
export class SkillGauge {
  private live: Live;
  private upTime: BuffValue;
  private timer = 0;
  point = 0;
  max: number;
  /** the song's own most (SkillMaxValueOrigin) */
  readonly baseMax: number;
  private infinities = 0;

  constructor(live: Live, shortMembers: number) {
    this.live = live;
    const m = live.set.music;
    this.max = this.baseMax = m.maxAp;
    this.upTime = new BuffValue(m.apIncrement);
    this.upTime.minBase = 0;
    if (shortMembers !== 0) {
      const short = Math.min(f(f(shortMembers) * f(0.1)), f(0.95));
      this.upTime.add(new Buff(BuffType.Multiply, f(1 / f(1 - short)), BuffGroup.Deck));
    }
    this.upTime.min = this.upTime.value * 0.10000000149011612;
    live.on.sectionApMultiply.subscribe((x) => this.add(ceilToInt(f(f(this.point) * x)) - this.point));
  }
  increaseTime(): number {
    return milliSecToSec(ceilAtFirstDecimalPlace(f(this.upTime.value)));
  }
  /** A change of speed keeps the gauge's fill: the timer is scaled to the new time */
  changeSpeed(change: () => void): void {
    const before = this.increaseTime();
    change();
    const after = this.increaseTime();
    if (before > 0 && after > 0) this.timer = f(f(after / before) * this.timer);
  }
  get speed(): BuffValue {
    return this.upTime;
  }
  /**
   * The handler of OnSectionSkillGaugeTime (0x432CC5C): how much faster it gets, in percent; a card on the stage can take
   * that, and then nothing changes and it's 0.
   */
  changeTime(b: Buff): number {
    let up = f(f(b.type === BuffType.Add ? f(-b.value) / f(this.upTime.value) : f(1 - b.value)) * 100);
    if (up >= 0) {
      if (this.live.proxy.absorb(Action.ChangeAPIncreaseSpeed, ceilToInt(up))) return 0;
      up = ceilToInt(up);
    }
    this.changeSpeed(() => this.upTime.add(b));
    return up;
  }
  endChangeTime(b: Buff): void {
    this.changeSpeed(() => this.upTime.remove(b));
  }
  get infinity(): boolean {
    return this.infinities > 0 && !this.live.genesis.active;
  }
  setInfinity(on: boolean): void {
    this.infinities += on ? 1 : -1;
    if (on) {
      if (this.live.genesis.active) this.live.genesis.take(3, 500, true);
      else if (this.infinities === 1) this.point = this.max;
    } else if (!this.infinity) {
      this.infinities = 0;
      this.setValue(this.point);
    }
  }
  setMax(n: number): void {
    if (this.max === n) return;
    this.max = n;
    if (this.infinity || this.point > n) this.setValue(n);
  }
  afterGenesis(point: number): void {
    if (this.infinity) this.point = this.max;
    else this.setValue(point);
  }
  /** whether a card at this cost can be used (QuestLiveCardButton.AlterUpdate 0x42EF5C8) */
  pays(cost: number): boolean {
    return cost <= this.point || this.infinity || this.live.genesis.active;
  }
  private setValue(v: number): void {
    if (this.live.genesis.active) {
      this.live.genesis.take(3, v - this.point);
      return;
    }
    if (this.infinity) return;
    this.point = v < 0 ? 0 : Math.min(this.max, v);
  }
  update(dt: number): void {
    if (this.point >= this.max || this.live.mental.isDown) return;
    this.timer = f(this.timer + dt);
    const t = this.increaseTime();
    if (t <= 0) this.setValue(this.max);
    else
      while (this.timer > t) {
        this.timer = f(this.timer - t);
        this.add(1);
      }
  }
  add(n: number): number {
    if (n >= 0 && this.live.proxy.absorb(Action.RecoverAP, n)) return 0;
    this.setValue(this.point + n);
    return n;
  }
  use(cost: number): void {
    if (this.point >= this.max) this.timer = 0;
    this.setValue(this.point - cost);
  }
  /** how full the next point is, for the gauge */
  get fill(): number {
    const t = this.increaseTime();
    return t > 0 ? this.timer / t : 0;
  }
}

/** QuestLiveVoltageGauge.AddVoltageParam */
export interface VoltageAdd {
  calc: 0 | 1 | 2;
  value: number;
  applyBuff: boolean;
  induce: boolean;
  absorb: boolean;
  /** what was added, 0 when a card absorbed it or it became something else */
  amount: number;
  skill: SkillModel | null;
}

/** GameDefine.MENTAL_DOWN_DECREASE_VOLTAGE_LEVEL (GameDefine's static constructor) */
const MENTAL_DOWN_LEVELS = 3;

/**
 * QuestLiveVoltageGauge. One point every SongTime x BaseGainVoltage / 10000 ms; levels from StageVoltageLevelThresholds.
 * Initialize 0x432DA2C, AlterUpdate 0x432EA04, AddVoltage 0x432EAA8, SetCurrentValue 0x432DFA4, GetVoltageLevel 0x432D564,
 * OnCallbackMentalDown 0x432ED30, SetVoltageInfinity 0x432EF00, SetInfinity 0x432E718, ResetMaxVoltage 0x432E6BC.
 */
export class VoltageGauge {
  private live: Live;
  private upTime: BuffValue;
  private timer = 0;
  private stops = 0;
  private levels: [number, number][];
  /** BuffValue of the level: the base level from the points, then sections' changes */
  readonly levelValue: BuffValue;
  points = 0;
  /** the highest level the points can give, and any level there is a threshold for */
  readonly baseMax: number;
  readonly topLevel: number;
  private infinities = 0;

  constructor(live: Live) {
    this.live = live;
    const { music, stage, voltageLevels } = live.set;
    this.upTime = new BuffValue(f(f(music.songTime * stage.voltage) / 10000));
    this.upTime.minBase = 0;
    this.upTime.min = 0;
    // highest first, as StageVoltageLevelThresholdsRecordsDescending; before 4.3.0 the ten of GameDefine.VoltageThresholds
    this.levels = [...(live.rules.voltageTables ? voltageLevels : VOLTAGE_THRESHOLDS)].sort((a, b) => b[0] - a[0]);
    this.levelValue = new BuffValue(1);
    this.levelValue.minBase = 1;
    this.levelValue.min = 1;
    this.topLevel = this.levels[0][0];
    this.levelValue.maxBase = this.baseMax = this.topLevel;
    live.on.voltageAdd.subscribe((p) => {
      if (p.calc === 2) return this.setPoints(toInt(p.value));
      const v = ceilToInt(p.calc === 0 ? p.value : f(p.value * f(this.points)));
      if (live.converts.voltage(v, p.skill)) return;
      p.amount = this.add(v, p.induce, p.absorb);
    });
    // a section's: OnSectionVoltageAdd and Multiply (0x432F398, 0x432F44C)
    live.on.sectionVoltageAdd.subscribe((v) => this.gain(toInt(v), null));
    live.on.sectionVoltageMultiply.subscribe((x) => this.gain(ceilToInt(f(f(f(this.points) * x) - f(this.points))), null));
  }
  private gain(n: number, skill: SkillModel | null): void {
    if (!this.live.converts.voltage(n, skill)) this.add(n, true, true);
  }
  /** OnSkillVoltageRegenUp (0x432F290) */
  regen(v: number, skill: SkillModel): void {
    this.gain(ceilToInt(v), skill);
  }
  stop(on: boolean): void {
    this.stops = Math.max(0, this.stops + (on ? 1 : -1));
  }
  get infinity(): boolean {
    return this.infinities > 0 && !this.live.genesis.active;
  }
  setInfinity(on: boolean): void {
    this.infinities += on ? 1 : -1;
    if (on) {
      if (this.live.genesis.active) this.live.genesis.take(1, 500, true);
      else if (this.infinities === 1) this.toInfinity();
    } else if (!this.infinity) {
      this.infinities = 0;
      this.setPoints(this.threshold(10));
    }
  }
  /** the top level at once, and what that adds sets off what voltage does */
  private toInfinity(): void {
    const [level, points] = [this.baseLevel, this.points];
    this.levelValue.baseValue = this.levelValue.maxBase;
    this.setExact(this.threshold(this.baseLevel));
    let up = this.points - points;
    if (up >= 1 && this.live.converts.voltage(up, null)) up = 0;
    if (level !== this.baseLevel) this.live.on.voltageBaseLevel.next(this.baseLevel);
    if (up >= 1) this.live.on.voltageInduce.next(up);
  }
  setMax(level: number): void {
    if (this.levelValue.maxBase === level) return;
    this.levelValue.maxBase = level;
    if (this.infinity) this.toInfinity();
    else this.setPoints(this.points);
  }
  afterGenesis(points: number): void {
    if (this.infinity) this.toInfinity();
    else this.setPoints(points);
  }
  private setExact(v: number): void {
    const was = this.points;
    this.points = v;
    if (v === 0 && was !== 0) this.live.on.voltageZero.next();
  }
  private threshold(level: number): number {
    return this.levels.find((l) => level >= l[0])?.[1] ?? 0;
  }
  private setPoints(v: number): void {
    if (this.live.genesis.active) {
      this.live.genesis.take(1, v - this.points);
      return;
    }
    if (this.infinity) return;
    this.setExact(Math.max(0, v));
    const before = toInt(this.levelValue.baseValue);
    this.levelValue.baseValue = Math.max(1, this.levels.find((l) => l[1] <= v)?.[0] ?? 0);
    if (before !== toInt(this.levelValue.baseValue)) this.live.on.voltageBaseLevel.next(toInt(this.levelValue.baseValue));
  }
  increaseTime(): number {
    return milliSecToSec(ceilAtFirstDecimalPlace(f(this.upTime.value)));
  }
  changeSpeed(change: () => void): void {
    const before = this.increaseTime();
    change();
    const after = this.increaseTime();
    if (before > 0 && after > 0) this.timer = f(f(after / before) * this.timer);
  }
  get speed(): BuffValue {
    return this.upTime;
  }
  /** what the gauge writes: the level the points alone give */
  get baseLevel(): number {
    return toInt(this.levelValue.baseValue);
  }
  /** SetGauge (0x432EC68): how far to the next level */
  get fill(): number {
    const level = this.baseLevel;
    if (level >= this.levels[0][0] || this.infinity) return 1;
    const [from, to] = [this.threshold(level), this.threshold(level + 1)];
    const t = this.increaseTime();
    return (this.points - from + (t > 0 ? this.timer / t : 0)) / (to - from);
  }
  /** get_CurrentVoltageLevel (0x432D674) */
  get level(): number {
    return ceilToInt(this.levelValue.value);
  }
  update(dt: number): void {
    if (this.stops > 0) return;
    this.timer = f(this.timer + dt);
    const t = this.increaseTime();
    if (t <= 0) return this.setPoints(this.threshold(this.levelValue.maxBase));
    while (this.timer > t) {
      this.timer = f(this.timer - t);
      this.add(1, false, true);
    }
  }
  add(n: number, induce: boolean, absorb: boolean): number {
    if (n >= 0 && absorb && this.live.proxy.absorb(Action.AddVoltage, n)) return 0;
    this.setPoints(n + this.points);
    if (induce) this.live.on.voltageInduce.next(n);
    return n;
  }
  /** Three levels lost, and the points with them */
  onMentalDown(): void {
    if (this.infinity) return;
    const before = toInt(this.levelValue.baseValue);
    this.levelValue.baseValue = this.levelValue.baseValue - MENTAL_DOWN_LEVELS;
    this.levelValue.baseValue = Math.max(1, this.levelValue.baseValue);
    const now = toInt(this.levelValue.baseValue);
    if (before !== now) this.live.on.voltageBaseLevel.next(now);
    this.timer = 0;
    this.setExact(this.threshold(now));
  }
}

/** QuestLiveMentalGaugeBarrierManager.MentalBarrierParams */
export interface MentalBarrier {
  /** 1 stops the loss outright, 2 slows it */
  kind: number;
  attenuation: number;
  /** how much it takes before it ends, 0 for no end */
  endurance: number;
  used: number;
  lasts: number;
  time: number;
  limit: number;
  ended: boolean;
}

/** QuestLiveMentalGauge.RecoverMentalParam */
export interface MentalAdd {
  /** 0 points, 1 a share of the maximum */
  calc: 0 | 1;
  /** a share of what's there now instead (a stage skill's third kind) */
  ofNow?: boolean;
  value: number;
  amount: number;
}

/** QuestLiveMentalShieldManager.MentalShieldParams */
export interface Shield {
  /** 3 never wears down */
  type: number;
  lasts: number;
  time: number;
  durability: number;
  times: number;
  limit: number;
}

/**
 * QuestLiveMentalGauge. The singers' average, one point lost every SongTime x BaseUseMental / 10000 ms; at 0 it's down
 * until 60 % is back. Initialize 0x4325B20, AlterUpdate 0x4326AAC, SubMentalOne 0x43270E0, AddMental 0x4327684,
 * SetMental 0x432698C, SetMentalDown 0x4327294, RecoveryMentalDown 0x4326FAC; barriers 0x432381C, 0x4323A04, 0x43240E0;
 * shields 0x43245C4, 0x432489C; SetMentalInfinity 0x4327D5C.
 */
export class MentalGauge {
  private live: Live;
  private downTime: BuffValue;
  private timer = 0;
  private recoverTime: number;
  private recoverTo: number;
  private barriers: MentalBarrier[] = [];
  readonly max: number;
  value: number;
  isDown = false;
  /** what keeps it from going down at 0, with the song time each ends (-1 none) */
  readonly noDown: { end: number }[] = [];
  /** no going down until the whole hand has been played */
  hold = false;
  private shields: Shield[] = [];
  private infinities = 0;

  constructor(live: Live) {
    this.live = live;
    const { music, stage } = live.set;
    this.downTime = new BuffValue(f(f(music.songTime * stage.mental) / 10000));
    this.downTime.minBase = 0;
    this.downTime.min = 0;
    const avg = f(live.singers.reduce((s, p) => s + p.mental, 0) / live.singers.length);
    this.max = ceilToInt(avg);
    this.value = this.max;
    this.recoverTime = milliSecToSec(Math.floor(f(f(f(live.endTime * 1000) / 120000) * 6000)));
    this.recoverTo = ceilToInt(f(f(this.max) * f(0.6)));
    live.on.mentalAdd.subscribe((p) => {
      p.amount = this.add(ceilToInt(p.ofNow ? f(p.value * this.value) : p.calc === 0 ? p.value : f(p.value * f(this.max))));
    });
    live.on.mentalBarrier.subscribe((b) => {
      if (live.proxy.absorb(Action.MentalBarrier, ceilToInt(b.endurance))) return;
      b.endurance = ceilToInt(b.endurance);
      this.changeSpeed(() => this.addBarrier(b));
      live.on.barrierInduce.next(b.endurance !== 0 ? b.endurance : this.max);
    });
    live.on.sectionMentalAdd.subscribe((v) => {
      const n = toInt(v);
      if (n < 0) this.sub(-n);
      else this.add(n);
    });
    live.on.sectionMentalMultiply.subscribe((v) => {
      const n = ceilToInt(f(f(toInt(this.value)) * v)) - toInt(this.value);
      if (n < 0) this.sub(-n);
      else this.add(n);
    });
  }
  decreaseTime(): number {
    const slow = this.barrier(2);
    return milliSecToSec(ceilAtFirstDecimalPlace(f((slow ? slow.attenuation : 1) * f(this.downTime.value))));
  }
  changeSpeed(change: () => void): void {
    const before = this.decreaseTime();
    change();
    const after = this.decreaseTime();
    if (before > 0 && after > 0) this.timer = f(f(after / before) * this.timer);
  }
  get speed(): BuffValue {
    return this.downTime;
  }
  /** SetFillAmount (0x4326268): it runs down smoothly between points, unless a barrier holds it */
  get fill(): number {
    let v = this.isDown ? this.value : toInt(this.value);
    const t = this.decreaseTime();
    if (this.infinity) return 1;
    if (!this.isDown && !this.barrier(1) && t > 0) v -= this.timer / t;
    return v / this.max;
  }
  get percent(): number {
    return f(f(toInt(this.value)) / f(this.max));
  }

  /** the song time something set now for so long ends at; one past the last section stays to the end */
  private setLimit(b: { lasts: number; time: number; limit: number }): void {
    const now = this.live.songTime;
    if (b.lasts === 1) b.limit = f(f(b.time / 1000) + now);
    else if (b.lasts === 2) {
      const at = this.live.sectionTimes;
      let i = 0;
      while (i < at.length && !(now < at[i])) i++;
      const j = Math.max(0, b.time - 1 + i);
      if (j >= at.length) b.lasts = 3;
      else b.limit = at[j];
    }
  }
  private addBarrier(b: MentalBarrier): void {
    this.setLimit(b);
    this.barriers.push(b);
  }
  /** GetTotalRemainingEndurance (0x4323EB4) of what stops the loss: null with none up, -1 when one has no end */
  barrierLeft(): number | null {
    const list = this.barriers.filter((b) => b.kind === 1);
    if (!list.length) return null;
    if (list.some((b) => b.endurance <= 0 || b.endurance - b.used <= 0)) return -1;
    return list.reduce((s, b) => f(s + f(b.endurance - b.used)), 0);
  }
  addShield(s: Shield): void {
    this.setLimit(s);
    this.shields.push(s);
  }
  get shieldLeft(): number {
    return this.shields.reduce((s, x) => s + x.durability, 0);
  }
  /** BreakShield (0x432489C): what's left of the damage */
  private shielded(n: number): number {
    while (n >= 1 && this.shields.length) {
      const s = this.shields[0];
      if (s.durability < 1 || s.times < 0) {
        this.shields.shift();
        continue;
      }
      if (s.type === 3) return 0;
      if (s.durability > n) {
        s.durability -= n;
        if (s.times >= 1 && --s.times === 0) this.shields.shift();
        return 0;
      }
      n -= s.durability;
      this.shields.shift();
    }
    return n;
  }
  get infinity(): boolean {
    return this.infinities > 0 && !this.isDown && !this.live.genesis.active;
  }
  setInfinity(on: boolean): void {
    this.infinities += on ? 1 : -1;
    if (on) {
      if (this.live.genesis.active) this.live.genesis.take(2, 500, true);
      else if (this.infinities === 1 && !this.isDown) this.toInfinity();
    } else if (!this.infinity) {
      this.timer = 0;
      this.infinities = 0;
      this.value = this.max;
      this.setMental(this.value);
    }
  }
  private toInfinity(): void {
    this.timer = 0;
    this.value = f(this.cap);
    this.live.on.mentalChange.next(toInt(this.value));
  }
  afterGenesis(value: number): void {
    if (this.infinity) this.toInfinity();
    else if (!this.noDown.length) this.setMental(f(value));
  }
  /** OnSkillMentalRegenUp (0x43286F0): a share of the maximum */
  regen(share: number): void {
    this.add(ceilToInt(f(f(this.max) * share)));
  }
  /** CheckMentalDouble (0x4326168) and GetMaxMental: recovery can pass the maximum, up to twice it, except in 103rd and 104th songs */
  private get cap(): number {
    const term = this.live.set.music.term;
    const base = term > 999 ? Math.trunc(term / 10) : term;
    const times = base === 103 || base === 104 ? 1 : 2;
    return this.live.limits.maxMental(this.max * times, times);
  }
  /** GetActiveBarrier: of the blocking ones, a timed one first and the soonest to end; of the slowing ones, the strongest */
  private barrier(kind: number): MentalBarrier | undefined {
    if (kind !== 1) return this.barriers.filter((b) => b.kind === 2).sort((a, b) => b.attenuation - a.attenuation)[0];
    return this.barriers
      .filter((b) => b.kind === 1 && (b.endurance <= 0 || b.used < b.endurance))
      .sort((a, b) => Number(a.lasts === 3) - Number(b.lasts === 3) || a.limit - b.limit)[0];
  }
  private updateBarriers(): void {
    const now = this.live.songTime;
    for (const b of this.barriers)
      if ((b.endurance > 0 && b.used >= b.endurance) || (b.lasts !== 3 && now >= b.limit)) b.ended = true;
    this.barriers = this.barriers.filter((b) => !b.ended);
  }

  private setMental(v: number): void {
    if (this.infinity || this.live.genesis.active || (v <= 0 && this.isDown)) return;
    this.value = f(Math.min(f(this.cap), v));
    if (this.value <= 0) {
      this.value = 0;
      this.goDown();
    }
    this.live.on.mentalChange.next(toInt(this.value));
  }
  update(dt: number): void {
    this.timer = f(this.timer + dt);
    if (this.isDown) {
      this.setMental(f(this.value + f(f(f(this.recoverTo) * dt) / this.recoverTime)));
      if (toInt(this.value) >= this.recoverTo) this.recover();
    } else {
      const t = this.decreaseTime();
      if (t <= 0) this.setMental(0);
      else
        while (this.timer > t) {
          this.timer = f(this.timer - t);
          this.loseOne();
        }
      if (this.value <= 0 && !this.isDown) this.goDown();
    }
    this.changeSpeed(() => this.updateBarriers());
    this.shields = this.shields.filter((s) => s.lasts === 3 || s.limit > this.live.songTime);
  }
  private loseOne(): void {
    if (this.isDown) return;
    const b = this.barrier(1);
    if (b) {
      if (b.endurance > 0) b.used = f(b.used + 1);
      return;
    }
    if (this.infinity || this.live.genesis.take(2, -1)) return;
    this.setMental(f(this.value - 1));
  }
  private goDown(): void {
    if (this.isDown || this.live.genesis.active || this.hold || this.noDown.length) return;
    this.timer = 0;
    this.isDown = true;
    this.live.onMentalStatus(true);
  }
  private recover(): void {
    if (!this.isDown) return;
    this.timer = 0;
    this.isDown = false;
    this.live.onMentalStatus(false);
    this.live.on.afterMentalDown.next();
  }
  add(n: number): number {
    if (n >= 0) {
      if (this.live.proxy.absorb(Action.RecoverMental, n)) return 0;
    } else n = -this.shielded(-n);
    if (this.live.genesis.take(2, n)) return 0;
    if (!this.infinity) {
      if (this.value <= 0 && n >= 1 && this.noDown.length) this.timer = 0;
      const got = Math.min(n, this.cap - toInt(this.value));
      if (got !== 0) {
        this.setMental(f(this.value + f(got)));
        if (got >= 1) this.live.on.mentalRecover.next(got);
      }
    }
    this.live.on.mentalInduce.next(n);
    return n;
  }
  /** SubMental (0x432746C): a slowing barrier divides the loss, a blocking one takes it first */
  sub(n: number): void {
    if (!this.live.genesis.active) {
      const slow = this.barrier(2);
      if (slow) {
        n = toInt(f(f(n) / slow.attenuation));
        if (n < 1) return;
      }
      const b = this.barrier(1);
      if (b) {
        if (b.endurance <= 0) return;
        const left = f(b.endurance - b.used);
        if (left >= f(n)) {
          b.used = f(b.used + f(n));
          return;
        }
        b.used = b.endurance;
        n -= toInt(left);
      }
    }
    n = this.shielded(n);
    if (n < 1) return;
    this.live.genesis.take(2, -n);
    if (!this.infinity) this.setMental(f(this.value - f(n)));
  }
}

/** GameDefine.HeartRankMagnifications and HeartRankThresholds (its static constructor's arrays) */
export const HEART_RANK_LOVE = [1, 2, 2.5, 3, 3.5];
export const HEART_RANK_AT = [100, 200, 360, 720];
/** GameDefine.FlowerRankThresholds, for 開花宣言 */
export const FLOWER_RANK_AT = [100, 200, 400, 700];

/**
 * QuestLiveScoreGauge: LOVE. CalculateScore 0x4329E64, GetAddScoreMax 0x432A97C, AddScore 0x432A230. Checked against a
 * recorded play to the last digit (engine.test.mjs).
 */
export class ScoreGauge {
  private live: Live;
  readonly bonus = new BuffValue(0);
  total = 0n;

  constructor(live: Live) {
    this.live = live;
    live.playReport.keepScore(0, 0n); // Initialize (0x43290EC)
  }
  /** the handler of OnSkillScoreUp (0x432B690): what the bonus came to, 0 when a card on the stage took it */
  addBonus(b: Buff): number {
    if (b.value >= 0) {
      const taken = this.live.proxy.absorb(Action.LoveUpBuff, Math.trunc(b.value));
      b.value = f(Math.trunc(b.value));
      if (taken) return 0;
    }
    this.bonus.add(b);
    this.live.on.bonusScore.next(this.bonus.value);
    return b.value;
  }
  endBonus(b: Buff): void {
    this.bonus.remove(b);
    this.live.on.bonusScore.next(this.bonus.value);
  }
  /** what `count` hearts are worth at a heart rank; hearts that ran out or didn't fit are worth a fifth */
  worth(count: number, rank: number, lapsed: boolean): bigint {
    const { singers, bonus } = this.live;
    const appeal = singers.reduce((s, p) => s + p.appeal, 0) / singers.length;
    const love = f(f(f(bonus.love) / 10000) + 1);
    // 開花宣言's flowers add their count to the power of 1.5, in percent. As gauge × √gauge, which every browser works out the same
    // (√ and × are exactly rounded; Math.pow isn't promised to be), so a run replays alike on the Grand Prix service: rounded to a
    // float and up, it equals Mathf.Pow's for every gauge from 1 to 200,000 (2.8 million tried, 2026-12-27)
    const { gauge } = this.live.genesis;
    const flowers = gauge >= 1 ? ceilToInt(f(gauge * Math.sqrt(gauge))) : 0;
    const { rules } = this.live;
    if (rules.floatScore) {
      // 2.4.30 (0x22B3B04): all in floats, the appeals' Average over floats; a float cast to an int stops at the int's top
      // (fcvtps), an infinite one is int.MinValue and then 0
      let p = f(Math.ceil(f(f(appeal) * 120000)) * HEART_RANK_LOVE[rank]);
      p = f(p * f(count));
      p = f(p * (bonus.love >= 1 ? love : 1));
      p = f(p * f(toFactor(this.bonus.value) + 1));
      p = f((lapsed ? f(0.2) : 1) * p);
      const r = Math.ceil(p);
      return r === Infinity || !(r > 0) ? 0n : BigInt(Math.min(r, 2147483647)); // (NaN, as fcvtps, is 0)
    }
    // ValueToFactor(float) until 4.10.0 (BuffValue held floats), ValueToFactor(double) after
    const factor = (rules.floatBuffs ? toFactor(f(flowers + f(this.bonus.value))) : (flowers + this.bonus.value) / 100) + 1;
    const v = Math.ceil(
      (lapsed ? f(0.2) : 1) * (Math.ceil(appeal * 120000) * HEART_RANK_LOVE[rank] * count * (bonus.love >= 1 ? love : 1) * factor),
    );
    if (v <= 0) return 0n;
    const cap = lapsed ? 2147483647n : this.cap(count);
    const n = BigInt(v);
    return n < cap ? n : cap;
  }
  /**
   * The most one collection can add: 2^31 - 1, times what the hearts, the voltage level and the LOVE bonus allow. Older clients
   * (rules.ts): the hearts alone until 4.2.0 (2.4.40 0x22B6078, in a long), then fewer of the LOVE bonus's bands
   */
  private cap(count: number): bigint {
    const r = this.live.set.scoreCaps.find((x) => x[0] <= count && count <= x[1]);
    const { rules } = this.live;
    if (rules.heartCapOnly) return r ? BigInt(Math.ceil(Number(BigInt(r[2] + r[3] * (count - r[0])) * 2147483647n) / 10000)) : 2147483647n;
    const hearts = r ? (r[2] + r[3] * (count - r[0])) / 10000 : 1;
    const { active, gauge } = this.live.genesis;
    const voltage = active ? (gauge >= 1 ? Math.ceil(f(Math.sqrt(f(gauge * 2)))) : 0) : (this.live.voltageSetting()?.[3] ?? 0) / 10000;
    const b = rules.floatBuffs ? f(this.bonus.value) : this.bonus.value;
    let up: number;
    // 4.3.0's one band; 4.7.0 … 4.10.0's two, split at ≤ 10,000,000
    if (rules.attractBands === 1) up = Math.min(Math.sqrt(b / 1000), 100);
    else if (rules.attractBands === 2) up = Math.min(b <= 10000000 ? Math.sqrt(b / 1000) : Math.sqrt((b - 10000000) / 9000) + 100, 200);
    else if (b < 10000001) up = Math.min(Math.sqrt(b / 1000), 100);
    else if (b < 100000001) up = Math.min(Math.sqrt((b - 10000000) / 9000) + 100, 200);
    else if (b < 1000000001) up = Math.min(Math.sqrt((b - 100000000) / 90000) + 200, 300);
    // (4.10.2's four bands end here)
    else if (b < 10000000001 || rules.attractBands === 4) up = Math.min(Math.sqrt((b - 1000000000) / 900000) + 300, 400);
    else if (b < 100000000001) up = Math.min(Math.sqrt((b - 10000000000) / 9000000) * 4 + 400, 800);
    else up = Math.min(Math.sqrt((b - 100000000000) / 90000000) * 8 + 800, 1600);
    return BigInt(Math.ceil((Math.ceil(up * 10) / 10 + (hearts + voltage)) * 2147483647));
  }
  /** AddScore (0x432A230): and the play report keeps it at the song's time */
  add(v: bigint): void {
    this.total += v;
    this.live.playReport.keepScore(toInt(f(this.live.songTime * 1000)), this.total);
  }
}

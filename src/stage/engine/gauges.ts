import type { Live } from "./live.ts";
import { Buff, BuffGroup, BuffList, BuffType, BuffValue } from "./buffs.ts";
import { Action } from "./actions.ts";
import { ceilAtFirstDecimalPlace, ceilToInt, f, milliSecToSec, toInt } from "./num.ts";

/**
 * QuestLiveSkillGauge (AP). A point every `ApIncrement` ms, slower for every empty side style; none while mental is down.
 * Initialize 0x432BFD4, AlterUpdate 0x432C714, AddSkillPoint 0x432C7F4, SetValue 0x432C264, UseSkillPoint 0x432C960,
 * ChangeIncreaseTime 0x432BEE8, GetCurrentIncreaseTime 0x432BF50.
 */
export class SkillGauge {
  private live: Live;
  private upTime: BuffValue;
  private timer = 0;
  point = 0;
  max: number;

  constructor(live: Live, shortMembers: number) {
    this.live = live;
    const m = live.set.music;
    this.max = m.maxAp;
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
  private setValue(v: number): void {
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
  /** what was added, 0 when a card absorbed it */
  amount: number;
}

/** GameDefine.MENTAL_DOWN_DECREASE_VOLTAGE_LEVEL (GameDefine's static constructor) */
const MENTAL_DOWN_LEVELS = 3;

/**
 * QuestLiveVoltageGauge. One point every SongTime x BaseGainVoltage / 10000 ms; levels from StageVoltageLevelThresholds.
 * Initialize 0x432DA2C, AlterUpdate 0x432EA04, AddVoltage 0x432EAA8, SetCurrentValue 0x432DFA4, GetVoltageLevel 0x432D564,
 * OnCallbackMentalDown 0x432ED30.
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

  constructor(live: Live) {
    this.live = live;
    const { music, stage, voltageLevels } = live.set;
    this.upTime = new BuffValue(f(f(music.songTime * stage.voltage) / 10000));
    this.upTime.minBase = 0;
    this.upTime.min = 0;
    // highest first, as StageVoltageLevelThresholdsRecordsDescending
    this.levels = [...voltageLevels].sort((a, b) => b[0] - a[0]);
    this.levelValue = new BuffValue(1);
    this.levelValue.minBase = 1;
    this.levelValue.min = 1;
    this.levelValue.maxBase = this.levels[0][0];
    live.on.voltageAdd.subscribe((p) => {
      const v = p.calc === 0 ? p.value : p.calc === 1 ? f(p.value * f(this.points)) : NaN;
      if (p.calc === 2) return this.setPoints(toInt(p.value));
      p.amount = this.add(ceilToInt(v), p.induce, p.absorb);
    });
  }
  private threshold(level: number): number {
    return this.levels.find((l) => level >= l[0])?.[1] ?? 0;
  }
  private setPoints(v: number): void {
    this.points = Math.max(0, v);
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
    if (level >= this.levels[0][0]) return 1;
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
    const before = toInt(this.levelValue.baseValue);
    this.levelValue.baseValue = this.levelValue.baseValue - MENTAL_DOWN_LEVELS;
    this.levelValue.baseValue = Math.max(1, this.levelValue.baseValue);
    const now = toInt(this.levelValue.baseValue);
    if (before !== now) this.live.on.voltageBaseLevel.next(now);
    this.timer = 0;
    this.points = this.threshold(now);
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
  value: number;
  amount: number;
}

/**
 * QuestLiveMentalGauge. The singers' average, one point lost every SongTime x BaseUseMental / 10000 ms; at 0 it's down
 * until 60 % is back. Initialize 0x4325B20, AlterUpdate 0x4326AAC, SubMentalOne 0x43270E0, AddMental 0x4327684,
 * SetMental 0x432698C, SetMentalDown 0x4327294, RecoveryMentalDown 0x4326FAC; barriers 0x432381C, 0x4323A04, 0x43240E0.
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
      p.amount = this.add(ceilToInt(p.calc === 0 ? p.value : f(p.value * f(this.max))));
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
    if (!this.isDown && !this.barrier(1) && t > 0) v -= this.timer / t;
    return v / this.max;
  }
  get percent(): number {
    return f(f(toInt(this.value)) / f(this.max));
  }

  private addBarrier(b: MentalBarrier): void {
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
    this.barriers.push(b);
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
    if (v <= 0 && this.isDown) return;
    // CheckMentalDouble (0x4326168): recovery can pass the maximum, up to twice it, except in 103rd and 104th songs
    const term = this.live.set.music.term;
    const base = term > 999 ? Math.trunc(term / 10) : term;
    const cap = f(base === 103 || base === 104 ? this.max : this.max * 2);
    this.value = f(Math.min(cap, v));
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
  }
  private loseOne(): void {
    if (this.isDown) return;
    const b = this.barrier(1);
    if (b) {
      if (b.endurance > 0) b.used = f(b.used + 1);
      return;
    }
    this.setMental(f(this.value - 1));
  }
  private goDown(): void {
    if (this.isDown) return;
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
    if (n >= 0 && this.live.proxy.absorb(Action.RecoverMental, n)) return 0;
    const term = this.live.set.music.term;
    const base = term > 999 ? Math.trunc(term / 10) : term;
    const cap = base === 103 || base === 104 ? this.max : this.max * 2;
    const got = Math.min(n, cap - toInt(this.value));
    if (got !== 0) {
      this.setMental(f(this.value + f(got)));
      if (got >= 1) this.live.on.mentalRecover.next(got);
    }
    this.live.on.mentalInduce.next(n);
    return n;
  }
  /** SubMental (0x432746C): a slowing barrier divides the loss, a blocking one takes it first */
  sub(n: number): void {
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
    if (n >= 1) this.setMental(f(this.value - f(n)));
  }
}

/** GameDefine.HeartRankMagnifications and HeartRankThresholds (its static constructor's arrays) */
export const HEART_RANK_LOVE = [1, 2, 2.5, 3, 3.5];
export const HEART_RANK_AT = [100, 200, 360, 720];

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
  }
  /** what `count` hearts are worth at a heart rank; hearts that ran out or didn't fit are worth a fifth */
  worth(count: number, rank: number, lapsed: boolean): bigint {
    const { singers, bonus } = this.live;
    const appeal = singers.reduce((s, p) => s + p.appeal, 0) / singers.length;
    const love = f(f(f(bonus.love) / 10000) + 1);
    const factor = this.bonus.value / 100 + 1;
    const v = Math.ceil(
      (lapsed ? f(0.2) : 1) * (Math.ceil(appeal * 120000) * HEART_RANK_LOVE[rank] * count * (bonus.love >= 1 ? love : 1) * factor),
    );
    if (v <= 0) return 0n;
    const cap = lapsed ? 2147483647n : this.cap(count);
    const n = BigInt(v);
    return n < cap ? n : cap;
  }
  /** The most one collection can add: 2^31 - 1, times what the hearts, the voltage level and the LOVE bonus allow */
  private cap(count: number): bigint {
    const r = this.live.set.scoreCaps.find((x) => x[0] <= count && count <= x[1]);
    const hearts = r ? (r[2] + r[3] * (count - r[0])) / 10000 : 1;
    const voltage = (this.live.voltageSetting()?.[3] ?? 0) / 10000;
    const b = this.bonus.value;
    let up: number;
    if (b < 10000001) up = Math.min(Math.sqrt(b / 1000), 100);
    else if (b < 100000001) up = Math.min(Math.sqrt((b - 10000000) / 9000) + 100, 200);
    else if (b < 1000000001) up = Math.min(Math.sqrt((b - 100000000) / 90000) + 200, 300);
    else if (b < 10000000001) up = Math.min(Math.sqrt((b - 1000000000) / 900000) + 300, 400);
    else if (b < 100000000001) up = Math.min(Math.sqrt((b - 10000000000) / 9000000) * 4 + 400, 800);
    else up = Math.min(Math.sqrt((b - 100000000000) / 90000000) * 8 + 800, 1600);
    return BigInt(Math.ceil((Math.ceil(up * 10) / 10 + (hearts + voltage)) * 2147483647));
  }
  add(v: bigint): void {
    this.total += v;
  }
}

import type { Live } from "./live.ts";
import { type Buff, BuffList, BuffValue, OrderBuffList } from "./buffs.ts";
import { Action, Lasts } from "./actions.ts";
import { ceilToInt, f, milliSecToSec } from "./num.ts";

/** QuestLiveHeartController.OptionExtraHeart: hearts a skill makes */
export interface SkillHearts {
  /** a set number, or 0 to use `beats` */
  count: number;
  /** so many beats' worth */
  beats: number;
  lasts: number;
  time: number;
  power: number;
  /** what was made, 0 when a card absorbed them */
  made: number;
}

/** HeartShowLimitCount, 50 % in a new save: that share of the hearts are drawn, 50 of a batch at most (ThrowHeartMax) */
const SHOWN = 50;
const drawn = (n: number) => Math.min(Math.ceil(f(f(SHOWN * n) * f(0.01))), Math.ceil(f(f(SHOWN * 100) * f(0.01))));

/**
 * QuestLiveHeartController: hearts wait on the stage until they're collected, run out or don't fit. The game draws at
 * most 50 of a batch and keeps the rest as a count (`_hiddenHeartBatches`); here a batch is both, the same sums.
 * CreateBeatHeart 0x4333BB4, GetBeatHeartValue 0x433465C, CreateHeartInternal 0x4333D50, CreateHeartForOption 0x43343CC,
 * CollectHeart 0x4333280, AlterUpdate 0x4332E64, UpdateLifeTimeForSkill 0x43338F4, ChangeHeartLimitValue 0x4332884.
 */
export class Hearts {
  private live: Live;
  /** `single` of a batch's hearts are drawn one by one, and run out one by one: each is rounded on its own */
  private batches: { count: number; single: number; life: number }[] = [];
  private beatLife: number;
  private musicBeatPoint: number;
  readonly beatPointBuffs = new BuffList();
  readonly beatHeartBuffs = new OrderBuffList();
  readonly skillHeartBuffs = new BuffList();
  readonly limitValue = new BuffValue(100);
  private lastRatio = 1;
  cooldown = 0;
  private autoTimer = 0;

  constructor(live: Live) {
    this.live = live;
    const { music } = live.set;
    this.musicBeatPoint = f(f(music.beatPoint) / 10000);
    this.beatLife = milliSecToSec(Math.ceil(f(f(f(live.endTime * 1000) * 10000) / 120000)));
    this.limitValue.min = 0;
    this.limitValue.max = 10000000;
    const { on } = live;
    // every skill used gives the hearts on stage a little longer
    on.beforeUseSkill.subscribe(() => {
      const more = milliSecToSec(Math.ceil(f(f(f(live.endTime * 1000) * 1000) / 120000)));
      for (const b of this.batches) b.life = f(b.life + more);
    });
    on.skillHearts.subscribe((o) => this.makeForSkill(o));
    on.beatHeartBuff.subscribe((b) => this.beatHeartBuffs.add(b));
    on.beatHeartBuffEnd.subscribe((b) => this.beatHeartBuffs.remove(b));
  }
  get count(): number {
    return this.batches.reduce((s, b) => s + b.count, 0);
  }
  get limit(): number {
    return ceilToInt(this.limitValue.value);
  }

  /** One beat's hearts before rounding: each singer's beat points, raised when the mood is hers, averaged */
  beatValue(ratio = 1): number {
    const { singers } = this.live;
    const mood = this.live.mood;
    let sum = 0;
    for (const p of singers) {
      let k = 1;
      const half = p.mood === 2 ? 2 : 1;
      if (mood > 0 && p.mood !== 3) k = f(f(f(f(mood) / 100) / half) + 1);
      if (mood < 0 && p.mood !== 1) k = f(f(f(f(mood) / -100) / half) + 1);
      sum = f(sum + f(ceilToInt(f(f(f(k * p.beatPoint) * this.musicBeatPoint) * f(0.01)))));
    }
    const v = f(this.beatPointBuffs.buffValue(f(sum / f(singers.length))));
    let out = f(v * ratio);
    if (this.beatHeartBuffs.list.length > 0) out = f(this.beatHeartBuffs.buffValue(ceilToInt(out)));
    return Math.max(out, 0);
  }
  /** What the live screen shows as this beat's hearts (GetBeatHeartDisplayValue 0x4341008) */
  get beatDisplay(): number {
    return ceilToInt(this.beatValue(this.lastRatio));
  }
  beat(ratio: number): void {
    this.make(ceilToInt(this.beatValue(ratio)), this.beatLife);
    this.lastRatio = ratio;
    this.live.on.beatHeart.next();
  }
  private makeForSkill(o: SkillHearts): void {
    const v = o.count >= 1 ? f(o.count) : f(o.beats * f(ceilToInt(this.beatValue(1))));
    const n = ceilToInt(Math.ceil(this.skillHeartBuffs.buffValue(v)) * o.power);
    const life = o.lasts === Lasts.Msec ? milliSecToSec(o.time) : 9999;
    o.made = this.make(Math.max(n, 1), life);
  }
  private make(n: number, life: number): number {
    const absorbed = this.live.proxy.absorb(Action.GetHeart, n);
    if (n === 0 || absorbed) return 0;
    const over = Math.max(0, this.count + n - this.limit);
    const fits = n - over;
    if (fits > 0) this.batches.push({ count: fits, single: drawn(fits), life });
    if (over > 0) this.live.onCollect(over, this.live.heartRank, true);
    return fits;
  }
  /** The hearts still there go to the score at the rank they have together */
  collect(useCooldown: boolean): number {
    if (useCooldown && this.live.set.stage.collectCooldown) {
      if (this.cooldown > 0) return 0;
      this.cooldown = milliSecToSec(f(f(this.live.set.music.playTime) * f(1 / 256)));
    }
    const rank = this.live.heartRank;
    const n = this.count;
    this.batches = [];
    this.live.onCollect(n, rank, false);
    if (n >= 1) this.live.on.afterCollect.next(n);
    return n;
  }
  update(dt: number): void {
    if (this.cooldown > 0) this.cooldown = f(this.cooldown - dt);
    const { auto } = this.live;
    // on auto, a full enough stage is collected after 0.3 s, and hearts about to run out take the rest with them
    if (auto.collect) {
      if (this.count < auto.collectAt) this.autoTimer = 0;
      else if ((this.autoTimer = f(this.autoTimer + dt)) >= f(0.3)) {
        this.autoTimer = 0;
        this.collect(true);
      }
    }
    const rank = this.live.heartRank;
    let ranOut = false;
    for (const b of [...this.batches].reverse()) {
      b.life = f(b.life - dt);
      if (b.life < 0) {
        if (auto.collect) {
          ranOut = true;
          continue;
        }
        this.batches.splice(this.batches.indexOf(b), 1);
        for (let i = 0; i < b.single; i++) this.live.onCollect(1, rank, true);
        if (b.count > b.single) this.live.onCollect(b.count - b.single, rank, true);
      }
    }
    if (ranOut) this.collect(false);
  }
  /** A new limit; hearts past it are lost, the longest-lived kept. False when a card absorbed the rise. */
  changeLimit(b: Buff, absorb: boolean): boolean {
    const before = ceilToInt(this.limitValue.valueWithoutLimit);
    this.limitValue.add(b);
    const after = ceilToInt(this.limitValue.valueWithoutLimit);
    if (after >= before && absorb) {
      this.limitValue.remove(b);
      if (this.live.proxy.absorb(Action.ChangeHeartLimit, after - before)) return false;
      this.limitValue.add(b);
    }
    this.trim();
    return true;
  }
  endLimit(b: Buff): void {
    this.limitValue.remove(b);
    this.trim();
  }
  private trim(): void {
    let over = this.count - this.limit;
    if (over <= 0) return;
    const rank = this.live.heartRank;
    const lost = over;
    this.batches.sort((a, b) => b.life - a.life);
    while (over > 0) {
      const last = this.batches[this.batches.length - 1];
      const n = Math.min(over, last.count);
      last.count -= n;
      last.single = Math.min(last.single, last.count);
      over -= n;
      if (last.count === 0) this.batches.pop();
    }
    this.live.onCollect(lost, rank, true);
  }
}

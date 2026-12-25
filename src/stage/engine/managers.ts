import type { Live } from "./live.ts";
import type { SkillModel } from "./cards.ts";
import type { MissionRow } from "./data.ts";
import { Action } from "./actions.ts";
import { Buff, BuffGroup, BuffType } from "./buffs.ts";
import { Disposables } from "./events.ts";
import { countDown, toFactor, toValue } from "./effect.ts";
import { ceilAtFirstDecimalPlace, ceilToInt, f, toInt } from "./num.ts";

/** QuestLiveConvertManager.ConvertParam: voltage points turned into something else */
export interface Convert {
  /** 0 hearts, 1 LOVE, 2 mental, 3 a barrier */
  to: number;
  num: number;
  lasts: number;
  time: number;
  untilCollect: boolean;
  used: () => void;
}
/** QuestLiveConvertManager (ConvertVoltageUp 0x4347A54, GetHeart 0x4347C5C, LoveUpBuff 0x4347E60, RecoverMental 0x43482D8) */
export class Converts {
  private live: Live;
  readonly list: Convert[] = [];
  constructor(live: Live) {
    this.live = live;
  }
  remove(c: Convert): void {
    const i = this.list.indexOf(c);
    if (i >= 0) this.list.splice(i, 1);
  }
  /** Voltage about to be added: true when the last convert put in place took it */
  voltage(n: number, skill: SkillModel | null): boolean {
    if (n < 1) return false;
    const c = this.list[this.list.length - 1];
    if (!c) return false;
    const { boosts, on, score } = this.live;
    const up = (action: number, v: number) => (skill ? boosts.apply(action, skill.card.def, v) : v);
    const v = toValue(c.num * n);
    if (c.to === 0) {
      const count = ceilToInt(up(Action.GetHeart, toInt(ceilAtFirstDecimalPlace(v))));
      on.skillHearts.next({ count, beats: 0, lasts: c.lasts, time: c.time, power: 1, made: 0 });
    } else if (c.to === 1) {
      const b = new Buff(BuffType.Add, Math.ceil(up(Action.LoveUpBuff, Math.ceil(v))), BuffGroup.Skill);
      if (score.addBonus(b) !== 0) {
        const off = new Disposables();
        const end = () => {
          off.dispose();
          score.endBonus(b);
        };
        countDown(this.live, c.lasts, c.time, off, end);
        if (c.untilCollect) off.add(on.heartCollect.subscribe(end));
      }
    } else if (c.to === 2) {
      on.mentalAdd.next({ calc: 1, value: toFactor(Math.ceil(up(Action.RecoverMental, Math.ceil(v)))), amount: 0 });
    } else {
      on.mentalBarrier.next({
        kind: 1, attenuation: 0, endurance: ceilAtFirstDecimalPlace(v), used: 0, limit: 0, ended: false, lasts: c.lasts, time: c.time,
      });
    }
    c.used();
    return true;
  }
}

/** QuestLiveModeManager (ChangeMode 0x434B52C, ExecuteChangeMode 0x434B680): the イグニッションモード and any like it */
export class Modes {
  private live: Live;
  /** every mode the deck's cards or the stage know, and whether it's on */
  readonly state = new Map<number, boolean>();
  private queue: [number, number][] = [];
  private changing = false;
  private held = false;
  constructor(live: Live) {
    this.live = live;
  }
  /** which of a card's two skills a mode picks; -1 for one that has no mode */
  index(id: number): number {
    return id !== -1 && this.isOn(id) ? 1 : 0;
  }
  isOn(id: number): boolean {
    return this.state.get(id) ?? false;
  }
  /** 1 on, 2 off, 3 the other way (ModeChangeType) */
  change(id: number, how: number): void {
    this.queue.push([id, how]);
    if (!this.changing) this.run();
  }
  changeAll(how: number): void {
    for (const id of [...this.state.keys()]) this.change(id, how);
  }
  private run(): void {
    if (this.held) return;
    this.changing = true;
    for (let q = this.queue.shift(); q; q = this.queue.shift()) {
      const [id, how] = q;
      const on = this.state.get(id);
      if (on === undefined || (on ? how === 1 : how === 2)) continue;
      this.state.set(id, !on);
      this.live.on.modeChange.next(id);
    }
    this.changing = false;
  }
  /** while a whole hand is played, modes change only after the last card */
  hold(held: boolean): void {
    this.held = held;
    if (!held) this.run();
  }
}

/** QuestLiveIngameMissionManager (SelectMission 0x4349E70, CheckMissionClear 0x434A328): a card's own little missions */
export class Missions {
  private live: Live;
  private rows: MissionRow[] = [];
  private index = -1;
  /** seconds until the next one (OnMissionEnd 0x434A27C: 1 after a clear) */
  private wait = 0;
  active = false;
  current: MissionRow | null = null;
  target = 0;
  count = 0;
  cleared = 0;
  constructor(live: Live) {
    this.live = live;
    const { on } = live;
    on.afterCollect.subscribe((n) => this.check(1, null, n));
    on.skillEffect.subscribe((e) => this.onEffect(e.action, e.amount));
    on.useSkill.subscribe((u) => {
      if (!u.mission) this.check(3, u.skill.card.def.chara, 1);
    });
    on.voltageZero.subscribe(() => this.check(5, null, 1));
  }
  start(group: number): void {
    const rows = this.live.set.missions?.[group];
    if (!rows) throw new Error(`no mission group ${group} in the data`);
    this.rows = rows;
    this.index = -1;
    this.next();
  }
  private next(): void {
    const total = this.rows.reduce((s, r, i) => s + (i === this.index ? 0 : r.weight), 0);
    if (total > 0) {
      let left = this.live.deck.random(total);
      for (let i = 0; i < this.rows.length; i++) {
        if (i === this.index) continue;
        if (left < this.rows[i].weight) {
          this.index = i;
          break;
        }
        left -= this.rows[i].weight;
      }
    } else if (this.index === -1) {
      this.active = false;
      return;
    }
    const r = (this.current = this.rows[this.index]);
    this.target = Math.ceil(f(f(f(f(r.addParam) / 10000) * f(this.cleared + 1)) + f(r.param1)));
    this.count = 0;
    this.active = true;
    this.live.on.mission.next("new");
  }
  /** the skip button (OnButtonSkipClick 0x436B310): the next one in 2 s */
  skip(): void {
    if (!this.active || this.wait > 0) return;
    this.wait = 2;
    this.live.on.mission.next("skip");
  }
  update(dt: number): void {
    if (!this.active || this.wait <= 0) return;
    this.wait = f(this.wait - dt);
    if (this.wait <= 0) this.next();
  }
  mentalDown(): void {
    this.check(4, null, 1);
  }
  private check(type: number, param: number | null, n: number): void {
    const r = this.current;
    if (!this.active || !r || this.wait > 0 || r.type !== type || (param !== null && r.param2 !== param) || n < 0) return;
    this.count += n;
    if (this.count < this.target) return;
    this.cleared += r.rare ? 3 : 1;
    const c = f(this.cleared);
    // _scoreMultiplier is 1 outside the grand prix's bonuses
    const love = Math.ceil(f(f(f(f(f(r.addScore) / 10000) * c) * c) + f(r.baseScore)));
    this.live.score.add(BigInt(love));
    this.live.on.love.next({ amount: BigInt(love), hearts: 0, rank: 0, lapsed: false, delay: 0 });
    this.wait = 1;
    this.live.on.mission.next("clear");
  }
  /** OnSkillEffectUse (0x434A44C): what an effect counts as */
  private onEffect(action: number, amount: number): void {
    if (this.current?.type !== 2) return;
    const byAmount = [1, 2, 5, 7, 10, 14, 20, 21, 25, 28];
    if (byAmount.includes(action)) this.check(2, action, ceilToInt(amount));
    else if (action === Action.Reshuffle || action === Action.DisableMentalDown) this.check(2, action, 1);
  }
}

/** QuestLiveFixedParameterExtend (GetMaxValue 0x4348E54): the highest AP, voltage level and mental a gauge can reach */
export class Limits {
  readonly list: { target: number; calc: number; value: number }[] = [];
  private live: Live;
  constructor(live: Live) {
    this.live = live;
  }
  add(p: { target: number; calc: number; value: number }): void {
    this.list.push(p);
    this.refresh(p.target);
  }
  remove(p: { target: number; calc: number; value: number }): void {
    const i = this.list.indexOf(p);
    if (i < 0) return;
    this.list.splice(i, 1);
    this.refresh(p.target);
  }
  private refresh(target: number): void {
    if (target === 1) this.live.ap.setMax(Math.max(0, Math.min(100, this.max(1, this.live.ap.baseMax))));
    if (target === 2) this.live.voltage.setMax(this.maxVoltage(this.live.voltage.baseMax));
  }
  private max(target: number, base: number): number {
    let v = base;
    for (const p of this.list) {
      if (p.target !== target) continue;
      if (p.calc === 1) v += p.value;
      else if (p.calc === 2) v = ceilToInt(f(f(f(f(p.value) / 10000) + 1) * f(v)));
      else if (p.calc === 3) v = p.value;
    }
    return v;
  }
  private maxVoltage(base: number): number {
    const top = Math.max(1, this.live.voltage.topLevel);
    return Math.max(1, Math.min(top, this.max(2, base)));
  }
  /** GetMaxMental (0x4348D88): never past ten times the singers' own */
  maxMental(base: number, times: number): number {
    return Math.max(1, Math.min(Math.trunc((base * 10) / times), this.max(3, base)));
  }
}

/** GenesisSkillInfo */
export interface GenesisInfo {
  value: number;
}
/**
 * QuestLiveGenesisSkillManager (ActivateGenesisSkill 0x4349440, AddGenesisGauge 0x4349940) and its gauge
 * (QuestLiveGenesisSkillGauge 0x4325088): while it runs, AP, voltage and mental all go into one flower gauge.
 */
export class Genesis {
  private live: Live;
  private current: GenesisInfo | null = null;
  private others: GenesisInfo[] = [];
  private before = { ap: 0, mental: 0, voltage: 0 };
  active = false;
  /** the flower gauge */
  gauge = 0;
  constructor(live: Live) {
    this.live = live;
  }
  start(i: GenesisInfo): void {
    this.apply(i);
    if (this.active) return;
    this.active = true;
    const { ap, mental, voltage } = this.live;
    this.before = { ap: ap.point, mental: toInt(mental.value), voltage: voltage.points };
    const level = voltage.level;
    this.setGauge(0);
    // the starting flowers: 5 x (AP + voltage level) and a quarter of the mental
    this.setGauge(ceilToInt(f(f(f(this.before.mental) * 0.25) + f((ap.point + level) * 5))));
    this.live.on.genesis.next(true);
  }
  /** the strongest one counts; the rest wait for it to end */
  private apply(i: GenesisInfo): void {
    if (!this.current) this.current = i;
    else if (i.value > this.current.value) {
      this.others.push(this.current);
      this.current = i;
    } else this.others.push(i);
    this.others = this.others.filter((x) => x !== this.current).sort((a, b) => a.value - b.value);
  }
  end(i: GenesisInfo): void {
    if (this.current !== i) {
      this.others = this.others.filter((x) => x !== i);
      return;
    }
    if (!this.others.length) {
      this.active = false;
      this.current = null;
      this.gauge = 0;
      const { ap, mental, voltage } = this.live;
      ap.afterGenesis(this.before.ap);
      voltage.afterGenesis(this.before.voltage);
      mental.afterGenesis(this.before.mental);
      this.live.on.genesis.next(false);
      return;
    }
    this.current = null;
    this.apply(this.others[0]);
  }
  private setGauge(v: number): void {
    this.gauge = Math.max(0, v);
  }
  /** A change to a gauge (1 voltage, 2 mental, 3 AP) while it runs becomes flowers; false when it isn't running */
  take(gauge: number, by: number, infinity = false): boolean {
    if (!this.active || by === 0) return false;
    let n: number;
    if (infinity) n = by;
    else {
      const size = f(Math.abs(by));
      const root = f(Math.sqrt(gauge === 1 ? size : f(size * (gauge === 2 ? 0.25 : f(0.02)))));
      n = ceilToInt(f(f(size / root) * this.current!.value));
    }
    this.setGauge(this.gauge + toInt(n) * (by >= 0 ? 1 : -1));
    return true;
  }
}

/**
 * ComboInduceUI (ShowUI 0x43698B4, OnSetAp 0x4369F80, AlterUpdate 0x436A494), which is also where the game keeps the rule:
 * each named member's last AP spent, and the effect a second after all of them have one.
 */
export class Combo {
  private live: Live;
  active = false;
  members: { chara: number; ap: number }[] = [];
  private repeat = 0;
  private go: ((total: number) => void) | null = null;
  private queue: [number, number][] = [];
  private hiding = false;
  private timers: { left: number; run: () => void }[] = [];
  playing = false;
  held = false;
  constructor(live: Live) {
    this.live = live;
  }
  show(charas: number[], repeat: number, go: (total: number) => void): boolean {
    if (this.active) return false;
    this.active = true;
    this.go = go;
    this.repeat = repeat;
    this.queue = [];
    this.hiding = false;
    this.timers = [];
    this.playing = false;
    this.members = charas.map((chara) => ({ chara, ap: -1 }));
    return true;
  }
  hide(): void {
    if (this.playing) this.hiding = true;
    else this.active = false;
  }
  spent(chara: number, ap: number): void {
    if (!this.active || this.hiding) return;
    const i = this.members.findIndex((m) => m.chara === chara);
    if (i < 0) return;
    if (this.playing || this.held || this.queue.length) this.queue.push([i, ap]);
    else this.set(i, ap);
  }
  private set(i: number, ap: number): void {
    const m = this.members[i];
    if (m.ap >= 0) {
      if (this.repeat === 2) return;
      if (this.repeat === 0) for (const x of this.members) x.ap = -1;
    }
    m.ap = ap;
    if (this.members.some((x) => x.ap < 0)) return;
    this.playing = true;
    this.timers = [
      { left: 1, run: () => this.live.state === "playing" && this.go?.(this.members.reduce((s, x) => s + x.ap, 0)) },
      {
        left: 2,
        run: () => {
          this.playing = false;
          for (const x of this.members) x.ap = -1;
        },
      },
    ];
  }
  update(dt: number): void {
    for (const t of [...this.timers]) {
      t.left = f(t.left - dt);
      if (t.left > 0) continue;
      this.timers.splice(this.timers.indexOf(t), 1);
      t.run();
    }
    if (!this.active || this.playing) return;
    if (this.hiding) {
      this.active = false;
      this.hiding = false;
      return;
    }
    if (this.held) return;
    while (this.queue.length && !this.playing) this.set(...this.queue.shift()!);
  }
}


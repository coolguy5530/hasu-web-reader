import { clamp, f } from "./num.ts";

/** Buff.BuffType (dump.cs, Buff): Add, Multiply, a percentage multiply, Fixed */
export const BuffType = { Add: 0, Multiply: 1, Multiply2: 2, Fixed: 3 } as const;
/** Buff.BuffGroup: multiplies in one group add up before they multiply */
export const BuffGroup = { Deck: 0, Mastery: 1, Skill: 2, Section: 3, Grade: 4, Challenge: 5 } as const;

/** Buff (0x42E5014); `value` is a float field */
export class Buff {
  readonly type: number;
  value: number;
  readonly group: number;
  constructor(type: number, value: number, group: number) {
    this.type = type;
    this.value = f(value);
    this.group = group;
  }
  /** Buff.GetBuffValue (0x42E5054) */
  apply(v: number): number {
    if (this.type === BuffType.Add) return this.value + v;
    if (this.type === BuffType.Multiply) return this.value * v;
    if (this.type === BuffType.Fixed) return this.value;
    throw new Error(`Buff type ${this.type} has no value of its own`);
  }
}

const sumf = (list: Buff[], pick: (b: Buff) => number) => list.reduce((s, b) => f(s + pick(b)), 0);

/** MultiplyBuffList.GetBuffValue (0x42E5518): one group's multipliers add up as (x - 1), never below 0 in all */
const multiplyGroup = (list: Buff[], v: number) => f(Math.max(sumf(list, (b) => f(b.value - 1)), -1) + 1) * v;
/** MultiplyBuffList.GetBuffValue2 (0x42E53EC): percentages add up, never below -100 % */
export const multiplyPercent = (list: Buff[], v: number) => (Math.max(sumf(list, (b) => b.value), -100) * v) / 100 + v;

/** BuffList (AddBuff 0x42E5AC4, RemoveBuff 0x42E5D98, GetBuffValue 0x42E5FE4): the adds first, then each multiply group */
export class BuffList {
  protected adds: Buff[] = [];
  protected groups: { group: number; list: Buff[] }[] = [];
  onChange: (() => void) | null = null;

  add(b: Buff): Buff {
    if (b.type === BuffType.Add) this.adds.push(b);
    else if (b.type === BuffType.Multiply) {
      const g = this.groups.find((x) => x.group === b.group);
      if (g) g.list.push(b);
      else this.groups.push({ group: b.group, list: [b] });
    } else throw new Error(`BuffList can't hold buff type ${b.type}`);
    this.onChange?.();
    return b;
  }
  remove(b: Buff): void {
    const list = b.type === BuffType.Add ? this.adds : this.groups.find((x) => x.group === b.group)?.list;
    const i = list ? list.indexOf(b) : -1;
    if (i >= 0) list!.splice(i, 1);
    this.onChange?.();
  }
  get isEmpty(): boolean {
    return !this.adds.length && !this.groups.some((g) => g.list.length);
  }
  buffValue(v: number): number {
    for (const b of this.adds) v = b.apply(v);
    for (const g of this.groups) v = multiplyGroup(g.list, v);
    return v;
  }
}

/** BuffValue (0x42E7158): a base value with buffs, the base and the result each kept in a range */
export class BuffValue extends BuffList {
  private base: number;
  minBase = -Number.MAX_VALUE;
  maxBase = Number.MAX_VALUE;
  min = -Number.MAX_VALUE;
  max = Number.MAX_VALUE;
  constructor(base: number) {
    super();
    this.base = f(base);
  }
  get baseValue(): number {
    return this.base;
  }
  set baseValue(v: number) {
    this.base = clamp(v, this.minBase, this.maxBase);
    this.onChange?.();
  }
  /** get_ValueWithoutLimit (0x42E6F78) */
  get valueWithoutLimit(): number {
    return this.buffValue(this.base);
  }
  /** get_Value (0x42E6E88) */
  get value(): number {
    return clamp(this.valueWithoutLimit, this.min, this.max);
  }
}

/** OrderBuffList (GetBuffValue 0x42E6A3C): buffs of any kind, applied in the order they came */
export class OrderBuffList {
  readonly list: Buff[] = [];
  onChange: (() => void) | null = null;
  add(b: Buff): void {
    this.list.push(b);
    this.onChange?.();
  }
  remove(b: Buff): void {
    const i = this.list.indexOf(b);
    if (i >= 0) this.list.splice(i, 1);
    this.onChange?.();
  }
  buffValue(v: number): number {
    return this.list.reduce((x, b) => b.apply(x), v);
  }
}

/** MoodOrderBuff (0x42E89C4): a skill's mood change, with the song times it runs between (the mood graph's) */
export interface MoodOrderBuff {
  buff: Buff;
  start: number;
  end: number;
}

/** MoodBuffValue (GetBuffValue 0x42E7320): section buffs like any BuffValue, then the skills' in order */
export class MoodBuffValue extends BuffValue {
  readonly order: MoodOrderBuff[] = [];
  addOrder(b: MoodOrderBuff): void {
    this.order.push(b);
    this.onChange?.();
  }
  removeOrder(b: MoodOrderBuff): void {
    const i = this.order.indexOf(b);
    if (i >= 0) this.order.splice(i, 1);
    this.onChange?.();
  }
  override get valueWithoutLimit(): number {
    return this.order.reduce((v, b) => b.buff.apply(v), super.valueWithoutLimit);
  }
  override get value(): number {
    return clamp(this.valueWithoutLimit, this.min, this.max);
  }
}

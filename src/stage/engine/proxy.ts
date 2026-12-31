import type { CardModel } from "./cards.ts";
import type { CardDef } from "./data.ts";
import { type Buff, BuffType, multiplyPercent } from "./buffs.ts";
import { Action } from "./actions.ts";
import { f } from "./num.ts";

/** QuestLiveAbsorbEffectInfo */
export interface Absorbed {
  action: number;
  target: number;
  total: number;
}
/** QuestLiveAbsorbInfo (0x431A158): a card on the stage taking in effects */
export interface AbsorbInfo {
  card: CardModel;
  limited: boolean;
  absolute: boolean;
  ended: boolean;
  kinds: Absorbed[];
  absorbed: (() => void) | null;
  force: (() => void) | null;
}

/** QuestLiveProxySkillManager (AbsorbSkillEffect 0x43167FC): the first card on stage that takes an effect gets all of it */
export class Proxy {
  readonly infos: AbsorbInfo[] = [];
  add(i: AbsorbInfo): void {
    this.infos.push(i);
  }
  remove(i: AbsorbInfo): void {
    const k = this.infos.indexOf(i);
    if (k >= 0) this.infos.splice(k, 1);
  }
  /** IsTargetAmountAbsorbed (0x431A2FC): a mood target can be below 0 */
  full(i: AbsorbInfo, k: Absorbed): boolean {
    return k.action === Action.ChangeMoodValue && !i.absolute && k.target < 0 ? k.total <= k.target : k.total >= k.target;
  }
  absorb(action: number, amount: number): boolean {
    if (action !== Action.ChangeMoodValue && amount < 0) return false;
    for (const i of this.infos) {
      if (i.ended) continue;
      const k = i.kinds.find((x) => x.action === action && !(i.limited && this.full(i, x)));
      if (!k) continue;
      k.total += action === Action.ChangeMoodValue && i.absolute ? Math.abs(amount) : amount;
      i.absorbed?.();
      return true;
    }
    return false;
  }
}

/** AdditionalBuff (0x433D0F8) */
export interface Boost {
  /** 0 every card, 1 a member, 2 a unit, 3 a token series */
  target: number;
  targetId: number;
  /** token series the boosted skill must add, or null for any */
  series: number[] | null;
  buff: Buff;
  used: (() => void) | null;
}

/** QuestLiveAdditionalBuffManager (GetBuffValue 0x433D468 / 0x433D798): 次の〜効果 and 〜効果+x %, by the effect they boost */
export class Boosts {
  private byAction = new Map<number, Boost[]>();
  private isUnitMember: (unit: number, chara: number) => boolean;
  constructor(isUnitMember: (unit: number, chara: number) => boolean) {
    this.isUnitMember = isUnitMember;
  }
  add(action: number, b: Boost): Boost {
    const list = this.byAction.get(action);
    if (list) list.push(b);
    else this.byAction.set(action, [b]);
    return b;
  }
  remove(action: number, b: Boost): void {
    const list = this.byAction.get(action);
    const i = list ? list.indexOf(b) : -1;
    if (i >= 0) list!.splice(i, 1);
  }
  private find(action: number, card: CardDef, series: number[] | null): Boost[] {
    return (this.byAction.get(action) ?? []).filter((b) => {
      if (b.target === 1 && b.targetId !== card.chara) return false;
      if (b.target === 2 && !this.isUnitMember(b.targetId, card.chara)) return false;
      if (b.target === 3 && !card.tokenSeries?.includes(b.targetId)) return false;
      return !b.series || (!!series && series.some((s) => b.series!.includes(s)));
    });
  }
  /** The value with every boost that fits: adds first, then the percentages together. Each boost is told it was used. */
  apply(action: number, card: CardDef, value: number, series: number[] | null = null): number {
    if (value <= 0) return value;
    const fit = this.find(action, card, series);
    if (!fit.length) return value;
    let v = f(value);
    for (const b of fit) if (b.buff.type === BuffType.Add) v = f(b.buff.apply(v));
    const out = f(multiplyPercent(fit.filter((b) => b.buff.type === BuffType.Multiply2).map((b) => b.buff), v));
    for (const b of fit) b.used?.();
    return out;
  }
}

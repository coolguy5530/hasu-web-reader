import type { Live } from "./live.ts";
import type { CardModel } from "./cards.ts";
import { Action, Board, Draw } from "./actions.ts";
import { f, milliSecToSec } from "./num.ts";

/** UnityEngine.Random.Range(int, int): a whole number from 0 up to but not including n */
export type Rng = (n: number) => number;

/** QuestLiveDeck.CardSearchParam: 1 a skill's main effect, 2 a member, 3 a unit, 4 a token series */
export interface CardSearch {
  type: number;
  id: number;
}

/**
 * QuestLiveDeck: every card that isn't in play, and which comes next. LotNextCard 0x42F1814, RandomSelectCard 0x42F1F70,
 * GetSearchDeckCardList 0x42F1EC0 / 0x42F25E0, GetAddableCardCount 0x42F16EC.
 */
export class Deck {
  private live: Live;
  private rng: Rng;
  readonly cards: CardModel[] = [];
  readonly excluded: CardModel[] = [];
  reloads = 0;
  /** what the next draws look for, the last asked first: grade, section, skill */
  readonly searches: [CardSearch[], CardSearch[], CardSearch[]] = [[], [], []];

  constructor(live: Live, rng: Rng) {
    this.live = live;
    this.rng = rng;
  }
  get room(): number {
    return 100 - this.cards.length;
  }
  exclude(c: CardModel): void {
    const i = this.cards.indexOf(c);
    if (i < 0) return;
    this.cards.splice(i, 1);
    this.excluded.push(c);
  }
  inState(b: number): CardModel[] {
    return this.cards.filter((c) => c.board === b);
  }
  reload(): void {
    for (const c of this.inState(Board.Graveyard)) c.setBoard(Board.Deck);
  }
  next(aceFirst: boolean): CardModel | null {
    const ace = aceFirst && this.cards.find((c) => c.isAce);
    if (ace) return ace;
    // a card's 特性 can change how likely it is each time
    for (const c of [...this.cards]) {
      c.drawWeight = 10000;
      c.trigger(Action.OnDrawInduce);
    }
    let lot = this.inState(Board.Deck);
    if (lot.every((c) => c.drawWeight === 0)) {
      this.reload();
      lot = this.inState(Board.Deck);
      if (!lot.length) return null;
      this.reloads++;
    }
    const found = this.searched(lot);
    return (found && this.pick(found)) ?? this.pick(lot) ?? lot[this.rng(lot.length)];
  }
  /** By weight; a weight under 0 comes before any other card */
  private pick(cards: CardModel[]): CardModel | null {
    const list = cards.filter((c) => c.drawWeight !== 0);
    if (!list.length) return null;
    const first = list.filter((c) => c.drawWeight < 0);
    if (first.length) return first[this.rng(first.length)];
    const r = this.rng(list.reduce((s, c) => s + c.drawWeight, 0));
    let sum = 0;
    for (const c of list) {
      sum += c.drawWeight;
      if (r < sum) return c;
    }
    return null;
  }
  /** Each search is used once, found or not; grade and section ones also look in the discards */
  private searched(lot: CardModel[]): CardModel[] | null {
    for (const [list, discards] of [[this.searches[0], true], [this.searches[1], true], [this.searches[2], false]] as const) {
      const s = list.pop();
      if (!s) continue;
      const hit = lot.filter((c) => this.live.matches(c, s));
      if (hit.length) return hit;
      if (!discards) continue;
      const old = this.inState(Board.Graveyard).filter((c) => this.live.matches(c, s));
      if (old.length) return old;
    }
    return null;
  }
  random(n: number): number {
    return this.rng(n);
  }
}

type Step =
  | { do: "addCount"; n: number }
  | { do: "resetCount"; n: number }
  | { do: "checkReset" }
  | { do: "reshuffle"; to: number; reload: boolean; keepReloads: boolean; by: CardModel | null }
  | { do: "finishUse"; card: CardModel }
  | { do: "clearSearch" }
  | { do: "checkReloads" };

/** The hand never holds fewer than 3 or more than 8 (QuestLiveDeckManager.SetHandCardCount) */
export const HAND_MIN = 3;
export const HAND_MAX = 8;

/**
 * QuestLiveDeckManager: the hand, using a skill and what follows, one step at a time. ActiveSkill 0x4311B38,
 * AlterUpdate 0x4313114, DrawCard 0x4315384, SetHandCardCount 0x4314E04, ReshuffleHandCard 0x4314588,
 * AddHandCardCount 0x4314450, ResetAddHandCardCount 0x4314170, _initialCardCount 5 (constructor 0x43163D4).
 */
export class Hand {
  private live: Live;
  readonly cards: CardModel[] = [];
  /** how many it aims for; skills move it past the limits and back */
  target = 5;
  private reset = 0;
  private steps: Step[] = [];
  /** seconds until the next skill: a 256th of the song */
  private readonly baseCooldown: number;
  get cooldownLength(): number {
    return this.baseCooldown;
  }
  cooldown = 0;
  drawType: number = Draw.LiveStart;
  useCard: CardModel | null = null;

  constructor(live: Live) {
    this.live = live;
    this.baseCooldown = milliSecToSec(f(f(live.set.music.playTime) * f(1 / 256)));
    const { on } = live;
    on.reshuffle.subscribe((r) => this.steps.push({ do: "reshuffle", to: r.to, reload: r.reload, keepReloads: r.keepReloads, by: r.by }));
    on.checkReloads.subscribe(() => this.steps.push({ do: "checkReloads" }));
    on.clearSearch.subscribe(() => this.steps.push({ do: "clearSearch" }));
    on.handAdd.subscribe((p) => {
      if (p.n >= 0 && live.proxy.absorb(Action.ChangeHandCardCount, p.n)) {
        p.amount = 0;
        return;
      }
      p.amount = p.n;
      this.steps.push({ do: "addCount", n: p.n });
    });
    on.handAddEnd.subscribe((n) => this.steps.push({ do: "resetCount", n }));
  }
  get busy(): boolean {
    return this.steps.length > 0;
  }
  get ready(): boolean {
    return this.cooldown <= 0 && !this.busy;
  }

  drawInitial(): void {
    this.drawType = Draw.LiveStart;
    this.useCard = null;
    this.setCount(this.target);
  }

  /** ActiveSkill: the AP goes, the skill runs, its ability's use triggers fire, then the hand is made up again */
  use(index: number): void {
    const card = this.cards[index];
    this.cooldown = this.baseCooldown;
    card.setBoard(Board.Extra);
    const cost = card.cost;
    this.live.ap.use(cost);
    this.live.on.apSpent.next({ cost, skill: card.skill! });
    card.reshuffled = false;
    card.handChanged = false;
    card.handChangeUp = false;
    this.live.deck.reloads = 0;
    card.useSkill(cost);
    card.trigger(Action.UseInduce);
    card.trigger(Action.UseCountInduce);
    if (card.reshuffled) {
      this.steps.push({ do: "finishUse", card });
    } else if (card.handChanged) {
      this.drawAfterUse(index, card, !card.handChangeUp);
      this.steps.push({ do: "finishUse", card });
    } else {
      this.drawAfterUse(index, card, false);
      card.finishUse();
    }
    this.steps.push({ do: "clearSearch" }, { do: "checkReloads" }, { do: "checkReset" });
    this.live.on.cardUsed.next({ card, cost });
  }
  private drawAfterUse(index: number, card: CardModel, noDraw: boolean): void {
    this.drawType = Draw.UseSkill;
    this.useCard = card;
    if (noDraw || (this.cards.length > this.target && this.cards.length > HAND_MIN)) {
      this.removeAt(index);
      return;
    }
    this.removeAt(index);
    const c = this.draw(index);
    if (c) this.arrive(c);
  }

  update(dt: number): void {
    if (this.cooldown > 0) this.cooldown = f(this.cooldown - dt);
    while (this.steps.length) {
      const s = this.steps.shift()!;
      // the game stops for the frame after a step that moves cards
      if (this.run(s)) return;
    }
    if (this.reset !== 0) this.applyReset();
  }
  private run(s: Step): boolean {
    switch (s.do) {
      case "addCount":
        this.addCount(s.n);
        return true;
      case "resetCount":
        this.reset += s.n;
        return false;
      case "checkReset":
        if (this.reset === 0) return false;
        this.applyReset();
        return true;
      case "reshuffle": {
        const before = this.live.deck.reloads;
        if (s.reload) this.live.deck.reload();
        this.reshuffle(s.to, s.by);
        if (!s.keepReloads) this.live.deck.reloads = before;
        return true;
      }
      case "finishUse":
        s.card.finishUse();
        return true;
      case "clearSearch":
        for (const list of this.live.deck.searches) list.length = 0;
        return false;
      case "checkReloads":
        for (let i = 0; i < this.live.deck.reloads; i++) this.live.on.afterReload.next();
        this.live.deck.reloads = 0;
        return false;
    }
  }
  private addCount(n: number): void {
    this.drawType = Draw.Others;
    this.useCard = null;
    const was = this.target;
    this.target = was + n;
    const extra = Math.max(0, this.cards.length - Math.max(was, HAND_MIN));
    this.setCount(this.target + extra);
  }
  private applyReset(): void {
    const n = this.reset;
    this.reset = 0;
    this.drawType = Draw.Others;
    this.useCard = null;
    const was = this.target;
    this.target = was + n;
    const change = Math.min(0, was - HAND_MIN) + n;
    if (change >= 1) this.setCount(this.cards.length + change);
  }
  private reshuffle(to: number, by: CardModel | null): void {
    this.drawType = by ? Draw.UseSkill : Draw.Others;
    this.useCard = by;
    const n = this.cards.length;
    for (let i = n - 1; i >= 0; i--) {
      if (to !== Board.Graveyard) this.cards[i].leaveHandTo(to);
      this.removeAt(i);
    }
    for (let i = 0; i < n; i++) if (!this.draw(i)) break;
    for (const c of [...this.cards]) this.arrive(c);
  }
  private setCount(n: number): void {
    const want = Math.min(Math.max(Math.min(n, HAND_MAX), HAND_MIN), this.live.deck.cards.length);
    const had = this.cards.length;
    if (had < want) {
      for (let i = had; i < want; i++) if (!this.draw(i)) break;
      for (const c of this.cards.slice(had)) this.arrive(c);
    } else while (this.cards.length > want) this.removeAt(this.live.deck.random(this.cards.length));
  }
  private draw(index: number): CardModel | null {
    const c = this.live.deck.next(this.drawType === Draw.LiveStart && this.cards.length === 0);
    if (!c) return null;
    c.toHand();
    c.draws++;
    this.cards.splice(index, 0, c);
    this.live.on.handChange.next();
    return c;
  }
  private removeAt(index: number): void {
    const [c] = this.cards.splice(index, 1);
    c.leaveHand();
    this.live.on.handChange.next();
  }
  /** AbilityActivate (0x4314AB8): what a card does as it comes into the hand */
  private arrive(c: CardModel): void {
    if (this.drawType !== Draw.LiveStart) c.trigger(Action.DrawSuccessInduce);
    c.trigger(Action.HandPermanent);
    c.trigger(Action.EffectInduce);
    c.trigger(Action.HandInduce);
  }
}

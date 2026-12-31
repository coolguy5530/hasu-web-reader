import type { Live } from "./live.ts";
import type { CardModel, SkillModel } from "./cards.ts";
import { Action, Board, Draw } from "./actions.ts";
import { f, milliSecToSec, toInt } from "./num.ts";

/** UnityEngine.Random.Range(int, int): a whole number from 0 up to but not including n */
export type Rng = (n: number) => number;

/** QuestLiveDeck.CardSearchParam: 1 a skill's main effect, 2 a member, 3 a unit, 4 a token series */
export interface CardSearch {
  type: number;
  id: number;
}

/**
 * QuestLiveDeck: every card that isn't in play, and which comes next. LotNextCard 0x42F1814, RandomSelectCard 0x42F1F70,
 * GetSearchDeckCardList 0x42F1EC0 / 0x42F25E0, GetAddableCardCount 0x42F16EC, SplitDeck 0x42F12E4, MergeDeck 0x42F1478.
 */
export class Deck {
  private live: Live;
  private rng: Rng;
  /** the deck, and the ドレスカード split off from it; the one being played from is `lists[side]` */
  private readonly lists: [CardModel[], CardModel[]] = [[], []];
  private splitBy: number[] | null = null;
  side = 0;
  readonly excluded: CardModel[] = [];
  reloads = 0;
  /** what the next draws look for, the last asked first: grade, section, skill */
  readonly searches: [CardSearch[], CardSearch[], CardSearch[]] = [[], [], []];

  constructor(live: Live, rng: Rng) {
    this.live = live;
    this.rng = rng;
  }
  /** the deck being played from (get_CurrentDeckCardList) */
  get cards(): readonly CardModel[] {
    return this.lists[this.side];
  }
  /** both decks (get_AllDeckCardList), without the cards taken out of play */
  get all(): readonly CardModel[] {
    return this.lists[1].length ? [...this.lists[0], ...this.lists[1]] : this.lists[0];
  }
  /** the split-off cards (get_SubDeckCardList) */
  get second(): readonly CardModel[] {
    return this.lists[1];
  }
  get isSplit(): boolean {
    return this.splitBy !== null;
  }
  get room(): number {
    return 100 - this.all.length;
  }
  /** AddDeckCardModel (0x42F1740) */
  add(c: CardModel): void {
    this.lists[this.belongs(c) ? 1 : 0].push(c);
  }
  /** whether a card is one of those split off (IsTokenCardSeriesIdCard 0x42F09C0) */
  belongs(c: CardModel, series = this.splitBy): boolean {
    return !!series && !!c.def.tokenSeries?.some((s) => series.includes(s));
  }
  exclude(c: CardModel): void {
    const list = this.lists.find((l) => l.includes(c));
    if (!list) return;
    list.splice(list.indexOf(c), 1);
    this.excluded.push(c);
  }
  split(series: number[]): void {
    if (this.splitBy) return;
    this.splitBy = series;
    for (const c of this.lists[0].filter((x) => this.belongs(x))) {
      this.lists[0].splice(this.lists[0].indexOf(c), 1);
      c.setBoard(Board.Deck);
      this.lists[1].push(c);
    }
  }
  switchSide(): void {
    if (this.splitBy) this.side = 1 - this.side;
  }
  merge(): void {
    if (!this.splitBy) return;
    this.splitBy = null;
    const back = this.lists[1].splice(0);
    this.lists[0].push(...back);
    for (const c of back) if (c.board !== Board.Graveyard) c.setBoard(Board.Deck);
    this.side = 0;
  }
  inState(b: number, from: readonly CardModel[] = this.cards): CardModel[] {
    return from.filter((c) => c.board === b);
  }
  reload(from: readonly CardModel[] = this.cards): void {
    for (const c of this.inState(Board.Graveyard, from)) c.setBoard(Board.Deck);
  }
  next(aceFirst: boolean, from: readonly CardModel[] = this.cards): CardModel | null {
    const ace = aceFirst && from.find((c) => c.isAce);
    if (ace) return ace;
    // a card's 特性 can change how likely it is each time
    for (const c of [...from]) {
      c.drawWeight = 10000;
      c.trigger(Action.OnDrawInduce);
    }
    let lot = this.inState(Board.Deck, from);
    if (lot.every((c) => c.drawWeight === 0)) {
      this.reload(from);
      lot = this.inState(Board.Deck, from);
      if (!lot.length) return null;
      this.reloads++;
    }
    const found = this.searched(lot, from);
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
  private searched(lot: CardModel[], from: readonly CardModel[]): CardModel[] | null {
    for (const [list, discards] of [[this.searches[0], true], [this.searches[1], true], [this.searches[2], false]] as const) {
      const s = list.pop();
      if (!s) continue;
      const hit = lot.filter((c) => this.live.matches(c, s));
      if (hit.length) return hit;
      if (!discards) continue;
      const old = this.inState(Board.Graveyard, from).filter((c) => this.live.matches(c, s));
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
  | { do: "reshuffle"; to: number; reload: boolean; keepReloads: boolean; by: CardModel | null; skill: SkillModel | null }
  | { do: "finishUse"; card: CardModel }
  | { do: "drawAll"; card: CardModel }
  | { do: "endAll" }
  | { do: "split"; series: number[] | null }
  | { do: "switch"; merging: boolean }
  | { do: "switchCount" }
  | { do: "merge" }
  | { do: "clearSearch" }
  | { do: "checkReloads" };

/** Changing decks: SetSwitchDeckAnimation (0x42EFD88) takes the hand to the middle and out below, 0.15 s each; then the other one comes
 *  up (MoveDuration), and no card is played until it's there (_isSwitchDeck, _isWaitAnimation) */
export const SWITCH_OUT = 0.3;
const SWITCH_IN = 0.15;
/** The hand never holds fewer than 3 or more than 8 (QuestLiveDeckManager.SetHandCardCount) */
/** _initialCardCount */
const INITIAL = 5;
export const HAND_MIN = 3;
export const HAND_MAX = 8;

/**
 * QuestLiveDeckManager: the hand, using a skill and what follows, one step at a time. ActiveSkill 0x4311B38,
 * AlterUpdate 0x4313114, DrawCard 0x4315384, SetHandCardCount 0x4314E04, ReshuffleHandCard 0x4314588,
 * AddHandCardCount 0x4314450, ResetAddHandCardCount 0x4314170, _initialCardCount 5 (constructor 0x43163D4). A whole hand at
 * once: ActiveAllHandSkill 0x4315864, DrawAllHandCard 0x431370C, GetAllHandSkillCost 0x430DDE8. Two decks: DeckAction_SplitDeck
 * 0x4313944, DeckAction_SwitchDeck 0x4313D00, DeckAction_MergeDeck 0x4313FF4.
 */
export class Hand {
  private live: Live;
  readonly cards: CardModel[] = [];
  /** the other deck's hand, and the target each deck's hand had when it was last left */
  private other: CardModel[] = [];
  private leftTarget: [number, number] = [INITIAL, INITIAL];
  /** while the decks change places */
  private switching = false;
  /** seconds until the hand on its way out is gone, then until the other one is in place */
  leaving = 0;
  private coming = 0;
  /** how many it aims for; skills move it past the limits and back */
  target = INITIAL;
  private reset = 0;
  private steps: Step[] = [];
  /** seconds until the next skill: a 256th of the song */
  private readonly baseCooldown: number;
  get cooldownLength(): number {
    return this.baseCooldown;
  }
  cooldown = 0;
  /** the length the running cooldown started at */
  cooldownFrom = 0;
  /** what skills make it instead: the shortest counts */
  readonly coolTimes: { time: number }[] = [];
  drawType: number = Draw.LiveStart;
  useCard: CardModel | null = null;
  useSkill: SkillModel | null = null;
  /** a whole hand is being played: what its cards do to the hand waits for the last one */
  private playingAll = false;
  private reloadAfterAll = false;
  /** skills that keep the hand at 8, and the target underneath them */
  private maxes = 0;
  private underMax = 0;

  constructor(live: Live) {
    this.live = live;
    this.baseCooldown = milliSecToSec(f(f(live.set.music.playTime) * f(1 / 256)));
    const { on } = live;
    on.reshuffle.subscribe((r) => this.steps.push({ do: "reshuffle", ...r }));
    on.checkReloads.subscribe(() => this.steps.push({ do: "checkReloads" }));
    on.clearSearch.subscribe(() => this.steps.push({ do: "clearSearch" }));
    on.handAdd.subscribe((p) => {
      if (p.n >= 0 && live.proxy.absorb(Action.ChangeHandCardCount, p.n)) {
        p.amount = 0;
        return;
      }
      p.amount = p.n;
      if (this.maxes >= 1) this.underMax += p.n;
      else this.steps.push({ do: "addCount", n: p.n });
    });
    on.handAddEnd.subscribe((n) => {
      if (this.switching) this.reset += n;
      else this.steps.push({ do: "resetCount", n });
    });
  }
  get busy(): boolean {
    return this.steps.length > 0;
  }
  get ready(): boolean {
    return this.cooldown <= 0 && !this.busy && this.leaving <= 0 && this.coming <= 0;
  }

  drawInitial(): void {
    this.drawFor(Draw.LiveStart, null);
    this.setCount(this.target);
  }

  /** ActiveSkill: the AP goes, the skill runs, its ability's use triggers fire, then the hand is made up again */
  use(index: number): void {
    const card = this.cards[index];
    this.live.on.cardUse.next(card);
    this.cooldown = this.cooldownFrom = this.coolTimes.length ? Math.min(...this.coolTimes.map((c) => c.time)) : this.baseCooldown;
    card.setBoard(Board.Extra);
    card.lockModes(true);
    const cost = card.cost;
    this.live.ap.use(cost);
    this.live.on.apSpent.next({ cost, skill: card.skill!, isSkill: true });
    card.reshuffled = false;
    card.handChanged = false;
    card.handChangeUp = false;
    this.live.deck.reloads = 0;
    card.useSkill(cost);
    card.trigger(Action.UseInduce);
    card.trigger(Action.UseCountInduce);
    if (card.skill!.usesAll) {
      this.steps.push({ do: "drawAll", card }, { do: "endAll" });
    } else if (card.reshuffled) {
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
    this.live.countUse(card);
    card.lockModes(false);
  }
  /** GetAllHandSkillCost: every card's together, with what changes the playing card's own cost applied to the sum */
  allCost(card: CardModel): number {
    const s = card.skill!;
    const sum = this.cards.reduce((n, c) => n + (c === card ? s.addAp + toInt(s.costValue.baseValue) : c.skill?.cost ?? 0), 0);
    return Math.max(1, toInt(s.costValue.buffValue(sum)));
  }
  /** every other card's skill, one after another, before anything else happens */
  useRest(card: CardModel): void {
    const { live } = this;
    this.playingAll = true;
    this.reloadAfterAll = false;
    live.mental.hold = true;
    live.modes.hold(true);
    live.combo.held = true;
    for (const c of [...this.cards]) {
      if (c === card) continue;
      c.setBoard(Board.Extra2);
      const cost = c.cost;
      live.on.apSpent.next({ cost, skill: c.skill!, isSkill: true });
      c.useSkill(cost, true);
      c.trigger(Action.UseInduce);
      c.trigger(Action.UseCountInduce);
    }
    live.combo.held = false;
    live.modes.hold(false);
    live.mental.hold = false;
  }
  private drawAll(card: CardModel): void {
    if (this.reloadAfterAll) this.live.deck.reload();
    this.drawFor(Draw.UseSkill, card);
    const want = Math.min(Math.max(Math.min(this.target, HAND_MAX), HAND_MIN), this.live.deck.cards.length);
    for (let i = this.cards.length - 1; i >= 0; i--) {
      const c = this.cards[i];
      this.removeAt(i);
      if (c !== card) c.finishUse();
    }
    for (let i = 0; i < want; i++) if (!this.draw(i)) break;
    for (const c of [...this.cards]) this.arrive(c);
    card.finishUse();
  }
  /** ChangeHandMaxCard's handler (0x4316AAC): the hand fills to 8 and stays there */
  toMax(): void {
    this.underMax = this.target;
    this.target = HAND_MAX;
    this.setCount(HAND_MAX + 1);
    this.maxes++;
  }
  endMax(): void {
    this.maxes = Math.max(0, this.maxes - 1);
    if (this.maxes > 0) return;
    this.target = this.underMax;
  }

  split(series: number[] | null): void {
    this.steps.push({ do: "split", series });
  }
  merge(): void {
    this.steps.push({ do: "switch", merging: true }, { do: "switchCount" }, { do: "merge" });
  }
  /** SwitchDeck (0x43152C8): what the switch button does, once until the other hand is dealt (its button rests meanwhile) */
  switchDeck(): void {
    if (!this.canSwitch) return;
    this.pressed = true;
    this.steps.push({ do: "switch", merging: false }, { do: "switchCount" });
  }
  private pressed = false;
  get canSwitch(): boolean {
    return this.live.deck.isSplit && !this.pressed;
  }
  private splitDeck(series: number[] | null): void {
    const { deck } = this.live;
    if (deck.isSplit || !series) return;
    const had = this.cards.length;
    for (let i = had - 1; i >= 0; i--) if (deck.belongs(this.cards[i], series)) this.removeAt(i);
    deck.split(series);
    const kept = this.cards.length;
    for (let i = kept; i < had; i++) if (!this.draw(i)) break;
    for (const c of this.cards.slice(kept)) this.arrive(c);
    this.steps.push({ do: "checkReloads" });
    // the second deck's hand is dealt face down: its 特性 wait until it's switched to
    this.drawFor(Draw.SubDeckStart, null);
    const from = deck.second;
    const want = Math.min(this.leftTarget[1], from.length);
    for (let i = 0; i < want; i++) {
      const c = deck.next(false, from);
      if (!c) break;
      c.toHand();
      c.draws++;
      c.inHand.active = false;
      this.other.push(c);
    }
    this.live.on.deckSplit.next(true);
  }
  private switchSide(): void {
    const { deck } = this.live;
    this.switching = true;
    for (const c of this.cards) {
      c.untriggerAll();
      c.inHand.active = false;
    }
    this.applyReset();
    this.leftTarget[deck.side] = this.target;
    const back = this.other;
    this.other = this.cards.splice(0);
    this.cards.push(...back);
    deck.switchSide();
    for (const c of this.cards) {
      c.inHand.active = true;
      c.triggerInHand();
    }
    this.switching = false;
    this.steps.unshift({ do: "checkReloads" });
    this.live.on.handChange.next();
  }
  private switchCount(): void {
    const left = this.leftTarget[this.live.deck.side];
    const extra = Math.max(0, this.cards.length - Math.max(left, HAND_MIN));
    if (this.cards.length !== this.target + extra) this.setCount(this.target + extra);
    this.pressed = false;
  }
  private mergeDeck(): void {
    const { deck } = this.live;
    if (!deck.isSplit) return;
    for (const c of this.other.splice(0)) {
      c.leaveHandTo(Board.Deck);
      c.leaveHand();
    }
    this.leftTarget[1] = INITIAL;
    this.pressed = false;
    deck.merge();
    this.live.on.deckSplit.next(false);
  }
  private drawFor(type: number, card: CardModel | null, skill: SkillModel | null = null): void {
    this.drawType = type;
    this.useCard = card;
    this.useSkill = skill;
  }
  private drawAfterUse(index: number, card: CardModel, noDraw: boolean): void {
    this.drawFor(Draw.UseSkill, card);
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
    if (this.leaving > 0) {
      this.leaving = f(this.leaving - dt);
      if (this.leaving > 0) return;
      this.switchSide();
      this.coming = SWITCH_IN;
      return;
    }
    if (this.coming > 0) {
      this.coming = f(this.coming - dt);
      if (this.coming > 0) return;
    }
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
        if (this.playingAll) {
          this.target += s.n;
          return false;
        }
        this.addCount(s.n);
        return true;
      case "resetCount":
        this.reset += s.n;
        return false;
      case "checkReset":
        if (this.reset === 0) return false;
        if (this.playingAll) {
          this.target += this.reset;
          this.reset = 0;
          return false;
        }
        this.applyReset();
        return true;
      case "drawAll":
        this.drawAll(s.card);
        return true;
      case "endAll":
        this.playingAll = false;
        return false;
      case "split":
        this.splitDeck(s.series);
        return true;
      case "switch":
        if (!this.live.deck.isSplit) return true;
        // back to one deck from the first of them: nothing to change, and the count after it is dropped too
        if (s.merging && this.live.deck.side === 0) this.steps.shift();
        else this.leaving = SWITCH_OUT;
        return true;
      case "switchCount":
        this.switchCount();
        return true;
      case "merge":
        this.mergeDeck();
        return true;
      case "reshuffle": {
        if (this.playingAll) {
          // AllHandSkillReshuffle (0x43144E8): the cards just played go back to the deck instead
          if (s.reload) this.reloadAfterAll = true;
          if (s.to === Board.Deck) for (const c of this.cards) if (c !== s.by) c.backToDeck();
          return false;
        }
        const before = this.live.deck.reloads;
        if (s.reload) this.live.deck.reload();
        this.reshuffle(s.to, s.by, s.skill);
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
    this.drawFor(Draw.Others, null);
    const was = this.target;
    this.target = was + n;
    const extra = Math.max(0, this.cards.length - Math.max(was, HAND_MIN));
    this.setCount(this.target + extra);
  }
  private applyReset(): void {
    const n = this.reset;
    if (n === 0) return;
    this.reset = 0;
    this.drawFor(Draw.Others, null);
    const was = this.target;
    this.target = was + n;
    if (this.maxes >= 1) {
      this.target = HAND_MAX;
      this.underMax += n;
    }
    const change = Math.min(0, was - HAND_MIN) + n;
    if (change >= 1) this.setCount(this.cards.length + change);
  }
  private reshuffle(to: number, by: CardModel | null, skill: SkillModel | null): void {
    this.drawFor(by ? Draw.UseSkill : Draw.Others, by, skill);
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

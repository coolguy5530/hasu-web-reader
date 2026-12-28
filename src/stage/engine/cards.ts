import type { Live } from "./live.ts";
import type { CardDef, SkillData } from "./data.ts";
import { type Buff, BuffValue } from "./buffs.ts";
import { Action, Board } from "./actions.ts";
import { Subject } from "./events.ts";
import { type Effect, createEffect } from "./effects.ts";
import { clamp, f, toInt } from "./num.ts";

/**
 * CardParameter: a singer's numbers. Side styles add a tenth of theirs, and the appeal of the song's type counts 1.5x
 * (constructor 0x4339110, get_AppealValue 0x4339018).
 */
export class CardParameter {
  readonly chara: number;
  readonly mood: number;
  readonly mental: number;
  readonly beatPoint: number;
  readonly appeal: number;
  constructor(main: CardDef, sides: CardDef[], musicType: number, seconds: number) {
    const total = (k: "smile" | "pure" | "cool" | "mental" | "bp") =>
      f(f(f(sides.reduce((s, c) => s + c[k], 0)) * f(0.1)) + f(main[k]));
    const appeal = (v: number, type: number) => {
      const k = musicType === 0 || musicType === type ? 1.5 : 1;
      return f(f(f(f(v) * k) / f(seconds)) / 1000);
    };
    this.chara = main.chara;
    this.mood = main.mood;
    this.mental = total("mental");
    this.beatPoint = total("bp");
    this.appeal = f(f(appeal(total("smile"), 1) + appeal(total("pure"), 2)) + appeal(total("cool"), 3));
  }
}

/** Skill types, as CardSkill.CreateCardSkill takes them */
export const SkillType = { SpecialAppeal: 1, Skill: 2, Ability: 3 } as const;

/**
 * QuestLiveSkillModel: one スキル, 特性 or スペシャルアピール of a card on the table. Constructor 0x4360D00,
 * SkillActivate 0x43620B0, AbilityActivate 0x4363078, get_SkillCostValue 0x4360B9C, EndTokenCardGroup 0x4362500.
 */
export class SkillModel {
  readonly live: Live;
  readonly card: CardModel;
  readonly data: SkillData;
  readonly type: number;
  readonly level: number;
  readonly costValue: BuffValue;
  readonly effects: Effect[];
  useCount = 0;
  private onceCost: Buff[] = [];
  /** 42 in it: the rest of the hand is played with it, for this much AP more */
  readonly usesAll: boolean;
  /** one that starts missions doesn't count for them */
  mission = false;
  /** cards the running skill adds, put in the deck together when it ends */
  tokens: { def: CardDef; count: number; series: number[] }[] | null = null;
  inTokenGroup = false;

  constructor(live: Live, card: CardModel, key: string, type: number) {
    const data = live.set.skills[key];
    this.level = Number(key.split(":")[1]);
    this.live = live;
    this.card = card;
    this.data = data;
    this.type = type;
    this.costValue = new BuffValue(data.cost);
    this.costValue.min = 0;
    this.effects = data.effects.map((id) => createEffect(live, this, id));
    this.usesAll = this.effects.some((e) => e.action === Action.UseAllHandSkill);
  }
  get addAp(): number {
    return this.effects.find((e) => e.action === Action.UseAllHandSkill)?.num("USE_ALL_HAND_SKILL_ADD_AP") ?? 0;
  }
  get cost(): number {
    const v = this.costValue.value;
    return toInt(this.costValue.baseValue >= 1 ? clamp(v, 1, this.costValue.max) : v);
  }
  addOnceCost(b: Buff): void {
    this.onceCost.push(b);
    this.costValue.add(b);
  }
  clearOnceCost(): void {
    for (const b of this.onceCost.splice(0)) this.costValue.remove(b);
  }
  activate(cost: number, isSkill: boolean, withAll = false): void {
    const { on } = this.live;
    on.beforeUseSkill.next(this);
    this.tokens = null;
    this.inTokenGroup = true;
    for (const e of this.effects) if (e.action !== Action.UseAllHandSkill || (isSkill && !withAll)) e.run({ notify: true });
    this.endTokens(isSkill);
    this.useCount++;
    on.useSkill.next({ skill: this, cost, isSkill, mission: this.mission });
  }
  /** Runs the ability's effects of one trigger; hand ones keep a way to undo them */
  trigger(action: number): void {
    const undo = action === Action.HandPermanent || action === Action.HandInduce || action === Action.EffectInduce;
    this.tokens = null;
    this.inTokenGroup = true;
    for (const e of this.effects) if (e.action === action) e.run({ undo });
    this.endTokens(false);
  }
  untrigger(action: number): void {
    for (const e of this.effects) if (e.action === action) e.undo();
  }
  /** New cards join in turns, one of each kind at a time, up to 100 cards in all */
  private endTokens(isSkill: boolean): void {
    this.inTokenGroup = false;
    const list = this.tokens;
    this.tokens = null;
    if (!list) return;
    const made: CardModel[] = [];
    const left = list.map((t) => this.live.tokenCount(this.card.def, t.count, t.series));
    let room = this.live.deck.room;
    for (let any = true; any && room > 0; ) {
      any = false;
      // a round takes each kind's own number of cards before the next starts, as `round` in the game's loop
      const round = list.map((t) => t.count);
      for (let more = true; more && room > 0; ) {
        more = false;
        for (let i = 0; i < list.length && room > 0; i++) {
          if (left[i] < 1 || round[i] < 1) continue;
          made.push(new CardModel(this.live, list[i].def));
          left[i]--;
          round[i]--;
          room--;
          more = any = true;
        }
      }
    }
    if (made.length) this.live.addToDeck(made);
    if (isSkill) this.live.on.skillEffect.next({ action: Action.TokenCard, amount: made.length });
  }
}

/**
 * get_ModeSkillChangeCardSkillEffect (0x42EABDC): a skill whose first effect is ModeSkillChange is two, the one for its mode
 * off and the one for it on, both at its own level
 */
export function modeSkills(live: Live, card: CardModel, key: string | null | undefined, type: number): { list: SkillModel[]; mode: number } {
  if (!key) return { list: [], mode: -1 };
  const e = live.set.effects[live.set.skills[key].effects[0]];
  if (e?.a !== Action.ModeSkillChange) return { list: [new SkillModel(live, card, key, type)], mode: -1 };
  const level = Number(key.split(":")[1]);
  const of = (n: 1 | 2) => new SkillModel(live, card, live.skillKey(e.d[`MODE_SKILL_CHANGE_CARD_SKILL_SERIES_ID_${n}`][1], level), type);
  const mode = e.d.MODE_SKILL_CHANGE_MODE_ID[1];
  if (!live.modes.state.has(mode)) live.modes.state.set(mode, false);
  return { list: [of(1), of(2)], mode };
}

/**
 * QuestLiveHandCardStats (Initialize 0x3F9F4F0): what has happened since the card came into the hand. A 特性 that lasts
 * while its card is in the hand watches `left` and ends itself; the game doesn't end them for it.
 */
export class InHand {
  private live: Live;
  private off: (() => void)[] = [];
  private from = 0;
  /** off while its deck is the one put aside */
  active = true;
  sections = 0;
  usesByChara = new Map<number, number>();
  usesByMain = new Map<number, number>();
  update = new Subject<{ section: boolean; chara: number; main: number }>();
  left = new Subject();
  constructor(live: Live) {
    this.live = live;
  }
  start(): void {
    this.from = this.live.section;
    this.active = true;
    this.sections = 0;
    this.usesByChara = new Map();
    this.usesByMain = new Map();
    this.update = new Subject();
    this.left = new Subject();
    const count = (m: Map<number, number>, k: number) => m.set(k, (m.get(k) ?? 0) + 1);
    this.off = [
      this.live.on.sectionChange.subscribe((n) => {
        if (!this.active) return;
        this.sections = n - this.from;
        this.update.next({ section: true, chara: -1, main: -1 });
      }),
      this.live.on.useSkill.subscribe(({ skill, isSkill }) => {
        if (!isSkill || !this.active) return;
        const { chara } = skill.card.def;
        count(this.usesByChara, chara);
        count(this.usesByMain, skill.data.main);
        this.update.next({ section: false, chara, main: skill.data.main });
      }),
    ];
  }
  end(): void {
    for (const off of this.off.splice(0)) off();
    this.left.next();
  }
}

/**
 * QuestLiveDeckCardModel: a card in the live, wherever it is. AbilityActivate 0x430F988, SkillActivate 0x43104A0,
 * SetBoardState 0x43100EC, RemoveHandCard 0x4310178, UpdateSkillUseAtBoardState 0x4310330,
 * SetSkillUseAtBoardState 0x431069C, GetParamBuffValue 0x4310878.
 */
export class CardModel {
  readonly live: Live;
  readonly def: CardDef;
  /** its スキル and 特性, each one of two when a mode decides (get_SkillModel 0x430DD98) */
  private readonly skills: SkillModel[];
  private readonly abilities: SkillModel[];
  private readonly modes: [number, number];
  private locked: [number, number] | null = null;
  readonly isAce: boolean;
  board: number = Board.Deck;
  /** where it goes when it leaves the hand, and when its skill ends */
  private leaveTo: number = Board.Graveyard;
  private afterUse: number = Board.Graveyard;
  drawWeight = 10000;
  /** times it has come into the hand: how the picture tells a new arrival from a card that stayed */
  draws = 0;
  reshuffled = false;
  handChanged = false;
  handChangeUp = false;
  readonly inHand: InHand;
  /** 特性 that multiply a detail's number, by the detail's id without the skill level */
  readonly paramBuffs = new Map<number, Buff>();

  constructor(live: Live, def: CardDef, isAce = false) {
    this.live = live;
    this.def = def;
    this.isAce = isAce;
    this.inHand = new InHand(live);
    const skill = modeSkills(live, this, def.skill, SkillType.Skill);
    const ability = modeSkills(live, this, def.ability, SkillType.Ability);
    [this.skills, this.abilities, this.modes] = [skill.list, ability.list, [skill.mode, ability.mode]];
  }
  private pick(list: SkillModel[], which: 0 | 1): SkillModel | null {
    return list[this.locked?.[which] ?? this.live.modes.index(this.modes[which])] ?? null;
  }
  get skill(): SkillModel | null {
    return this.pick(this.skills, 0);
  }
  get ability(): SkillModel | null {
    return this.pick(this.abilities, 1);
  }
  /** a card keeps the skill it was played with until it's done, whatever its skill does to the modes */
  lockModes(on: boolean): void {
    this.locked = on ? [this.live.modes.index(this.modes[0]), this.live.modes.index(this.modes[1])] : null;
  }
  /** CardSkillSeries.SkillMainEffect of its スキル */
  get main(): number {
    return this.skill?.data.main ?? 0;
  }
  get cost(): number {
    const s = this.skill;
    if (!s) return 0;
    return s.usesAll && this.board === Board.Hand ? this.live.hand.allCost(this) : s.cost;
  }
  addCost(b: Buff): void {
    for (const s of this.skills) s.costValue.add(b);
  }
  removeCost(b: Buff): void {
    for (const s of this.skills) s.costValue.remove(b);
  }
  /** SetOnceSkillCostBuff (0x43102C0): until the card is used */
  addOnceCost(b: Buff): void {
    for (const s of this.skills) s.addOnceCost(b);
  }
  setBoard(b: number): void {
    this.board = b;
    if (b === Board.Exclusion) this.live.deck.exclude(this);
    this.live.on.boardChange.next();
  }
  toHand(): void {
    this.setBoard(Board.Hand);
    this.leaveTo = Board.Graveyard;
    this.inHand.start();
  }
  leaveHandTo(b: number): void {
    this.leaveTo = b;
  }
  leaveHand(): void {
    if (this.board === Board.Hand) this.setBoard(this.leaveTo);
    this.leaveTo = Board.Graveyard;
    this.inHand.end();
  }
  /** A card that stays on the stage (7) keeps that over the rest; exclusion (4) over all but it */
  setAfterUse(b: number): void {
    const now = this.afterUse;
    if (b !== Board.Proxy && (now === Board.Proxy || now === Board.Exclusion || (now === Board.Deck && b === Board.Graveyard))) return;
    this.afterUse = b;
  }
  /** where it goes when its skill is done (GetSkillUseAtBoardState) */
  get nextBoard(): number {
    return this.afterUse;
  }
  backToDeck(): void {
    if (this.afterUse !== Board.Exclusion && this.afterUse !== Board.Proxy) this.afterUse = Board.Deck;
  }
  finishUse(): void {
    this.live.on.cardLeavesStage.next(this);
    this.trigger(Action.CardMoveInduce); // UpdateCardBoardState (0x434016C), the deck manager's only listener to it
    if (this.afterUse !== Board.Proxy) this.setBoard(this.afterUse);
    else if (this.board === Board.Extra || this.board === Board.Extra2) this.setBoard(Board.Proxy);
    this.afterUse = Board.Graveyard;
  }
  useSkill(cost: number, withAll = false): void {
    for (const s of this.skills) s.clearOnceCost();
    const s = this.skill!;
    s.activate(cost, true, withAll);
    this.live.on.skillUsed.next();
    this.live.on.skillUsedBy.next({ main: s.data.main, chara: this.def.chara });
  }
  /** AbilityActivate (0x430F95C) and AbilityDeactivate (0x430F7FC): a whole hand coming in and going out with its deck */
  triggerInHand(): void {
    for (const a of [Action.HandPermanent, Action.EffectInduce, Action.HandInduce]) this.trigger(a);
  }
  untriggerAll(): void {
    for (const a of [Action.HandPermanent, Action.EffectInduce, Action.HandInduce]) this.ability?.untrigger(a);
  }
  trigger(action: number): void {
    this.ability?.trigger(action);
  }
}

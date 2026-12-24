import type { CardDef, LiveBonus, StageSet } from "./data.ts";
import type { Buff, MoodOrderBuff } from "./buffs.ts";
import { MoodBuffValue } from "./buffs.ts";
import { Action, Board, ChartKey } from "./actions.ts";
import { CardModel, CardParameter, SkillModel, SkillType } from "./cards.ts";
import { type CardSearch, Deck, Hand, type Rng } from "./deck.ts";
import { Subject } from "./events.ts";
import { HEART_RANK_AT, MentalGauge, type MentalAdd, type MentalBarrier, ScoreGauge, SkillGauge, VoltageGauge, type VoltageAdd } from "./gauges.ts";
import { type HeartBatch, Hearts, type SkillHearts } from "./hearts.ts";
import { Boosts, Proxy } from "./proxy.ts";
import { type Section, createSection } from "./sections.ts";
import { f, toInt } from "./num.ts";

/** QuestLiveLivePresenter's subjects, the ones used so far; the comment is the game's name where it differs */
export class Presenter {
  update = new Subject<number>(); // ForSkillAlterUpdateSubject
  sectionChange = new Subject<number>(); // ForSkillSectionChangeSubject
  sectionStart = new Subject<number>(); // ForSkillSectionStartSubject
  stageStart = new Subject();
  beforeUseSkill = new Subject<SkillModel>();
  useSkill = new Subject<{ skill: SkillModel; cost: number; isSkill: boolean }>();
  skillEffect = new Subject<{ action: number; amount: number }>(); // ForSkillUseSkillEffectSubject
  apSpent = new Subject<{ cost: number; skill: SkillModel }>(); // ForSkillUseSkillPointSubject
  skillUsed = new Subject(); // OnSkillUseCountSubject
  skillUsedBy = new Subject<{ main: number; chara: number }>(); // OnSkillIdUseSubject
  beatHeart = new Subject(); // ForSkillCreateBeatHeartSubject
  heartCollect = new Subject<number>(); // ForSkillHeartCollectSubject
  afterCollect = new Subject<number>(); // AfterHeartCollectSubject
  skillHearts = new Subject<SkillHearts>(); // OnSkillHeartCreate
  // for the picture: hearts put on stage, all collected, one batch run out, and some gone to a lower limit (their batches' `single`)
  heartsMade = new Subject<HeartBatch>();
  heartsTaken = new Subject();
  heartsLapsed = new Subject<HeartBatch>();
  heartsTrimmed = new Subject();
  /** LOVE from hearts: `delay` seconds until the board shows it (COLLECT_DELAY 0.8, LAPSE_DELAY 0.5, none for hearts that didn't fit) */
  love = new Subject<{ amount: bigint; hearts: number; rank: number; lapsed: boolean; delay: number }>();
  beatHeartBuff = new Subject<Buff>();
  beatHeartBuffEnd = new Subject<Buff>();
  voltageAdd = new Subject<VoltageAdd>(); // OnSkillVoltageUp
  voltageBaseLevel = new Subject<number>();
  voltageInduce = new Subject<number>();
  mentalAdd = new Subject<MentalAdd>(); // OnSkillMentalUp
  mentalBarrier = new Subject<MentalBarrier>();
  mentalChange = new Subject<number>();
  mentalRecover = new Subject<number>();
  mentalInduce = new Subject<number>(); // ForSkillMentalRecoverInduceSubject
  barrierInduce = new Subject<number>();
  afterMentalDown = new Subject();
  sectionMentalAdd = new Subject<number>();
  sectionMentalMultiply = new Subject<number>();
  sectionApMultiply = new Subject<number>();
  reshuffle = new Subject<{ to: number; reload: boolean; keepReloads: boolean; by: CardModel | null }>();
  handAdd = new Subject<{ n: number; amount: number }>();
  handAddEnd = new Subject<number>();
  handChange = new Subject();
  boardChange = new Subject();
  cardLeavesStage = new Subject<CardModel>(); // ForSkillCardMoveInduceSubject
  cardUsed = new Subject<{ card: CardModel; cost: number }>();
  clearSearch = new Subject(); // OnSkillResetCardSearchParam
  checkReloads = new Subject(); // OnSkillCheckDeckOut
  afterReload = new Subject(); // AfterDeckReloadSubject
}

export type LiveState = "ready" | "playing" | "finished";

/**
 * A live, without its picture: QuestLiveController (Initialize 0x433EAD8, AlterUpdate 0x433F688, AlterUpdateHeart
 * 0x433FA14, OnChangeSection 0x433F098). `tick(songTime)` is one frame, in the game's order; between frames a player can
 * `collect()`, `use(i)` a card of the hand or `specialAppeal()`. The same draws and the same calls give the same live.
 */
export class Live {
  readonly set: StageSet;
  readonly bonus: LiveBonus;
  readonly on = new Presenter();
  readonly singers: CardParameter[];
  readonly endTime: number;
  readonly sectionTimes: number[];
  readonly boosts: Boosts;
  readonly proxy = new Proxy();
  readonly moodValue = new MoodBuffValue(0);
  readonly ap: SkillGauge;
  readonly voltage: VoltageGauge;
  readonly mental: MentalGauge;
  readonly score: ScoreGauge;
  readonly hearts: Hearts;
  readonly deck: Deck;
  readonly hand: Hand;
  /** the center's スペシャルアピール: once a live */
  readonly appeal: { skill: SkillModel; used: boolean } | null;
  private readonly sections: Section[];
  /** the fever section's place, from 0 */
  readonly fever: number;
  /** QuestLiveAutoPlay's switches, as a new save has them (SaveDataStorage's constructor, 0x3F37A18): both on */
  readonly auto = { collect: true, skills: true, collectAt: 100 };
  private lastAutoUse = 0;
  private next = 0;
  private last = 0;
  songTime = 0;
  section = 0;
  state: LiveState = "ready";
  /** the play report's score line: every change, by the song's milliseconds */
  readonly report: { time: number; score: bigint; hearts: number; rank: number; lapsed: boolean }[] = [];

  constructor(set: StageSet, bonus: LiveBonus, rng: Rng) {
    this.set = set;
    this.bonus = bonus;
    if (set.stage.stageSkills) throw new Error("this stage's own skills aren't ported yet, so it can't be played");
    const { music, deck } = set;
    const end = set.chart.find((k) => k[1] === ChartKey.MusicEnd);
    this.endTime = f(f(end ? end[0] : music.playTime) / 1000);
    this.sectionTimes = set.chart.filter((k) => k[1] === ChartKey.SectionChange).map((k) => f(f(k[0]) / 1000));
    const sings = (c: number) => c === music.center || music.singers.includes(c);
    this.singers = deck.filter((d) => sings(d.chara) && d.main).map((d) => new CardParameter(d.main!, d.sides, music.type, this.endTime));
    this.boosts = new Boosts((unit) => {
      throw new Error(`unit ${unit}'s members aren't in the data yet`);
    });
    this.moodValue.min = -100;
    this.moodValue.max = 100;

    // the order of QuestLiveController.Initialize, which is the order their listeners run in
    this.voltage = new VoltageGauge(this);
    this.hearts = new Hearts(this);
    this.deck = new Deck(this, rng);
    this.hand = new Hand(this);
    const center = deck.find((d) => d.chara === music.center)?.main;
    this.appeal = center?.sa ? { skill: new SkillModel(this, new CardModel(this, center), center.sa, SkillType.SpecialAppeal), used: false } : null;
    this.score = new ScoreGauge(this);
    const sideMax = music.term <= 103 ? 2 : 1;
    this.ap = new SkillGauge(this, deck.reduce((n, d) => n + sideMax + (d.main ? 0 : 1) - d.sides.length, 0));
    this.mental = new MentalGauge(this);
    for (const d of deck) for (const c of [d.main, ...d.sides]) if (c) this.deck.cards.push(new CardModel(this, c, c.id === set.ace));
    // CreateQuestSectionDataArray (0x43518C8): the stage's section 0 is the fever's, played in the song's fever section
    // (FeverSectionNo, from 1); the others follow in order around it
    const [feverSkill, ...others] = set.sections;
    this.fever = music.fever - 1;
    this.sections = set.sections.map((_, i) => createSection(this, i === this.fever ? feverSkill : others.shift()!));
    this.hand.drawInitial();
  }

  get mood(): number {
    return toInt(this.moodValue.value);
  }
  /** GetCurrentHeartRank (0x4340518): voltage level x hearts on stage against 100 / 200 / 360 / 720, inside the level's range */
  get heartRank(): number {
    const v = this.voltage.level * this.hearts.count;
    let rank = 0;
    while (rank < HEART_RANK_AT.length && v >= HEART_RANK_AT[rank]) rank++;
    const s = this.voltageSetting();
    return s ? (rank < s[1] ? s[1] : Math.min(rank, s[2])) : rank;
  }
  /** GetStageVoltageLevelSettingsRecord (0x434D110): the highest row at or under the level */
  voltageSetting(): [number, number, number, number] | undefined {
    const { level } = this.voltage;
    let best: [number, number, number, number] | undefined;
    for (const r of this.set.voltageRanks) if (r[0] <= level && (!best || r[0] > best[0])) best = r;
    return best;
  }

  /** the icon of the `i`th section as it's played */
  sectionIcon(i: number): number {
    const { sections } = this.set;
    return i === this.fever ? sections[0]?.icon ?? 0 : sections[i < this.fever ? i + 1 : i]?.icon ?? 0;
  }

  start(): void {
    this.state = "playing";
    this.on.stageStart.next();
    this.enterSection(true);
  }
  private enterSection(first: boolean): void {
    if (!first) {
      this.hearts.collect(false);
      this.sections[this.section]?.end();
      this.section++;
    }
    this.on.sectionChange.next(this.section);
    this.sections[this.section]?.begin();
    this.on.sectionStart.next(this.section);
  }

  /** One frame at a song time in seconds, as AlterUpdate */
  tick(songTime: number): void {
    if (this.state !== "playing") return;
    this.songTime = f(songTime);
    // QuestLiveTimelineController.IsFinish (0x43748B8)
    if (songTime >= this.set.music.timeline || songTime >= this.endTime) {
      this.songTime = f(Math.min(songTime, this.set.music.timeline));
      this.hearts.collect(false);
      this.state = "finished";
      return;
    }
    const dt = f(this.songTime - this.last);
    this.ap.update(dt);
    this.voltage.update(dt);
    this.mental.update(dt);
    this.hand.update(dt);
    this.autoUse();
    for (; this.next < this.set.chart.length; this.next++) {
      const [ms, kind, value, ratio] = this.set.chart[this.next];
      if (f(f(ms) / 1000) > this.songTime) break;
      if (kind === ChartKey.Heart) this.hearts.beat(f(f(ratio) / 10000));
      else if (kind === ChartKey.Mood) this.moodValue.baseValue = value;
      else if (kind === ChartKey.SectionChange) this.enterSection(false);
    }
    this.hearts.update(dt);
    this.on.update.next(dt);
    this.last = this.songTime;
  }

  /**
   * AlterUpdateAutoPlay (0x4314240) and ChoiceTopPrioritySkill (0x4316084): twice a second at most, the cheapest card,
   * the first of them in the hand; one that puts the hand back only when it's all there is, or the AP is full.
   */
  private autoUse(): void {
    if (!this.auto.skills || this.songTime - this.lastAutoUse < 0.5 || !this.hand.ready || !this.hand.cards.length) return;
    const { cards } = this.hand;
    const cheapest = (list: typeof cards) => list.find((c) => c.cost === Math.min(...list.map((x) => x.cost)))!;
    const keep = cards.filter((c) => c.skill?.data.main !== Action.Reshuffle && !c.skill?.effects.some((e) => e.action === Action.Reshuffle));
    let c = keep.length ? cheapest(keep) : cheapest(cards);
    if (keep.length && c.cost > this.ap.point && this.ap.point === this.ap.max) c = cheapest(cards);
    if (this.use(cards.indexOf(c))) this.lastAutoUse = this.songTime;
  }

  /** OnClickHeartCollectButton (0x43420A8) */
  collect(): number {
    return this.state === "playing" ? this.hearts.collect(true) : 0;
  }
  canUse(index: number): boolean {
    const c = this.hand.cards[index];
    return this.state === "playing" && !!c && this.hand.ready && !this.mental.isDown && c.cost <= this.ap.point && c.board === Board.Hand;
  }
  use(index: number): boolean {
    if (!this.canUse(index)) return false;
    this.hand.use(index);
    return true;
  }
  canAppeal(): boolean {
    return this.state === "playing" && !!this.appeal && !this.appeal.used && !this.mental.isDown && this.appeal.skill.cost <= this.ap.point;
  }
  /** QuestLiveSpecialAppealModel.SkillActivate (0x436BF9C) */
  specialAppeal(): boolean {
    if (!this.canAppeal()) return false;
    const a = this.appeal!;
    a.used = true;
    const { cost } = a.skill;
    this.ap.use(cost);
    a.skill.activate(cost, false);
    return true;
  }

  /** OnCollectHeart (0x43420DC) */
  onCollect(n: number, rank: number, lapsed: boolean, delay = lapsed ? 0.5 : 0.8): void {
    if (n < 1) return;
    const amount = this.score.worth(n, rank, lapsed);
    this.score.add(amount);
    this.on.love.next({ amount, hearts: n, rank, lapsed, delay });
    this.report.push({ time: toInt(f(this.songTime * 1000)), score: this.score.total, hearts: n, rank, lapsed });
    if (!lapsed) this.on.heartCollect.next(n);
  }
  /** OnChangeMentalStatus (0x43410B8) */
  onMentalStatus(down: boolean): void {
    if (down) this.voltage.onMentalDown();
  }
  /** QuestLiveCurrentMood.ChangeMoodValueSkill (0x434894C): false when a card on stage took it */
  changeMood(b: MoodOrderBuff, absorb: boolean): boolean {
    const before = Math.trunc(this.moodValue.valueWithoutLimit);
    this.moodValue.addOrder(b);
    const by = Math.trunc(this.moodValue.valueWithoutLimit) - before;
    if (absorb) {
      this.moodValue.removeOrder(b);
      if (this.proxy.absorb(Action.ChangeMoodValue, by)) return false;
      this.moodValue.addOrder(b);
    }
    return true;
  }
  tokenCount(card: CardDef, n: number, series: number[]): number {
    return Math.ceil(this.boosts.apply(Action.TokenCard, card, n, series));
  }
  addTokens(def: CardDef, n: number): void {
    this.addToDeck(Array.from({ length: n }, () => new CardModel(this, def)));
  }
  addToDeck(cards: CardModel[]): void {
    this.deck.cards.push(...cards);
    for (const c of cards) this.sections[this.section]?.newCard(c);
  }
  skillKey(series: number, level: number): string {
    const keys = Object.keys(this.set.skills).filter((k) => k.startsWith(`${series}:`));
    const k = keys.find((x) => x === `${series}:${level}`) ?? keys[keys.length - 1];
    if (!k) throw new Error(`no skill ${series} in the data`);
    return k;
  }
  matches(c: CardModel, s: CardSearch): boolean {
    if (s.type === 1) return c.skill?.data.main === s.id;
    if (s.type === 2) return c.def.chara === s.id;
    if (s.type === 4) return !!c.def.tokenSeries?.includes(s.id);
    throw new Error("searching by unit isn't ported yet");
  }
}

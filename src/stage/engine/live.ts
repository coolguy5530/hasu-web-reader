import { FRIEND, type AppealToken, type CardDef, type LiveBonus, type StageSet } from "./data.ts";
import { type Buff, BuffType, MoodBuffValue, type MoodOrderBuff } from "./buffs.ts";
import { Action, Board, ChartKey } from "./actions.ts";
import { CardModel, CardParameter, SkillModel, SkillType, modeSkills } from "./cards.ts";
import "./effects.ts";
import { type CardSearch, Deck, Hand, type Rng } from "./deck.ts";
import { Subject } from "./events.ts";
import { Combo, Converts, Genesis, Limits, Missions, Modes } from "./managers.ts";
import { FLOWER_RANK_AT, HEART_RANK_AT, MentalGauge, type MentalAdd, type MentalBarrier, ScoreGauge, SkillGauge, VoltageGauge, type VoltageAdd } from "./gauges.ts";
import { type HeartBatch, Hearts, type SkillHearts } from "./hearts.ts";
import { LATEST, RULES, type RuleSet } from "./rules.ts";
import { Boosts, Proxy } from "./proxy.ts";
import { type Section, createSection } from "./sections.ts";
import { StageSkills } from "./stageSkills.ts";
import { PlayReport, type ReportMember } from "./report.ts";
import { f, toInt } from "./num.ts";

/** QuestLiveLivePresenter's subjects, the ones used so far; the comment is the game's name where it differs */
export class Presenter {
  update = new Subject<number>(); // ForSkillAlterUpdateSubject
  sectionChange = new Subject<number>(); // ForSkillSectionChangeSubject
  sectionStart = new Subject<number>(); // ForSkillSectionStartSubject
  stageStart = new Subject();
  beforeUseSkill = new Subject<SkillModel>();
  useSkill = new Subject<{ skill: SkillModel; cost: number; isSkill: boolean; mission: boolean }>();
  skillEffect = new Subject<{ action: number; amount: number }>(); // ForSkillUseSkillEffectSubject
  apSpent = new Subject<{ cost: number; skill: SkillModel; isSkill: boolean }>(); // ForSkillUseSkillPointSubject
  skillUsed = new Subject(); // OnSkillUseCountSubject
  skillUsedBy = new Subject<{ main: number; chara: number }>(); // OnSkillIdUseSubject
  beatHeart = new Subject(); // ForSkillCreateBeatHeartSubject
  beatHeartValue = new Subject<number>(); // OnUpdateBeatHeartValue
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
  sectionVoltageAdd = new Subject<number>();
  sectionVoltageMultiply = new Subject<number>();
  voltageBaseLevel = new Subject<number>();
  voltageZero = new Subject(); // ForSkillVoltagePointZeroSubject
  bonusScore = new Subject<number>(); // ForSkillBonusScoreValueSubject
  modeChange = new Subject<number>(); // OnAfterModeStateChange
  genesis = new Subject<boolean>(); // OnSkillGenesis and OnFinishSkillGenesis
  mission = new Subject<"new" | "clear" | "skip">();
  cardGauge = new Subject<CardModel>(); // OnSkillCardGaugeUpdate
  deckSplit = new Subject<boolean>();
  appealsChange = new Subject(); // OnSkillAddSpecialAppealToken
  voltageInduce = new Subject<number>();
  mentalAdd = new Subject<MentalAdd>(); // OnSkillMentalUp
  mentalBarrier = new Subject<MentalBarrier>();
  mentalChange = new Subject<number>();
  mentalRecover = new Subject<number>();
  mentalInduce = new Subject<number>(); // ForSkillMentalRecoverInduceSubject
  barrierInduce = new Subject<number>();
  afterMentalDown = new Subject();
  /** for the picture and the sound: mental's just gone down */
  mentalRunsOut = new Subject();
  sectionMentalAdd = new Subject<number>();
  sectionMentalMultiply = new Subject<number>();
  sectionApMultiply = new Subject<number>();
  reshuffle = new Subject<{ to: number; reload: boolean; keepReloads: boolean; by: CardModel | null; skill: SkillModel | null }>();
  handAdd = new Subject<{ n: number; amount: number }>();
  handAddEnd = new Subject<number>();
  handChange = new Subject();
  boardChange = new Subject();
  cardLeavesStage = new Subject<CardModel>(); // ForSkillCardMoveInduceSubject
  /** a card is about to be used, and has been */
  cardUse = new Subject<CardModel>();
  cardUsed = new Subject<{ card: CardModel; cost: number }>();
  /** a special appeal, the center's or an added one */
  appealUsed = new Subject<SkillModel>();
  /** a section's rule starts and ends (OnStartSectionEffect, OnStopSectionEffect), and which of its pictures it shows */
  sectionEffect = new Subject<{ action: number; look: number }>();
  sectionEffectEnd = new Subject<number>();
  clearSearch = new Subject(); // OnSkillResetCardSearchParam
  checkReloads = new Subject(); // OnSkillCheckDeckOut
  afterReload = new Subject(); // AfterDeckReloadSubject
}

export type LiveState = "ready" | "playing" | "finished";

/** QuestLiveSpecialAppealModel: the center's own, or a card's extra one, which waits instead of being used up */
export class Appeal {
  used = false;
  private readonly skills: SkillModel[];
  private readonly mode: number;
  private readonly live: Live;
  /** SpecialAppealTokenData: seconds it waits after a use, and has left to */
  readonly token: { set: number; cool: number; left: number; from: AppealToken } | null;
  constructor(live: Live, card: CardModel, key: string, token: Appeal["token"] = null) {
    this.live = live;
    this.token = token;
    const { list, mode } = modeSkills(live, card, key, SkillType.SpecialAppeal);
    [this.skills, this.mode] = [list, mode];
  }
  get skill(): SkillModel {
    return this.skills[this.live.modes.index(this.mode)];
  }
  get card(): CardModel {
    return this.skills[0].card;
  }
  /** its cost is its own: a change to the card's leaves it alone (AddSkillCostBuff 0x436E88C) */
  addCost(b: Buff): void {
    for (const s of this.skills) s.costValue.add(b);
  }
  removeCost(b: Buff): void {
    for (const s of this.skills) s.costValue.remove(b);
  }
}

/**
 * A live, without its picture: QuestLiveController (Initialize 0x433EAD8, AlterUpdate 0x433F688, AlterUpdateHeart
 * 0x433FA14, OnChangeSection 0x433F098). `tick(songTime)` is one frame, in the game's order; between frames a player can
 * `collect()`, `use(i)` a card of the hand or `specialAppeal()`. The same draws and the same calls give the same live.
 */
export class Live {
  readonly set: StageSet;
  readonly bonus: LiveBonus;
  /** how the client of the set's time scored (rules.ts) */
  readonly rules: RuleSet;
  readonly on = new Presenter();
  readonly singers: CardParameter[];
  readonly endTime: number;
  readonly sectionTimes: number[];
  readonly boosts: Boosts;
  readonly proxy = new Proxy();
  readonly genesis = new Genesis(this);
  readonly converts = new Converts(this);
  readonly modes = new Modes(this);
  readonly limits = new Limits(this);
  readonly combo = new Combo(this);
  readonly missions: Missions;
  readonly stageSkills: StageSkills;
  readonly moodValue = new MoodBuffValue(0);
  readonly ap: SkillGauge;
  readonly voltage: VoltageGauge;
  readonly mental: MentalGauge;
  readonly score: ScoreGauge;
  readonly hearts: Hearts;
  readonly deck: Deck;
  readonly hand: Hand;
  /** the center's スペシャルアピール: once a live */
  readonly appeal: Appeal | null;
  /** the EXスペシャルアピール of the deck's cards, whoever is the center, and then the ones skills add, in the members' order */
  readonly moreAppeals: Appeal[] = [];
  /** as their list has them (TPopupQuestLiveExSpecialAppeal.InitAsync 0x436F2A0): the center's, the cards' by id, the added ones */
  get appeals(): Appeal[] {
    const own = this.moreAppeals.filter((a) => !a.token).sort((a, b) => a.card.def.id - b.card.def.id);
    return [...(this.appeal ? [this.appeal] : []), ...own, ...this.moreAppeals.filter((a) => a.token)];
  }
  /** the special appeal's button opens the list instead of using the center's (_isExSpecialAppeal) */
  get listsAppeals(): boolean {
    return this.moreAppeals.length > 0 || this.deck.isSplit;
  }
  /** how many cards a full deck has: three a member in 103rd songs, two since (get_DeckCardMax 0x434CB6C) */
  readonly deckMax: number;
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
  /** every collection's LOVE, by the song's milliseconds (what the recorded play is checked against) */
  readonly report: { time: number; score: bigint; hearts: number; rank: number; lapsed: boolean }[] = [];
  /** what the result's play report shows */
  readonly playReport = new PlayReport();
  /** which member's card each of the deck's own is, and which of its places: 0 the main, then the sides */
  private readonly places = new Map<CardModel, [ReportMember, number]>();

  constructor(set: StageSet, bonus: LiveBonus, rng: Rng) {
    this.set = set;
    this.bonus = bonus;
    this.rules = set.rules ? RULES[set.rules] : LATEST;
    if (!this.rules) throw new Error(`no scoring rules for client ${set.rules}`);
    const { music, deck } = set;
    const end = set.chart.find((k) => k[1] === ChartKey.MusicEnd);
    this.endTime = f(f(end ? end[0] : music.playTime) / 1000);
    this.sectionTimes = set.chart.filter((k) => k[1] === ChartKey.SectionChange).map((k) => f(f(k[0]) / 1000));
    const sings = (c: number) => c === music.center || music.singers.includes(c);
    this.singers = deck.filter((d) => sings(d.chara) && d.main).map((d) => new CardParameter(d.main!, d.sides, music.type, this.endTime));
    this.boosts = new Boosts((unit, chara) => this.isUnitMember(unit, chara));
    this.deckMax = (music.term <= 103 ? 3 : 2) * deck.length;
    this.moodValue.min = -100;
    this.moodValue.max = 100;

    // the order of QuestLiveController.Initialize, which is the order their listeners run in
    this.voltage = new VoltageGauge(this);
    this.hearts = new Hearts(this);
    this.deck = new Deck(this, rng);
    this.hand = new Hand(this);
    const center = deck.find((d) => d.chara === music.center)?.main;
    this.score = new ScoreGauge(this);
    const sideMax = music.term <= 103 ? 2 : 1;
    // a friend's card's place doesn't count as short of any (ExcludeFriendCardCount 0x4340240)
    this.ap = new SkillGauge(this, deck.reduce((n, d) => (d.chara === FRIEND ? n : n + sideMax + (d.main ? 0 : 1) - d.sides.length), 0));
    this.mental = new MentalGauge(this);
    this.missions = new Missions(this);
    this.stageSkills = new StageSkills(this);
    const cards = new Map<CardDef, CardModel>();
    for (const d of deck) {
      // CharacterInfo (QuestLiveSceneModel.GetMasterData): the center 1, a singer 2, the others 3
      const member: ReportMember = { chara: d.chara, position: d.chara === music.center ? 1 : music.singers.includes(d.chara) ? 2 : 3, cards: [null, null, null], uses: [0, 0, 0] };
      this.playReport.members.push(member);
      // the main card's place is 0, the sides' 1 and 2
      for (const [place, c] of [[0, d.main], ...d.sides.map((s, i) => [d.sideAt?.[i] ?? i + 1, s] as const)] as const) {
        if (!c) continue;
        const m = new CardModel(this, c, c.id === set.ace && d.chara !== FRIEND);
        cards.set(c, m);
        member.cards[place] = m;
        this.places.set(m, [member, place]);
        this.deck.add(m);
      }
    }
    // Initialize (0x436CDCC) takes the center's card from the deck itself
    this.appeal = center?.sa ? new Appeal(this, cards.get(center)!, center.sa) : null;
    // every card of the deck with an EXスペシャルアピール, main, side or lent, has it to use once (0x436C9F4); the center's own is there twice
    for (const [c, m] of cards) if (c.sa && set.skills[c.sa].ex) this.moreAppeals.push(new Appeal(this, m, c.sa));
    // CreateQuestSectionDataArray (0x43518C8): the stage's section 0 is the fever's, played in the song's fever section
    // (FeverSectionNo, from 1); the others follow in order around it
    const [feverSkill, ...others] = set.sections;
    this.fever = music.fever - 1;
    this.sections = set.sections.map((_, i) => createSection(this, i === this.fever ? feverSkill : others.shift()!));
    // a grade's added skills are section effects that start with the live and never end (QuestLiveGradeAddSkillModel 0x433089C)
    if (set.gradeSkills?.length) createSection(this, { text: "", icon: 0, effects: set.gradeSkills }, false).begin();
    this.hand.drawInitial();
  }

  /** every card of the live, wherever it is, in the deck's order (GetAllCardList 0x431207C) */
  get allCards(): CardModel[] {
    return [...this.deck.all, ...this.deck.excluded];
  }
  get mood(): number {
    return toInt(this.moodValue.value);
  }
  /** IsUnitMember (0x434CF94) */
  isUnitMember(unit: number, chara: number): boolean {
    const { units } = this.set;
    if (!units) throw new Error("the units' members aren't in the data");
    return !!units[unit]?.includes(chara);
  }
  /** GetTargetMemberFanLevelTotal (0x434CDF0) */
  fanLevels(charas: number[]): number {
    return charas.reduce((s, c) => s + (this.bonus.fanLevels?.[c] ?? 0), 0);
  }
  /**
   * GetCurrentHeartRank (0x4340518): voltage level x hearts on stage against 100 / 200 / 360 / 720, inside the level's range;
   * the top one while voltage has no end. During 開花宣言 GetCurrentFlowerRank (0x43406AC): the flowers' square root instead.
   */
  get heartRank(): number {
    if (this.genesis.active) {
      const { gauge } = this.genesis;
      const v = gauge > 0 ? f(f(Math.sqrt(f(gauge))) * f(this.hearts.count)) : 0;
      return FLOWER_RANK_AT.filter((n) => v >= n).length;
    }
    if (this.voltage.infinity) return HEART_RANK_AT.length;
    const v = this.voltage.level * this.hearts.count;
    let rank = 0;
    while (rank < HEART_RANK_AT.length && v >= HEART_RANK_AT[rank]) rank++;
    const s = this.voltageSetting();
    return s ? (rank < s[1] ? s[1] : Math.min(rank, s[2])) : rank;
  }
  /** GetStageVoltageLevelSettingsRecord (0x434D110): the highest row at or under the level; none before 4.3.0, which had no table */
  voltageSetting(): [number, number, number, number] | undefined {
    if (!this.rules.voltageTables) return undefined;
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
      // FinishLive (0x433F4D8): the report's lines go on to the song's end
      const end = toInt(f(this.endTime * 1000));
      this.playReport.keepScore(end, this.score.total);
      this.playReport.keepMood(end, this.mood);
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
    this.combo.update(dt);
    this.missions.update(dt);
    this.playReport.updateMood(toInt(f(this.songTime * 1000)), this.mood); // QuestLiveAnalyzer.AlterUpdate
    for (const a of this.moreAppeals) if (a.token) a.token.left = Math.max(0, f(a.token.left - dt));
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
    if (keep.length && !this.ap.pays(c.cost) && this.ap.point === this.ap.max) c = cheapest(cards);
    if (this.use(cards.indexOf(c))) this.lastAutoUse = this.songTime;
  }

  /** OnClickHeartCollectButton (0x43420A8) */
  collect(): number {
    return this.state === "playing" ? this.hearts.collect(true) : 0;
  }
  canUse(index: number): boolean {
    const c = this.hand.cards[index];
    return this.state === "playing" && !!c && this.hand.ready && !this.mental.isDown && this.ap.pays(c.cost) && c.board === Board.Hand;
  }
  use(index: number): boolean {
    if (!this.canUse(index)) return false;
    this.hand.use(index);
    return true;
  }
  canAppeal(a: Appeal | null = this.appeal): boolean {
    if (this.state !== "playing" || !a || this.mental.isDown || !this.ap.pays(a.skill.cost)) return false;
    return a.token ? a.token.left <= 0 : !a.used;
  }
  /** seconds an added one waits after a use */
  appealWait(a: Appeal): number {
    return a.token ? f(a.token.cool * f(f(this.set.music.songTime) / 10000)) : 0;
  }
  /** QuestLiveSpecialAppealModel.SkillActivate (0x436BF9C); an added one makes its whole set wait (OnUseSpecialAppealSkill 0x43849E0) */
  specialAppeal(a: Appeal | null = this.appeal): boolean {
    if (!a || !this.canAppeal(a)) return false;
    a.used = true;
    const { skill } = a;
    const { cost } = skill;
    this.ap.use(cost);
    this.on.appealUsed.next(skill);
    skill.activate(cost, false);
    // OnCallbackUseSpecialSkill (0x4341FE8): the center's own (not an EXスペシャルアピール), and the LOVE once it has run
    if (a === this.appeal) this.playReport.appeal = [toInt(f(this.songTime * 1000)), this.score.total];
    if (a.token) {
      const wait = this.appealWait(a);
      for (const x of this.moreAppeals) if (x.token?.set === a.token.set) x.token.left = Math.max(x.token.left, wait);
    }
    return true;
  }
  /** What AddSpecialAppealToken adds (0x43835E4): one for each row of the set not there yet, in the members' order */
  addAppealTokens(set: number, cool: number, level: number): void {
    const rows = this.set.appealTokens?.[set];
    if (!rows) throw new Error(`no special appeal set ${set} in the data`);
    const left = this.moreAppeals.reduce((m, a) => Math.max(m, a.token?.left ?? 0), 0);
    for (const r of rows) {
      if (this.moreAppeals.some((a) => a.token?.from === r)) continue;
      const def: CardDef = {
        id: r.card, series: 0, name: "", chara: 0, rarity: 0, mood: r.mood, style: r.style, bp: 0, smile: 0, pure: 0, cool: 0, mental: 0,
      };
      const key = this.skillKey(r.skill, level);
      this.moreAppeals.push(new Appeal(this, new CardModel(this, def), key, { set, cool, left, from: r }));
    }
    this.on.appealsChange.next();
  }

  /** A card of the hand has been used: its member's count for its place goes up (QuestLiveDeckManager.ActiveSkill 0x4311B38, by its CardType) */
  countUse(card: CardModel): void {
    const p = this.places.get(card);
    if (p) p[0].uses[p[1]]++;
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
    if (!down) return;
    this.on.mentalRunsOut.next();
    this.voltage.onMentalDown();
    this.missions.mentalDown();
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
  /** ChangeMoodValueSection (0x43487F8): a multiply under 1 isn't something a card can take */
  changeMoodSection(b: Buff): boolean {
    const before = Math.trunc(this.moodValue.valueWithoutLimit);
    this.moodValue.add(b);
    if (b.type === BuffType.Multiply && b.value < 1) return true;
    const by = Math.trunc(this.moodValue.valueWithoutLimit) - before;
    this.moodValue.remove(b);
    if (this.proxy.absorb(Action.ChangeMoodValue, by)) return false;
    this.moodValue.add(b);
    return true;
  }
  tokenCount(card: CardDef, n: number, series: number[]): number {
    return Math.ceil(this.boosts.apply(Action.TokenCard, card, n, series));
  }
  addTokens(def: CardDef, n: number): void {
    this.addToDeck(Array.from({ length: n }, () => new CardModel(this, def)));
  }
  addToDeck(cards: CardModel[]): void {
    for (const c of cards) this.deck.add(c);
    // AddDeckCardModelsToDeckList (0x4340B20): what's running changes the new cards' costs too, in the order it began
    for (const c of cards) this.stageSkills.newCard(c, 0, this.section - 1);
    for (const c of cards) this.sections[this.section]?.newCard(c);
    for (const c of cards) this.stageSkills.newCard(c, this.section, this.set.sections.length - 1);
  }
  skillKey(series: number, level: number): string {
    const keys = Object.keys(this.set.skills).filter((k) => k.startsWith(`${series}:`));
    const k = keys.find((x) => x === `${series}:${level}`) ?? keys[keys.length - 1];
    if (!k) throw new Error(`no skill ${series} in the data`);
    return k;
  }
  matches(c: CardModel, s: CardSearch): boolean {
    if (s.type === 1) return c.main === s.id;
    if (s.type === 2) return c.def.chara === s.id;
    if (s.type === 3) return this.isUnitMember(s.id, c.def.chara);
    return s.type === 4 && !!c.def.tokenSeries?.includes(s.id);
  }
}

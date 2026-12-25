import type { Live } from "../live.ts";
import { Action, Board, Draw } from "../actions.ts";
import { SkillType } from "../cards.ts";
import { Disposables } from "../events.ts";
import { Effect, type Undo, childOf, toFactor, toValue, undo } from "../effect.ts";
import { f } from "../num.ts";

/** CheckSectionNumber (0x4389258): sections are numbered from 1 without the fever one, which is 99 */
export function isSection(live: Live, n: number): boolean {
  const { section, fever } = live;
  return section === fever ? n === 99 : section - Number(section > fever) + 1 === n;
}

/** 12: one effect or another, by one of 13 conditions (QuestLiveBranchSkill 0x4388240) */
export class Branch extends Effect {
  readonly yes = childOf(this, "BRANCH_EFFECT_ID1", this.invoke);
  readonly no = childOf(this, "BRANCH_EFFECT_ID2", this.invoke);

  private met(kind: number, n: number, params: number[] | null): boolean {
    const { live } = this;
    switch (kind) {
      case 1: return live.voltage.baseLevel >= n;
      case 2: return live.mental.percent >= toFactor(toValue(n));
      case 3: return live.mood >= n;
      case 4: return live.section + 1 >= n;
      case 5: return isSection(live, n);
      case 6: return live.deck.all.length >= n;
      case 7: return live.deck.all.filter((c) => c.board === Board.Deck).length >= n;
      case 8: return live.deck.all.filter((c) => c.board === Board.Graveyard).length >= n;
      case 9: return (params ? live.deck.all.filter((c) => c.def.tokenSeries?.some((s) => params.includes(s))).length : 0) >= n;
      case 10: return live.fanLevels(params ?? []) >= n;
      case 11: return toValue(n) <= live.hearts.beatDisplay;
      // 1 happy, 2 neutral, 3 melow
      case 12: return (live.mood > 0 ? 1 : live.mood < 0 ? 3 : 2) === n;
      case 13: return live.deck.excluded.length >= n;
    }
    return false;
  }
  protected activate(): void {
    const kind = this.num("BRANCH_TYPE");
    const n = this.num("BRANCH_VALUE");
    const params = this.listOrNull("BRANCH_TARGET_PARAMS");
    if (this.lastsWithCard) return this.watch(kind, n, params);
    const o = { undo: !!this.undoing, notify: this.notify, checkReloads: this.checkReloads };
    const u = this.undoing;
    const done: (Undo | null)[] = [];
    if (u)
      u.end = () => {
        u.end = null;
        for (const d of done.splice(0)) undo(d);
      };
    const run = (e: Effect | null) => {
      if (e) done.push(e.run(o));
    };
    // voltage and mental are flowers during 開花宣言: both sides happen
    if ((kind === 1 || kind === 2) && this.live.genesis.active) {
      run(this.yes);
      run(this.no);
    } else run(this.met(kind, n, params) ? this.yes : this.no);
  }
  /** SkillActivatePermanent (0x4388634): in the hand it swaps sides as the condition changes */
  private watch(kind: number, n: number, params: number[] | null): void {
    const { on } = this.live;
    let current: Effect | null = null;
    let running: Undo | null = null;
    const go = () => {
      const next = this.met(kind, n, params) ? this.yes : this.no;
      if (current === next) return;
      undo(running);
      running = null;
      current = next;
      if (next) running = next.run({ undo: true, checkReloads: true });
    };
    const off = new Disposables();
    const u = this.undoing;
    if (u)
      u.end = () => {
        u.end = null;
        off.dispose();
        undo(running);
      };
    if (kind === 1) off.add(on.voltageBaseLevel.subscribe(go));
    else if (kind === 2) off.add(on.mentalChange.subscribe(go));
    else if (kind === 3 || kind === 12) off.add(on.update.subscribe(go));
    else if (kind === 4 || kind === 5) off.add(on.sectionChange.subscribe(go));
    else if (kind === 11) off.add(on.beatHeartValue.subscribe(go));
    else if (kind !== 10) off.add(on.boardChange.subscribe(go));
    go();
  }
}

/** 901: as the card is drawn during the live (QuestLiveDrawSuccessInduceAbility 0x437E8A0) */
export class DrawSuccessInduce extends Effect {
  readonly yes = childOf(this, "DRAW_SUCCESS_INDUCE_EFFECT_ID1", Action.DrawSuccessInduce);
  readonly no = childOf(this, "DRAW_SUCCESS_INDUCE_EFFECT_ID2", Action.DrawSuccessInduce);
  protected activate(): void {
    const T = "DRAW_SUCCESS_INDUCE";
    const { live } = this;
    const kind = this.num(`${T}_BRANCH_TYPE`);
    const n = this.num(`${T}_BRANCH_VALUE`);
    const stays = (this.has(`${T}_DISABLED_TYPE`) ? this.num(`${T}_DISABLED_TYPE`) : Number(kind === 3)) === 1;
    if ((kind === 2 || kind === 5) && live.genesis.active) {
      this.go(this.yes, stays);
      this.go(this.no, stays);
      return;
    }
    const met =
      kind === 1 || kind === 3 ? true
      : kind === 2 ? live.mental.percent <= toFactor(toValue(n))
      : kind === 4 ? toValue(n) >= live.mood
      : kind === 5 ? toValue(n) >= live.voltage.baseLevel
      : kind === 6 ? live.section + 1 <= n : kind === 7 && isSection(live, n);
    this.go(met ? this.yes : this.no, stays);
  }
  /** its effect either stays, or ends as the card leaves the hand */
  private go(e: Effect | null, stays: boolean): void {
    if (!e) return;
    if (stays) {
      e.run();
      return;
    }
    const u = e.run({ undo: true });
    this.skill.card.inHand.left.subscribe(() => undo(u));
  }
}

/** 902: how likely the card is to be drawn next (QuestLiveOnDrawInduceAbility 0x4381FD8) */
export class OnDrawInduce extends Effect {
  protected activate(): void {
    const T = "ON_DRAW_INDUCE";
    const { live, skill } = this;
    const { card } = skill;
    if (card.drawWeight === 0) return;
    const { hand } = live;
    const kind = this.num(`${T}_CONDITION_TYPE`);
    const id = this.num(`${T}_CONDITION_VALUE`);
    const want = this.num(`${T}_CONDITION_NOT_FLAG`) !== 2;
    const byUse = hand.drawType === Draw.UseSkill;
    let met: boolean;
    if (kind === 1) met = (byUse && hand.useCard!.def.chara === id) === want;
    else if (kind === 2) {
      if (!byUse) met = false;
      else if (hand.useSkill?.type === SkillType.SpecialAppeal) met = hand.useSkill.data.main === id;
      else met = (hand.useCard!.main === id) === want;
    } else if (kind === 3) met = isSection(live, id) === want;
    else if (kind === 4) met = (hand.drawType === Draw.LiveStart) === want;
    else if (kind === 5) met = (byUse && live.isUnitMember(id, hand.useCard!.def.chara)) === want;
    else throw new Error(`no draw condition ${kind}`);
    const how = this.num(`${T}_PROBABILITY_TYPE`);
    const p = !met ? 10000 : how === 1 ? -1 : how === 2 ? 0 : this.num(`${T}_PROBABILITY_NUM`);
    if (card.drawWeight < 0) {
      if (p === 0) card.drawWeight = 0;
    } else card.drawWeight = p < 0 ? p : Math.trunc((card.drawWeight * p) / 10000);
  }
}

/** 903: while the card waits in the hand, each time something happens (QuestLiveHandInduceAbility 0x43805E8) */
export class HandInduce extends Effect {
  readonly child = childOf(this, "HAND_INDUCE_EFFECT_ID1", Action.HandInduce);
  private active = false;
  get limit(): number {
    return this.num("HAND_INDUCE_LIMIT_NUM");
  }
  private get open(): boolean {
    return this.limit === 0 || this.limit > this.child!.runs;
  }
  protected activate(): void {
    const { child, live, skill } = this;
    if (!child || this.active || !this.open) return;
    this.active = true;
    const { on } = live;
    const { card } = skill;
    const kind = this.num("HAND_INDUCE_TYPE");
    const id = this.num("HAND_INDUCE_TYPE_VALUE");
    const keep = this.num("HAND_INDUCE_LIMIT_MEMOLY_TYPE") === 2;
    const off = new Disposables();
    const u = this.undoing;
    const end = () => {
      if (u) u.end = null;
      off.dispose();
      if (!keep) child.reset();
      this.active = false;
    };
    if (u) u.end = end;
    off.add(card.inHand.left.subscribe(end));
    const go = () => {
      child.run({ checkReloads: true });
      on.cardGauge.next(card);
    };
    const used = (ok: (s: { section: boolean; chara: number; main: number }) => boolean) =>
      off.add(card.inHand.update.subscribe((s) => {
        if (this.open && ok(s)) go();
      }));
    if (kind === 1) used((s) => s.chara === id);
    else if (kind === 2) used((s) => s.main === id);
    else if (kind === 3) {
      let last = live.voltage.baseLevel;
      off.add(on.voltageBaseLevel.subscribe((now) => {
        for (let i = last; i < now && this.open; i++) go();
        last = now;
      }));
    } else if (kind === 4)
      off.add(on.sectionChange.subscribe(() => {
        if (this.open) go();
      }));
    else if (kind === 5) {
      let got = 0;
      off.add(on.heartCollect.subscribe((n) => {
        got += n;
        if (!this.open || got < id) return;
        got = 0;
        go();
      }));
    } else if (kind === 6)
      off.add(on.beforeUseSkill.subscribe((s) => {
        if (this.open && s.card === card && s.type === SkillType.Skill) child.run({ checkReloads: true });
      }));
    else if (kind === 7) used((s) => s.chara > 0 && live.isUnitMember(id, s.chara));
    else if (kind === 8) used((s) => !s.section);
  }
}

/** 904: for as long as the card is in the hand (QuestLiveHandPermanentAbility 0x43817E8) */
export class HandPermanent extends Effect {
  readonly child = childOf(this, "HAND_PERMANENT_EFFECT_ID1", Action.HandPermanent);
  private active = false;
  protected activate(): void {
    if (this.active) return;
    this.active = true;
    const u = this.undoing;
    let running: Undo | null = null;
    let stop = () => {};
    const end = () => {
      stop(); // however it ends: a listener left behind would end the next one, with nothing to undo
      if (u) u.end = null;
      undo(running);
      running = null;
      this.active = false;
    };
    if (u) u.end = end;
    stop = this.skill.card.inHand.left.subscribe(end);
    running = this.child?.run({ undo: true }) ?? null;
  }
}

/** 905: runs another effect as the card is used, up to so many times (QuestLiveUseInduceAbility 0x4382A10) */
export class UseInduce extends Effect {
  readonly child = childOf(this, "USE_INDUCE_EFFECT_ID1", Action.UseInduce);
  protected activate(): void {
    const limit = this.num("USE_INDUCE_LIMIT_NUM");
    if (!this.child || (limit !== 0 && limit <= this.child.runs)) return;
    this.child.run();
  }
}

/** 906: every so many times the card is used (QuestLiveUseCountInduceAbility 0x4382720) */
export class UseCountInduce extends Effect {
  readonly child = childOf(this, "USE_COUNT_INDUCE_EFFECT_ID1", Action.UseCountInduce);
  protected activate(): void {
    const limit = this.num("USE_COUNT_INDUCE_LIMIT_NUM");
    const every = this.num("USE_COUNT_INDUCE_REQUIRE_COUNT");
    const uses = this.skill.card.skill?.useCount ?? 0;
    if ((limit !== 0 && limit <= (this.child?.runs ?? 0)) || (every !== 0 && uses % every !== 0)) return;
    this.child?.run();
  }
}

/** 907: while a barrier is up, or LOVE is raised, past a mark (QuestLiveEffectInduceAbility 0x437F7F8) */
export class EffectInduce extends Effect {
  readonly child = childOf(this, "EFFECT_INDUCE_EFFECT_ID1", Action.EffectInduce);
  private active = false;
  protected activate(): void {
    const { live, child } = this;
    if (this.active) return;
    const target = this.num("EFFECT_INDUCE_TARGET_EFFECT");
    if (target !== 1 && target !== 2) return;
    this.active = true;
    const kind = this.num("EFFECT_INDUCE_THRESHOLD_TYPE");
    const mark = this.value("EFFECT_INDUCE_THRESHOLD_NUM");
    let running: Undo | null = null;
    const set = (on: boolean) => {
      if (on && !running?.end) running = child?.run({ undo: true, checkReloads: true }) ?? null;
      else if (!on && running) {
        undo(running);
        running = null;
      }
    };
    const reaches = (v: number) => kind === 0 || (kind === 1 ? mark <= v : kind === 2 && mark >= v);
    const off = new Disposables();
    const u = this.undoing;
    const end = () => {
      if (u) u.end = null;
      off.dispose();
      set(false);
      this.active = false;
    };
    if (u) u.end = end;
    off.add(this.skill.card.inHand.left.subscribe(end));
    if (target === 1) {
      const check = () => {
        const left = live.mental.barrierLeft();
        // null: none up; below 0: one without an end, which is over any mark and under none
        set(left !== null && (left < 0 ? kind !== 2 : reaches(left)));
      };
      check();
      off.add(live.on.update.subscribe(check));
    } else {
      const check = (v: number) => set(!live.score.bonus.isEmpty && reaches(v));
      check(f(live.score.bonus.value));
      off.add(live.on.bonusScore.subscribe(check));
    }
  }
}

/** 908: as the card, on the stage, goes from there to the discards (QuestLiveCardMoveInduceAbility 0x437BE30) */
export class CardMoveInduce extends Effect {
  readonly child = childOf(this, "EFFECT_INDUCE_ACTION", Action.CardMoveInduce);
  private uses = 0;
  protected activate(): void {
    const { card } = this.skill;
    if (this.num("EFFECT_INDUCE_TIMING") !== 1 || card.board !== Board.Proxy || card.nextBoard !== Board.Graveyard) return;
    this.uses++;
    const limit = this.num("EFFECT_INDUCE_LIMIT_NUM");
    const every = this.num("EFFECT_INDUCE_REQUIRE_NUM");
    if ((limit !== 0 && limit <= (this.child?.runs ?? 0)) || (every !== 0 && this.uses % every !== 0)) return;
    this.child?.run();
  }
}


import type { CardModel } from "../cards.ts";
import type { AbsorbInfo } from "../proxy.ts";
import { Action, Board, Lasts } from "../actions.ts";
import { Buff, BuffGroup, BuffType } from "../buffs.ts";
import { SkillType } from "../cards.ts";
import { Disposables } from "../events.ts";
import { Effect, SKILL_RATE, createEffect, paramKey, toFactor, toValue } from "../effect.ts";
import { ceilToInt, clamp, f, milliSecToSec } from "../num.ts";

/** 13: puts the hand back and draws as many again (QuestLiveReshuffleSkill 0x43A53F8) */
export class Reshuffle extends Effect {
  protected activate(): void {
    this.live.on.reshuffle.next({
      to: this.num("RESHUFFLE_STASH_TYPE") !== 1 ? Board.Graveyard : Board.Deck,
      reload: this.num("RESHUFFLE_RECOVERY_TYPE") === 1, keepReloads: true, by: this.skill.card, skill: this.skill,
    });
    this.skill.card.reshuffled = true;
  }
}

/** 15: what the next cards are looked for by (QuestLiveCardSearchSkill 0x438A070) */
export class CardSearch extends Effect {
  protected activate(): void {
    const s = { type: this.num("CARD_SEARCH_TYPE"), id: this.num("CARD_SEARCH_ID") };
    const list = this.live.deck.searches[2];
    list.push(s);
    const u = this.undoing;
    if (u)
      u.end = () => {
        u.end = null;
        const i = list.indexOf(s);
        if (i >= 0) list.splice(i, 1);
      };
  }
}

/** 17: this card's own AP cost, by one of 15 counts (QuestLiveChangeSkillCostAbility 0x437CE7C, CalcValue 0x437D7A0) */
export class ChangeAP extends Effect {
  protected activate(): void {
    const { live, skill } = this;
    const { card } = skill;
    const { on } = live;
    const kind = this.num("CHANGE_AP_CONDITION_TYPE");
    const id = this.num("CHANGE_AP_CONDITION_ID");
    const [min, max] = [this.value("CHANGE_AP_MIN"), this.value("CHANGE_AP_MAX")];
    let per = f(f(this.value("CHANGE_AP_NUM") - this.addValue) * this.multiply);
    if (per < 0) per = -ceilToInt(this.boosted(Math.abs(per)));
    const now = () => (kind === 1 ? per : Math.ceil(clamp(f(this.count(kind, id) * per), min, max)));
    const b = new Buff(BuffType.Add, now(), BuffGroup.Skill);
    const again = () => (b.value = f(now()));
    card.addCost(b);

    const off = new Disposables();
    const u = this.undoing;
    const end = () => {
      if (u) u.end = null;
      off.dispose();
      card.removeCost(b);
    };
    off.add(card.inHand.update.subscribe((s) => {
      const hit =
        kind === 5 ? s.section : kind === 6 ? s.chara === id : kind === 7 ? s.main === id
        : kind === 13 && s.chara > 0 && live.isUnitMember(id, s.chara);
      if (hit) again();
    }));
    off.add(card.inHand.left.subscribe(() => {
      if (!this.lastsWithCard) end();
    }));
    if (kind === 9) off.add(on.bonusScore.subscribe(again));
    if (this.lastsWithCard) {
      if (kind === 3) off.add(on.voltageBaseLevel.subscribe(again));
      else if (kind === 4) off.add(on.mentalChange.subscribe(again));
      else if (kind === 8 || kind === 10 || kind === 11 || kind === 14) off.add(on.handChange.subscribe(again));
      else if (kind === 12) off.add(on.update.subscribe(again));
    } else if (this.num("CHANGE_AP_DISPLAY_TIME_TYPE") === Lasts.Section) {
      let left = this.num("CHANGE_AP_DISPLAY_TIME");
      off.add(on.sectionChange.subscribe(() => {
        if (--left <= 0) end();
      }));
    }
    if (u) u.end = end;
  }
  private count(kind: number, id: number): number {
    const { live, skill } = this;
    const { inHand } = skill.card;
    const cards = (ok: (c: CardModel) => boolean) => live.deck.inState(Board.Hand).filter(ok).length;
    switch (kind) {
      case 2: return skill.card.skill?.useCount ?? 0;
      case 3: return live.voltage.baseLevel;
      case 4: return Math.min(live.mental.percent, 1);
      case 5: return inHand.sections;
      case 6: return inHand.usesByChara.get(id) ?? 0;
      case 7: return inHand.usesByMain.get(id) ?? 0;
      case 8: return cards((c) => c.main === id);
      case 9: return f(live.score.bonus.value);
      case 10: return cards((c) => c.def.style === id);
      case 11: return cards((c) => c.def.chara === id);
      case 12: return id === 2 ? Math.max(0, -live.mood) : id === 1 ? Math.max(0, live.mood) : Math.abs(live.mood);
      case 13: return [...inHand.usesByChara].reduce((s, [chara, n]) => s + (live.isUnitMember(id, chara) ? n : 0), 0);
      case 14: return cards((c) => live.isUnitMember(id, c.def.chara));
      case 15: return live.deck.excluded.length;
    }
    throw new Error(`no AP cost condition ${kind}`);
  }
}

/** 18: multiplies one number of another of the card's effects (QuestLiveChangeParamValueAbility 0x437C27C) */
export class ChangeParamValue extends Effect {
  protected activate(): void {
    this.set(1);
    const u = this.undoing;
    const card = this.skill.card;
    if (u)
      u.end = () => {
        u.end = null;
        card.paramBuffs.delete(paramKey(this.num("CHANGE_PARAM_VALUE_ACTION_ID")));
      };
  }
  override reset(): void {
    super.reset();
    this.set(0);
  }
  private set(more: number): void {
    const calc = this.num("CHANGE_PARAM_VALUE_CALC_TYPE");
    const list = this.list("CHANGE_PARAM_VALUE_MULTIPLY_PARAMS_ID");
    const base = this.value("CHANGE_PARAM_VALUE_BASE_NUM");
    const each = this.value("CHANGE_PARAM_VALUE_ADD_NUM");
    let v: number;
    if (calc === 1) v = f(base + f(each * f(this.runs + more)));
    else if (calc === 2) v = more === 0 ? 1 : f(toFactor(toValue(this.runs < list.length ? list[this.runs] : list[list.length - 1])) + 1);
    else if (calc === 3) {
      if (!this.listOrNull("CHANGE_PARAM_VALUE_MULTIPLY_PARAMS_ID")) return;
      v = f(base + f(f(each * f(this.live.fanLevels(list))) * more));
    } else return;
    this.skill.card.paramBuffs.set(paramKey(this.num("CHANGE_PARAM_VALUE_ACTION_ID")), new Buff(BuffType.Multiply, v, BuffGroup.Skill));
  }
}


/** 19: where the card goes once its skill is done (QuestLiveCardMoveSkill 0x4389D5C) */
export class CardMove extends Effect {
  protected activate(): void {
    this.skill.card.setAfterUse(this.num("CARD_MOVE_TYPE") !== 1 ? Board.Exclusion : Board.Deck);
  }
}

/** 20: a bigger or smaller hand for a while (QuestLiveChangeHandCardCountSkill 0x438C9F8) */
export class ChangeHandCardCount extends Effect {
  protected activate(): void {
    const n = ceilToInt(this.boosted(ceilToInt(f(f(this.addValue + f(this.num("CHANGE_HAND_CARD_COUNT_NUM"))) * this.multiply))));
    if (this.num("CHANGE_HAND_CARD_COUNT_CALC_TYPE") === 1) {
      const p = { n, amount: 0 };
      this.live.on.handAdd.next(p);
      if (p.amount === 0) return;
      this.skill.card.handChanged = true;
      this.skill.card.handChangeUp = p.amount >= 0;
      this.amount = p.amount;
    }
    this.lasting("CHANGE_HAND_CARD_COUNT_DISPLAY_TIME_TYPE", "CHANGE_HAND_CARD_COUNT_DISPLAY_TIME", () => this.live.on.handAddEnd.next(-n));
  }
}

/** 54: the hand filled up, and kept at 8 (QuestLiveChangeHandMaxCardSkill 0x438D28C) */
export class ChangeHandCardToMax extends Effect {
  protected activate(): void {
    const T = "CHANGE_HAND_CARD_TO_MAX_SKILL";
    if (this.noTime(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`)) return;
    this.live.hand.toMax();
    this.lasting(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`, () => this.live.hand.endMax());
  }
}

/** 28: adds ドレスカード to the deck (QuestLiveTokenCardSkill 0x43A8934, CardData.CreateCardDataForTokenCard 0x42E9D74) */
export class TokenCard extends Effect {
  protected activate(): void {
    const v = (k: string, none: number) => (this.has(k) ? this.data.d[k][1] : none);
    const { skill } = this;
    // a 特性's token follows one of the card's other skills when it says so (CreateCardSkillEffect 0x42EBEF4)
    const ref = skill.type === SkillType.Ability ? v("TOKEN_CARD_ABILITY_LEVEL_REFERENCE", 0) : 0;
    const level = (ref === 1 || ref === 2 ? skill.card.def.levels?.[ref - 1] : 0) || skill.level;
    const series = this.list("TOKEN_CARD_SERIES_ID");
    const key = (s: number, l: number) => (s ? this.live.skillKey(s, l) : null);
    const def = {
      id: v("TOKEN_CARD_RESOURCE_ID", 0), series: 0, name: "", chara: 0, rarity: 0, mood: v("TOKEN_CARD_MOOD_TYPE", 1), style: v("TOKEN_CARD_STYLE_TYPE", 1),
      bp: 0, smile: 0, pure: 0, cool: 0, mental: 0, tokenSeries: series, levels: [0, level] as [number, number],
      skill: key(v("TOKEN_CARD_SKILL_CARD_SKILL_SERIES_ID", 0), level), ability: key(v("TOKEN_CARD_ABILITY_CARD_SKILL_SERIES_ID", 0), 1),
    };
    const count = this.num("TOKEN_CARD_CARD_COUNT");
    if (!skill.inTokenGroup) {
      const n = Math.min(this.live.tokenCount(skill.card.def, count, series), this.live.deck.room);
      if (n >= 1) this.live.addTokens(def, n);
      this.amount = n;
    } else if (count >= 1 && this.live.deck.room >= 1) (skill.tokens ??= []).push({ def, count, series });
  }
}

/** 29: AP costs across the deck, until each card is used (QuestLiveChangeDeckSkillCostSkill 0x438BE24) */
export class ChangeDeckSkillCost extends Effect {
  protected activate(): void {
    const T = "CHANGE_DECK_AP";
    const { live } = this;
    const n = this.num(`${T}_NUM`);
    const range = this.num(`${T}_TARGET_RANGE`);
    const kind = this.num(`${T}_TARGET_TYPE`);
    const id = this.num(`${T}_TARGET_TYPE_ID`);
    const from =
      range === 1 ? live.deck.all : range === 2 ? live.deck.all.filter((c) => c.board === Board.Hand)
      : range === 3 ? live.deck.all.filter((c) => c.board === Board.Deck) : [];
    const fits = {
      1: () => true, 2: (c: CardModel) => c.def.chara === id, 3: (c: CardModel) => c.main === id,
      4: (c: CardModel) => live.isUnitMember(id, c.def.chara), 5: (c: CardModel) => !!c.def.tokenSeries?.includes(id),
    }[kind];
    const cards = fits ? from.filter(fits) : [];
    if (!cards.length) return;
    const by =
      n >= 0 ? Math.ceil(toValue(n))
      : -Math.ceil(toValue(ceilToInt(this.boosted(Math.abs(f(f(f(n) - this.addValue) * this.multiply))))));
    const b = new Buff(BuffType.Add, by, BuffGroup.Skill);
    for (const c of cards) c.addOnceCost(b);
  }
}

/** 35: a mode goes on, off or the other way (QuestLiveChangeModeSkill 0x438F41C) */
export class ChangeMode extends Effect {
  protected activate(): void {
    this.live.modes.change(this.num("CHANGE_MODE_ID"), this.num("CHANGE_MODE_TYPE"));
  }
}

/** 36: the card's skill is one of two, by a mode; CardModel makes both, so on its own it does nothing */
export class ModeSkillChange extends Effect {
  protected activate(): void {}
}

/** 40: how long until the next skill, by the deck's size (QuestLiveSkillCoolTimeSkill 0x43A6B8C) */
export class SkillCoolTime extends Effect {
  protected activate(): void {
    const T = "SKILL_COOL_TIME";
    if (this.noTime(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`)) return;
    const { live } = this;
    const base = f(f(this.value(`${T}_NUM`) * f(live.set.music.songTime)) / 10000);
    const time = () => {
      const more = live.deck.all.length - live.deckMax;
      const side = more >= 0 ? "OVER" : "UNDER";
      return f(base * f(f(this.value(`${T}_DECK_${side}_ADD`) * f(Math.min(Math.abs(more), this.num(`${T}_DECK_${side}_LIMIT`)))) + 1));
    };
    const c = { time: time() };
    live.hand.coolTimes.push(c);
    const { off } = this.lasting(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`, () => {
      const i = live.hand.coolTimes.indexOf(c);
      if (i >= 0) live.hand.coolTimes.splice(i, 1);
    });
    off.add(live.on.boardChange.subscribe(() => (c.time = time())));
  }
}

/** 42: every other card of the hand is played with it (QuestLiveUseAllHandSkill 0x43A8E4C) */
export class UseAllHand extends Effect {
  protected activate(): void {
    this.live.hand.useRest(this.skill.card);
  }
}

/** 43: the named ドレスカード become a second deck to switch to (QuestLiveSwitchTokenCardDeckSkill 0x43A80B8) */
export class SwitchTokenCardDeck extends Effect {
  protected activate(): void {
    const T = "SWITCH_TOKEN_CARD_DECK";
    const series = this.listOrNull(`${T}_SERIES_ID`);
    if (this.noTime(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`)) return;
    this.live.hand.split(series);
    this.lasting(`${T}_DISPLAY_TIME_TYPE`, `${T}_DISPLAY_TIME`, () => this.live.hand.merge());
  }
}

/** 44: starts the card's missions (QuestLiveIngameMissionSkill 0x4397270) */
export class IngameMission extends Effect {
  protected activate(): void {
    this.live.missions.start(this.num("INGAME_MISSION_SKILL_GROUP_ID"));
    this.skill.mission = true;
  }
}

/** 45: every so many times a mode comes on, another effect (QuestLiveModeChangeInduceSkill 0x439E5E0) */
export class ModeChangeInduce extends Effect {
  readonly children = this.list("MODE_CHANGE_INDUCE_EFFECT_PARAMS_ID").map((id) => createEffect(this.live, this.skill, id));
  count = 0;
  protected activate(): void {
    const { live } = this;
    const mode = this.num("MODE_CHANGE_INDUCE_TARGET_MODE_ID");
    const every = this.list("MODE_CHANGE_INDUCE_COUNT_PARAMS_ID");
    const per = this.num("MODE_CHANGE_INDUCE_BUFF_NUM");
    if (every.length !== this.children.length || !live.modes.state.has(mode)) return;
    this.count = 0;
    live.on.modeChange.subscribe((id) => {
      if (id !== mode || !live.modes.isOn(id)) return;
      this.count++;
      every.forEach((n, i) => {
        if (this.count % n !== 0) return;
        const e = this.children[i];
        const grows = [Action.GetHeart, Action.LoveUpBuff, Action.RecoverMental, Action.AddVoltage] as number[];
        e.run({ power: grows.includes(e.action) ? Math.ceil(toValue(per * this.count)) : 1, checkReloads: true });
      });
    });
  }
}

/** 46: the card stays on the stage taking in effects, and does its own once it has enough (QuestLiveProxySkill 0x439F1D4) */
export class ProxySkill extends Effect {
  readonly children = this.list("PROXY_SKILL_INDUCE_EFFECT_PARAMS_ID").map((id) => createEffect(this.live, this.skill, id, Action.ProxySkill));
  protected activate(): void {
    const { proxy, on } = this.live;
    const limit = this.num("PROXY_SKILL_ABSORB_LIMIT");
    const kinds = this.list("PROXY_SKILL_ABSORB_EFFECT_PARAMS_ID");
    const amounts = this.list("PROXY_SKILL_ABSORB_AMOUNT_PARAMS_ID");
    const period = this.num("PROXY_SKILL_ABSORB_PERIOD_TYPE");
    let left = this.num("PROXY_SKILL_ABSORB_PERIOD_PARAM");
    const timing = this.num("PROXY_SKILL_INDUCE_TIMING");
    const condition = this.num("PROXY_SKILL_INDUCE_CONDITION");
    const powerType = this.num("PROXY_SKILL_INDUCE_POWER_TYPE");
    const powerParam = this.num("PROXY_SKILL_INDUCE_POWER_PARAM");
    // the game's own checks: with no end to wait for, it has to go off when it's full
    if (!kinds.length || kinds.length !== amounts.length || (period === Lasts.FullEnd ? timing !== 1 : left <= 0)) return;

    const off = new Disposables();
    const { card } = this.skill;
    const finish = () => {
      info.force = null;
      off.dispose();
      proxy.remove(info);
      card.finishUse();
    };
    const induce = () => {
      info.force = null;
      let power = 1;
      if (powerType === 3) for (const k of info.kinds) power = f(power * (k.total && k.target ? f(f(k.total) / f(k.target)) : 0));
      for (const e of this.children) {
        const i = kinds.indexOf(e.action);
        if (powerType === 3) e.run({ multiply: power, checkReloads: true });
        else if (i < 0 || powerType === 1) e.run({ checkReloads: true });
        else e.run({ add: info.kinds[i].total, multiply: f(f(powerParam) / SKILL_RATE), checkReloads: true });
      }
      finish();
    };
    const check = (periodOver: boolean) => {
      if (info.ended) return;
      if (timing === 1 || condition === 2) {
        const short = info.kinds.some((k) => !proxy.full(info, k));
        if (short && !periodOver) return;
        info.ended = true;
        if (short) return finish();
      } else info.ended = true;
      if (timing === 3 || (timing !== 1 && period === 2)) off.add(on.sectionStart.subscribe(induce));
      else induce();
    };
    const info: AbsorbInfo = {
      card, limited: limit === 1 || limit === 3, absolute: limit === 3 || limit === 4, ended: false,
      kinds: kinds.map((action, i) => ({ action, target: amounts[i], total: 0 })),
      absorbed: timing === 1 ? () => check(false) : null, force: induce,
    };
    card.setAfterUse(Board.Proxy);
    proxy.add(info);
    if (period === Lasts.Msec) {
      let sec = milliSecToSec(left);
      off.add(on.update.subscribe((dt) => {
        sec = f(sec - dt);
        if (sec <= 0) check(true);
      }));
    } else if (period === Lasts.Section)
      off.add(on.sectionChange.subscribe(() => {
        if (--left <= 0) check(true);
      }));
    else if (period === 4 || period === 5)
      off.add(on.useSkill.subscribe((u) => {
        if (u.skill === this.skill) return;
        left -= period === 4 ? 1 : u.cost;
        if (left <= 0) check(true);
      }));
  }
}

/** 57: cards on the stage do their skills now (QuestLiveProxySkillForcedActivationSkill 0x43A07F4) */
export class ProxyForcedActivation extends Effect {
  protected activate(): void {
    const { proxy } = this.live;
    const full = (i: AbsorbInfo) => i.kinds.every((k) => proxy.full(i, k));
    const which = {
      1: () => true, 2: (i: AbsorbInfo) => i.limited, 3: (i: AbsorbInfo) => !i.limited, 4: full, 5: (i: AbsorbInfo) => !full(i),
    }[this.num("TARGET_PROXY_SKILL_TYPE")];
    if (!which) return;
    for (const i of proxy.infos.filter(which)) {
      if (!i.force) continue;
      i.ended = true;
      i.force();
    }
  }
}

/** 53: more special appeals to use, each with a wait of its own (QuestLiveAddSpecialAppealTokenSkill 0x43835E4) */
export class AddSpecialAppealToken extends Effect {
  protected activate(): void {
    const level = { 1: this.skill.card.def.levels?.[0], 2: this.skill.level }[this.num("SPECIAL_APPEAL_TOKEN_LEVEL_TYPE")] || 1;
    this.live.addAppealTokens(this.num("SPECIAL_APPEAL_TOKEN_SET_ID"), f(this.num("SPECIAL_APPEAL_TOKEN_COOLTIME")), level);
  }
}

/** 55: a used special appeal can be used again (QuestLiveResetSpecialAppealCount 0x43A4804) */
export class ResetSpecialAppealCount extends Effect {
  protected activate(): void {
    const T = "RESET_SPECIAL_APPEAL_COUNT";
    const { live, skill } = this;
    const which = this.num(`${T}_EFFECT_TYPE`);
    const id = this.num(`${T}_TARGET_ID`);
    const all = [
      ...((which === 1 || which === 3) && live.appeal ? [live.appeal] : []), ...(which === 2 || which === 3 ? live.moreAppeals : []),
    ];
    const own = skill.card.def;
    const fits = {
      2: (c: CardModel) => c.def.chara === id, 3: (c: CardModel) => live.isUnitMember(id, c.def.chara),
      4: (c: CardModel) => c.def.id === own.id, 5: (c: CardModel) => c.def.id !== own.id,
    }[this.num(`${T}_TARGET_TYPE`)];
    for (const a of all) {
      if (!a.used || a.token || (fits && !fits(a.skill.card))) continue;
      // one that resets special appeals doesn't give itself back
      if (skill.type === SkillType.SpecialAppeal && a.skill.card === skill.card) continue;
      a.used = false;
    }
  }
}

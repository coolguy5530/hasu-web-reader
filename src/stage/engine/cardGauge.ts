/**
 * What the gauge on a card's frame shows: how often its 特性 has run and may still (QuestLiveDeckCardModel.SetGauge 0x430FC20, client
 * 5.1.0). The first of these its 特性 has: in the hand (903), as it's used (905), every so many uses (906) or moves (908).
 */
import { Action } from "./actions.ts";
import type { CardModel } from "./cards.ts";
import { CardMoveInduce, HandInduce, UseCountInduce, UseInduce } from "./effects/triggers.ts";

export interface CardGauge {
  /** times it can run, and has; limit 0: no end to it */
  limit: number;
  runs: number;
  /** how far on it is to the next time, 0..1; null: it doesn't count towards one */
  next: number | null;
}

export function cardGauge(card: CardModel): CardGauge | null {
  const list = card.ability?.effects ?? [];
  const find = (a: number) => list.find((e) => e.action === a);
  for (const a of [Action.HandInduce, Action.UseInduce, Action.UseCountInduce, Action.CardMoveInduce]) {
    const e = find(a);
    if (e instanceof HandInduce) return { limit: e.limit, runs: e.child?.runs ?? 0, next: null };
    if (e instanceof UseInduce) return { limit: e.num("USE_INDUCE_LIMIT_NUM"), runs: e.child?.runs ?? 0, next: null };
    const every = e instanceof UseCountInduce ? "USE_COUNT_INDUCE" : e instanceof CardMoveInduce ? "EFFECT_INDUCE" : null;
    if (!e || !every) continue;
    const limit = e.num(`${every}_LIMIT_NUM`);
    const runs = (e as UseCountInduce | CardMoveInduce).child?.runs ?? 0;
    const need = e.num(e instanceof UseCountInduce ? `${every}_REQUIRE_COUNT` : `${every}_REQUIRE_NUM`);
    const uses = e instanceof CardMoveInduce ? e.uses : card.skill?.useCount ?? 0;
    const over = limit !== 0 && limit <= runs;
    // (one that runs every time is always full; a move's that's run out keeps what it showed)
    return { limit, runs, next: over ? 0 : need < 1 ? 0 : need < 2 ? 1 : (uses % need) / (need - 1) };
  }
  return null;
}

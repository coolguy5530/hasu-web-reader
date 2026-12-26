import type { GiftItem } from "./rng";
import type { GachaBanner, GachaDetail, GachaIndex, GachaPrize } from "./catalog";
import type { Drawn } from "./rng";
import { costOf, roomFor, type Rates } from "./petal.ts";
import { lastBreak, needFor, spentOn } from "./limitBreak.ts";

/**
 * What the simulator keeps on this device (#156, docs/gacha.md): the game kept it on its server. One record in
 * localStorage, with the game's rules for what a pull gives:
 *  - a card you don't have yet is NEW; a copy of one you have turns into petal coins (petalcoinexchangerate, per
 *    rarity) and the card's 解放Pt. (limitbreakmaterialrate, per card), up to the caps the notices give
 *  - every card drawn is 1 引き換えPt. on its banner's exchange (shared by the banners with the same
 *    GachaExchangePointId); the points buy the exchange list's cards. They don't expire here: there's no clock
 *  - on a banner with pull-count prizes, the cards drawn there (GachaSeries.UserSeriesExecCount, 引いた回数) and the
 *    prizes received (ReceivedGachaPrizeList). The game's notices say the prizes could be received until the banner
 *    closed; here, as the points, they stay
 *  - the 解放Pt. each card has had from the petal coin exchange (LimitBreakExchangeInfo.TotalNum: it sets the price of
 *    the next; src/gacha/petal.ts)
 *  - the SIsCa spent, and the pulls, newest first (the game's history came from its server; this keeps the last
 *    HISTORY_MAX)
 */

export const SAVE_KEY = "gacha:v1";
/** 解放Pt. per card and petal coins (the notices: 「解放Pt.の所持数上限: 9,999」「ペタルコインの所持数上限:999,999,999」) */
export const LIMIT_BREAK_CAP = 9_999;
export const PETAL_CAP = 999_999_999;
export const HISTORY_MAX = 1000;

export type PriceKind = "sisca" | "paid" | "ticket" | "exchange" | "select";

export interface HistoryEntry {
  /** ms since the epoch */
  at: number;
  g: number;
  /** a select ticket's exchange: the ticket (SelectTicketSeriesRecord.Id); `g` is 0 then */
  st?: number;
  /** what it cost: SIsCa (any), paid SIsCa only, tickets (with the ticket id), exchange points, or a select ticket
   * (1, with its item id) */
  cost: [PriceKind, number, number?];
  /** [series, 1 if NEW] */
  cards: [number, 1?][];
  /** gift bonus items, [name, quantity] */
  items?: [string, number][];
}

export interface GachaSave {
  v: 1;
  /** SIsCa spent: every button, and of that the paid-SIsCa-only buttons */
  sisca: number;
  paid: number;
  /** tickets used, per GachaTicketId */
  tickets: Record<string, number>;
  /** cards you have: series → when first drawn (ms) */
  owned: Record<string, number>;
  petal: number;
  /** 解放Pt. per series */
  lb: Record<string, number>;
  /** 解放Pt. per series bought with petal coins (the game's LimitBreakExchangeInfo.TotalNum: the next one's price tier) */
  petalLb: Record<string, number>;
  /** limit breaks per series (解放Lv., 0–4: limitBreak.ts), each paid from its 解放Pt. */
  lbLv: Record<string, number>;
  /** 引き換えPt. per GachaExchangePointId */
  points: Record<string, number>;
  /** exchanged cards: `${exchangeId}:${series}` → times */
  exchanged: Record<string, number>;
  /** cards drawn on each banner with pull-count prizes (its id → count) */
  plays: Record<string, number>;
  /** prizes received: GachaPrizesRecord.Id → when (ms) */
  prizes: Record<string, number>;
  /** items held, by item id (ItemsRecord.Id): the select tickets taken (src/gacha/GameSelectTicket.tsx) and anything
   * else the simulator gives out (a pull-count prize adds its items here) */
  items: Record<string, number>;
  /** received prizes' items are in `items` (a save from before that gets them added once: GachaPage) */
  prizeItems?: 1;
  history: HistoryEntry[];
}

export function emptySave(): GachaSave {
  return { v: 1, sisca: 0, paid: 0, tickets: {}, owned: {}, petal: 0, lb: {}, petalLb: {}, lbLv: {}, points: {}, exchanged: {}, plays: {}, prizes: {}, items: {}, prizeItems: 1, history: [] };
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
const record = (v: unknown): Record<string, number> =>
  typeof v === "object" && v ? Object.fromEntries(Object.entries(v).filter(([, x]) => num(x) > 0 || x === 0)) : {};

/** The saved record, field by field over an empty one, so an older or hand-edited value can't break the page. */
export function loadSave(): GachaSave {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY) ?? "null");
    if (!s || s.v !== 1) return emptySave();
    return {
      v: 1,
      sisca: num(s.sisca),
      paid: num(s.paid),
      tickets: record(s.tickets),
      owned: record(s.owned),
      petal: num(s.petal),
      lb: record(s.lb),
      petalLb: record(s.petalLb),
      lbLv: record(s.lbLv),
      points: record(s.points),
      exchanged: record(s.exchanged),
      plays: record(s.plays),
      prizes: record(s.prizes),
      items: record(s.items),
      ...(s.prizeItems === 1 || !s.prizes || !Object.keys(s.prizes).length ? { prizeItems: 1 as const } : {}),
      history: Array.isArray(s.history) ? s.history.filter((h: HistoryEntry) => h && Array.isArray(h.cards)).slice(0, HISTORY_MAX) : [],
    };
  } catch {
    return emptySave();
  }
}

/** Whether this browser keeps the save (localStorage writable; some private modes refuse it, and then a pull lasts only
 * for its page). */
export function storageWorks(): boolean {
  try {
    const k = `${SAVE_KEY}:probe`;
    localStorage.setItem(k, "1");
    localStorage.removeItem(k);
    return true;
  } catch {
    return false;
  }
}

export function storeSave(save: GachaSave): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    // storage blocked or full: it lasts for this page
  }
}

/**
 * Calls `reload` with the stored save when another page changed it: another tab (a storage event), or this tab coming
 * back from the back-forward cache (pageshow; such a page gets no storage event), say from a limit break on
 * collection.html. Every page that writes the save (gacha, collection, cards) keeps it in memory and writes it whole, so
 * one holding an old copy would put the other page's changes back. Returns the cleanup.
 */
export function onSaveChangedElsewhere(reload: (save: GachaSave) => void): () => void {
  const onStorage = (e: StorageEvent) => (e.key === SAVE_KEY || e.key === null) && reload(loadSave());
  const onShow = (e: PageTransitionEvent) => e.persisted && reload(loadSave());
  addEventListener("storage", onStorage);
  addEventListener("pageshow", onShow);
  return () => {
    removeEventListener("storage", onStorage);
    removeEventListener("pageshow", onShow);
  };
}

/** One card as the result screen shows it (GachaResult: IsNew, CoinNum, MaterialLimitbreakNum). */
export interface PulledCard {
  series: number;
  isNew: boolean;
  petal: number;
  limitBreak: number;
  item: GiftItem | null;
}

/**
 * A purchase's cards added to the save (a new copy of the save; the caller stores it). `bonusLimitBreak`: the 10th
 * card of a UR-guaranteed banner also gives that many 解放Pt., new or not (its notice).
 */
export function applyPull(
  save: GachaSave,
  index: GachaIndex,
  banner: GachaBanner,
  detail: GachaDetail,
  drawn: Drawn[],
  cost: HistoryEntry["cost"],
  now = Date.now(),
): { save: GachaSave; cards: PulledCard[] } {
  const next: GachaSave = {
    ...save,
    owned: { ...save.owned },
    lb: { ...save.lb },
    points: { ...save.points },
    tickets: { ...save.tickets },
    plays: { ...save.plays },
  };
  const cards: PulledCard[] = drawn.map((d) => {
    const card = index.cards[d.series];
    const key = String(d.series);
    const isNew = !(key in next.owned);
    let petal = 0;
    let limitBreak = 0;
    if (isNew) {
      next.owned[key] = now;
    } else {
      petal = Math.min(index.petal[card.r] ?? 0, PETAL_CAP - next.petal);
      limitBreak = card.lb;
    }
    if (d.slot === 10 && banner.guaranteed && detail.bonusLimitBreak) limitBreak += detail.bonusLimitBreak;
    limitBreak = Math.min(limitBreak, LIMIT_BREAK_CAP - (next.lb[key] ?? 0));
    next.petal += petal;
    if (limitBreak) next.lb[key] = (next.lb[key] ?? 0) + limitBreak;
    return { series: d.series, isNew, petal, limitBreak, item: d.item };
  });
  if (banner.exchange) {
    const id = String(banner.exchange[0]);
    next.points[id] = (next.points[id] ?? 0) + drawn.length;
  }
  // 引いた回数 counts cards, not purchases: a 10-pull is 「10回引く」 and the prizes come every 10 on banners that only
  // sell 10-pulls (the server kept the count, so this is read from the data, not the code)
  if (banner.prize) next.plays[banner.id] = (next.plays[banner.id] ?? 0) + drawn.length;
  const [kind, amount, ticketId] = cost;
  if (kind === "sisca" || kind === "paid") next.sisca += amount;
  if (kind === "paid") next.paid += amount;
  if (kind === "ticket" && ticketId !== undefined) next.tickets[ticketId] = (next.tickets[ticketId] ?? 0) + amount;
  const items = cards.flatMap((c): [string, number][] => (c.item ? [[c.item[0], c.item[1]]] : []));
  const entry: HistoryEntry = { at: now, g: banner.id, cost, cards: cards.map((c) => (c.isNew ? [c.series, 1] : [c.series])) };
  if (items.length) entry.items = items;
  next.history = [entry, ...save.history].slice(0, HISTORY_MAX);
  return { save: next, cards };
}

/** Points a banner's exchange has (banners sharing a GachaExchangePointId share them). */
export const pointsOf = (save: GachaSave, banner: GachaBanner) => (banner.exchange ? (save.points[banner.exchange[0]] ?? 0) : 0);

/**
 * One card bought with exchange points (TPopupGachaExchangeList → TPopupGachaExchangeConfirm): the points go, the
 * card is added like a drawn one (a copy you have turns into coins and 解放Pt.; what the game's exchange gave for a
 * copy isn't in the dump's code we've read: docs/gacha.md, open questions).
 */
export function applyExchange(
  save: GachaSave,
  index: GachaIndex,
  banner: GachaBanner,
  entry: { card: number; price: number },
  now = Date.now(),
): { save: GachaSave; card: PulledCard } | null {
  if (!banner.exchange) return null;
  const id = String(banner.exchange[0]);
  if ((save.points[id] ?? 0) < entry.price) return null;
  const next: GachaSave = { ...save, owned: { ...save.owned }, lb: { ...save.lb }, points: { ...save.points }, exchanged: { ...save.exchanged } };
  next.points[id] -= entry.price;
  const key = String(entry.card);
  next.exchanged[`${id}:${key}`] = (next.exchanged[`${id}:${key}`] ?? 0) + 1;
  const card = index.cards[key];
  const isNew = !(key in next.owned);
  let petal = 0;
  let limitBreak = 0;
  if (isNew) next.owned[key] = now;
  else {
    petal = Math.min(index.petal[card.r] ?? 0, PETAL_CAP - next.petal);
    limitBreak = Math.min(card.lb, LIMIT_BREAK_CAP - (next.lb[key] ?? 0));
    next.petal += petal;
    if (limitBreak) next.lb[key] = (next.lb[key] ?? 0) + limitBreak;
  }
  next.history = [{ at: now, g: banner.id, cost: ["exchange", entry.price] as HistoryEntry["cost"], cards: [isNew ? [entry.card, 1] : [entry.card]] as HistoryEntry["cards"] }, ...save.history].slice(0, HISTORY_MAX);
  return { save: next, card: { series: entry.card, isNew, petal, limitBreak, item: null } };
}

/** Cards drawn on a banner with pull-count prizes (GachaTopUI.UpdatePrizePoint: 引いた回数). */
export const playsOf = (save: GachaSave, banner: GachaBanner) => save.plays[banner.id] ?? 0;

/**
 * A prize that can be received now: reached and not yet received. GachaTopUI.UpdatePrizeBadge (0x4BDAF60) shows the
 * プライズ button's badge while the banner has one.
 */
export const canReceive = (save: GachaSave, banner: GachaBanner, prize: GachaPrize) => playsOf(save, banner) >= prize[1] && !(prize[0] in save.prizes);

/**
 * One prize received (GachaPrizeListItem.ReceiveItem → GachaSetPrizeReceive): marked received, its items held. Of
 * those the simulator uses only the select tickets (GameSelectTicket.tsx: 100 pulls on 1050408 give
 * URセレクトチケット（通常/GP PRIZEのみ）); the growth items are only kept count of.
 */
export function receivePrize(save: GachaSave, banner: GachaBanner, prize: GachaPrize, now = Date.now()): GachaSave | null {
  if (!canReceive(save, banner, prize)) return null;
  return addItems({ ...save, prizes: { ...save.prizes, [prize[0]]: now } }, prize[2].map(([id, n]) => [id, n]));
}

/** Items added to the save (a new copy; the caller stores it): a select ticket taken, a prize. */
export function addItems(save: GachaSave, items: [number, number][]): GachaSave {
  const next: GachaSave = { ...save, items: { ...save.items } };
  for (const [id, n] of items) next.items[id] = Math.max(0, (next.items[id] ?? 0) + n);
  return next;
}

/**
 * One card taken with a select ticket (the shop's セレクトチケット交換所: TPopupShopSelectCardLayer →
 * TPopupGpExchangeConfirm.CardExchangAsync, GachaSetSelectTicketExchange): the ticket goes, a card you don't have is
 * added; one you have turns into its 解放Pt. (limitbreakmaterialrate), as the confirm says (「※所持済みカードのため、解放
 * Pt. {0}pt に変換されます。」, InitAsync 0x40F65A0), and no petal coins.
 */
export function applySelectTicket(
  save: GachaSave,
  card: { lb: number },
  ticket: { id: number; item: number },
  series: number,
  now = Date.now(),
): { save: GachaSave; card: PulledCard } | null {
  const held = save.items[ticket.item] ?? 0;
  if (held < 1) return null;
  const next: GachaSave = { ...save, owned: { ...save.owned }, lb: { ...save.lb }, items: { ...save.items } };
  next.items[ticket.item] = held - 1;
  const key = String(series);
  const isNew = !(key in next.owned);
  let limitBreak = 0;
  if (isNew) next.owned[key] = now;
  else {
    limitBreak = Math.min(card.lb, LIMIT_BREAK_CAP - (next.lb[key] ?? 0));
    if (limitBreak) next.lb[key] = (next.lb[key] ?? 0) + limitBreak;
  }
  const entry: HistoryEntry = { at: now, g: 0, st: ticket.id, cost: ["select", 1, ticket.item], cards: [isNew ? [series, 1] : [series]] };
  next.history = [entry, ...save.history].slice(0, HISTORY_MAX);
  return { save: next, card: { series, isNew, petal: 0, limitBreak, item: null } };
}

/**
 * 解放Pt. bought with petal coins (the shop's ペタルコイン交換所: TPopupPetalExchangeItemConfirm → PetalExchangeSetPurchase,
 * a card series and a count): the coins go at the exchange's unit prices, the card gets the Pt. and the count it's had
 * from the exchange goes up. null if the card isn't yours, there's no room (its last limit break's Pt. reached) or
 * the coins don't cover it.
 */
export function applyPetalExchange(
  save: GachaSave,
  card: { lbMax?: number; lbc?: number[] },
  rates: Rates,
  series: number,
  count: number,
): GachaSave | null {
  const key = String(series);
  if (!(key in save.owned) || count < 1) return null;
  const held = save.lb[key] ?? 0;
  if (count > roomFor(card.lbMax, held, spentOn(card.lbc, save.lbLv[key] ?? 0))) return null;
  const bought = save.petalLb[key] ?? 0;
  const cost = costOf(rates, bought, count);
  if (cost > save.petal) return null;
  return {
    ...save,
    petal: save.petal - cost,
    lb: { ...save.lb, [key]: held + count },
    petalLb: { ...save.petalLb, [key]: bought + count },
  };
}

/**
 * A card's limit breaks up to `to` (TPopupTrainingLimitBreak's 解放: the steps picked, paid from the card's held 解放Pt.).
 * null if the card isn't yours, `to` isn't ahead of it or past its last break, or the Pt. don't cover the steps.
 */
export function applyLimitBreak(save: GachaSave, series: number, costs: number[] | undefined, to: number): GachaSave | null {
  const key = String(series);
  const from = save.lbLv[key] ?? 0;
  if (!(key in save.owned) || to <= from || to > lastBreak(costs)) return null;
  const need = needFor(costs, from, to);
  const held = save.lb[key] ?? 0;
  if (need > held) return null;
  return { ...save, lb: { ...save.lb, [key]: held - need }, lbLv: { ...save.lbLv, [key]: to } };
}

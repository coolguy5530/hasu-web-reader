/**
 * The petal coin exchange's rules (the shop's ペタルコイン交換所, shop 3001, ShopType 4; docs/gacha.md "Petal coin
 * exchange"), as the 5.1.0 client works them out before it asks the server (PetalExchangeSetPurchase: a card series
 * and a count):
 *  - each 解放Pt. costs a unit price by how many the card has had from the exchange so far: the n-th is the
 *    petalexchangerates row of the card's rarity whose ExchangeLimitLower ≤ n ≤ ExchangeLimitUpper (1 coin for the
 *    1st–25th, 2 for the 26th–50th, … 5 from the 101st; PetalCoinExchangeInfo.GetNextCost 0x40D0D80, the last row's
 *    price past the table);
 *  - a count can go up to the 解放Pt. the card still needs for its last limit break: its cardlimitbreakmaterials CostNum
 *    summed (limitBreakTotalNum), less the Pt. spent on the limit breaks it has had (haveLimitBreakCostNum) and the
 *    Pt. it holds (LimitBreakExchangeInfo.ItemNum): TPopupPetalExchangeItemConfirm.decideButtonEnable 0x4102978 lets +
 *    go while held + count + spent < total and the next Pt.'s price still fits the coins;
 *  - the count starts at 1 (defaultValue), and nothing is on offer with no coins.
 * The Pt. held are the save's `lb`; "spent" is what the card's limit breaks have cost (the save's `lbLv`, limitBreak.ts).
 */

export type Rates = [lower: number, upper: number, price: number][];

/** The price of the n-th 解放Pt. (1-based) a card has from the exchange (GetNextCost). */
export function unitPrice(rates: Rates, n: number): number {
  for (const [lo, hi, price] of rates) if (n >= lo && n <= hi) return price;
  return rates.length ? rates[rates.length - 1][2] : 0;
}

/** What `count` more 解放Pt. cost a card that has had `bought` from the exchange (GetCost: the unit prices summed). */
export function costOf(rates: Rates, bought: number, count: number): number {
  let total = 0;
  for (let i = 1; i <= count; i++) total += unitPrice(rates, bought + i);
  return total;
}

/** How many 解放Pt. the card can still take: its last limit break's total, less what its breaks have cost and what it
 * holds (0 at or past it). */
export function roomFor(lbMax: number | undefined, held: number, spent: number): number {
  return Math.max(0, (lbMax ?? 0) - spent - held);
}

/** The most the coins and the room allow (SetExchangeCountMax): 0 when not even one fits. */
export function maxCount(rates: Rates, bought: number, room: number, coins: number): number {
  let count = 0;
  let spent = 0;
  while (count < room) {
    const next = unitPrice(rates, bought + count + 1);
    if (spent + next > coins) break;
    spent += next;
    count++;
  }
  return count;
}

/** A card's row is open (PetalCoinExchangeInfo.isEnable): at least one Pt. fits the room and the coins. */
export function canExchange(rates: Rates, bought: number, room: number, coins: number): boolean {
  return maxCount(rates, bought, room, coins) > 0;
}

// The gacha simulator's draws and save against the game's data (#156, docs/gacha.md):
//   node --experimental-strip-types --test src/gacha/rng.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { animGroup, cryptoInt, drawCard, drawCardWhere, drawPurchase, ODDS_TOTAL, tierFor } from "./rng.ts";
import { addItems, applyExchange, applyLimitBreak, applyPetalExchange, applyPull, applySelectTicket, canReceive, emptySave, LIMIT_BREAK_CAP, playsOf, receivePrize } from "./state.ts";
import { canExchange, costOf, maxCount, roomFor, unitPrice } from "./petal.ts";
import { lastBreak, needFor, SKILL_LEVEL_BASE, spentOn } from "./limitBreak.ts";

const DATA = new URL("../../public/data/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("gacha_index.json", DATA)));
const detail = (id) => JSON.parse(readFileSync(new URL(`gacha/${id}.json`, DATA)));
const banner = (id) => index.banners.find((b) => b.id === id);

/** A seeded integer source (mulberry32), so the statistical checks give the same answer every run. */
function seeded(seed) {
  let a = seed >>> 0;
  return (n) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const x = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return Math.floor(x * n);
  };
}

/** Pearson's chi-square of observed counts against expected ones, and the 99.9th percentile of chi-square with
 * k-1 degrees of freedom (Wilson–Hilferty). */
function chiSquare(observed, expected) {
  let x = 0;
  for (let i = 0; i < observed.length; i++) x += (observed[i] - expected[i]) ** 2 / expected[i];
  const k = observed.length - 1;
  const z = 3.09; // one-sided 0.1%
  const limit = k * (1 - 2 / (9 * k) + z * Math.sqrt(2 / (9 * k))) ** 3;
  return { x, limit };
}

// banners of each shape: SR-guaranteed 10th (most), BR, UR-guaranteed, paid 10-pull, PARTY! (LR), LEGENDARY (mUR),
// UR only in the 10th
const SHAPES = [1030101, 1050323, 1000601, 1040402, 1050110, 1050114, 1050317];

test("every tier's card odds add up to 10,000,000", () => {
  for (const b of index.banners) {
    for (const t of detail(b.id).tiers) assert.equal(t.cards.reduce((s, c) => s + c[1], 0), ODDS_TOTAL, `${b.id} ${t.min}–${t.max}`);
  }
});

test("a single pull is slot 1; a 10-pull's 10th card draws from the 10th slot's tier", () => {
  for (const id of SHAPES) {
    const d = detail(id);
    assert.equal(tierFor(d, 1).min, 1);
    assert.equal(tierFor(d, 9).max, 9);
    assert.equal(tierFor(d, 10).min, 10, `${id}`);
    const tier10 = new Set(tierFor(d, 10).cards.map((c) => c[0]));
    const drawn = drawPurchase(d, 10, false, seeded(id));
    assert.deepEqual(drawn.map((x) => x.slot), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.ok(tier10.has(drawn[9].series));
  }
});

test("draws follow each tier's odds (chi-square over 10⁶ draws)", () => {
  for (const id of SHAPES) {
    for (const tier of detail(id).tiers) {
      const int = seeded(id * 31 + tier.min);
      const N = 1_000_000;
      const at = new Map(tier.cards.map((c, i) => [c[0], i]));
      const observed = new Array(tier.cards.length).fill(0);
      for (let i = 0; i < N; i++) observed[at.get(drawCard(tier, int))]++;
      const { x, limit } = chiSquare(observed, tier.cards.map((c) => (c[1] / ODDS_TOTAL) * N));
      assert.ok(x < limit, `${id} slots ${tier.min}–${tier.max}: chi-square ${x.toFixed(1)} over ${limit.toFixed(1)}`);
    }
  }
});

test("the UR-guaranteed 10th card is always the top rarity", () => {
  const d = detail(1000601);
  const int = seeded(7);
  for (let i = 0; i < 10_000; i++) assert.equal(index.cards[drawCard(tierFor(d, 10), int)].r, "UR");
});

test("crypto draws stay in range and spread evenly", () => {
  const counts = new Array(10).fill(0);
  for (let i = 0; i < 100_000; i++) {
    const v = cryptoInt(10);
    assert.ok(v >= 0 && v < 10);
    counts[v]++;
  }
  const { x, limit } = chiSquare(counts, new Array(10).fill(10_000));
  assert.ok(x < limit, `chi-square ${x}`);
});

test("the pull animation's rarity groups (SetGroupTrackMute)", () => {
  assert.deepEqual(["R", "mR", "SR", "mSR", "UR", "BR", "mUR", "mBR", "LR", "DR"].map(animGroup), ["R", "R", "SR", "SR", "UR", "UR", "UR", "UR", "LR", "DR"]);
});

test("a copy of a card you have: petal coins by rarity and its 解放Pt.; the second copy in one pull counts", () => {
  const b = banner(1030101);
  const d = detail(1030101);
  const ur = d.tiers[0].cards.find((c) => index.cards[c[0]].r === "UR")[0];
  const sr = d.tiers[0].cards.find((c) => index.cards[c[0]].r === "SR")[0];
  const drawn = [ur, ur, sr, sr].map((series, i) => ({ series, slot: i + 1, item: null }));
  const { save, cards } = applyPull(emptySave(), index, b, d, drawn, ["sisca", 800], 1000);
  assert.deepEqual(cards.map((c) => c.isNew), [true, false, true, false]);
  assert.deepEqual(cards.map((c) => c.petal), [0, index.petal.UR, 0, index.petal.SR]);
  assert.deepEqual(cards.map((c) => c.limitBreak), [0, index.cards[ur].lb, 0, index.cards[sr].lb]);
  assert.equal(save.owned[ur], 1000);
  assert.equal(save.petal, 23);
  assert.equal(save.sisca, 800);
  assert.equal(save.points[b.exchange[0]], 4);
  assert.equal(save.history[0].cards.length, 4);
});

test("1050317's guaranteed 10th card adds its notice's 解放Pt.×300, new or not, up to the cap", () => {
  const b = banner(1050317);
  const d = detail(1050317);
  assert.equal(d.bonusLimitBreak, 300);
  const tenth = tierFor(d, 10).cards[0][0];
  const drawn = Array.from({ length: 10 }, (_, i) => ({ series: i === 9 ? tenth : tierFor(d, 1).cards[0][0], slot: i + 1, item: null }));
  let { save, cards } = applyPull(emptySave(), index, b, d, drawn, ["paid", 3000]);
  assert.equal(cards[9].limitBreak, 300);
  assert.equal(save.paid, 3000);
  // 「既に所持しているURカードを獲得した場合、解放Pt.×300に加え解放Pt.×60が別途付与されます」
  ({ save, cards } = applyPull(save, index, b, d, drawn, ["paid", 3000]));
  assert.equal(cards[9].limitBreak, 300 + index.cards[tenth].lb);
  for (let i = 0; i < 40; i++) save = applyPull(save, index, b, d, drawn, ["paid", 3000]).save;
  assert.equal(save.lb[tenth], LIMIT_BREAK_CAP);
});

test("pull-count prizes: 1050408 counts each card drawn; a prize is received once, after its count", () => {
  const b = banner(1050408);
  const d = detail(1050408);
  assert.equal(b.prize, 1);
  assert.deepEqual(d.prizes.map((p) => p[1]), [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
  assert.equal(banner(1030101).prize, undefined);
  const first = d.prizes[0];
  const drawn = (n) => Array.from({ length: n }, (_, i) => ({ series: d.tiers[0].cards[0][0], slot: i + 1, item: null }));
  let save = applyPull(emptySave(), index, b, d, drawn(9), ["ticket", 1, b.price.ticket[0]]).save;
  assert.equal(playsOf(save, b), 9);
  assert.equal(canReceive(save, b, first), false);
  assert.equal(receivePrize(save, b, first), null);
  save = applyPull(save, index, b, d, drawn(10), ["ticket", 1, b.price.ticket[0]]).save;
  assert.equal(playsOf(save, b), 19);
  save = receivePrize(save, b, first, 5);
  assert.equal(save.prizes[first[0]], 5);
  assert.equal(canReceive(save, b, first), false);
  assert.equal(canReceive(save, b, d.prizes[1]), false);
  // 1050318 has both: its exchange points and its count go up together; an exchanged card isn't a pull
  const b2 = banner(1050318);
  const d2 = detail(1050318);
  let s2 = applyPull(emptySave(), index, b2, d2, drawn(10).map((c) => ({ ...c, series: d2.tiers[0].cards[0][0] })), ["ticket", 1, b2.price.ticket[0]]).save;
  assert.equal(playsOf(s2, b2), 10);
  assert.equal(s2.points[b2.exchange[0]], 10);
  s2 = { ...s2, points: { [b2.exchange[0]]: 10_000 } };
  s2 = applyExchange(s2, index, b2, d2.exchange[0]).save;
  assert.equal(playsOf(s2, b2), 10);
});

test("guarantee mode: a pull with no UR-class card gets its last card redrawn among them", () => {
  const d = detail(1050323);
  const urClass = (s) => ["UR", "BR", "LR"].includes(index.cards[s]?.r);
  for (let i = 0; i < 300; i++) {
    const ten = drawPurchase(d, 10, false, cryptoInt, urClass);
    assert.ok(ten.some((c) => urClass(c.series)), "a 10-pull has a UR-class card");
    const one = drawPurchase(d, 1, false, cryptoInt, urClass);
    assert.ok(urClass(one[0].series), "a single pull is UR-class");
  }
  // the redraw keeps the UR-class cards' odds relative to each other
  const tier = tierFor(d, 10);
  const counts = new Map();
  for (let i = 0; i < 20000; i++) {
    const s = drawCardWhere(tier, urClass);
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  const ur = tier.cards.filter(([s]) => urClass(s));
  const total = ur.reduce((a, [, o]) => a + o, 0);
  for (const [s, o] of ur) assert.ok(Math.abs((counts.get(s) ?? 0) / 20000 - o / total) < 0.02, `${s}`);
});

test("select tickets: every choice is in the card table; a ticket gives one card, a copy only its 解放Pt.", () => {
  const file = JSON.parse(readFileSync(new URL("gacha_select_tickets.json", DATA)));
  const cards = index.cards;
  assert.equal(file.tickets.length, 53);
  assert.equal(file.tickets.reduce((n, t) => n + t.cards.length, 0), 1947);
  for (const t of file.tickets) for (const s of t.cards) assert.ok(cards[s], `${t.id}: card ${s}`);
  const ticket = file.tickets.find((t) => t.id === 4030011);
  const series = ticket.cards[0];
  assert.equal(applySelectTicket(emptySave(), cards[series], ticket, series), null, "no ticket held");
  let save = addItems(emptySave(), [[ticket.item, 2]]);
  const first = applySelectTicket(save, cards[series], ticket, series, 1000);
  assert.ok(first.card.isNew);
  assert.equal(first.save.items[ticket.item], 1);
  assert.equal(first.save.history[0].st, ticket.id);
  const again = applySelectTicket(first.save, cards[series], ticket, series, 2000);
  assert.ok(!again.card.isNew);
  assert.equal(again.card.petal, 0);
  assert.equal(again.card.limitBreak, cards[series].lb);
  assert.equal(again.save.items[ticket.item], 0);
});

test("petal exchange: unit prices by the Pt. had so far, room to the last limit break, coins", () => {
  const rates = index.petalRates.UR;
  // petalexchangerates: 1 coin for the 1st–25th, 2 for the 26th–50th, … 5 from the 101st (GetNextCost)
  assert.deepEqual([1, 25, 26, 50, 51, 76, 100, 101, 400].map((n) => unitPrice(rates, n)), [1, 1, 2, 2, 3, 4, 4, 5, 5]);
  assert.equal(costOf(rates, 0, 25), 25);
  assert.equal(costOf(rates, 20, 10), 5 * 1 + 5 * 2, "crossing a tier");
  // every gacha card has its last limit break's total (cardlimitbreakmaterials, summed): R 100, SR 200, UR 400
  for (const c of Object.values(index.cards)) assert.ok(c.lbMax > 0, c.name);
  const ur = Object.entries(index.cards).find(([, c]) => c.r === "UR");
  assert.equal(ur[1].lbMax, 400);
  assert.equal(roomFor(400, 390, 0), 10);
  assert.equal(roomFor(400, 9_999, 0), 0, "past it (copies keep adding 解放Pt.): nothing to buy");
  assert.equal(maxCount(rates, 0, 10, 1_000), 10, "the room caps it");
  assert.equal(maxCount(rates, 24, 400, 4), 2, "the coins cap it: the 25th at 1, the 26th at 2, the 27th would make 5");
  assert.equal(canExchange(rates, 0, 0, 100), false);
  assert.equal(canExchange(rates, 100, 5, 4), false, "the 101st costs 5");
  // the save: coins go, the card gets the Pt., the count it's had goes up (the next price tier)
  const series = Number(ur[0]);
  const save = { ...emptySave(), owned: { [series]: 1 }, petal: 60, lb: { [series]: 60 } };
  assert.equal(applyPetalExchange(emptySave(), ur[1], rates, series, 1), null, "not yours");
  assert.equal(applyPetalExchange(save, ur[1], rates, series, 341), null, "past the room (400 − 60)");
  assert.equal(applyPetalExchange(save, ur[1], rates, series, 50), null, "50 Pt. cost 25 + 25·2 = 75, over the 60 coins");
  const after = applyPetalExchange(save, ur[1], rates, series, 30);
  assert.equal(after.petal, 60 - (25 + 5 * 2));
  assert.equal(after.lb[series], 90);
  assert.equal(after.petalLb[series], 30);
  assert.equal(applyPetalExchange(after, ur[1], rates, series, 1).petal, after.petal - 2, "the 31st at the second tier");
});

test("limit breaks: each break's own cost from the card's held 解放Pt., the petal room leaves out what breaks cost", () => {
  // cardlimitbreakmaterials: 4 breaks for every card, R 25 each, SR 50, BR 75, UR 100, DR 200
  const by = (r) => Object.values(index.cards).find((c) => c.r === r);
  assert.deepEqual(by("R").lbc, [25, 25, 25, 25]);
  assert.deepEqual(by("SR").lbc, [50, 50, 50, 50]);
  assert.deepEqual(by("UR").lbc, [100, 100, 100, 100]);
  for (const c of Object.values(index.cards)) assert.equal(c.lbc.reduce((a, b) => a + b, 0), c.lbMax, c.name);
  assert.equal(lastBreak(by("UR").lbc), 4);
  assert.equal(needFor([100, 100, 100, 100], 1, 3), 200);
  assert.equal(spentOn([25, 25, 25, 25], 2), 50);
  assert.equal(SKILL_LEVEL_BASE + 4, 14, "MaximumSkillLevelMax");
  const [key, ur] = Object.entries(index.cards).find(([, c]) => c.r === "UR");
  const series = Number(key);
  const save = { ...emptySave(), owned: { [series]: 1 }, lb: { [series]: 250 } };
  assert.equal(applyLimitBreak(emptySave(), series, ur.lbc, 1), null, "not yours");
  assert.equal(applyLimitBreak(save, series, ur.lbc, 3), null, "300 Pt. for three, 250 held");
  assert.equal(applyLimitBreak(save, series, ur.lbc, 5), null, "past the last break");
  const two = applyLimitBreak(save, series, ur.lbc, 2);
  assert.equal(two.lbLv[series], 2);
  assert.equal(two.lb[series], 50);
  assert.equal(applyLimitBreak(two, series, ur.lbc, 2), null, "not ahead");
  // the petal coin exchange's room: 400 − 200 spent on the two breaks − 50 held
  assert.equal(roomFor(ur.lbMax, two.lb[series], spentOn(ur.lbc, two.lbLv[series])), 150);
  assert.equal(applyPetalExchange({ ...two, petal: 1_000 }, ur, index.petalRates.UR, series, 151), null, "past the room");
  assert.ok(applyPetalExchange({ ...two, petal: 1_000 }, ur, index.petalRates.UR, series, 150));
});

// A Live Grand Prix run's Pt. (docs/grand-prix.md, R1–R4):
//   node --experimental-strip-types --test src/stage/gp/points.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BonusType, bonusRows, grandPrixPoints, multiplier, rowCount } from "./points.ts";

const data = JSON.parse(readFileSync(new URL("../../../public/data/idol-stage/grandprix.json", import.meta.url)));
const gp = data.grandPrix.find((g) => g.id === 805110);

test("the rows follow the masterdata: limit break 4 for the singers' main cards, fan level 10 for each member, the stars' clear bonus", () => {
  const deck = [{ chara: 1031, main: { rarity: 5 } }, { chara: 1032, main: { rarity: 3 } }, { chara: 1033, main: null }, { chara: 9999, main: null }];
  const rows = bonusRows(gp, deck, [1031, 1032], [12000, 12333, 12666, 13000], 3);
  assert.deepEqual(rows.filter((r) => r.type === BonusType.LimitBreak).map((r) => [r.detail, r.value]), [[5, 14000], [3, 12500]]);
  assert.deepEqual(rows.filter((r) => r.type === BonusType.SeasonFanLevel).map((r) => r.detail), [1031, 1032, 1033]);
  assert.deepEqual(rows.find((r) => r.type === BonusType.ClearStatus), { type: 3, detail: 0, num: 3, value: 13000 });
  assert.equal(rowCount(rows, BonusType.LimitBreak), 8);
  assert.equal(rowCount(rows, BonusType.SeasonFanLevel), 30);
});

test("a kind's rows add, the kinds multiply, and the Pt. rounds down", () => {
  const rows = [
    { type: 1, detail: 5, num: 4, value: 14000 }, { type: 1, detail: 3, num: 4, value: 12500 },
    { type: 2, detail: 1031, num: 10, value: 17000 }, { type: 3, detail: 0, num: 2, value: 12666 },
  ];
  assert.equal(multiplier(rows, 1), 16500n); // 1 + 0.4 + 0.25
  assert.equal(multiplier(rows, 4), 10000n); // none: ×1
  // 1,000,001 × 1.65 × 1.7 × 1.2666 = 3,552,816.55…
  assert.equal(grandPrixPoints(1_000_001n, rows), 3_552_816n);
});

test("every personal Grand Prix has the ladders the rows read; a rarity it has none for (LR and BR before they had rows) gives no row", () => {
  const lr = bonusRows(data.grandPrix[0], [{ chara: 1021, main: { rarity: 7 } }], [1021], [10000, 10000, 10000, 10000], 0);
  assert.equal(lr.filter((r) => r.type === BonusType.LimitBreak).length, 0);
  for (const g of data.grandPrix) {
    for (const r of [3, 4, 5]) assert.ok(g.limitBreak[r]?.[4], `${g.id} rarity ${r}`);
    assert.ok(Object.values(g.fanLevel).every((l) => l[10]), `${g.id} fan level 10`);
    for (const s of g.series) for (const st of s.stages) assert.equal(st.clear.length, 4, `${st.id}`);
  }
});

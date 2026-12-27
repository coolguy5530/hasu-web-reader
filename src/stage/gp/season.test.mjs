// The Live Grand Prix's schedule and rankings (docs/grand-prix.md, R5 and R8; the anniversaries):
//   node --experimental-strip-types --test src/stage/gp/season.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { currentSeason, dayStart, gameDay, previewSeason, seasonByKey, seasonNow, seasonsOf, statusOf, termOf, testSeason } from "./season.ts";
import { dailyPoint, dayScores, scoreRanking, stageRanking } from "./ranking.ts";

const data = JSON.parse(readFileSync(new URL("../../../public/data/idol-stage/grandprix.json", import.meta.url)));
const all = data.grandPrix;
const at = (iso) => Date.parse(iso);

test("a game day runs from 04:00 to 03:59 JST", () => {
  assert.equal(gameDay(at("2027-01-10T19:00:00Z")), "2027-01-11"); // 04:00 JST on the 11th
  assert.equal(gameDay(at("2027-01-10T18:59:59Z")), "2027-01-10");
  assert.equal(dayStart("2027-01-11"), at("2027-01-10T19:00:00Z"));
});

test("one term a year from 2027, each Grand Prix on its own days", () => {
  assert.deepEqual([2026, 2027, 2028, 2029, 2030].map(termOf), [null, 103, 104, 105, 103]);
  const y = seasonsOf(2027, all);
  assert.equal(y.length, 9);
  assert.ok(y.every((s) => s.gp.term === 103));
  // 103期第7回 ran 2024-01-10 01:00 UTC to 2024-01-15 18:59:59 (03:59:59 JST on the 16th): in 2027 the same days, six of them
  const s7 = y.find((s) => s.gp.id === 803107);
  assert.equal(new Date(s7.times[0]).toISOString(), "2027-01-10T01:00:00.000Z");
  assert.deepEqual(s7.days, ["2027-01-10", "2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15"]);
  assert.equal(s7.key, "803107-2027");
  assert.equal(seasonByKey("803107-2027", all).times[0], s7.times[0]);
  assert.equal(seasonByKey("803107-2026", all), null);
});

test("the banner: the next to come, then announced, open, its results", () => {
  const next = currentSeason(all, at("2026-12-27T17:00:00Z"));
  assert.equal(next.status, "next");
  assert.equal(next.season.gp.id, 803107);
  assert.equal(currentSeason(all, at("2027-01-10T02:00:00Z")).status, "open");
  assert.equal(currentSeason(all, at("2027-01-16T00:00:00Z")).status, "results");
});

test("a preview runs a Grand Prix from the day it names, ahead of the schedule", () => {
  const p = previewSeason("803107@2026-12-27", all);
  assert.equal(p.key, "803107-p2026-12-27");
  assert.equal(p.days[0], "2026-12-27");
  assert.equal(p.days.length, 6);
  assert.equal(gameDay(p.times[0]), "2026-12-27");
  const now = currentSeason(all, at("2026-12-27T17:00:00Z"), [testSeason({ gp: 803107, first: "2026-12-27" }, all)]);
  assert.equal(now.status, "open");
  assert.ok(now.season.preview);
  assert.equal(previewSeason("nope", all), null);
});

test("the daily points join both ladders (R5)", () => {
  const t = data.dailyPoints;
  assert.equal(dailyPoint(t, 1, 5), 3_000_000);
  assert.equal(dailyPoint(t, 10, 50), 2_910_000);
  assert.equal(dailyPoint(t, 11, 50), 2_900_000);
  assert.equal(dailyPoint(t, 1000, 2000), 1_551_000);
  assert.equal(dailyPoint(t, 1001, 20_000_000), 1_549_900); // share 1 of 10,000
  assert.equal(dailyPoint(t, 10_000, 10_000), 50_000);
});

test("a series ranks by best Pt., the first there ahead on a tie; a day adds the series' points", () => {
  const e = (pt, at) => ({ pt: String(pt), love: "0", stage: 1, song: 1, at, run: "r" });
  const board = {
    a: { name: "A", series: { 1: e(500, 3), 2: e(100, 1) } },
    b: { name: "B", series: { 1: e(500, 1) } },
    c: { name: "C", series: { 1: e(900, 9), 2: e(50, 2) } },
  };
  assert.deepEqual(stageRanking(board, "1").map((r) => [r.user, r.rank]), [["c", 1], ["b", 2], ["a", 3]]);
  assert.deepEqual(stageRanking(board, "1", new Set(["c"])).map((r) => r.user), ["b", "a"]);
  const day = dayScores(board, ["1", "2", "3"], data.dailyPoints);
  assert.equal(day.get("a").score, 2_980_000 + 3_000_000); // third on 1, first on 2
  // over two such days: C 2 × (3,000,000 + 2,990,000), A 2 × (2,980,000 + 3,000,000), B 2 × 2,990,000
  assert.deepEqual(scoreRanking([day, day]).map((r) => [r.user, r.value]), [["c", "11980000"], ["a", "11960000"], ["b", "5980000"]]);
});

test("test events: each on its own moved clock, the newest that's up shown, never over a real Grand Prix", () => {
  const day = 24 * 3600_000;
  const t1 = testSeason({ gp: 803107, first: "2026-12-27", offsetMs: day }, all);
  const real = seasonsOf(2027, all).find((s) => s.gp.id === 803107);
  assert.equal(seasonNow(t1, 1000), 1000 + day);
  assert.equal(seasonNow(real, 1000), 1000);
  // two days into it, moved past its end: its results
  const t = at("2026-12-28T03:00:00Z");
  assert.equal(currentSeason(all, t, [testSeason({ gp: 803107, first: "2026-12-27", offsetMs: 6 * day }, all)]).status, "results");
  // two up at once: the newest (last listed) shows; one taken off doesn't
  const t2 = testSeason({ gp: 805112, first: "2026-12-26" }, all);
  assert.equal(currentSeason(all, t, [t1, t2]).season.key, "805112-p2026-12-26");
  assert.equal(currentSeason(all, t, [t1, { ...t2, off: true }]).season.key, "803107-p2026-12-27");
  // but seasonByKey finds an event taken off (its rankings stay readable)
  assert.equal(seasonByKey("805112-p2026-12-26", all, [{ ...t2, off: true }]).gp.id, 805112);
  // the real one, on 2027-01-10, is open, and a test event moved back into its own days doesn't hide it
  const r = currentSeason(all, at("2027-01-12T02:00:00Z"), [testSeason({ gp: 803107, first: "2026-12-27", offsetMs: -10 * day }, all)]);
  assert.deepEqual([r.season.key, r.status], ["803107-2027", "open"]);
  // a clock past ±60 days is ignored; a Grand Prix that isn't one is no event
  assert.equal(testSeason({ gp: 803107, first: "2026-12-27", offsetMs: 1e17 }, all).offset, 0);
  assert.equal(testSeason({ gp: 1, first: "2026-12-27" }, all), null);
  assert.deepEqual(["2026-12-26T00:00:00Z", "2026-12-27T02:00:00Z", "2027-01-02T00:00:00Z", "2027-02-01T00:00:00Z"].map((x) => statusOf(t1, at(x) - day)), ["next", "open", "results", "over"]);
});

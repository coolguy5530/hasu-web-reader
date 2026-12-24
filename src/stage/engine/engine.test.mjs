// The School Idol Stage engine against the game (docs/school-idol-stage.md):
//   node --experimental-strip-types --test src/stage/engine/engine.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Live } from "./live.ts";
import { ScoreGauge } from "./gauges.ts";
import { Hearts } from "./hearts.ts";

const json = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const set = json("../../../public/data/idol-stage/heart-ni-q.json");
const recorded = json("./fixtures/recorded-play.json");

/** a repeatable stand-in for UnityEngine.Random.Range (mulberry32) */
const rng = (seed) => {
  let a = seed >>> 0;
  return (n) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
};

/** plays the song through on auto; the score after each change, by the song's ms (one a moment, as the play report) */
function autoPlay(seed, change = () => {}, data = set) {
  const live = new Live(data, { love: recorded.love }, rng(seed));
  change(live);
  const used = [];
  live.on.cardUsed.subscribe(({ card }) => used.push([card.def.id, live.songTime]));
  live.start();
  for (let i = 1; live.state === "playing"; i++) live.tick(i / 60);
  const at = new Map(live.report.map((r) => [r.time, Number(r.score)]));
  return { live, used, scores: [...at] };
}

test("the recorded play comes out to the last LOVE, at every step", () => {
  // the capture doesn't say how the deck was shuffled, only which two skills went off: any shuffle that used the same two
  // has to give the same score at the same moments (within a frame or two of its 60 a second)
  let same = 0;
  for (let seed = 1; seed <= 120; seed++) {
    const { live, used, scores } = autoPlay(seed);
    if (used.map((u) => u[0]).join() !== recorded.used.join()) continue;
    same++;
    assert.deepEqual(scores.map((s) => s[1]), recorded.scores.map((s) => s[1]), `shuffle ${seed}`);
    scores.forEach(([ms], i) => assert.ok(Math.abs(ms - recorded.scores[i][0]) <= 34, `shuffle ${seed}: ${ms} for ${recorded.scores[i][0]}`));
    assert.equal(live.score.total, BigInt(recorded.final));
  }
  assert.ok(same >= 5, `only ${same} shuffles used the recorded skills`);
});

test("each recorded step is a whole number of hearts", () => {
  const live = new Live(set, { love: recorded.love }, rng(1));
  const worth = (n, rank) => Number(new ScoreGauge(live).worth(n, rank, false));
  assert.equal(worth(10, 0), 1033);
  assert.equal(worth(18, 0), 1859);
  assert.equal(worth(14, 1), 2891); // voltage level 8 with 14 hearts: rank 1, worth twice
});

test("the same shuffle and the same moves give the same live", () => {
  assert.deepEqual(autoPlay(7).live.report, autoPlay(7).live.report);
});

test("hearts left alone run out for a fifth of their worth", () => {
  const { live } = autoPlay(3, (l) => (l.auto.collect = l.auto.skills = false));
  assert.ok(live.report.some((r) => r.lapsed));
  assert.ok(live.score.total < BigInt(recorded.final));
});

test("the fever section plays the stage's section 0 skill", () => {
  // CreateQuestSectionDataArray: song 405113's fever section is its 4th, and 1-01's section 0 doubles the voltage level
  const live = new Live(set, { love: 0 }, rng(1));
  live.start();
  let doubled = null;
  for (let i = 1; live.section < 4; i++) {
    live.tick(i / 60);
    if (doubled === null && live.voltage.level > live.voltage.levelValue.baseValue) doubled = live.section;
  }
  assert.equal(doubled, 3);
});

test("mood raises the beats of the singers who like it", () => {
  const live = new Live(set, { love: 0 }, rng(1));
  const h = new Hearts(live);
  assert.equal(h.beatValue(), 2);
  live.moodValue.baseValue = -50; // both singers prefer メロウ
  assert.equal(h.beatValue(), 3);
  live.moodValue.baseValue = 50;
  assert.equal(h.beatValue(), 2);
});

test("details the data leaves out take the game's defaults", () => {
  // 84 HeartUp effects have no target, and 34 sections lack details; the captured deck's HeartUp gives them all as 0 anyway
  const less = structuredClone(set);
  for (const e of Object.values(less.effects)) for (const k of Object.keys(e.d)) if (/^HEART_UP_TARGET/.test(k)) delete e.d[k];
  for (let seed = 1; seed <= 40; seed++) assert.deepEqual(autoPlay(seed, () => {}, less).live.report, autoPlay(seed).live.report);
  // a voltage section with nothing filled in is one level more
  const bare = structuredClone(set);
  bare.sections[1].effects = [{ a: 1001, d: {} }];
  const live = new Live(bare, { love: 0 }, rng(1));
  live.start();
  assert.equal(live.voltage.level, 2);
});

test("lapsed hearts add 2^31 - 1 at most", () => {
  const live = new Live(set, { love: 0 }, rng(1));
  const score = new ScoreGauge(live);
  // 102 x 3.5 x 10,000,000 x the game's fifth, a float: 0.20000000298
  assert.equal(score.worth(10_000_000, 4, true), 714_000_011n);
  live.singers.forEach((p) => (p.appeal *= 1000));
  assert.equal(score.worth(10_000_000, 4, true), 2_147_483_647n);
});

test("an effect the engine doesn't know stops the deck from loading", () => {
  // 4 is the one number between 1 and 58 the game's own switch throws for, besides the three it never gave a class
  const bad = structuredClone(set);
  bad.effects[bad.skills["20423030:1"].effects[0]].a = 4;
  assert.throws(() => new Live(bad, { love: 0 }, rng(1)), /action 4 .* isn't ported yet/);
});

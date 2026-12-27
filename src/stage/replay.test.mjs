// A live's record replays to the same live (#638, phase 3; src/stage/replay.ts):
//   node --experimental-strip-types --test src/stage/replay.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Live } from "./engine/live.ts";
import { MAX_RATE, problem, record, replay, seededRng } from "./replay.ts";

const json = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const set = json("./engine/fixtures/recorded-set.json");
const bonus = { love: 0, fanLevels: {} };

/** a player that does whatever it likes, between frames that come unevenly (a browser's) */
function play(seed, player) {
  const live = new Live(set, bonus, seededRng(seed));
  const log = record(live, seed);
  const r = seededRng(player);
  live.start();
  for (let t = 0, frame = 0; live.state !== "finished"; frame++) {
    t += (8 + r(25)) / 1000 + r(1000) / 1e7;
    const roll = r(100);
    if (roll < 3) live.collect();
    else if (roll < 9) live.use(r(Math.max(1, live.hand.cards.length)));
    else if (roll < 10) live.specialAppeal(live.appeals.length && r(2) ? live.appeals[r(live.appeals.length)] : undefined);
    else if (roll < 11 && live.deck.isSplit) live.hand.switchDeck();
    else if (roll < 12) live.missions.skip();
    if (frame % 600 === 300) Object.assign(live.auto, { skills: !live.auto.skills, collect: !!r(2), collectAt: 50 + 10 * r(6) });
    live.tick(t);
  }
  return { live, log };
}

const state = (live) => ({
  love: String(live.score.total), report: live.report.map((x) => ({ ...x, score: String(x.score) })), hearts: live.hearts.count,
  playReport: JSON.stringify(live.playReport, (k, v) => (typeof v === "bigint" ? String(v) : k === "cards" ? undefined : v)),
  hand: live.hand.cards.map((c) => c.def.id), ap: live.ap.point, songTime: live.songTime,
});

test("a record plays again to the same live, whatever was done between uneven frames", () => {
  for (let seed = 1; seed <= 25; seed++) {
    const { live, log } = play(seed * 7919, seed);
    const again = replay(set, bonus, log);
    assert.equal(again.state, "finished");
    assert.deepEqual(state(again), state(live), `seed ${seed}`);
  }
});

test("what the live does itself in a frame (its auto play) isn't recorded, so the replay doesn't do it twice", () => {
  const live = new Live(set, bonus, seededRng(5));
  const log = record(live, 5);
  Object.assign(live.auto, { skills: true, collect: true });
  live.start();
  for (let t = 0; live.state !== "finished"; t += 1 / 60) live.tick(t);
  assert.ok(live.report.length > 0);
  assert.deepEqual(log.acts.map((a) => a[1]), ["start", "auto"]);
  assert.deepEqual(state(replay(set, bonus, log)), state(live));
});

test("the record survives JSON, and another seed gives another live", () => {
  const { live, log } = play(12345, 1);
  const again = replay(set, bonus, JSON.parse(JSON.stringify(log)));
  assert.deepEqual(state(again), state(live));
  const other = replay(set, bonus, { ...log, seed: 54321 });
  assert.notDeepEqual(state(other).hand, state(live).hand);
});

test("a changed record doesn't give the recorded LOVE (a use that did nothing changes nothing, so: none of its taps, auto off)", () => {
  const { live, log } = play(99, 3);
  const acts = log.acts.filter((a) => a[1] !== "use" && a[1] !== "collect").map((a) => (a[1] === "auto" ? [a[0], "auto", false, false, a[4]] : a));
  assert.notEqual(String(replay(set, bonus, { ...log, acts }).score.total), String(live.score.total));
});

test("a record that isn't one a page makes is refused before it plays", () => {
  const { log } = play(7, 7);
  const song = set.music.timeline;
  assert.equal(problem(log, song), null);
  const bad = (change) => problem({ ...JSON.parse(JSON.stringify(log)), ...change(JSON.parse(JSON.stringify(log))) }, song);
  // a frame of no time is a page's too (the audio clock less a latency that grew); a frame back isn't
  assert.equal(bad((l) => ({ ticks: [...l.ticks.slice(0, 5), 0, ...l.ticks.slice(6)] })), null);
  assert.match(bad((l) => ({ ticks: [...l.ticks.slice(0, 5), -400, ...l.ticks.slice(6)] })), /going back/);
  assert.match(bad(() => ({ ticks: Array(Math.ceil(song * MAX_RATE) + 601).fill(1) })), /more than/);
  assert.match(bad((l) => ({ acts: [...l.acts].reverse() })), /out of order/);
  assert.match(bad((l) => ({ acts: [...l.acts, [l.ticks.length + 1, "collect"]] })), /out of order/);
  assert.match(bad((l) => ({ acts: [...l.acts, [l.ticks.length, "x"]] })), /bad act/);
  assert.match(bad((l) => ({ acts: [...l.acts, [l.ticks.length, "auto", "yes", 1, 2]] })), /bad act/);
  assert.match(bad(() => ({ seed: -1 })), /seed/);
  assert.throws(() => replay(set, bonus, { ...log, v: 2 }), /version 1/);
});

// The campus walk's minigames: the four rules (a port of the Unity walk's TeaRulesTest, BoxRulesTest, FishRulesTest and
// RaftRulesTest), the seeded random numbers, the story scene reader and the frame (docs/campus.md, "Minigames"):
//   node --experimental-strip-types --test src/campus/minigames/rules.test.mjs
// The seeded cases were redone for mulberry32 (System.Random's sequence doesn't replay here): what they check is the
// same, and where the Unity test leaned on its seed's draws, the case says which draws it needs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SeededRandom, roundHalfEven } from "./numbers.ts";
import * as Tea from "./teaRules.ts";
import * as Box from "./boxRules.ts";
import * as Fish from "./fishRules.ts";
import * as Raft from "./raftRules.ts";
import { StoryScene } from "./storyScene.ts";
import { MinigameKeys, saveBest, storyYaw } from "./frameParts.ts";

const close = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ""} ${a} ≉ ${b} (±${eps})`);
const Dt = 1 / 30;

// ---------------------------------------------------------------- random

test("seeded random numbers replay and stay in range", () => {
  const a = new SeededRandom(7), b = new SeededRandom(7);
  const xs = Array.from({ length: 1000 }, () => a.next(6));
  assert.deepEqual(xs, Array.from({ length: 1000 }, () => b.next(6)));
  assert.ok(xs.every((x) => Number.isInteger(x) && x >= 0 && x < 6));
  for (let k = 0; k < 6; k++) assert.ok(xs.filter((x) => x === k).length > 120, `${k} comes up`);
  // pinned: a change to the generator changes every seeded round
  const c = new SeededRandom(1);
  assert.deepEqual(Array.from({ length: 6 }, () => c.next(100)), [62, 0, 52, 98, 96, 28]);
});

test("C#'s rounding: a half to the even number", () => {
  assert.deepEqual([0.5, 1.5, 2.5, 652.5, 1192.5, -2.5, -3.5, 2.4, 2.6].map(roundHalfEven), [0, 2, 2, 652, 1192, -2, -4, 2, 3]);
  assert.equal(roundHalfEven(450 * Fish.combo(4)), 652, "a rare fish at combo 4, as Unity scores it");
});

// ---------------------------------------------------------------- tea

test("tea: accuracy and grades", () => {
  close(Tea.accuracy(175, 175), 100, 1e-4);
  close(Tea.accuracy(195, 175), 92, 1e-4); // ±20 ml is the edge of Perfect
  assert.equal(Tea.judge(Tea.accuracy(195, 175)), "Perfect");
  assert.equal(Tea.judge(Tea.accuracy(225, 175)), "Good"); // ±50 ml, 80: customer.gd's pass
  assert.equal(Tea.judge(Tea.accuracy(230, 175)), "Miss");
  close(Tea.accuracy(1000, 0), 0, 1e-4);
});

test("tea: tip, streak, score, rank", () => {
  close(Tea.tip(25, 25), 1, 1e-4);
  close(Tea.tip(17.5, 25), 1, 1e-4); // all of it for the first 30% of the wait
  close(Tea.tip(8.75, 25), 0.5, 1e-4);
  close(Tea.tip(0, 25), 0.33, 1e-4);
  assert.equal(Tea.score("Perfect", 1, 0), 100);
  assert.equal(Tea.score("Perfect", 1, 5), 150);
  assert.equal(Tea.score("Good", 0.5, 0), 35);
  assert.equal(Tea.score("Spilled", 1, 3), 0);
  assert.equal(Tea.nextStreak("Perfect", 2), 3);
  assert.equal(Tea.nextStreak("Good", 2), 2);
  assert.equal(Tea.nextStreak("Miss", 2), 0);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(Tea.patience), [25, 25, 20, 20, 16, 16]);
  assert.equal(Tea.rank(650), "S");
  assert.equal(Tea.rank(649), "A");
  assert.equal(Tea.rank(350), "B");
  assert.equal(Tea.rank(349), "C");
});

/** Pour to a volume: Space held until the cup has it, then let go and wait out the finish. */
function pourTo(r, ml) {
  r.update(Dt, true, true, 0);
  while (r.phase === "Pouring" && r.volume + Tea.POUR_RATE * Dt <= ml) r.update(Dt, true, false, 0);
  r.update(Dt, false, false, 0);
}
function waitFor(r, until) {
  for (let i = 0; i < 3000 && r.phase !== until; i++) r.update(Dt, false, false, 0);
  assert.equal(r.phase, until);
}
function serveTo(r, seat) {
  while (r.chosen !== seat) r.update(Dt, false, false, 1);
  r.update(Dt, false, true, 0);
  assert.equal(r.phase, "Handing");
}

test("tea: the pour takes the tilt, then 50 ml a second", () => {
  const r = new Tea.TeaRound(4, 1.6, 5.3, 1);
  r.update(Dt, true, true, 0);
  assert.equal(r.phase, "Pouring");
  for (let i = 0; i < 9; i++) r.update(Dt, true, false, 0); // 0.33 s: still tilting
  close(r.volume, 0, 1e-4);
  for (let i = 0; i < 31; i++) r.update(Dt, true, false, 0); // 1.33 s in all: 1 s of pouring after the tilt
  close(r.volume, Tea.POUR_RATE * (40 * Dt - Tea.POUR_DELAY), 0.5);
});

test("tea: a perfect cup scores and the next order comes", () => {
  const r = new Tea.TeaRound(4, 1.6, 5.3, 7);
  const o = r.order;
  pourTo(r, Tea.target(o.tier));
  assert.equal(r.phase, "Finishing");
  waitFor(r, "Serving");
  serveTo(r, o.seat);
  waitFor(r, "Order");
  assert.equal(r.lastGrade, "Perfect");
  assert.equal(r.score, 100);
  assert.equal(r.streak, 1);
  assert.equal(r.servedSeat, o.seat);
  assert.equal(r.orderIndex, 1);
  assert.notEqual(r.order.seat, o.seat, "the next guest isn't the last");
});

test("tea: overflow spills it, and the wrong guest scores nothing", () => {
  const r = new Tea.TeaRound(4, 1.6, 5.3, 3);
  r.update(Dt, true, true, 0);
  while (r.phase === "Pouring") r.update(Dt, true, false, 0);
  close(r.volume, Tea.CAP, 1e-3);
  waitFor(r, "Order");
  assert.equal(r.lastGrade, "Spilled");
  assert.equal(r.servedSeat, -1);
  const o = r.order;
  pourTo(r, Tea.target(o.tier));
  waitFor(r, "Serving");
  serveTo(r, (o.seat + 1) % 4);
  waitFor(r, "Order");
  assert.equal(r.lastGrade, "WrongGuest");
  assert.equal(r.score, 0);
});

test("tea: waiting too long loses the order", () => {
  const r = new Tea.TeaRound(2, 1.6, 5.3, 5);
  for (let i = 0; i < 25 * 30 + 2; i++) r.update(Dt, false, false, 0);
  assert.equal(r.lastGrade, "Late");
  assert.equal(r.orderIndex, 1);
});

test("tea: six orders end the round", () => {
  const r = new Tea.TeaRound(3, 1.6, 5.3, 11);
  for (let n = 0; n < Tea.ORDERS; n++) {
    const o = r.order;
    pourTo(r, Tea.target(o.tier));
    waitFor(r, "Serving");
    serveTo(r, o.seat);
    for (let i = 0; i < 300 && r.phase === "Handing"; i++) r.update(Dt, false, false, 0);
  }
  assert.equal(r.phase, "Result");
  assert.equal(r.perfects, 6);
  assert.equal(r.streak, 6);
  // at most 100 × (1 + 1.1 + … + 1.5) = 750; the later guests' shorter patience trims their tips while she pours
  assert.ok(r.score <= 750 && r.score > 500, `${r.score}`);
});

test("tea: no guest twice in a row, and every tier comes", () => {
  const tiers = new Set();
  for (let seed = 0; seed < 50; seed++) {
    // (each order let go: patience runs out, and the next comes)
    const r = new Tea.TeaRound(4, 0, 0, seed);
    while (r.phase !== "Result") {
      const { seat, tier } = r.order, n = r.orderIndex;
      tiers.add(tier);
      while (r.orderIndex === n && r.phase !== "Result") r.update(1, false, false, 0);
      if (r.phase !== "Result") assert.notEqual(r.order.seat, seat);
    }
  }
  assert.deepEqual([...tiers].sort(), ["Full", "Half", "Standard"]);
});

// ---------------------------------------------------------------- boxes

test("boxes: sweep, marker and grades", () => {
  close(Box.sweep(0, false), 1.25, 1e-5);
  close(Box.sweep(5, false), 1.25 - 0.04 * 5, 1e-5);
  close(Box.sweep(40, false), 0.65, 1e-5); // its floor
  close(Box.sweep(0, true), 1.25 / 1.15, 1e-5); // a double's is quicker
  close(Box.markerAt(0, 1), -Box.SWING, 1e-5);
  close(Box.markerAt(0.5, 1), Box.SWING, 1e-5);
  close(Box.markerAt(0.25, 1), 0, 1e-5);
  assert.equal(Box.judge(0.075), "Perfect");
  assert.equal(Box.judge(-0.2), "Good");
  assert.equal(Box.judge(0.45), "Good");
  assert.equal(Box.judge(0.46), "Miss");
});

test("boxes: points, wobble, rank", () => {
  assert.equal(Box.points("Perfect", false), 150);
  assert.equal(Box.points("Perfect", true), 225);
  assert.equal(Box.points("Good", false), 100);
  assert.equal(Box.points("WrongStack", true), 0);
  close(Box.wobble(0.25, false), 10, 1e-4);
  close(Box.wobble(-0.25, true), 15, 1e-4);
  assert.equal(Box.rank(2400), "S");
  assert.equal(Box.rank(2399), "A");
  assert.equal(Box.rank(1200), "B");
  assert.equal(Box.rank(1199), "C");
});

/** One box: lift it, face a stack (its own unless told), wait for the marker to be near `at`, set it down. */
function box(r, at, stack = -1) {
  r.update(Dt, true, 0);
  for (let i = 0; i < 600 && r.phase === "Lifting"; i++) r.update(Dt, false, 0);
  assert.equal(r.phase, "Aiming");
  if (stack < 0) stack = r.doubled ? 1 : 0;
  r.update(Dt, false, stack === 1 ? 1 : -1);
  // (finer steps while aiming: at 30 a second the marker moves up to 0.08 of a box between frames)
  for (let i = 0; i < 2400 && Math.abs(r.marker - at) > 0.03; i++) r.update(1 / 240, false, 0);
  r.update(1 / 240, true, 0);
  assert.equal(r.phase, "Placing");
  for (let i = 0; i < 600 && r.phase === "Placing"; i++) r.update(Dt, false, 0);
}

test("boxes: a perfect box stacks and scores", () => {
  const r = new Box.BoxRound(2.4, 2.5, 7);
  const doubled = r.doubled;
  box(r, 0);
  assert.equal(r.lastGrade, "Perfect");
  assert.equal(r.score, doubled ? 225 : 150);
  assert.equal(r.height[doubled ? 1 : 0], 1);
  assert.equal(r.perfectRun, 1);
  assert.equal(r.phase, "Ready");
});

test("boxes: off-centre wobbles, and the wrong stack costs a life", () => {
  const r = new Box.BoxRound(2.4, 2.5, 3);
  const s = r.doubled ? 1 : 0, doubled = r.doubled;
  box(r, 0.3);
  assert.equal(r.lastGrade, "Good");
  close(r.wobble[s], Box.wobble(r.placedAt, doubled), 1e-3);
  assert.equal(r.perfectRun, 0);
  const wrong = r.doubled ? 0 : 1;
  box(r, 0, wrong);
  assert.equal(r.lastGrade, "WrongStack");
  assert.equal(r.lives, Box.LIVES - 1);
  close(r.wobble[wrong], 30, 1e-4);
});

test("boxes: a miss leaves a shaky stack shaky", () => {
  // off-centre boxes, each on its own stack, until one stack is over 30% (about 0.4 off adds 16, 24 for a double: at most
  // three on one stack, which the first six boxes give whatever the seed)
  const r = new Box.BoxRound(2.4, 2.5, 17);
  let s = -1;
  for (let n = 0; n < 6 && s < 0; n++) {
    box(r, 0.4);
    if (r.wobble[r.lastStack] > 30) s = r.lastStack;
  }
  assert.ok(s >= 0, "a stack over 30%");
  const before = r.wobble[s];
  box(r, Box.SWING, s); // (a miss on it, or the wrong stack: neither steadies it)
  assert.ok(r.lastGrade === "Miss" || r.lastGrade === "WrongStack");
  close(r.wobble[s], before, 1e-3, "a miss doesn't steady it");
});

test("boxes: three misses end the round", () => {
  const r = new Box.BoxRound(2.4, 2.5, 5);
  for (let n = 0; n < 3; n++) box(r, Box.SWING);
  assert.equal(r.phase, "Result");
  assert.equal(r.lives, 0);
  assert.equal(r.boxIndex, 3);
  assert.equal(r.cleared, false);
});

test("boxes: a full stack is carried in", () => {
  const r = new Box.BoxRound(2.4, 2.5, 13, 2, 2);
  for (let n = 0; n < 5; n++) box(r, 0.3); // (off-centre: each adds wobble, which carrying the stack in takes away)
  assert.equal(r.placed, 5);
  assert.ok(r.carried >= 1);
  assert.ok(r.height[0] < 2 && r.height[1] < 2);
  assert.equal(r.lives, Box.LIVES);
});

test("boxes: fifteen perfect boxes clear the round", () => {
  const r = new Box.BoxRound(2.4, 2.5, 11);
  let expected = 0;
  for (let n = 0; n < Box.BOXES; n++) {
    expected += Box.points("Perfect", r.doubled);
    box(r, 0);
  }
  assert.equal(r.phase, "Result");
  assert.equal(r.cleared, true);
  assert.equal(r.placed, Box.BOXES);
  assert.equal(r.score, expected + Box.CLEAR_BONUS);
  assert.equal(Box.rank(r.score), "S");
});

// ---------------------------------------------------------------- fishing

test("fishing: its numbers", () => {
  close(Fish.biteWindow(1, 0), 1.36, 1e-5);
  close(Fish.biteWindow(15, 4), 1.36 - 14 * 0.045 - 4 * 0.025, 1e-5);
  close(Fish.biteWindow(40, 10), 0.55, 1e-5);
  close(Fish.combo(1), 1, 1e-5);
  close(Fish.combo(2), 1.15, 1e-5);
  close(Fish.combo(40), 2.8, 1e-5);
  assert.equal(Fish.level(0, 0), 1);
  assert.equal(Fish.level(3, 0), 2);
  assert.equal(Fish.level(0, 1800), 2);
  assert.equal(Fish.level(300, 0), 15);
  const common = Fish.KINDS[0].fish;
  close(Fish.safeWidth(1, common), 0.32, 1e-5); // (0.328, at its 0.32 cap)
  close(Fish.safeWidth(5, common), 0.34 - 5 * 0.012, 1e-5);
  close(Fish.safeWidth(15, Fish.KINDS[2].fish), 0.12, 1e-5);
  close(Fish.catchRate(1, common), 0.32 - 0.028 - 0.008, 1e-5);
  for (let t = 0; t < 30; t += 0.37) {
    const c = Fish.safeCentre(t, 5, 2);
    assert.ok(c >= 0.26 && c <= 0.74);
    const n = Fish.noise(t, t * 0.3);
    assert.ok(n >= 0 && n <= 1);
  }
  assert.equal(Fish.rank(2500), "S");
  assert.equal(Fish.rank(1600), "A");
  assert.equal(Fish.rank(900), "B");
  assert.equal(Fish.rank(899), "C");
});

test("fishing: the noise is the C# hash's, in 32 bits", () => {
  // at whole numbers the noise is the hash itself: (uint)(x·374761393 + y·668265263), mixed (worked by hand from the C#)
  const hash = (x, y) => {
    let h = BigInt.asUintN(32, BigInt(x) * 374761393n + BigInt(y) * 668265263n);
    h = BigInt.asUintN(32, (h ^ (h >> 13n)) * 1274126177n);
    return Number(h ^ (h >> 16n)) / 4294967295;
  };
  for (const [x, y] of [[0, 0], [1, 0], [3, 7], [-5, 2], [12345, -678], [-40000, 90000]]) close(Fish.noise(x, y), hash(x, y), 1e-12, `${x},${y}`);
});

function until(r, phase, held = null) {
  for (let i = 0; i < 30 * 200 && r.phase !== phase && r.phase !== "Result"; i++) r.update(Dt, held?.() ?? false, false);
}

/** Struck at the bite, then held below the zone's middle and let go above it, till it's landed or lost. */
function fight(r, held = null) {
  until(r, "Bite");
  if (r.phase === "Result") return;
  r.update(Dt, false, true);
  assert.equal(r.phase, "Fight");
  held ??= () => r.tension < r.safeCentre;
  for (let i = 0; i < 30 * 120 && r.phase === "Fight"; i++) r.update(Dt, held(), false);
}

test("fishing: keeping the line in the zone lands the fish", () => {
  const r = new Fish.FishRound(2.9, 3);
  const points = r.fish.points;
  fight(r);
  assert.equal(r.phase, "Landing");
  assert.equal(r.caught, 1);
  assert.equal(r.score, points); // (the first in a row: no combo yet)
  until(r, "Waiting");
  assert.equal(r.phase, "Waiting");
});

test("fishing: pressing early scares it, and late loses it", () => {
  const r = new Fish.FishRound(2.9, 5);
  r.update(Dt, true, true);
  assert.equal(r.phase, "Lost");
  assert.equal(r.lastLoss, "Scared");
  until(r, "Waiting");
  until(r, "Bite");
  assert.ok(r.nibbled > 0, "nibbles before the bite");
  assert.ok(r.nibbles <= 4);
  until(r, "Lost");
  assert.equal(r.lastLoss, "Late");
});

test("fishing: holding snaps the line, and slack lets it go", () => {
  const r = new Fish.FishRound(2.9, 7);
  fight(r, () => true);
  assert.equal(r.lastLoss, "Snapped");
  until(r, "Waiting");
  fight(r, () => false);
  assert.equal(r.lastLoss, "Escaped");
  assert.equal(r.combo, 0);
});

test("fishing: the session ends after two minutes", () => {
  const r = new Fish.FishRound(2.9, 11);
  let fish = 0;
  while (r.phase !== "Result" && fish++ < 60) {
    fight(r);
    until(r, "Waiting");
  }
  assert.equal(r.phase, "Result");
  assert.ok(r.caught > 2);
  assert.ok(r.score > 0);
});

test("fishing: the kinds come about as often as their weights", () => {
  const counts = [0, 0, 0];
  for (let seed = 0; seed < 3000; seed++) counts[Fish.KINDS.findIndex((k) => k.fish === new Fish.FishRound(1, seed).fish)]++;
  close(counts[0] / 3000, 0.6, 0.04);
  close(counts[1] / 3000, 0.3, 0.04);
  close(counts[2] / 3000, 0.1, 0.03);
});

// ---------------------------------------------------------------- rafting

test("rafting: stroke and drag", () => {
  close(Raft.push(0), 0, 1e-5);
  close(Raft.push(0.25), 1, 1e-5); // (its height halfway through the push)
  close(Raft.push(0.6), 0, 1e-5); // (the recovery pushes nothing)
  close(Raft.dragForward(2), -(0.3 * 2 + 0.1 * 4), 1e-5);
  close(Raft.dragSideways(2), -(1.5 * 2 + 0.9 * 4), 1e-5);
  assert.ok(Raft.dragSideways(1) < Raft.dragForward(1), "stronger sideways");
  assert.equal(Raft.rank(60, true), "S");
  assert.equal(Raft.rank(80, true), "A");
  assert.equal(Raft.rank(110, true), "B");
  assert.equal(Raft.rank(111, true), "C");
  assert.equal(Raft.rank(30, false), "—");
});

/** Paddle: a stroke whenever the last is done, alternating sides (or the side given), for up to `seconds`. */
function paddle(r, seconds, { only = 0, stop = null, rest = 0 } = {}) {
  let side = 1;
  for (let t = 0; t < seconds && r.phase === "Paddling" && !(stop?.() ?? false); t += Dt) {
    let stroke = 0;
    // (a stroke when the last is done, unless she's resting till her stamina is back above `rest`)
    if (r.strokeSide === 0 && r.stamina >= rest) {
      stroke = only !== 0 ? only : side;
      side = -side;
    }
    r.update(Dt, stroke, false);
  }
}

test("rafting: alternating strokes cross the lake", () => {
  const r = new Raft.RaftRound(130, 25, 3.6, 2.5);
  paddle(r, 200, { rest: 0.35 });
  assert.equal(r.phase, "Finished");
  assert.equal(r.finished, true);
  assert.equal(r.capsizes, 0);
  assert.ok(Math.abs(r.off) < 10, "straight on: the strokes' turns cancel");
  assert.ok(r.time < Raft.LIMIT);
  for (let i = 0; i < 300 && r.phase !== "Result"; i++) r.update(Dt, 0, false);
  assert.equal(r.phase, "Result");
});

test("rafting: strokes on one side tip her over, and Space gets her back", () => {
  const r = new Raft.RaftRound(130, 25, 3.6, 2.5);
  paddle(r, 20, { only: 1 });
  assert.equal(r.phase, "Capsized");
  assert.equal(r.capsizes, 1);
  close(r.speed, 0, 1e-5);
  for (let i = 0; i < 300 && r.phase === "Capsized"; i++) r.update(Dt, 0, false);
  assert.equal(r.phase, "Floating");
  const t0 = r.time;
  for (let i = 0; i < 300 && r.phase === "Floating"; i++) r.update(Dt, 0, i % 3 === 0);
  assert.equal(r.phase, "Paddling");
  assert.ok(r.time - t0 < Raft.FLOAT, "Space shortens the climb");
  close(r.balance, 0, 1e-5);
});

test("rafting: forced strokes wear the branch until it snaps", () => {
  const r = new Raft.RaftRound(1000, 25, 3.6, 2.5);
  paddle(r, 60, { stop: () => r.snapped });
  assert.ok(r.snapped, `stamina ${r.stamina.toFixed(2)}, branch ${r.branch}, ${r.capsizes} capsized`);
  assert.ok(r.stamina < Raft.TIRED);
});

test("rafting: time runs out", () => {
  const r = new Raft.RaftRound(130, 25, 3.6, 2.5);
  for (let i = 0; i < (Raft.LIMIT + 1) * 30 && r.phase !== "Result"; i++) r.update(Dt, 0, false);
  assert.equal(r.phase, "Result");
  assert.equal(r.finished, false);
});

// ---------------------------------------------------------------- the story scene (Tea's: 104-ep13-part11, turn 4)

const tea = new StoryScene(JSON.parse(readFileSync(new URL("../../../public/data/scenarios/104-ep13-part11.json", import.meta.url))));

test("story scene: the tea scene's staging, as the Unity walk read it", () => {
  // the set as the turn leaves it, and the cup put on the table at 3 s
  const set = tea.props(4, 999).map((p) => p.id);
  assert.ok(set.includes("ppadv385_whiteboard_star") && set.includes("ppadv061_clubroomchair"), set.join());
  assert.ok(!tea.props(4, 999).some((p) => p.alias === "saucer03"), "the cup's hidden again by the turn's end");
  const cup = tea.shown(4, "saucer03");
  assert.equal(cup.id, "ppadv737_teacup_saucer");
  assert.deepEqual(cup.position, [-0.95, -0.3, -2.7]);
  // the hand props: the teapot, the pouring one, the saucer, Kozue's cup and saucer
  assert.equal(tea.itemOf("花帆", "teapot").id, "ppadv740_kozue_teapot_tea");
  assert.equal(tea.itemOf("花帆", "teapot2").id, "ppadv741_kozue_teapot_tea");
  assert.equal(tea.itemOf("花帆", "saucer").id, "ppadv737_teacup_saucer");
  assert.equal(tea.itemOf("梢", "teacup").id, "ppadv014_teacup");
  assert.equal(tea.itemOf("梢", "saucer02").id, "ppadv705_saucer");
  assert.equal(tea.itemOf("花帆", "nothing"), null);
  // where Kaho pours (moved and turned at 3 s) and serves (turned at 17 s)
  assert.deepEqual(tea.placeOf("花帆", 4, 3), { position: [-1.35, -1.0, -2.7], rotation: [0, 110, 0] });
  assert.deepEqual(tea.placeOf("花帆", 4, 17).rotation, [0, 70, 0]);
  assert.deepEqual(tea.placeOf("花帆", 4, 2.9).rotation, [0, 140, 0], "before the turn: as the line began");
  // when the stream shows after the pour starts, and the cup's sound after the serve (2.5 s each)
  close(tea.itemAt(4, "花帆", "teapot2", "ppadv741_kozue_teapot_tea") - tea.motionAt(4, "花帆", "mot_00_06190"), 2.5, 1e-6);
  close(tea.soundAt(4, "se_adv_teacup_put_0001") - tea.motionAt(4, "花帆", "mot_00_06201"), 2.5, 1e-6);
  assert.equal(tea.motionAt(4, "花帆", "mot_99_99999"), null);
  // what she holds: the pouring teapot at 9 s, nothing under that key before it shows
  assert.equal(tea.heldAt("花帆", "teapot2", 4, 9).id, "ppadv741_kozue_teapot_tea");
  assert.equal(tea.heldAt("花帆", "teapot2", 4, 4), null);
  // the overview's shot (the pour's, 6 s), its light, and the night sky behind
  const cam = tea.cameraAt(4, 6);
  assert.deepEqual([cam.position, cam.rotation, cam.fov], [[2, 0.15, -6], [1, 320, 0], 10]);
  assert.deepEqual(tea.lightAt(4, 6).rotation, [1, 320, 0]);
  assert.equal(tea.backgroundAt(0, 0).bgId, "story_bg_image_515");
  assert.equal(tea.stateAt(4, 27.1).characters["吟子"].visible, false, "Ginko leaves at 27 s");
});

// ---------------------------------------------------------------- the frame

test("frame: keys go down once a press, and a frame sees them", () => {
  const k = new MinigameKeys();
  k.press("Space");
  assert.ok(k.held("Space") && k.down("Space"));
  k.endFrame();
  k.press("Space"); // (the keyboard's repeat)
  assert.ok(k.held("Space") && !k.down("Space"));
  k.release("Space");
  assert.ok(!k.held("Space"));
  k.press("KeyD");
  assert.equal(k.turn(), 1);
  k.endFrame();
  k.press("ArrowLeft");
  assert.equal(k.turn(), -1);
  k.clear();
  assert.ok(!k.held("ArrowLeft") && k.turn() === 0);
});

test("frame: the best score, higher or lower being better", () => {
  const m = new Map();
  const store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  assert.deepEqual(saveBest("campus.tea.best", 300, false, store), { best: 300, isNew: true });
  assert.deepEqual(saveBest("campus.tea.best", 200, false, store), { best: 300, isNew: false });
  assert.deepEqual(saveBest("campus.tea.best", 300, false, store), { best: 300, isNew: false });
  assert.deepEqual(saveBest("campus.tea.best", 450, false, store), { best: 450, isNew: true });
  assert.deepEqual(saveBest("campus.raft.best", 95, true, store), { best: 95, isNew: true });
  assert.deepEqual(saveBest("campus.raft.best", 120, true, store), { best: 95, isNew: false });
  assert.deepEqual(saveBest("campus.raft.best", 70, true, store), { best: 70, isNew: true });
  assert.deepEqual(saveBest("x", 5, false, null), { best: 5, isNew: true }, "no storage: this visit's");
  assert.deepEqual(saveBest("campus.box.best", 0, false, store), { best: 0, isNew: false }, "a first round of 0 isn't a best");
  assert.equal(m.has("campus.box.best"), false);
  const blocked = { getItem: () => { throw new Error("SecurityError"); }, setItem: () => { throw new Error("SecurityError"); } };
  assert.deepEqual(saveBest("campus.tea.best", 120, false, blocked), { best: 120, isNew: true }, "blocked storage: this visit's");
});

test("frame: a script's yaw as a campus member's", () => {
  close(storyYaw([0, 180, 0]), 0, 1e-9); // (facing Unity's -z: the page's +z, a member's yaw 0)
  close(storyYaw([0, 0, 0]), Math.PI, 1e-9);
  close(storyYaw([0, 110, 0]), (70 * Math.PI) / 180, 1e-9);
});

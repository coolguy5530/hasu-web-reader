// The pull animation's timeline rules (#156): node --experimental-strip-types --test src/gacha/anim/timeline.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { applying, clipTime, clipWeight, evalCurve } from "./timeline.ts";

test("Hermite keys: ends held, a linear ramp's slopes give a straight line, infinite slopes step", () => {
  const ramp = [[0, 0, 1, 1], [2, 2, 1, 1]];
  assert.equal(evalCurve(ramp, -1), 0);
  assert.equal(evalCurve(ramp, 3), 2);
  assert.ok(Math.abs(evalCurve(ramp, 0.5) - 0.5) < 1e-9);
  // flat tangents: smoothstep, 0.5 at the middle, 0.15625 at a quarter
  const ease = [[0, 0, 0, 0], [1, 1, 0, 0]];
  assert.ok(Math.abs(evalCurve(ease, 0.5) - 0.5) < 1e-9);
  assert.ok(Math.abs(evalCurve(ease, 0.25) - 0.15625) < 1e-9);
  const step = [[0, 0, Infinity, Infinity], [1, 1, Infinity, Infinity]];
  assert.equal(evalCurve(step, 0.99), 0);
  assert.equal(evalCurve(step, 1), 1);
  assert.equal(evalCurve(ease, 0.5, true), 0);
});

test("clip time: offset, time scale, clip-in, extrapolation", () => {
  const c = { start: 2, duration: 3, clipIn: 0.5, timeScale: 2, asset: "x" };
  assert.equal(clipTime(c, 1, 10), null);
  assert.equal(clipTime(c, 3, 10), 2.5);
  assert.equal(clipTime(c, 6, 10), null);
  assert.equal(clipTime({ ...c, postExtrapolation: 1 }, 6, 10), 6.5);
  assert.equal(clipTime({ ...c, timeScale: 1, clipIn: 0, postExtrapolation: 2 }, 7, 2), 1);
  assert.equal(clipWeight({ ...c, easeIn: 1 }, 2.5), 0.5);
});

test("extrapolation only fills gaps: before the first clip, and after a clip until the next", () => {
  const a = { start: 1, duration: 1, clipIn: 0, timeScale: 1, asset: "a", preExtrapolation: 1, postExtrapolation: 1 };
  const b = { start: 5, duration: 1, clipIn: 0, timeScale: 1, asset: "b", preExtrapolation: 1, postExtrapolation: 1 };
  assert.deepEqual(applying([b, a], 0).map((c) => c.asset), ["a"]);
  assert.deepEqual(applying([a, b], 3).map((c) => c.asset), ["a"]);
  assert.deepEqual(applying([a, b], 5.5).map((c) => c.asset), ["b"]);
  assert.deepEqual(applying([a, b], 9).map((c) => c.asset), ["b"]);
  assert.deepEqual(applying([{ ...a, postExtrapolation: 0 }, b], 3), []);
});

// The campus walk's strides (gait.ts, CampusMember.Sample's measure):
//   node --experimental-strip-types --test src/campus/gait.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { measureStride, perCycle, strideAt, swayAt } from "./gait.ts";

/**
 * A walk in place, 1 s a stride, sampled n + 1 times: each foot planted (y 0) for half of it, sliding back 0.5 m at
 * 1 m/s, then lifted (y 0.1) and swung forward; the right half a stride behind the left. The hips stand 4.2 m ahead,
 * sway 3 cm across, and creep 0.1 m forward over the stride.
 */
function treadmill(n = 120) {
  const foot = (t) => (t < 0.5 ? [0.1, 0, 0.25 - t] : [0.1, 0.1, t - 0.75]);
  const hips = [], left = [], right = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    hips.push([0.03 * Math.sin(2 * Math.PI * t), 0.8, 4.2 + 0.1 * t]);
    left.push(foot(t % 1));
    const r = foot((t + 0.5) % 1);
    right.push([-r[0], r[1], r[2]]);
  }
  return { hips, left, right };
}

test("a walk in place: its speed is the planted foot's slide and the hips' creep", () => {
  const { hips, left, right } = treadmill();
  const s = measureStride(hips, left, right, 1);
  // 1 m/s of slide + 0.1 m/s of the hips going forward
  assert.ok(Math.abs(s.speed - 1.1) < 0.02, `speed ${s.speed}`);
  // the left foot passes the right once, three quarters of the way through (swinging forward past the planted right)
  assert.equal(s.cycles, 1);
  assert.ok(Math.abs(s.first - 0.75) < 0.01, `first ${s.first}`);
  assert.ok(Math.abs(perCycle(s) - 1.1) < 0.02);
});

test("the sway is round her: no 4.2 m out, no creep", () => {
  const { hips, left, right } = treadmill();
  const s = measureStride(hips, left, right, 1);
  const out = [0, 0];
  assert.deepEqual([...swayAt(s, 0, out)].map((v) => Math.round(v * 1e4)), [0, 0]);
  swayAt(s, 0.25, out);
  assert.ok(Math.abs(out[0] - 0.03) < 1e-3 && Math.abs(out[1]) < 1e-6, `${out}`);
  swayAt(s, 1, out);
  assert.ok(Math.abs(out[0]) < 1e-6 && Math.abs(out[1]) < 1e-6, `${out}`);
});

test("strides in step on one count of cycles", () => {
  const s = { length: 1, sway: new Float32Array(4), speed: 1, cycles: 2, first: 0.4 };
  assert.ok(Math.abs(strideAt(s, 0) - 0.4) < 1e-9);
  assert.ok(Math.abs(strideAt(s, 1) - 0.9) < 1e-9);
  assert.ok(Math.abs(strideAt(s, 2) - 0.4) < 1e-9); // (two cycles: once round the stride)
});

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

test("a loop walking turned from her: its heading, and the same stride along it", () => {
  const { hips, left, right } = treadmill();
  const a = (-120 * Math.PI) / 180; // (Ceras's 06877: 120° off)
  const turn = (p) => [p[0] * Math.cos(a) + p[2] * Math.sin(a), p[1], -p[0] * Math.sin(a) + p[2] * Math.cos(a)];
  const s = measureStride(hips.map(turn), left.map(turn), right.map(turn), 1);
  const plain = measureStride(hips, left, right, 1);
  assert.ok(Math.abs(s.heading - a) < 0.01, `heading ${s.heading}`);
  assert.ok(Math.abs(plain.heading) < 0.01, `plain heading ${plain.heading}`);
  assert.ok(Math.abs(s.speed - plain.speed) < 1e-6 && s.cycles === plain.cycles && Math.abs(s.first - plain.first) < 1e-6);
  const out = [0, 0], want = [0, 0];
  swayAt(s, 0.25, out);
  swayAt(plain, 0.25, want);
  assert.ok(Math.abs(out[0] - want[0]) < 1e-6 && Math.abs(out[1] - want[1]) < 1e-6, `${out} vs ${want}`);
});

test("a planted foot sliding back unevenly (Ceras's 06877) holds still over the ground", () => {
  // the left foot slides 0.6 m/s, the right 0.4: 0.5 m a stride either way at its own pace, the hips still
  const n = 120, hips = [], left = [], right = [];
  const foot = (t, v) => (t < 0.5 ? [0.1, 0, 0.25 - v * t] : [0.1, 0.1, 0.25 - 0.5 * v + (t - 0.5) * v]);
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    hips.push([0, 0.8, 0]);
    left.push(foot(t % 1, 0.6));
    const r = foot((t + 0.5) % 1, 0.4);
    right.push([-r[0], r[1], r[2]]);
  }
  const s = measureStride(hips, left, right, 1);
  assert.ok(Math.abs(s.speed - 0.5) < 0.01, `speed ${s.speed}`);
  // her stand at speed × t, her hips drawn at the sway on it (keepOverFeet): the planted left foot's ground position
  const out = [0, 0], at = [];
  for (let k = 0; k < n / 2; k++) {
    swayAt(s, k / n, out);
    at.push(s.speed * (k / n) + out[1] + left[k][2] - hips[k][2]);
  }
  assert.ok(Math.max(...at) - Math.min(...at) < 0.005, `left foot moved ${Math.max(...at) - Math.min(...at)} m`);
});

test("strides in step on one count of cycles", () => {
  const s = { length: 1, sway: new Float32Array(4), speed: 1, cycles: 2, first: 0.4 };
  assert.ok(Math.abs(strideAt(s, 0) - 0.4) < 1e-9);
  assert.ok(Math.abs(strideAt(s, 1) - 0.9) < 1e-9);
  assert.ok(Math.abs(strideAt(s, 2) - 0.4) < 1e-9); // (two cycles: once round the stride)
});

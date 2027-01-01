// Which rooms load first (roomScheduler.ts, the reference's room-scheduler.js):
//   node --experimental-strip-types --test src/campus/roomScheduler.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { HORIZON, byUrgency, roomBytes, share, speedometer, urgency } from "./roomScheduler.ts";

test("a room's bytes: its measured texels at the limit, else a guess, plus its triangles", () => {
  const meta = { stats: { texels: [1000, 4000, 16000, 64000], triangles: 100 } };
  assert.equal(roomBytes(meta, 512), Math.round(4000 * 4 * (4 / 3) + 100 * 20));
  assert.equal(roomBytes(meta, 4096), Math.round(64000 * 4 * (4 / 3) + 100 * 20), "past the largest: the largest");
  assert.equal(roomBytes({}, 256), Math.round(12 * 256 * 256 * 0.6 * 4 * (4 / 3) + 50000 * 20));
});

test("the speedometer smooths, and a jump counts as standing", () => {
  const s = speedometer();
  s(0, 0, 0.1);
  const a = s(0.1, 0, 0.1);
  assert.ok(a.vx > 0 && a.vx < 1, "eased in towards 1 m/s");
  assert.deepEqual(s(50, 0, 0.1), { vx: 0, vz: 0 });
});

test("a door ahead and facing you is seen and sooner; one behind a wall counts 1.5 times as far", () => {
  const you = { x: 0, z: 0, yaw: 0, vx: 0, vz: 0 }; // (yaw 0 looks −z)
  const ahead = urgency(you, { x: 0, z: -4.5, nx: 0, nz: 1 }, 4.5);
  assert.deepEqual([ahead.seen, ahead.seconds], [true, 1]);
  const behind = urgency(you, { x: 0, z: 4.5, nx: 0, nz: -1 }, 4.5);
  assert.equal(behind.seen, false);
  assert.ok(Math.abs(behind.score - 1.5) < 1e-9);
  assert.equal(urgency(you, { x: 0, z: -4.5, nx: 0, nz: 1 }, 4.5, () => false).seen, false, "a wall between");
  assert.ok(HORIZON > 0);
});

test("what must be here first, then by score (a room that's here a little sooner); shared out by the budget", () => {
  const list = byUrgency([
    { key: "b", score: 2, must: false, costs: [10, 40], size: -1 },
    { key: "here", score: 0, must: true, costs: [10, 40], size: 1, first: true },
    { key: "c", score: 2.5, must: false, have: true, costs: [10, 40], size: 0 },
  ]);
  assert.deepEqual(list.map((w) => w.key), ["here", "c", "b"]);
  const sizes = share(list, { bytes: 70, rooms: 3 });
  assert.deepEqual([...sizes], [["here", 1], ["c", 0], ["b", 0]], "the room she's in at its largest, the rest small");
  assert.equal(share(list, { bytes: 70, rooms: 2 }).has("b"), false, "no room left: the last waits");
});

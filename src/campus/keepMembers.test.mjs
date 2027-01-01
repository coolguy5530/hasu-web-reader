// Which members the campus walk builds and frees (keepMembers.ts, the Unity walk's CampusBootstrap.KeepMembers):
//   node --experimental-strip-types --test src/campus/keepMembers.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { BUILDS_AT_ONCE, RETRY_S, TRIES, buildDone, buildFailed, toBuild, toFree, unbuildable } from "./keepMembers.ts";

const member = (name, x, z, more = {}) => ({ name, x, y: 0, z, built: false, building: false, tries: 0, retryAt: 0, failed: false, ...more });
const at = { where: (m) => ({ x: m.x, y: m.y, z: m.z }), built: (m) => m.built };
const building = (ms) => ms.filter((m) => m.building).length;
const you = { x: 0, y: 0, z: 0 };

test("three at once, nearest first, within NEAR", () => {
  const ms = [member("far", 60, 0), member("d30", 30, 0), member("d10", 0, 10), member("d20", -20, 0), member("d5", 3, 4)];
  assert.equal(BUILDS_AT_ONCE, 3);
  assert.deepEqual(toBuild(ms, at, you, 48, 0, building(ms)).map((m) => m.name), ["d5", "d10", "d20"]);
  ms[4].building = true;
  assert.deepEqual(toBuild(ms, at, you, 48, 0, building(ms)).map((m) => m.name), ["d10", "d20"]);
  ms[2].building = ms[3].building = true;
  assert.deepEqual(toBuild(ms, at, you, 48, 0, building(ms)), []);
  // (a build going on for someone no longer met still takes its room)
  ms[2].building = ms[3].building = false;
  assert.deepEqual(toBuild(ms, at, you, 48, 0, 3), []);
});

test("distances from where she is now, not where she started", () => {
  const m = member("walker", 100, 0);
  assert.deepEqual(toBuild([m], at, you, 48, 0, 0), []);
  m.x = 20; // (the living campus moved her)
  assert.deepEqual(toBuild([m], at, you, 48, 0, 0), [m]);
  m.built = true;
  m.x = 80;
  assert.deepEqual(toFree([m], at, you, 70, null), [m]);
  assert.deepEqual(toFree([m], at, you, 70, m), [], "not the one you're talking to");
  // (in 3D: someone 40 m below is 40 m away)
  const below = member("below", 30, 0, { y: -40 });
  assert.deepEqual(toBuild([below], at, you, 48, 0, 0), []);
});

test("a failed build is tried again 20 s later, three times in all", () => {
  const m = member("patchy", 10, 0);
  assert.equal(buildFailed(m, 100), true);
  assert.equal(m.retryAt, 100 + RETRY_S);
  assert.deepEqual(toBuild([m], at, you, 48, 110, 0), [], "waiting");
  assert.ok(unbuildable(m, at), "off the map while she waits");
  assert.deepEqual(toBuild([m], at, you, 48, 120, 0), [m]);
  assert.equal(buildFailed(m, 120), true);
  assert.equal(buildFailed(m, 140), false);
  assert.equal(m.tries, TRIES);
  assert.ok(m.failed);
  assert.deepEqual(toBuild([m], at, you, 48, 1000, 0), [], "given up on");
  const n = member("ok", 10, 0, { tries: 2, retryAt: 50 });
  buildDone(n);
  assert.deepEqual([n.tries, n.retryAt], [0, 0]);
});

// The living campus (living.ts, the Unity walk's CampusLiving): goals by the school day, walking, waiting, talking:
//   node --experimental-strip-types --test src/campus/living.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { ARRIVE_RADIUS, CampusLiving, STUCK_S, VIRTUAL_WALK_SPEED, newAgent } from "./living.ts";
import { CampusSchedule, SLOT_S } from "./schedule.ts";

/** A stage with no navmesh (straight lines), its members where `at` says, and a hand-moved player. */
function stage(at, { built = false, paths = null } = {}) {
  const residents = Object.entries(at).map(([cid, p]) => ({
    data: { cid: Number(cid) }, spot: { ...p }, yaw: 0, agent: newAgent(),
    member: built ? { position: { ...p }, wantYaw: 0, wantSpeed: 0, walkSpeed: 0.57 } : null,
  }));
  const host = {
    talkingTo: null,
    you: { x: 0, y: 0, z: 0 },
    residents: () => residents,
    talking: () => host.talkingTo,
    player: () => host.you,
    findPath: paths ?? (() => null),
    sampleFloor: () => null,
    openSpot: (p) => ({ ...p }),
  };
  const schedule = new CampusSchedule();
  return { residents, host, schedule, living: new CampusLiving(host, schedule) };
}

const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

test("each one heads for her slot's spot, and gets there at the walk's speed while not built", () => {
  // Kaho 20 m from her Morning spot at the gate (6, −1.2, 46)
  const { residents, living, schedule } = stage({ 1031: { x: 6, y: -1.2, z: 26 } });
  const kaho = residents[0];
  living.tick(0.01);
  assert.equal(kaho.agent.slot, "Morning");
  assert.equal(kaho.agent.state, "walking");
  for (let i = 0; i < 20 / VIRTUAL_WALK_SPEED / 0.1 + 5; i++) living.tick(0.1);
  assert.equal(kaho.agent.state, "idle");
  assert.ok(flat(kaho.spot, { x: 6, z: 46 }) < 1e-6, JSON.stringify(kaho.spot));
  // facing Sayaka, 2.2 m to −x and 1 m to −z of her
  assert.ok(Math.abs(kaho.yaw - Math.atan2(-2.2, -1)) < 1e-6);
  void schedule;
});

test("a new slot sends her on", () => {
  const { residents, living, schedule } = stage({ 1031: { x: 6, y: -1.2, z: 46 } });
  living.tick(0.01);
  assert.equal(residents[0].agent.state, "idle"); // (already there)
  assert.equal(residents[0].yaw, residents[0].agent.goalYaw, "facing her partner from the start");
  schedule.time = 0.25; // Lunch
  living.tick(0.01);
  assert.equal(residents[0].agent.slot, "Lunch");
  assert.equal(residents[0].agent.state, "walking");
  // held at a slot: replanned at once
  schedule.setPinned("Night");
  living.replanAll();
  assert.equal(residents[0].agent.slot, "Night");
  // held from a room: planned on the next tick on the campus
  living.forget();
  assert.equal(residents[0].agent.slot, null);
  living.tick(0.01);
  assert.equal(residents[0].agent.slot, "Night");
});

test("a built member walks her corners on her own walk, and arrives", () => {
  const corners = [{ x: 6, y: -1.2, z: 30 }, { x: 10, y: -1.2, z: 30 }, { x: 6, y: -1.2, z: 46 }];
  const { residents, living } = stage({ 1031: { x: 6, y: -1.2, z: 30 } }, { built: true, paths: () => corners.map((c) => ({ ...c })) });
  const m = residents[0].member;
  living.tick(0.01);
  // towards the second corner (+x)
  assert.ok(Math.abs(m.wantYaw - Math.PI / 2) < 1e-6);
  assert.equal(m.wantSpeed, 0.57);
  // the stage moves her: through the second corner, then to the last
  Object.assign(m.position, { x: 10, z: 30 });
  living.tick(0.01);
  assert.ok(Math.abs(m.wantYaw - Math.atan2(-4, 16)) < 1e-6, "on to the last corner");
  Object.assign(m.position, { x: 6, z: 46 - ARRIVE_RADIUS / 2 });
  living.tick(0.01);
  assert.equal(residents[0].agent.state, "idle");
  assert.equal(m.wantSpeed, 0);
});

test("stuck: a new path, then she stands rather than walk in place", () => {
  let asked = 0;
  const { residents, living } = stage({ 1031: { x: 6, y: -1.2, z: 20 } }, { built: true, paths: (from, to) => (asked++, [{ ...from }, { ...to }]) });
  living.tick(0.01);
  const m = residents[0].member; // (she never moves: blocked)
  for (let i = 0; i < (STUCK_S / 0.1) * 4 + 4; i++) living.tick(0.1);
  assert.equal(residents[0].agent.state, "idle");
  assert.equal(m.wantSpeed, 0);
  assert.equal(asked, 4); // the first path and three more before the fourth stop
});

test("the one you talk to stops and faces you", () => {
  const { residents, living, host } = stage({ 1031: { x: 6, y: -1.2, z: 20 } }, { built: true });
  living.tick(0.01);
  host.talkingTo = residents[0];
  host.you = { x: 6, y: -1.2, z: 22 };
  living.tick(0.01);
  assert.equal(residents[0].member.wantSpeed, 0);
  assert.ok(Math.abs(residents[0].member.wantYaw) < 1e-6); // (+z, towards you)
  host.talkingTo = null;
  living.endTalk(residents[0]);
  living.tick(0.01);
  assert.equal(residents[0].member.wantSpeed, 0.57);
});

test("the clock runs with it", () => {
  const { living, schedule } = stage({});
  living.tick(SLOT_S);
  assert.equal(schedule.slot, "Lunch");
});

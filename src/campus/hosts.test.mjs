// The minigames' hosts (port plan item 31, hosts.ts): node --experimental-strip-types --test src/campus/hosts.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { HOSTS, HOST_FRONT, HostVisits, hostFor, hostMember, hostPrompt, hostSpot, hostTalk, hostsIn } from "./hosts.ts";
import { placeOf } from "./places.ts";

/** How near she can talk to someone (campusStage.ts TALK_DISTANCE). */
const TALK = 2.4;
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

test("hosts: one for each minigame, standing where its place's way out leads", () => {
  assert.deepEqual(HOSTS.map((h) => h.place), ["fishing", "rafting", "tea", "boxes"]);
  for (const h of HOSTS) {
    const p = placeOf(h.place);
    assert.equal(p.kind, "minigame");
    assert.equal(p.reach, "host", h.place);
    assert.equal(p.parent, h.parent, `${h.place} stands where its way out goes`);
    for (const c of [h.primary, h.backup].filter(Boolean)) {
      assert.equal(c.first.length, 3);
      assert.equal(c.again.length, 1);
      for (const s of [...c.first, ...c.again]) assert.ok(s.ja && s.en && /^(NORMAL|ADV)_/.test(s.e), `${c.name}: ${s.en}`);
    }
  }
  // (only the minigames the walk has)
  assert.deepEqual(hostsIn("clubroom_default", (m) => m === "tea").map((h) => h.place), ["tea"]);
  assert.deepEqual(hostsIn("campus", (m) => m === "tea"), []);
});

test("hosts: walking as the host, her backup hosts (Kozue has none)", () => {
  const boxes = HOSTS.find((h) => h.place === "boxes"), tea = HOSTS.find((h) => h.place === "tea");
  assert.equal(hostFor(boxes, 1033).name, "Kaho");
  assert.equal(hostFor(boxes, 1031).name, "Sayaka");
  assert.equal(hostFor(HOSTS[0], 1033).name, "Hime");
  assert.equal(hostFor(HOSTS[1], 1042).name, "Sayaka");
  assert.equal(hostFor(tea, 1021).name, "Kozue");
  assert.equal(hostPrompt(tea, hostFor(tea, 1031)), "Talk to Kozue · Make tea");
  assert.equal(hostPrompt(boxes, hostFor(boxes, 1031)), "Talk to Sayaka · Help Kaho move in");
});

test("hosts: her talk, her first lines then her invitation, hers and unvoiced", () => {
  const kozue = HOSTS.find((h) => h.place === "tea").primary;
  const first = hostTalk(kozue, false), again = hostTalk(kozue, true);
  assert.equal(first.p, -1, "not from a story: no reader link");
  assert.equal(first.lines.length, 3);
  assert.equal(again.lines.length, 1);
  const [ja, en, motion, speaker, cues, voice] = first.lines[0];
  assert.match(ja, /お茶の支度/);
  assert.match(en, /getting the tea ready/);
  assert.deepEqual([motion, speaker, voice], [null, 1021, null]);
  assert.deepEqual(cues, { 1021: { e: "NORMAL_HOHOEMI" } });
  const m = hostMember(kozue, { x: 1, y: 0, z: 2 }, Math.PI / 2);
  assert.deepEqual([m.cid, m.ja, m.idle, m.talks.length, m.yaw], [1021, "梢", "mot_00_00010", 0, 90]);
  // (met once in a walk: her invitation next, per host and who hosted)
  const v = new HostVisits(), tea = HOSTS.find((h) => h.place === "tea");
  assert.ok(!v.has(tea, kozue));
  v.meet(tea, kozue);
  assert.ok(v.has(tea, kozue));
  assert.ok(!v.has(HOSTS[3], HOSTS[3].primary));
});

// the reference's rooms' doors and spawns where the hosts stand (campus-mirror's manifest, 2026-12-31)
const CLUB = { doors: [{ id: "L11", at: { x: 3.01, y: 0, z: 4.59 }, radius: 1.0 }], spawn: { x: 1.6, y: -0.12, z: 4.6 } };
const CORRIDOR = {
  doors: [22, 23, 24, 25].map((n) => ({ id: `door${n}`, at: { x: -1.31, y: 0, z: [9.27, 5.96, 2.65, -3.19][n - 22] }, radius: 1.1 })),
  spawn: { x: 0, y: -0.12, z: 8 },
};
const open = (p) => ({ x: p.x, y: 0, z: p.z });

test("hosts: by her door, out of its reach and every door's (hasu-campus #196), facing where you come in", () => {
  for (const [place, room] of [["tea", CLUB], ["boxes", CORRIDOR]]) {
    const h = HOSTS.find((x) => x.place === place);
    const s = hostSpot(h.at, room.doors, room.spawn, open);
    // she stands clear of each door's reach, with room for you between her and it
    for (const d of room.doors) assert.ok(flat(s.spot, d.at) > d.radius + 0.4, `${place}: ${d.id} ${flat(s.spot, d.at).toFixed(2)} m`);
    // where you come back out: in talking range, out of every door's reach, facing her
    assert.ok(Math.abs(flat(s.front, s.spot) - HOST_FRONT) < 1e-9 && flat(s.front, s.spot) < TALK);
    for (const d of room.doors) assert.ok(flat(s.front, d.at) > d.radius, `${place}: comes back out in ${d.id}'s reach`);
    assert.ok(Math.abs(Math.atan2(s.spot.x - s.front.x, s.spot.z - s.front.z) - s.frontYaw) < 1e-9);
    // she faces the spawn
    assert.ok(Math.abs(Math.atan2(room.spawn.x - s.spot.x, room.spawn.z - s.spot.z) - s.yaw) < 1e-9);
  }
  // Kozue 2.8 m in from the club room's door, towards the room
  const kozue = hostSpot(HOSTS[2].at, CLUB.doors, CLUB.spawn, open);
  assert.ok(Math.abs(kozue.spot.x - 0.21) < 0.01 && Math.abs(kozue.spot.z - 4.6) < 0.02);
  // a door the place hasn't: no host there
  assert.equal(hostSpot({ door: "L12", out: 2 }, CLUB.doors, CLUB.spawn, open), null);
});

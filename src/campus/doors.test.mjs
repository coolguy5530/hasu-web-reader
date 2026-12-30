// The walk's teleport doors (port plan item 21, doors.ts), against the reference's rooms manifest in the private backup:
//   node --experimental-strip-types --test src/campus/doors.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { campusDoors, doorAt, doorPrompt, roomDoorsIn } from "./doors.ts";
import { CAMPUS, isPlace } from "./places.ts";

const MANIFEST = `${homedir()}/.cache/hasu-campus/site-mirror-backup/site/preview/transitions/scene/interiors/manifest.json`;
const m = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : null;
const skip = !m && "no backup of the reference here";
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const inside = (scene, p) => {
  const { min, max } = m.scenes.find((s) => s.id === scene).bounds;
  return p.x >= min[0] && p.x <= max[0] && p.z >= min[2] && p.z <= max[2];
};

test("the campus's seven doors, each into its room just inside, facing in", { skip }, () => {
  const doors = campusDoors(m);
  assert.deepEqual(doors.map((d) => d.id), ["O1a", "O1b", "O2a", "O3_5", "O6", "O7", "O8"]);
  const o1a = doors[0];
  assert.equal(o1a.to, "school_foyer");
  assert.equal(doorPrompt(o1a), "Enter School Foyer");
  // the foyer's door at z 5 leads out (+z): 0.7 m in, facing −z
  near(o1a.arrive.x, -1.525); near(o1a.arrive.z, 4.3); near(Math.cos(o1a.arrive.yaw), -1);
  for (const d of doors) assert.ok(inside(d.to, d.arrive), `${d.id} arrives inside ${d.to}`);
});

test("every room's doors lead to places, arriving inside them", { skip }, () => {
  for (const s of m.scenes) {
    for (const d of roomDoorsIn(m, s.id)) {
      assert.ok(d.to === CAMPUS || isPlace(d.to), `${s.id} ${d.id} → ${d.to}`);
      if (d.to !== CAMPUS) assert.ok(inside(d.to, d.arrive), `${s.id} ${d.id} arrives inside ${d.to}`);
    }
  }
  const foyer = roomDoorsIn(m, "school_foyer");
  assert.deepEqual(foyer.map((d) => [d.id, d.to]), [["M1", "school_lobby"], ["O1a", CAMPUS], ["O1b", CAMPUS]]);
  // out by O1a: 1.2 m out from the door on the campus (z −16.98), facing out (+z)
  const out = foyer[1];
  assert.equal(doorPrompt(out), "Back to the campus");
  near(out.arrive.z, -16.98 + 1.2); near(out.arrive.y, 0.61); near(Math.cos(out.arrive.yaw), 1);
  // the stairs up from the dorm's ground floor: to its corridor, by its own eye height (the floor found on arrival)
  const stair = roomDoorsIn(m, "dorm_stair").find((d) => d.id === "L14_stair");
  assert.equal(stair.to, "dorm_corridor_day");
  near(stair.arrive.y, 0, 0.1);
});

test("the door she's at: the nearest within its radius, and within 1.5 m up or down", { skip }, () => {
  const doors = roomDoorsIn(m, "school_foyer");
  assert.equal(doorAt(doors, -1.4, 0, 4.4).id, "O1a");
  assert.equal(doorAt(doors, 1.4, 0, 4.4).id, "O1b");
  assert.equal(doorAt(doors, 0, 0, 0), null);
  assert.equal(doorAt(doors, -1.4, 2, 4.4), null);
});

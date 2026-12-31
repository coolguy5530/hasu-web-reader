// The buildings' floors on Places (floors.ts: their rooms, their pictures' space, her arrow on them):
//   node --experimental-strip-types --test src/campus/places/floors.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { FLOORS, arrowTurnOn, floorOfSuite, floorRooms, onSheet, planUv } from "./floors.ts";

const close = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} ≠ ${b}`);

test("a sheet's space: −z up puts +x right (the campus's), +x up puts +z right", () => {
  assert.deepEqual(onSheet([0, -1], 3, 5), [3, 5], "as the campus's sheet: across is x, down is z");
  const [ax, ay] = onSheet([1, 0], 1, 0), [bx, by] = onSheet([1, 0], 0, 1);
  assert.deepEqual([ax + 0, ay], [0, -1], "+x is up");
  assert.deepEqual([bx, by + 0], [1, 0], "+z is right, seen from above (the site's space is right-handed)");
});

test("her arrow: on a −z-up sheet as the campus's, and turned with the sheet", () => {
  for (const yaw of [0, 0.4, Math.PI / 2, -2.5]) close(arrowTurnOn([0, -1], yaw), -Math.atan2(Math.sin(yaw), Math.cos(yaw)), `yaw ${yaw}`);
  // (+x up: facing +x is up the picture, the arrow drawn pointing down turned half round)
  close(Math.abs(arrowTurnOn([1, 0], Math.PI / 2)), Math.PI, "facing +x on a +x-up sheet");
});

test("a plan's corners are its picture's", () => {
  const plan = { file: "x.webp", up: [1, 0], lo: [-10, -4], size: [40, 8], width: 1600, height: 320 };
  const uv = planUv(plan);
  // (the point at lo: across −10 = z, down −4 = −x, so x 4, z −10)
  assert.deepEqual(uv(4, -10), [0, 0]);
  assert.deepEqual(uv(-4, 30), [1, 1]);
});

test("the floors and their rooms: a room on another level is a node, not drawn", () => {
  assert.deepEqual(FLOORS.map((f) => f.id), ["school_1f", "school_2f", "dorm_1f", "dorm_2f"]);
  const second = floorRooms(FLOORS[1], null);
  assert.deepEqual(second.filter((r) => r.drawn).map((r) => r.scene).sort(), ["clubroom_default", "hallway_2f", "lessonroom"]);
  const lobby = second.find((r) => r.scene === "club_1f");
  assert.equal(lobby.drawn, false, "the club building's lobby, a floor below the 2F hallway");
  close(lobby.frame.y, -3.2, "its floor");
  assert.equal(floorRooms(FLOORS[3], null).length, 10, "the dorm corridor and its nine rooms");
  assert.equal(floorOfSuite("dorm2f").id, "dorm_2f");
  assert.equal(floorOfSuite(undefined), null, "the music halls stand alone");
});

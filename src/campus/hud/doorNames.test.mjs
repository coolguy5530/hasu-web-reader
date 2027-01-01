// node --experimental-strip-types --test src/campus/hud/doorNames.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickSignNames, SIGN_REACH } from "./doorNames.ts";

// a camera at the origin looking along +z: x across from −5 to 5 at z 10, y the same, as a viewport point
const project = (x, y, z) => ({ x: 0.5 + x / z / 1, y: 0.5 + (y - 2) / z / 1, z });
const at = (x, z, y = 0) => ({ x, y, z });
const me = at(0, 0);

test("the nearest on each half of the screen", () => {
  const names = pickSignNames([
    { at: at(-1, 6), name: "Far left" },
    { at: at(-1, 3), name: "Near left" },
    { at: at(1, 4), name: "Right" },
    { at: at(2, 8), name: "Far right" },
  ], me, project, SIGN_REACH.campus);
  assert.deepEqual(names.map((n) => n.name), ["Near left", "Right"]);
});

test("out of reach, behind the camera or in the screen's margins: none", () => {
  assert.deepEqual(pickSignNames([{ at: at(0, 11), name: "Too far" }], me, project, SIGN_REACH.campus), []);
  assert.deepEqual(pickSignNames([{ at: at(0, 9), name: "In a room" }], me, project, SIGN_REACH.room), []);
  assert.deepEqual(pickSignNames([{ at: at(0, -3), name: "Behind" }], me, project, SIGN_REACH.campus), []);
  // 0.5 + 2.9 / 5 = 1.08 across: past the right margin (0.92)
  assert.deepEqual(pickSignNames([{ at: at(2.9, 5), name: "Edge" }], me, project, SIGN_REACH.campus), []);
});

test("placed by its point 2.03 m over the floor, in % from the top left", () => {
  const [n] = pickSignNames([{ at: at(1, 5), name: "Door" }], me, project, SIGN_REACH.campus);
  assert.equal(n.left, 70);
  assert.ok(Math.abs(n.top - (1 - (0.5 + 0.03 / 5)) * 100) < 1e-9);
});

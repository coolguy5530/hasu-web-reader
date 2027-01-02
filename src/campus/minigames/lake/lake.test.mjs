// 蓮ノ湖's place (lakeParts.ts): node --experimental-strip-types --test src/campus/minigames/lake/lake.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHEST_DEPTH, HORIZON, LAKE_SUN, SUN_DIR, WATER_Y, fromUnityLake, inLake, tooDeep, yawFromUnityLake } from "./lakeParts.ts";

test("lake: the reference's pieces round the lake, its copies of stage 38's ground there, not its sky", () => {
  // (spheres as the served index.json has them, 2026-12-31)
  assert.ok(inLake({ name: "water", where: [-202, -19.4, -166.25, 128.82] }));
  assert.ok(inLake({ name: "story-lakeside", where: [-196.85, -17.78, -82.94, 28.68] }));
  assert.ok(inLake({ name: "reed-bank", where: [-200, -18, -150, 60] }));
  assert.ok(inLake({ name: "campus_Ground_outfield_grass", where: [-150, -17, -60, 40] }), "its copy of stage 38's: the minigame's scene is its own");
  assert.ok(!inLake({ name: "sky" }), "its sky: no sphere, and a program the loader can't feed");
  assert.ok(!inLake({ name: "club-details", where: [60, -10, 120, 30] }), "far off");
  assert.ok(!inLake({ name: "leaf" }));
});

test("lake: the Unity walk's points on it in the walk's space", () => {
  // the pier's end (FishParty.PierEnd), x mirrored, then the reference's shift (1.28 m down, 6.3 m on along z)
  assert.deepEqual(fromUnityLake([185, -18.9, -104.5]).map((x) => +x.toFixed(2)), [-185, -20.18, -98.2]);
  // facing out over the lake (Unity's 180): −z either way
  const yaw = yawFromUnityLake(180);
  assert.ok(Math.abs(Math.sin(yaw)) < 1e-9 && Math.cos(yaw) < -0.999);
  assert.equal(WATER_Y, -19.4);
});

test("lake: too deep to wade past her chest, only in the lake", () => {
  const water = WATER_Y - 1.28; // (the walk's space)
  assert.ok(tooDeep(-200, -22.1, -90), "the audit's spot (#1058): 1.42 m of water over the bed");
  assert.ok(tooDeep(-200, -23.68, -150), "its flat bed, 3 m down");
  assert.ok(!tooDeep(-200, water - CHEST_DEPTH + 0.05, -90), "just under her chest");
  assert.ok(!tooDeep(...fromUnityLake([185, -18.9, -104.5])), "the pier's end, over the water");
  assert.ok(!tooDeep(0, -30, 0), "away from the lake");
});

test("lake: its sun as the Unity walk's LookRotation(−SunDir), the reference's day", () => {
  const [x, y] = LAKE_SUN.euler.map((d) => (d * Math.PI) / 180);
  // Unity's Euler(x, y, 0) on +z: (sin y cos x, −sin x, cos y cos x)
  const f = [Math.sin(y) * Math.cos(x), -Math.sin(x), Math.cos(y) * Math.cos(x)];
  const l = Math.hypot(...SUN_DIR);
  SUN_DIR.forEach((s, i) => assert.ok(Math.abs(-s / l - f[i]) < 1e-3, `axis ${i}`));
  assert.deepEqual(LAKE_SUN.colour, [0.86, 0.8, 0.66]);
  assert.deepEqual(LAKE_SUN.sky, [0.325, 0.426, 0.57]);
  assert.equal(HORIZON.length, 3);
});

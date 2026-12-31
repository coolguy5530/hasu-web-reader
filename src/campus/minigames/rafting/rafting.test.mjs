// Rafting's staging from the story (raftParty.ts): node --experimental-strip-types --test src/campus/minigames/rafting/rafting.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { StoryScene } from "../storyScene.ts";
import { WATER_Y, fromUnityLake } from "../lake/lakeParts.ts";

const scene = new StoryScene(JSON.parse(readFileSync(new URL("../../../../public/data/scenarios/104-ep1-part8.json", import.meta.url))));

test("rafting: the raft and its wake on her left foot, the branch and the broken one in her left hand", () => {
  const raft = scene.itemOf("さやか", "raft"), wake = scene.itemOf("さやか", "watersplash_rack");
  assert.equal(raft.id, "ppadv328_raft");
  assert.equal(raft.bone, "LeftFoot");
  assert.equal(wake.id, "ppadv337_watersplash_rack");
  assert.equal(wake.bone, "LeftFoot");
  const branch = scene.itemOf("小鈴", "woodstick"), broken = scene.heldAt("小鈴", "woodstick_broke1", 2, 0);
  assert.equal(branch.id, "ppadv329_woodstick");
  assert.equal(broken.id, "ppadv331_woodstick_broke");
  assert.deepEqual([branch.bone, broken.bone], ["LeftHand", "LeftHand"]);
  // the splash where she goes in: turn 3's prop
  assert.equal(scene.shown(3, "humansize1").id, "ppadv346_watersplash_humansize");
});

test("rafting: her height over the water as the scene stands Kosuzu on the raft (0.465 m)", () => {
  const spawn = scene.placeOf("小鈴", 0, 2.5);
  const water = scene.props(0, 99).find((p) => p.id.startsWith("ppadv339"));
  assert.ok(Math.abs(spawn.position[1] - water.position[1] - 0.465) < 1e-9);
  // the lake's surface in the walk's space, and the start just off the pier's end
  assert.ok(Math.abs(fromUnityLake([0, WATER_Y, 0])[1] - -20.68) < 1e-9);
  assert.deepEqual(fromUnityLake([185, 0, -108]).map((x) => +x.toFixed(2)), [-185, -1.28, -101.7]);
});

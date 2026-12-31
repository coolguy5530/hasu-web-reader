// Fishing's staging from the story (fishParty.ts): node --experimental-strip-types --test src/campus/minigames/fishing/fishing.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { StoryScene } from "../storyScene.ts";

const scene = (slug) => new StoryScene(JSON.parse(readFileSync(new URL(`../../../../public/data/scenarios/${slug}.json`, import.meta.url))));

test("fishing: the rod as Tsuzuri holds it, and as Hime snatches it with the fish on its line", () => {
  const rod = scene("103-ep17-part5").itemOf("綴理", "rod01");
  assert.equal(rod.id, "ppadv303_fishingrod_tsuzuri");
  assert.equal(rod.bone, "RightHand");
  assert.deepEqual(rod.scale, [0.7, 0.7, 0.7]);
  const c = scene("104-ep6-part4");
  const fighting = c.heldAt("姫芽", "rod", 42, 99), fish = c.heldAt("姫芽", "getfish", 42, 99);
  assert.equal(fighting.id, "ppadv303_fishingrod_tsuzuri");
  assert.equal(fighting.bone, "LeftHand");
  assert.equal(fish.id, "ppadv613_getfish");
  assert.equal(fish.bone, "RightHand");
});

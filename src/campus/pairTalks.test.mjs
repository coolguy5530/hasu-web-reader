// What two members say when they meet (pairTalks.ts, the Unity walk's CampusTalks.LoadPairExchange):
//   node --experimental-strip-types --test src/campus/pairTalks.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PairTalks } from "./pairTalks.ts";

const file = (cid) => JSON.parse(readFileSync(new URL(`../../public/data/campus/npcs-${cid}.json`, import.meta.url), "utf8"));
const tick = () => new Promise((r) => setTimeout(r, 0));

test("nothing until the pair's file is in; then the place's exchanges in turn, else their school ones", async () => {
  const asked = [];
  const pairs = new PairTalks(async (cid) => (asked.push(cid), file(cid)));
  // Ginko and Izumi: neither is the player, so the lower id's file (Ginko's) is fetched when wanted
  assert.equal(pairs.next(1041, 1051, "gym"), null);
  pairs.want(1051, 1041);
  await tick();
  assert.deepEqual(asked, [1041]);
  const izumi = file(1041).npcs.find((n) => n.cid === 1051);
  const atGym = [...izumi.meet.filter((t) => t.at === "gym"), ...izumi.talks.filter((t) => t.at === "gym")];
  assert.ok(atGym.length >= 2);
  const first = pairs.next(1041, 1051, "gym"), second = pairs.next(1051, 1041, "gym");
  const same = (a, b) => a.p === b.p && a.l === b.l;
  assert.ok(first.atPlace && same(first.talk, atGym[0]) && same(second.talk, atGym[1]), "in turn, either order of ids");
  // nowhere special: their school exchanges
  const away = pairs.next(1041, 1051, null);
  assert.ok(!away.atPlace && same(away.talk, izumi.talks[0]));
});

test("the player's own file is there at once", () => {
  const kaho = file(1031);
  const pairs = new PairTalks(async () => null, kaho);
  const t = pairs.next(1031, 1032, "cafeteria");
  assert.ok(t?.atPlace && t.talk.at === "cafeteria" && t.data === kaho);
});

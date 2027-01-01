// The council room's measures and its seeded random numbers (councilLayout.ts):
//   node --experimental-strip-types --test src/campus/councilLayout.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { COUNCIL_ENTRY, COUNCIL_WAY_OUT, HALLWAY_DOOR, dotnetRandom } from "./councilLayout.ts";

test("System.Random's sequence, as .NET's seeded generator gives it", () => {
  const r = dotnetRandom(0);
  assert.equal(r(), 0.7262432699679598);
  assert.equal(r(), 0.8173253595909687);
  const a = dotnetRandom(43), b = dotnetRandom(43);
  for (let i = 0; i < 1000; i++) {
    const x = a();
    assert.equal(x, b(), "the same seed, the same leaves");
    assert.ok(x >= 0 && x < 1);
  }
});

test("the council room's doors: the entry inside and out of the way back's zone, the hallway's door Unity's", () => {
  const [x0, z0, x1, z1] = COUNCIL_WAY_OUT.zone;
  const inZone = (x, z) => x >= x0 && x <= x1 && z >= z0 && z <= z1;
  assert.ok(!inZone(COUNCIL_ENTRY.x, COUNCIL_ENTRY.z), "she comes in out of its reach (0.87 m in, the zone 0.6 m deep)");
  assert.ok(inZone(COUNCIL_WAY_OUT.at.x + 0.3, COUNCIL_WAY_OUT.at.z + 1.0), "by a leaf's outer edge (CouncilInterior.ByDoor)");
  assert.deepEqual([HALLWAY_DOOR.at.x, HALLWAY_DOOR.at.z, HALLWAY_DOOR.out.z], [-10.915, 1.6, 0.55]);
});

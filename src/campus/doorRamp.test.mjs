// The campus doors' geometry (doorRamp.ts; seamless doors): where a door's room stands, and the floor through its doorway:
//   node --experimental-strip-types --test src/campus/doorRamp.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { RAMP_SLOPE, rampProfile, roomFrame } from "./doorRamp.ts";
import { REF_TO_WALK } from "./referenceSpace.ts";
import { OUTDOOR_PORTALS, localToSuite, makeOutdoorPortalTransform } from "./suiteLayout.ts";

test("a door's room stands where its door inside meets its door outside, facing out the same way", () => {
  for (const p of OUTDOOR_PORTALS) {
    if (p.targetScene === "school_foyer") continue; // (two doors, one room: they share the mean of their transforms, 6.5 cm apart)
    const f = roomFrame(p), at = localToSuite(f, p.indoor.at[0], p.indoor.y, p.indoor.at[1], p.indoor.out);
    const o = p.outdoor, tf = makeOutdoorPortalTransform(p);
    assert.ok(Math.hypot(at.x - (o.at[0] + REF_TO_WALK.x), at.z - (o.at[1] + REF_TO_WALK.z)) < 1e-6, `${p.id}: the doors meet`);
    assert.ok(Math.abs(at.y - (o.y + REF_TO_WALK.y)) < 1e-6, `${p.id}: on one floor`);
    // (the room's way out leads out onto the campus)
    assert.ok(Math.hypot(Math.sin(at.yaw) - tf.nO[0], Math.cos(at.yaw) - tf.nO[1]) < 1e-6, `${p.id}: its way out faces out`);
  }
});

test("the school's two front doors put its foyer in one place, each 6.5 cm off its own door", () => {
  const [a, b] = OUTDOOR_PORTALS.filter((p) => p.targetScene === "school_foyer").map(roomFrame);
  assert.deepEqual(a, b);
});

test("a door on the ground before it: its sill only", () => {
  const h = Array.from({ length: 81 }, () => 0);
  assert.deepEqual(rampProfile(h, 0, 0.05, 0.35), { flat: 0.35, end: 0.35, drop: 0 });
});

test("the school's front doors: a porch at the door's height, four treads down, the courtyard 0.56 m under", () => {
  // (as measured 2026-12-31 out along O1a's middle: no porch floor till its top tread at 1.88 m, treads every 0.25 m)
  const y = -0.67, h = Array.from({ length: 81 }, (_, i) => {
    const n = i * 0.05;
    const tread = [[1.85, 1.95, -0.67], [2.1, 2.2, -0.81], [2.35, 2.45, -0.95], [2.6, 2.7, -1.1]].find(([a, b]) => n >= a - 1e-9 && n <= b + 1e-9);
    return tread ? tread[2] : -1.23;
  });
  const r = rampProfile(h, y, 0.05, 0.35);
  assert.ok(Math.abs(r.drop - 0.56) < 1e-9, "down to the courtyard");
  assert.ok(Math.abs(r.flat - 2.0) < 1e-9, "flat out past the top tread");
  assert.ok(r.end >= 2.75 - 1e-9, "the ramp past the last tread");
  assert.ok(r.end - r.flat >= 0.56 / RAMP_SLOPE - 1e-9, "no steeper than 35°");
});

test("the music hall's door over bare ground 0.83 m down: a ramp from the sill, at 35°", () => {
  const h = Array.from({ length: 81 }, () => -0.83);
  const r = rampProfile(h, 0, 0.05, 0.35);
  assert.equal(r.flat, 0.35);
  assert.ok(Math.abs(r.end - (0.35 + 0.83 / RAMP_SLOPE)) < 1e-9);
});

test("a narrow threshold at the door's height doesn't make a door one on the ground (the school's)", () => {
  const h = Array.from({ length: 81 }, (_, i) => (i <= 2 ? -0.67 : i * 0.05 >= 1.85 && i * 0.05 <= 1.95 ? -0.67 : -1.23));
  const r = rampProfile(h, -0.67, 0.05, 0.35);
  assert.ok(r.drop > 0.5 && r.flat >= 1.9, "its porch and ramp");
});

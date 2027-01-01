// The campus walk's school-day clock and schedule (schedule.ts, the Unity walk's CampusSchedule):
//   node --experimental-strip-types --test src/campus/schedule.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CampusSchedule, DAY_S, DAY_SLOTS, SLOT_S, slotOf } from "./schedule.ts";

const npcs = JSON.parse(readFileSync(new URL("../../public/data/campus/npcs.json", import.meta.url), "utf8")).npcs;
const BUDS = [1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052];

test("the clock: four 16-minute slots, shown times, pins and pauses", () => {
  const s = new CampusSchedule();
  assert.equal(DAY_S, 3840);
  assert.equal(s.slot, "Morning");
  assert.equal(s.displayTime, "08:00");
  s.advance(SLOT_S / 2);
  assert.equal(s.displayTime, "08:30");
  s.advance(SLOT_S / 2);
  assert.equal(s.slot, "Lunch");
  assert.equal(s.displayTime, "12:00");
  s.advance(SLOT_S * 1.5);
  assert.equal(s.label, "After school");
  assert.equal(s.displayTime, "17:00"); // half of 15:30-18:30
  s.paused = true;
  s.advance(100);
  assert.equal(s.displayTime, "17:00");
  s.paused = false;
  s.setPinned("Night");
  assert.equal(s.displayTime, "19:30");
  s.advance(SLOT_S * 3);
  assert.equal(s.slot, "Night");
  s.setPinned(null);
  s.advance(SLOT_S);
  assert.equal(s.slot, "Morning"); // round the day
  assert.equal(slotOf(-0.1), "Night");
});

test("each slot pairs all eight, facing each other", () => {
  const s = new CampusSchedule();
  for (const slot of DAY_SLOTS) {
    const seen = new Set();
    for (const cid of BUDS) {
      const partner = s.partnerOf(cid, slot);
      assert.ok(BUDS.includes(partner) && partner !== cid, `${slot} ${cid}`);
      assert.equal(s.partnerOf(partner, slot), cid);
      const mine = s.targetFor(cid, slot), hers = s.targetFor(partner, slot);
      assert.equal(mine.place, hers.place);
      // she faces her partner (yaw 0 = +z)
      const r = (mine.yaw * Math.PI) / 180;
      const d = Math.hypot(hers.x - mine.x, hers.z - mine.z);
      assert.ok(Math.abs(mine.x + Math.sin(r) * d - hers.x) < 1e-6 && Math.abs(mine.z + Math.cos(r) * d - hers.z) < 1e-6, `${slot} ${cid}`);
      seen.add(cid);
    }
    assert.equal(seen.size, 8);
  }
});

test("mirrored from the Unity walk's space into npcs.json's", () => {
  const s = new CampusSchedule();
  // Kaho's Morning spot is the gate's west point, npcs.json's gate spot for her (6, −1.2, 46); Ginko's the east (−6, −1.2, 42)
  const at = (cid) => npcs.find((n) => n.cid === cid).at;
  const kaho = s.targetFor(1031, "Morning"), ginko = s.targetFor(1041, "Morning");
  assert.deepEqual([kaho.x, kaho.y, kaho.z], at(1031));
  assert.deepEqual([ginko.x, ginko.y, ginko.z], at(1041));
  // Sayaka 2.2 m east of Kaho in Unity's space: 2.2 m towards −x here
  const sayaka = s.targetFor(1032, "Morning");
  assert.ok(Math.abs(sayaka.x - (kaho.x - 2.2)) < 1e-9 && Math.abs(sayaka.z - (kaho.z - 1)) < 1e-9);
  // the courtyard's spots
  assert.deepEqual(npcs.find((n) => n.cid === 1032).at, [-37, -4.49, 25]);
  assert.equal(s.placeAt(-37, 25), "courtyard");
  assert.equal(s.placeAt(112, 20), "hall2");
  assert.equal(s.placeAt(-90, 10), "gym");
  assert.equal(s.placeAt(0, 200), null);
});

test("the debug mode's clock rate runs the day that many times faster", () => {
  const s = new CampusSchedule();
  s.rate = 60;
  s.advance(SLOT_S / 60);
  assert.equal(s.slot, "Lunch");
});

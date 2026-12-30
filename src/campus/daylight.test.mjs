// The campus by day and through the year (port plan item 29: schoolDay.ts, season.ts, daylightLook.ts, daylight.ts):
//   node --experimental-strip-types --test src/campus/daylight.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SchoolDay, slotOf, SLOT_SECONDS, DAY_SECONDS } from "./schoolDay.ts";
import { dressingOf } from "./season.ts";
import {
  LIGHTS, RECOLOR, dayColour, linearToGamma, moodOf, percentile90, recolorOf, relit, shade, sunLight,
} from "./daylightLook.ts";

const near = (a, b, eps = 1e-4) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test("the clock: four 960 s slots from Morning, its chip, pinned and paused", () => {
  const d = new SchoolDay();
  assert.equal(d.slot, "Morning");
  assert.equal(d.chipText, "Morning  08:00");
  d.advance(SLOT_SECONDS / 2);
  assert.equal(d.chipText, "Morning  08:30");
  d.advance(SLOT_SECONDS / 2);
  assert.equal(d.slot, "Lunch");
  d.advance(SLOT_SECONDS * 1.5);
  assert.equal(d.chipText, "After school  17:00");
  d.advance(SLOT_SECONDS);
  assert.equal(d.slot, "Night");
  d.advance(DAY_SECONDS - 2 * SLOT_SECONDS);
  assert.equal(d.slot, "Lunch"); // (round the day)
  d.paused = true;
  d.advance(SLOT_SECONDS);
  assert.equal(d.chipText, "Lunch  12:30 · Paused");
  assert.equal(slotOf(-0.1), "Night");
});

test("pinned to a slot from its start, still while pinned, running on from there once let go", () => {
  const d = new SchoolDay();
  assert.equal(d.dayMinutes, 64);
  d.setPinned("AfterSchool");
  assert.equal(d.chipText, "After school  15:30 · Pinned");
  assert.equal(d.label, "After school");
  d.advance(SLOT_SECONDS * 2);
  assert.equal(d.slot, "AfterSchool");
  d.setPinned(null);
  d.advance(SLOT_SECONDS / 2);
  assert.equal(d.chipText, "After school  17:00");
  d.setPaused(true);
  d.advance(SLOT_SECONDS);
  assert.equal(d.displayTime, "17:00");
});

test("the hour's mood and the month's dressing", () => {
  assert.deepEqual(["Morning", "Lunch", "AfterSchool", "Night"].map(moodOf), ["Morning", "Day", "Dusk", "Night"]);
  assert.deepEqual(["Spring", "EarlySummer", "Halloween", "WinterDec", "WinterFeb", "SpringMar"].map(dressingOf),
    ["Spring", "Green", "Green", "Winter", "Winter", "Spring"]);
});

test("the hour's tint and brightness against noon's brightest channel (CampusDaylight.Shade)", () => {
  // noon's light all round: sun + 0.6 sky + 0.2 ground, its green 1.1130 the brightest
  const noon = shade(LIGHTS.Day);
  near(noon.tint[1], 1);
  near(noon.tint[0], 1.105 / 1.11300);
  near(noon.bright, 1);
  const dusk = shade(LIGHTS.Dusk);
  near(dusk.tint[0], (1.1 + 0.356 * 0.6 + 0.242 * 0.2) / 1.113);
  near(dusk.bright, 0.96);
  // (蓮を散歩's x is stage 38's -x)
  near(LIGHTS.Morning.toSun[0], -0.94 / Math.hypot(0.94, 0.5, -0.27));
});

test("the members' sun: its gamma colour, shining from the sun", () => {
  near(linearToGamma(0.5), 0.735357, 1e-5);
  near(linearToGamma(1.1), Math.pow(1.1, 1 / 2.2)); // (Unity's pow form from 1)
  const s = sunLight(LIGHTS.Day);
  near(s.color[0], linearToGamma(0.86));
  // a light along -toSun: Unity's forward (sin y cos x, -sin x, cos y cos x)
  const [x, y] = s.lightEulerUnity.map((d) => (d * Math.PI) / 180);
  const f = [Math.sin(y) * Math.cos(x), -Math.sin(x), Math.cos(y) * Math.cos(x)];
  LIGHTS.Day.toSun.forEach((v, i) => near(f[i], -v));
});

test("the day's colours: the far blue taken off, the outfield by its names (CampusDaylight.DayColour)", () => {
  assert.deepEqual(dayColour("05_syokudo", "Sc_bg038_gakuen_tyuukei_02", [0.38, 0.41, 0.56, 1]), [0.8, 0.8, 0.8, 1]);
  assert.deepEqual(dayColour("Ground_outfield_base", "Sc_bg038_gakuen_ground_outfield", [0.3, 0.3, 0.4, 1]), [0.62, 0.78, 0.42, 1]);
  assert.deepEqual(dayColour("Ground_outfield_track_lane", "Sc_bg038_gakuen_ground_outfield", [0, 0, 0, 1]), [0.86, 0.52, 0.42, 1]);
  assert.deepEqual(dayColour("Ground_outfield_road", "Sc_bg038_gakuen_ground_outfield", [0, 0, 0, 1]), [0.74, 0.74, 0.74, 1]);
  assert.deepEqual(dayColour("kousya_tile", "Sc_bg038_gakuen_kousya", [0.8, 0.8, 0.8, 1]), [0.8, 0.8, 0.8, 1]);
});

test("which textures recolour in which look (CampusDaylight.Relight)", () => {
  assert.equal(recolorOf("Sc_bg038_gakuen_prop", "Day", "Winter"), RECOLOR.winterLeaves);
  assert.equal(recolorOf("Sc_bg038_gakuen_prop", "Night", "Green"), RECOLOR.leaves);
  assert.equal(recolorOf("Sc_bg038_gakuen_ground_main", "Day", "Winter"), RECOLOR.none);
  assert.equal(recolorOf("Sc_bg038_gakuen_ground_main", "Night", "Spring"), RECOLOR.lawns);
  assert.equal(recolorOf("Sc_bg038_gakuen_enkei", "Night", "Green"), RECOLOR.none);
  assert.equal(recolorOf("Sc_bg038_gakuen_enkei", "Dusk", "Winter"), RECOLOR.hills);
  assert.equal(recolorOf("Sc_bg038_gakuen_ground_outfield", "Morning", "Winter"), RECOLOR.outfield);
  // at night outside winter only the trees and lawns change
  assert.ok(relit("Sc_bg038_gakuen_prop", "Night", "Green"));
  assert.ok(!relit("Sc_bg038_gakuen_kousya", "Night", "Green"));
  assert.ok(relit("Sc_bg038_gakuen_kousya", "Day", "Winter"));
});

test("a baked map's 90th percentile: texels in use, at least 0.05 (CampusDaylight.Evened)", () => {
  const px = (lums) => Uint8Array.from(lums.flatMap((l) => [l, l, l, 255]));
  // 100 texels 10..109 and 50 black ones (not in use): the 90th is the 90th of the 100
  assert.equal(percentile90(px([...Array(100).keys()].map((i) => i + 10).concat(Array(50).fill(0)))), 99 / 255);
  assert.equal(percentile90(px([4, 4, 4, 4])), 0.05);
  assert.equal(percentile90(px([0, 1, 2])), 1);
});

test("the lightbake shader still has the lines daylight.ts adds to", () => {
  const src = readFileSync(new URL("../live/stageLighting.ts", import.meta.url), "utf8");
  for (const line of ["vec4 base = texture2D(uBase, vUv0 * uRepeat.xy + uRepeat.zw);", "vec3 dlm = texture2D(uDlm, vUv1).rgb;"]) {
    assert.ok(src.includes(line), line);
  }
});

test("spring's crowns: seven sprays, one standing, one hanging, five leaning 80° out round it (CampusDaylight.Plant)", async () => {
  const { CHERRY_TREES, crown, petalSystem, seeded } = await import("./blossomLook.ts");
  const THREE = await import("three");
  assert.equal(CHERRY_TREES.length, 29);
  const c = crown(seeded(38));
  assert.deepEqual(c.map((s) => s.spray), [0, 1, 0, 1, 0, 1, 0]);
  assert.deepEqual(c.map((s) => s.scale), [1.7, 1.7, 1.9, 1.9, 1.9, 1.9, 1.9]);
  const up = (q) => new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  near(up(c[0].rotation).y, 1);
  near(up(c[1].rotation).y, -1);
  for (const s of c.slice(2)) near(up(s.rotation).y, Math.cos((80 * Math.PI) / 180));
  // the same turns every visit
  assert.deepEqual(crown(seeded(38)).map((s) => s.rotation.toArray()), c.map((s) => s.rotation.toArray()));

  const stage04 = {
    path: "pt_sakura_hanabira/Particle hanabira", life: { s: 3, k: 7, kmin: 12 }, size: { s: 3, k: 0.125, kmin: 0.07 },
    uv: { tilesX: 2, tilesY: 2 }, force: {}, velocity: {}, limit: {}, sim: 0, max: 200,
    shape: { type: 5, angle: 25, radius: 1, thickness: 1, arc: 360, length: 5, pos: [0, 0, 0], rot: [0, 0, 0], scale: [16.4, 20.9, 1] },
  };
  const p = petalSystem(stage04, [7, 3, 6], 2);
  assert.equal(p.path, "campus petals/2");
  assert.deepEqual(p.pos, [7, 3, 6]);
  assert.equal(p.shape.type, 0);
  assert.equal(p.shape.radius, 2.2);
  assert.equal(p.max, 60);
  assert.equal(p.sim, 1);
  assert.deepEqual(p.life, stage04.life); // (stage 04's own)
  assert.deepEqual(p.uv, stage04.uv);
  assert.ok(!("force" in p) && !("velocity" in p) && !("limit" in p));
});

// The reference's layout and the walk's place table (port plan item 19, suiteLayout.ts, places.ts):
//   node --experimental-strip-types --test src/campus/places.test.mjs
// With the private backup of the reference (~/.cache/hasu-campus/site-mirror-backup), also against its rooms' manifest.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import {
  DOOR_SPECS, OUTDOOR_PORTALS, SCENE_VARIANTS, SUITES, localToSuite, makeOutdoorPortalTransform, makeOutdoorRoomTransform,
  roomDoors, solveSuite, suiteToLocal, wrapAngle,
} from "./suiteLayout.ts";
import { CAMPUS, PLACES, hallStage, isPlace, keptOff, placeOf, sceneOf } from "./places.ts";

const MANIFEST = `${homedir()}/.cache/hasu-campus/site-mirror-backup/site/preview/transitions/scene/interiors/manifest.json`;
const manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : null;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);

test("every suite closes: each door's two sides meet, face each other and match in width and floor", () => {
  for (const id of Object.keys(SUITES)) {
    const s = solveSuite(id, manifest);
    assert.deepEqual(s.warnings, [], id);
    for (const slot of Object.keys(SUITES[id].members)) assert.ok(s.placed[slot], `${id}: ${slot}`);
  }
  // the corridor's doors where its manifest has them, or the layout's defaults
  assert.equal(solveSuite("dorm2f").doors.length, 9);
});

test("suite space and a room's own space are each other's inverse", () => {
  const f = { x: 3, y: 1, z: -2, yaw: 2.4 };
  const p = localToSuite(f, 1.5, 0.2, -4, 0.3), q = suiteToLocal(f, p.x, p.y, p.z, p.yaw);
  near(q.x, 1.5); near(q.y, 0.2); near(q.z, -4); near(q.yaw, 0.3);
  near(wrapAngle(Math.PI * 3), Math.PI);
  near(wrapAngle(-Math.PI), Math.PI);
});

test("an outdoor door puts its doorway on the room's and back", () => {
  for (const p of OUTDOOR_PORTALS) {
    const t = makeOutdoorPortalTransform(p);
    const [x, y, z] = t.toIn(p.outdoor.at[0], p.outdoor.y, p.outdoor.at[1]);
    near(x, p.indoor.at[0]); near(y, p.indoor.y); near(z, p.indoor.at[1]);
    const back = t.toOut(...t.toIn(10, 2, -5));
    near(back[0], 10, 1e-9); near(back[1], 2, 1e-9); near(back[2], -5, 1e-9);
    // a step from the doorway along inYaw, out onto the campus, is beyond the room's door too (both sides' outO, outI > 0)
    const out = [p.outdoor.at[0] + 0.5 * Math.sin(p.outdoor.inYaw), p.outdoor.at[1] + 0.5 * Math.cos(p.outdoor.inYaw)];
    const [ix, , iz] = t.toIn(out[0], 0, out[1]);
    near(t.outO(...out), 0.5); near(t.outI(ix, iz), 0.5);
  }
});

test("the school foyer's two doors share one transform (their mean)", () => {
  const [a, b] = ["O1a", "O1b"].map((id) => makeOutdoorRoomTransform(OUTDOOR_PORTALS.find((p) => p.id === id)));
  const pa = a.toIn(0, 0, -20), pb = b.toIn(0, 0, -20);
  for (let k = 0; k < 3; k++) near(pa[k], pb[k], 1e-9);
  const own = makeOutdoorPortalTransform(OUTDOOR_PORTALS[0]).toIn(0, 0, -20);
  near(Math.hypot(own[0] - pa[0], own[2] - pa[2]), 0.065, 1e-9); // (each 6.5 cm off the mean, one each way)
});

test("each room's ways out", () => {
  const ids = (scene) => [...roomDoors(scene, manifest).keys()].sort();
  assert.deepEqual(ids("school_foyer"), ["M1", "O1a", "O1b"]);
  assert.deepEqual(ids("classroom_sunset"), ["M2b", "M2f"]); // (a light version has its room's doors)
  assert.deepEqual(ids("dorm_stair"), ["L14", "L14_stair"]);
  assert.deepEqual(ids("dorm_room_kaho"), ["door23"]);
  assert.deepEqual(ids("music_hall_2_bgp"), ["O3_5"]);
  assert.deepEqual(ids("hallway_2f"), ["L11", "L12", "P1"]);
  // every door but the open stairways is measured
  for (const s of Object.keys(SUITES)) for (const d of solveSuite(s).doors) if (!d.passage) assert.ok(DOOR_SPECS[d.id], d.id);
  for (const p of OUTDOOR_PORTALS) assert.ok(DOOR_SPECS[p.id], p.id);
});

test("the place table: one place per room, every door's room in it, ids unique", () => {
  assert.equal(new Set(PLACES.map((p) => p.id)).size, PLACES.length);
  for (const scene of SCENE_VARIANTS.keys()) assert.equal(placeOf(scene)?.kind, "room", scene);
  for (const p of OUTDOOR_PORTALS) assert.ok(isPlace(p.targetScene), p.targetScene);
  for (const p of PLACES) if (p.parent) assert.ok(isPlace(p.parent), `${p.id}'s parent ${p.parent}`);
  assert.equal(placeOf("lounge_night").id, "lounge_day");
  assert.equal(placeOf(CAMPUS).kind, "campus");
  assert.equal(placeOf("nowhere"), null);
  // the members' rooms: the reference's nine and the game's two
  assert.deepEqual(PLACES.filter((p) => p.owner).map((p) => p.owner).sort(), [1021, 1022, 1023, 1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052]);
  // (D1: the game's sets that duplicate a reference room aren't places)
  for (const gone of ["ppadv161_classroom", "ppadv101_clubroom", "ppadv131_lessonroom", "ppadv171_lounge", "ppadv180_lounge_night", "ppadv169_rooftop_night", "03", "07"]) {
    assert.ok(!isPlace(gone), gone);
  }
});

test("the table's rooms are the manifest's, by its names", { skip: !manifest && "no backup of the reference here" }, () => {
  for (const s of manifest.scenes) {
    const p = placeOf(s.id);
    assert.ok(p, s.id);
    assert.equal(`${p.ja} ${p.en}`, s.name, s.id);
  }
  // the corridor's door positions are the layout's defaults
  const corridor = manifest.scenes.find((s) => s.id === "dorm_corridor_day");
  for (const q of corridor.portals.filter((q) => q.id.startsWith("door"))) {
    const d = solveSuite("dorm2f").doors.find((d) => d.id === q.id);
    near(d.a.at[1], q.pos[2], 1e-3);
  }
});

test("Kozue's and Megumi's rooms are their story sets' most complete versions, behind the dorm corridor (hasu-campus #206)", () => {
  assert.deepEqual(["11", "12"].map((id) => [placeOf(id).kind, placeOf(id).set, placeOf(id).stage]), [
    ["storySet", "ppadv221_kozueroom", undefined],
    ["storySet", "ppadv241_megumiroom", undefined],
  ]);
  assert.deepEqual([placeOf("11").owner, placeOf("12").owner], [1021, 1023]);
  assert.deepEqual([placeOf("11").parent, placeOf("11").reach], ["dorm_corridor_day", "door"]);
  assert.deepEqual([placeOf("11").wardrobe.named, placeOf("12").wardrobe.named], [["wood_shelf"], ["cloth_stand"]]);
  assert.deepEqual([placeOf("11").ownSpace, placeOf("12").ownSpace, placeOf("ppadv141_hall").ownSpace], [true, true, undefined]);
  assert.ok(!PLACES.some((p) => p.kind === "stage" && p.owner), "no member's room is a With×MEETS stream set any more");
});

test("the library venue keeps her off the stairs behind its stands (hasu-campus #201), not off its arena", () => {
  const box = placeOf("23").keepOut;
  for (const [x, z] of [[2.5, 29.8], [3, 30.3], [1, 29.8], [1.2, 34]]) assert.ok(keptOff(box, x, z), `off (${x}, ${z}): the stairs and the corner they climb to`);
  for (const [x, z] of [[0, 12.3], [2.5, 28.3], [-2, 29.8], [6, 29.3]]) assert.ok(!keptOff(box, x, z), `on (${x}, ${z}): where she arrives, the floor before and beside them`);
  assert.deepEqual(PLACES.filter((p) => p.keepOut).map((p) => p.id), ["23"], "only there");
});

test("versions: the 2nd hall under Bloom Garden Party, the halls' concert stages by month", () => {
  assert.equal(sceneOf(placeOf("music_hall_2")), "music_hall_2_bgp");
  assert.equal(sceneOf(placeOf("music_hall_2"), false), "music_hall_2");
  assert.equal(sceneOf(placeOf("lounge_day")), "lounge_day");
  assert.equal(sceneOf(placeOf("11")), null);
  assert.equal(placeOf("11").en, "Kozue's room"); // (the Unity walk's ids for the game's With×MEETS rooms, kept)
  const months = ["spring", "earlySummer", "autumn", "halloween", "winterDec", "winterFeb", "springMar"];
  assert.deepEqual(months.map((m) => hallStage("music_hall", m)), ["01", "01", "18", "19", "22", "25", "01"]);
  assert.deepEqual(months.map((m) => hallStage("music_hall_2", m, false)), ["33", "35", "37", "37", "26", "26", "26"]);
  assert.deepEqual(new Set(months.map((m) => hallStage("music_hall_2", m, true))), new Set(["39"]));
});

test("every member's room has her wardrobe; the named ones' meshes are in the reference's rooms", () => {
  for (const p of PLACES.filter((p) => p.owner)) assert.ok(p.wardrobe, `${p.id}'s wardrobe`);
  if (!manifest) return;
  const dir = MANIFEST.replace(/manifest\.json$/, "");
  for (const p of PLACES.filter((p) => p.kind === "room" && p.wardrobe && "named" in p.wardrobe)) {
    const b = readFileSync(`${dir}${manifest.scenes.find((s) => s.id === p.id).file}`);
    const json = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString());
    for (const n of p.wardrobe.named) assert.ok(json.nodes.some((x) => x.name === n), `${p.id}: ${n}`);
  }
});

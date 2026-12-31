// M8 PR 3: the way to a quest step's place over the walk's doors (route.ts), against the reference's rooms manifest in
// the private backup where it's here:
//   node --test src/campus/quests/route.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { CAMPUS, placeOf } from "../places.ts";
import { campusDoors, roomDoorsIn } from "../doors.ts";
import { BG_TO_PLACE, SET_TO_PLACE } from "./model.ts";
import { SPOT_REACH, doorPath, questTarget, waypointFor } from "./route.ts";
import { CampusSchedule } from "../schedule.ts";
import { SPOT_NAMES, stepObjectiveText, stepPlaceLabel, stepPlaceSubLabel } from "./questUi.ts";

const MANIFEST = `${homedir()}/.cache/hasu-campus/site-mirror-backup/site/preview/transitions/scene/interiors/manifest.json`;
const m = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : null;
const skip = !m && "no backup of the reference here";

const schedule = new CampusSchedule();
const spotAt = (spot) => schedule.pointOf(spot);
const step = (more) => ({ index: 0, startTurn: 0, endTurn: 0, turnCount: 1, startLine: 1, endLine: 1, cast: [], costumeIds: [], costumesByCharacter: {}, ...more });

test("a 3D step's target; none for a 2D step", () => {
  assert.equal(questTarget(null), null);
  assert.equal(questTarget(step({ mode: "2d", placeId: null, placeReach: null })), null);
  assert.deepEqual(questTarget(step({ mode: "3d", placeId: "clubroom_default", placeReach: "door" })), { placeId: "clubroom_default", reach: "door" });
  assert.deepEqual(
    questTarget(step({ mode: "3d", placeId: CAMPUS, placeReach: "door", campusSpot: "gate" })),
    { placeId: CAMPUS, reach: "door", campusSpot: "gate" },
  );
});

test("in the step's place she's there; on the campus only near its spot", () => {
  const room = { placeId: "lessonroom", reach: "door" };
  assert.deepEqual(waypointFor(room, { place: "lessonroom", doors: [], x: 0, y: 0, z: 0, spotAt }, null), { kind: "here" });
  const gate = { placeId: CAMPUS, reach: "door", campusSpot: "gate" };
  const [gx, gy, gz] = spotAt("gate");
  assert.deepEqual(waypointFor(gate, { place: CAMPUS, doors: [], x: gx + SPOT_REACH - 0.1, y: gy, z: gz, spotAt }, null), { kind: "here" });
  assert.deepEqual(waypointFor(gate, { place: CAMPUS, doors: [], x: gx, y: gy, z: gz + 30, spotAt }, null), { kind: "spot", at: { x: gx, y: gy, z: gz } });
});

test("a Places-list place, or no manifest yet: the list goes", () => {
  const hall = { placeId: "ppadv141_hall", reach: "list" };
  assert.deepEqual(waypointFor(hall, { place: CAMPUS, doors: [], x: 0, y: 0, z: 0, spotAt }, m), { kind: "list" });
  assert.deepEqual(waypointFor({ placeId: "lessonroom", reach: "door" }, { place: CAMPUS, doors: [], x: 0, y: 0, z: 0, spotAt }, null), { kind: "list" });
});

test("every door place Chapter 1's steps map to is reached from the campus through doors, and back", { skip }, () => {
  const targets = new Set([...Object.values(SET_TO_PLACE), ...Object.values(BG_TO_PLACE)].map((t) => t.placeId));
  for (const id of targets) {
    if (placeOf(id).reach !== "door") continue;
    const there = doorPath(m, CAMPUS, id);
    assert.ok(there, `campus → ${id}`);
    assert.equal(there[0], CAMPUS);
    assert.equal(there.at(-1), id);
    assert.ok(doorPath(m, id, CAMPUS), `${id} → campus`);
  }
});

test("the way to the club room: in through the club building's door, then its stairs", { skip }, () => {
  const path = doorPath(m, CAMPUS, "clubroom_default");
  assert.equal(path[0], CAMPUS);
  assert.equal(path[1], "club_1f");
  assert.equal(path.at(-1), "clubroom_default");
  // (a light version names its room)
  assert.deepEqual(doorPath(m, "clubroom_default", "clubroom_default"), ["clubroom_default"]);
});

test("Kaho's room from the club room: out, across the campus, up the dorm", { skip }, () => {
  const path = doorPath(m, "clubroom_default", "dorm_room_kaho");
  assert.ok(path.includes(CAMPUS));
  assert.ok(path.includes("dorm_corridor_day"));
  assert.equal(path.at(-1), "dorm_room_kaho");
});

test("on the campus the marker stands at the nearest door on the way", { skip }, () => {
  const doors = campusDoors(m);
  const target = { placeId: "classroom_day", reach: "door" };
  const path = doorPath(m, CAMPUS, "classroom_day");
  const into = doors.filter((d) => (placeOf(d.to)?.id ?? d.to) === path[1]);
  assert.ok(into.length >= 1);
  for (const d of into) {
    const w = waypointFor(target, { place: CAMPUS, doors, x: d.at.x + 0.5, y: d.at.y, z: d.at.z, spotAt }, m);
    assert.equal(w.kind, "door");
    assert.equal(w.door.id, d.id);
    assert.equal(w.more, path.length - 2);
  }
});

test("in a room on the way, its door to the next place", { skip }, () => {
  const doors = roomDoorsIn(m, "school_foyer");
  const w = waypointFor({ placeId: "classroom_day", reach: "door" }, { place: "school_foyer", doors, x: 0, y: 0, z: 0, spotAt }, m);
  assert.equal(w.kind, "door");
  assert.equal(w.door.to, doorPath(m, "school_foyer", "classroom_day")[1]);
  // back to a campus spot: out of the foyer
  const out = waypointFor({ placeId: CAMPUS, reach: "door", campusSpot: "gate" }, { place: "school_foyer", doors, x: 0, y: 0, z: 0, spotAt }, m);
  assert.equal(out.kind, "door");
  assert.equal(out.door.to, CAMPUS);
});

test("from a Places-list place no door leads out of: the list", { skip }, () => {
  assert.deepEqual(waypointFor({ placeId: "clubroom_default", reach: "door" }, { place: "ppadv111_bath", doors: [], x: 0, y: 0, z: 0, spotAt }, m), { kind: "list" });
});

test("campus steps are named by their spot, as the campus data's zones; the place alone once she's there", () => {
  const zones = JSON.parse(readFileSync(new URL("../../../public/data/campus/npcs.json", import.meta.url), "utf8")).zones;
  for (const z of zones) assert.deepEqual(SPOT_NAMES[z.id], { ja: z.ja, en: z.en }, z.id);
  const gate = step({ mode: "3d", placeId: CAMPUS, placeReach: "door", campusSpot: "gate" });
  assert.equal(stepPlaceLabel(gate), "Main gate");
  assert.equal(stepPlaceSubLabel(gate), "正門前");
  assert.equal(stepObjectiveText(gate), "Go to Main gate");
  assert.equal(stepObjectiveText(gate, true), "Main gate");
  const hall = step({ mode: "3d", placeId: "ppadv141_hall", placeReach: "list" });
  assert.equal(stepObjectiveText(hall), "Go to Hall (Places)");
  assert.equal(stepObjectiveText(hall, true), "Hall");
});

test("a campus spot's point is the school day's: the cafeteria's front once found", () => {
  const s = new CampusSchedule();
  assert.deepEqual(s.pointOf("gate"), schedule.pointOf("gate"));
  s.cafeteria = [10, -4, 20];
  const w = waypointFor({ placeId: CAMPUS, reach: "door", campusSpot: "cafeteria" }, { place: CAMPUS, doors: [], x: 50, y: 0, z: 50, spotAt: (p) => s.pointOf(p) }, null);
  assert.deepEqual(w, { kind: "spot", at: { x: 10, y: -4, z: 20 } });
  assert.equal(s.placeAt(10, 20), "cafeteria");
});

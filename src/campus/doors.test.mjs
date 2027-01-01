// The walk's teleport doors (port plan item 21, doors.ts), against the reference's rooms manifest in the private backup:
//   node --experimental-strip-types --test src/campus/doors.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { GAME_ROOM_DOORS, campusDoors, councilDoors, doorAt, doorPrompt, english, roomDoorsIn, roomEntry } from "./doors.ts";
import { CAMPUS, isPlace, placeOf } from "./places.ts";

const MANIFEST = `${homedir()}/.cache/hasu-campus/site-mirror-backup/site/preview/transitions/scene/interiors/manifest.json`;
const m = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : null;
const skip = !m && "no backup of the reference here";
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const inside = (scene, p) => {
  const { min, max } = m.scenes.find((s) => s.id === scene).bounds;
  return p.x >= min[0] && p.x <= max[0] && p.z >= min[2] && p.z <= max[2];
};

test("the campus's seven doors, each into its room just inside, facing in", { skip }, () => {
  const doors = campusDoors(m);
  assert.deepEqual(doors.map((d) => d.id), ["O1a", "O1b", "O2a", "O3_5", "O6", "O7", "O8"]);
  const o1a = doors[0];
  assert.equal(o1a.to, "school_foyer");
  assert.equal(doorPrompt(o1a), "Enter School Foyer");
  // the foyer's door at z 5 leads out (+z): 1.1 m in (the Unity walk's room entry), facing −z
  near(o1a.arrive.x, -1.525); near(o1a.arrive.z, 3.9); near(Math.cos(o1a.arrive.yaw), -1);
  for (const d of doors) assert.ok(inside(d.to, d.arrive), `${d.id} arrives inside ${d.to}`);
});

test("every room's doors lead to places, arriving inside them", { skip }, () => {
  for (const s of m.scenes) {
    for (const d of roomDoorsIn(m, s.id)) {
      assert.ok(d.to === CAMPUS || isPlace(d.to), `${s.id} ${d.id} → ${d.to}`);
      // (a game room, Kozue's or Megumi's, and the council room aren't in the manifest: their doors are tested below)
      if (d.to !== CAMPUS && d.to !== "council" && !GAME_ROOM_DOORS.some((g) => g.place === d.to)) assert.ok(inside(d.to, d.arrive), `${s.id} ${d.id} arrives inside ${d.to}`);
    }
  }
  const foyer = roomDoorsIn(m, "school_foyer");
  assert.deepEqual(foyer.map((d) => [d.id, d.to]), [["M1", "school_lobby"], ["O1a", CAMPUS], ["O1b", CAMPUS]]);
  // out by O1a: 1.2 m out from the door on the campus (the reference's z −16.98, the walk's −10.68), facing out (+z)
  const out = foyer[1];
  assert.equal(doorPrompt(out), "Back to the campus");
  near(out.arrive.z, -16.98 + 6.3 + 1.2); near(out.arrive.y, 0.61 - 1.28); near(Math.cos(out.arrive.yaw), 1);
  // the stairs up from the dorm's ground floor: to its corridor, by its own eye height (the floor found on arrival)
  const stair = roomDoorsIn(m, "dorm_stair").find((d) => d.id === "L14_stair");
  assert.equal(stair.to, "dorm_corridor_day");
  near(stair.arrive.y, 0, 0.1);
});

test("a room reached without a door: just inside its door facing in; corridors and halls at their spawn (#1024)", { skip }, () => {
  // the club room: the 2F hallway door's arrival (x 1.81, 1.2 m in from the door at 3.01), facing in (−x), not the
  // spawn's view across the room towards its glass cabinet
  const club = roomEntry(m, "clubroom_default");
  near(club.x, 1.81, 0.01); near(club.z, 4.59, 0.01); near(Math.sin(club.yaw), -1);
  assert.deepEqual(roomEntry(m, "clubroom_daylight"), club);
  // a member's room: her corridor door's, facing in (+x)
  const kaho = roomEntry(m, "dorm_room_kaho");
  near(kaho.x, -2.37, 0.01); near(Math.sin(kaho.yaw), 1);
  // a classroom's two doors, both off its corridor: the one nearer its spawn (the front)
  near(roomEntry(m, "classroom_day").x, -5.5, 0.01);
  for (const s of ["hallway_2f", "dorm_corridor_day", "school_foyer", "lounge_day", "club_1f"]) assert.equal(roomEntry(m, s), null, s);
});

test("the door she's at: the nearest within its radius, and within 1.5 m up or down", { skip }, () => {
  const doors = roomDoorsIn(m, "school_foyer");
  assert.equal(doorAt(doors, -1.4, 0, 4.4).id, "O1a");
  assert.equal(doorAt(doors, 1.4, 0, 4.4).id, "O1b");
  assert.equal(doorAt(doors, 0, 0, 0), null);
  assert.equal(doorAt(doors, -1.4, 2, 4.4), null);
});

// (these run anywhere: a manifest of two made-up entries in the reference's shape)
test("a label's English: after its first space", () => {
  assert.equal(english("部室棟1Fロビー Club Building 1F Lobby"), "Club Building 1F Lobby");
  assert.equal(english("校舎2階廊下 2F hallway"), "2F hallway");
  assert.equal(english("第2音楽堂 2nd Music Hall"), "2nd Music Hall");
  assert.equal(english("昇降口"), "昇降口");
});

test("doors from a manifest: room to room at its arrive pose, out at its outdoor door", () => {
  const fixture = {
    entrances: [{ id: "O1a", label: "昇降口 School Foyer", pos: [-1.46, 0.61, -16.98], radius: 2.8 }],
    scenes: [{
      id: "school_foyer",
      portals: [
        { id: "M1", label: "校舎1階ホール School Hall 1F", pos: [0, 0, -5], radius: 1.3, target: "school_lobby", arrive: { pos: [0, 1.62, -28.6], yaw: 0 } },
        { id: "O1a", label: "屋外 Outdoor", pos: [-1.525, 0, 5], radius: 1.3 },
      ],
    }],
  };
  assert.deepEqual(campusDoors(fixture).map((d) => [d.id, d.to, d.sign]), [["O1a", "school_foyer", "School Foyer"]]);
  // (on the campus in the walk's space: the reference's less its 1.28 m up and 6.30 m back, referenceSpace.ts)
  const { at } = campusDoors(fixture)[0];
  near(at.x, -1.46); near(at.y, 0.61 - 1.28); near(at.z, -16.98 + 6.3);
  const [m1, o1a] = roomDoorsIn(fixture, "school_foyer");
  assert.deepEqual([m1.to, m1.sign, m1.arrive.y, m1.arrive.z], ["school_lobby", "School Hall 1F", 0, -28.6]);
  assert.equal(Math.cos(m1.arrive.yaw), -1); // (camera yaw 0 looks −z: she faces −z)
  assert.deepEqual([o1a.to, o1a.sign, doorPrompt(o1a)], [CAMPUS, "Outdoor", "Back to the campus"]);
  assert.equal(doorAt([m1, o1a], -1.4, 0, 4.4), o1a);
  assert.equal(doorAt([m1, o1a], 0, 0, 0), null);
});

test("Kozue's and Megumi's rooms behind the corridor's doors 24 and 10, as the reference's own rooms on those walls", { skip }, () => {
  for (const corridor of ["dorm_corridor_day", "dorm_corridor_night", "dorm_corridor_izumi"]) {
    const doors = roomDoorsIn(m, corridor);
    const kozue = doors.find((d) => d.id === "door24"), megumi = doors.find((d) => d.id === "door10");
    assert.deepEqual([kozue.to, megumi.to, kozue.name, megumi.name], ["11", "12", "Kozue's room", "Megumi's room"]);
    // on their walls (−x for doors 18 and on), 3.31 m on from Kaho's 23 and Rurino's 11
    near(kozue.at.x, -1.309, 1e-3); near(kozue.at.z, 5.956 - 3.31);
    near(megumi.at.x, 1.308, 1e-3); near(megumi.at.z, 6.494 - 3.31);
    // in, as door 21 and door 7 put her in their rooms
    const ceras = doors.find((d) => d.id === "door21");
    assert.deepEqual([kozue.arrive.x, kozue.arrive.z, kozue.arrive.yaw], [ceras.arrive.x, ceras.arrive.z, ceras.arrive.yaw]);
  }
  const [back] = roomDoorsIn(m, "11");
  assert.deepEqual([back.to, back.sign, doorPrompt(back)], ["dorm_corridor_day", "Dormitory corridor", "Enter Dormitory corridor"]);
  near(back.at.x, -3.77); near(back.at.z, 0.475);
  near(back.arrive.z, 5.956 - 3.31); near(Math.sin(back.arrive.yaw), 1); // (out facing +x, across the corridor)
  assert.equal(roomDoorsIn(m, "12")[0].arrive.z.toFixed(3), (6.494 - 3.31).toFixed(3));
});

test("the council room behind the 2F hallway's middle south door, as the Unity walk has it, and back", () => {
  const [into] = councilDoors("hallway_2f");
  assert.deepEqual([into.id, into.to, doorPrompt(into)], ["council", "council", "Enter Council room"]);
  // (CampusHallway.CouncilDoor (10.915, 0, 1.60), x mirrored; in reach as the Unity walk's hallway doors, 1.35 m)
  assert.deepEqual([into.at.x, into.at.z, into.radius], [-10.915, 1.6, 1.35]);
  const spawn = placeOf("council").spawn;
  assert.deepEqual([into.arrive.x, into.arrive.z, into.arrive.yaw], [spawn.x, spawn.z, spawn.yaw], "in at the room's entry");
  const [out] = councilDoors("council");
  assert.deepEqual([out.to, doorPrompt(out)], ["hallway_2f", "Enter 2F hallway"]);
  assert.equal(doorAt([out], spawn.x, 0, spawn.z), null, "the entry is out of the way back's reach");
  assert.equal(doorAt([out], out.at.x + 0.3, 0, out.at.z + 1.0), out, "by a leaf's outer edge it's in reach (ByDoor's zone)");
  assert.deepEqual([out.arrive.x, out.arrive.z], [-10.915, 0.55], "1.05 m into the hallway from its door");
  assert.ok(doorAt([into], out.arrive.x, 0, out.arrive.z) === into, "back in the hallway, by its door");
  assert.deepEqual(councilDoors("hallway_2f_night"), [], "nowhere else");
  assert.equal(placeOf("council").kind, "council");
});

// Places' campus sheet on track E's place table (campusSheet.ts, the Unity walk's CampusAtlas.Build):
//   node --experimental-strip-types --test src/campus/places/campusSheet.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { campusSheets } from "./campusSheet.ts";

const host = (place = "campus", open = ["campus", "tea"]) => ({
  place, playerPlace: () => ({ x: 4, z: 30, yaw: Math.PI }), members: () => [{ cid: 1041, x: 0, z: 40 }],
  canGoTo: (id) => open.includes(id), roomThumb: (id) => `/thumbs/${id}.webp`,
});
const picture = { url: "data:", width: 1040, height: 660, toUv: (x, z) => [(x + 365) / 565, (z + 55) / 300] };

test("the campus: a node at each outdoor door, one a place, her and the members on it", () => {
  const [campus] = campusSheets(host(), picture);
  const onMap = campus.nodes.filter((n) => n.at);
  assert.deepEqual(onMap.map((n) => n.id).sort(), ["club_1f", "dorm_entrance", "music_hall", "music_hall_2", "school_foyer", "school_stair"]);
  const foyer = onMap.find((n) => n.id === "school_foyer");
  // (in the walk's space: the reference's z −16.98 less its shift, referenceSpace.ts)
  assert.equal(foyer.at[0], 0, "the foyer's two doors (x ±1.46) are one node between them");
  assert.ok(Math.abs(foyer.at[1] - (-16.98 + 6.3)) < 1e-9, `${foyer.at[1]}`);
  assert.equal(foyer.kind, "School");
  assert.equal(onMap.find((n) => n.id === "dorm_entrance").kind, "Dorm");
  assert.equal(onMap.find((n) => n.id === "music_hall_2").kind, "MusicHall");
  assert.ok(campus.nodes.every((n) => n.closed), "none open until the rooms load (item 20)");
  assert.deepEqual(campus.me(), { x: 4, z: 30, yaw: Math.PI });
  assert.equal(campus.members().length, 1);
});

test("the list: the 2nd hall's With×MEETS version after the 2nd hall, the venues, then elsewhere", () => {
  const [campus] = campusSheets(host(), picture);
  const ids = campus.nodes.map((n) => n.id);
  assert.equal(ids[ids.indexOf("music_hall_2") + 1], "31");
  const venues = campus.nodes.findIndex((n) => n.section === "Off campus · Fes×LIVE venues");
  const elsewhere = campus.nodes.findIndex((n) => n.section === "Elsewhere");
  assert.ok(venues > 0 && elsewhere > venues);
  assert.deepEqual(campus.nodes.slice(venues, elsewhere).map((n) => n.id), ["21", "23", "04", "02", "30", "36"]);
  const rest = campus.nodes.slice(elsewhere).map((n) => n.id);
  assert.ok(rest.includes("ppadv141_hall") && rest.includes("11") && rest.includes("dorm_room_kaho"), "the list's places and the rooms inside buildings");
  assert.ok(!rest.includes("tea") && !rest.includes("campus") && !rest.includes("school_foyer"));
  assert.equal(campus.nodes.find((n) => n.id === "dorm_room_kaho").cid, 1031, "a member's room by her face");
  assert.equal(campus.nodes.find((n) => n.id === "11").picture, "/thumbs/221_kozueroom.webp", "Kozue's room: her story set's tile");
  assert.equal(campus.nodes.find((n) => n.id === "ppadv111_bath").picture, "/thumbs/111_bath.webp");
});

test("away from the campus: the way back first, no arrow or members; a door's place ringed only where she is", () => {
  const [campus] = campusSheets(host("hallway_2f", ["campus"]), picture);
  assert.equal(campus.nodes[0].id, "campus");
  assert.equal(campus.nodes[0].sub, "Back to where you left it");
  assert.equal(campus.nodes[0].closed, false);
  assert.equal(campus.me, null);
  assert.equal(campus.members, undefined);
  assert.ok(!campus.nodes.find((n) => n.id === "club_1f").here, "the club building's lobby isn't the 2F hallway she's in");
  assert.ok(campus.nodes.find((n) => n.id === "hallway_2f").here, "the place she's in, in the list");
  assert.equal(campusSheets(host("club_1f"), picture)[0].nodes.filter((n) => n.here).length, 1);
});

// the floors' data: the corridor's and two rooms' doors (the reference's manifest's, for Kozue's and Megumi's doors),
// a dorm room's bounds, and a plan for every floor but the school's ground floor
const portal = (id, pos, arrive) => ({ id, label: "寮廊下 Dormitory corridor", pos, radius: 1.1, target: "x", arrive: { pos: arrive, yaw: -1.5708, pitch: 0 } });
const room = [-2.37, 1.55, 0.475];
const floors = {
  manifest: {
    entrances: [],
    scenes: [
      { id: "dorm_corridor_day", portals: [portal("door7", [1.308, 0, -9.264], room), portal("door11", [1.308, 0, 6.494], room), portal("door21", [-1.309, 0, 12.576], room), portal("door23", [-1.309, 0, 5.956], room)] },
      { id: "dorm_room_ceras", portals: [portal("door21", [-3.77, 0, 0.475], [0, 1.55, 12.576])] },
      { id: "dorm_room_tsuzuri", portals: [portal("door7", [-3.77, 0, 0.475], [0, 1.55, -9.264])] },
      { id: "dorm_room_kaho", portals: [], bounds: { min: [-3.7745, 0, -1.4622], max: [2.2877, 2.6, 1.8849] } },
    ],
  },
  plans: { version: 1, floors: Object.fromEntries(["school_2f", "dorm_1f", "dorm_2f"].map((id) => [id, { file: `${id}.webp`, up: [1, 0], lo: [-40, -10], size: [80, 20], width: 1600, height: 400 }])) },
  url: (file) => `/plans/${file}`,
};

test("with the floors: a building's doors open its floor's sheet, its rooms on it and not under Elsewhere", () => {
  const sheets = campusSheets(host(), picture, floors);
  assert.deepEqual(sheets.map((s) => s.id), ["campus", "school_2f", "dorm_1f", "dorm_2f"], "a floor without its plan has no sheet");
  const [campus] = sheets;
  const door = (place) => campus.nodes.find((n) => n.at && n.label === place);
  assert.deepEqual([door("Club Building 1F Lobby").id, door("Club Building 1F Lobby").area], ["school_2f", true], "the club lobby's door: the 2F hallway's floor");
  assert.deepEqual([door("Dormitory entrance").id, door("Dormitory entrance").area], ["dorm_1f", true]);
  assert.equal(door("School Foyer").id, "school_foyer", "no plan for the school's ground floor: its door goes to the foyer");
  assert.equal(door("Dormitory entrance").closed, false, "a building's sheet opens though its rooms can't be gone to yet");
  const rest = campus.nodes.slice(campus.nodes.findIndex((n) => n.section === "Elsewhere")).map((n) => n.id);
  assert.ok(rest.includes("ppadv141_hall") && rest.includes("classroom_day"), "the list's places, and the rooms of a floor with no plan");
  assert.ok(!rest.includes("dorm_room_kaho") && !rest.includes("11") && !rest.includes("hallway_2f") && !rest.includes("council"), "rooms on a floor's sheet");
  const council = sheets.find((s) => s.id === "school_2f").nodes.find((n) => n.id === "council");
  assert.deepEqual(council.at, [-10.915, 3.1], "the council room on School 2F, behind its door");
  assert.equal(campus.picture.filter, "brightness(1.25) saturate(0.85)", "the campus's render brightened, the plans as drawn");
  assert.equal(sheets[1].picture.filter, undefined);
});

test("the dorm's 2nd floor: its rooms by their faces, Kozue's and Megumi's behind their doors, the stairs down", () => {
  const dorm = campusSheets(host(), picture, floors).find((s) => s.id === "dorm_2f");
  const ids = dorm.nodes.map((n) => n.id);
  assert.equal(dorm.picture.url, "/plans/dorm_2f.webp");
  for (const id of ["dorm_corridor_day", "dorm_room_kaho", "dorm_room_izumi", "11", "12"]) assert.ok(ids.includes(id), id);
  const kaho = dorm.nodes.find((n) => n.id === "dorm_room_kaho");
  assert.deepEqual([kaho.cid, kaho.mapLabel], [1031, "Kaho"]);
  const kozue = dorm.nodes.find((n) => n.id === "11"), megumi = dorm.nodes.find((n) => n.id === "12");
  assert.equal(kozue.mapLabel, "Kozue");
  assert.ok(kozue.at[0] < -1.3 && Math.abs(kozue.at[1] - (5.956 - 3.31)) < 1, "door 24: on the −x side, the next door along from Kaho's 23");
  assert.ok(megumi.at[0] > 1.3 && Math.abs(megumi.at[1] - (6.494 - 3.31)) < 1, "door 10: on the +x side, beside Rurino's 11");
  const stairs = dorm.nodes.find((n) => n.id === "dorm_1f");
  assert.deepEqual([stairs.area, stairs.label, stairs.at], [true, "Dormitory 1F", [-2.45, 26]], "at the stairs' end in the corridor");
  assert.equal(dorm.me, null, "she's on the campus");
});

test("in a room on a floor: her arrow there, in its building's space, and the campus's door to it ringed", () => {
  const where = { ...host("hallway_2f", ["campus"]), playerPlace: () => ({ x: 2, z: -1, yaw: 0.5 }) };
  const sheets = campusSheets(where, picture, floors);
  const second = sheets.find((s) => s.id === "school_2f");
  assert.deepEqual(second.me(), { x: 2, z: -1, yaw: 0.5 }, "the 2F hallway is its building's anchor: its own space");
  assert.ok(second.nodes.find((n) => n.id === "hallway_2f").here);
  assert.ok(sheets[0].nodes.find((n) => n.id === "school_2f").here, "the club lobby's door: she's somewhere on that floor");
  assert.equal(sheets.find((s) => s.id === "dorm_2f").me, null);
  const lesson = campusSheets({ ...where, place: "lessonroom" }, picture, floors).find((s) => s.id === "school_2f").me();
  // (the lesson room stands turned a quarter round, its middle at about (−15.3, −10): (2, −1) in it is (−1, −2) from there)
  assert.ok(Math.abs(lesson.x - -16.3) < 0.05 && Math.abs(lesson.z - -12) < 0.05, "the lesson room's own space turned into its building's");
  assert.ok(Math.abs(lesson.yaw - (0.5 + Math.PI / 2)) < 1e-9, "and her facing with it");
});

test("a building's door rings while she's on any of its floors; one door opens a floor, the roof's goes to the stairs", () => {
  const all = { ...floors, plans: { ...floors.plans, floors: { ...floors.plans.floors, school_1f: floors.plans.floors.dorm_1f } } };
  const [campus] = campusSheets(host("dorm_room_kaho", ["campus"]), picture, all);
  const dorm = campus.nodes.find((n) => n.label === "Dormitory entrance");
  assert.deepEqual([dorm.id, dorm.here], ["dorm_1f", true], "she's on the dorm's 2nd floor: its door, into the 1st, is ringed");
  const school = campus.nodes.filter((n) => n.at && n.id === "school_1f");
  assert.equal(school.length, 1, "the foyer's door opens School 1F");
  assert.equal(school[0].label, "School Foyer");
  assert.equal(campus.nodes.find((n) => n.label === "School Stairs (rooftop)" || n.id === "school_stair").area, undefined, "the roof's door goes to the stairs");
});

test("no arrow on a floor from a room drawn a floor below it", () => {
  const where = { ...host("club_1f", ["campus"]), playerPlace: () => ({ x: 0, z: 0, yaw: 0 }) };
  const second = campusSheets(where, picture, floors).find((s) => s.id === "school_2f");
  assert.ok(second.nodes.find((n) => n.id === "club_1f").here, "the lobby is ringed on School 2F");
  assert.equal(second.me, null, "but she isn't upstairs");
});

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
  assert.equal(campus.nodes.find((n) => n.id === "11").picture, "/thumbs/11.webp");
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

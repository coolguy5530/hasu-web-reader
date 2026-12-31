// The open stairs of a building (stairs.ts; seamless doors): which room is up or down a room's stairs, and its stairwell's
// cap, hidden and left out of her floor while they're open:
//   node --experimental-strip-types --test src/campus/stairs.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { Ground } from "./ground.ts";
import { guestFrame, inHandoffZone, onCap, openStairs, stairCaps, stairPartner, stairsAway } from "./stairs.ts";
import { solveSuite } from "./suiteLayout.ts";

test("the rooms up and down the stairs: the club lobby and the 2F hallway, the classroom corridor and the school stairs", () => {
  const club = solveSuite("club").doors, school = solveSuite("school").doors;
  assert.equal(stairPartner(club, "club_1f"), "hallway_2f");
  assert.equal(stairPartner(club, "hallway_2f"), "club_1f");
  assert.equal(stairPartner(club, "clubroom_default"), null, "behind a door, not up the stairs");
  assert.equal(stairPartner(school, "classroom_corridor"), "school_stair");
  assert.equal(stairPartner(school, "school_lobby"), null);
  assert.equal(stairPartner(solveSuite("dorm2f").doors, "dorm_corridor_day"), null, "the dorm's floors are two suites (the hand-off)");
});

test("the club lobby is placed 3.2 m under the 2F hallway, its stairs' top at the hallway's", () => {
  const { placed } = solveSuite("club");
  assert.ok(Math.abs(placed.club_1f.y + 3.2) < 1e-9, `club_1f at y ${placed.club_1f.y}`);
  assert.ok(Math.abs(placed.club_1f.x) < 1e-9 && Math.abs(placed.club_1f.z) < 1e-9 && Math.abs(placed.club_1f.yaw) < 1e-9, "straight under it");
});

/** A 4 × 4 m floor and, over a stairwell at x 1…2, a cap 3 m up named as club_1f's, its group placed 5 m along. */
function lobby() {
  const g = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial());
  const cap = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2).translate(1.5, 3, 0), new THREE.MeshBasicMaterial());
  cap.name = "Club1F_StairwellCap";
  g.add(floor, cap);
  g.position.set(5, 0, 0);
  return { g, cap };
}

test("a stairwell's cap: found in its room's own space, hidden while the stairs are open, out of her floor", () => {
  const { g, cap } = lobby();
  const caps = stairCaps(g);
  assert.equal(caps.length, 1);
  const { box: b, level } = caps[0];
  assert.equal(level, true, "it lies level");
  assert.ok(Math.abs(b.min.x - 0.95) < 1e-6 && Math.abs(b.max.x - 2.05) < 1e-6 && Math.abs(b.min.y - 2.95) < 1e-6, "in the group's space, not where it's placed");
  openStairs(caps, true);
  assert.equal(cap.visible, false, "open: gone");
  openStairs(caps, false);
  assert.equal(cap.visible, true, "shut: there");
  const ground = new Ground(g, null), local = new THREE.Vector3();
  assert.equal(ground.floorAt(6.5, 0, 2.8), 3, "the cap a step over her on the stairs, taken for a floor");
  ground.setAccept((p, lv) => !onCap(caps, local.set(p.x - 5, p.y, p.z), lv));
  assert.equal(ground.floorAt(6.5, 0, 2.8), null, "not while the stairs are open");
  assert.equal(ground.floorAt(5, 0, 0), 0, "the floor still counts");
});

test("a standing cap (the school stairs' painted way) stops nobody while open, and the floor under it still carries her", () => {
  const g = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial());
  const way = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 2.5).translate(0, 1.25, -1), new THREE.MeshBasicMaterial());
  way.name = "portal_U";
  g.add(floor, way);
  const caps = stairCaps(g), ground = new Ground(g, null), local = new THREE.Vector3();
  assert.equal(caps[0].level, false, "it stands");
  const ahead = () => ground.clearance(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1), 3);
  assert.ok(ahead() < 1, "shut: it stops her");
  ground.setAccept((p, lv) => !onCap(caps, local.copy(p), lv));
  assert.equal(ahead(), 3, "open: through");
  assert.ok(Math.abs(ground.floorAt(0, -1, 0)) < 1e-9, "the floor at its foot, inside its box, still counts");
});

test("the dorm's stairs from each floor: up from its 1F suite's stairs, down from its 2F corridor, a guest 3.5 m apart", () => {
  const up = stairsAway("dorm1f"), down = stairsAway("dorm2f");
  assert.deepEqual([up.dir, up.mine, up.theirs, up.otherSuite], ["up", "dorm_stair", "dorm_corridor_day", "dorm2f"]);
  assert.deepEqual([down.dir, down.mine, down.theirs, down.otherSuite], ["down", "dorm_corridor_day", "dorm_stair", "dorm1f"]);
  assert.equal(stairsAway("club"), null, "no other suite up the club's stairs: one suite");
  const mine = solveSuite("dorm1f").placed.dorm_stair;
  assert.deepEqual(guestFrame(up, mine), { ...mine, y: mine.y + 3.5 }, "the corridor over the stairs' own x, z and turn");
  assert.deepEqual(guestFrame(down, { x: 0, y: 0, z: 0, yaw: 0 }), { x: 0, y: -3.5, z: 0, yaw: 0 });
});

test("where she's handed over: on the landing's upper side going up, its lower side going down, or past the other floor less a metre", () => {
  const up = stairsAway("dorm1f"), down = stairsAway("dorm2f");
  assert.equal(inHandoffZone(up, -7, 1.9, 26.8), true, "the landing, by the upper flight");
  assert.equal(inHandoffZone(up, -7, 1.9, 25.1), false, "the landing, by the lower flight");
  assert.equal(inHandoffZone(up, -2.4, 0, 25.2), false, "the stairs' foot");
  assert.equal(inHandoffZone(up, -3, 2.6, 26.8), true, "ran past the zone, near the top");
  assert.equal(inHandoffZone(down, -7, -1.6, 25.1), true, "the landing, by the lower flight, from the corridor");
  assert.equal(inHandoffZone(down, -7, -1.6, 26.8), false, "the landing, by the upper flight");
  assert.equal(inHandoffZone(down, 0, 0, 10), false, "the corridor");
});

test("a painted way out in a larger mesh (the dorm stairs' 2F corridor): moved to the index's end, hidden by the draw range", () => {
  const g = new THREE.Group(), room = new THREE.Group();
  // (a floor quad, then a quad on x = −1.25 from y 3.5 to 5.8: the picture, then another floor quad)
  const p = [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, -1.25, 3.5, 25, -1.25, 3.5, 27, -1.25, 5.8, 27, -1.25, 5.8, 25, 2, 0, 0, 3, 0, 0, 3, 0, 1, 2, 0, 1];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  geo.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11]);
  g.add(room);
  room.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial()));
  const caps = stairCaps(g, "dorm_stair");
  assert.equal(caps.length, 1);
  assert.equal(caps[0].level, false, "it stands");
  assert.deepEqual([...geo.index.array.slice(12)], [4, 5, 6, 4, 6, 7], "its triangles last");
  openStairs(caps, true);
  assert.equal(geo.drawRange.count, 12, "open: drawn without them");
  openStairs(caps, false);
  assert.equal(geo.drawRange.count, Infinity, "shut: all of it");
  assert.equal(stairCaps(new THREE.Group().add(new THREE.Mesh(geo.clone())), "lounge_day").length, 0, "only in the room it's in");
});

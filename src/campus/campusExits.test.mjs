// A room's ways out onto the kept campus (campusExits.ts; seamless doors, computers): which doors, where she's out, her
// floor through them:
//   node --experimental-strip-types --test src/campus/campusExits.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { CampusExits } from "./campusExits.ts";
import { roomFrame } from "./doorRamp.ts";
import { Ground } from "./ground.ts";
import { OUTDOOR_PORTALS } from "./suiteLayout.ts";

/** What the portal renderer asks of a renderer before it draws anything. */
const renderer = () => ({ localClippingEnabled: false });
const O7 = OUTDOOR_PORTALS.find((p) => p.id === "O7");

test("a room's ways out: the club lobby's door out (O7), the foyer's two; none in a member's room", () => {
  const ids = (scene) => new CampusExits(renderer(), scene, "day", () => {}).stats.map((e) => e.id);
  assert.deepEqual(ids("club_1f"), ["O7"]);
  assert.deepEqual(ids("school_foyer"), ["O1a", "O1b"]);
  assert.deepEqual(ids("music_hall_autumn"), ["O2a"], "a hall's light version has its door");
  assert.equal(new CampusExits(renderer(), "dorm_room_kaho", "day", () => {}).any, false);
});

test("she's out 0.15 m past the door plane, in line with its doorway; not beside it, nor before it", () => {
  const exits = new CampusExits(renderer(), "club_1f", "day", () => {}), i = O7.indoor, out = [Math.sin(i.out), Math.cos(i.out)];
  const at = (n, t = 0) => new THREE.Vector3(i.at[0] + out[0] * n + out[1] * t, i.y, i.at[1] + out[1] * n - out[0] * t);
  assert.equal(exits.exited(at(0.1)), null, "in the doorway");
  assert.equal(exits.exited(at(0.2)), "O7");
  assert.equal(exits.exited(at(0.2, 3)), null, "beside the building");
  assert.deepEqual(exits.frameOf("O7"), roomFrame(O7), "the room where the way in puts it");
});

test("her floor through a way out: not the room's shut door modelled in it, and a sill past it", () => {
  const exits = new CampusExits(renderer(), "club_1f", "day", () => {}), i = O7.indoor;
  // (the lobby's floor up to its door, and a wall across the doorway: its modelled shut door)
  const g = new THREE.Group(), d = new THREE.Vector3(Math.sin(i.out), 0, Math.cos(i.out));
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(6, 6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial());
  floor.position.set(i.at[0] - d.x * 3, i.y, i.at[1] - d.z * 3);
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(4, 3), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  wall.position.set(i.at[0], i.y + 1.5, i.at[1]);
  wall.rotation.y = i.out;
  g.add(floor, wall);
  const room = new Ground(g, null), floorOf = exits.walkable(room);
  const from = new THREE.Vector3(i.at[0] - d.x, i.y, i.at[1] - d.z);
  assert.ok(room.clearance(from, d, 2) < 1, "the room alone: its door shuts her in");
  assert.ok(floorOf.clearance(from, d, 2) > 1.5, "with its ways out: through");
  assert.ok(Math.abs(floorOf.floorAt(i.at[0] + d.x * 0.4, i.at[1] + d.z * 0.4, i.y) - i.y) < 1e-6, "a floor past the door plane");
});

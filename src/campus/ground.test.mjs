// A room's floor placed beside another and counted only where it should (ground.ts place, setAccept; seamless doors):
//   node --experimental-strip-types --test src/campus/ground.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { Ground, clearanceOf, drawnOnTop } from "./ground.ts";
import { Occluders } from "./occluders.ts";

/** A 4 × 4 m floor at y 0 centred on its origin, and a wall across x = 2 (a room in its own space). */
function room() {
  const g = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial());
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(4, 3).rotateY(-Math.PI / 2).translate(2, 1.5, 0), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  g.add(floor, wall);
  return g;
}

test("a room's floor placed beside the room she's in: found there, not where it was built", () => {
  const here = new Ground(room(), null), next = new Ground(room(), null);
  next.place(6, 0.5, 0, 0);
  const both = Ground.join([here, next]);
  assert.equal(both.floorAt(0, 0, 0), 0, "hers");
  assert.equal(both.floorAt(6, 0, 0.5), 0.5, "the next room's, moved 6 m along and 0.5 m up");
  assert.equal(next.floorAt(0, 0, 0), null, "not where it was built");
});

test("of two grounds drawn over each other, the one that shows is her floor, joined again too (#1057)", () => {
  // (a terrain at y 0 and, over x < 0 only, a ground 1 m up: past her step, so she'd walk on under it)
  const plane = (w, x, y) => {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.PlaneGeometry(w, 8).rotateX(-Math.PI / 2).translate(x, y, 0), new THREE.MeshBasicMaterial()));
    return g;
  };
  const near = (v, want, what) => assert.ok(v !== null && Math.abs(v - want) < 1e-6, `${what}: ${v}`);
  const terrain = new Ground(plane(8, 0, 0), null), ground = new Ground(plane(4, -2, 1), null), step = new Ground(plane(1, -2, 1.2), null);
  near(Ground.join([terrain, ground]).floorAt(-1, 0, 0), 0, "without it, the terrain under the ground");
  const both = Ground.join([terrain, ground, step], drawnOnTop(terrain, ground));
  assert.equal(both.floorAt(-1, 0, 0), null, "not the terrain under the ground");
  near(both.floorAt(1, 0, 0), 0, "the terrain where it shows");
  near(both.floorAt(-1, 0, 1), 1, "the ground over it");
  near(both.floorAt(-2, 0, 1), 1.2, "a step on the ground isn't the ground: it counts");
  const again = Ground.join([both, new Ground(plane(1, 6, 0), null)]);
  assert.equal(again.floorAt(-1, 0, 0), null, "its filter kept where it's joined again");
  near(again.floorAt(6, 0, 0), 0, "the other's own");
});

test("turned a quarter round, its wall faces the way it's turned (the camera's side rule)", () => {
  const g = new Ground(room(), null);
  g.place(0, 0, 0, Math.PI / 2); // (its wall across x = 2 now across z = −2)
  const hit = g.sightline(new THREE.Vector3(0, 1.5, 0), new THREE.Vector3(0, 1.5, -5));
  assert.ok(hit !== null && Math.abs(hit - 2) < 1e-6, "met 2 m along −z");
});

test("a room counts only where its filter says (a wall in an open doorway, a floor behind another's door)", () => {
  const g = new Ground(room(), null);
  const toWall = (gr) => gr.clearance(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, 0), 5);
  assert.ok(Math.abs(toWall(g) - (2 - 0.25)) < 1e-6, "the wall stops her, her radius short of it");
  g.setAccept((p, level) => level || Math.abs(p.z) > 0.5); // (a doorway 1 m wide in the wall)
  assert.equal(toWall(g), 5, "through the doorway");
  assert.equal(g.floorAt(1, 0, 0), 0, "her floor still counts there");
  g.setAccept((p, level) => !level || p.x < 1);
  assert.equal(g.floorAt(1.5, 0, 0), null, "a floor it doesn't count, past the line");
});

test("placed, its surfaces are near and listed where it's placed (the talk camera's walls, the paths' navmesh)", () => {
  const g = new Ground(room(), null);
  g.place(10, 0, 0, Math.PI / 2); // (its wall across x = 2 now across z = −2, 10 m along x)
  assert.equal(g.near(new THREE.Vector3(10, 1.5, -1.9), 0.2), true, "by its wall where it is");
  assert.equal(g.near(new THREE.Vector3(2, 1.5, 0), 0.2), false, "not where it was built");
  const { positions } = g.triangles({ minX: 7, maxX: 13, minZ: -3, maxZ: 3 });
  assert.ok(positions.length > 0 && positions.every((v, i) => i % 3 !== 0 || (v >= 7.9 && v <= 12.1)), "its vertices moved");
});

test("a tree's trunk outside the ground stops her, her radius short of it; from inside one she walks out", () => {
  const trunk = (x, z, r) => {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, 3, 16).translate(x, 1.5, z), new THREE.MeshBasicMaterial()));
    return Occluders.fromMeshes([g], () => true);
  };
  const east = new THREE.Vector3(1, 0, 0);
  const free = clearanceOf(trunk(2, 0, 0.2), new THREE.Vector3(0, 0, 0), east, 5);
  assert.ok(Math.abs(free - (2 - 0.2 - 0.25)) < 0.01, `stopped short of it (${free})`);
  assert.equal(clearanceOf(trunk(2, 0, 0.2), new THREE.Vector3(0, 0, 3), east, 5), 5, "beside it, past it");
  assert.ok(clearanceOf(trunk(0, 0, 0.4), new THREE.Vector3(0, 0, 0), east, 0.3) > 0.29, "out of one she stands in");
});

test("a room's glass stops the camera from either side, not her; its light shafts neither (Ground.ofRoom, #1060)", () => {
  const g = room();
  const seeThrough = () => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(4, 3).translate(0, 1.5, -1), seeThrough());
  pane.name = "Sc_bg004_Schoolroom_alpha";
  const shaft = new THREE.Mesh(new THREE.PlaneGeometry(4, 3).translate(0, 1.5, 1), seeThrough());
  shaft.name = "Sc_ppadv000_Corridor_Daylight_Lighting";
  g.add(pane, shaft);
  const head = new THREE.Vector3(0, 1.5, 0);
  const plain = new Ground(g, null), glazed = Ground.ofRoom(g);
  assert.equal(plain.sightline(head, new THREE.Vector3(0, 1.5, -3), true), null, "left out of a plain ground");
  const hit = glazed.sightline(head, new THREE.Vector3(0, 1.5, -3), true);
  assert.ok(hit !== null && Math.abs(hit - 1) < 1e-6, `the pane 1 m behind her (${hit})`);
  assert.ok(Math.abs(glazed.sightline(new THREE.Vector3(0, 1.5, -2), head, true) - 1) < 1e-6, "from the other side too");
  assert.equal(glazed.sightline(head, new THREE.Vector3(0, 1.5, -3), true, false), null, "not for her eyes");
  assert.equal(glazed.sightline(head, new THREE.Vector3(0, 1.5, 3), true), null, "not the light shaft");
  assert.equal(glazed.clearance(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1), 1.5), 1.5, "she walks through it");
  assert.equal(glazed.triangleCount, plain.triangleCount, "nor is it in her floor");
});

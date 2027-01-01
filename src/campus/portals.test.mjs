// A doorway's picture drawing her (portals.ts drawWithExtras; seamless doors):
//   node --experimental-strip-types --test src/campus/portals.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { drawWithExtras } from "./portals.ts";

const near = (a, b) => a.elements.every((v, i) => Math.abs(v - b.elements[i]) < 1e-9);
function ground() {
  const g = new THREE.Group();
  g.position.set(3, 0.5, -2);
  g.rotation.y = 0.4;
  return g;
}

test("drawn in a doorway's picture where she stands, she's put back turned as she was", () => {
  const g = ground(), picture = new THREE.Scene();
  for (const yaw of [Math.PI, 2.5, -2.2, 1, 0]) {
    const stand = new THREE.Group();
    g.add(stand);
    stand.position.set(1, 0, 2);
    stand.rotation.y = yaw;
    g.updateMatrixWorld(true);
    const world = stand.matrixWorld.clone();
    drawWithExtras(picture, [stand], () => {
      assert.equal(stand.parent, picture);
      picture.updateMatrixWorld(true);
      assert.ok(near(stand.matrixWorld, world), `${yaw}: drawn where she stands`);
    });
    assert.equal(stand.parent, g);
    // (attach() back left a turn past 90° as (π, π − yaw, π): member.ts's rotation.y = yaw then faced her the other way)
    assert.deepEqual([stand.rotation.x, stand.rotation.y, stand.rotation.z], [0, yaw, 0], `${yaw}: her turn as it was`);
    stand.removeFromParent();
  }
});

test("a draw that throws still puts her back; one with no parent isn't left in the picture", () => {
  const g = ground(), picture = new THREE.Scene();
  const shadow = new THREE.Mesh();
  shadow.rotation.x = -Math.PI / 2;
  g.add(shadow);
  shadow.matrixAutoUpdate = false;
  shadow.matrix.makeTranslation(0.2, 0.02, -0.1);
  const loose = new THREE.Group();
  assert.throws(() => drawWithExtras(picture, [shadow, loose], () => { throw new Error("lost context"); }), /lost context/);
  assert.equal(shadow.parent, g);
  assert.equal(shadow.rotation.x, -Math.PI / 2);
  assert.ok(near(shadow.matrix, new THREE.Matrix4().makeTranslation(0.2, 0.02, -0.1)), "its own matrix kept");
  assert.equal(loose.parent, null);
  assert.equal(picture.children.length, 0);
});

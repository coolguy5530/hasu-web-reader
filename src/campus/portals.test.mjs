// A doorway's picture drawing her and the members near it (portals.ts drawWithExtras; seamless doors):
//   node --experimental-strip-types --test src/campus/portals.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { drawWithExtras } from "./portals.ts";

test("drawn in a doorway's picture, she's put back turned as she was, and her next turn is hers", () => {
  const ground = new THREE.Group();
  ground.position.set(3, 0.5, -2);
  ground.rotation.y = 0.4;
  const picture = new THREE.Scene();
  for (const yaw of [Math.PI, 2.5, -2.2, 1, 0]) {
    const stand = new THREE.Group();
    ground.add(stand);
    stand.position.set(1, 0, 2);
    stand.rotation.y = yaw;
    ground.updateMatrixWorld(true);
    const world = stand.matrixWorld.clone();
    let drawnIn = null;
    drawWithExtras(picture, [stand], () => {
      drawnIn = stand.parent;
      picture.updateMatrixWorld(true);
      assert.ok(stand.matrixWorld.equals(world) || stand.matrixWorld.elements.every((v, i) => Math.abs(v - world.elements[i]) < 1e-9), `${yaw}: drawn where she stands`);
    });
    assert.equal(drawnIn, picture);
    assert.equal(stand.parent, ground);
    assert.deepEqual([stand.rotation.x, stand.rotation.y, stand.rotation.z], [0, yaw, 0], `${yaw}: her turn as it was`);
    // (a member's step sets only rotation.y: the turn she has must be that yaw, not the other way round)
    stand.rotation.y = yaw;
    stand.updateMatrix();
    const f = new THREE.Vector3(0, 0, 1).applyQuaternion(stand.quaternion);
    assert.ok(Math.abs(Math.atan2(Math.sin(Math.atan2(f.x, f.z) - yaw), Math.cos(Math.atan2(f.x, f.z) - yaw))) < 1e-9, `${yaw}: she faces her yaw`);
    stand.removeFromParent();
  }
});

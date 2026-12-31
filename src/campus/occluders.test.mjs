// What the story's cameras see that the walk doesn't walk into (occluders.ts, the Unity walk's CampusOccluders):
//   node --experimental-strip-types --test src/campus/occluders.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { Occluders } from "./occluders.ts";

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** A ribbon 7.6 cm wide (the gate's light strings) across x, at height y and distance z, as two triangles. */
function ribbon(y, z, w = 0.076) {
  const h = w / 2;
  return { positions: new Float32Array([-5, y - h, z, 5, y - h, z, 5, y + h, z, -5, y - h, z, 5, y + h, z, -5, y + h, z]) };
}

test("a ribbon across a face that the line to its middle slips past", () => {
  // the face at (0, 1.42, 0), the eye 4 m off along +z; the ribbon 10 cm under the line, 0.5 m in front of the face
  const o = new Occluders([ribbon(1.32, 0.5)]);
  const face = V(0, 1.42, 0), eye = V(0, 1.42, 4);
  const d = o.before(face, eye, 0.12);
  assert.ok(d !== null && d > 0.3 && d < 0.6, `before at ${d}`);
  // a ray alone misses it, and a ribbon well clear of the cone isn't in the way
  assert.equal(new Occluders([ribbon(1.0, 0.5)]).before(face, eye, 0.12), null);
  // near the eye the cone is thin: a ribbon on the line still counts
  assert.ok(new Occluders([ribbon(1.42, 3.9)]).before(face, eye, 0.12) !== null);
  // behind the face or past the eye: not in front of it
  assert.equal(new Occluders([ribbon(1.42, -0.5)]).before(face, eye, 0.12), null);
  assert.equal(new Occluders([ribbon(1.42, 4.5)]).before(face, eye, 0.12), null);
  assert.ok(o.near(V(0, 1.3, 0.6), 0.15));
  assert.ok(!o.near(V(0, 2, 0.5), 0.3));
});

test("from meshes: a batch's instances where it draws them, not the hidden ones", () => {
  const g = new THREE.PlaneGeometry(1, 1);
  const batch = new THREE.BatchedMesh(3, 100, 100, new THREE.MeshBasicMaterial());
  const id = batch.addGeometry(g);
  const a = batch.addInstance(id), b = batch.addInstance(id);
  batch.setMatrixAt(a, new THREE.Matrix4().makeTranslation(0, 1.4, 1));
  batch.setMatrixAt(b, new THREE.Matrix4().makeTranslation(0, 1.4, 3));
  batch.setVisibleAt(b, false);
  const root = new THREE.Group();
  root.add(batch);
  root.position.set(10, 0, 0);
  const o = Occluders.fromMeshes([root], () => true);
  assert.equal(o.triangles, 2);
  assert.ok(o.near(V(10, 1.4, 1), 0.05));
  assert.ok(!o.near(V(10, 1.4, 3), 0.05), "the hidden instance left out");
  // a plain mesh under a hidden parent: nothing
  const hidden = new THREE.Group();
  hidden.visible = false;
  hidden.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial()));
  assert.equal(Occluders.fromMeshes([hidden], () => true), null);
});

test("the first one on a line (the follow camera stays in front of the leaves)", () => {
  const o = new Occluders([ribbon(1.42, 2)]);
  assert.ok(Math.abs(o.hit(V(0, 1.42, 0), V(0, 1.42, 4)) - 2) < 1e-6);
  assert.equal(o.hit(V(0, 1.42, 0), V(0, 1.42, 1.5)), null, "short of it");
  assert.equal(o.hit(V(0, 1.42, 0), V(0, 3, 4)), null, "over it");
});

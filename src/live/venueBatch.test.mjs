// The venue's batches undone and made again (LiveVenue.enableParts: a part switched on after the venue is batched).
// node --experimental-transform-types --test src/live/venueBatch.test.mjs (transform, not strip: VenueBatch has a
// parameter property)
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { batchVenue, unbatchVenue } from "./venueBatch.ts";

/** A venue of `n` planes drawn alike (one shared source material, each with its own copy, as prepareVenue makes them). */
function venue(n) {
  const root = new THREE.Group();
  const source = new THREE.MeshBasicMaterial();
  const geometry = new THREE.PlaneGeometry(); // (no groups: a box has six, which batching leaves out)
  const meshes = [];
  const sources = new Map();
  for (let i = 0; i < n; i++) {
    const copy = source.clone();
    sources.set(copy, source);
    const m = new THREE.Mesh(geometry, copy);
    m.position.x = i;
    root.add(m);
    meshes.push(m);
  }
  return { root, meshes, opts: { sourceOf: (m) => sources.get(m), driven: new Set(), skipLayer: 3 } };
}

const batches = (root) => root.children.filter((c) => c.isBatchedMesh);

test("unbatching gives the renderers back their layers and frees the batch", () => {
  const { root, meshes, opts } = venue(3);
  meshes[1].layers.enable(5); // a receiver's layer (DmxRenderer): renderers on other layers don't share a batch
  meshes[2].layers.enable(5);
  const told = [];
  batchVenue(root, meshes, { ...opts, onBatch: (b, ms) => told.push([b, ms]) });
  assert.equal(batches(root).length, 1, "the two on layer 5 share a batch; the one alone draws itself");
  assert.equal(meshes[0].layers.mask, 1);
  assert.equal(meshes[1].layers.mask, 0, "drawn by the batch");
  const undone = [];
  unbatchVenue(root, (b, ms) => undone.push([b, ms]));
  assert.equal(batches(root).length, 0);
  assert.deepEqual(meshes.map((m) => m.layers.mask), [1, 1 | (1 << 5), 1 | (1 << 5)]);
  assert.equal(undone.length, 1);
  assert.equal(undone[0][0], told[0][0], "told the batch undone");
  assert.deepEqual(undone[0][1], [meshes[1], meshes[2]]);
});

test("batching again follows what changed in between", () => {
  const { root, meshes, opts } = venue(4);
  batchVenue(root, meshes, opts);
  assert.equal(batches(root).length, 1);
  assert.equal(batches(root)[0].sources.length, 4);
  unbatchVenue(root);
  // the moving lights came in: two renderers are now receivers on another layer, and another went to theirs
  meshes[0].layers.enable(6);
  meshes[1].layers.enable(6);
  meshes[3].layers.set(3);
  batchVenue(root, meshes, opts);
  const now = batches(root).map((b) => b.sources.length).sort();
  assert.deepEqual(now, [2], "the receivers share one; the moving light's mesh and the one left alone draw themselves");
  assert.equal(meshes[2].layers.mask, 1);
  assert.equal(meshes[3].layers.mask, 1 << 3);
});

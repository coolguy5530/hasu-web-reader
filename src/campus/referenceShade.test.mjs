// The reference's buildings' shadows on stage 38 and the members (referenceShade.ts): the shaders still have the lines it
// patches, and where its shadows can fall:
//   node --experimental-strip-types --test src/campus/referenceShade.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { reachOf, receiveInToon, REACH_BOXES } from "./referenceShade.ts";
import * as toon from "../engine/shaders/uberToonGame.ts";

test("the toon forward passes take the reference's shadows where URP's main light shadow was stubbed, and nothing else does", () => {
  for (const k of ["FORWARD_FRAG", "HLSL_FORWARD_FRAG"]) {
    const out = receiveInToon(toon[k]);
    assert.ok(out, k);
    assert.equal(out.split("refSunAt(v_TEXCOORD0.xyz, uRefSunDir)").length, 2, k);
  }
  for (const k of ["OUTLINE_FRAG", "HLSL_OUTLINE_FRAG", "EYE_FRAG", "UBER_EYE_FRAG", "HIGHLIGHT_FRAG"]) assert.equal(receiveInToon(toon[k]), null, k);
});

test("the lightbake shader still ends where referenceShade.ts multiplies its colour", () => {
  const src = readFileSync(new URL("../live/stageLighting.ts", import.meta.url), "utf8");
  assert.ok(src.includes("#ifdef ALPHA_BASE_ONLY\n  gl_FragColor = vec4(core, base.a);"));
});

test("its shadows' reach: down the sun from each piece, overlapping boxes joined, at most REACH_BOXES", () => {
  const noon = new THREE.Vector3(0, 1, 0);
  const [box] = reachOf([new THREE.Sphere(new THREE.Vector3(10, 0, 20), 5)], noon);
  assert.deepEqual(box.toArray(), [5, 15, 15, 25]);
  // a low sun from +x: the shadow runs −x, (2r + 10) × 2 m for a sun 26.6° up
  const low = new THREE.Vector3(2, 1, 0).normalize();
  const [long] = reachOf([new THREE.Sphere(new THREE.Vector3(0, 0, 0), 5)], low);
  assert.ok(Math.abs(long.x - (-40 - 5)) < 1e-9 && long.z === 5, long.toArray().join());
  // two overlapping pieces are one box; six far apart become REACH_BOXES
  assert.equal(reachOf([new THREE.Sphere(new THREE.Vector3(0, 0, 0), 5), new THREE.Sphere(new THREE.Vector3(6, 0, 0), 5)], noon).length, 1);
  const apart = Array.from({ length: 6 }, (_, i) => new THREE.Sphere(new THREE.Vector3(i * 100, 0, 0), 5));
  const four = reachOf(apart, noon);
  assert.equal(four.length, REACH_BOXES);
  for (const s of apart) assert.ok(four.some((b) => s.center.x > b.x && s.center.x < b.z), `${s.center.x} in a box`);
  // no sun up: nowhere
  assert.equal(reachOf(apart, new THREE.Vector3(1, 0, 0)).length, 0);
});

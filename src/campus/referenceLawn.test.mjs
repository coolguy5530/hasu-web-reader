// The reference's grass on the ground the walk draws (referenceLawn.ts, #1053), and against the private
// backup of the reference where it's here:
//   node --experimental-strip-types --test src/campus/referenceLawn.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { homedir } from "node:os";
import { readPack } from "./packCodec.ts";
import { boxOver, GroundTop, LAWN_MAP, layGround, NO_GROUND, SAME, texelOf, union } from "./referenceLawn.ts";
import { IS_GROUND } from "./referenceLook.ts";

const CAMPUS = `${homedir()}/.cache/hasu-campus/site-mirror-backup/site/preview/transitions/scene/campus`;
const skip = !existsSync(`${CAMPUS}/index.json`) && "no backup of the reference here";

/** Two triangles over a square (x0..x1, z0..z1) at height y, or sloping from y at x0 to y2 at x1. */
const square = (x0, z0, x1, z1, y, y2 = y) => [x0, y, z0, x1, y2, z0, x1, y2, z1, x0, y, z0, x1, y2, z1, x0, y, z1];

test("texels as the blades' shader finds them, boxes within the map", () => {
  assert.deepEqual(texelOf(LAWN_MAP.x0, LAWN_MAP.z0), [0, 0]);
  assert.deepEqual(texelOf(-239.89, -130.91), [1, 0], "a texel's middle is on its number (ivec2(st + .5))");
  assert.deepEqual(texelOf(0, 0), [1200, 655]);
  assert.deepEqual(boxOver(-1, 1, -1, 1), { i0: 1195, j0: 650, w: 11, h: 11 });
  assert.deepEqual(boxOver(-1000, -900, 0, 1), null);
  assert.deepEqual(boxOver(-1000, -239, -1000, -130), { i0: 0, j0: 0, w: 6, h: 6 });
  assert.deepEqual(union({ i0: 0, j0: 0, w: 2, h: 2 }, { i0: 5, j0: 1, w: 1, h: 4 }), { i0: 0, j0: 0, w: 6, h: 5 });
  assert.deepEqual(union(null, { i0: 5, j0: 1, w: 1, h: 4 }), { i0: 5, j0: 1, w: 1, h: 4 });
});

test("the top of the ground drawn, its grass and what's hidden", () => {
  const box = boxOver(0, 2, 0, 2), top = new GroundTop(box);
  top.add(square(0, 0, 2, 2, 1), false);
  top.add(square(0, 0, 1, 2, 1.001), true); // (grass over the road's west half, level with it)
  top.add(square(1, 0, 2, 2, 0.5), true); // (grass under the road's east half)
  top.add(square(0, 0, 2, 2, 3), false, true);
  const at = (x, z) => { const [i, j] = texelOf(x, z); return (j - box.j0) * box.w + (i - box.i0); };
  assert.ok(Math.abs(top.top[at(0.4, 1)] - 1.001) < 1e-6 && Math.abs(top.grass[at(0.4, 1)] - 1.001) < 1e-6);
  assert.equal(top.top[at(1.6, 1)], 1);
  assert.equal(top.grass[at(1.6, 1)], 0.5);
  assert.equal(top.hidden[at(1, 1)], 3, "what's hidden is apart, never the top");
  const slope = new GroundTop(box);
  slope.add(square(0, 0, 2, 2, 0, 2), false);
  assert.ok(Math.abs(slope.top[at(1.2, 1)] - 1.2) < 1e-6, "heights at the texels' middles");
});

test("layGround: the ground drawn where it isn't the reference's; the reference's where it is, or has none", () => {
  const box = boxOver(0, 2, 0, 2), n = box.w * box.h, at = (x, z) => { const [i, j] = texelOf(x, z); return (j - box.j0) * box.w + (i - box.i0); };
  const r = new Float32Array(n).fill(2);
  r[at(0.2, 0.2)] = -900;
  r[at(1.8, 1.8)] = 1.005;
  const top = new GroundTop(box);
  top.add(square(0, 0, 2, 2, 1), false);
  top.add(square(0, 0, 1, 2, 1), true);
  const laid = layGround(box, r, top);
  assert.equal(laid.lawn[at(0.6, 1)], 1, "its grass on top: lawn");
  assert.equal(laid.r[at(0.6, 1)], 1);
  assert.equal(laid.lawn[at(1.4, 1)], 0, "its road on top: none");
  assert.equal(laid.lawn[at(1.8, 1.8)], -1, "the same ground (within SAME): the reference's");
  assert.equal(laid.r[at(1.8, 1.8)], r[at(1.8, 1.8)]);
  assert.equal(laid.lawn[at(0.2, 0.2)], -1, "none in the reference's: none");
  assert.equal(laid.r[at(0.2, 0.2)], -900);
  assert.equal(layGround(box, r, null).lawn.every((l) => l === -1), true);
  // nothing drawn over the ground the walk hides: no lawn
  const hid = new GroundTop(box);
  hid.add(square(0, 0, 1, 2, 2), false, true);
  const h = layGround(box, r, hid);
  assert.equal(h.lawn[at(0.6, 1)], 0);
  assert.equal(h.lawn[at(1.4, 1)], -1, "the reference's own ground: as it is");
});

test("the reference's map is the top of its ground, and over its copies of the story's sets lawn where that's their grass", { skip }, () => {
  const index = JSON.parse(readFileSync(`${CAMPUS}/index.json`, "utf8")), packs = new Map();
  const part = (id) => {
    const k = index.geometries[id]?.pack ?? index.parts[id];
    if (!packs.has(k)) packs.set(k, readPack(new Uint8Array(gunzipSync(readFileSync(`${CAMPUS}/${index.packs[k][0]}`)))));
    return packs.get(k).get(id);
  };
  const half = (h) => { const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 0x1f, m = h & 0x3ff; return e === 0 ? s * 2 ** -14 * (m / 1024) : s * 2 ** (e - 15) * (1 + m / 1024); };
  // (the story's sets and round them: where the walk lays its own)
  const box = boxOver(-90, 70, -65, 125), top = new GroundTop(box), sets = new GroundTop(box);
  for (const m of index.meshes) {
    if (!IS_GROUND.test(m.name) || m.never) continue;
    const [x, , z, r] = index.geometries[m.geo].sphere;
    if (x + r < -90 || x - r > 70 || z + r < -65 || z - r > 125) continue;
    const { position: p, index: corners } = part(m.geo), pos = p.half ? Float32Array.from(p.data, half) : p.data, M = m.matrix;
    const tris = new Float32Array(corners.data.length * 3);
    corners.data.forEach((v, k) => {
      const [a, b, c] = pos.subarray(v * 3, v * 3 + 3);
      tris.set(M ? [M[0] * a + M[4] * b + M[8] * c + M[12], M[1] * a + M[5] * b + M[9] * c + M[13], M[2] * a + M[6] * b + M[10] * c + M[14]] : [a, b, c], k * 3);
    });
    top.add(tris, false);
    if (/^(court|gate)_/.test(m.name)) sets.add(tris, /_grass$/.test(m.name));
  }
  const map = part("t56").px.data;
  let ground = 0, same = 0, onGrass = 0, lawnOnGrass = 0, offGrass = 0, lawnOffGrass = 0;
  for (let j = 0; j < box.h; j++) {
    for (let i = 0; i < box.w; i++) {
      const k = ((box.j0 + j) * LAWN_MAP.width + box.i0 + i) * 2, r = half(map[k]), lawn = half(map[k + 1]) > 0.5, q = j * box.w + i;
      if (r < NO_GROUND || top.top[q] === -Infinity) continue;
      ground++;
      if (Math.abs(r - top.top[q]) > SAME) continue;
      same++;
      if (sets.top[q] < top.top[q]) continue; // (not a set's copy on top)
      if (sets.grass[q] >= sets.top[q]) [onGrass, lawnOnGrass] = [onGrass + 1, lawnOnGrass + lawn];
      else [offGrass, lawnOffGrass] = [offGrass + 1, lawnOffGrass + lawn];
    }
  }
  // (measured 2027-01-01: 84% within 1 cm, the rest mostly the edges where its pieces meet; over its sets' copies, of
  // the texels on their grass 95% lawn, elsewhere 0.15%)
  assert.ok(same / ground > 0.8, `the top of its ground: ${same} of ${ground}`);
  assert.ok(lawnOnGrass / onGrass > 0.9, `lawn on its grass: ${lawnOnGrass} of ${onGrass}`);
  assert.ok(lawnOffGrass / offGrass < 0.01, `lawn off its grass: ${lawnOffGrass} of ${offGrass}`);
});

// The reference's outdoor space against the walk's (referenceSpace.ts), and its packs read as its viewer reads them
// (packCodec.ts), from the private backup of the reference and the local store's stage 38:
//   node --experimental-strip-types --test src/campus/referenceSpace.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { readPack } from "./packCodec.ts";
import { REF_TO_WALK, toWalk } from "./referenceSpace.ts";

const CAMPUS = `${homedir()}/.cache/hasu-campus/site-mirror-backup/site/preview/transitions/scene/campus`;
// (the main checkout's store: a worktree has none of its own)
const STAGE = [fileURLToPath(new URL("../../public/assets/live/stage/3d_stage_38.glb", import.meta.url)), `${homedir()}/github/hasu-web-reader/public/assets/live/stage/3d_stage_38.glb`].find(existsSync);
const skip = (!existsSync(`${CAMPUS}/index.json`) || !STAGE) && "no backup of the reference or no stage 38 here";

/** The reference's model `name` (the first of that name), its positions' bounds. */
function referenceBounds(index, name) {
  const m = index.meshes.find((x) => x.name === name);
  const [file] = index.packs[index.geometries[m.geo].pack];
  const { position } = readPack(new Uint8Array(gunzipSync(readFileSync(`${CAMPUS}/${file}`))), [m.geo]).get(m.geo);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < position.data.length; i += position.size) {
    for (let j = 0; j < 3; j++) {
      min[j] = Math.min(min[j], position.data[i + j]);
      max[j] = Math.max(max[j], position.data[i + j]);
    }
  }
  return { min, max };
}

/** The bounds in world space of stage 38's meshes under a node named `name` (its accessors' min and max, through the nodes' transforms). */
function stageBounds(name) {
  const b = readFileSync(STAGE), n = b.readUInt32LE(12), g = JSON.parse(b.subarray(20, 20 + n).toString("utf8"));
  const local = (node) => {
    if (node.matrix) return node.matrix;
    const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = node.scale ?? [1, 1, 1], [tx, ty, tz] = node.translation ?? [0, 0, 0];
    return [
      (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
      2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
      2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
      tx, ty, tz, 1,
    ];
  };
  const mul = (a, c) => Array.from({ length: 16 }, (_, k) => [0, 1, 2, 3].reduce((s, i) => s + a[(k % 4) + 4 * i] * c[i + 4 * Math.floor(k / 4)], 0));
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const walk = (i, parent, under) => {
    const node = g.nodes[i], m = mul(parent, local(node)), inside = under || node.name === name;
    if (inside && node.mesh !== undefined) {
      for (const prim of g.meshes[node.mesh].primitives) {
        const a = g.accessors[prim.attributes.POSITION];
        for (let c = 0; c < 8; c++) {
          const p = [0, 1, 2].map((j) => ((c >> j) & 1 ? a.max[j] : a.min[j]));
          for (let j = 0; j < 3; j++) {
            const v = m[j] * p[0] + m[4 + j] * p[1] + m[8 + j] * p[2] + m[12 + j];
            min[j] = Math.min(min[j], v);
            max[j] = Math.max(max[j], v);
          }
        }
      }
    }
    for (const c of node.children ?? []) walk(c, m, inside);
  };
  for (const r of g.scenes[g.scene ?? 0].nodes) walk(r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], false);
  return { min, max };
}

test("the reference's copies of stage 38 lie where ours do, by the shift", { skip }, () => {
  const index = JSON.parse(readFileSync(`${CAMPUS}/index.json`, "utf8"));
  // (two it left as they are: its outfield grass keeps its top and its extent, but its lowest part is reshaped, 0.6 m deeper)
  for (const [ours, theirs] of [["05_syokudo", "campus_05_syokudo"], ["Ground_outfield_bukatutou (batched)", "campus_Ground_outfield_bukatutou"]]) {
    const r = referenceBounds(index, theirs), s = stageBounds(ours);
    for (const k of ["min", "max"]) {
      const w = toWalk(...r[k]);
      [w.x, w.y, w.z].forEach((v, j) => assert.ok(Math.abs(v - s[k][j]) < 0.002, `${theirs} ${k}[${j}]: ${v} vs our ${ours}'s ${s[k][j]}`));
    }
  }
  assert.deepEqual(REF_TO_WALK, { x: 0, y: -1.28, z: 6.3 });
});

test("its packs: the club building and the dorm, each in nine pieces, with their models", { skip }, () => {
  const index = JSON.parse(readFileSync(`${CAMPUS}/index.json`, "utf8"));
  for (const name of ["club-details", "dorm-details"]) {
    const pieces = index.meshes.filter((m) => m.name === name);
    assert.equal(pieces.length, 9, name);
    const { position, index: corners } = (() => {
      const m = pieces[1], [file] = index.packs[index.geometries[m.geo].pack];
      return readPack(new Uint8Array(gunzipSync(readFileSync(`${CAMPUS}/${file}`))), [m.geo]).get(m.geo);
    })();
    assert.equal(corners.data.length / 3, index.geometries[pieces[1].geo].tris, `${name}'s triangles`);
    assert.ok(Math.max(...corners.data) < position.data.length / 3, `${name}'s corners in range`);
  }
});

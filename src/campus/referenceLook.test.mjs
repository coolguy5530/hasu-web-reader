// What of the reference's outdoor scene the walk draws and what of stage 38 it hides (referenceLook.ts), against the
// private backup of the reference and the local store's stage 38 where they're here:
//   node --experimental-strip-types --test src/campus/referenceLook.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { readPack } from "./packCodec.ts";
import { drawn, hiddenUnder, NOT_FLOOR, onFieldStage, REFERENCE_COPIES, STAGE38_KEPT, STAGE38_LEFT } from "./referenceLook.ts";
import { toWalk } from "./referenceSpace.ts";

const CAMPUS = `${homedir()}/.cache/hasu-campus/site-mirror-backup/site/preview/transitions/scene/campus`;
const STAGE = [fileURLToPath(new URL("../../public/assets/live/stage/3d_stage_38.glb", import.meta.url)), `${homedir()}/github/hasu-web-reader/public/assets/live/stage/3d_stage_38.glb`].find(existsSync);
const skip = (!existsSync(`${CAMPUS}/index.json`) || !STAGE) && "no backup of the reference or no stage 38 here";

test("drawn: not its sky, nor the story's sets it copied, and of stage 38's meshes only its moved 2nd hall", () => {
  assert.equal(drawn({ name: "sky", mat: "m1" }), false);
  assert.equal(drawn({ name: "court_road", mat: "m1" }), false);
  assert.equal(drawn({ name: "gate_brick", mat: "m1" }), false);
  assert.equal(drawn({ name: "live-theme", never: 1 }), false);
  assert.equal(drawn({ name: "campus_Ground_main", mat: "m1" }), false);
  assert.equal(drawn({ name: "campus_07_dainiongakudou", mat: "m1" }), true);
  for (const name of ["school-details", "chapel-details", "gym-details", "land", "land-under", "hedge", "water", "door-leaf-O7L", "prop-sedan", ""]) assert.equal(drawn({ name, mat: "m1" }), true, name);
});

test("its Bloom Garden Party only under the switch: its stage and open set, the festival, its stalls' props, the night's lights", () => {
  for (const name of ["live-set", "live-sceneC", "festival", "market-goods", "title", "prop-stall", "prop-lantern", "prop-lit", "fairy-lights"]) {
    assert.equal(drawn({ name, mat: "m1" }), false, name);
    assert.equal(drawn({ name, mat: "m1" }, true), true, `${name}, the switch on`);
  }
  assert.equal(drawn({ name: "live-sceneB", never: 1 }, true), false, "its closed curtain: never (fieldStage.ts's)");
  assert.equal(drawn({ name: "court_road", mat: "m1" }, true), false, "the story's sets stay the story ground's");
  assert.ok(onFieldStage(-189, 23), "the field stage's middle (the reference's space)");
  assert.ok(!onFieldStage(-80, 117), "the outdoor stage's");
});

test("hiddenUnder: stage 38's campus but the ground the reference keeps, the story ground's pieces and its sky", () => {
  const under = (group, name) => ["Sc_bg038_Gakuen_all_00", "Sc_bg038_Gakuen_all_00", group, name];
  assert.equal(hiddenUnder(under("tyuukei", "04_taikukan"), ["tyuukei", "04_taikukan"], false, false), true);
  assert.equal(hiddenUnder(under("tyuukei", "07_dainiongakudou"), ["tyuukei", "07_dainiongakudou"], false, false), true);
  assert.equal(hiddenUnder(under("tyuukei", "05_syokudo"), ["tyuukei", "05_syokudo"], false, false), false);
  assert.equal(hiddenUnder(under("ground", "Ground_outfield_grass"), ["ground", "Ground_outfield_grass"], false, false), false);
  assert.equal(hiddenUnder(under("ground", "Ground_outfield_base"), ["ground", "Ground_outfield_base"], false, false), true);
  // (the story ground's: it hides them itself)
  assert.equal(hiddenUnder(under("kousya", "kousya_bell"), ["kousya", "kousya_bell"], true, false), false);
  assert.equal(hiddenUnder(["Sc_bg038_Gakuen_all_00", "Sc_bg038_kousyaShadow"], null, false, true), false);
  // the show's stage at the school's front, its lights; not the walk's sky, the gate's dressing or the crowd
  assert.equal(hiddenUnder(["Fixtures", "Spot", "Spot_5_5", "MovingSpot_Base"], null, false, false), true);
  assert.equal(hiddenUnder(["ShadowWall_2512", "Sc_bg038_ShadowWall", "Sc_bg038_ShadowWall_L"], null, false, false), true);
  for (const root of STAGE38_LEFT) assert.equal(hiddenUnder([root, "x"], null, false, false), false, root);
});

test("NOT_FLOOR: what she walks through, not the ground under it", () => {
  for (const name of ["dorm-tufts", "hill-weeds", "stage-blossom", "water", "water-stream", "reed-bank"]) assert.ok(NOT_FLOOR.test(name), name);
  for (const name of ["land", "land-stream", "chapel-steps", "dorm-pool", "story-lakeside"]) assert.ok(!NOT_FLOOR.test(name), name);
});

test("the names kept are stage 38's and the reference's own, and its 2nd hall moved (+20.2, +0.18, +32.2) in the walk's space", { skip }, () => {
  const index = JSON.parse(readFileSync(`${CAMPUS}/index.json`, "utf8"));
  const theirs = new Set(index.meshes.map((m) => m.name));
  for (const name of STAGE38_KEPT) assert.ok(theirs.has(`campus_${name}`), `the reference keeps ${name}`);
  for (const name of REFERENCE_COPIES) assert.ok(theirs.has(name), name);
  const b = readFileSync(STAGE), n = b.readUInt32LE(12), g = JSON.parse(b.subarray(20, 20 + n).toString("utf8"));
  const ours = new Set(g.nodes.map((x) => x.name.replace(/ \(batched\)$/, "")));
  for (const name of STAGE38_KEPT) assert.ok(ours.has(name), `stage 38 has ${name}`);
  // the hall's least corner, theirs (in the walk's space) against ours
  const m = index.meshes.find((x) => x.name === "campus_07_dainiongakudou");
  const [file] = index.packs[index.geometries[m.geo].pack];
  const { position } = readPack(new Uint8Array(gunzipSync(readFileSync(`${CAMPUS}/${file}`))), [m.geo]).get(m.geo);
  const min = [Infinity, Infinity, Infinity];
  for (let i = 0; i < position.data.length; i += 3) for (let j = 0; j < 3; j++) min[j] = Math.min(min[j], position.data[i + j]);
  const w = toWalk(...min);
  // (ours: its model's accessor bounds through the nodes' placements, as referenceSpace.test.mjs reads them)
  const local = (x) => {
    const [qx, qy, qz, qw] = x.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = x.scale ?? [1, 1, 1], [tx, ty, tz] = x.translation ?? [0, 0, 0];
    return x.matrix ?? [
      (1 - 2 * (qy * qy + qz * qz)) * sx, 2 * (qx * qy + qz * qw) * sx, 2 * (qx * qz - qy * qw) * sx, 0,
      2 * (qx * qy - qz * qw) * sy, (1 - 2 * (qx * qx + qz * qz)) * sy, 2 * (qy * qz + qx * qw) * sy, 0,
      2 * (qx * qz + qy * qw) * sz, 2 * (qy * qz - qx * qw) * sz, (1 - 2 * (qx * qx + qy * qy)) * sz, 0,
      tx, ty, tz, 1,
    ];
  };
  const mul = (p, c) => Array.from({ length: 16 }, (_, k) => [0, 1, 2, 3].reduce((sum, i) => sum + p[(k % 4) + 4 * i] * c[i + 4 * Math.floor(k / 4)], 0));
  const ourMin = [Infinity, Infinity, Infinity];
  const walk = (i, parent) => {
    const x = g.nodes[i], mm = mul(parent, local(x));
    if (x.mesh !== undefined && /^07_dainiongakudou( \(batched\))?$/.test(x.name)) {
      for (const prim of g.meshes[x.mesh].primitives) {
        const a = g.accessors[prim.attributes.POSITION];
        for (let c = 0; c < 8; c++) {
          const q = [0, 1, 2].map((j) => ((c >> j) & 1 ? a.max[j] : a.min[j]));
          for (let j = 0; j < 3; j++) ourMin[j] = Math.min(ourMin[j], mm[j] * q[0] + mm[4 + j] * q[1] + mm[8 + j] * q[2] + mm[12 + j]);
        }
      }
    }
    for (const c of x.children ?? []) walk(c, mm);
  };
  for (const r of g.scenes[g.scene ?? 0].nodes) walk(r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const moved = [w.x - ourMin[0], w.y - ourMin[1], w.z - ourMin[2]];
  [20.2, 0.18, 32.2].forEach((v, j) => assert.ok(Math.abs(moved[j] - v) < 0.01, `moved[${j}] ${moved[j]} vs ${v}`));
});

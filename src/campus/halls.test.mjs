// The hall concerts' table and reaches (port plan item 23, halls.ts), measured again from the local store's stages
// and the reference's rooms where they're here:
//   node --experimental-strip-types --test src/campus/halls.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { brotliDecompressSync } from "node:zlib";
import { FIRST_HALL_FIGURE, HALLS, REACH_MARGIN, STAGE_NAMES, UNLIT, VENUE_FIGURE, areaReach, concertParts, figuresReach, hallIn, shifted } from "./halls.ts";
import { placeOf } from "./places.ts";

const STORE = `${homedir()}/github/hasu-web-reader/public/assets/live`;
const INTERIORS = `${homedir()}/.cache/hasu-campus/site-mirror-backup/site/preview/transitions/scene/interiors`;
const STAGE_CAMERAS = JSON.parse(readFileSync(new URL("../live/stageCameras.json", import.meta.url), "utf8"));
const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);

/** A GLB's JSON (the store's stages may be Brotli-encoded). */
function gltfJson(path) {
  let b = readFileSync(path);
  if (b.toString("latin1", 0, 4) !== "glTF") b = brotliDecompressSync(b);
  return JSON.parse(b.toString("utf8", 20, 20 + b.readUInt32LE(12)));
}

/** Each node's world matrix (column-major 4×4, glTF's). */
function worldMatrices(j) {
  const mul = (a, b) => {
    const o = new Array(16).fill(0);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return o;
  };
  const local = (n) => {
    if (n.matrix) return n.matrix;
    const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = n.scale ?? [1, 1, 1], [tx, ty, tz] = n.translation ?? [0, 0, 0];
    return [
      (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
      2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
      2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
      tx, ty, tz, 1,
    ];
  };
  const world = new Map();
  const walk = (i, parent) => {
    const m = mul(parent, local(j.nodes[i]));
    world.set(i, m);
    for (const c of j.nodes[i].children ?? []) walk(c, m);
  };
  for (const s of j.scenes[j.scene ?? 0].nodes) walk(s, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return world;
}

/** Where every node whose name starts with `prefix` is (its world position), as the walk reads a stage's figures. */
function figures(j, prefix) {
  const world = worldMatrices(j);
  return j.nodes.flatMap((n, i) => (n.name?.startsWith(prefix) && world.has(i) ? [{ x: world.get(i)[12], y: world.get(i)[13], z: world.get(i)[14] }] : []));
}

/** A mesh node's world bounds along z (its accessors' min and max through its world matrix; no rotation in these). */
function zBounds(j, name) {
  const world = worldMatrices(j);
  const i = j.nodes.findIndex((n) => n.name === name && n.mesh !== undefined);
  const m = world.get(i);
  const zs = j.meshes[j.nodes[i].mesh].primitives.flatMap((p) => {
    const a = j.accessors[p.attributes.POSITION];
    return [a.min, a.max].map(([x, y, z]) => m[2] * x + m[6] * y + m[10] * z + m[14]);
  });
  return [Math.min(...zs), Math.max(...zs)];
}

test("the 1st music hall: its four concerts in the reference's hall, unlit, no crowd", () => {
  const h = hallIn("music_hall");
  assert.equal(h.id, "hall1");
  assert.deepEqual(h.lives, ["fes-20231030", "fes-20231030-2", "fes-20231228", "fes-20240229"]);
  assert.deepEqual([h.lit.length, h.note, h.crowd], [0, UNLIT, false]);
  assert.equal(placeOf(h.place)?.kind, "room");
  for (const s of h.stages) assert.ok(STAGE_NAMES[s], `stage ${s} named`);
  assert.equal(hallIn("campus"), null);
  // every hall in a place of the table, once
  assert.equal(new Set(HALLS.map((x) => x.place)).size, HALLS.length);
  for (const x of HALLS) assert.ok(placeOf(x.place), x.place);
});

test("the 2nd music hall: its eight concerts, 竜胆祭 and Bloom Garden Party lit, its crowd's front block", () => {
  const h = hallIn("music_hall_2");
  assert.equal(h.id, "hall2");
  assert.equal(h.lives.length, 8);
  assert.deepEqual(h.lit, ["fes-20251031", "fes-20260330"]);
  assert.deepEqual([h.crowd, h.shift, h.reach], [true, 0, { crowd: "26", area: 0 }]);
  assert.equal(placeOf(h.place)?.kind, "room");
  for (const s of h.stages) assert.ok(STAGE_NAMES[s], `stage ${s} named`);
  // (a concert's lit list are its own: every lit concert is one of the hall's)
  for (const x of HALLS) for (const id of x.lit) assert.ok(x.lives.includes(id), id);
});

test("the off-campus venues: seven concerts at the six, each place its stage, none lit", () => {
  const venues = HALLS.filter((h) => placeOf(h.place)?.venue);
  assert.deepEqual(venues.map((h) => h.place), ["21", "23", "04", "02", "30", "36"]);
  assert.deepEqual(venues.flatMap((h) => h.lives).length, 7);
  for (const h of venues) {
    assert.deepEqual([h.stages, h.lit, h.shift, h.name], [[h.place], [], 0, placeOf(h.place).en]);
    assert.equal(placeOf(h.place).kind, "stage");
  }
  assert.deepEqual(hallIn("30").reach, { crowd: "30", area: 2 });
  assert.deepEqual(hallIn("21").reach, { figures: VENUE_FIGURE });
  assert.equal(hallIn("30").note, "No song lighting, crowd tracks or screens in the data");
});

test("areaReach: a block's seats with their axis offsets, 0.5 m round, x mirrored into three.js", () => {
  const layout = { areas: [{ area: 0, seats: [[1, -1, 5], [3, -1, 7]], axisOffset: [[-0.1, 0.1], [0, 0], [-0.2, 0.4]] }] };
  assert.deepEqual(areaReach(layout, 0, 0.5), { x0: -3.6, x1: -0.4, z0: 4.3, z1: 7.9, y: -1 });
  assert.equal(areaReach(layout, 1, 0.5), null);
});

test("figuresReach: the figures in front of the Stand camera, 0.5 m round, at their mean height", () => {
  const r = figuresReach([{ x: -1, y: -1, z: 5 }, { x: 2, y: -2, z: 10 }, { x: 9, y: 4, z: 20 }], 15);
  assert.deepEqual(r, { x0: -1.5, x1: 2.5, z0: 4.5, z1: 10.5, y: -1.5 });
  assert.equal(figuresReach([{ x: 0, y: 0, z: 20 }], 15), null);
  assert.deepEqual(shifted(r, 0.9), { ...r, z0: 5.4, z1: 11.4 });
});

test("concert stages: their own particles and clocks; song lighting only where the timelines are in the bundles", () => {
  assert.deepEqual([concertParts(false).lighting, concertParts(false).venueFx, concertParts(false).timed], [false, true, true]);
  assert.equal(concertParts(true).lighting, true);
  // (a song switches on the rest: LiveShow; the crowd follows the walk's toggle and the show)
  for (const k of ["dmx", "screens", "effects", "timelineProps", "crowd", "props"]) assert.equal(concertParts(true)[k], false, k);
});

const stage01 = `${STORE}/stage/3d_stage_01.glb`;
const stagesHere = hallIn("music_hall").stages.every((s) => existsSync(`${STORE}/stage/3d_stage_${s}.glb`));
test("the 1st hall's reach, measured again from its five stages' figures", { skip: !stagesHere && "no local store here" }, () => {
  const h = hallIn("music_hall");
  for (const s of h.stages) {
    const standZ = STAGE_CAMERAS[s].stand.position[2];
    near(standZ, 15.823);
    const r = figuresReach(figures(gltfJson(`${STORE}/stage/3d_stage_${s}.glb`), FIRST_HALL_FIGURE), standZ);
    for (const k of ["x0", "x1", "z0", "z1", "y"]) near(r[k], h.reach[k], 1e-3);
  }
});

const indexesHere = HALLS.every((h) => h.lives.every((id) => existsSync(`${STORE}/${id}/index.json`)));
test("each concert's index puts it on a version of its hall", { skip: !indexesHere && "no local store here" }, () => {
  for (const h of HALLS) {
    for (const id of h.lives) {
      const index = JSON.parse(readFileSync(`${STORE}/${id}/index.json`, "utf8"));
      assert.ok(h.stages.includes(index.stage.replace("3d_stage_", "")), `${id} on ${index.stage}`);
    }
  }
});

const hall = `${INTERIORS}/music_hall.glb`;
test("the reference's 1st hall is stage 01's hall 0.9 m on along z", { skip: !(existsSync(hall) && existsSync(stage01)) && "no reference backup or store here" }, () => {
  const [a0, a1] = zBounds(gltfJson(hall), "Sc_bg002_Hall01_cloth_R");
  const [b0, b1] = zBounds(gltfJson(stage01), "curtain_back");
  near(a0 - b0, hallIn("music_hall").shift, 1e-3);
  near(a1 - b1, hallIn("music_hall").shift, 1e-3);
});

const crowdHere = hallIn("music_hall_2").stages.every((s) => existsSync(`${STORE}/crowd/3d_stage_${s}_audience.json`));
test("the 2nd hall's front block is the same in its five stages' crowds", { skip: !crowdHere && "no local store here" }, () => {
  const [first, ...rest] = hallIn("music_hall_2").stages.map((s) => areaReach(JSON.parse(readFileSync(`${STORE}/crowd/3d_stage_${s}_audience.json`, "utf8")), 0, REACH_MARGIN));
  for (const r of rest) assert.deepEqual(r, first);
  // the floor right before the stage
  near(first.z0, 4.239); near(first.z1, 12.566);
});

const hall2 = [`${INTERIORS}/music_hall_2.glb`, `${INTERIORS}/music_hall_2_bgp.glb`, `${STORE}/stage/3d_stage_26.glb`, `${STORE}/stage/3d_stage_39.glb`];
test("the reference's 2nd hall is stage 26's space, its Bloom Garden Party dressing stage 39's", { skip: !hall2.every(existsSync) && "no reference backup or store here" }, () => {
  const [ref, bgp, s26, s39] = hall2.map(gltfJson);
  assert.deepEqual(zBounds(ref, "Sc_bg026_organ").map((z) => z.toFixed(3)), zBounds(s26, "Organ_1 (batched)").map((z) => z.toFixed(3)));
  assert.deepEqual(zBounds(bgp, "Sc_bg039_BGP_Logo_Neon").map((z) => z.toFixed(3)), zBounds(s39, "BGP_Logo_Panel_Neon").map((z) => z.toFixed(3)));
  assert.equal(hallIn("music_hall_2").shift, 0);
});

const venueFiles = HALLS.filter((h) => placeOf(h.place)?.venue).every((h) =>
  "figures" in h.reach ? existsSync(`${STORE}/stage/3d_stage_${h.place}.glb`) : existsSync(`${STORE}/crowd/3d_stage_${h.reach.crowd}_audience.json`));
test("each venue's reach, from its own figures or crowd: before the stage, short of her arrival, within 2 m of its floor", { skip: !venueFiles && "no local store here" }, () => {
  for (const h of HALLS.filter((x) => placeOf(x.place)?.venue)) {
    const r = "figures" in h.reach
      ? figuresReach(figures(gltfJson(`${STORE}/stage/3d_stage_${h.place}.glb`), h.reach.figures), STAGE_CAMERAS[h.place].stand.position[2])
      : areaReach(JSON.parse(readFileSync(`${STORE}/crowd/3d_stage_${h.reach.crowd}_audience.json`, "utf8")), h.reach.area, REACH_MARGIN);
    assert.ok(r, `${h.id} has a reach`);
    // (her arrival spot, places.ts spawn: within the inReach height of the reach's floor, so she can walk on into it)
    const spawn = placeOf(h.place).spawn;
    assert.ok(Math.abs(spawn.y - r.y) < 2, `${h.id}: reach y ${r.y.toFixed(2)} against her floor ${spawn.y}`);
    // (between the stage's front, z 0, and her arrival behind the audience, across the centre line she arrives on)
    assert.ok(r.x0 < 0 && r.x1 > 0 && r.z0 > 0 && r.z1 < spawn.z, `${h.id}: z ${r.z0.toFixed(2)}…${r.z1.toFixed(2)}, arriving at ${spawn.z}`);
  }
});

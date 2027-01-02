// The story's courtyard and gate laid on the campus (port plan item 27, storyGroundLook.ts):
//   node --experimental-strip-types --test src/campus/storyGround.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { coverAt, coverOf, cutGrounds, cutPiece, cutUnderPaving, daySkyAt, heightsOf, keyOf, listed, pieceOf, schoolShadow, split, trunkOf, unwalked, versionsOf, FRAMES, UNDER_COURTYARD, UNDER_GATE, SEAM } from "./storyGroundLook.ts";

test("the versions by month and hour (CampusStoryGround.VersionsOf)", () => {
  assert.deepEqual(versionsOf("spring", "Morning"), { courtyard: "ppadv139_courtyard", gate: "ppadv164_schoolgate_spring" });
  assert.deepEqual(versionsOf("springMar", "AfterSchool"), { courtyard: "ppadv153_courtyard_evening", gate: "ppadv164_schoolgate_spring" });
  assert.deepEqual(versionsOf("winterDec", "Lunch"), { courtyard: "ppadv157_courtyard_snow", gate: null });
  assert.deepEqual(versionsOf("winterFeb", "AfterSchool"), { courtyard: "ppadv153_courtyard_evening", gate: null });
  assert.deepEqual(versionsOf("autumn", "Lunch"), { courtyard: "ppadv139_courtyard", gate: "ppadv165_schoolgate_normal" });
  assert.deepEqual(versionsOf("winterFeb", "Night"), { courtyard: "ppadv154_courtyard_night", gate: "ppadv166_schoolgate_snow_night" });
  assert.deepEqual(versionsOf("spring", "Night"), { courtyard: "ppadv154_courtyard_night", gate: null });
  assert.equal(keyOf(versionsOf("winterDec", "Morning")), "ppadv157_courtyard_snow/38");
  assert.ok(daySkyAt("AfterSchool") && !daySkyAt("Night"));
});

test("stage 38's pieces by group and name (CampusStoryGround.PieceOf)", () => {
  const root = "Sc_bg038_Gakuen_all_00";
  assert.deepEqual(pieceOf([root, root, "seimon", "seimon_gate"]), ["seimon", "seimon_gate"]);
  // (GLTFLoader names the second of two like names with a suffix)
  assert.deepEqual(pieceOf([root, `${root}_1`, "kousya", "kousya_tile", "x"]), ["kousya", "kousya_tile"]);
  assert.deepEqual(pieceOf([root, root, "enkei"]), ["enkei", "enkei"]);
  assert.equal(pieceOf(["Sky_Moon", "sky"]), null);
  // (beside the inner root: the school's shadow cards, which go with the courtyard; not pieces)
  assert.equal(pieceOf(["3d_stage_38_1", root, "Sc_bg038_kousyaShadow"]), null);
  assert.ok(schoolShadow(["3d_stage_38_1", root, "Sc_bg038_kousyaShadow"]) && schoolShadow([root, "Sc_bg038_PillarShadow"]));
  assert.ok(!schoolShadow([root, "Sc_bg038_CurtainShadow", "curtain_L_1"]) && !schoolShadow([root, `${root}_1`, "kousya"]));
  assert.ok(listed(["snow_seimon", "snow_seimon002"], UNDER_COURTYARD) && !listed(["snow_seimon", "snow_seimon001"], UNDER_COURTYARD));
  assert.ok(listed(["snow_seimon", "snow_seimon002"], UNDER_GATE));
  assert.ok(!listed(["prop", "bush"], UNDER_GATE));
});

// a flat 4 m square of courtyard ground at y 0 over x, z 0..4
const square = [0, 0, 0, 4, 0, 0, 4, 0, 4, 0, 0, 0, 4, 0, 4, 0, 0, 4];

test("the courtyard's cover: its height on it, NaN off it", () => {
  const c = coverOf(square);
  assert.equal(coverAt(c, 2, 2), 0);
  assert.ok(Number.isNaN(coverAt(c, 7, 2)));
  assert.ok(Number.isNaN(coverAt(c, -50, 2)));
});

test("the cover with the steps' piece: its faces going down from the ground count, not its rails, lamp heads or walls", () => {
  // steps down to y −1 beside the square (x 6..9), a rail at y 2 over it, a lamp head far off, a wall at x 10
  const step = [6, -1, 0, 9, -1, 0, 9, -1, 3, 6, -1, 0, 9, -1, 3, 6, -1, 3];
  const rail = [1, 2, 0, 1.2, 2, 0, 1.2, 2, 4, 1, 2, 0, 1.2, 2, 4, 1, 2, 4];
  const lamp = [20, 0.5, 0, 20.5, 0.5, 0, 20.5, 0.5, 0.5];
  const wall = [10, 0, 0, 10, 3, 0, 10.01, 3, 3];
  const c = coverOf(square, [...step, ...rail, ...lamp, ...wall]);
  assert.ok(Math.abs(coverAt(c, 7.5, 1.5) + 1) < 1e-9, "the steps");
  assert.equal(coverAt(c, 1.1, 2), 0, "the ground under the rail, not the rail");
  assert.ok(Number.isNaN(coverAt(c, 20.2, 0.1)), "no lamp head with no ground near it");
  assert.ok(Number.isNaN(coverAt(c, 10, 1.5)), "no wall");
});

test("split: no edge longer than the seam, the same area, the winding kept", () => {
  const p = { pos: [0, 0, 0, 3, 0, 0, 0, 0, 3], nrm: [0, 1, 0, 0, 1, 0, 0, 1, 0], uv0: [0, 0, 1, 0, 0, 1], uv1: [0, 0, 1, 0, 0, 1], ind: [0, 2, 1] };
  const s = split(p, SEAM);
  let area = 0;
  for (let t = 0; t < s.ind.length; t += 3) {
    const [a, b, c] = [s.ind[t], s.ind[t + 1], s.ind[t + 2]].map((i) => s.pos.slice(i * 3, i * 3 + 3));
    for (const [u, v] of [[a, b], [b, c], [c, a]]) assert.ok(Math.hypot(u[0] - v[0], u[1] - v[1], u[2] - v[2]) <= SEAM + 1e-9);
    const cross = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    assert.ok(cross > 0); // (the original's winding: +y facing with indices 0, 2, 1)
    area += cross / 2;
  }
  assert.ok(Math.abs(area - 4.5) < 1e-9);
});

test("the gate's ground cut off the courtyard's: kept off it, paving kept where it lies on it", () => {
  const c = coverOf(square);
  // a strip from x 2 to x 8 at y 0.5 (over the courtyard's edge), and one at y 0.1 (paving on it)
  const strip = (y) => ({
    pos: [2, y, 1, 8, y, 1, 8, y, 3, 2, y, 3], nrm: Array(12).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)),
    uv0: Array(8).fill(0), uv1: Array(8).fill(0), ind: [0, 2, 1, 0, 3, 2],
  });
  const ground = cutPiece(strip(0.5), false, c);
  for (let t = 0; t < ground.ind.length; t += 3) {
    const off = [0, 1, 2].map((k) => ground.ind[t + k]).some((v) => Number.isNaN(coverAt(c, ground.pos[v * 3], ground.pos[v * 3 + 2])));
    assert.ok(off, "every kept triangle has a corner off the courtyard");
  }
  assert.ok(ground.ind.length > 0 && ground.ind.length < split(strip(0.5), SEAM).ind.length);
  const paving = cutPiece(strip(0.1), true, c);
  assert.equal(paving.ind.length, split(strip(0.1), SEAM).ind.length); // (all of it: on the courtyard's within 0.15 m, or off it)
  const high = cutPiece(strip(0.5), true, c);
  assert.equal(high.ind.length, ground.ind.length); // (0.5 m up isn't on it)
});

test("the courtyard's grass cut from under the gate's paving: dropped under it, plain across its edges (#860)", () => {
  // paving: x 2 to 8, z 0 to 4, 0.8 mm over the grass at y 0 (ppadv164's brick over ppadv139's grass)
  const paving = [2, 0.0008, 0, 8, 0.0008, 4, 8, 0.0008, 0, 2, 0.0008, 0, 2, 0.0008, 4, 8, 0.0008, 4];
  const at = heightsOf(paving);
  assert.equal(at(5, 2), 0.0008);
  assert.ok(Number.isNaN(at(1.9, 2)) && Number.isNaN(at(5, 4.1)), "exact at its edges, not a CELL raster");
  // grass in 2 m squares from x 0 to 10, z 0 to 4: x 0–2 and 8–10 off the paving, 2–8 under it (corners on its edges)
  const pos = [], ind = [];
  for (let x = 0; x <= 10; x += 2) for (const z of [0, 2, 4]) pos.push(x, 0, z);
  const v = (i, j) => i * 3 + j;
  for (let i = 0; i < 5; i++) for (let j = 0; j < 2; j++) ind.push(v(i, j), v(i + 1, j + 1), v(i + 1, j), v(i, j), v(i, j + 1), v(i + 1, j + 1));
  const n = pos.length / 3;
  const grass = { pos, nrm: Array(n * 3).fill(0).map((_, k) => (k % 3 === 1 ? 1 : 0)), uv0: Array(n * 2).fill(0), uv1: Array(n * 2).fill(0), ind };
  const { off, edge } = cutUnderPaving(grass, at);
  const xsOf = (p) => Array.from({ length: p.ind.length / 3 }, (_, t) => [0, 1, 2].map((k) => p.pos[p.ind[t * 3 + k] * 3]));
  // (squares x 0–2 and 8–10 touch the paving's edges at x 2 and 8: across them; none lies wholly off it)
  assert.equal(off.ind.length, 0);
  assert.equal(edge.ind.length / 3, 8, "the two edge columns' 8 triangles");
  for (const xs of xsOf(edge)) assert.ok(Math.min(...xs) < 2 || Math.max(...xs) > 8);
  // the 12 under it dropped; grass well under the paving (0.5 m, more than ON_IT) isn't what it covers
  const low = { ...grass, pos: pos.map((c, k) => (k % 3 === 1 ? -0.5 : c)) };
  assert.equal(cutUnderPaving(low, at).off.ind.length, ind.length);
});

test("cutGrounds (the worker's job, #964): the gate's pieces cut as cutPiece cuts them, the grass from under the paving kept", () => {
  const strip = (y) => ({
    pos: [2, y, 1, 8, y, 1, 8, y, 3, 2, y, 3], nrm: Array(12).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)),
    uv0: Array(8).fill(0), uv1: Array(8).fill(0), ind: [0, 2, 1, 0, 3, 2],
  });
  const tris = (p) => p.ind.flatMap((i) => p.pos.slice(i * 3, i * 3 + 3));
  // the courtyard's ground: x 0 to 5, z 0 to 4 at y 0; a grass square under the paving strip
  const courtyard = [0, 0, 0, 5, 0, 4, 5, 0, 0, 0, 0, 0, 0, 0, 4, 5, 0, 4];
  const grass = { pos: [3, 0, 1.5, 4, 0, 1.5, 4, 0, 2.5, 3, 0, 2.5], nrm: Array(12).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), uv0: Array(8).fill(0), uv1: Array(8).fill(0), ind: [0, 2, 1, 0, 3, 2] };
  const r = cutGrounds({ courtyard, steps: [], gate: [{ piece: strip(0.5), paving: false }, { piece: strip(0.1), paving: true }], grass: [grass] });
  const c = coverOf(courtyard);
  assert.deepEqual(tris(r.gate[0]), tris(cutPiece(strip(0.5), false, c)));
  assert.deepEqual(tris(r.gate[1]), tris(cutPiece(strip(0.1), true, c)));
  assert.equal(r.kept, (r.gate[0].ind.length + r.gate[1].ind.length) / 3);
  // (the paving lies 0.1 m over the grass: within ON_IT, so the grass under it goes)
  assert.equal(r.grass.length, 1);
  assert.equal(r.grass[0].off.ind.length + r.grass[0].edge.ind.length, 0);
  // no paving kept: the grass isn't cut
  assert.equal(cutGrounds({ courtyard, steps: [], gate: [{ piece: strip(0.5), paving: false }], grass: [grass] }).grass.length, 0);
});

test("the walk's copies of the sets leave out every piece FRAMES hides (scripts/make_campus_story_sets.py)", () => {
  const py = readFileSync(new URL("../../scripts/make_campus_story_sets.py", import.meta.url), "utf8");
  const list = (src) => [...src.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const gate = list(py.match(/^GATE = \[([^\]]*)\]/m)[1]);
  for (const path of [...FRAMES.gate.hide, "sky"]) assert.ok(gate.includes(path), `the gate sets' copies keep ${path}`);
  for (const id of ["ppadv164_schoolgate_spring", "ppadv165_schoolgate_normal", "ppadv166_schoolgate_snow_night"]) {
    assert.match(py, new RegExp(`"${id}": GATE,`), `${id} cut as GATE`);
  }
  assert.ok(list(py.match(/"ppadv154_courtyard_night": \[([^\]]*)\]/)[1]).includes("sky"), "the night courtyard's sky left out");
  for (const id of ["ppadv139_courtyard", "ppadv153_courtyard_evening", "ppadv154_courtyard_night", "ppadv157_courtyard_snow"]) {
    const own = list(py.match(new RegExp(`"${id}": \\[([^\\]]*)\\]`))[1]);
    for (const path of FRAMES.courtyard.hide) assert.ok(own.includes(path), `${id}'s copy keeps ${path}`);
  }
});

test("what a laid set leaves out of what's walked into", () => {
  assert.ok(unwalked("sky"));
  assert.ok(unwalked("trees/sakura/sakura_R"));
  assert.ok(unwalked("trees/sakura/sakura_trunk_R"), "a tree's wood too (its crown's branches with it): trunkOf");
  assert.ok(!unwalked("trees/groves_A/groves_C"));
  assert.ok(!unwalked("ground/grass"));
});

test("a laid set's trunks, which stop her apart from what's walked into", () => {
  assert.ok(trunkOf("trees/sakura/sakura_trunk_R", "Sc_ppadv000_SchoolGate_Wood"));
  assert.ok(trunkOf("trees/tree_side/Tree_bg55/Branch_43", "Sc_ppadv000_Courtyard_Wood_ev"));
  assert.ok(!trunkOf("trees/sakura/sakura_R", "Sc_ppadv000_SchoolGate_Sakura"));
  assert.ok(!trunkOf("trees/sakura/sakura_trunk_R", ""), "a material without its name (gamePropMaterial kept none before #1038)");
  assert.ok(!trunkOf("ground/wood_deck", "Sc_ppadv000_Courtyard_Wood"));
});

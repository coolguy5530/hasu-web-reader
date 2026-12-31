// The story's courtyard and gate laid on the campus (port plan item 27, storyGroundLook.ts):
//   node --experimental-strip-types --test src/campus/storyGround.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { coverAt, coverOf, cutPiece, daySkyAt, keyOf, listed, pieceOf, schoolShadow, split, unwalked, versionsOf, UNDER_COURTYARD, UNDER_GATE, SEAM } from "./storyGroundLook.ts";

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

test("what a laid set leaves out of what's walked into", () => {
  assert.ok(unwalked("sky", "Sc_ppadv000_Courtyard_Sky"));
  assert.ok(unwalked("trees/sakura/sakura_leaf", "Sc_ppadv000_SchoolGate_Sakura"));
  assert.ok(!unwalked("trees/sakura/trunk", "Sc_ppadv000_SchoolGate_Wood"));
  assert.ok(!unwalked("trees/groves_A/hedge", "Sc_ppadv000_SchoolGate_Tree"));
  assert.ok(!unwalked("ground/grass", "Sc_ppadv000_Courtyard_Grass"));
});

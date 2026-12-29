// Unity's Quaternion.Slerp(Unclamped) and the helper bones it drives (subBoneController.ts, #428).
// node --experimental-strip-types --test src/engine/subBoneController.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareSubBone, slerp, solveSubBone } from "./subBoneController.ts";

const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const rad = Math.PI / 180;
const aboutX = (deg) => [Math.sin((deg * rad) / 2), 0, 0, Math.cos((deg * rad) / 2)];
const angleX = (q) => (2 * Math.atan2(q[0], q[3])) / rad;
const IDENTITY = [0, 0, 0, 1];

test("a normalized lerp within about 36.4° (|a·b| ≥ 0.95), a true slerp beyond", () => {
  near(angleX(slerp(IDENTITY, aboutX(34.24), -1)), -31.48, 0.01);
  near(angleX(slerp(IDENTITY, aboutX(34.24), 2)), 65.72, 0.01); // and overshoots for t > 1
  near(angleX(slerp(IDENTITY, aboutX(60), -1)), -60, 1e-9);
  near(angleX(slerp(IDENTITY, aboutX(60), 0.25)), 15, 1e-9);
  near(angleX(slerp(IDENTITY, aboutX(30), 0.5)), 15, 1e-9); // the lerp's midpoint is the slerp's
  // b on the far side is flipped first (shortest path)
  near(angleX(slerp(IDENTITY, aboutX(30).map((x) => -x), 0.5)), 15, 1e-9);
});

test("Unity's LArmRoll / LArmRollHalf for a 34.24° upper-arm twist (Unity 2022.3.62f2, 2026-12-22)", () => {
  const rest = (mag) => prepareSubBone({
    def: ["twist", "LArm", "LArmRoll", mag, 0, 0, 0, 0],
    initMain: IDENTITY, initSub: IDENTITY, initPos: [0, 0, 0], mainRight: [1, 0, 0],
  });
  near(angleX(solveSubBone(rest(-1), aboutX(34.24)).rotation), -31.48, 0.01);
  near(angleX(solveSubBone(rest(-0.5), aboutX(34.24)).rotation), -16.38, 0.01);
});

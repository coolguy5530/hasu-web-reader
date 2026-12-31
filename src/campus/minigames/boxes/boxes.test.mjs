// The boxes' place (boxParts.ts, and its staging from the story): node --experimental-strip-types --test src/campus/minigames/boxes/boxes.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { StoryScene } from "../storyScene.ts";
import { SWING } from "../boxRules.ts";
import { boxView, bearingDeg, fits, STACK_AT, STAND_AT, VIEW_ASPECT, VIEW_FOV, CARRY_BY } from "./boxParts.ts";

const scene = (slug) => new StoryScene(JSON.parse(readFileSync(new URL(`../../../../public/data/scenarios/${slug}.json`, import.meta.url))));

// ---------------------------------------------------------------- the staging, as the Unity walk read it

test("boxes: the scene's room, its boxes and the helpers", () => {
  const s = scene("104-ep1-part17");
  const set = s.props(0, 999);
  for (const id of ["ppadv202_kahoroom", "ppadv203_kahoroom_desk", "ppadv204_kahoroom_chair"]) assert.ok(set.some((p) => p.id === id), id);
  assert.equal(set.filter((p) => p.id === "ppadv320_cardboard").length, 5, "the five boxes already in her room");
  const carried = s.itemOf("さやか", "cardboard_sa");
  assert.equal(carried.id, "ppadv320_cardboard");
  assert.deepEqual(carried.scale, [0.65, 0.65, 0.65]);
  assert.equal(carried.bone, "RightHand");
  // (they come in at turn 9, her room 0.3 m further back than turn 0's: by her door, x -2.85, once moved into turn 0's)
  const room = (t) => s.props(t, 999).find((p) => p.id === "ppadv202_kahoroom").position;
  assert.deepEqual([room(0)[2], room(9)[2]], [0.3, -0]);
  assert.deepEqual(s.placeOf("さやか", 9, 99).position, [-2.85, -1.25, -0.85]);
  assert.deepEqual(s.placeOf("瑠璃乃", 9, 99).position, [-2.85, -1.25, -0.15]);
  assert.equal(s.itemOf("瑠璃乃", "cardboard_ru").id, "ppadv320_cardboard");
  // the double box: Sayaka's in 104-ep3-part8
  assert.equal(scene("104-ep3-part8").itemOf("さやか", "cardboard_sa").id, "ppadv365_cardboard_doble");
});

test("boxes: the lift takes its load up 2.0 s in, the put lays it down 2.5 s in", () => {
  const lift = scene("103-ep1-part2");
  assert.equal(lift.soundAt(35, "se_adv_materials_lift_0001") - lift.motionAt(35, "梢", "mot_00_02160"), 2);
  // (104-ep4-part1 sets its box down in its first turn's lead-in, on the lead-in's own clock)
  const put = scene("104-ep4-part1");
  assert.equal(put.motionAt(0, "梢", "mot_00_02161"), null, "not in the line's events");
  assert.equal(put.soundAt(0, "se_adv_materials_put_0002", true) - put.motionAt(0, "梢", "mot_00_02161", true), 2.5);
});

// ---------------------------------------------------------------- the camera (hasu-campus #205)

/** The boxes at the scene's scale (measured from their GLBs: across, up, deep). */
const SIZE = { single: [0.49, 0.28, 0.36], double: [0.55, 0.56, 0.45] };
const FLOOR = STAND_AT[1];
const v = (a) => new THREE.Vector3(...a);

/**
 * Her, facing `yaw` (°), as boxes the camera mustn't see the marker through: her body (0.5 m across and deep, 1.6 m
 * tall) and the box held out in front of her chest (a double, the bigger, its middle 0.4 m out and 1 m up). Wider than
 * her, so a miss here is a miss on screen.
 */
function her(yaw) {
  const r = (yaw * Math.PI) / 180;
  const f = [Math.sin(r), Math.cos(r)];
  const body = new THREE.Box3(v([STAND_AT[0] - 0.25, FLOOR, STAND_AT[2] - 0.25]), v([STAND_AT[0] + 0.25, FLOOR + 1.6, STAND_AT[2] + 0.25]));
  const c = v([STAND_AT[0] + f[0] * 0.4, FLOOR + 1.0, STAND_AT[2] + f[1] * 0.4]);
  const half = Math.max(SIZE.double[0], SIZE.double[2]) / 2;
  const held = new THREE.Box3(c.clone().sub(v([half, SIZE.double[1] / 2, half])), c.clone().add(v([half, SIZE.double[1] / 2, half])));
  return [body, held];
}

/** Every marker the round can show on a stack: each height it can stand at, across its sweep, its top's middle. */
function markers(stack) {
  const [w, h] = stack === 0 ? SIZE.single : SIZE.double;
  const out = [];
  for (let n = 0; n < fits(h); n++) {
    for (let k = -10; k <= 10; k++) {
      out.push({ n, at: v([STACK_AT[stack][0] + (k / 10) * SWING * w, FLOOR + n * h + 0.02, STACK_AT[stack][2]]) });
    }
  }
  return out;
}

/** How many of a stack's markers are behind her from a camera (eye per marker height). */
function hidden(stack, eyeFor) {
  const yaw = bearingDeg(STAND_AT, STACK_AT[stack]);
  const boxes = her(yaw);
  let n = 0;
  for (const m of markers(stack)) {
    const eye = eyeFor(m.n);
    const to = m.at.clone().sub(eye);
    const ray = new THREE.Ray(eye, to.clone().normalize());
    if (boxes.some((b) => {
      const hit = ray.intersectBox(b, new THREE.Vector3());
      return hit && hit.distanceTo(eye) < to.length();
    })) n++;
  }
  return n;
}

/** The Unity walk's camera: its follow camera at pitch 28, 1.7 m from her head (1.35 m up), turned halfway to her facing. */
function unityEye(stack) {
  const fy = (bearingDeg(STAND_AT, STACK_AT[stack]) / 2) * Math.PI / 180, p = (28 * Math.PI) / 180;
  const head = v([STAND_AT[0], FLOOR + 1.35, STAND_AT[2]]);
  return head.add(v([-Math.sin(fy) * Math.cos(p), Math.sin(p), -Math.cos(fy) * Math.cos(p)]).multiplyScalar(1.7));
}

test("boxes: the Unity walk's camera lost the marker behind her (#205)", () => {
  for (const s of [0, 1]) {
    const n = hidden(s, () => unityEye(s));
    assert.ok(n > 0, `stack ${s}: ${n} hidden`);
  }
});

test("boxes: nothing of hers is ever in front of the marker", () => {
  for (const s of [0, 1]) {
    // (every height on that stack, with the other stack at every height it can stand at: the camera rises with the taller)
    const otherHeight = s === 0 ? SIZE.double[1] : SIZE.single[1];
    for (let other = 0; other < fits(otherHeight); other++) {
      const n = hidden(s, (h) => {
        const tops = [0, 0];
        tops[s] = h * (s === 0 ? SIZE.single[1] : SIZE.double[1]);
        tops[1 - s] = other * otherHeight;
        return v(boxView(s, tops).eye);
      });
      assert.equal(n, 0, `stack ${s}, the other ${other} high`);
    }
  }
});

test("boxes: the marker's sweep and both stacks' tops are in the picture, on a phone held upright too", () => {
  // (Unity's frame is left-handed and three's right-handed: a mirror, which keeps what's inside a frustum inside)
  const cam = new THREE.PerspectiveCamera(VIEW_FOV, VIEW_ASPECT, 0.05, 100);
  const inside = (p) => {
    const q = p.clone().project(cam);
    return Math.abs(q.x) <= 1 && Math.abs(q.y) <= 1 && q.z < 1;
  };
  for (const s of [0, 1]) {
    const [w, h, d] = s === 0 ? SIZE.single : SIZE.double;
    for (let n = 0; n < fits(h); n++) {
      for (let m = 0; m < fits(s === 0 ? SIZE.double[1] : SIZE.single[1]); m++) {
        const tops = [0, 1].map((i) => (i === s ? n * h : m * (i === 0 ? SIZE.single[1] : SIZE.double[1])));
        const view = boxView(s, tops);
        cam.position.copy(v(view.eye));
        cam.lookAt(v(view.at));
        cam.updateMatrixWorld(true);
        // the marker's corners at each end of its sweep
        for (const k of [-1, 1]) {
          for (const [cx, cz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
            const p = v([STACK_AT[s][0] + k * SWING * w + (cx * w) / 2, FLOOR + n * h + 0.02, STACK_AT[s][2] + (cz * d) / 2]);
            assert.ok(inside(p), `stack ${s} at ${n}: the marker's corner ${p.toArray().map((x) => x.toFixed(2))}`);
          }
        }
        // the other stack's top
        const o = 1 - s;
        assert.ok(inside(v([STACK_AT[o][0], FLOOR + tops[o], STACK_AT[o][2]])), `stack ${o}'s top`);
      }
    }
  }
});

test("boxes: a full stack is carried clear of her, the other stack and the bed", () => {
  const to = STACK_AT.map((at, i) => at.map((x, k) => x + CARRY_BY[i][k]));
  // (the bed from z 0.62, x -0.86 to 1.23: the singles' slide towards its foot stays left of it)
  assert.ok(to[0][0] + SIZE.single[0] / 2 < -0.86 || to[0][2] - SIZE.single[2] / 2 < 0.62);
  assert.ok(Math.abs(to[1][0] - STAND_AT[0]) > 0.5);
  assert.equal(fits(SIZE.single[1]), 8);
  assert.equal(fits(SIZE.double[1]), 4);
});

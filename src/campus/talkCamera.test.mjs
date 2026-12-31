// The talk camera (talkCamera.ts, the Unity walk's TalkCamera): Unity's math, the story camera, the turn and the blends:
//   node --experimental-strip-types --test src/campus/talkCamera.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  BLEND_S, DOF_DEFAULT, HEAD, StoryCamera, TalkCamera, arc, canWatch, segmentHitsBody, cameraFromThree, cameraToThree, euler, fovBetween, inFrame, toCampus, toUnity,
  turnTowardYou, turnsFrom,
} from "./talkCamera.ts";

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const near = (a, b, eps = 1e-5, what = "") => assert.ok(a.distanceTo(b) < eps, `${what} ${a.toArray().map((n) => n.toFixed(4))} vs ${b.toArray()}`);
const fwd = (q) => V(0, 0, 1).applyQuaternion(q);

test("Unity's Quaternion.Euler: yaw turns forward to the right, pitch down, Z then X then Y", () => {
  near(fwd(euler([0, 90, 0])), V(1, 0, 0));
  near(fwd(euler([90, 0, 0])), V(0, -1, 0));
  const q = euler([30, 45, 10]);
  const z = euler([0, 0, 10]), x = euler([30, 0, 0]), y = euler([0, 45, 0]);
  near(fwd(q), fwd(y.clone().multiply(x).multiply(z)));
  near(V(1, 0, 0).applyQuaternion(q), V(1, 0, 0).applyQuaternion(y.multiply(x).multiply(z)));
});

test("a Unity camera as a three camera in the walk's space (x mirrored), and back", () => {
  // a Unity camera looks down its +z: yawed 90° it looks along Unity's +x, the walk's −x
  for (const [deg, look] of [[[0, 0, 0], V(0, 0, 1)], [[0, 90, 0], V(-1, 0, 0)], [[90, 0, 0], V(0, -1, 0)]]) {
    const q3 = cameraToThree(euler(deg));
    near(V(0, 0, -1).applyQuaternion(q3), look, 1e-5, `looking ${deg}`);
    near(V(0, 1, 0).applyQuaternion(q3), toUnity(V(0, 1, 0).applyQuaternion(euler(deg))), 1e-5, `up ${deg}`);
    const back = cameraFromThree(q3), q = euler(deg);
    assert.ok(Math.abs(Math.abs(back.dot(q)) - 1) < 1e-6);
  }
  // a pitched, rolled camera: its right stays its right
  const q = euler([20, -35, 15]);
  near(V(1, 0, 0).applyQuaternion(cameraToThree(q)), toUnity(V(1, 0, 0).applyQuaternion(q)));
});

test("the transform, and the turn that keeps you on your side", () => {
  // the story has her at (2, 0, 0) facing −x toward you at (1, 0, 0); on the campus she's at (10, 0, 10), you 3 m to her +z
  const turn = turnTowardYou(V(2, 0, 0), 270, V(1, 0, 0), 0);
  assert.equal(turn, 90);
  near(toCampus(V(1, 0, 0), V(2, 0, 0), V(10, 0, 10), turn), V(10, 0, 11));
  // without you: her facing pointed at you
  assert.equal(turnTowardYou(V(0, 0, 0), 180, null, 90), 270);
  // the turns tried: the first, then ±15° round to 180°
  const turns = [...turnsFrom(10)];
  assert.deepEqual(turns.slice(0, 5), [10, 25, 355, 40, 340]);
  assert.equal(turns.length, 24);
  assert.equal(turns.at(-1), 190);
});

test("the blends: an arc round the pair, FOV even in tan(FOV/2)", () => {
  const a = V(0, 2, -4), b = V(0, 1.4, 4), pivot = V(0, 1.4, 0);
  near(arc(a, b, pivot, 0), a);
  near(arc(a, b, pivot, 1), b);
  const mid = arc(a, b, pivot, 0.5);
  assert.ok(Math.abs(Math.hypot(mid.x, mid.z) - 4) < 1e-6, "round the pivot, not through it");
  assert.ok(Math.abs(mid.y - 1.7) < 1e-6);
  assert.ok(Math.abs(fovBetween(10, 45, 0) - 10) < 1e-9 && Math.abs(fovBetween(10, 45, 1) - 45) < 1e-9);
  const t = (f) => Math.tan((f * Math.PI) / 360);
  assert.ok(Math.abs(t(fovBetween(10, 45, 0.5)) - (t(10) + t(45)) / 2) < 1e-9);
  assert.ok(inFrame(V(0, 1.4, 4), euler([0, 180, 0]), 10, 16 / 9, V(0, 1.4, 0)));
  assert.ok(!inFrame(V(0, 1.4, 4), euler([0, 0, 0]), 10, 16 / 9, V(0, 1.4, 0)), "behind it");
});

test("the story camera: a cut, a move sought into, eases, a zoom, a turn and the depth of field", () => {
  const cam = new StoryCamera();
  const turns = [];
  cam.onTurn = (cid, yaw) => turns.push([cid, yaw]);
  cam.cut({
    c: [0, 1, -5, 0, 0, 0, 10], d: [3, 50, 5.6],
    ev: [[1, "m", [2, 1, -5], 2, 1], [0, "m", [0, 1, -3], 1, 0, [0, 1, -4], 0.5], [0.5, "z", 20, 1, 0], [2, "t", 1031, 90], [1, "d", [4, 50, 5.6], 1]],
  });
  cam.advance(0);
  // the move begun 0.5 s before the line, from (0, 1, −4): OutQuad at 0.5 of 1 s
  near(cam.position, V(0, 1, -4 + 0.75));
  assert.equal(cam.fov, 10);
  assert.deepEqual(cam.dof, [3, 50, 5.6]);
  cam.advance(0.5);
  near(cam.position, V(0, 1, -3), 1e-5, "the first move done");
  cam.advance(0.5);
  // the second move (Linear, 2 s) just begun from where the first left it
  near(cam.position, V(0, 1, -3));
  assert.ok(Math.abs(cam.fov - (10 + 10 * 0.75)) < 1e-9, "OutQuad zoom halfway");
  cam.advance(1);
  near(cam.position, V(1, 1, -3 + (-5 + 3) * 0.5));
  assert.deepEqual(turns, [[1031, 90]]);
  assert.ok(Math.abs(cam.dof[0] - 4) < 1e-9);
  cam.advance(1);
  near(cam.position, V(2, 1, -5));
  // a cut: back to its shot
  cam.cut({ c: [0, 0, 0, 0, 90, 0, 30], d: 0 });
  cam.advance(0);
  near(fwd(cam.rotation), V(1, 0, 0));
  assert.equal(cam.dofOn, false);
});

/** One of the talk, in Unity's space. */
function actor(at, yaw) {
  const a = { p: at.clone(), y: yaw, want: yaw, go: false, at: () => a.p.clone(), yaw: () => a.y, face: (w) => { a.want = w; }, put: (p, w) => { a.p.copy(p); a.y = w; }, head: () => a.p.clone().add(V(0, HEAD, 0)), moving: () => a.go };
  return a;
}

/** A talk of two lines: her (1032) at the story's origin facing −z toward you (1031) 1 m off; its cameras 6 m to either side. */
function talk() {
  const p = { 1032: [0, 0, 0, 180], 1031: [0, 0, -1, 0] };
  return {
    p: 0, l: 1,
    lines: [
      ["一", null, null, 1032, {}, null, { c: [6, 1.4, -0.5, 0, -90, 0, 10], p, d: 0 }],
      ["二", null, null, 1031, {}, null, { c: [-6, 1.4, -0.5, 0, 90, 0, 10], p: { ...p, 1031: [0, 0, -1, 30] }, d: 0, ev: [[0.5, "t", 1032, 150]] }],
    ],
  };
}

const openHost = (blocked = () => false) => ({ blocked, crowded: () => false, occluded: () => null, floor: (p) => V(p.x, 0, p.z), aspect: () => 16 / 9, firstHit: () => null });
const pose = () => ({ position: V(0, 2, -6), rotation: euler([10, 0, 0]), fov: 45 });

test("a talk placed: you on your side, stepping to your story place, the camera blended in and out", () => {
  // her at (10, 0, 10), you 2 m to her −x
  const her = actor(V(10, 0, 10), 90), you = actor(V(8, 0, 10), 90);
  const cam = new TalkCamera(openHost());
  const camera = pose();
  assert.ok(cam.begin(her, 1032, you, 1031, talk(), camera));
  assert.equal(cam.turn, 90);
  assert.equal(cam.turned, false);
  assert.equal(cam.clearLines, 2);
  near(cam.youAt, V(9, 0, 10), 1e-5, "your story place: 1 m from her toward where you were");
  // the blend: from the follow camera, to the story's camera through the transform
  const follow = pose();
  cam.frame(0, follow);
  near(follow.position, V(0, 2, -6));
  for (let t = 0; t < BLEND_S; t += 0.1) cam.frame(0.1, follow);
  near(you.p, V(9, 0, 10));
  near(follow.position, toCampus(V(6, 1.4, -0.5), V(0, 0, 0), V(10, 0, 10), 90), 1e-5, "the first shot");
  assert.equal(follow.fov, 10);
  // she faces you, you her, as the story turns you
  assert.equal(her.y, 180 + 90);
  // the next line: its shot, its turn half a second in
  cam.line(1);
  cam.frame(0, follow);
  near(follow.position, toCampus(V(-6, 1.4, -0.5), V(0, 0, 0), V(10, 0, 10), 90));
  assert.equal(you.y, 30 + 90);
  cam.frame(0.6, follow);
  assert.equal(her.y, 150 + 90);
  // bye: the follow camera's yaw from you to her, then the blend back to where it puts the camera
  const yaw = cam.end(follow);
  assert.ok(Math.abs(yaw - 90) < 1e-6);
  const back = pose();
  cam.frame(0, back);
  near(back.position, toCampus(V(-6, 1.4, -0.5), V(0, 0, 0), V(10, 0, 10), 90), 1e-5, "blending out from where the story left it");
  for (let t = 0; t < BLEND_S + 0.05; t += 0.1) {
    const p = pose();
    cam.frame(0.1, p);
    if (!cam.active) near(p.position, V(0, 2, -6));
  }
  assert.equal(cam.active, false);
});

test("a wall in the way of the first turn: the nearest 15° step that clears every line", () => {
  // a wall on the plane z = 8 (the walk's Unity space): the first turn's first shot (at z 4) stands beyond it
  const wall = (a, b) => (a.z - 8) * (b.z - 8) < 0;
  const her = actor(V(10, 0, 10), 90), you = actor(V(8, 0, 10), 90);
  const cam = new TalkCamera(openHost(wall));
  assert.ok(cam.begin(her, 1032, you, 1031, talk(), pose()));
  assert.equal(cam.turned, true);
  assert.equal(cam.clearLines, 2);
  const shot = (c) => toCampus(V(...c), V(0, 0, 0), V(10, 0, 10), cam.turn);
  for (const c of [[6, 1.4, -0.5], [-6, 1.4, -0.5]]) assert.ok(shot(c).z > 8, `turn ${cam.turn}: ${shot(c).z.toFixed(2)}`);
  assert.equal(cam.turn, 165, "the nearest that clears both, in the order tried (90, 105, 75 … 150, 30, 165)");
});

test("not where a line has no shot, or neither of you is shown: the walk's talk view", () => {
  const her = actor(V(0, 0, 0), 0), you = actor(V(0, 0, -2), 0);
  const t = talk();
  t.lines[1] = t.lines[1].slice(0, 6);
  assert.equal(new TalkCamera(openHost()).begin(her, 1032, you, 1031, t, pose()), false);
  assert.equal(new TalkCamera(openHost()).begin(her, 1040, you, 1041, talk(), pose()), false);
});

test("where the story doesn't show you, you step beside her outside every shot", () => {
  const t = talk();
  for (const l of t.lines) delete l[6].p[1031];
  const her = actor(V(0, 0, 0), 0), you = actor(V(0, 0, -3), 0);
  const cam = new TalkCamera(openHost());
  assert.ok(cam.begin(her, 1032, you, 1031, t, pose()));
  const at = cam.youAt;
  assert.ok(at && Math.abs(Math.hypot(at.x, at.z) - 1.1) < 1e-6, "1.1 m from her");
  // in neither shot
  for (const l of t.lines) {
    const c = toCampus(V(...l[6].c.slice(0, 3)), V(0, 0, 0), V(0, 0, 0), cam.turn);
    const r = euler([0, cam.turn, 0]).multiply(euler(l[6].c.slice(3, 6)));
    assert.ok(!inFrame(c, r, 10, 16 / 9, at.clone().add(V(0, HEAD, 0))));
  }
});

test("an occluder over a face (the leaves, the light strings) turns the talk as a wall does", () => {
  const leaves = (face, eye) => ((eye.z - 8) * (face.z - 8) < 0 ? 1 : null);
  const her = actor(V(10, 0, 10), 90), you = actor(V(8, 0, 10), 90);
  const cam = new TalkCamera({ ...openHost(), occluded: leaves });
  assert.ok(cam.begin(her, 1032, you, 1031, talk(), pose()));
  assert.equal(cam.turned, true);
  assert.equal(cam.turn, 165);
});

test("a body in the way: an upright cylinder, entered or started in", () => {
  // from (0, 1.4, 0) to (0, 1.4, 10) past a body at (0, 0, 5)
  assert.ok(Math.abs(segmentHitsBody(V(0, 1.4, 0), V(0, 1.4, 10), V(0, 0, 5), 1.52, 0.25) - 4.75) < 1e-9);
  assert.equal(segmentHitsBody(V(0, 1.4, 0), V(0, 1.4, 10), V(1, 0, 5), 1.52, 0.25), null, "beside it");
  assert.equal(segmentHitsBody(V(0, 1.8, 0), V(0, 1.8, 10), V(0, 0, 5), 1.52, 0.25), null, "over her head");
  assert.equal(segmentHitsBody(V(0, 1.4, 0), V(0, 1.4, 4), V(0, 0, 5), 1.52, 0.25), null, "short of it");
  assert.equal(segmentHitsBody(V(0, 1.4, 5), V(0, 1.4, 10), V(0, 0, 5), 1.52, 0.25), 0, "inside it");
});

test("something still in the way is pulled in front of, the FOV widened to keep her size", () => {
  const her = actor(V(10, 0, 10), 90), you = actor(V(8, 0, 10), 90);
  // someone 2 m from each head toward the camera
  const cam = new TalkCamera({ ...openHost(), firstHit: (head, c) => (head.distanceTo(c) > 2 ? 2 : null) });
  assert.ok(cam.begin(her, 1032, you, 1031, talk(), pose()));
  const p = pose();
  for (let t = 0; t < BLEND_S + 0.05; t += 0.1) cam.frame(0.1, p);
  assert.ok(cam.pulledIn);
  const story = toCampus(V(6, 1.4, -0.5), V(0, 0, 0), V(10, 0, 10), 90);
  const head = her.head();
  // 0.15 m short of it, along the line to whichever head that brings nearer
  const d = p.position.distanceTo(head), was = story.distanceTo(head);
  assert.ok(d < was && Math.abs(d - 1.85) < 0.6, `${d.toFixed(2)} of ${was.toFixed(2)}`);
  const t = (f) => Math.tan((f * Math.PI) / 360);
  assert.ok(Math.abs(t(p.fov) / t(10) - was / p.position.distanceTo(head)) < 0.35, "about her size kept");
  assert.ok(p.fov > 10);
});

test("the depth of field fades in with the blend from URP's defaults, and out with Bye", () => {
  const t = talk();
  t.lines[0][6].d = [2, 100, 2];
  const her = actor(V(10, 0, 10), 90), you = actor(V(8, 0, 10), 90);
  const cam = new TalkCamera(openHost());
  assert.ok(cam.begin(her, 1032, you, 1031, t, pose()));
  const p = pose();
  cam.frame(0.5, p);
  assert.ok(Math.abs(cam.dofWeight - 0.5) < 1e-9, "smoothstep at half the blend");
  assert.deepEqual(cam.dof.map((v) => +v.toFixed(3)), [0, 1, 2].map((i) => +((DOF_DEFAULT[i] + [2, 100, 2][i]) / 2).toFixed(3)));
  for (let i = 0; i < 6; i++) cam.frame(0.1, p);
  assert.deepEqual(cam.dof, [2, 100, 2]);
  // the next line has none: off at once
  cam.line(1);
  cam.frame(0, p);
  assert.equal(cam.dof, null);
  cam.line(0);
  cam.frame(0, p);
  cam.end(p);
  cam.frame(0.5, pose());
  assert.ok(Math.abs(cam.dofWeight - 0.5) < 1e-9);
  cam.frame(0.6, pose());
  assert.equal(cam.dofWeight, 0);
});

test("a chat watched: the nearer holds her place, the other steps to her story place, you out of every shot, on the chat's clock", () => {
  // the chat between 1032 (at 10, 10) and 1031 (2 m to her −x); you (1041) 1 m behind 1031, in the way of the first shot
  const a = actor(V(10, 0, 10), 90), b = actor(V(8, 0, 10), 90), you = actor(V(7, 0, 10), 90);
  const t = talk();
  const chat = { talk: t, line: 0, timer: 0, on: true };
  const cam = new TalkCamera(openHost());
  assert.equal(canWatch(t, 0, 1032, 1031), true);
  assert.equal(canWatch(t, 0, 1040, 1041), false, "neither shown");
  assert.ok(cam.watch(a, 1032, b, 1031, you, chat, pose()));
  assert.ok(cam.watching);
  const p = pose();
  for (let i = 0; i < 11; i++) cam.frame(0.1, p);
  // 1031 is nearer you: she holds her place, 1032 steps to her story place 1 m from her
  near(b.p, V(8, 0, 10));
  assert.ok(Math.abs(Math.hypot(a.p.x - 8, a.p.z - 10) - 1) < 1e-6, "1032 1 m from 1031");
  // you're in none of the shots now (stepped aside, or the turn keeps you out)
  assert.equal(cam.watcherSeen, false);
  // the chat's clock, not the frame's: its line moves on, its shot cut to
  chat.line = 1;
  chat.timer = 0.2;
  cam.frame(0.016, p);
  assert.ok(Math.abs(cam.story.clock - 0.2) < 1e-9);
  // over: back, you stepping back to where you stood
  chat.on = false;
  cam.frame(0.016, p);
  assert.equal(cam.watching, false);
  assert.notEqual(cam.followYaw, null);
  for (let i = 0; i < 12; i++) cam.frame(0.1, pose());
  near(you.p, V(7, 0, 10), 1e-5, "home");
});

test("watching, setting off during the step back leaves you where you are", () => {
  // a 30° shot frames you 1.2 m beside them at every turn: you step aside (about 3 m)
  const a = actor(V(10, 0, 10), 90), b = actor(V(8, 0, 10), 90), you = actor(V(9, 0, 11.2), 90);
  const t = talk();
  for (const l of t.lines) l[6].c[6] = 30;
  const chat = { talk: t, line: 0, timer: 0, on: true };
  const cam = new TalkCamera(openHost());
  assert.ok(cam.watch(a, 1032, b, 1031, you, chat, pose()));
  const p = pose();
  for (let i = 0; i < 11; i++) cam.frame(0.1, p);
  cam.end(p);
  cam.frame(0.3, pose());
  const partway = you.at();
  assert.ok(partway.distanceTo(V(9, 0, 11.2)) > 0.5, "stepped aside, and partway back");
  you.go = true;
  for (let i = 0; i < 12; i++) cam.frame(0.1, pose());
  near(you.p, partway, 1e-6, "left where she was when she set off");
});

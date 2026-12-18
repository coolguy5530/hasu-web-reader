// My camera's pure parts: clip evaluation through the song-camera player, path simplification, the link and file
// formats, the edits. node --experimental-transform-types --test src/live/myCamera.test.mjs (transform, not strip:
// timelineCamera.ts imports chunkCache.ts, which has parameter properties)
import test from "node:test";
import assert from "node:assert/strict";
import {
  DISTANCE, HIPS, RATE, SHOT_FRAME, PathRecorder, compileWork, editClip, decodeMoves, encodeMoves, insertClip, moveClip,
  parseFile, replaceClip, shotFov, simplifyPath, toFile, trimClip, unityEulerAngles,
} from "./myCamera.ts";
import { TimelineCameraPlayer, lookRotation } from "./timelineCamera.ts";
import { unityEuler } from "./broadcastCamera.ts";
import { qrot } from "./humanoid.ts";

const close = (a, b, eps = 1e-3, what = "") => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} vs ${b}`);
const closeV = (a, b, eps = 1e-3, what = "") => a.forEach((v, i) => close(v, b[i], eps, `${what}[${i}]`));

const HIPS_AT = [1, 0.9, -2];
const env = { members: [1031, 1032], fixed: { arena: { position: [0, 0.856, 6.223], euler: [2, 180, 0], fov: 41.781 } } };
const bone = (cid, b) => (cid === 1031 && b === HIPS ? HIPS_AT : null);
/** The frame's centre for a shot: the pivot, Cam_Move y above the floor under her hips (ignoreHeight). */
const pivot = (shot) => [HIPS_AT[0], SHOT_FRAME[shot].y, HIPS_AT[2]];
const rad = (d) => (d * Math.PI) / 180;

function play(clips, times) {
  const player = new TimelineCameraPlayer(null, () => {});
  player.set("my", compileWork(clips, env));
  return times.map((t) => player.pose("my", t, 0, bone));
}

/** The point the camera looks at, `dist` ahead. */
const ahead = (pose, dist) => qrot(pose.rotation, [0, 0, dist]).map((v, i) => v + pose.position[i]);

test("unityEulerAngles inverts unityEuler", () => {
  for (const e of [[0, 0, 0], [10, 20, 30], [-45, 170, 5], [80, -120, -60], [2, 180, 0]]) {
    const back = unityEulerAngles(unityEuler(e));
    const q1 = unityEuler(e);
    const q2 = unityEuler(back);
    const dot = Math.abs(q1.reduce((s, v, i) => s + v * q2[i], 0));
    close(dot, 1, 1e-9, `euler ${e}`);
  }
});

test("lookRotation(forward, up) is Unity's LookRotation (the recorder's camera pose)", () => {
  for (const e of [[0, 0, 0], [10, 20, 30], [-45, 170, 5], [80, -120, -60], [2, 180, 0], [-89, 33, 0]]) {
    const q = unityEuler(e);
    const r = lookRotation(qrot(q, [0, 0, 1]), qrot(q, [0, 1, 0]));
    close(Math.abs(q.reduce((s, v, i) => s + v * r[i], 0)), 1, 1e-9, `euler ${e}`);
  }
});

test("zoom: the camera frames her at the shot's fov, from the audience side", () => {
  const zoom = { kind: "zoom", start: 10, duration: 4, member: 1031, from: "full", to: "face" };
  const [first, mid, last, after] = play([zoom], [10, 12, 14, 20]);
  close(first.fov, shotFov(SHOT_FRAME.full.height), 1e-3, "fov at start");
  close(last.fov, shotFov(SHOT_FRAME.face.height), 1e-3, "fov at end");
  assert.ok(mid.fov < first.fov && mid.fov > last.fov, "fov eases between");
  close(after.fov, last.fov, 1e-6, "the last clip holds after its end");
  // the frame's centre: the pivot, DISTANCE ahead
  for (const [pose, shot] of [[first, "full"], [last, "face"]]) {
    const centre = pivot(shot);
    closeV(ahead(pose, DISTANCE), centre, 1e-3, `${shot} looks at`);
    assert.ok(pose.position[2] > centre[2] + 5, "camera audience side (+z)");
    close(pose.position[1], centre[1] - DISTANCE * Math.sin(rad(SHOT_FRAME[shot].pitch)), 1e-3, "Cam_RotX: positive below, looking up");
  }
});

test("orbit: Cam_RotY turns the camera round her, clockwise seen from above", () => {
  const orbit = { kind: "orbit", start: 0, duration: 6, member: 1031, degrees: 90, shot: "bust" };
  const [start, end] = play([orbit], [0, 6]);
  const centre = pivot("bust");
  closeV(ahead(start, DISTANCE), centre, 1e-3, "start looks at");
  closeV(ahead(end, DISTANCE), centre, 1e-3, "end looks at");
  const flat = DISTANCE * Math.cos(rad(SHOT_FRAME.bust.pitch));
  close(start.position[2] - centre[2], flat, 1e-3, "starts in front");
  close(end.position[0] - centre[0], flat, 1e-3, "ends at +x");
  close(end.fov, shotFov(SHOT_FRAME.bust.height), 1e-6);
});

test("cut: the fixed camera's pose; before the first clip nothing", () => {
  const cut = { kind: "cut", start: 5, duration: 2, camera: "arena" };
  const [before, on] = play([cut], [4.9, 6]);
  assert.equal(before, null);
  closeV(on.position, env.fixed.arena.position);
  close(on.fov, env.fixed.arena.fov);
  const q = unityEuler(env.fixed.arena.euler);
  close(Math.abs(on.rotation.reduce((s, v, i) => s + v * q[i], 0)), 1, 1e-9);
});

test("clips on someone or a camera the live doesn't have are left out", () => {
  assert.equal(compileWork([{ kind: "zoom", start: 0, duration: 2, member: 9999, from: "full", to: "face" }], env), null);
  assert.equal(compileWork([{ kind: "cut", start: 0, duration: 2, camera: "stand" }], env), null);
});

test("a recording plays back the poses it took", () => {
  const rec = new PathRecorder();
  const poses = [];
  for (let i = 0; i <= 90; i++) {
    const t = 100 + i / 60; // 60 fps drawn, 30 Hz kept
    const yaw = 170 + i * 0.4; // across 180°: stays continuous
    const pose = { position: [Math.sin(i / 20), 1.5, 8 - i * 0.01], rotation: unityEuler([5, yaw, 0]), fov: 30 + i * 0.05 };
    poses.push([t, pose]);
    rec.add(t, pose);
  }
  const clip = rec.finish();
  assert.equal(clip.kind, "path");
  close(clip.start, 100);
  close(clip.duration, 1.5);
  assert.ok(clip.keys.length < 46, `simplified (${clip.keys.length} keys of 46)`);
  assert.ok(clip.keys.every((k, i) => i === 0 || k[5] > clip.keys[i - 1][5]), "yaw unwrapped");
  for (const [t, want] of poses.filter((_, i) => i % 7 === 0)) {
    const [got] = play([clip], [t]);
    closeV(got.position, want.position, 0.01, `position at ${t}`);
    close(got.fov, want.fov, 0.11, `fov at ${t}`);
    const dot = Math.abs(got.rotation.reduce((s, v, i) => s + v * want.rotation[i], 0));
    assert.ok(dot > Math.cos((0.3 * Math.PI) / 360), `rotation at ${t}`);
  }
});

test("a seek ends a recording", () => {
  const rec = new PathRecorder();
  const pose = { position: [0, 1, 5], rotation: [0, 1, 0, 0], fov: 30 };
  for (const t of [10, 10.1, 10.2, 10.3, 20, 20.1]) rec.add(t, pose);
  assert.ok(rec.broken);
  close(rec.finish().duration, 0.3, 1e-9);
});

test("simplifyPath keeps the corners and drops what a line covers", () => {
  const keys = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / RATE;
    const x = i <= 30 ? t : 1 + (t - 1) * -2; // a straight line, then a turn
    keys.push([t, x, 1, 0, 0, 0, 0, 30]);
  }
  const s = simplifyPath(keys);
  assert.deepEqual(s.map((k) => Math.round(k[0] * RATE)), [0, 30, 60]);
});

test("insertClip trims what it lands on", () => {
  const path = { kind: "path", start: 0, duration: 10, keys: [[0, 0, 0, 0, 0, 0, 0, 30], [10, 10, 0, 0, 0, 0, 0, 30]] };
  const zoom = { kind: "zoom", start: 4, duration: 2, member: 1031, from: "full", to: "face" };
  const out = insertClip([path], zoom);
  assert.deepEqual(out.map((c) => [c.kind, c.start, c.duration]), [["path", 0, 4], ["zoom", 4, 2], ["path", 6, 4]]);
  assert.deepEqual(out[2].keys[0].slice(0, 2), [0, 6], "the path's second part starts where it was");
  // a move it splits keeps its part before
  const orbit = { kind: "orbit", start: 3, duration: 0.5, member: 1031, degrees: 45, shot: "full" };
  assert.deepEqual(insertClip(out, orbit).map((c) => [c.kind, c.start, c.duration]), [["path", 0, 3], ["orbit", 3, 0.5], ["path", 3.5, 0.5], ["zoom", 4, 2], ["path", 6, 4]]);
});

test("moveClip and replaceClip stay between the neighbours", () => {
  const a = { kind: "cut", start: 0, duration: 2, camera: "arena" };
  const b = { kind: "cut", start: 5, duration: 2, camera: "stand" };
  const c = { kind: "cut", start: 10, duration: 2, camera: "f1" };
  assert.equal(moveClip([a, b, c], 1, 0)[1].start, 2);
  assert.equal(moveClip([a, b, c], 1, 9)[1].start, 8);
  assert.equal(moveClip([a, b, c], 1, 6)[1].start, 6);
  assert.equal(moveClip([a, b, c], 2, 100, 20)[2].start, 18);
  assert.equal(replaceClip([a, b, c], 1, { ...b, duration: 30 })[1].duration, 5);
  const t = trimClip({ kind: "path", start: 1, duration: 4, keys: [[0, 0, 0, 0, 0, 0, 0, 30], [4, 4, 0, 0, 0, 0, 0, 30]] }, 2, 3);
  assert.deepEqual(t.keys.map((k) => k.slice(0, 2)), [[0, 1], [1, 2]]);
});

test("edge cases: an exact MIN_CLIP room, a move to a new place, a short zoom's last frame", () => {
  const path = { kind: "path", start: 0.5, duration: 1, keys: [[0, 0, 0, 0, 0, 0, 0, 30], [1, 1, 0, 0, 0, 0, 0, 30]] };
  const list = [{ kind: "cut", start: 0, duration: 0.5, camera: "arena" }, path, { kind: "cut", start: 0.9, duration: 1, camera: "arena" }];
  const squeezed = replaceClip([list[0], { ...path, duration: 0.4 }, list[2]], 1, { ...path, start: 0.7 });
  assert.ok(squeezed.every(Boolean), "no hole in the list");
  const a = { kind: "cut", start: 10, duration: 4, camera: "arena" };
  const b = { kind: "cut", start: 20, duration: 4, camera: "arena" };
  const moved = editClip([a, b], 0, { ...a, start: 40 });
  assert.deepEqual(moved.map((c) => [c.start, c.duration]), [[20, 4], [40, 4]], "moved whole, not squeezed against b");
  const [end] = play([{ kind: "zoom", start: 0, duration: 0.21, member: 1031, from: "full", to: "face" }], [0.21]);
  close(end.fov, shotFov(SHOT_FRAME.face.height), 1e-6, "reaches its end");
});

test("links carry the moves and leave the paths out", () => {
  const clips = [
    { kind: "zoom", start: 1234.56, duration: 4, member: 1031, from: "full", to: "face" },
    { kind: "orbit", start: 1240, duration: 6.5, member: 1052, degrees: -90, shot: "bust" },
    { kind: "cut", start: 1250, duration: 4, camera: "arena" },
    { kind: "cut", start: 1254, duration: 3, camera: "f12" },
    { kind: "path", start: 1300, duration: 2, keys: [[0, 0, 0, 0, 0, 0, 0, 30]] },
  ];
  const s = encodeMoves(clips);
  assert.match(s, /^[0-9a-z._-]+$/, "URL-safe without escaping");
  assert.ok(s.length < 80, s);
  assert.deepEqual(decodeMoves(s), clips.slice(0, 4));
  assert.equal(encodeMoves([clips[4]]), "");
  assert.equal(decodeMoves("2_z.1.2.3.01"), null, "a newer version");
  assert.deepEqual(decodeMoves("1_z.zz.k.sn.01_x.1.2_c.k.k.nope"), [{ kind: "zoom", start: 12.95, duration: 0.2, member: 1031, from: "face", to: "bust" }]);
});

test("the file round-trips, and refuses what isn't one", () => {
  const clips = [
    { kind: "path", start: 3, duration: 1, keys: [[0, 1, 2, 3, 4, 5, 6, 30], [1, 1, 2, 4, 4, 5, 6, 31]] },
    { kind: "zoom", start: 1, duration: 2, member: 1031, from: "wide", to: "bust" },
  ];
  const file = JSON.parse(JSON.stringify(toFile("fes-20250629", clips)));
  assert.equal(file.version, 1);
  const back = parseFile(file);
  assert.equal(back.live, "fes-20250629");
  assert.deepEqual(back.clips, [clips[1], clips[0]]);
  assert.equal(back.skipped, 0);
  assert.throws(() => parseFile({ format: "something else" }), /Not a My camera file/);
  assert.throws(() => parseFile({ ...file, version: 2 }), /newer version/);
  const bad = parseFile({ ...file, clips: [...file.clips, { kind: "zoom", start: 0, duration: 1, member: 1031, from: "far", to: "face" }, { kind: "path", start: 9, duration: 1, keys: [[0, 1]] }] });
  assert.equal(bad.skipped, 2);
  assert.equal(bad.clips.length, 2);
});

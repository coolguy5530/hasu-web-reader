// My camera's pure parts: the actions played through the song-camera player (keys: linear, ease, hold; switch, push,
// orbit), the recorder, the edits, the CSV file (and the version 1 JSON), the link.
// node --experimental-transform-types --test src/live/myCamera.test.mjs (transform, not strip: timelineCamera.ts
// imports chunkCache.ts, which has parameter properties)
import test from "node:test";
import assert from "node:assert/strict";
import {
  DISTANCE, HEAD, MAX_LINK_KEYS, SHOT_FRAME, PathRecorder, barFrac, barRange, barTime, compileWork, decodeMoves, editClip, encodeMoves, insertClip, insertKeys,
  keySampler, linkLeavesOutKeys, moveGroup, parseCsv, parseFile, parseV1Json, replaceClip, shotFov, simplifyPath, toCsv,
  unityEulerAngles,
} from "./myCamera.ts";
import { TimelineCameraPlayer, lookRotation } from "./timelineCamera.ts";
import { unityEuler } from "./broadcastCamera.ts";
import { qrot } from "./humanoid.ts";

const close = (a, b, eps = 1e-3, what = "") => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} vs ${b}`);
const closeV = (a, b, eps = 1e-3, what = "") => a.forEach((v, i) => close(v, b[i], eps, `${what}[${i}]`));
const sameRot = (a, b, eps = 1e-6) => close(Math.abs(a.reduce((s, v, i) => s + v * b[i], 0)), 1, eps, "rotation");

const HEAD_AT = [1, 1.3, -2]; // her Head bone: a shot's base point, height and all
const env = { members: [1031, 1032], fixed: { arena: { position: [0, 0.856, 6.223], euler: [2, 180, 0], fov: 41.781 } } };
const bone = (cid, b) => (cid === 1031 && b === HEAD ? HEAD_AT : null);
const pivot = (shot) => [HEAD_AT[0], HEAD_AT[1] + SHOT_FRAME[shot].y, HEAD_AT[2]];
const rad = (d) => (d * Math.PI) / 180;
const MEMBERS = [{ characterId: 1031, name: "Kaho" }, { characterId: 1032, name: "Sayaka" }];

function play(clips, times) {
  const player = new TimelineCameraPlayer(null, () => {});
  player.set("my", compileWork(clips, env));
  return times.map((t) => player.pose("my", t, 0, bone));
}
const ahead = (pose, dist) => qrot(pose.rotation, [0, 0, dist]).map((v, i) => v + pose.position[i]);
const key = (start, pose, interp = "linear", extra = {}) => ({ kind: "key", start, duration: 0, pose, interp, ...extra });

test("unityEulerAngles inverts unityEuler; lookRotation(forward, up) is Unity's LookRotation", () => {
  for (const e of [[0, 0, 0], [10, 20, 30], [-45, 170, 5], [80, -120, -60], [2, 180, 0], [-89, 33, 0]]) {
    const q = unityEuler(e);
    sameRot(unityEuler(unityEulerAngles(q)), q, 1e-9);
    sameRot(lookRotation(qrot(q, [0, 0, 1]), qrot(q, [0, 1, 0])), q, 1e-9);
  }
});

test("keys: linear lerps, ease eases, hold stays then jumps; angles go the shortest way", () => {
  const a = [0, 1, 10, 0, 350, 0, 30];
  const b = [4, 3, 6, 10, 10, 0, 50];
  const lin = keySampler([{ t: 0, pose: a, interp: "linear" }, { t: 4, pose: b, interp: "linear" }]);
  closeV(lin(1), [1, 1.5, 9, 2.5, 355, 0, 35], 1e-9, "a quarter of the way");
  closeV(lin(-1), a, 1e-9, "held before");
  closeV(lin(9).slice(0, 3), b.slice(0, 3), 1e-9, "held after");
  close(lin(2)[4], 360, 1e-9, "350° to 10° goes through 0°, not back round");
  const ease = keySampler([{ t: 0, pose: a, interp: "ease" }, { t: 4, pose: b, interp: "linear" }]);
  close(ease(1)[0], 4 * (0.25 * 0.25 * (3 - 0.5)), 1e-9, "3k² − 2k³");
  close(ease(2)[0], 2, 1e-9);
  const hold = keySampler([{ t: 0, pose: a, interp: "hold" }, { t: 4, pose: b, interp: "linear" }]);
  close(hold(3.9)[0], 0, 1e-9, "hold");

  // through the player: a hold ends its run, so the camera stays on the key, then jumps
  const keys = [key(10, a), key(14, b, "hold"), key(20, [0, 2, 8, 0, 0, 0, 40])];
  const [mid, held, jumped] = play(keys, [12, 19.9, 20]);
  closeV(mid.position, [2, 2, 8], 1e-6, "linear midpoint");
  close(mid.fov, 40, 1e-6);
  closeV(held.position, [4, 3, 6], 1e-6, "held after the hold key");
  closeV(jumped.position, [0, 2, 8], 1e-6, "jumped to the next key");
  sameRot(mid.rotation, unityEuler([5, 0, 0]));
});

test("before the first key the camera holds it; a switch jumps and stays", () => {
  const [before, on, after] = play([key(10, [1, 2, 3, 0, 90, 0, 35]), { kind: "switch", start: 12, duration: 0, camera: "arena" }], [2, 12, 30]);
  closeV(before.position, [1, 2, 3], 1e-6, "first key held before it");
  closeV(on.position, env.fixed.arena.position);
  close(on.fov, env.fixed.arena.fov);
  sameRot(on.rotation, unityEuler(env.fixed.arena.euler));
  closeV(after.position, env.fixed.arena.position, 1e-6, "stays");
  // a key after a switch: no glide from the fixed camera, it jumps at the key
  const [still] = play([{ kind: "switch", start: 0, duration: 0, camera: "arena" }, key(10, [1, 2, 3, 0, 0, 0, 30])], [9.9]);
  closeV(still.position, env.fixed.arena.position);
});

test("push: frames her at the shot's fov from the audience side; orbit turns clockwise seen from above", () => {
  const push = { kind: "push", start: 10, duration: 4, member: 1031, from: "full", to: "face" };
  // the face stays in frame: her head followed, height and all, at the fan cam's 0.25 s; Face no tighter than the
  // song timelines' head-tracking close-ups (median 8.2°). 4.7° on the hips lost Ceras's face (2026-12-18)
  const a = compileWork([push], env).active[0];
  assert.deepEqual([a.points, a.ignoreHeight, a.smooth], [[[1031, HEAD, 1]], false, 0.25]);
  close(shotFov(SHOT_FRAME.face.height), 8, 0.05, "Face fov");
  const [first, mid, last, after] = play([push], [10, 12, 14, 20]);
  close(first.fov, shotFov(SHOT_FRAME.full.height), 1e-3);
  close(last.fov, shotFov(SHOT_FRAME.face.height), 1e-3);
  assert.ok(mid.fov < first.fov && mid.fov > last.fov);
  close(after.fov, last.fov, 1e-6, "holds after its end");
  for (const [pose, shot] of [[first, "full"], [last, "face"]]) {
    closeV(ahead(pose, DISTANCE), pivot(shot), 1e-3, `${shot} looks at`);
    close(pose.position[1], pivot(shot)[1] - DISTANCE * Math.sin(rad(SHOT_FRAME[shot].pitch)), 1e-3, "Cam_RotX");
  }
  const [start, end] = play([{ kind: "orbit", start: 0, duration: 6, member: 1031, degrees: 90, shot: "bust" }], [0, 6]);
  const flat = DISTANCE * Math.cos(rad(SHOT_FRAME.bust.pitch));
  close(start.position[2] - HEAD_AT[2], flat, 1e-3, "starts in front");
  close(end.position[0] - HEAD_AT[0], flat, 1e-3, "ends at +x");
  const [short] = play([{ kind: "push", start: 0, duration: 0.21, member: 1031, from: "full", to: "face" }], [0.21]);
  close(short.fov, shotFov(SHOT_FRAME.face.height), 1e-6, "a short push reaches its end");
  assert.equal(compileWork([{ kind: "push", start: 0, duration: 2, member: 9999, from: "full", to: "face" }], env), null, "someone not in the live");
});

test("a recording becomes linear keys in a group, which play back the poses it took", () => {
  const rec = new PathRecorder();
  const poses = [];
  for (let i = 0; i <= 90; i++) {
    const t = 100 + i / 60;
    const pose = { position: [Math.sin(i / 20), 1.5, 8 - i * 0.01], rotation: unityEuler([5, 170 + i * 0.4, 0]), fov: 30 + i * 0.05 };
    poses.push([t, pose]);
    rec.add(t, pose);
  }
  const keys = rec.finish("r1");
  assert.ok(keys.length > 2 && keys.length < 46, `simplified (${keys.length} of 46)`);
  assert.ok(keys.every((k) => k.kind === "key" && k.interp === "linear" && k.group === "r1"));
  close(keys[0].start, 100);
  close(keys.at(-1).start, 101.5);
  for (const [t, want] of poses.filter((_, i) => i % 7 === 0)) {
    const [got] = play(keys, [t]);
    closeV(got.position, want.position, 0.01, `position at ${t}`);
    assert.ok(Math.abs(got.rotation.reduce((s, v, i) => s + v * want.rotation[i], 0)) > Math.cos(rad(0.15)), `rotation at ${t}`);
  }
  const broken = new PathRecorder();
  for (const t of [10, 10.1, 10.2, 10.3, 20]) broken.add(t, poses[0][1]);
  assert.ok(broken.broken, "a seek ends it");
});

test("simplifyPath keeps the corners", () => {
  const s = [];
  for (let i = 0; i <= 60; i++) s.push([i / 30, i <= 30 ? i / 30 : 1 - (i / 30 - 1) * 2, 1, 0, 0, 0, 0, 30]);
  assert.deepEqual(simplifyPath(s).map((k) => Math.round(k[0] * 30)), [0, 30, 60]);
});

test("edits: the new action wins; groups move together", () => {
  const push = { kind: "push", start: 10, duration: 6, member: 1031, from: "full", to: "face" };
  let w = insertClip([push], key(12, [0, 0, 0, 0, 0, 0, 30]));
  assert.deepEqual(w.map((c) => [c.kind, c.start, c.duration]), [["push", 10, 2], ["key", 12, 0]], "a key cuts a shot short");
  w = insertClip(w, key(12, [1, 1, 1, 0, 0, 0, 30]));
  assert.equal(w.filter((c) => c.kind === "key").length, 1, "a key at the same moment replaces it");
  w = insertClip([key(5, [0, 0, 0, 0, 0, 0, 30]), key(7, [0, 0, 0, 0, 0, 0, 30]), key(9, [0, 0, 0, 0, 0, 0, 30])], { ...push, start: 6, duration: 2 });
  assert.deepEqual(w.map((c) => [c.kind, c.start]), [["key", 5], ["push", 6], ["key", 9]], "a shot removes the keys inside it");
  const a = { kind: "switch", start: 10, duration: 0, camera: "arena" };
  const b = { kind: "push", start: 20, duration: 4, member: 1031, from: "full", to: "face" };
  assert.deepEqual(editClip([a, b], 1, { ...b, start: 40 }).map((c) => c.start), [10, 40], "a new time moves it whole");
  assert.equal(replaceClip([a, b, { ...a, start: 22 }], 1, { ...b, duration: 9 })[1].duration, 2, "a shot stops at the next action");
  const g = [key(1, [0, 0, 0, 0, 0, 0, 30], "linear", { group: "r1" }), key(2, [0, 0, 0, 0, 0, 0, 30], "linear", { group: "r1" }), { ...a, start: 31 }];
  assert.deepEqual(moveGroup(g, "r1", 30).map((c) => [c.kind, c.start]), [["key", 30], ["key", 31]], "the group lands at 30 and clears its span");
});

test("a key added inside a recording: the recording splits into two groups, and it all loads back as it was", () => {
  const rec = Array.from({ length: 11 }, (_, i) => key(100 + i, [i, 0, 0, 0, 0, 0, 30], "linear", { group: "r1" }));
  let w = insertKeys([], rec);
  w = insertClip(w, key(105.5, [9, 9, 9, 0, 0, 0, 30]));
  w = insertClip(w, { kind: "push", start: 107.5, duration: 1, member: 1031, from: "full", to: "face" });
  const groups = [...new Set(w.filter((c) => c.group).map((c) => c.group))];
  assert.equal(groups.length, 3, `split into ${groups}`);
  assert.equal(w.filter((c) => c.group === "r1").length, 6, "the part before keeps its name");
  assert.deepEqual(parseCsv(toCsv("x", w, MEMBERS), MEMBERS).clips, w, "loads back as it was");
  assert.deepEqual(moveGroup(w, "r1", 50).filter((c) => c.start < 100).length, 6, "moving one part moves only it");
});

test("a recording keeps a key at least every 90° of turn (keys go the shortest way)", () => {
  const s = Array.from({ length: 31 }, (_, i) => [i / 30, 0, 1, 0, 0, i * 12, 0, 30]); // 360° at a steady rate
  const kept = simplifyPath(s);
  assert.ok(kept.every((k, i) => i === 0 || k[5] - kept[i - 1][5] <= 90), JSON.stringify(kept.map((k) => k[5])));
  const run = kept.map((k) => ({ t: k[0], pose: k.slice(1), interp: "linear" }));
  close(keySampler(run)(0.5)[4], 180, 1e-6, "halfway round");
});

test("CSV: round trip with names, errors by line, newer version refused", () => {
  const clips = [
    key(1249, [0.12, 1.4, 9.8, 4.2, 180.5, 0, 30]),
    key(1251.5, [0.2, 1.5, 9.5, 4, 182, 0, 28], "ease", { group: "r1" }),
    { kind: "push", start: 1253, duration: 4, member: 1031, from: "full", to: "face" },
    { kind: "orbit", start: 1260, duration: 6, member: 1032, degrees: -90, shot: "bust" },
    { kind: "switch", start: 1266, duration: 0, camera: "arena" },
  ];
  const csv = toCsv("fes-20250629", clips, MEMBERS);
  assert.match(csv, /^# hasu-my-camera 2, live fes-20250629\ntime,action,a,b,c,d,e,f,g,h,i\n1249,KEY,0\.12,1\.4,9\.8,4\.2,180\.5,0,30,linear,\n/);
  assert.match(csv, /\n1253,PUSH,kaho,full,face,4\n1260,ORBIT,sayaka,-90,bust,6\n1266,SWITCH,arena\n$/);
  const back = parseCsv(csv, MEMBERS);
  assert.equal(back.live, "fes-20250629");
  assert.deepEqual(back.clips, clips);
  assert.deepEqual(back.errors, []);
  const messy = ["# a note", "time,action", "10,key,1,2,3,0,0,0,30", "11,PUSH,KAHO,Full,Face,3", "12,FLY,1", "13,ORBIT,nobody,90,bust,4", "x,SWITCH,arena", "20;switch;f3", "21,KEY,1,2,3,0,0,0,0"].join("\n");
  const r = parseCsv(messy, MEMBERS);
  assert.deepEqual(r.clips.map((c) => c.kind), ["key", "push", "switch"]);
  assert.equal(r.clips[1].member, 1031, "names in any case");
  assert.deepEqual(r.errors.map((e) => e.line), [5, 6, 7, 9]);
  assert.match(r.errors[0].why, /unknown action/);
  assert.throws(() => parseCsv("# hasu-my-camera 3, live x\n"), /newer version/);
});

test("version 1 JSON files still load", () => {
  const v1 = {
    format: "hasu-my-camera", version: 1, live: "fes-20250629", clips: [
      { kind: "zoom", start: 10, duration: 4, member: 1031, from: "full", to: "face" },
      { kind: "cut", start: 20, duration: 4, camera: "stand" },
      { kind: "path", start: 30, duration: 2, keys: [[0, 1, 2, 3, 4, 5, 6, 30], [2, 1, 2, 4, 4, 5, 6, 31]] },
      { kind: "zoom", start: 40, duration: 4, member: 1031, from: "far", to: "face" },
    ],
  };
  const r = parseFile(JSON.stringify(v1), MEMBERS);
  assert.deepEqual(r.clips.map((c) => [c.kind, c.start]), [["push", 10], ["switch", 20], ["key", 30], ["key", 32]]);
  assert.equal(r.clips[2].group, "r1");
  assert.equal(r.errors.length, 1);
  assert.throws(() => parseV1Json({ format: "x" }), /Not a My camera file/);
});

test("links: actions round-trip, a handful of keys go in, more stay file-only, version 1 links open", () => {
  const clips = [
    key(1240, [0.12, 1.4, 9.8, 4.2, 180.5, 0, 30]),
    key(1242, [0.5, 1.4, 9.1, 4.2, 190, 0, 25.5], "ease"),
    key(1244, [0.5, 1.4, 9.1, -3.1, 190, 0, 25.5], "hold"),
    { kind: "push", start: 1250, duration: 4, member: 1031, from: "full", to: "face" },
    { kind: "orbit", start: 1260, duration: 6.5, member: 1052, degrees: -45.5, shot: "bust" },
    { kind: "switch", start: 1270, duration: 0, camera: "f12" },
  ];
  const s = encodeMoves(clips);
  assert.match(s, /^2_[0-9a-z._-]+$/, "URL-safe without escaping");
  assert.deepEqual(decodeMoves(s), clips);
  const many = Array.from({ length: MAX_LINK_KEYS + 1 }, (_, i) => key(i, [0, 0, 0, 0, 0, 0, 30]));
  assert.ok(linkLeavesOutKeys(many));
  assert.equal(encodeMoves([...many, clips[5]]), "2_s.2pzs.f12", "a long recording stays file-only");
  assert.deepEqual(decodeMoves("1_z.2og8.b4.sn.20_o.2q5c.dw.sn.-2i.1_c.2r2o.b4.s"), [
    { kind: "push", start: 1250, duration: 4, member: 1031, from: "full", to: "face" },
    { kind: "orbit", start: 1272, duration: 5, member: 1031, degrees: -90, shot: "bust" },
    { kind: "switch", start: 1284, duration: 0, camera: "stand" },
  ], "version 1: whole degrees");
  assert.equal(decodeMoves("3_k.1.2"), null);
});

test("the seek bar zooms to the song the playhead is in; between songs it's the whole live", () => {
  const songs = [{ start: 100, end: 300 }, { start: 400, end: 500 }];
  assert.deepEqual(barRange(songs, 150, 1000, true), { start: 100, end: 300 });
  assert.deepEqual(barRange(songs, 350, 1000, true), { start: 0, end: 1000 }, "an MC between songs");
  assert.deepEqual(barRange(songs, 150, 1000, false), { start: 0, end: 1000 }, "Whole live chosen");
  assert.deepEqual(barRange(songs, 300, 1000, true), { start: 0, end: 1000 }, "a song's end is outside it");
  const r = barRange(songs, 450, 1000, true);
  close(barFrac(r, 425), 0.25, 1e-12);
  close(barTime(r, 0.25), 425, 1e-12);
  assert.equal(barFrac(r, 50), 0, "before the song: its left end");
  assert.equal(barTime(r, 1.4), 500, "a drag past the end stays in the song");
  close(barTime(r, barFrac(r, 437.3)), 437.3, 1e-9);
});

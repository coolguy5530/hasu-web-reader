// Check src/live/handIk.ts against Unity: the arms Unity's IK gives a PJSK stand-in (tools/unity-retarget LiveBake.Run
// writes them, with the stream JSON it was given) for a stretch of a live recording, frame by frame.
//   node --experimental-strip-types scripts/check_hand_ik.mjs <performer avatar.json> <stand-in avatar.json> \
//     <LiveBake stream json> <LiveBake output json>
import { readFileSync } from "node:fs";
const { HumanoidSolver } = await import(new URL("../src/live/humanoid.ts", import.meta.url).href);
const { handGoals, solveHandIk } = await import(new URL("../src/live/handIk.ts", import.meta.url).href);
const [perfPath, standPath, streamPath, bakedPath] = process.argv.slice(2);
const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const perfAv = read(perfPath), standAv = read(standPath), stream = read(streamPath), baked = read(bakedPath);
const perf = new HumanoidSolver(perfAv), stand = new HumanoidSolver(standAv);
const byName = new Map(standAv.nodes.map((n, i) => [n.name, i]));
const nb = baked.bones.length;
const arm = ["Left_Arm", "Left_Elbow", "Left_Wrist", "Right_Arm", "Right_Elbow", "Right_Wrist"];
const ang = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))) * 180 / Math.PI;
const p0 = stream.frames[0].p;
const errs = Object.fromEntries(arm.map((b) => [b, []]));
const before = [];
stream.frames.forEach((fr, f) => {
  const body = [fr.p[0] - p0[0], fr.p[1], fr.p[2] - p0[2]];
  const rootP = body.map((v) => v * perfAv.scale), rootS = body.map((v) => v * standAv.scale);
  const goals = handGoals(perf, perf.solve(fr.m, rootP, fr.q), rootP, fr.q);
  const pose = stand.solve(fr.m, rootS, fr.q);
  const fk = arm.map((b) => pose.localR[byName.get(b)]);
  solveHandIk(stand, pose, rootS, fr.q, goals);
  arm.forEach((b, i) => {
    const bi = baked.bones.indexOf(b);
    const u = baked.q.slice((f * nb + bi) * 4, (f * nb + bi) * 4 + 4);
    errs[b].push(ang(pose.localR[byName.get(b)], u));
    before.push(ang(fk[i], u));
  });
});
const stat = (xs) => { const s = [...xs].sort((a, b) => a - b); return `median ${s[s.length >> 1].toFixed(2)}, 95% ${s[Math.floor(s.length * 0.95)].toFixed(2)}, max ${s[s.length - 1].toFixed(2)}`; };
console.log(`${stream.frames.length} frames; without IK, arm bones vs Unity: ${stat(before)} deg`);
for (const b of arm) console.log(`  ${b}: ${stat(errs[b])} deg`);

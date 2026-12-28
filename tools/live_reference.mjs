#!/usr/bin/env node
/**
 * Reference values from hasu-web-reader's own live viewer code (the browser's parsers and solver), for the walk's
 * concerts to be checked against (M17a, issue #64): out/live-reference/<live>.json, git-ignored like everything made
 * from the recordings.
 *
 * It reads hasu-web-reader's src/live/{motion,humanoid,avatarTwist,subbones,faceTiming,face,chunkCache}.ts at a git ref
 * (default origin/main; read-only: `git show`, nothing is written there), copies them to a scratch folder with their
 * relative imports given a .ts extension and `three` stubbed (only face.ts's FaceRig uses it, and not here), and runs
 * them under node (--experimental-transform-types). The chunks go into each store's own cache, so the samples come from
 * the browser's own ChunkStore / SubBoneStore / LipStore code. Out:
 * - motion: sampleTrack at a set of times per member (pos, rot, 95 muscles, blend), the frames each chunk keeps;
 * - sub: SubBoneStore.sample (16 positions, 26 rotations) at those times;
 * - lip: LipStore.sample (the six mouth values);
 * - face: expressionAt and switchBlink (with the costume's ableBlink, face.ts's slot rule);
 * - pose: LiveStage's placement (stageRoot, stageRotation) and HumanoidSolver at the 5 fixed times of a song: each
 *   performer's hips and head in Unity world space (the costume root at the origin, as LiveStage draws it), and her
 *   limbs (M17d, #67): each arm's and leg's bones' world positions and rotations, as the solver poses them for the
 *   recording (index.json twistDistribution) and, for a recording without twist distribution (the 2023 SyncMotionData
 *   lives), as they'd be with Unity's distribution (`twisted`: what the costume's own Avatar does to the same muscles;
 *   `half`: an Avatar keeping half of each limb's roll, as 17 of the game's do).
 *
 * The song checked is LIVE_REF_SONG (a timeline id), else the live's own in SONGS below (one per concert the walk plays).
 *
 * Usage: node --experimental-transform-types tools/live_reference.mjs [live] [--ref origin/main]
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const project = join(here, "..");
const args = process.argv.slice(2);
const refAt = args.indexOf("--ref");
const ref = refAt >= 0 ? args[refAt + 1] : "origin/main";
const live = args.find((a, i) => !a.startsWith("--") && (refAt < 0 || i !== refAt + 1)) ?? "fes-20251228";
const checkout = process.env.HASU_WEB_READER ?? join(homedir(), "github", "hasu-web-reader");
const store = process.env.HASU_ASSET_STORE ?? join(checkout, "public", "assets");
const base = join(store, "live", live);

// ------------------------------------------------------------------ the browser's modules, at the ref
const sha = execFileSync("git", ["-C", checkout, "rev-parse", ref], { encoding: "utf8" }).trim();
const scratch = join(tmpdir(), `hasu-campus-live-ref-${sha.slice(0, 12)}`);
mkdirSync(join(scratch, "node_modules", "three"), { recursive: true });
writeFileSync(join(scratch, "node_modules", "three", "package.json"), '{"name":"three","type":"module","main":"index.js"}');
writeFileSync(join(scratch, "node_modules", "three", "index.js"), "export {};\n");
writeFileSync(join(scratch, "package.json"), '{"type":"module"}');
for (const name of ["motion", "humanoid", "avatarTwist", "subbones", "faceTiming", "face", "chunkCache"]) {
  const src = execFileSync("git", ["-C", checkout, "show", `${sha}:src/live/${name}.ts`], { encoding: "utf8" });
  writeFileSync(join(scratch, `${name}.ts`), src.replace(/from "(\.\/[A-Za-z]+)"/g, 'from "$1.ts"'));
}
const load = (name) => import(pathToFileURL(join(scratch, `${name}.ts`)).href);
const motion = await load("motion");
const humanoid = await load("humanoid");
const subbones = await load("subbones");
const faceTiming = await load("faceTiming");
const face = await load("face");

// ------------------------------------------------------------------ the live
const index = JSON.parse(readFileSync(join(base, "index.json"), "utf8"));
const S = index.chunkSeconds;
const ab = (file) => {
  const b = readFileSync(file);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};
const motionStore = new motion.ChunkStore(base, index);
const subStore = new subbones.SubBoneStore(base, S);
const lipStore = new face.LipStore(base, S);
const fill = (cache, i, file) => {
  if (existsSync(file)) cache.ready.set(i, { value: cache.parse(ab(file)), bytes: 0 });
};
const chunkFile = (dir, i) => join(base, dir, `chunk_${String(i).padStart(4, "0")}.bin`);
const expressions = JSON.parse(readFileSync(join(base, "expressions.json"), "utf8"));

// The song (index timelines, kind song) whose fixed times are checked, one per concert: The Buds' Otome Anthology (M17a);
// in the 1st music hall (M17d) 10月度 第1部's Runway, 第2部's Nonfiction Hero Show, 12月度's On your mark and 2月度's
// Trick & Cute; in the 2nd (M17c) 竜胆祭's Hajimari no Hane Oto (its eight) and Bloom Garden Party's Ima, Kako, Mirai no
// Sangenshoku (its eleven) (each with every performer on stage at its fixed times)
const SONGS = {
  "fes-20251228": "3d_timeline_0050162381",
  "fes-20231030": "3d_timeline_0031971191",
  "fes-20231030-2": "3d_timeline_0031832201",
  "fes-20231228": "3d_timeline_3031016221",
  "fes-20240229": "3d_timeline_3031136251",
  "fes-20251031": "3d_timeline_0050158371",
  "fes-20260330": "3d_timeline_0050259391",
};
const songTimeline = process.env.LIVE_REF_SONG ?? SONGS[live];
if (!songTimeline) throw new Error(`no song for ${live}: set LIVE_REF_SONG`);
const tls = index.timelines;
const k = tls.findIndex((t) => t.timeline === songTimeline);
if (k < 0) throw new Error(`no ${songTimeline} in ${live}`);
const song = { timeline: songTimeline, start: tls[k].start, end: tls[k + 1]?.start ?? index.duration };
const fixed = [20, 60, 100, 150, 200].map((s) => song.start + s);

const visibleAt = (m, t) => {
  let v = true;
  for (const e of m.visibility ?? []) {
    if (e.t > t) break;
    v = e.visible;
  }
  return v;
};
const performers = index.members.filter((m) => fixed.some((t) => visibleAt(m, t)));

// chunks around the song and one hold over a gap, if the recording has one near it
const first = Math.floor(song.start / S) - 1;
const last = Math.floor(song.end / S) + 1;
for (let i = Math.max(0, first); i <= last; i++) {
  fill(motionStore.chunks, i, join(base, "motion", `chunk_${String(i).padStart(4, "0")}.bin`));
  fill(subStore.chunks, i, chunkFile("sub", i));
  fill(lipStore.chunks, i, chunkFile("lip", i));
}

// the times sampled: the fixed ones, a chunk's edge each side, and inside the first gap over MAX_BLEND_GAP in range
const times = new Set(fixed.map((t) => +t.toFixed(4)));
for (let i = Math.max(0, first) + 1; i <= last; i++) {
  times.add(+(i * S - 0.01).toFixed(4));
  times.add(+(i * S + 0.01).toFixed(4));
}
const gaps = [];
for (const m of performers) {
  for (let i = Math.max(0, first); i <= last && gaps.length < 4; i++) {
    const tr = motionStore.chunks.get(i)?.get(m.characterId);
    if (!tr) continue;
    for (let f = 1; f < tr.times.length; f++) {
      if (tr.times[f] - tr.times[f - 1] > motion.MAX_BLEND_GAP) {
        const t = (tr.times[f] + tr.times[f - 1]) / 2;
        gaps.push({ cid: m.characterId, from: tr.times[f - 1], to: tr.times[f] });
        times.add(+t.toFixed(4));
        break;
      }
    }
  }
}
for (const s of [0.5, 33.33, 111.11, 177.7]) times.add(+(song.start + s).toFixed(4));
const sorted = [...times].sort((a, b) => a - b);

const arr = (a) => Array.from(a, (v) => +v.toFixed(7));
const faceJson = (costume) => {
  const f = join(store, "live", "face", `${costume}_face.json`);
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
};
// face.ts FaceRig's slots (constructor): a disabled slot or a missing clip draws another face and blinks like it
const ableBlinkOf = (fj) => {
  if (!fj) return () => true;
  const blinkOf = (key) => fj.expressions.find((x) => x.enable && x.key === key)?.ableBlink ?? true;
  const slots = [];
  for (const e of fj.expressions) {
    let key = e.enable ? e.key : (face.RETIRED_SLOTS[fj.character]?.[e.index] ?? "expression_normal");
    if (!fj.face[key]) key = "expression_normal";
    slots[e.index] = e.enable && key === e.key ? e.ableBlink : blinkOf(key);
  }
  return (i) => slots[i] ?? true;
};

const out = {
  format: "live-reference/1",
  live,
  source: { repo: "hasu-web-reader", ref, sha },
  song,
  fixed,
  gaps,
  chunkFrames: {},
  members: {},
};
for (let i = Math.max(0, first); i <= last; i++) {
  const c = motionStore.chunks.get(i);
  if (c) out.chunkFrames[i] = Object.fromEntries([...c.entries()].map(([cid, tr]) => [cid, tr.times.length]));
}
// LiveStage.entryAt: her costume period at t (0.5 s early, else the first)
const costumeAt = (m, t) => {
  let c = null;
  for (const e of m.costumes) if (t >= e.from - 0.5) c = e;
  return c ?? m.costumes[0];
};
const LIMBS = ["LeftUpperArm", "LeftLowerArm", "LeftHand", "RightUpperArm", "RightLowerArm", "RightHand",
  "LeftUpperLeg", "LeftLowerLeg", "LeftFoot", "RightUpperLeg", "RightLowerLeg", "RightFoot"];
const avatars = new Map();
const avatarOf = (costume) => {
  if (!avatars.has(costume)) {
    const av = JSON.parse(readFileSync(join(store, "live", "costume", costume, `${costume}_avatar.json`), "utf8"));
    avatars.set(costume, {
      av,
      solver: new humanoid.HumanoidSolver(av, index.twistDistribution !== false),
      // (the same muscles through Unity's twist distribution: what the costume's own Avatar would show)
      twisted: index.twistDistribution === false ? new humanoid.HumanoidSolver(av, true) : null,
      // (and through an Avatar keeping half of each limb's roll, as 17 of the game's do: Unity's distribution at work
      // where these muscles have a roll to pass on, for a check that the walk's Avatar rebuild takes the shares)
      half: index.twistDistribution === false ? new humanoid.HumanoidSolver({ ...av, twist: [0.5, 0.5, 0.5, 0.5] }, true) : null,
    });
  }
  return avatars.get(costume);
};
const limbs = (av, solver, pose) => {
  const { gt, gr } = solver.globalTransforms(pose);
  return Object.fromEntries(LIMBS.filter((b) => av.bones[b] !== undefined).map((b) => [b, { pos: arr(gt[av.bones[b]]), rot: arr(gr[av.bones[b]]) }]));
};
for (const m of performers) {
  const cid = m.characterId;
  const costume = costumeAt(m, song.start);
  const { av } = avatarOf(costume.costume);
  const able = ableBlinkOf(faceJson(costume.costume));
  const rows = [];
  for (const t of sorted) {
    const s = motionStore.sample(cid, t);
    const sb = subStore.sample(cid, t, s ? s.blend : true);
    const lip = lipStore.sample(cid, t);
    const e = faceTiming.expressionAt(expressions[String(cid)], t);
    const blink = faceTiming.switchBlink(expressions[String(cid)], t, (n, l) => able(n) && able(l));
    const row = { t, visible: visibleAt(m, t), motion: null, sub: null, lip: arr(lip), expr: [e.next, e.last, +e.w.toFixed(7)], blink: +blink.toFixed(7) };
    if (s) row.motion = { pos: arr(s.pos), rot: arr(s.rot), muscles: arr(s.muscles), blend: s.blend };
    if (sb) row.sub = { pos: arr(sb.pos), rot: arr(sb.rot) };
    rows.push(row);
  }
  // LiveStage.update at the fixed times: stageRoot / stageRotation, then the solver's hips and head
  const poses = [];
  for (const t of fixed) {
    const s = motionStore.sample(cid, t);
    if (!s || !visibleAt(m, t)) {
      poses.push({ t, visible: false });
      continue;
    }
    const worn = costumeAt(m, t);
    const { av: wav, solver, twisted, half } = avatarOf(worn.costume);
    const scale = wav.scale;
    const p = humanoid.qrot(worn.rootRotation ?? [0, 0, 0, 1], [s.pos[0] * scale, s.pos[1] * scale, s.pos[2] * scale]);
    const root = worn.root ?? motion.LEGACY_ROOT;
    const rootT = [root[0] + p[0], root[1] + p[1], root[2] + p[2]];
    const rootQ = humanoid.qmul(worn.rootRotation ?? [0, 0, 0, 1], s.rot);
    const pose = solver.solve(s.muscles, rootT, rootQ);
    const gt = solver.globalPositions(pose);
    const row = { t, visible: true, costume: worn.costume, body: arr(rootT), hips: arr(gt[wav.bones.Hips]), head: arr(gt[wav.bones.Head]), limbs: limbs(wav, solver, pose) };
    if (twisted) row.twisted = limbs(wav, twisted, twisted.solve(s.muscles, rootT, rootQ));
    if (half) row.half = limbs(wav, half, half.solve(s.muscles, rootT, rootQ));
    poses.push(row);
  }
  out.members[cid] = { name: m.name, costume: costume.costume, humanScale: av.scale, subBones: av.subBones, rows, poses };
}
// audience.ts's seeded shuffles (rand, shuffled: not exported, and the module needs three), lifted out of its source
const audienceSrc = execFileSync("git", ["-C", checkout, "show", `${sha}:src/live/audience.ts`], { encoding: "utf8" });
const lift = (name) => {
  const m = audienceSrc.match(new RegExp(`function ${name}\\([^]*?\\n}\\n`));
  if (!m) throw new Error(`no ${name} in audience.ts`);
  return m[0].replace(/\(([a-z]+): number, ([a-z]+): number(?:, ([a-z]+): number)?\): number(\[\])? \{/, (_, a, b, c) => `(${[a, b, c].filter(Boolean).join(", ")}) {`);
};
const audienceFns = new Function(`${lift("rand")}\n${lift("shuffled")}\nreturn { rand, shuffled };`)();
out.shuffles = [805998, 805999, 1053316, 2536960, 649457].flatMap((seed) => [1, 2].map((salt) => ({ seed, salt, order: audienceFns.shuffled(7, seed, salt) })));
out.rand = [[1, 0], [51583872, 1], [51583878, 2], [162045440, 1]].map(([seat, salt]) => ({ seat, salt, value: audienceFns.rand(seat, salt) }));

const dir = join(project, "out", "live-reference");
mkdirSync(dir, { recursive: true });
const file = join(dir, `${live}.json`);
writeFileSync(file, JSON.stringify(out));
console.log(`${file}: ${performers.map((m) => m.name).join(", ")}; ${sorted.length} times, ${gaps.length} gaps, from ${ref} ${sha.slice(0, 10)}`);
for (const [cid, m] of Object.entries(out.members))
  for (const p of m.poses) if (p.visible) console.log(`  ${m.name} ${p.t.toFixed(3)}: hips ${p.hips.map((v) => v.toFixed(4))} head ${p.head.map((v) => v.toFixed(4))}`);


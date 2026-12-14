#!/usr/bin/env node
/**
 * Checks the choreo viewer's particle simulation (src/live/particles.ts) against Unity's own: a dump from the
 * Unity oracle's ParticleProbe (every particle of every system of one timeline effect, stepped at 1/60 s with
 * ParticleSystem.Simulate; see docs/live-viewer.md, "Timeline particle effects") and the same systems from
 * export_live_effects.py's effects/<timeline>.json. Unity's random streams aren't reproduced, so it compares
 * distributions over several runs: per system and sample time, the particle count, the mean world position, its
 * spread and the mean speed, Unity's then ours, and flags any that differ by more than the given tolerance.
 *
 * Usage:
 *   node --experimental-strip-types scripts/check_live_particles.mjs \
 *       public/assets/live/fes-20260330/effects/3d_timeline_0050259391.json \
 *       .inspect-tmp/unity-bundles/out-particles/3d_timeline_0050259391__FlowerTapeEffect2603.json [--runs 8] [--every 2]
 */
import { readFileSync } from "node:fs";
import { STEP, SystemSim, frameRect, hash, particleMesh, particleQuad, quatMatrix } from "../src/live/particles.ts";

const args = process.argv.slice(2);
if (args[0] === "--bake") {
  process.exit(checkBake(JSON.parse(readFileSync(args[1], "utf8"))));
}

/**
 * --bake <bake.json>: the oracle's ParticleBake output (one particle per render mode, BakeMesh's world-space
 * vertices and uvs, and a texture sheet over a particle's life) against particleQuad / particleMesh / frameRect.
 */
function checkBake(bake) {
  const q = bake.camRot;
  const R = quatMatrix(q);
  const cam = { pos: bake.camPos, right: [R[0], R[3], R[6]], up: [R[1], R[4], R[7]], fwd: [R[2], R[5], R[8]] };
  const euler = (x, y, z) => { // Quaternion.Euler: z, then x, then y
    const h = Math.PI / 360, [cx, sx, cy, sy, cz, sz] = [Math.cos(x * h), Math.sin(x * h), Math.cos(y * h), Math.sin(y * h), Math.cos(z * h), Math.sin(z * h)];
    return [cy * sx * cz + sy * cx * sz, sy * cx * cz - cy * sx * sz, cy * cx * sz - sy * sx * cz, cy * cx * cz + sy * sx * sz];
  };
  const c = [0.3 + 0.1, 1.2 + 0.2, -0.5 + 0.05];
  const vel = [1, 2, 0.5];
  const curve = (k) => ({ s: 0, k, kmin: k, max: [], min: [] });
  let worst = 0, bad = 0;
  for (const f of bake.frames) {
    const [mode, rest] = f.name.split("_");
    const modeId = { billboard: 0, stretch: 1, horizontal: 2, vertical: 3, mesh: 4, sheet: 0, sheetRow: 0 }[mode];
    const align = { Local: 2, Facing: 3, View: 0, World: 1 }[rest] ?? 0;
    const rotDeg = mode === "mesh" ? 30 : rest?.startsWith("r") ? Number(rest.slice(1)) : 0;
    const sysRot = mode === "mesh" ? euler(90, 20, 0) : [0, 0, 0, 1];
    const sys = {
      path: f.name, windows: [], pos: [0, 0, 0], rot: sysRot, scale: [1, 1, 1], duration: 10, looping: false, prewarm: false,
      delay: 0, sim: 1, scaling: 1, life: curve(2), speed: curve(0), size: curve(0.5), size3D: false, sizeY: 1, sizeZ: 1,
      rotation: 0, rotation3D: false, flip: 0, color: { s: 0, max: [1, 1, 1, 1], min: [1, 1, 1, 1] }, gravity: 0, max: 10,
      emission: { on: false, rate: 0, bursts: [] }, shape: null,
      renderer: { mode: modeId, align, lenScale: 2, velScale: 0.5, mesh: null }, material: null,
      uv: mode.startsWith("sheet") ? { tilesX: 8, tilesY: 4, anim: mode === "sheetRow" ? 1 : 0, rowMode: 1, row: 0,
        frame: { s: 1, k: 0.9999, kmin: 0, max: [[0, 1, -1, -1], [1, 0, -1, -1]], min: [] }, start: 0.3, cycles: 3 } : undefined,
    };
    const sim = new SystemSim(sys, 1);
    // the particle where Unity had it, in the system's space
    const Rs = quatMatrix(sysRot);
    const local = [0, 1, 2].map((i) => Rs[i] * c[0] + Rs[3 + i] * c[1] + Rs[6 + i] * c[2]);
    const totalLocal = [0, 1, 2].map((i) => Rs[i] * vel[0] + Rs[3 + i] * vel[1] + Rs[6 + i] * vel[2]);
    const p = { pos: local, vel: totalLocal, anim: [0, 0, 0], total: totalLocal, age: f.t, life: 2, rot: (rotDeg * Math.PI) / 180,
      angVel: 0, spin: 1, size0: [0.5, 0.5, 0.5], color0: [1, 1, 1, 1], force: [0, 0, 0], r: new Float32Array(10).fill(0.5), row: 0 };
    const P = [], UV = [];
    for (let i = 0; i < f.pos.length / 3; i++) { P.push(f.pos.slice(i * 3, i * 3 + 3)); UV.push(f.uv.slice(i * 2, i * 2 + 2)); }
    let ours;
    if (mode.startsWith("sheet")) {
      const rect = [0, 0, 0, 0];
      frameRect(sim, p, rect);
      const u0 = Math.min(...UV.map((u) => u[0])), v0 = Math.min(...UV.map((u) => u[1]));
      // a random row: compare the column (the row is Unity's own draw)
      const err = Math.max(Math.abs(rect[0] - u0), mode === "sheetRow" ? 0 : Math.abs(rect[1] - v0));
      if (err > 1e-3) { bad++; console.log(`  ${f.name} t=${f.t.toFixed(3)}: frame uv0 (${u0}, ${v0}), ours (${rect[0]}, ${rect[1]})`); }
      continue;
    }
    if (mode === "mesh") {
      const m = { c: [0, 0, 0], x: [0, 0, 0], y: [0, 0, 0], z: [0, 0, 0] };
      particleMesh(sim, p, cam, m);
      const quad = [[-0.5, -0.5, 0], [0.5, -0.5, 0], [-0.5, 0.5, 0], [0.5, 0.5, 0]]; // Unity's Quad, its uv order
      ours = quad.map((v) => [0, 1, 2].map((k) => m.c[k] + v[0] * m.x[k] + v[1] * m.y[k] + v[2] * m.z[k]));
    } else {
      const qd = { o: [0, 0, 0], u: [0, 0, 0], v: [0, 0, 0] };
      particleQuad(sim, p, cam, qd);
      ours = UV.map(([u, v]) => [0, 1, 2].map((k) => qd.o[k] + u * qd.u[k] + v * qd.v[k]));
    }
    const err = Math.max(...P.map((pt, i) => Math.hypot(...pt.map((x, k) => x - ours[i][k]))));
    worst = Math.max(worst, err);
    if (err > 2e-3) bad++;
    console.log(`  ${f.name.padEnd(16)} max vertex error ${err.toFixed(5)} m${err > 2e-3 ? "  <--" : ""}`);
  }
  console.log(bad ? `${bad} frame(s) off` : `every quad within ${worst.toFixed(5)} m of BakeMesh, every frame's uv right`);
  return bad ? 1 : 0;
}
const [effectsPath, oraclePath] = [args.shift(), args.shift()];
let runs = 8, every = 2;
while (args.length) {
  const a = args.shift();
  if (a === "--runs") runs = Number(args.shift());
  else if (a === "--every") every = Number(args.shift());
}
if (!effectsPath || !oraclePath) {
  console.error("usage: check_live_particles.mjs <effects/<timeline>.json> <oracle dump> [--runs n] [--every s]");
  process.exit(2);
}
const effects = JSON.parse(readFileSync(effectsPath, "utf8"));
const oracle = JSON.parse(readFileSync(oraclePath, "utf8"));
const root = oracle.effect; // the effect's path under the timeline prefab, e.g. Root/UniqueRoot/Effect/X

function stats(points) {
  // points: array of [x, y, z, speed]
  const n = points.length;
  if (!n) return { n: 0 };
  const m = [0, 0, 0, 0], v = [0, 0, 0];
  for (const p of points) for (let k = 0; k < 4; k++) m[k] += p[k] / n;
  for (const p of points) for (let k = 0; k < 3; k++) v[k] += (p[k] - m[k]) ** 2 / n;
  return { n, mean: m.slice(0, 3), std: v.map(Math.sqrt), speed: m[3] };
}

// Unity: samples per system and time, pooled over its runs
const unity = new Map();
for (const s of oracle.samples) {
  const key = `${s.sys}@${s.t.toFixed(3)}`;
  if (!unity.has(key)) unity.set(key, { pts: [], runs: new Set() });
  const u = unity.get(key);
  u.runs.add(s.run);
  for (let i = 0; i < s.n; i++) {
    const tv = [s.total[i * 3], s.total[i * 3 + 1], s.total[i * 3 + 2]];
    u.pts.push([s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2], Math.hypot(...tv)]);
  }
}
const times = [...new Set(oracle.samples.map((s) => s.t))].sort((a, b) => a - b).filter((t) => Math.abs(t / every - Math.round(t / every)) < 1e-3);
const tEnd = Math.max(...times);

let bad = 0;
const fmt = (v) => v.map((x) => x.toFixed(2).padStart(6)).join(" ");
for (const sysPath of oracle.systems) {
  const full = `${root.split("/").slice(0, -1).join("/")}/${sysPath}`;
  const sys = effects.systems.find((s) => s.path === full);
  if (!sys) {
    console.log(`${sysPath}: not exported (draws nothing)`);
    continue;
  }
  // ours, pooled over `runs` seeds
  const ours = new Map();
  for (let run = 0; run < runs; run++) {
    const sim = new SystemSim(sys, hash(`${sysPath}#${run}`));
    let step = 0;
    for (const t of times) {
      const target = Math.round(t / STEP);
      while (step < target) { sim.step(STEP); step++; }
      const key = t.toFixed(3);
      if (!ours.has(key)) ours.set(key, []);
      for (const p of sim.particles) ours.get(key).push([...sim.toWorld(p.pos), Math.hypot(...sim.vectorToWorld(p.total))]);
    }
  }
  console.log(`== ${sysPath}`);
  for (const t of times) {
    const u = unity.get(`${sysPath}@${t.toFixed(3)}`);
    const su = stats(u ? u.pts : []), so = stats(ours.get(t.toFixed(3)));
    const nu = su.n / (u ? u.runs.size : 1), no = so.n / runs;
    const line = `  t=${t.toFixed(1).padStart(5)} n ${nu.toFixed(0).padStart(4)} / ${no.toFixed(0).padStart(4)}`;
    if (!su.n || !so.n) {
      const off = Math.abs(nu - no) > Math.max(2, 0.15 * Math.max(nu, no));
      if (off) bad++;
      console.log(line + (off ? "  <-- count" : ""));
      continue;
    }
    const dMean = Math.hypot(...su.mean.map((x, k) => x - so.mean[k]));
    const spread = Math.hypot(...su.std);
    const dStd = Math.hypot(...su.std.map((x, k) => x - so.std[k]));
    const flags = [];
    if (Math.abs(nu - no) > Math.max(2, 0.15 * Math.max(nu, no))) flags.push("count");
    if (dMean > 0.25 + 0.15 * spread) flags.push("mean");
    if (dStd > 0.25 + 0.2 * spread) flags.push("spread");
    if (Math.abs(su.speed - so.speed) > 0.2 + 0.15 * su.speed) flags.push("speed");
    if (flags.length) bad++;
    console.log(`${line}  mean ${fmt(su.mean)} / ${fmt(so.mean)}  std ${fmt(su.std)} / ${fmt(so.std)}  |v| ${su.speed.toFixed(2)} / ${so.speed.toFixed(2)}${flags.length ? "  <-- " + flags.join(", ") : ""}`);
  }
}
console.log(bad ? `${bad} sample(s) off (Unity / ours)` : `all samples within tolerance up to ${tEnd.toFixed(1)} s (Unity / ours)`);
process.exit(bad ? 1 : 0);

// particles.ts's World space + Inherit Velocity (Current) against Unity 2022.3 running the game's tears chin splash
// (#125; docs/story-reader.md "Tears"). TearsInheritProbe (an editor method in a BundleProbe copy) moves the prefab
// on a path, steps particle_splashL with Simulate(dt), and writes every particle per step for variants of the module:
// inherit_<variant>.jsonl ({s, t, emitter, p: [{pos, vel, anim, total}]}). This runs the same system on the same
// emitter path and compares what Unity's randoms don't decide: the inherited (animated) velocity, the shift it makes
// against the same system with the module off, and the limited speeds' range.
//   npx esbuild scripts/check_particle_inherit.ts --bundle --platform=node --format=esm --outfile=/tmp/cpi.mjs \
//     && node /tmp/cpi.mjs <tears dir>/<id>.json <probe out dir>
import { readFileSync } from "node:fs";
import { STEP, SystemSim, type SystemJson } from "../src/live/particles";

type V3 = [number, number, number];
interface Frame { s: number; t: number; root: V3; emitter: V3; p: { seed: number; pos: V3; vel: V3; anim: V3; total: V3 }[] }

const [jsonPath, probeDir] = process.argv.slice(2);
const tears = JSON.parse(readFileSync(jsonPath, "utf8"));
const base = tears.particles.find((p: { path: string }) => p.path.endsWith("particle_splashL"));
const frames = (v: string): Frame[] =>
  readFileSync(`${probeDir}/inherit_${v}.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));

function run(mult: number | null, limit: boolean, path: Frame[], dt: number) {
  const sys = { ...base, windows: [], rot: [0, 0, 0, 1], inherit: mult === null ? undefined : { mode: 1, curve: mult } } as SystemJson;
  if (!limit) delete sys.limit;
  // Simulate(0, restart) ran with the root at the path's start, (0, 0, 0)
  sys.pos = path[0].emitter.map((x, k) => x - path[0].root[k]) as V3;
  const sim = new SystemSim(sys, 7, true);
  let prev = sys.pos;
  const out: { seed: number; pos: V3; anim: V3; total: V3 }[][] = [];
  const ids = new Map<object, number>();
  for (const f of path) {
    const vel: V3 = [(f.emitter[0] - prev[0]) / dt, (f.emitter[1] - prev[1]) / dt, (f.emitter[2] - prev[2]) / dt];
    sim.setEmitter(f.emitter, [0, 0, 0, 1], vel);
    sim.step(dt);
    prev = f.emitter;
    out.push(sim.particles.map((p) => ({ seed: ids.get(p) ?? ids.set(p, ids.size).size - 1, pos: [...p.pos] as V3, anim: [...p.anim] as V3, total: [...p.total] as V3 })));
  }
  return out;
}

const len = (v: V3) => Math.hypot(v[0], v[1], v[2]);
let bad = 0;
function check(label: string, ok: boolean, detail: string) {
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}: ${detail}`);
}

// without the speed limit the module's effect doesn't depend on the randoms: the same shift against the module off
for (const [on, off, mult, dt] of [
  ["bignolim_lin", "offnolim_lin", -10, STEP],
  ["posnolim_lin", "offnolim_lin", 10, STEP],
  ["bignolim_sin", "offnolim_sin", -10, STEP],
  ["bignolim_lin30", "offnolim_lin30", -10, 1 / 30],
] as const) {
  const U = frames(on), Uoff = frames(off);
  const ours = run(mult, false, U, dt), oursOff = run(null, false, U, dt);
  let worstAnim = 0, worstShift = 0;
  for (let i = 0; i < U.length; i++) {
    if (!U[i].p.length || !ours[i].length) continue;
    worstAnim = Math.max(worstAnim, Math.abs(len(U[i].p[0].anim) - len(ours[i][0].anim)));
    const du = U[i].p[0].pos.map((x, k) => x - Uoff[i].p[0].pos[k]) as V3;
    const d = ours[i][0].pos.map((x, k) => x - oursOff[i][0].pos[k]) as V3;
    worstShift = Math.max(worstShift, len([du[0] - d[0], du[1] - d[1], du[2] - d[2]]));
  }
  check(on, worstAnim < 1e-4 && worstShift < 1e-4, `|anim| off by ${worstAnim.toExponential(2)} at most, shift vs off by ${worstShift.toExponential(2)} m`);
}

// the game's own multiplier: the same inherited velocity, frame by frame
{
  const U = frames("ship_lin"), ours = run(-0.04, true, U, STEP);
  let worst = 0;
  for (let i = 0; i < U.length; i++) if (U[i].p.length && ours[i].length) worst = Math.max(worst, len(U[i].p[0].anim.map((x, k) => x - ours[i][0].anim[k]) as V3));
  check("ship_lin", worst < 1e-5, `anim off by ${worst.toExponential(2)} at most`);
}

// the speed limit counts the inherited velocity: a particle's first limited speed is m + (|own + inherited| - m) x keep,
// with m its limit (its settled speed at 0.5 s), own its velocity without the module, keep (1 - dampen)^(30 dt)
function limitRule(label: string, big: { seed: number; anim: V3; total: V3 }[][], free: { seed: number; total: V3 }[][]) {
  const keep = Math.pow(1 - base.limit.dampen, STEP * 30);
  let worst = 0, n = 0;
  // the same particle at each step (the list closes up as they die): Unity's by its random seed, ours by identity
  for (const p of big[0]) {
    const late = big[29].find((q) => q.seed === p.seed), f = free[0].find((q) => q.seed === p.seed);
    if (!late || !f) continue;
    const m = len(late.total);
    const pre = len([f.total[0] + p.anim[0], f.total[1] + p.anim[1], f.total[2] + p.anim[2]]);
    worst = Math.max(worst, Math.abs(m + (pre - m) * keep - len(p.total)));
    n++;
  }
  check(label, n > 0 && worst < 0.02, `first limited speed off the rule by ${worst.toFixed(4)} at most (${n} particles)`);
}
const Ub = frames("big_lin");
limitRule("Unity big_lin", Ub.map((f) => f.p), frames("offnolim_lin").map((f) => f.p));
limitRule("ours big_lin", run(-10, true, Ub, STEP), run(null, false, Ub, STEP));
process.exit(bad ? 1 : 0);

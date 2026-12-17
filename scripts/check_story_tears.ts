// Check src/engine/tearsAnimator.ts against Unity running the game's tears prefab: TearsAnimatorProbe's frames
// (.inspect-tmp/unity-bundles/BundleProbe-tears, docs/story-reader.md "Tears"). Replays the probe's script (the calls
// TearsController makes, with fixed Flow_* triggers) at 60 fps and compares every frame's active flags, joint
// positions / rotations / scales, blend shape weights and material values with Unity's.
//   npx esbuild scripts/check_story_tears.ts --bundle --platform=node --format=esm --outfile=/tmp/check_story_tears.mjs \
//     && node /tmp/check_story_tears.mjs <tears dir>/<id>.json <id>.glb <id>_frames.jsonl [--verbose]
import { readFileSync } from "node:fs";
import { TearsAnimator, type ControllerJson } from "../src/engine/tearsAnimator";

const [jsonPath, glbPath, framesPath, ...flags] = process.argv.slice(2);
const verbose = flags.includes("--verbose");
const data = JSON.parse(readFileSync(jsonPath, "utf8")) as ControllerJson & { id: string };
const isKaho = data.id === "3d_tears_1031";

// blend shape order per renderer (the GLB's morph target names, Unity's channel order)
const glb = readFileSync(glbPath);
const jlen = glb.readUInt32LE(12);
const gltf = JSON.parse(glb.subarray(20, 20 + jlen).toString("utf8"));
const shapeIndex = new Map<string, number>(); // "<renderer name>|<channel>" -> index
for (const node of gltf.nodes) {
  if (node.mesh === undefined) continue;
  const names: string[] = gltf.meshes[node.mesh].extras?.targetNames ?? [];
  names.forEach((n, i) => shapeIndex.set(`${node.name}|${n}`, i));
}

// the probe's script (TearsAnimatorProbe.Script)
type Ev = { t: number; kind: "bool" | "float" | "trig" | "reset"; name?: string; v?: number };
const ev: Ev[] = [];
const B = (t: number, name: string, v: boolean) => ev.push({ t, kind: "bool", name, v: v ? 1 : 0 });
const T = (t: number, name: string) => ev.push({ t, kind: "trig", name });
const F = (t: number, name: string, v: number) => ev.push({ t, kind: "float", name, v });
const R = (t: number) => ev.push({ t, kind: "reset" });
const ex = isKaho ? "ADV_SETSUNAI" : "NORMAL_KANASHII";
const ex2 = isKaho ? "NORMAL_KANASHII" : "NORMAL_EGAO";
B(0, "IsCry", false); B(0, "2ndCry", false); B(0, "CanLoop", false); R(0);
F(0.2, "Expression_" + ex, 1);
B(0.5, "IsCry", true); B(0.5, "2ndCry", false); B(0.5, "CanLoop", false); R(0.5);
B(2.5, "IsCry", true); B(2.5, "2ndCry", true); B(2.5, "CanLoop", false); R(2.5);
B(5, "IsCry", true); B(5, "CanLoop", false); R(5);
T(5.5, "Flow_L_S01"); T(6.0, "Flow_R_S03"); T(6.5, "Flow_L_S03"); T(7.0, "Flow_R_S01");
B(8, "IsCry", true); B(8, "CanLoop", true); R(8);
T(8.5, "Flow_L_L01"); T(9.0, "Flow_R_L02"); T(9.5, "Flow_L_S02"); T(10.0, "Flow_R_S04"); T(10.5, "Flow_L_S04"); T(11.0, "Flow_W_E01");
B(12, "IsCry", true); B(12, "2ndCry", true); B(12, "CanLoop", false); R(12);
for (let k = 1; k <= 12; k++) { const v = k / 12; F(14 + k / 60, "Expression_" + ex, 1 - v); F(14 + k / 60, "Expression_" + ex2, v); }
F(15, "Blink", 1); F(15.3, "Blink", 0);
B(16, "IsCry", true); B(16, "2ndCry", false); B(16, "CanLoop", false); R(16);
const ex3 = isKaho ? "ADV_AWATERU" : "NORMAL_KANASHII-Close";
for (let k = 1; k <= 12; k++) { const v = k / 12; F(16.5 + k / 60, "Expression_" + ex2, 1 - v); F(16.5 + k / 60, "Expression_" + ex3, v); }
B(18, "IsCry", false); B(18, "2ndCry", false); B(18, "CanLoop", false); R(18);
ev.sort((a, b) => a.t - b.t);

const frames = readFileSync(framesPath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const anim = new TearsAnimator(data);
const nodes = data.nodes;
let next = 0;
const stats = { active: [0, 0], pos: [0, 0, 0], rot: [0, 0, 0], scale: [0, 0, 0], bs: [0, 0, 0], mat: [0, 0, 0] };
const firstBad: string[] = [];
const keys = Object.keys(data.defaults);
for (const fr of frames) {
  const t = fr.f / 60;
  while (next < ev.length && ev[next].t <= t + 1e-4) {
    const e = ev[next++];
    if (e.kind === "bool") anim.setBool(e.name!, e.v! > 0.5);
    else if (e.kind === "float") anim.setFloat(e.name!, e.v!);
    else if (e.kind === "trig") anim.setTrigger(e.name!);
    else for (const p of anim.paramNames(9)) if (p.includes("Flow_")) anim.resetTrigger(p);
  }
  anim.update(1 / 60);
  for (const k of keys) {
    const bar = k.indexOf("|");
    const path = nodes[Number(k.slice(0, bar))];
    const prop = k.slice(bar + 1);
    const mine = anim.values.get(k) ?? (typeof data.defaults[k] === "number" ? [data.defaults[k] as number] : (data.defaults[k] as number[]));
    const tr = fr.tr[path];
    const report = (what: string, err: number, unity: unknown) => {
      if (firstBad.length < 400 && (verbose || what !== "active")) firstBad.push(`f${fr.f} ${path} ${what}: mine ${JSON.stringify(mine.map((x: number) => +x.toFixed(4)))} unity ${JSON.stringify(unity)} (${err.toFixed(4)})`);
    };
    if (prop === "a") {
      stats.active[1]++;
      const on = TearsAnimator.active(mine)!;
      if (on !== (tr[0] === 1)) { stats.active[0]++; report("active", 1, tr[0]); }
    } else if (prop === "p" || prop === "s" || prop === "q") {
      const u = prop === "p" ? tr.slice(1, 4) : prop === "q" ? tr.slice(4, 8) : tr.slice(8, 11);
      let err: number;
      if (prop === "q") {
        const d = Math.abs(mine[0] * u[0] + mine[1] * u[1] + mine[2] * u[2] + mine[3] * u[3]);
        err = (2 * Math.acos(Math.min(1, d)) * 180) / Math.PI;
      } else err = Math.hypot(mine[0] - u[0], mine[1] - u[1], mine[2] - u[2]);
      const s = prop === "p" ? stats.pos : prop === "q" ? stats.rot : stats.scale;
      s[0] = Math.max(s[0], err); s[1] += err; s[2]++;
      if (err > (prop === "q" ? 0.5 : 1e-3)) report(prop, err, u);
    } else if (prop.startsWith("bs:")) {
      const name = path.split("/").pop()!;
      const idx = shapeIndex.get(`${name}|${prop.slice(3)}`);
      const u = idx === undefined ? undefined : fr.smr[path]?.[0]?.[idx];
      if (u === undefined) continue;
      const err = Math.abs(mine[0] - u);
      stats.bs[0] = Math.max(stats.bs[0], err); stats.bs[1] += err; stats.bs[2]++;
      if (err > 0.5) report(prop, err, u);
    } else if (prop.startsWith("m:")) {
      const block = fr.smr[path]?.[1];
      const [name, comp] = prop.slice(2).split(".");
      const u = block ? (name === "_MainTex_ST" ? block["xyzw".indexOf(comp)] : name === "_Transparency" ? block[4] : block[5]) : undefined;
      if (u === undefined) continue;
      const err = Math.abs(mine[0] - u);
      stats.mat[0] = Math.max(stats.mat[0], err); stats.mat[1] += err; stats.mat[2]++;
      if (err > 1e-3) report(prop, err, u);
    }
  }
}
const avg = (s: number[]) => (s[2] ? (s[1] / s[2]).toFixed(5) : "-");
console.log(`${data.id}: ${frames.length} frames`);
console.log(`  active flags wrong ${stats.active[0]} / ${stats.active[1]}`);
console.log(`  position max ${stats.pos[0].toFixed(5)} m, mean ${avg(stats.pos)}; rotation max ${stats.rot[0].toFixed(3)}°, mean ${avg(stats.rot)}; scale max ${stats.scale[0].toFixed(5)}`);
console.log(`  blend shapes max ${stats.bs[0].toFixed(3)}, mean ${avg(stats.bs)}; material values max ${stats.mat[0].toFixed(5)}, mean ${avg(stats.mat)}`);
if (firstBad.length) console.log((verbose ? firstBad : firstBad.slice(0, 12)).join("\n"));

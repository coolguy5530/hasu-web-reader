#!/usr/bin/env node
// Frame costs of the choreo viewer in headless Chrome (docs/choreo-viewer-performance.md):
//   node scripts/live_perf.mjs --url "http://127.0.0.1:5173/live.html?live=fes-20260330&stage=1" --t 2852 \
//     [--scenarios play,scrub,orbit] [--frames 120] [--runs 3] [--width 1280 --height 720 --dpr 1]
//     [--cpu-throttle 4] [--quality game|balanced|light|practice] [--eval "<js run on the page first>"] [--json out.json]
//     [--variants "name=js|name=js" --reset "js"] (each variant's js, after --reset, sets the stage `s` up; measured in turn with "base")
//     [--profile <prefix>: a CPU profile of each scenario's first measured run, <prefix>-<scenario>.cpuprofile, and its top functions]
// Loads the page at t (scripts/headless_live.mjs: waits for motion, costumes, venue), then drives
// window.__liveStage.update() itself in one synchronous loop per scenario, so the viewer's own loop can't
// draw in between:
// - play: t, t + 1/60, … (playback);
// - scrub: a drag back and forth over t ± 4 s in uneven steps (finding a moment; the chunks there are loaded), with
//   the stage told it's a drag (LiveStage.scrubbed) as the scrub bar does;
// - orbit: the free camera turning 1° a frame at t (paused, the camera moving).
// Per frame: cpu = update() until it returns (posing, tracks and the draw calls queued); frame = until a 1-pixel
// readPixels returns (the GPU finished too); gpu = the renderer.render() calls' GPU time from
// EXT_disjoint_timer_query_webgl2, summed per frame (not the bloom's or blits' own passes outside render()).
// Each scenario runs once to warm up, then --runs times; medians and p95 over all measured frames.
// --cpu-throttle is CDP's Emulation.setCPUThrottlingRate (4 ≈ a mid-range phone's CPU against this Mac's).
import { writeFileSync } from "node:fs";
import { holdHeavyLock } from "./heavy_lock.mjs";
import { launchChrome, openLiveAt, sleep } from "./headless_live.mjs";

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  if (!argv[i].startsWith("--") || argv[i + 1] === undefined) {
    console.error(`bad argument ${argv[i]}`);
    process.exit(1);
  }
  args[argv[i].slice(2)] = argv[i + 1];
}
const t = Number(args.t);
const width = Number(args.width ?? 1280);
const height = Number(args.height ?? 720);
const dpr = Number(args.dpr ?? 1);
const frames = Number(args.frames ?? 120);
const runs = Number(args.runs ?? 3);
const scenarios = (args.scenarios ?? "play,scrub,orbit").split(",").filter(Boolean);
const throttle = Number(args["cpu-throttle"] ?? 1);
const chrome = args.chrome ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!args.url || !Number.isFinite(t)) {
  console.error("usage: live_perf.mjs --url <live.html?live=…> --t <seconds> [--scenarios play,scrub,orbit] [--frames 120] [--runs 3] [--cpu-throttle 4] [--quality game] [--json out.json]");
  process.exit(1);
}

const QUALITY = {
  game: { lights: "full", bloom: true, faces: "all", secondary: true, crowd: true, resolution: 1, fpsCap: 0, plain: false, cull: false },
  balanced: { lights: "beams", bloom: true, faces: "near", secondary: true, crowd: true, resolution: 1, fpsCap: 0, plain: false, cull: false },
  light: { lights: "off", bloom: false, faces: "near", secondary: true, crowd: false, resolution: 0.75, fpsCap: 60, plain: false, cull: true },
  practice: { lights: "off", bloom: false, faces: "off", secondary: false, crowd: false, resolution: 0.75, fpsCap: 60, plain: true, cull: true },
};

// The page side: one scenario, `n` frames, returns per-frame [cpu, frame, gpu] in ms (gpu null when unsupported).
const PAGE = `(scenario, t0, n) => {
  const s = window.__liveStage, r = s.renderer, gl = r.getContext();
  const tq = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  const queries = [];
  let frameQ = null;
  if (!r.__perfWrapped) {
    const render = r.render.bind(r);
    r.render = (scene, cam) => {
      const hook = r.__perfHook;
      if (!hook) return render(scene, cam);
      const q = tq ? gl.createQuery() : null;
      if (q) gl.beginQuery(tq.TIME_ELAPSED_EXT, q);
      try { return render(scene, cam); } finally { if (q) gl.endQuery(tq.TIME_ELAPSED_EXT); hook(q, r.info.render.calls, r.info.render.triangles); }
    };
    r.__perfWrapped = true;
  }
  const px = new Uint8Array(4);
  const out = [];
  const cam = s.camera, target = s.controls.target;
  const orbitAxis = { x: 0, y: 1, z: 0 };
  // a drag over t0 ± 4 s: uneven steps, forward then back, like looking for a moment
  const scrubAt = (i) => {
    const u = (i / n) * 2; // 0..2: there and back
    const phase = u < 1 ? u : 2 - u;
    const wobble = 0.35 * Math.sin(i * 1.7) * (i % 3 === 0 ? 1 : 0.3);
    return t0 - 4 + 8 * phase + wobble;
  };
  for (let i = 0; i < n; i++) {
    let tt = t0;
    if (scenario === "play") tt = t0 + i / 60;
    else if (scenario === "scrub") {
      tt = scrubAt(i);
      s.scrubbed?.(); // as the scrub bar does on each of a drag's seeks (without: --variants "nolod=s.scrubbed=()=>{}" --reset "delete s.scrubbed")
    }
    else if (scenario === "orbit") {
      const a = Math.PI / 180;
      const dx = cam.position.x - target.x, dz = cam.position.z - target.z;
      cam.position.x = target.x + dx * Math.cos(a) - dz * Math.sin(a);
      cam.position.z = target.z + dx * Math.sin(a) + dz * Math.cos(a);
      cam.lookAt(target);
      s.invalidate();
    }
    const qs = [];
    let calls = 0, tris = 0;
    r.__perfHook = (q, c, tr) => { if (q) qs.push(q); calls += c; tris += tr; };
    const a = performance.now();
    s.update(tt, scenario === "play" ? 1 / 60 : undefined);
    const b = performance.now();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const c = performance.now();
    r.__perfHook = null;
    queries.push(qs);
    out.push([b - a, c - a, null, calls, tris]);
  }
  // the timer results arrive a little later
  return new Promise((resolve) => {
    const poll = (tries) => {
      const done = !tq || queries.every((qs) => qs.every((q) => gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)));
      if (!done && tries < 200) return setTimeout(() => poll(tries + 1), 10);
      const disjoint = tq && gl.getParameter(tq.GPU_DISJOINT_EXT);
      queries.forEach((qs, i) => {
        if (!tq || disjoint || !done) return;
        out[i][2] = qs.reduce((sum, q) => sum + gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6, 0);
        qs.forEach((q) => gl.deleteQuery(q));
      });
      resolve({ frames: out, timer: !!tq, disjoint: !!disjoint });
    };
    poll(0);
  });
}`;

const stat = (xs) => {
  const v = xs.filter((x) => x !== null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const q = (p) => v[Math.min(v.length - 1, Math.floor(p * v.length))];
  return { median: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), mean: +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2) };
};

/** The functions with the most self time in a CPU profile (and their total time), as text. */
function topFunctions(prof, n) {
  const byId = new Map(prof.nodes.map((x) => [x.id, x]));
  const dt = new Map();
  prof.samples.forEach((id, i) => dt.set(id, (dt.get(id) ?? 0) + (prof.timeDeltas[i] ?? 0)));
  const self = new Map();
  const total = new Map();
  const parent = new Map();
  for (const x of prof.nodes) for (const c of x.children ?? []) parent.set(c, x.id);
  const key = (x) => `${x.callFrame.functionName || "(anon)"} ${x.callFrame.url.split("/").pop().split("?")[0]}:${x.callFrame.lineNumber + 1}`;
  for (const [id, us] of dt) {
    const k = key(byId.get(id));
    self.set(k, (self.get(k) ?? 0) + us);
    const seen = new Set();
    for (let p = id; p !== undefined; p = parent.get(p)) {
      const kk = key(byId.get(p));
      if (seen.has(kk)) continue;
      seen.add(kk);
      total.set(kk, (total.get(kk) ?? 0) + us);
    }
  }
  const all = [...dt.values()].reduce((a, b) => a + b, 0);
  const rows = (m) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, us]) => `  ${(us / 1000).toFixed(1).padStart(8)} ms ${((100 * us) / all).toFixed(1).padStart(5)}%  ${k}`);
  return [`profile ${(all / 1000).toFixed(0)} ms; self:`, ...rows(self), "total:", ...rows(total)].join("\n");
}

let browser = null;

async function main() {
  await holdHeavyLock("live_perf.mjs", { kind: "exclusive" }); // measures frame times, so it runs alone (launchChrome's own call is then a no-op)
  browser = await launchChrome({ width, height, chrome });
  const { send, evaluate } = browser;
  if (dpr !== 1) await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile: false });
  if (args.quality) {
    const detail = QUALITY[args.quality];
    if (!detail) throw new Error(`unknown quality ${args.quality}`);
    // the saved choice, read when the page loads: open the origin once to write it
    const origin = new URL(args.url).origin;
    await send("Page.navigate", { url: `${origin}/favicon.png` });
    await sleep(500);
    await evaluate(`localStorage.setItem("live-viewer:detail", ${JSON.stringify(JSON.stringify(detail))})`);
  }
  await openLiveAt(browser, args.url, t);
  await sleep(Number(args.settle ?? 3000));
  if (args.eval) await evaluate(args.eval);
  const info = await evaluate(`(() => { const r = window.__liveStage.renderer, g = r.getContext(), x = g.getExtension("WEBGL_debug_renderer_info");
    return { gpu: x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : "?", canvas: [r.domElement.width, r.domElement.height] }; })()`);
  if (throttle !== 1) await send("Emulation.setCPUThrottlingRate", { rate: throttle });
  const result = { url: args.url, t, quality: args.quality ?? "auto", throttle, ...info, scenarios: {} };
  // variants: "name=js|name=js" (js run on the page before each of that variant's runs, with `s` the stage), measured
  // in turn within each run so the machine's load drifts over all of them alike; "base" (nothing) first
  const variants = [{ name: "base", js: "" }, ...(args.variants ?? "").split("|").filter(Boolean).map((v) => {
    const i = v.indexOf("=");
    return { name: v.slice(0, i), js: v.slice(i + 1) };
  })];
  const reset = args.reset ?? "";
  const apply = (v) => evaluate(`(() => { const s = window.__liveStage; ${reset}; ${v.js}; s.invalidate(); })()`);
  for (const sc of scenarios) {
    const all = new Map(variants.map((v) => [v.name, []]));
    for (const v of variants) {
      await apply(v);
      await evaluate(`(${PAGE})(${JSON.stringify(sc)}, ${t}, ${Math.min(frames, 30)})`, 300000); // warm-up
    }
    for (let i = 0; i < runs; i++) {
      for (const v of variants) {
        await apply(v);
        await sleep(300);
        const profile = args.profile && i === 0;
        if (profile) {
          await send("Profiler.enable");
          await send("Profiler.setSamplingInterval", { interval: 100 });
          await send("Profiler.start");
        }
        const res = await evaluate(`(${PAGE})(${JSON.stringify(sc)}, ${t}, ${frames})`, 300000);
        if (profile) {
          const { profile: prof } = await send("Profiler.stop");
          writeFileSync(`${args.profile}-${sc}-${v.name}.cpuprofile`, JSON.stringify(prof));
          console.log(`${sc} ${v.name}: ${topFunctions(prof, Number(args.top ?? 25))}`);
        }
        all.get(v.name).push(...res.frames);
      }
    }
    await apply(variants[0]);
    for (const v of variants) {
      const f = all.get(v.name);
      const r = {
        cpu: stat(f.map((x) => x[0])),
        frame: stat(f.map((x) => x[1])),
        gpu: stat(f.map((x) => x[2])),
        draws: stat(f.map((x) => x[3])),
        triangles: stat(f.map((x) => x[4])),
      };
      (result.scenarios[sc] ??= {})[v.name] = r;
      console.log(`${sc.padEnd(6)} ${v.name.padEnd(10)} cpu ${r.cpu.median} ms (p95 ${r.cpu.p95})  frame ${r.frame.median} (p95 ${r.frame.p95})  gpu ${r.gpu?.median ?? "–"} (p95 ${r.gpu?.p95 ?? "–"})  draws ${r.draws.median}`);
    }
  }
  console.error(`renderer: ${info.gpu}, canvas ${info.canvas.join("×")}, cpu throttle ${throttle}×`);
  if (args.json) writeFileSync(args.json, JSON.stringify(result, null, 2));
}

main().then(
  () => { browser?.cleanup(); process.exit(0); },
  (e) => { console.error(String(e.message ?? e)); browser?.cleanup(); process.exit(1); },
);

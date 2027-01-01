#!/usr/bin/env node
// What the campus walk's field stage (src/campus/fieldStage.ts, the Bloom Garden Party switch) adds on a phone: memory,
// and frame times while it loads and after (docs/campus.md, "The field stage"):
//   node scripts/campus_memory.mjs --url "http://localhost:4231/campus.html" [--settle 20] [--cpu-throttle 1] \
//     [--slot Morning] [--cycles 2] [--desktop 1] [--out mem.json]
// (the rooms behind the campus's doors load ahead since seamless doors became the default, 2026-12-31: add
// `?seamless=0` to compare with figures from before)
// Headless Chrome through Playwright (as story_memory.mjs: --no-sandbox, ANGLE/Metal, an iPhone's 390×844 at DPR 3, a
// touch screen so the walk takes its phone limits) opens the walk twice, each page fresh, at the start spot with the
// clock pinned to one slot:
//   - "on": the switch as it starts (on); waits for the stage to be in, samples, then turns the switch off and on again
//     `--cycles` times and off at the end, sampling after each (does the stage let go of what it held?), and times each
//     load the switch starts (frames and long tasks, with nothing else loading then);
//   - "off": the switch turned off before the walk is up, so the stage never loads; the baseline.
// Each sample (after a forced GC) is story_memory.mjs's probe (V8's heap plus ArrayBuffer backing stores; WebGL textures,
// buffers and renderbuffers allocated and not deleted), the renderer's and GPU process's resident memory (ps), and 120
// frames at two views (the follow camera at the start spot, and a free camera 40 m from the stage (its sets) looking at it): the
// interval between frames, the GPU time of the frame's render() calls (EXT_disjoint_timer_query_webgl2), draw calls and
// triangles (CampusStage.diagnostics()). The "on" page also records every frame's interval and the long tasks from the
// walk being up to the stage being in and 10 s after (what loading it costs the frames).
// `--cpu-throttle 4` is CDP's Emulation.setCPUThrottlingRate (live_perf.mjs: ≈ a mid-range phone's CPU against this
// Mac's) for the frame times; the memory doesn't change with it. This Mac's GPU isn't a phone's: its GPU times only
// compare the two pages.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { holdHeavyLock } from "./heavy_lock.mjs";
import { gpuTracker } from "./memory_probe.mjs";

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, "")] = argv[i + 1];
if (!args.url) {
  console.error("usage: campus_memory.mjs --url <campus.html> [--settle 20] [--cpu-throttle 1] [--slot Morning] [--cycles 2] [--desktop 1] [--chrome <path>] [--out mem.json]");
  process.exit(1);
}
const settle = Number(args.settle ?? 20) * 1000;
const throttle = Number(args["cpu-throttle"] ?? 1);
const slot = args.slot ?? "Morning";

/** Runs in the page before its scripts: every frame's interval, the long tasks, and the GPU time of the stage's render() calls. */
function frameRecorder() {
  const frames = []; // [t, interval ms, gpu ms | null, field: 0 none, 1 loading, 2 in]
  const longTasks = [];
  window.__frames = frames;
  window.__longTasks = longTasks;
  try {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => longTasks.push([e.startTime, e.duration]))).observe({ type: "longtask", buffered: true });
  } catch {
    // (no long tasks)
  }
  let tq = null, gl = null, queries = [], pending = [];
  const hook = () => {
    const s = window.__campusStage;
    if (!s || s.renderer.__timed) return;
    const r = s.renderer;
    gl = r.getContext();
    tq = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    const render = r.render.bind(r);
    r.render = (scene, cam) => {
      const q = tq ? gl.createQuery() : null;
      if (q) gl.beginQuery(tq.TIME_ELAPSED_EXT, q);
      try {
        return render(scene, cam);
      } finally {
        if (q) {
          gl.endQuery(tq.TIME_ELAPSED_EXT);
          queries.push(q);
        }
      }
    };
    r.__timed = true;
  };
  let last = performance.now(), prev = null;
  const step = (t) => {
    hook();
    // (this step runs before the walk's tick in a frame, so the render() calls since the last step were the last row's)
    if (queries.length && prev) pending.push([prev, queries]);
    queries = [];
    const s = window.__campusStage;
    // (the stage: the reference's campus with its festival, and the two sets of its own; fieldStage.ts)
    const field = s?.field && s.outdoor?.festival && !s.outdoorLoading ? 2 : s?.fieldLoading || s?.outdoorLoading ? 1 : 0;
    const row = [t, t - last, null, field];
    frames.push(row);
    if (frames.length > 20000) frames.splice(0, 10000); // (the recorder's own memory kept small: a few minutes of frames)
    prev = row;
    last = t;
    // the timer results of earlier frames, as they arrive
    if (tq && pending.length) {
      const disjoint = gl.getParameter(tq.GPU_DISJOINT_EXT);
      while (pending.length && pending[0][1].every((q) => gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE))) {
        const [r, qs] = pending.shift();
        if (!disjoint) r[2] = qs.reduce((sum, q) => sum + gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6, 0);
        qs.forEach((q) => gl.deleteQuery(q));
      }
      if (pending.length > 600) pending.splice(0, pending.length - 600).forEach(([, qs]) => qs.forEach((q) => gl.deleteQuery(q)));
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** The page: the field stage in (the reference's campus with its festival, and fieldStage.ts's two sets), or out. */
const stageIn = () => { const s = window.__campusStage; return !!(s.field && s.outdoor?.festival && !s.outdoorLoading); };
const stageOut = () => { const s = window.__campusStage; return !!(s.outdoor && !s.outdoor.festival && !s.outdoorLoading && !s.field); };

const stat = (xs) => {
  const v = xs.filter((x) => x !== null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const q = (p) => v[Math.min(v.length - 1, Math.floor(p * v.length))];
  return { n: v.length, median: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), max: +v[v.length - 1].toFixed(1) };
};
/** The frames from a to b (page ms). */
const span = (frames, a, b) => frames.filter((f) => f[0] >= a && f[0] < b);
/** The long tasks that started from a to b: how many, their sum and the longest (ms). */
const tasks = (longTasks, a, b) => {
  const t = longTasks.filter(([s]) => s >= a && s < b);
  return { count: t.length, totalMs: Math.round(t.reduce((s, [, d]) => s + d, 0)), maxMs: Math.round(Math.max(0, ...t.map(([, d]) => d))) };
};
/** When the stage came in: the first frame from `at` on that saw it (its load's end, without the polling's delay). */
const cameIn = (frames, at) => frames.find((f) => f[0] >= at && f[3] === 2)?.[0];

await holdHeavyLock("campus_memory.mjs", { kind: "exclusive" }); // measures memory and time, so it runs alone on the Mac
const { chromium } = await import("playwright");
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const browser = await chromium.launch({
  executablePath: args.chrome ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: [
    "--headless=new", "--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio",
    "--autoplay-policy=no-user-gesture-required",
    ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=localhost;127.0.0.1;[::1]"] : []),
  ],
});
/** This browser's renderer and GPU processes' resident memory, MB (ps; decoded images and drivers' copies included). */
const resident = () => {
  const procs = execFileSync("ps", ["-axo", "pid=,ppid=,rss=,command="], { encoding: "utf8" }).split("\n")
    .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean)
    .map(([, pid, ppid, rss, cmd]) => ({ pid: +pid, ppid: +ppid, mb: +rss / 1024, cmd }));
  const main = procs.find((p) => p.ppid === process.pid && p.cmd.includes("--remote-debugging-pipe"));
  if (!main) return null; // (Chrome not found as Playwright starts it)
  const kids = procs.filter((p) => p.ppid === main?.pid);
  const sum = (type) => Math.round(kids.filter((p) => p.cmd.includes(`--type=${type}`)).reduce((s, p) => s + p.mb, 0));
  return { renderer: sum("renderer"), gpuProcess: sum("gpu-process") };
};

const out = { url: args.url, throttle, slot, pages: {} };
let stageView = null; // the free camera's pose at the stage, found on the "on" page, used on both

async function visit(name) {
  const context = await browser.newContext(args.desktop === "1"
    ? { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 }
    : { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await context.addInitScript(gpuTracker);
  await context.addInitScript(frameRecorder);
  const page = await context.newPage();
  page.on("pageerror", (e) => console.warn(`[${name}] pageerror:`, e.message));
  page.on("console", (m) => /\[campus\] the field stage|out of memory|context lost/i.test(m.text()) && console.log(`[${name}] ${m.text()}`));
  const cdp = await context.newCDPSession(page);
  if (throttle !== 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle });
  const samples = [];
  const res = { samples };
  try {
    const t0 = Date.now();
    await page.goto(args.url);
    await page.waitForFunction(() => !!window.__campusStage, null, { timeout: 120000 });
    // (the slot pinned before the walk is up, so both pages light and populate the campus the same; the switch off before
    // it, so the "off" page never starts the stage's load)
    await page.evaluate(([slot, on]) => {
      const s = window.__campusStage;
      s.schedule.setPinned(slot);
      if (!on) s.calendar.setBloomGardenParty(false);
    }, [slot, name === "on"]);
    await page.waitForFunction(() => window.__campusStage.walk.status === "ready", null, { timeout: 600000, polling: 250 });
    res.readyS = (Date.now() - t0) / 1000;
    const readyAt = await page.evaluate(() => performance.now());
    console.log(`[${name}] walk up in ${res.readyS.toFixed(1)} s`);

    if (name === "on") {
      await page.waitForFunction(stageIn, null, { timeout: 600000, polling: 100 });
      await page.waitForTimeout(10000);
      // the frames from the walk up to 10 s after the stage came in, split by where the load was
      const [frames, longTasks] = await page.evaluate(() => [window.__frames, window.__longTasks]);
      const from = frames.findIndex((f) => f[3] === 1);
      const startAt = from >= 0 ? frames[from][0] : readyAt;
      const inAt = cameIn(frames, startAt);
      const before = [Math.max(readyAt, startAt - 10000), startAt];
      res.load = {
        startAfterReadyS: +((startAt - readyAt) / 1000).toFixed(1),
        loadS: +((inAt - startAt) / 1000).toFixed(1),
        before: { frameMs: stat(span(frames, ...before).map((f) => f[1])), longTasks: tasks(longTasks, ...before) },
        loading: { frameMs: stat(span(frames, startAt, inAt).map((f) => f[1])), longTasks: tasks(longTasks, startAt, inAt) },
        after10s: { frameMs: stat(span(frames, inAt, inAt + 10000).map((f) => f[1])), longTasks: tasks(longTasks, inAt, inAt + 10000) },
        worst: span(frames, startAt, inAt + 2000).sort((a, b) => b[1] - a[1]).slice(0, 5).map((f) => ({ atS: +((f[0] - startAt) / 1000).toFixed(2), ms: Math.round(f[1]) })),
      };
      console.log(`[${name}] the stage in ${res.load.loadS} s:`, JSON.stringify(res.load));
      stageView = await page.evaluate(() => {
        const s = window.__campusStage, group = s.field.group;
        // (the stage's box, from the world matrices of what it draws; an InstancedMesh's box covers its instances)
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        group.updateMatrixWorld(true);
        group.traverse((o) => {
          if (!o.geometry) return;
          if (o.isInstancedMesh) o.computeBoundingBox();
          else o.geometry.computeBoundingBox?.();
          const b = o.isInstancedMesh ? o.boundingBox : o.geometry.boundingBox;
          if (!b) return;
          for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
            const e = o.matrixWorld.elements;
            const w = [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]];
            for (let i = 0; i < 3; i++) (min[i] = Math.min(min[i], w[i])), (max[i] = Math.max(max[i], w[i]));
          }
        });
        const c = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
        // 40 m from its middle towards where the camera is now, 12 m up, looking at its middle
        const p = s.camera.position;
        const d = Math.hypot(p.x - c[0], p.z - c[2]) || 1;
        const at = [c[0] + ((p.x - c[0]) / d) * 40, c[1] + 12, c[2] + ((p.z - c[2]) / d) * 40];
        const look = [c[0] - at[0], c[1] - at[1], c[2] - at[2]];
        const l = Math.hypot(...look);
        return { at, yaw: Math.atan2(look[0], look[2]), pitch: -Math.asin(look[1] / l), box: { min, max } };
      });
      res.stageView = stageView;
      await page.waitForTimeout(Math.max(0, settle - 10000));
    } else {
      await page.waitForFunction(stageOut, null, { timeout: 600000, polling: 100 });
      await page.waitForTimeout(settle);
    }

    const views = async (label) => {
      for (const view of ["start", "stage"]) {
        if (view === "stage" && !stageView) continue;
        const ok = await page.evaluate(([view, v]) => {
          const s = window.__campusStage;
          if (view === "start") return s.setFreeCam(false);
          if (!s.setFreeCam(true)) return false; // (a minigame or a show has the camera)
          s.camera.position.set(...v.at);
          s.freeCam = { yaw: v.yaw, pitch: v.pitch };
          return true;
        }, [view, stageView]);
        if (!ok) {
          console.warn(`[${name}] ${label}: no free camera, so no stage view`);
          continue;
        }
        await page.waitForTimeout(3000);
        const from = await page.evaluate(() => performance.now());
        await page.waitForFunction((t) => window.__frames.filter((f) => f[0] > t).length >= 121, from, { timeout: 120000 });
        await page.waitForTimeout(500); // (the timer results of the last frames)
        // (121 rows: the 120 frames after `from`, each row's GPU time arriving with the next)
        const [rows, d] = await page.evaluate((t) => [window.__frames.filter((f) => f[0] > t).slice(0, 120), window.__campusStage.diagnostics()], from);
        const s = {
          label, view,
          frameMs: stat(rows.map((f) => f[1])),
          gpuMs: stat(rows.map((f) => f[2])),
          drawCalls: d.drawCalls, triangles: d.triangles, programs: d.programs, geometries: d.geometries, textures: d.textures,
          groundTriangles: d.groundTriangles, canvas: d.canvas, lowMemory: d.lowMemory, day: d.day.slot,
        };
        if (view === "start") {
          for (let i = 0; i < 3; i++) await cdp.send("HeapProfiler.collectGarbage");
          await page.waitForTimeout(500);
          const heap = await cdp.send("Runtime.getHeapUsage");
          const m = await page.evaluate(() => window.__memProbe());
          s.jsMB = +((heap.usedSize + (heap.backingStorageSize ?? 0)) / 1e6).toFixed(1);
          s.heapMB = +(heap.usedSize / 1e6).toFixed(1);
          s.buffersMB = +((heap.backingStorageSize ?? 0) / 1e6).toFixed(1);
          s.gpuMB = +m.gpuMB.toFixed(1);
          s.texMB = +m.texMB.toFixed(1);
          s.texCount = m.textures;
          s.glBufMB = +m.bufMB.toFixed(1);
          s.rbMB = +m.rbMB.toFixed(1);
          s.totalMB = +(s.jsMB + s.gpuMB).toFixed(1);
          s.resident = resident();
        }
        samples.push(s);
        console.log(`[${name}] ${label} @${view}:`, JSON.stringify(s));
      }
      await page.evaluate(() => window.__campusStage.setFreeCam(false));
    };

    await views(name === "on" ? "stage in" : "never loaded");
    if (name === "on") {
      // the switch off and on --cycles times; each load from the switch timed on its own (nothing else loading then)
      res.toggleLoads = [];
      const toggle = async (on) => {
        const at = await page.evaluate((on) => (window.__campusStage.calendar.setBloomGardenParty(on), performance.now()), on);
        if (on) {
          await page.waitForFunction(stageIn, null, { timeout: 600000, polling: 100 });
          await page.waitForTimeout(2000);
          const [frames, longTasks] = await page.evaluate(() => [window.__frames, window.__longTasks]);
          const inAt = cameIn(frames, at);
          const rows = span(frames, at, inAt + 2000);
          const l = {
            loadS: +((inAt - at) / 1000).toFixed(2),
            frameMs: stat(rows.map((f) => f[1])),
            longTasks: tasks(longTasks, at, inAt + 2000),
            over50ms: rows.filter((f) => f[1] > 50).length,
          };
          res.toggleLoads.push(l);
          console.log(`[${name}] load from the switch:`, JSON.stringify(l));
        } else {
          // (the reference's campus loaded again without the festival)
          await page.waitForFunction(stageOut, null, { timeout: 600000, polling: 100 });
        }
        await page.waitForTimeout(5000);
      };
      for (let c = 1; c <= Number(args.cycles ?? 2); c++) {
        await toggle(false);
        await views(`off ${c}`);
        await toggle(true);
        await views(`on ${c}`);
      }
      await toggle(false);
      await views("off at the end");
    }
    res.log = await page.evaluate(() => window.__campusLog?.()?.split("\n").filter((l) => /field|hitch|warn|error/i.test(l)).slice(-40));
  } finally {
    await context.close();
  }
  return res;
}

try {
  out.pages.on = await visit("on");
  out.pages.off = await visit("off");
} finally {
  await browser.close();
}
if (args.out) writeFileSync(args.out, JSON.stringify(out, null, 1));

// the table: each sample's memory at the start spot, and the frames at both views
const f = (x) => (x === undefined || x === null ? "" : typeof x === "number" ? x.toFixed(0) : x);
console.log("\n| page | sample | total MB | JS heap + buffers | GPU (textures) | renderer / GPU process RSS | start: draws, triangles, GPU ms | stage view: draws, triangles, GPU ms |");
console.log("| --- | --- | --- | --- | --- | --- | --- | --- |");
for (const [name, p] of Object.entries(out.pages)) {
  const labels = [...new Set(p.samples.map((s) => s.label))];
  for (const label of labels) {
    const a = p.samples.find((s) => s.label === label && s.view === "start");
    const b = p.samples.find((s) => s.label === label && s.view === "stage");
    const fr = (s) => (s ? `${s.drawCalls}, ${(s.triangles / 1e3).toFixed(0)}k, ${s.gpuMs?.median ?? "–"} (p95 ${s.gpuMs?.p95 ?? "–"})` : "");
    console.log(`| ${name} | ${label} | ${f(a.totalMB)} | ${f(a.jsMB)} | ${f(a.gpuMB)} (${f(a.texMB)}) | ${a.resident ? `${a.resident.renderer} / ${a.resident.gpuProcess}` : "–"} | ${fr(a)} | ${fr(b)} |`);
  }
}

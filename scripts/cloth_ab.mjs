#!/usr/bin/env node
// The MagicaCloth solvers side by side in the choreo viewer: the WASM one (src/engine/clothWasm.ts, the default) and
// cloth.ts's own (`&cloth=ts`), each in a fresh page at the same moment, driven by window.__liveStage.update() as
// scripts/live_perf.mjs does (playback, t + i/60).
//   perf:   node scripts/cloth_ab.mjs perf --url "http://127.0.0.1:5173/live.html?live=fes-20260330&stage=1" --t 2852 \
//             [--rounds 3] [--frames 240] [--width 390 --height 844 --dpr 3] [--cpu-throttle 4] [--quality light] [--json out.json]
//           The two pages in turn, the order swapped each round (other sessions' load moves both alike). Per frame:
//           cpu = update() until it returns, frame = until a 1-pixel readback returns, cloth = the members' cloth.update()
//           calls alone. Medians and p95 over every round's frames.
//   frames: node scripts/cloth_ab.mjs frames --url … --t 2852 --seconds 30 --out <dir> [--fps 30] [--width 1280 --height 720]
//           Playback from t, one PNG every 1/fps s of stream time into <dir>/wasm/ and <dir>/ts/ (f00000.png, …):
//           the same frames from both solvers, for scripts/cloth_ab_compare.py and the side-by-side videos. --engines ts
//           (or wasm) captures just one.
//   realtime: node scripts/cloth_ab.mjs realtime --url … --t 2852 --out <dir> [--seconds 30]
//           Real playback (the viewer's own loop, started with Space) at phone class, TS then WASM, recorded with CDP's
//           screencast into <dir>/<engine>/ (JPEGs and an ffmpeg concat list.txt with each frame's duration), with the
//           frames per second the page achieves drawn on it and written to fps.json.
// --eval "<js>": run on each page once it's loaded (e.g. the fan cam on a member: __liveStage.fanCam(cid)).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { holdHeavyLock } from "./heavy_lock.mjs";
import { launchChrome, openLiveAt, sleep } from "./headless_live.mjs";

const mode = process.argv[2];
const args = {};
const argv = process.argv.slice(3);
for (let i = 0; i < argv.length; i += 2) {
  if (!argv[i].startsWith("--") || argv[i + 1] === undefined) {
    console.error(`bad argument ${argv[i]}`);
    process.exit(1);
  }
  args[argv[i].slice(2)] = argv[i + 1];
}
const t = Number(args.t);
if (!["perf", "frames", "realtime"].includes(mode) || !args.url || !Number.isFinite(t) || (mode !== "perf" && !args.out)) {
  console.error("usage: cloth_ab.mjs perf|frames|realtime --url <live.html?live=…> --t <seconds> [frames, realtime: --out <dir> --seconds 30]");
  process.exit(1);
}
const phone = mode !== "frames";
const width = Number(args.width ?? (phone ? 390 : 1280));
const height = Number(args.height ?? (phone ? 844 : 720));
const dpr = Number(args.dpr ?? (phone ? 3 : 1));
const throttle = Number(args["cpu-throttle"] ?? (phone ? 4 : 1));
const quality = args.quality ?? (phone ? "light" : "game");
const QUALITY_NAMES = ["game", "light"];
if (!QUALITY_NAMES.includes(quality)) {
  console.error(`--quality ${quality}: one of ${QUALITY_NAMES.join(", ")}`);
  process.exit(1);
}
const ENGINES = (args.engines ?? "wasm,ts").split(","); // frames: --engines ts to capture one again

// live_perf.mjs's presets
const QUALITY = {
  game: { lights: "full", bloom: true, faces: "all", secondary: true, crowd: true, resolution: 1, fpsCap: 0, plain: false, cull: false },
  light: { lights: "off", bloom: false, faces: "near", secondary: true, crowd: false, resolution: 0.75, fpsCap: 60, plain: false, cull: true },
};

const urlFor = (engine) => {
  const u = new URL(args.url);
  if (engine === "ts") u.searchParams.set("cloth", "ts");
  return u.toString();
};

// Wraps every member's cloth.update (again each frame: rigs come and go) to add its time to window.__clothMs.
const WRAP = `(() => {
  const s = window.__liveStage;
  let magica = 0, utj = 0;
  for (const m of s.members.values()) for (const rig of m.ready.values()) {
    const c = rig.cloth;
    if (!c) continue;
    if (c.system === "magica2") magica++; else utj++;
    if (c.__timed) continue;
    const update = c.update.bind(c);
    c.update = (dt, x) => { const a = performance.now(); try { update(dt, x); } finally { window.__clothMs += performance.now() - a; } };
    c.__timed = true;
  }
  return { magica, utj };
})()`;

const ENGINE_USED = `(() => ({
  wasmFetched: performance.getEntriesByType("resource").some((e) => e.name.includes("clothWasm.wasm")),
}))()`;

const PLAY = `(t0, n, wrap) => {
  const s = window.__liveStage, gl = s.renderer.getContext(), px = new Uint8Array(4), out = [];
  for (let i = 0; i < n; i++) {
    wrap();
    window.__clothMs = 0;
    const a = performance.now();
    s.update(t0 + i / 60, 1 / 60);
    const b = performance.now();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    out.push([b - a, performance.now() - a, window.__clothMs]);
  }
  return out;
}`;

const stat = (xs) => {
  const v = [...xs].sort((a, b) => a - b);
  const q = (p) => v[Math.min(v.length - 1, Math.floor(p * v.length))];
  return { median: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2) };
};

async function openEngine(browser, engine) {
  const { send, evaluate } = browser;
  await send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await openLiveAt(browser, urlFor(engine), t);
  await sleep(Number(args.settle ?? 3000));
  const used = await evaluate(ENGINE_USED);
  const cloths = await evaluate(WRAP);
  if (args.eval) console.log(`${engine}: --eval gave ${JSON.stringify(await evaluate(args.eval))}`);
  if ((engine === "wasm") !== used.wasmFetched) throw new Error(`${engine}: the WASM solver was ${used.wasmFetched ? "" : "not "}fetched`);
  return cloths;
}

async function perf(browser) {
  const { send, evaluate } = browser;
  const frames = Number(args.frames ?? 240), rounds = Number(args.rounds ?? 3);
  const all = { wasm: [], ts: [] };
  let cloths = null;
  for (let r = 0; r < rounds; r++) {
    for (const engine of r % 2 ? [...ENGINES].reverse() : ENGINES) {
      cloths = await openEngine(browser, engine);
      if (throttle !== 1) await send("Emulation.setCPUThrottlingRate", { rate: throttle });
      const run = (t0, n) => evaluate(`(${PLAY})(${t0}, ${n}, () => ${WRAP})`, 600000);
      await run(t - 1, 60); // warm-up (JIT), not counted: the second before t, then on from t
      const f = await run(t, frames);
      all[engine].push(...f);
      const s = (k) => stat(f.map((x) => x[k])).median;
      console.log(`round ${r + 1} ${engine.padEnd(4)}: cpu ${s(0)} ms, frame ${s(1)} ms, cloth ${s(2)} ms (median of ${frames})`);
    }
  }
  const summary = Object.fromEntries(ENGINES.map((e) => [e, {
    cpu: stat(all[e].map((x) => x[0])), frame: stat(all[e].map((x) => x[1])), cloth: stat(all[e].map((x) => x[2])),
  }]));
  console.log(`\n${cloths.magica} MagicaCloth and ${cloths.utj} UTJ costumes; ${width}x${height} dpr ${dpr}, ${throttle}x CPU, ${quality}`);
  for (const e of ENGINES) {
    const s = summary[e];
    console.log(`${e.padEnd(4)}: cpu ${s.cpu.median} (p95 ${s.cpu.p95}) ms, frame ${s.frame.median} (p95 ${s.frame.p95}) ms, cloth ${s.cloth.median} (p95 ${s.cloth.p95}) ms`);
  }
  if (args.json) writeFileSync(args.json, JSON.stringify({ args, cloths, summary, frames: all }, null, 1));
}

async function frames(browser) {
  const { evaluate } = browser;
  const fps = Number(args.fps ?? 30), n = Math.round(Number(args.seconds ?? 30) * fps), per = Math.round(60 / fps);
  for (const engine of ENGINES) {
    const dir = join(args.out, engine);
    mkdirSync(dir, { recursive: true });
    await openEngine(browser, engine);
    for (let i = 0; i < n; i++) {
      // per 1/60 s steps, then the frame drawn by the last (toDataURL in the same task reads it back)
      const png = await evaluate(`(() => {
        const s = window.__liveStage;
        for (let k = 0; k < ${per}; k++) s.update(${t} + (${i * per} + k) / 60, 1 / 60);
        return s.renderer.domElement.toDataURL("image/png");
      })()`, 120000);
      writeFileSync(join(dir, `f${String(i).padStart(5, "0")}.png`), Buffer.from(png.split(",")[1], "base64"));
      if (i % 150 === 0) console.log(`${engine}: ${i}/${n}`);
    }
  }
}

// The page's own frame rate, drawn top left (and kept in window.__fps, one value a second).
const FPS_OVERLAY = (label) => `(() => {
  const d = document.createElement("div");
  d.style.cssText = "position:fixed;left:8px;top:8px;z-index:99999;font:600 15px/1.3 -apple-system,Helvetica,sans-serif;color:#fff;background:rgba(0,0,0,.72);padding:6px 9px;border-radius:6px;pointer-events:none;white-space:pre";
  document.body.appendChild(d);
  let n = 0, last = performance.now(), shown = "…";
  window.__fps = [];
  const tick = (now) => {
    n++;
    if (now - last >= 1000) { shown = (n * 1000 / (now - last)).toFixed(0); window.__fps.push(+shown); n = 0; last = now; }
    d.textContent = ${JSON.stringify(label)} + "\\n" + shown + " fps (${throttle}x slower CPU)";
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

async function realtime(browser) {
  const { send, evaluate } = browser;
  const seconds = Number(args.seconds ?? 30);
  for (const engine of ["ts", "wasm"]) {
    await openEngine(browser, engine);
    await evaluate(FPS_OVERLAY(engine === "ts" ? "Before: TS cloth (main)" : "After: WASM cloth"));
    if (throttle !== 1) await send("Emulation.setCPUThrottlingRate", { rate: throttle });
    const frames = [];
    const onFrame = (m) => {
      if (m.method !== "Page.screencastFrame") return;
      frames.push({ data: m.params.data, ts: m.params.metadata.timestamp });
      send("Page.screencastFrameAck", { sessionId: m.params.sessionId }).catch(() => {});
    };
    browser.onEvent(onFrame);
    await send("Page.startScreencast", { format: "jpeg", quality: 85, maxWidth: width * 2, maxHeight: height * 2 });
    for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    await sleep(seconds * 1000 + 1500);
    await send("Page.stopScreencast");
    browser.offEvent(onFrame);
    const fps = await evaluate("window.__fps");
    const dir = join(args.out, engine);
    mkdirSync(dir, { recursive: true });
    const list = [];
    frames.forEach((f, i) => {
      const name = `f${String(i).padStart(5, "0")}.jpg`;
      writeFileSync(join(dir, name), Buffer.from(f.data, "base64"));
      if (f.ts - frames[0].ts <= seconds) list.push(`file '${name}'`, `duration ${((frames[i + 1]?.ts ?? f.ts + 1 / 30) - f.ts).toFixed(4)}`);
    });
    writeFileSync(join(dir, "list.txt"), list.join("\n") + "\n");
    writeFileSync(join(dir, "fps.json"), JSON.stringify(fps));
    const v = fps.slice(2).sort((a, b) => a - b);
    console.log(`${engine}: ${frames.length} frames recorded; the page's fps median ${v[Math.floor(v.length / 2)]}, lowest ${v[0]}`);
  }
}

let browser = null;
async function main() {
  // perf and realtime measure time, so they run alone (launchChrome's own call is then a no-op)
  await holdHeavyLock(`cloth_ab.mjs ${mode}`, mode !== "frames" ? { kind: "exclusive" } : {});
  browser = await launchChrome({ width, height });
  const { send, evaluate } = browser;
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile: mode === "realtime" });
  // the dev server's hundreds of module requests overflow the default 250 entries ENGINE_USED reads
  await send("Page.addScriptToEvaluateOnNewDocument", { source: "performance.setResourceTimingBufferSize(100000)" });
  await send("Page.navigate", { url: `${new URL(args.url).origin}/favicon.png` });
  await sleep(500);
  await evaluate(`localStorage.setItem("live-viewer:detail", ${JSON.stringify(JSON.stringify(QUALITY[quality]))})`);
  await (mode === "perf" ? perf(browser) : mode === "frames" ? frames(browser) : realtime(browser));
}

main().then(
  () => { browser?.cleanup(); process.exit(0); },
  (e) => { console.error(e); browser?.cleanup(); process.exit(1); },
);

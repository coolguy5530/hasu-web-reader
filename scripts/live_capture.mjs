#!/usr/bin/env node
// Frames of the choreo viewer at exact live times, for comparing against the archive video
// (scripts/compare_archive.py runs it; docs/dev-environment.md):
//   node scripts/live_capture.mjs --url "https://coolguy5530.github.io/hasu-web-reader/live.html?live=fes-20260330&view=onair" \
//     --times 1615,2900 --out /tmp/frames [--width 1280 --height 720]
// Starts headless Chrome (--no-sandbox: the Claude session's sandbox stops Chrome's own; the GPU through
// ANGLE/Metal; the session's HTTPS_PROXY, which Chrome doesn't read itself) and loads the page once per time
// with `&t=<time>`, so the viewer's own loop sits at that time (lights and eased cameras as a seek leaves
// them). It waits for the stage's motion, costumes and venue at that time, lets it settle, then draws at the
// capture size through window.__liveStage and writes <out>/<time>.png. One Chrome and one profile for all
// times, so assets download once. Every DevTools call is bounded, and Chrome goes when the script ends.
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  if (!argv[i].startsWith("--") || argv[i + 1] === undefined) {
    console.error(`bad argument ${argv[i]}`);
    process.exit(1);
  }
  args[argv[i].slice(2)] = argv[i + 1];
}
const times = (args.times ?? "").split(",").filter(Boolean).map(Number);
const width = Number(args.width ?? 1280);
const height = Number(args.height ?? 720);
const out = args.out ?? "/tmp/live-frames";
const settleMs = Number(args.settle ?? 3000);
const chrome = args.chrome ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
// a chunk store or camera file the core load doesn't wait for: waited on this much longer, then captured anyway
const extraWaitMs = 30000;
if (!args.url || !times.length || times.some((t) => !Number.isFinite(t) || t < 0)) {
  console.error("usage: live_capture.mjs --url <live.html?live=…> --times t1,t2 [--out dir] [--width 1280 --height 720] [--settle ms]");
  process.exit(1);
}
mkdirSync(out, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (p, ms, what) => Promise.race([p, sleep(ms).then(() => Promise.reject(new Error(`${what} timed out after ${ms / 1000} s`)))]);
const profile = mkdtempSync(join(tmpdir(), "live-capture-"));
let proc = null;
let ws = null;
const cleanup = () => {
  try { ws?.close(); } catch {}
  try { proc?.kill(); } catch {}
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
};
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { cleanup(); process.exit(130); });

async function main() {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  proc = spawn(chrome, [
    ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=localhost;127.0.0.1;[::1]"] : []),
    "--headless=new", "--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio",
    "--user-agent=Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
    // port 0: Chrome picks a free one and writes it to DevToolsActivePort (a leftover Chrome can't be mistaken for ours)
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, `--window-size=${width},${height}`, "about:blank",
  ], { stdio: "ignore" });
  const exited = new Promise((_, reject) => proc.once("exit", (code) => reject(new Error(`chrome exited (${code})`))));
  exited.catch(() => {});

  let socketUrl = null;
  for (let i = 0; i < 100 && !socketUrl; i++) {
    try {
      const port = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0].trim();
      const list = await withTimeout(fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()), 2000, "devtools list");
      socketUrl = list.find((t) => t.type === "page")?.webSocketDebuggerUrl ?? null;
    } catch {}
    if (!socketUrl) await sleep(200);
  }
  if (!socketUrl) throw new Error("chrome didn't start");
  ws = new WebSocket(socketUrl);
  await withTimeout(new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error("devtools socket failed")); }), 10000, "devtools socket");
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === "Runtime.exceptionThrown") console.warn("page exception:", m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error")
      console.warn("page error:", m.params.args.map((x) => x.value ?? x.description ?? "").join(" ").slice(0, 300));
    const p = m.id && pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
  };
  ws.onclose = () => { for (const p of pending.values()) p.reject(new Error("devtools socket closed")); pending.clear(); };
  const send = (method, params = {}, ms = 60000) =>
    withTimeout(Promise.race([exited, new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params }));
    })]), ms, method);
  const evaluate = async (expression, ms = 60000) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, ms);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });

  let renderer = null;
  for (const t of times) {
    const url = new URL(args.url);
    url.searchParams.set("t", String(t));
    await send("Page.navigate", { url: url.toString() });
    // motion, the costumes worn at t, the venue and its lighting: what the viewer's own "busy" waits for; then
    // the lip and helper-bone chunks and the stream's camera data (camera.json, the song's camera file)
    const started = Date.now();
    let state = null;
    let warned = false;
    for (;;) {
      await sleep(1000);
      state = await evaluate(`(() => {
        const s = window.__liveStage;
        // the new document's stage, not the last time's (navigation replaces it)
        if (!s || new URLSearchParams(location.search).get("t") !== ${JSON.stringify(String(t))}) return null;
        const i = Math.floor(${t} / s.index.chunkSeconds);
        let seg = null;
        for (const x of s.index.timelines) if (x.start <= ${t}) seg = x;
        const songCam = seg && (s.index.timelineCameras || []).includes(seg.timeline);
        return {
          core: s.store.isReady(${t}) && !s.pendingStageModels(${t}).length && s.stageReady && s.rigsLoading() === 0,
          lips: !!s.lips.chunks.get(i), subs: !s.subBones || !!s.subs.chunks.get(i),
          camera: !s.onAir || ((!s.index.camera || !!s.cameraTrack) && (!songCam || !!(s.timelineCams && s.timelineCams.ready.get(seg.timeline)))),
        };
      })()`, 10000).catch(() => null);
      if (state?.core && state.lips && state.subs && state.camera) break;
      const waited = Date.now() - started;
      if (state?.core && waited > extraWaitMs) {
        if (!warned) console.warn(`t=${t}: captured without ${["lips", "subs", "camera"].filter((k) => !state[k]).join(", ")} (not loaded in time)`);
        warned = true;
        break;
      }
      if (waited > 300000) throw new Error(`t=${t}: timed out loading (${JSON.stringify(state)})`);
    }
    await sleep(settleMs); // the loading cover's fade, eased cameras, late textures
    renderer ??= await evaluate(`(() => { const g = window.__liveStage.renderer.getContext(); const x = g.getExtension("WEBGL_debug_renderer_info"); return x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : "?"; })()`);
    const dataUrl = await evaluate(`(() => {
      const s = window.__liveStage, r = s.renderer;
      if (s.lent) throw new Error("the renderer is lent to the costume picker");
      r.setPixelRatio(1); r.setSize(${width}, ${height}, false);
      s.update(${t}); // poses and draws
      return r.domElement.toDataURL("image/png");
    })()`, 60000);
    const file = join(out, `${t}.png`);
    writeFileSync(file, Buffer.from(dataUrl.split(",")[1], "base64"));
    console.log(file);
  }
  console.error(`renderer: ${renderer}`);
}

main().then(
  () => { cleanup(); process.exit(0); },
  (e) => { console.error(String(e.message ?? e)); cleanup(); process.exit(1); },
);

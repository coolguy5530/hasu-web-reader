#!/usr/bin/env node
// Render the cast editor's costume thumbnails headlessly: scripts/costume_thumbs_driver.js in the choreo viewer,
// without opening a browser by hand (docs/live-viewer.md, "Thumbnails"). Start the receiver and a dev server first:
//   uv run scripts/costume_thumbs_receiver.py --out <dir>
//   npx vite --port 5173 --host 127.0.0.1
//   node scripts/render_costume_thumbs.mjs --site http://127.0.0.1:5173/ [--ids 3d_costume_3018102201,…] [--skip-existing <dir>]
// Without --ids it renders every exported costume, one driver call each (a line per costume, so a long run shows its
// progress); --skip-existing leaves out those already in the receiver's <dir>, to resume a run. Headless Chrome is
// started as scripts/live_capture.mjs starts it (--no-sandbox, the GPU through ANGLE/Metal, the session's HTTPS_PROXY;
// --chrome for another binary).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { holdHeavyLock } from "./heavy_lock.mjs";

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  if (!argv[i].startsWith("--") || argv[i + 1] === undefined) {
    console.error(`bad argument ${argv[i]}`);
    process.exit(1);
  }
  args[argv[i].slice(2)] = argv[i + 1];
}
if (!args.site) {
  console.error("usage: render_costume_thumbs.mjs --site <dev server> [--ids id1,id2] [--skip-existing dir] [--receiver http://127.0.0.1:8799] [--chrome path]");
  process.exit(1);
}
// the driver's defaults: Kaho's slot at an MC of 竜胆祭, members standing and facing the audience
const live = "fes-20251031";
const t = 900;
const slot = 1031;
const ids = args.ids ? args.ids.split(",").map((x) => x.trim()).filter(Boolean) : null;
const receiver = args.receiver ?? "http://127.0.0.1:8799";
const chrome = args.chrome ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const driver = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "costume_thumbs_driver.js"), "utf8");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (p, ms, what) => Promise.race([p, sleep(ms).then(() => Promise.reject(new Error(`${what} timed out after ${ms / 1000} s`)))]);
const profile = mkdtempSync(join(tmpdir(), "costume-thumbs-"));
let proc = null;
let ws = null;
const cleanup = () => {
  try { ws?.close(); } catch {}
  try { proc?.kill(); } catch {}
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
};
for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143]]) process.on(sig, () => { cleanup(); process.exit(code); });

async function main() {
  // the receiver first: finding it missing after the live has loaded wastes minutes
  await withTimeout(fetch(`${receiver}/thumb/check`, { method: "OPTIONS" }), 5000, "receiver").catch(() => {
    throw new Error(`no receiver at ${receiver}: start scripts/costume_thumbs_receiver.py`);
  });
  await holdHeavyLock("render_costume_thumbs.mjs"); // one heavy browser at a time on the Mac
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  proc = spawn(chrome, [
    ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=localhost;127.0.0.1;[::1]"] : []),
    "--headless=new", "--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio",
    "--user-agent=Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--window-size=1280,720", "about:blank",
  ], { stdio: "ignore" });
  const exited = new Promise((_, reject) => {
    proc.once("exit", (code) => reject(new Error(`chrome exited (${code})`)));
    proc.once("error", (e) => reject(new Error(`chrome didn't start: ${e.message}`)));
  });
  exited.catch(() => {});

  let socketUrl = null;
  for (let i = 0; i < 100 && !socketUrl; i++) {
    try {
      const port = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0].trim();
      const list = await withTimeout(fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()), 2000, "devtools list");
      socketUrl = list.find((x) => x.type === "page")?.webSocketDebuggerUrl ?? null;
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
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: new URL(`live.html?live=${live}&t=${t}&stage=0`, args.site).toString() });
  const started = Date.now();
  for (;;) {
    await sleep(1000);
    // as live_capture.mjs waits: motion, models, venue, and the lip and helper-bone chunks (her mouth and the
    // sub-bones at t); a closed Chrome ends the wait at once
    const ready = await Promise.race([exited, evaluate(`(() => { const s = window.__liveStage;
      if (!s) return false;
      const i = Math.floor(${t} / s.index.chunkSeconds);
      return s.store.isReady(${t}) && !s.pendingStageModels(${t}).length && s.stageReady && s.rigsLoading() === 0
        && !!s.lips.chunks.get(i) && (!s.subBones || !!s.subs.chunks.get(i)); })()`, 10000).catch(() => false)]);
    if (ready) break;
    if (Date.now() - started > 300000) throw new Error("timed out loading the live");
  }
  await sleep(3000); // the loading cover's fade
  await evaluate(driver);
  let todo = ids ?? (await evaluate(`fetch("/data/live_costumes.json").then((r) => r.json()).then((c) => c.costumes.filter((x) => x.exported).map((x) => x.id))`));
  if (args["skip-existing"]) todo = todo.filter((id) => !existsSync(join(args["skip-existing"], `${id}.webp`)));
  const failed = [];
  for (const [n, id] of todo.entries()) {
    // the driver waits up to 90 s for a costume to load, then draws and posts it
    const res = await evaluate(`__renderCostumeThumbs(${JSON.stringify({ slot, t, ids: [id], receiver })})`, 150000);
    if (res.failed.length) failed.push(id);
    console.log(`${n + 1}/${todo.length} ${id}${res.failed.length ? " FAILED" : ""}`);
  }
  console.log(JSON.stringify({ done: todo.length - failed.length, failed }));
  if (failed.length) process.exitCode = 1;
}

main().then(
  () => { cleanup(); process.exit(process.exitCode ?? 0); },
  (e) => { console.error(String(e.message ?? e)); cleanup(); process.exit(1); },
);

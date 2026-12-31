#!/usr/bin/env node
// A render server over the choreo viewer, for rebuilding the venue screens' movies from the archive video
// (scripts/screen_recon.py; docs/live-viewer.md, "Venue screens"):
//   node scripts/recon_render_server.mjs --url "http://127.0.0.1:5291/live.html?live=fes-20250126-2" --port 8765 \
//     [--width 960 --height 540]
// Starts headless Chrome (as live_capture.mjs: --no-sandbox, ANGLE/Metal, the session's HTTPS_PROXY), loads the
// viewer once, and answers POST /render with a JSON body
//   {t, position: [x, y, z], quaternion: [x, y, z, w], fov, pass, white?, static?}
// (three.js space: the viewer's, Unity's x negated; fov vertical, degrees) with the raw RGBA8 pixels, bottom row
// first (WebGL's order), for one of the passes:
//   color  the viewer's own frame (render(), bloom and all), members posed at t; white: the venue's own screens
//          drawn white (where the broadcast's are lit, so the truss in front of them shows as it does there)
//   uv     where the venue's own screens (screens.json "venue") are seen, with everything opaque in front of them
//          (members at t, truss, crowd) hiding them: R,G = u and B,A = v, each 16 bits big-endian, as 1 + 65534 × uv;
//          0 where no screen shows (uv outside 0-1 is clamped)
//   depth  view depth of the opaque scene: RGBA = float32 metres (little-endian), 0 for the sky; static: without the
//          members
//   members  the members alone, white on transparent black
// Transparent and additive materials (beams, flares, particles, penlights' glow) are left out of uv and depth.
// GET /info returns the live's index.json timelines and the screens' paths; POST /members {t} the members on stage
// at t ([cid, hips x, y, z]), /joints {t} their humanoid joints; POST /eval (RECON_EVAL=1 only) evaluates JS for
// debugging. One request at a time.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdHeavyLock } from "./heavy_lock.mjs";

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, "")] = argv[i + 1];
const width = Number(args.width ?? 960);
const height = Number(args.height ?? 540);
const port = Number(args.port ?? 8765);
const chrome = args.chrome ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!args.url) {
  console.error("usage: recon_render_server.mjs --url <live.html?live=…> [--port 8765] [--width 960 --height 540]");
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// the timer is cleared once p settles: a pending one would keep the race's result (megabytes of pixels) alive
const withTimeout = (p, ms, what) => {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms / 1000} s`)), ms); });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
};
const profile = mkdtempSync(join(tmpdir(), "recon-render-"));
let proc = null;
let ws = null;
const cleanup = () => {
  try { ws?.close(); } catch {}
  try { proc?.kill(); } catch {}
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
};
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { cleanup(); process.exit(130); });
process.on("exit", cleanup); // Chrome goes with the server, however it ends

async function main() {
  await holdHeavyLock(`recon_render_server ${args.port ?? 8765}`); // its turn on the Mac (heavy_lock.mjs)
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  proc = spawn(chrome, [
    ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=localhost;127.0.0.1;[::1]"] : []),
    "--headless=new", "--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio",
    "--user-agent=Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, `--window-size=${width},${height}`, "about:blank",
  ], { stdio: "ignore" });
  const exited = new Promise((_, reject) => proc.once("exit", (code) => reject(new Error(`chrome exited (${code})`))));
  exited.catch(() => {});
  let socketUrl = null;
  for (let i = 0; i < 100 && !socketUrl; i++) {
    try {
      const p = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0].trim();
      const list = await withTimeout(fetch(`http://127.0.0.1:${p}/json`).then((r) => r.json()), 2000, "devtools list");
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
    if (m.method === "Runtime.consoleAPICalled" && (m.params.type === "error" || m.params.type === "warning"))
      console.warn(`page ${m.params.type}:`, m.params.args.map((x) => x.value ?? x.description ?? "").join(" ").slice(0, 2000));
    const p = m.id && pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
  };
  // not raced against `exited` per call: a never-settling promise in a race keeps every result alive
  proc.once("exit", (code) => {
    for (const p of pending.values()) p.reject(new Error(`chrome exited (${code})`));
    pending.clear();
    process.exit(1); // the wrapper restarts the server
  });
  const send = (method, params = {}, ms = 60000) =>
    withTimeout(new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params }));
    }), ms, method);
  const evaluate = async (expression, ms = 120000) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, ms);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  const url = new URL(args.url);
  if (!url.searchParams.has("t")) url.searchParams.set("t", "0");
  await send("Page.navigate", { url: url.toString() });
  // the stage, then the venue's screens (LiveVenue's private `screens` since it took them out of LiveStage) where
  // the venue loads any: LiveVenue.loadScreens' own conditions and screens.json through its own loader; a live with
  // none (the MRS concerts) goes on at once
  const started = Date.now();
  let expectScreens = null;
  for (;;) {
    await sleep(1000);
    const st = await evaluate(`(() => { const s = window.__liveStage;
      return !s || !s.stageReady ? 0 : !s.v ? -1 : s.v.screens ? 2 : 1; })()`, 10000).catch(() => 0);
    if (st === -1) throw new Error("LiveStage has no .v (its LiveVenue): update recon_render_page.js and this check");
    if (st === 2) {
      console.log("venue screens loaded");
      break;
    }
    if (st === 1) {
      expectScreens ??= await evaluate(`(async () => { const s = window.__liveStage;
        if (!s.v.parts?.screens || !s.index.timelines?.length) return false;
        return !!(await s.v.liveFile("screens.json")).json; })()`, 60000).catch(() => null);
      if (expectScreens === false) {
        console.log("no venue screens to wait for");
        break;
      }
    }
    if (Date.now() - started > 300000) throw new Error(expectScreens ? "the venue's screens didn't load" : "the viewer didn't load");
  }
  // the canvas over the whole window (the viewer's panels take part of it), so renders are width x height
  await evaluate(`(() => { const el = window.__liveStage.renderer.domElement.parentElement;
    el.style.cssText += ";position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:99999"; })()`);
  await sleep(1000);
  await evaluate(readFileSync(new URL("./recon_render_page.js", import.meta.url), "utf8"));
  console.log(`ready: ${await evaluate("window.__recon.describe()")}`);

  let busy = Promise.resolve();
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      busy = busy.then(async () => {
        const send = (code, type, body) => {
          if (res.headersSent) return;
          res.writeHead(code, { "content-type": type });
          res.end(body);
        };
        try {
          const body = Buffer.concat(chunks).toString("utf8");
          if (req.method === "GET" && req.url === "/info") {
            send(200, "application/json", JSON.stringify(await evaluate("window.__recon.info()")));
          } else if (req.method === "POST" && req.url === "/members") { // body {t}: the members on stage then
            send(200, "application/json", JSON.stringify(await evaluate(`window.__recon.members(${Number(JSON.parse(body).t)})`)));
          } else if (req.method === "POST" && req.url === "/joints") { // body {t}: the members' joints then
            send(200, "application/json", JSON.stringify(await evaluate(`window.__recon.joints(${Number(JSON.parse(body).t)})`)));
          } else if (req.method === "POST" && req.url === "/eval" && process.env.RECON_EVAL === "1") {
            // debugging only, opt-in: any page in a browser could otherwise POST code to localhost
            send(200, "application/json", JSON.stringify(await evaluate(body)));
          } else if (req.method === "POST" && req.url === "/render") {
            const b64 = await evaluate(`window.__recon.render(${JSON.stringify(JSON.parse(body))})`, 300000); // data, not code
            send(200, "application/octet-stream", Buffer.from(b64, "base64"));
          } else {
            send(404, "text/plain", "");
          }
        } catch (e) {
          send(500, "text/plain", String(e?.stack ?? e));
        }
      });
    });
  });
  server.listen(port, "127.0.0.1", () => console.log(`listening on http://127.0.0.1:${port}`));
}

main().catch((e) => {
  console.error(e);
  cleanup();
  process.exit(1);
});

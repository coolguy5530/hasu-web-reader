// Headless Chrome driving the choreo viewer, shared by scripts/live_capture.mjs (stills) and
// scripts/render_home_clips.mjs (the front page's clips).
// Chrome runs with --no-sandbox (the Claude session's sandbox stops Chrome's own), the GPU through ANGLE/Metal,
// and the session's HTTPS_PROXY, which Chrome doesn't read itself. One Chrome and one profile per run, so assets
// download once. Every DevTools call is bounded, and Chrome goes with cleanup().
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (p, ms, what) => Promise.race([p, sleep(ms).then(() => Promise.reject(new Error(`${what} timed out after ${ms / 1000} s`)))]);

/** -> { send, evaluate, cleanup }: a headless Chrome with one page at `width`×`height`. */
export async function launchChrome({ width, height, chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" }) {
  const profile = mkdtempSync(join(tmpdir(), "live-capture-"));
  let ws = null;
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const proc = spawn(chrome, [
    ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=localhost;127.0.0.1;[::1]"] : []),
    "--headless=new", "--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio",
    "--user-agent=Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
    // port 0: Chrome picks a free one and writes it to DevToolsActivePort (a leftover Chrome can't be mistaken for ours)
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, `--window-size=${width},${height}`, "about:blank",
  ], { stdio: "ignore" });
  const cleanup = () => {
    try { ws?.close(); } catch {}
    try { proc.kill(); } catch {}
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
  };
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { cleanup(); process.exit(130); });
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
  if (!socketUrl) {
    cleanup();
    throw new Error("chrome didn't start");
  }
  ws = new WebSocket(socketUrl);
  await withTimeout(new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error("devtools socket failed")); }), 10000, "devtools socket");
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === "Runtime.exceptionThrown") console.warn("page exception:", m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === "Runtime.consoleAPICalled") {
      const text = m.params.args.map((x) => x.value ?? x.description ?? "").join(" ");
      // errors, and the viewer's own warnings (a venue or costume that failed to load draws nothing, silently)
      if (m.params.type === "error") console.warn("page error:", text.slice(0, 300));
      else if (m.params.type === "warning" && text.startsWith("[live]")) console.warn("page:", text.slice(0, 300));
    }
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
  return { send, evaluate, cleanup };
}

/**
 * Opens `url` at live time `t` (`&t=`, so the viewer's own loop sits there: lights and eased cameras as a seek
 * leaves them) and waits for what the viewer's own "busy" waits for (motion, the costumes worn at t, the venue and
 * its lighting, the screens), then for the late pieces: the venue switched on when the link asks for `stage=1`, the
 * lip and helper-bone chunks (`timedReady`, which the Export dialog waits on too) and the stream's camera data
 * (camera.json, the song's camera file). Those are waited on `extraWaitMs` longer, then given up with a warning.
 * -> the late pieces that didn't come.
 */
export async function openLiveAt({ send, evaluate }, url, t, { extraWaitMs = 30000 } = {}) {
  const u = new URL(url);
  u.searchParams.set("t", String(t));
  await send("Page.navigate", { url: u.toString() });
  const started = Date.now();
  for (;;) {
    await sleep(1000);
    const state = await evaluate(`(() => {
      const s = window.__liveStage;
      // the new document's stage, not the last time's (navigation replaces it)
      if (!s || new URLSearchParams(location.search).get("t") !== ${JSON.stringify(String(t))}) return null;
      let seg = null;
      for (const x of s.index.timelines) if (x.start <= ${t}) seg = x;
      const songCam = seg && (s.index.timelineCameras || []).includes(seg.timeline);
      return {
        core: s.store.isReady(${t}) && !s.pendingStageModels(${t}).length && s.stageReady && !s.stageLoading
          && s.rigsLoading() === 0 && s.screensReady(${t}),
        // stage=1 turns the venue on from an effect after the stage exists (until then stageReady reads true); an
        // audio-only live never turns it on
        venue: !s.index.stage || !${JSON.stringify(u.searchParams.get("stage") === "1")} || s.showStage,
        lips: s.timedReady(${t}),
        camera: !s.onAir || ((!s.index.camera || !!s.cameraTrack) && (!songCam || !!(s.timelineCams && s.timelineCams.ready.get(seg.timeline)))),
      };
    })()`, 10000).catch(() => null);
    const late = state ? ["venue", "lips", "camera"].filter((k) => !state[k]) : [];
    if (state?.core && !late.length) return [];
    const waited = Date.now() - started;
    if (state?.core && waited > extraWaitMs) {
      console.warn(`t=${t}: going on without ${late.join(", ")} (not loaded in time)`);
      return late;
    }
    if (waited > 300000) throw new Error(`t=${t}: timed out loading (${JSON.stringify(state)})`);
  }
}

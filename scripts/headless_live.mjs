// Headless Chrome driving the choreo viewer, shared by scripts/live_capture.mjs (stills) and
// scripts/render_home_clips.mjs (the front page's clips).
// Chrome runs with --no-sandbox (the Claude session's sandbox stops Chrome's own), the GPU through ANGLE/Metal,
// and the session's HTTPS_PROXY, which Chrome doesn't read itself. One Chrome and one profile per run, so assets
// download once, and one run at a time on the Mac (heavy_lock.mjs). DevTools talks over a pipe (fds 3 and 4), not a
// port: Chrome quits when the pipe closes, so a script killed outright doesn't leave it running (one left over from a
// SIGKILLed capture drew ~36% CPU for 15 h, 2026-12-19). Every DevTools call is bounded, and Chrome goes with cleanup().
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { holdHeavyLock } from "./heavy_lock.mjs";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const withTimeout = (p, ms, what) => Promise.race([p, sleep(ms).then(() => Promise.reject(new Error(`${what} timed out after ${ms / 1000} s`)))]);

/**
 * -> { send, evaluate, cleanup, exited }: a headless Chrome with one page at `width`×`height`. `exited` rejects when
 * Chrome goes.
 */
export async function launchChrome({ width, height, chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" }) {
  await holdHeavyLock(basename(process.argv[1] ?? "headless_live.mjs"));
  const profile = mkdtempSync(join(tmpdir(), "live-capture-"));
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const proc = spawn(chrome, [
    ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=localhost;127.0.0.1;[::1]"] : []),
    "--headless=new", "--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio",
    "--user-agent=Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
    "--remote-debugging-pipe", `--user-data-dir=${profile}`, `--window-size=${width},${height}`, "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  const [toChrome, fromChrome] = [proc.stdio[3], proc.stdio[4]];
  const cleanup = () => {
    try { toChrome.destroy(); fromChrome.destroy(); } catch {}
    try { proc.kill(); } catch {}
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
  };
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { cleanup(); process.exit(130); });
  const exited = new Promise((_, reject) => {
    proc.once("exit", (code) => reject(new Error(`chrome exited (${code})`)));
    proc.once("error", (e) => reject(new Error(`chrome didn't start: ${e.message}`)));
  });
  exited.catch(() => {});
  toChrome.on("error", () => {}); // a write after Chrome went: `exited` reports it

  let id = 0;
  let sessionId = null; // the page's, once attached; browser-level calls go without one
  const pending = new Map();
  const onMessage = (m) => {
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
  // messages are JSON, each ended by a NUL; a long one (a clip's base64, tens of MB) comes in many chunks, kept as
  // pieces until its NUL, so only each new chunk is searched
  let pieces = [];
  fromChrome.setEncoding("utf8");
  fromChrome.on("data", (chunk) => {
    let start = 0;
    for (let end = chunk.indexOf("\0"); end !== -1; end = chunk.indexOf("\0", start)) {
      pieces.push(chunk.slice(start, end));
      const text = pieces.join("");
      pieces = [];
      start = end + 1;
      onMessage(JSON.parse(text));
    }
    if (start < chunk.length) pieces.push(chunk.slice(start));
  });
  fromChrome.on("close", () => { for (const p of pending.values()) p.reject(new Error("devtools pipe closed")); pending.clear(); });
  const send = (method, params = {}, ms = 60000) =>
    withTimeout(Promise.race([exited, new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      toChrome.write(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0");
    })]), ms, method);
  const evaluate = async (expression, ms = 60000) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, ms);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  // the pipe is the browser's: attach to the page it opened (about:blank), and send everything after in its session
  try {
    let page = null;
    for (let i = 0; i < 100 && !page; i++) {
      page = (await send("Target.getTargets", {}, 30000)).targetInfos.find((t) => t.type === "page");
      if (!page) await sleep(200);
    }
    if (!page) throw new Error("chrome didn't open a page");
    sessionId = (await send("Target.attachToTarget", { targetId: page.targetId, flatten: true })).sessionId;
  } catch (e) {
    cleanup();
    throw e;
  }
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  return { send, evaluate, cleanup, exited };
}

/**
 * Opens `url` at live time `t` (`&t=`, so the viewer's own loop sits there: lights and eased cameras as a seek
 * leaves them) and waits for what the viewer's own "busy" waits for (motion, the costumes worn at t, the venue and
 * its lighting, the screens), then for the late pieces: the venue switched on when the link asks for `stage=1`, the
 * lip and helper-bone chunks and the costumes' full-size textures (`timedReady`, which the Export dialog waits on too)
 * the stream's camera data
 * (camera.json, the song's camera file) and the cloth's run-in after the paused landing (#538). Those are waited on `extraWaitMs` longer, then given up with a warning.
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
        // the lip and helper-bone chunks, and apart from them the costumes' full-size textures (timedReady waits for both;
        // topMipsOnStage is a TypeScript-private member: a rename breaks this at run time)
        lips: s.lips.ready(${t}) && (!s.subBones || s.subs.ready(${t})),
        "full-size textures": !s.topMipsOnStage?.(),
        // a paused landing's cloth run in (LiveStage.clothSettling, #538)
        cloth: !s.clothSettling?.(),
        camera: !s.onAir || ((!s.index.camera || !!s.cameraTrack) && (!songCam || !!(s.timelineCams && s.timelineCams.ready.get(seg.timeline)))),
      };
    })()`, 10000).catch(() => null);
    const late = state ? ["venue", "lips", "full-size textures", "camera", "cloth"].filter((k) => !state[k]) : [];
    if (state?.core && !late.length) return [];
    const waited = Date.now() - started;
    if (state?.core && waited > extraWaitMs) {
      console.warn(`t=${t}: going on without ${late.join(", ")} (not loaded in time)`);
      return late;
    }
    if (waited > 300000) throw new Error(`t=${t}: timed out loading (${JSON.stringify(state)})`);
  }
}

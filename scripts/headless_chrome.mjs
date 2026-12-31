// Headless Chrome for the repo's capture scripts (scripts/headless_live.mjs re-exports it for the choreo viewer's) and
// the costume thumbnails (render_costume_thumbs.mjs). Its own module so the thumbnails' input check
// (check_costume_thumbs.mjs) hashes only what draws them, not headless_live.mjs's waits.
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
  await holdHeavyLock(basename(process.argv[1] ?? "headless_chrome.mjs"));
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
  for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143]]) process.on(sig, () => { cleanup(); process.exit(code); });
  const exited = new Promise((_, reject) => {
    proc.once("exit", (code) => reject(new Error(`chrome exited (${code})`)));
    proc.once("error", (e) => reject(new Error(`chrome didn't start: ${e.message}`)));
  });
  exited.catch(() => {});
  toChrome.on("error", () => {}); // a write after Chrome went: `exited` reports it

  let id = 0;
  let sessionId = null; // the page's, once attached; browser-level calls go without one
  const pending = new Map();
  const listeners = new Set(); // onEvent's: each gets every event (a message with a method), e.g. Page.screencastFrame
  const onMessage = (m) => {
    if (m.method) for (const fn of listeners) fn(m);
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
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  } catch (e) {
    cleanup();
    throw e;
  }
  return { send, evaluate, cleanup, exited, onEvent: (fn) => listeners.add(fn), offEvent: (fn) => listeners.delete(fn) };
}

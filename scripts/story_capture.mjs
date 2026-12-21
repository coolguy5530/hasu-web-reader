#!/usr/bin/env node
// Frames of the story reader a fixed time into given lines, for comparing against the YouTube recordings
// (scripts/compare_story_youtube.py runs it; docs/dev-environment.md):
//   node scripts/story_capture.mjs --url "https://coolguy5530.github.io/hasu-web-reader/?story=105-ep4-part3" \
//     --lines 3,20 --delay 1.5 --out /tmp/frames [--width 1600 --height 1000] [--scale 1]
// Headless Chrome through Playwright (--no-sandbox: the Claude session's sandbox stops Chrome's own; the GPU
// through ANGLE/Metal; the session's HTTPS_PROXY). For each line it opens the line before, waits for its stage (the
// Next button's aria-busy, App's stageReady) and 2 s more, clicks Next (reading in order, as the game plays: motions
// and transitions start on the line), waits for the new line's voice to play (the reader starts the line's motions,
// pans and timed events with it; a line without a voice starts with its stage), then --delay s on the page's clock,
// hides the page's controls and subtitles over the canvas and writes <out>/L<line>.png from the canvas. Line 1 is
// opened directly and started (its start button). --delays gives each line its own. One browser context for all
// lines, so assets download once. A failed or nearly empty frame is captured once more.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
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
const lines = (args.lines ?? "").split(",").filter(Boolean).map(Number);
const delayMs = Number(args.delay ?? 1.5) * 1000;
// per line (same order as --lines), seconds after the line's stage is in
const delaysMs = args.delays ? args.delays.split(",").map((d) => Number(d) * 1000) : lines.map(() => delayMs);
const out = args.out ?? "/tmp/story-frames";
const width = Number(args.width ?? 1600);
const height = Number(args.height ?? 1000);
// device pixels per CSS pixel: 2 (the default) draws the canvas like a phone or a Retina screen (the reader caps its
// pixel ratio at 2), the 1964×1104 drawing buffer the recordings are closest to. At 1 (982×552) edges alias where the
// game's recordings are smooth (105-ep12-part8 line 44, 2026-12-20), and URP's Bokeh blur, at most 14 px of the
// drawing buffer's height at any size, covers twice the share of the frame it does on a 1080p screen.
const scale = Number(args.scale ?? 2);
if (scale > 2) console.warn(`--scale ${scale}: the reader draws at most 2, so the frame is an upscale of a 2× canvas`);
if (!args.url || !lines.length || !(scale > 0) || lines.some((n) => !Number.isInteger(n) || n < 1) || delaysMs.length !== lines.length
    || delaysMs.some((d) => !Number.isFinite(d) || d < 0)) {
  console.error("usage: story_capture.mjs --url <reader ?story=…> --lines 3,20 [--delay s | --delays s1,s2] [--out dir] [--width 1600 --height 1000] [--scale 1] [--spki <key hash>]");
  process.exit(1);
}
mkdirSync(out, { recursive: true });

const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
await holdHeavyLock("story_capture.mjs"); // one heavy browser at a time on the Mac
const browser = await chromium.launch({
  executablePath: args.chrome ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: [
    "--headless=new", "--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio",
    "--autoplay-policy=no-user-gesture-required",
    ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=localhost;127.0.0.1;[::1]"] : []),
    // scripts/slow_network_serve.mjs's own certificate, trusted by its key's hash (as live_cache.mjs's --spki)
    ...(args.spki ? [`--ignore-certificate-errors-spki-list=${args.spki}`] : []),
  ],
});
const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale });
// when each line voice starts playing, on the page's clock (performance.now()), and which
await context.addInitScript(() => {
  window.__voiceStarts = [];
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...a) {
    if (!this.__voiceWatched) {
      this.__voiceWatched = true;
      this.addEventListener("playing", () => {
        if (!this.currentSrc.includes("/story/voice/")) return;
        window.__voiceEl = this;
        window.__voiceStarts.push({ t: performance.now(), src: this.currentSrc });
      });
    }
    return play.apply(this, a);
  };
});
let failed = false;

const next = (page) => page.getByRole("button", { name: "Next line" }).first();

/**
 * the line's stage in: the Next button no longer aria-busy (App's stageReady), polled every 50 ms (90 s at most), and
 * its members' textures at full size (their top mip levels, src/engine/deferredMip0.ts, asked for as the stage settles:
 * none running for a second; 60 s at most, then a warning)
 */
async function waitForStage(page) {
  for (let i = 0; ; i++) {
    if ((await next(page).getAttribute("aria-busy").catch(() => "true")) === "false") break;
    if (i >= 1800) return false;
    await page.waitForTimeout(50);
  }
  // none running for a whole second (a member loaded after the gate starts hers a little later), 60 s at most
  let quiet = 0;
  for (let i = 0; quiet < 20; i++) {
    if (i >= 1200) {
      console.warn("  the members' full-size textures didn't all arrive within 60 s: capturing anyway");
      break;
    }
    quiet = (await page.evaluate(() => window.__topMips?.pending() ?? 0).catch(() => 0)) === 0 ? quiet + 1 : 0;
    await page.waitForTimeout(50);
  }
  return true;
}

const pageNow = (page) => page.evaluate(() => performance.now());

/**
 * When the line started, on the page's clock: its voice file (`voice`, the scenario's voiceUrl) playing, first after
 * `since` (5 s at most, then now: a line before's voice can start late on a cold load), or now for a line without
 * one (it starts with its stage)
 */
async function lineStartAt(page, voice, since) {
  const name = voice?.split("/").pop();
  if (!name) return pageNow(page);
  const found = await page
    .waitForFunction(
      ([s, n]) => window.__voiceStarts.find((x) => x.t >= s && decodeURIComponent(x.src).includes(n))?.t,
      [since, name],
      { polling: 20, timeout: 5000 }
    )
    .then((h) => h.jsonValue(), () => null);
  if (found !== null) return found;
  console.warn(`${name} didn't start in 5 s; timing from now`);
  return pageNow(page);
}

/**
 * Until the line before's voice has stopped (at its sub-clip's end; 20 s at most): a line continuing the same file
 * plays on from it without a new `playing` to time it by
 */
const voiceDone = (page) =>
  page.waitForFunction(() => !window.__voiceEl || window.__voiceEl.paused, null, { polling: 50, timeout: 20000 }).catch(() => {});

/** the part's opening playing (a part started from line 1 plays it before line 1; App marks the Next button) */
const opening = async (page) => (await next(page).getAttribute("data-opening").catch(() => null)) === "true";

/** until the opening has ended and line 1's stage is in (an opening runs up to 48 s), polled every 20 ms */
async function waitOpeningEnd(page) {
  for (let i = 0; i < 4000 && (await opening(page)); i++) await page.waitForTimeout(20);
  return waitForStage(page);
}

/**
 * Hide what's drawn over the canvas (controls, subtitles, the speaker card, the loading pill), not the canvas's own
 * parents; the story's fade layer and the episode's black cover (#stageFullcolor) stay, so fades show as in the game.
 */
function hideOverlays() {
  const canvas = document.querySelector("canvas");
  const r = canvas.getBoundingClientRect();
  for (const el of document.body.querySelectorAll("*")) {
    if (el === canvas || el.contains(canvas)) continue;
    const b = el.getBoundingClientRect();
    if (b.right > r.left && b.left < r.right && b.bottom > r.top && b.top < r.bottom) el.style.visibility = "hidden";
  }
  const keep = [document.getElementById("stageFullcolor"), document.querySelector(".story-fade")];
  for (const el of keep) if (el) el.style.visibility = "visible";
  // the novel view is the game's picture too (its page is drawn over the frozen 3D view, under the fades)
  for (const el of document.querySelectorAll(".novel-view, .novel-view *")) el.style.visibility = "";
}

/**
 * At `at` on the page's clock, the reader's hidden-tab pause (document.hidden): its stage clock, timers and fades stop
 * where they are, so the screenshot (0.25–0.45 s in headless Chrome, 2026-12-16) shows that moment, not one up to that
 * much later
 */
function freezeAt(at) {
  return new Promise((resolve) =>
    setTimeout(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      // (React applies the pause on its next render)
      setTimeout(resolve, 200);
    }, Math.max(0, at - performance.now()))
  );
}

/** One line's capture in a fresh page; the PNG's size in bytes (0 when it failed). */
async function captureLine(i, line) {
  const page = await context.newPage();
  // the part's scenario, as the page loads it: the line's voice
  let scenario = null;
  page.on("response", (res) => {
    if (!scenario && /\/data\/scenarios\/[^/?]+\.json/.test(res.url())) scenario = res.json().catch(() => null);
  });
  let bytes = 0;
  try {
    const sep = args.url.includes("?") ? "&" : "?";
    const voice = async () => {
      const turns = (await scenario)?.turns;
      if (!turns) console.warn(`line ${line}: the scenario wasn't read; timing from the stage as for a line without a voice`);
      return turns?.[line - 1]?.voiceUrl ?? null;
    };
    let lineStart = 0;
    await page.goto(`${args.url}${sep}line=${Math.max(1, line - 1)}`);
    if (!(await waitForStage(page))) console.warn(`line ${line}: the stage wasn't ready in 90 s; capturing anyway`);
    if (line === 1) {
      // headless Chrome blocks autoplay: line 1 waits behind "Click to start with sound" with the stage paused (its
      // camera pan, motions and timers held); the click starts it like a reader's tap
      // it mounts with its own React state (firstTurnReady), a frame or two after the Next button settles; without
      // it (autoplay allowed) the line may be playing already
      const start = page.locator("#stageStart");
      let since = 0;
      if (await start.waitFor({ timeout: 500 }).then(() => true, () => false)) {
        since = await pageNow(page);
        await start.click();
      }
      // a part started from line 1 plays its opening first (as the game does): line 1 starts when it ends (its voice
      // after the opening's own, which end with it)
      if (await opening(page)) {
        await waitOpeningEnd(page);
        since = (await pageNow(page)) - 500;
      }
      lineStart = await lineStartAt(page, await voice(), since);
    } else {
      // opened at line 1, the part plays its opening first: skip it (Next does, like a tap in the game)
      if (await opening(page)) {
        await next(page).click();
        await waitOpeningEnd(page);
      }
      // the line before settled (its motion, cloth and look-at), then Next: the delay runs from the new line's start
      // (the reader holds its stage, motions and timers until its loads are in and its voice plays), not the click
      await page.waitForTimeout(2000);
      await voiceDone(page);
      const since = await pageNow(page);
      await next(page).click();
      await page.waitForTimeout(100);
      // a line after a novel text first plays its lead-in (fades, a new picture), the Next button marked as for an opening
      if (!(await waitOpeningEnd(page))) console.warn(`line ${line}: the stage wasn't ready in 90 s; capturing anyway`);
      lineStart = await lineStartAt(page, await voice(), since);
    }
    await page.evaluate(freezeAt, lineStart + delaysMs[i]);
    await page.evaluate(hideOverlays); // just before the capture: the new line mounts its own subtitles and pills
    bytes = (await page.locator("canvas").first().screenshot({ path: join(out, `L${line}.png`) })).length;
  } catch (e) {
    console.error(`line ${line}: ${String(e).slice(0, 200)}`);
  } finally {
    await page.close().catch(() => {});
  }
  return bytes;
}

// An almost empty frame (the stage still loading when the reader's first-load wait ran out: a cold load over a slow
// network, seen 2026-12-16) compresses to a few kB at 1600×1000, a real one to hundreds: capture it once more, the
// assets now cached; a capture that failed outright too. A black fade frame costs one retry.
const EMPTY_BYTES = 0.025 * width * height * scale * scale; // 40 kB at 1600×1000 and scale 1, 160 kB at 2
for (const [i, line] of lines.entries()) {
  let bytes = await captureLine(i, line);
  if (bytes < EMPTY_BYTES) {
    console.warn(`line ${line}: ${bytes ? `the frame looks empty (${bytes} bytes)` : "failed"}, capturing again`);
    bytes = (await captureLine(i, line)) || bytes; // a failed retry keeps the first frame
  }
  if (bytes === 0) failed = true;
  else if (bytes < EMPTY_BYTES) console.warn(`line ${line}: still near empty (${bytes} bytes): a black frame, or the stage not loaded`);
  else console.log(`line ${line} ok`);
}
await browser.close();
process.exit(failed ? 1 : 0);

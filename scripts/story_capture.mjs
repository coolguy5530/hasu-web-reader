#!/usr/bin/env node
// Frames of the story reader a fixed time into given lines, for comparing against the YouTube recordings
// (scripts/compare_story_youtube.py runs it; docs/dev-environment.md):
//   node scripts/story_capture.mjs --url "https://coolguy5530.github.io/hasu-web-reader/?story=105-ep4-part3" \
//     --lines 3,20 --delay 1.5 --out /tmp/frames [--width 1600 --height 1000]
// Headless Chrome through Playwright (--no-sandbox: the Claude session's sandbox stops Chrome's own; the GPU
// through ANGLE/Metal; the session's HTTPS_PROXY). For each line it opens the line before, waits until the stage is
// in and steady, hides the page's controls and subtitles over the canvas, clicks Next (reading in order, as the
// game plays: motions and transitions start on the line), waits --delay s and writes <out>/L<line>.png from the
// canvas. Line 1 is opened directly and taken --delay s after the stage is ready. One browser context for all
// lines, so assets download once.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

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
const out = args.out ?? "/tmp/story-frames";
const width = Number(args.width ?? 1600);
const height = Number(args.height ?? 1000);
if (!args.url || !lines.length || lines.some((n) => !Number.isInteger(n) || n < 1)) {
  console.error("usage: story_capture.mjs --url <reader ?story=…> --lines 3,20 [--delay s] [--out dir] [--width 1600 --height 1000]");
  process.exit(1);
}
mkdirSync(out, { recursive: true });

const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const browser = await chromium.launch({
  executablePath: args.chrome ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: [
    "--headless=new", "--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio",
    "--autoplay-policy=no-user-gesture-required",
    ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=localhost;127.0.0.1;[::1]"] : []),
  ],
});
const context = await browser.newContext({ viewport: { width, height } });
let failed = false;

/** the stage's canvas drawn, no loading indicator over it, the same for 2 s in a row (90 s at most) */
async function waitForStage(page) {
  let steady = 0;
  for (let i = 0; i < 180 && steady < 4; i++) {
    await page.waitForTimeout(500);
    const ready = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      const stage = canvas?.closest("section,div")?.parentElement;
      return Boolean(canvas && canvas.width > 0) && !/Loading|読み込み/.test(stage?.innerText ?? "");
    });
    steady = ready ? steady + 1 : 0;
  }
  return steady >= 4;
}

/** hide every element drawn over the canvas (controls, subtitles, the speaker card), not the canvas's own parents */
function hideOverlays() {
  const canvas = document.querySelector("canvas");
  const r = canvas.getBoundingClientRect();
  for (const el of document.body.querySelectorAll("*")) {
    if (el === canvas || el.contains(canvas)) continue;
    const b = el.getBoundingClientRect();
    if (b.right > r.left && b.left < r.right && b.bottom > r.top && b.top < r.bottom) el.style.visibility = "hidden";
  }
}

for (const line of lines) {
  const page = await context.newPage();
  try {
    const sep = args.url.includes("?") ? "&" : "?";
    await page.goto(`${args.url}${sep}line=${Math.max(1, line - 1)}`);
    if (!(await waitForStage(page))) console.warn(`line ${line}: the stage didn't settle in 90 s; capturing anyway`);
    await page.waitForTimeout(1000);
    if (line > 1) await page.getByRole("button", { name: "Next line" }).click();
    await page.evaluate(hideOverlays);
    await page.waitForTimeout(delayMs);
    await page.locator("canvas").first().screenshot({ path: join(out, `L${line}.png`) });
    console.log(`line ${line} ok`);
  } catch (e) {
    failed = true;
    console.error(`line ${line}: ${String(e).slice(0, 200)}`);
  }
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);

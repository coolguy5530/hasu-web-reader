#!/usr/bin/env node
// How much memory the story reader holds over a long read on a phone (#211; docs/story-reader.md, "Memory on phones"):
//   node scripts/story_memory.mjs --url "http://127.0.0.1:4192/?story=105-ep6-part5" [--parts 4] [--lines 0] \
//     [--every 20] [--timeline 500] [--out mem.json]
//   node scripts/story_memory.mjs --table before.json after.json     (a Markdown table: peak and end of each run)
// Headless Chrome through Playwright (as story_load.mjs: --no-sandbox, ANGLE/Metal, an iPhone's 390×844 at DPR 3) opens
// the link, reads each part to its end (Next as soon as the line's stage is ready; `--lines` stops a part early), then
// takes the transcript's "Next Part" button, for `--parts` parts in one page. Every `--every` lines and at each part's
// first and last line, after a forced GC, it samples:
//   - js: V8's used heap plus ArrayBuffer backing stores (CDP Runtime.getHeapUsage), the decoded GLBs, images and
//     geometry three keeps on the JS side;
//   - gpu: textures, buffers and renderbuffers the page has allocated and not deleted, counted by wrapping the WebGL
//     calls that allocate them (texStorage2D, texImage2D, compressedTexImage2D, bufferData, renderbufferStorage…)
//     in each format's bytes (ASTC 16 bytes a block; RGB counted as 4 bytes a pixel, as GPUs store it);
//   - audio: decoded AudioBuffers still alive (decodeAudioData's results, freed when collected).
// `--timeline <ms>` also samples the same every <ms> without a GC, garbage included (what a phone holds while a part
// loads, #193): the run's `timeline`, and its peak in --table.
// `--picker <n>`: instead of reading on, opens the cast strip (CastStrip.tsx) at the link's line, opens the first member's
// costume picker and clicks through <n> costume tiles, each building a 3D preview (costumePreview.ts), sampling after every
// `--every` picks and once more with the picker closed (what the previews leave behind). `--desktop 1`: a 1280×800 desktop
// Chrome at DPR 2 instead of the iPhone.
// No browser reports a tab's real footprint to the page; on an iPhone WebKit's jetsam limit counts all three (the GPU
// memory is the web process's on iOS). Measure a production build (`npm run build && npx vite preview`) of each branch.
import { writeFileSync, readFileSync } from "node:fs";
import { holdHeavyLock } from "./heavy_lock.mjs";
import { gpuTracker } from "./memory_probe.mjs";

const argv = process.argv.slice(2);
if (argv[0] === "--table") {
  table(argv.slice(1));
  process.exit(0);
}
const args = {};
for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, "")] = argv[i + 1];
if (!args.url) {
  console.error("usage: story_memory.mjs --url <reader ?story=…> [--parts 4] [--lines 0] [--every 20] [--out mem.json]");
  process.exit(1);
}
const parts = Number(args.parts ?? 4);
const maxLines = Number(args.lines ?? 0);
const every = Number(args.every ?? 20);

const { chromium } = await import("playwright");
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
await holdHeavyLock("story_memory.mjs", { kind: "exclusive" }); // measures memory, so it runs alone on the Mac
const browser = await chromium.launch({
  executablePath: args.chrome ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: [
    "--headless=new", "--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio",
    "--autoplay-policy=no-user-gesture-required",
    ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=localhost;127.0.0.1;[::1]"] : []),
  ],
});
const context = await browser.newContext({
  ignoreHTTPSErrors: true, // (scripts/slow_network_serve.mjs's own certificate)
  ...(args.desktop === "1"
    ? { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 }
    : {
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    }),
});
await context.addInitScript(gpuTracker);
const page = await context.newPage();
page.on("pageerror", (e) => console.warn("pageerror:", e.message));
const cdp = await context.newCDPSession(page);
await cdp.send("HeapProfiler.enable");

const next = () => page.getByRole("button", { name: "Next line" }).first();
const busy = async () => (await next().getAttribute("aria-busy", { timeout: 50 }).catch(() => "true")) !== "false";
const opening = async () => (await next().getAttribute("data-opening", { timeout: 50 }).catch(() => null)) === "true";
const where = () => {
  const u = new URL(page.url());
  return { story: u.searchParams.get("story"), line: Number(u.searchParams.get("line") ?? 1) };
};
const waitReady = async () => {
  for (let i = 0; i < 600 && (await busy()); i++) await page.waitForTimeout(100);
};
const samples = [];
const t0 = Date.now();
const sample = async (label) => {
  for (let i = 0; i < 2; i++) await cdp.send("HeapProfiler.collectGarbage");
  await page.waitForTimeout(300); // FinalizationRegistry callbacks run after the GC
  await cdp.send("HeapProfiler.collectGarbage");
  const heap = await cdp.send("Runtime.getHeapUsage");
  const m = await page.evaluate(() => window.__memProbe());
  const s = {
    label,
    ...where(),
    sec: Math.round((Date.now() - t0) / 1000),
    jsMB: (heap.usedSize + (heap.backingStorageSize ?? 0)) / 1e6,
    heapMB: heap.usedSize / 1e6,
    backingMB: (heap.backingStorageSize ?? 0) / 1e6,
    ...m,
  };
  s.totalMB = s.jsMB + s.gpuMB + s.audioMB;
  samples.push(s);
  console.log(
    `${s.story} line ${s.line} (${label}): total ${s.totalMB.toFixed(0)} MB = js ${s.jsMB.toFixed(0)} (heap ${s.heapMB.toFixed(0)}, buffers ${s.backingMB.toFixed(0)})` +
      ` + gpu ${s.gpuMB.toFixed(0)} (tex ${s.texMB.toFixed(0)} in ${s.textures}, buf ${s.bufMB.toFixed(0)}, rb ${s.rbMB.toFixed(0)})` +
      ` + audio ${s.audioMB.toFixed(0)} (${s.audioBuffers})`
  );
};

const timeline = [];
let timelineOn = Boolean(args.timeline);
const timelineDone = (async () => {
  while (timelineOn) {
    const t = Date.now();
    try {
      const heap = await cdp.send("Runtime.getHeapUsage");
      const m = await page.evaluate(() => window.__memProbe?.());
      if (m) {
        const jsMB = (heap.usedSize + (heap.backingStorageSize ?? 0)) / 1e6;
        timeline.push({ ...where(), sec: (t - t0) / 1000, jsMB, ...m, totalMB: jsMB + m.gpuMB + m.audioMB });
      }
    } catch {
      // (between navigations)
    }
    await new Promise((r) => setTimeout(r, Math.max(0, Number(args.timeline) - (Date.now() - t))));
  }
})();

await page.goto(args.url, { waitUntil: "commit" });
const nav = [];
if (args.picker) await pickerRun(Number(args.picker));
for (let p = 0; p < (args.picker ? 0 : parts); p++) {
  await waitReady();
  const start = page.locator("#stageStart");
  if (await start.isVisible().catch(() => false)) await start.click();
  const { story } = where();
  // (in the page: it trusts slow_network_serve.mjs's certificate, Node doesn't)
  const total = await page.evaluate(async (u) => (await (await fetch(u)).json()).turns.length, new URL(`data/scenarios/${story}.json`, args.url).href);
  await sample("first line");
  let read = 1;
  let stuck = 0;
  while (where().line < total && stuck < 60 && !(maxLines && read >= maxLines)) {
    await waitReady();
    if (await opening()) {
      await next().click();
      continue;
    }
    const before = where().line;
    await page.waitForTimeout(150);
    await next().click().catch(() => {});
    for (let i = 0; i < 100 && where().line === before; i++) await page.waitForTimeout(50);
    if (where().line === before) {
      stuck++; // (the click came too early: again)
      continue;
    }
    stuck = 0;
    read++;
    if (every && read % every === 0) await sample("reading");
  }
  await waitReady();
  await sample("last line");
  nav.push({ story, read });
  if (p === parts - 1) break;
  const btn = page.getByRole("button", { name: /Next Part/ }).first();
  if (!(await btn.count())) {
    console.warn("no Next Part button");
    break;
  }
  await btn.evaluate((b) => b.click());
  for (let i = 0; i < 300 && where().story === story; i++) await page.waitForTimeout(100);
}
/** The costume picker's previews, one after another (`--picker`). */
async function pickerRun(n) {
  await waitReady();
  const start = page.locator("#stageStart");
  if (await start.isVisible().catch(() => false)) await start.click();
  await waitReady();
  await page.waitForTimeout(3000);
  await sample("before the picker");
  await page.getByRole("button", { name: "Cast" }).first().click();
  await page.locator('button[title^="Change who plays"]').first().click();
  const tiles = page.locator("button[data-tile]:not([disabled])");
  await tiles.first().waitFor({ timeout: 30000 });
  const count = await tiles.count();
  for (let i = 0; i < n && i < count; i++) {
    const tile = tiles.nth(i);
    await tile.scrollIntoViewIfNeeded().catch(() => {});
    await tile.click({ timeout: 10000 }).catch((e) => console.warn(`tile ${i}: ${e.message.split("\n")[0]}`));
    await page.waitForTimeout(Number(args.wait ?? 6000)); // (her costume loaded and posed)
    if ((i + 1) % (every || 1) === 0 || i === Math.min(n, count) - 1) await sample(`preview ${i + 1}`);
  }
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1500);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(3000);
  await sample("picker closed");
}

const navType = await page.evaluate(() => performance.getEntriesByType("navigation")[0]?.type);
timelineOn = false;
await timelineDone;
await browser.close();
const peak = samples.reduce((a, s) => (s.totalMB > a.totalMB ? s : a), samples[0]);
const timelinePeak = timeline.length ? timeline.reduce((a, s) => (s.totalMB > a.totalMB ? s : a), timeline[0]) : undefined;
const run = { url: args.url, parts: nav, navType, peak, samples, timelinePeak, timeline };
writeFileSync(args.out ?? "story_memory.json", JSON.stringify(run, null, 1));
console.log(`peak ${peak.totalMB.toFixed(0)} MB at ${peak.story} line ${peak.line}; navigation ${navType}`);
if (timelinePeak)
  console.log(`without GC: peak ${timelinePeak.totalMB.toFixed(0)} MB (js ${timelinePeak.jsMB.toFixed(0)}) at ${timelinePeak.story} line ${timelinePeak.line}, ${timelinePeak.sec.toFixed(1)} s`);

function table(files) {
  const f = (v) => v.toFixed(0);
  console.log("| run | sample | total MB | JS heap + buffers | GPU textures (count) | GPU buffers | decoded audio (buffers) |");
  console.log("|---|---|---|---|---|---|---|");
  for (const file of files) {
    const run = JSON.parse(readFileSync(file, "utf8"));
    const end = run.samples[run.samples.length - 1];
    const rows = [["peak", run.peak], ["end", end]];
    if (run.timelinePeak) rows.push(["peak without GC", run.timelinePeak]);
    for (const [name, s] of rows) {
      console.log(
        `| ${file} | ${name}: ${s.story} line ${s.line} | ${f(s.totalMB)} | ${f(s.jsMB)} | ${f(s.texMB)} (${s.textures}) | ${f(s.bufMB + s.rbMB)} | ${f(s.audioMB)} (${s.audioBuffers}) |`
      );
    }
  }
}

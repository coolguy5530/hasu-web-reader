#!/usr/bin/env node
// The Project Sekai MV player (live.html?mv=<id>, src/mv/) at several timeline times, the stage canvas exactly
// --width x --height, for scripts/compare_mv.py (docs/pjsk-mv.md, "Comparing with the official videos"):
//   node scripts/mv_frames.mjs --url "http://127.0.0.1:5330/live.html?mv=0474&vocal=0474_01" --times 30,41.5 \
//     --out DIR [--width 1280] [--height 720] [--preroll 0.5] [--eval "window.__mvStage.showPost = false"]
//
// Headless system Chrome (Playwright; CHROME overrides the path; one heavy browser at a time, scripts/heavy_lock.mjs)
// loads the page once, waits for its loading gate to go (clips, dancers, stage, effects), makes the stage itself
// exactly the size asked (the header, play bar and side panel added to the window), then for each time steps
// window.__mvStage (dev builds only) from `preroll` seconds before it at 30 fps, so the cloth has settled as it would
// in playback, and writes the canvas to <out>/<t>.png (t as JavaScript prints it). Prints one JSON line last: the
// vocal and cast the page played and the canvas size. --eval runs JavaScript in the page before the frames (an ablation:
// showPost / showEffects off, a dancer hidden).
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { holdHeavyLock } from "./heavy_lock.mjs";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) args[argv[i].slice(2)] = argv[++i];
if (!args.url || !args.times || !args.out) {
  console.error("usage: node scripts/mv_frames.mjs --url <live.html?mv=…> --times t,t,… --out DIR [--width 1280] [--height 720] [--preroll 0.5] [--eval js]");
  process.exit(2);
}
const width = Number(args.width ?? 1280), height = Number(args.height ?? 720), preroll = Number(args.preroll ?? 0.5);
const times = args.times.split(",").filter(Boolean).map(Number);
mkdirSync(args.out, { recursive: true });

await holdHeavyLock("mv_frames.mjs");
const browser = await chromium.launch({
  executablePath: CHROME,
  args: ["--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio"],
});
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => console.log("pageerror", e.message));
  const url = new URL(args.url);
  url.searchParams.set("t", String(times[0]));
  await page.goto(url.href);
  await page.waitForFunction(
    () => window.__mvStage && !document.querySelector('[role=progressbar][aria-label="Loading the MV"]'),
    null, { timeout: 300000 },
  );
  // the stage, not the page, is width x height: add what the header, play bar and (wide screens) side panel take, and
  // again if the bigger window changed the layout
  for (let k = 0; k < 4; k++) {
    const [cw, ch, iw, ih] = await page.evaluate(() => {
      const c = window.__mvStage.renderer.domElement;
      return [c.clientWidth, c.clientHeight, innerWidth, innerHeight];
    });
    if (cw === width && ch === height) break;
    await page.setViewportSize({ width: iw + width - cw, height: ih + height - ch });
    await page.waitForTimeout(800);
  }
  await page.waitForTimeout(1000);
  if (args.eval) await page.evaluate(args.eval);
  for (const t of times) {
    // dancers first on screen later than the gate covers load when needed (MvStage.ensure): dress those at t first
    await page.evaluate(([t, preroll]) => window.__mvStage.whenDressed?.(Math.max(0, t - preroll), t + 0.01), [t, preroll]);
    const b64 = await page.evaluate(([t, preroll]) => {
      const s = window.__mvStage;
      const steps = Math.round(preroll * 30);
      for (let k = steps; k >= 0; k--) {
        s.update(Math.max(0, t - k / 30));
        s.render();
      }
      return s.renderer.domElement.toDataURL("image/png").split(",")[1];
    }, [t, preroll]);
    writeFileSync(join(args.out, `${t}.png`), Buffer.from(b64, "base64"));
  }
  const info = await page.evaluate(() => {
    const q = new URLSearchParams(location.search), c = window.__mvStage.renderer.domElement;
    return { vocal: q.get("vocal"), cast: q.get("cast"), width: c.width, height: c.height };
  });
  if (info.width !== width || info.height !== height) console.log(`warning: the stage is ${info.width} x ${info.height}, not ${width} x ${height}`);
  console.log(JSON.stringify(info));
} finally {
  await browser.close();
}

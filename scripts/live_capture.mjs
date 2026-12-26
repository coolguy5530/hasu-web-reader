#!/usr/bin/env node
// Frames of the choreo viewer at exact live times, for comparing against the archive video
// (scripts/compare_archive.py runs it; docs/dev-environment.md):
//   node scripts/live_capture.mjs --url "https://coolguy5530.github.io/hasu-web-reader/live.html?live=fes-20260330&view=onair" \
//     --times 1615,2900 --out /tmp/frames [--width 1280 --height 720]
// Starts headless Chrome (scripts/headless_live.mjs) and loads the page once per time with `&t=<time>`, so the
// viewer's own loop sits at that time (lights and eased cameras as a seek leaves them). It waits for the stage's
// motion, costumes and venue at that time, lets it settle, then draws at the capture size through
// window.__liveStage and writes <out>/<time>.png.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { launchChrome, openLiveAt, sleep } from "./headless_live.mjs";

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
if (!args.url || !times.length || times.some((t) => !Number.isFinite(t) || t < 0)) {
  console.error("usage: live_capture.mjs --url <live.html?live=…> --times t1,t2 [--out dir] [--width 1280 --height 720] [--settle ms]");
  process.exit(1);
}
mkdirSync(out, { recursive: true });

let browser = null;

async function main() {
  browser = await launchChrome({ width, height, chrome });
  const { evaluate } = browser;
  let renderer = null;
  for (const t of times) {
    await openLiveAt(browser, args.url, t);
    await sleep(settleMs); // the loading cover's fade, eased cameras, late textures
    // the cloth's run-in after a paused landing takes a few frames (LiveStage.clothSettling): the frame below shows its end
    let settling = true;
    for (let i = 0; i < 60 && (settling = await evaluate(`!!window.__liveStage.clothSettling?.()`)); i++) await sleep(500);
    if (settling) console.warn(`t=${t}: capturing with the cloth not run in (still settling after 30 s)`);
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
  () => { browser?.cleanup(); process.exit(0); },
  (e) => { console.error(String(e.message ?? e)); browser?.cleanup(); process.exit(1); },
);

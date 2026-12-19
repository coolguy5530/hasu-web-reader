#!/usr/bin/env node
// Render the cast editor's costume thumbnails headlessly: scripts/costume_thumbs_driver.js in the choreo viewer,
// without opening a browser by hand (docs/live-viewer.md, "Thumbnails"). Start the receiver and a dev server first:
//   uv run scripts/costume_thumbs_receiver.py --out <dir>
//   npx vite --port 5173 --host 127.0.0.1
//   node scripts/render_costume_thumbs.mjs --site http://127.0.0.1:5173/ [--ids 3d_costume_3018102201,…] [--skip-existing <dir>]
// Without --ids it renders every exported costume, one driver call each (a line per costume, so a long run shows its
// progress); --skip-existing leaves out those already in the receiver's <dir>, to resume a run. Headless Chrome is
// started by scripts/headless_live.mjs, as for scripts/live_capture.mjs (--no-sandbox, the GPU through ANGLE/Metal,
// the session's HTTPS_PROXY, one run at a time; --chrome for another binary).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launchChrome, sleep } from "./headless_live.mjs";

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

const withTimeout = (p, ms, what) => Promise.race([p, sleep(ms).then(() => Promise.reject(new Error(`${what} timed out after ${ms / 1000} s`)))]);
let browser = null;
for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143]]) process.on(sig, () => { browser?.cleanup(); process.exit(code); });

async function main() {
  // the receiver first: finding it missing after the live has loaded wastes minutes
  await withTimeout(fetch(`${receiver}/thumb/check`, { method: "OPTIONS" }), 5000, "receiver").catch(() => {
    throw new Error(`no receiver at ${receiver}: start scripts/costume_thumbs_receiver.py`);
  });
  browser = await launchChrome({ width: 1280, height: 720, chrome });
  const { send, evaluate, exited } = browser;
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
  () => { browser?.cleanup(); process.exit(process.exitCode ?? 0); },
  (e) => { console.error(String(e.message ?? e)); browser?.cleanup(); process.exit(1); },
);

// Exported game screens drawn to PNG through screen-view (our own renderer, as the page draws them), their files served from a folder:
//   node src/stage/tools/screen-view/bake.mjs <dir> <width>x<height> <name>...   → <dir>/<name>.png at that design size, transparent
// (scripts/export_stage_maps.py bakes the Quest Live area maps with it)
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import { holdHeavyLock } from "../../../../scripts/heavy_lock.mjs";

const [dir, size, ...names] = process.argv.slice(2);
const [w, h] = size.split("x").map(Number);
await holdHeavyLock();
const server = await createServer({ server: { port: 5299, host: "127.0.0.1", strictPort: false, hmr: false, watch: null }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu"] });
try {
  // a CSS pixel is two of the picture's
  const page = await browser.newPage({ viewport: { width: w / 2, height: h / 2 }, deviceScaleFactor: 2 });
  page.on("pageerror", (e) => console.log("page error:", e.message));
  await page.route(/\/assets\/live\/idol-stage\/ui\/([^?]+)/, (route) => {
    const f = join(dir, new URL(route.request().url()).pathname.split("/").pop());
    return existsSync(f) ? route.fulfill({ body: readFileSync(f), contentType: f.endsWith(".json") ? "application/json" : "image/webp" }) : route.continue();
  });
  for (const name of names) {
    await page.goto(`${server.resolvedUrls.local[0]}src/stage/tools/screen-view/?screen=${name}&w=${w}&h=${h}`);
    await page.waitForFunction(() => document.body.dataset.drawn, null, { timeout: 60_000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(dir, `${name}.png`), omitBackground: true });
    console.log("baked", name);
  }
} finally {
  await browser.close();
  await server.close();
}

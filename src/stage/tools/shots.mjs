// Pictures of the stage at song times, in the installed Chrome:
//   node src/stage/tools/shots.mjs <out dir> <width>x<height>:<seconds>,<seconds>...  ...
// HIDE=hearts,background leaves parts out. Starts its own dev server on the worktree's public/assets, and closes both when it's done.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import { holdHeavyLock } from "../../../scripts/heavy_lock.mjs";

const [out, ...sets] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
await holdHeavyLock();
const server = await createServer({ server: { port: 5291, host: "127.0.0.1", strictPort: false }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu"] });
let failed = false;
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  page.on("console", (m) => m.type() === "error" && console.log("console:", m.text()));
  page.on("pageerror", (e) => console.log("page error:", e.message));
  await page.goto(`${server.resolvedUrls.local[0]}stage.html?t=0`);
  await page.waitForFunction(() => { const d = document.getElementById("stage").dataset; return d.ready || d.error; }, null, { timeout: 60_000 });
  const error = await page.evaluate(() => document.getElementById("stage").dataset.error);
  if (error) throw new Error(error);
  await page.evaluate((hide) => { for (const k of hide) window.__stage.view[k].object.visible = false; }, (process.env.HIDE ?? "").split(",").filter(Boolean));
  for (const [size, times] of sets.map((x) => x.split(":"))) {
    const [width, height] = size.split("x").map(Number);
    await page.setViewportSize({ width, height });
    for (const t of times.split(",")) {
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // the resize
      await page.evaluate((at) => window.__stage.hold(at), Number(t));
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await page.screenshot({ path: join(out, `${size}-${t}.png`) });
    }
  }
  console.log(`pictures in ${out}`);
} catch (e) {
  console.log(String(e));
  failed = true;
}
await browser.close();
await server.close();
process.exit(failed ? 1 : 0);

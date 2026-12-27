// Opens a stage's page in the installed Chrome, plays it and takes a picture at each step:
//   node src/stage/tools/flow.mjs <out dir> <width>x<height> [skip to second | skip] [the page's query]
// REPORT=1 opens the result's play report after it, as its button does; SUPPORT=<card id> lends that card; APPEAL=1 uses the
// center's special appeal as soon as it can be.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import { holdHeavyLock } from "../../../scripts/heavy_lock.mjs";

const [out, size, skip, query] = process.argv.slice(2);
const [width, height] = size.split("x").map(Number);
mkdirSync(out, { recursive: true });
await holdHeavyLock();
const server = await createServer({ server: { port: 5293, host: "127.0.0.1", strictPort: false, hmr: false, watch: null }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ channel: "chrome", proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "localhost,127.0.0.1" } : undefined, args: ["--use-angle=metal", "--enable-gpu"] });
try {
  const page = await browser.newPage({ viewport: { width, height } });
  if (process.env.SUPPORT) await page.addInitScript((id) => localStorage.setItem("idol-stage:support", id), process.env.SUPPORT);
  page.on("console", (m) => m.type() === "error" && console.log("console:", m.text().slice(0, 600)));
  page.on("pageerror", (e) => console.log("page error:", e.message));
  await page.goto(`${server.resolvedUrls.local[0]}stage.html?${query ?? "mode=standard&group=1050101&stage=105010101"}`);
  const shot = (n) => page.screenshot({ path: join(out, `${n}.png`) });
  const phase = (p, timeout = 30_000) => page.waitForFunction((x) => window.__stage?.now().phase === x, p, { timeout });
  await page.getByRole("button", { name: "Play" }).waitFor({ timeout: 60_000 });
  await page.waitForLoadState("networkidle");
  await shot("1-setup");
  await page.getByRole("button", { name: "Play" }).click();
  await page.waitForFunction(() => { const d = document.getElementById("stage")?.dataset; return d?.ready || d?.error; }, null, { timeout: 120_000 });
  await shot("2-ready");
  await page.getByRole("button", { name: "Start" }).click();
  await page.waitForTimeout(1400);
  await shot("2-countdown");
  await phase("playing");
  await page.waitForTimeout(300);
  await shot("3-start");
  // choose a card, then look
  const at = (x, y) => page.mouse.click(width * x, height * y);
  await page.waitForTimeout(2500);
  await at(0.5, 0.9);
  await page.waitForTimeout(400);
  await shot("4-card");
  if (process.env.APPEAL) await page.evaluate(() => { const { live } = window.__stage.play; live.on.update.subscribe(() => live.canAppeal() && live.specialAppeal()); });
  if (skip === "skip") await at(0.05, 0.03); // the game's own SKIP
  else if (skip) await page.evaluate((s) => window.__stage.play.sound.skip(s), Number(skip));
  if (skip) {
    await phase("clear");
    await page.waitForTimeout(900);
    await shot("5-clear");
    await phase("result");
    await page.waitForTimeout(1500);
    await shot("6-result");
    await page.waitForTimeout(4000);
    await shot("7-result");
    await page.screenshot({ path: join(out, "7-result.png") });
    if (process.env.REPORT) {
      await page.evaluate(() => window.__stage.play.view.popups.openReport(window.__stage.play.live));
      await page.waitForTimeout(800);
      await shot("8-report");
    }
  }
  console.log(JSON.stringify(await page.evaluate(() => window.__stage.now())));
} catch (e) {
  console.log(String(e));
}
await browser.close();
await server.close();
process.exit(0);

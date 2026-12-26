// Pictures of what follows a card or a special appeal, in the installed Chrome:
//   node src/stage/tools/act.mjs <out dir> <width>x<height> [query=<the page's>] <song second>/<card 0.. | appeal | JS on the live>/<offset,offset,...> ...
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import { holdHeavyLock } from "../../../scripts/heavy_lock.mjs";

const [out, size, ...rest] = process.argv.slice(2);
const query = rest.find((x) => x.startsWith("query="))?.slice(6);
const acts = rest.filter((x) => !x.startsWith("query="));
const [width, height] = size.split("x").map(Number);
mkdirSync(out, { recursive: true });
await holdHeavyLock();
const server = await createServer({ server: { port: 5293, host: "127.0.0.1", strictPort: false, hmr: false, watch: null }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ channel: "chrome", proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "localhost,127.0.0.1" } : undefined, args: ["--use-angle=metal", "--enable-gpu"] });
try {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on("console", (m) => m.type() === "error" && console.log("console:", m.text().slice(0, 600)));
  page.on("response", (r) => r.status() >= 400 && console.log(r.status(), r.url()));
  page.on("pageerror", (e) => console.log("page error:", e.stack?.slice(0, 900)));
  await page.goto(`${server.resolvedUrls.local[0]}stage.html?${query ?? "mode=standard&group=1050101&stage=105010101"}`);
  await page.getByRole("button", { name: "Play" }).click({ timeout: 60_000 });
  await page.waitForFunction(() => { const d = document.getElementById("stage")?.dataset; return d?.ready || d?.error; }, null, { timeout: 180_000 });
  const error = await page.evaluate(() => document.getElementById("stage").dataset.error);
  if (error) throw new Error(error);
  await page.addStyleTag({ content: "#stage > div { display: none }" });
  for (const [n, act] of acts.entries()) {
    const [at, what, offsets] = act.split("/");
    await page.evaluate((t) => window.__stage.hold(t), Number(at));
    await page.waitForTimeout(6000); // the cards' own dancers
    const did = await page.evaluate((w) => {
      const { live } = window.__stage.play;
      live.ap.point = 99;
      if (w === "appeal") return live.specialAppeal();
      if (/^\d+$/.test(w)) return live.use(Number(w));
      return new Function("live", w)(live);
    }, what);
    console.log(act, "did", did);
    let now = 0;
    for (const o of offsets.split(",").map(Number)) {
      const ms = await page.evaluate(async (k) => {
        const from = performance.now();
        for (let i = 0; i < k; i++) window.__stage.play.step(1 / 60);
        const steps = performance.now() - from;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const f = performance.now();
        window.__stage.view.render();
        return [steps / Math.max(1, k), performance.now() - f];
      }, Math.round((o - now) * 60));
      now = o;
      console.log(o, `${ms[0].toFixed(2)} ms a step, ${ms[1].toFixed(2)} a picture`);
      await page.screenshot({ path: join(out, `${n}${String(o).padStart(5, "0")}.png`) });
    }
  }
} catch (e) {
  console.log(String(e));
}
await browser.close();
await server.close();
process.exit(0);

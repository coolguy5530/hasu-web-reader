// Plays the live in the installed Chrome from its play button, and says how the picture kept up with the song:
//   node src/stage/tools/play.mjs <seconds> [CPU slowdown]
import { chromium } from "playwright";
import { createServer } from "vite";
import { holdHeavyLock } from "../../../scripts/heavy_lock.mjs";

const [seconds, slow = 1] = process.argv.slice(2).map(Number);
await holdHeavyLock();
const server = await createServer({ server: { port: 5292, host: "127.0.0.1", strictPort: false }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu"] });
try {
  const page = await browser.newPage({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2 });
  page.on("console", (m) => m.type() === "error" && console.log("console:", m.text()));
  page.on("pageerror", (e) => console.log("page error:", e.message));
  await page.goto(`${server.resolvedUrls.local[0]}stage.html`);
  await page.waitForFunction(() => { const d = document.getElementById("stage").dataset; return d.ready || d.error; }, null, { timeout: 60_000 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: slow });
  await page.click("#play");
  await page.waitForFunction(() => window.__stage.now().t > 0, null, { timeout: 10_000 });
  const r = await page.evaluate((ms) => new Promise((done) => {
    const gaps = []; const lag = []; let last = performance.now(); const end = last + ms;
    const f = (now) => {
      gaps.push(now - last); last = now;
      const s = window.__stage.now(); lag.push(s.sound - s.t);
      if (now < end) requestAnimationFrame(f); else done({ gaps: gaps.slice(1), lag, now: s });
    };
    requestAnimationFrame(f);
  }), seconds * 1000);
  const q = (a, p) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * p)].toFixed(1);
  console.log(`slowdown ${slow}: ${r.gaps.length} frames, gap median ${q(r.gaps, 0.5)} ms, 95% ${q(r.gaps, 0.95)}, worst ${q(r.gaps, 1)}; picture behind the song by at most ${q(r.lag.map((x) => x * 1000), 1)} ms`);
  console.log(JSON.stringify(r.now));
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);

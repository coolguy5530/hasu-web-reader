// The story reader read on a slow phone network in headless Chrome (#193): starts scripts/slow_network_serve.mjs with
// the page probe, opens a part on a fresh profile at an iPhone's size with the CPU slowed, reads it in auto mode (or
// manually, Next 0.8 s after each voice stops) and keeps the page's audio log and the server's request log.
//
//   VITE_ASSET_BASE_URL=https://127.0.0.1:5293/a npx vite build --outDir .inspect-tmp/slow-network/dist
//   node scripts/story_audio_slow.mjs --dist .inspect-tmp/slow-network/dist --story 103-ep3-part1 --kbps 1600 --rtt 150 \
//     --cpu 4 --secs 150 --name slow [--manual]
//   uv run scripts/story_audio_report.py .inspect-tmp/slow-network/slow-page.jsonl
//
// System Chrome (Playwright's bundled one may be missing); it decodes Opus, so voices, SEs and BGM play. Not
// --mute-audio: that runs the AudioContext at 24 kHz.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { copyFileSync } from "node:fs";
import { join } from "node:path";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith("--") ? [...a, [v.slice(2), all[i + 1]?.startsWith("--") ? "1" : all[i + 1] ?? "1"]] : a), [])
);
const out = args.out ?? ".inspect-tmp/slow-network";
const port = Number(args.port ?? 5293);
const secs = Number(args.secs ?? 120);
const cpu = Number(args.cpu ?? 4);
const name = args.name ?? "run";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn(process.execPath, [new URL("./slow_network_serve.mjs", import.meta.url).pathname, "--dist", args.dist, "--port", String(port),
  "--kbps", String(args.kbps ?? 0), "--rtt", String(args.rtt ?? 0), "--out", out, "--probe", ...(args.assets ? ["--assets", args.assets] : [])], { stdio: "inherit" });
await sleep(1000);
const browser = await chromium.launch({
  headless: true,
  executablePath: args.chrome ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: ["--autoplay-policy=no-user-gesture-required", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--ignore-certificate-errors"],
});
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    ignoreHTTPSErrors: true,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  if (cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  await page.goto(`https://127.0.0.1:${port}/?story=${args.story ?? "103-ep3-part1"}`, { waitUntil: "domcontentloaded", timeout: 120000 });
  const auto = page.getByRole("button", { name: /^Auto$/ }).first();
  await auto.waitFor({ timeout: 180000 });
  await sleep(1000);
  const end = Date.now() + secs * 1000;
  if (args.manual) {
    // the probe's events, counted in the page: Next after each voice pauses at its split or ends
    await page.evaluate(() => {
      window.__voiceStops = 0;
      for (const ev of ["pause", "ended"])
        document.addEventListener(ev, (e) => (e.target.currentSrc || "").includes("/vo_") && window.__voiceStops++, true);
    });
    let seen = 0;
    while (Date.now() < end) {
      const n = await page.evaluate(() => window.__voiceStops);
      if (n > seen) {
        seen = n;
        await sleep(800);
        await page.keyboard.press("ArrowRight"); // the first completes the text, the second goes on
        await sleep(150);
        await page.keyboard.press("ArrowRight");
      }
      await sleep(200);
    }
  } else {
    await auto.click({ timeout: 10000 });
    await sleep(secs * 1000);
  }
  await sleep(1500); // the probe's last post
  console.log(`read to ${new URL(page.url()).searchParams.get("line")}`);
} finally {
  await browser.close();
  server.kill();
}
copyFileSync(join(out, "page.jsonl"), join(out, `${name}-page.jsonl`));
copyFileSync(join(out, "requests.jsonl"), join(out, `${name}-requests.jsonl`));
copyFileSync(join(out, "pcm.raw"), join(out, `${name}.pcm`));
console.log(`wrote ${join(out, `${name}-page.jsonl`)}, ${name}-requests.jsonl`);

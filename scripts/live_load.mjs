#!/usr/bin/env node
// How long a choreo-viewer link takes to show its members on a phone, and what it downloads by then
// (#196; docs/choreo-viewer-performance.md, "Smaller, faster assets"):
//   node scripts/live_load.mjs --url "http://127.0.0.1:5173/live.html?live=fes-20260330&t=2852&stage=1" \
//     [--net 4g|slow4g|none] [--cpu 4] [--wait 120] [--out run.json]
// Headless Chrome through Playwright (--no-sandbox, ANGLE/Metal, the session's HTTPS_PROXY), a fresh context (empty
// cache) held at an iPhone's 390×844 CSS px (DPR 3, touch, iPhone UA: the viewer's phone defaults, Light and loading
// only the costumes around the playhead), Chrome DevTools' network presets and a CPU slowdown, as scripts/story_load.mjs.
// Seconds from the navigation:
// - cover: the first-load cover lifts (LiveViewer's gate: motion, the costumes worn at t and the venue, or its 20 s timeout);
// - models: every member on stage at t has her costume model (LiveStage.pendingStageModels empty);
// - sharp: and no costume waits for its textures' top mip level (src/engine/deferredMip0.ts; = models without them). A
//   phone loads only the costumes around the playhead, so these are the members on stage and the next ones in.
// The data saver's question ("On mobile data?") is answered No first, so the quality is Light, a phone's default.
// Bytes are over the wire (CDP encodedDataLength), by kind, for the requests finished by each point.
import { writeFileSync } from "node:fs";

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  if (!argv[i].startsWith("--") || argv[i + 1] === undefined) {
    console.error(`bad argument ${argv[i]}`);
    process.exit(1);
  }
  args[argv[i].slice(2)] = argv[i + 1];
}
if (!args.url) {
  console.error("usage: live_load.mjs --url <live.html?live=…&t=…> [--net 4g|slow4g|none] [--cpu 4] [--wait 120] [--out run.json]");
  process.exit(1);
}
const NETS = { "4g": { down: 9000, up: 1500, latency: 170 }, slow4g: { down: 1600, up: 750, latency: 562.5 }, none: null };
const net = NETS[args.net ?? "4g"];
if (net === undefined) {
  console.error(`--net: one of ${Object.keys(NETS).join(", ")}`);
  process.exit(1);
}
const cpu = Number(args.cpu ?? 4);
const waitS = Number(args.wait ?? 120);

const { chromium } = await import("playwright");
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const browser = await chromium.launch({
  executablePath: args.chrome ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: [
    "--headless=new", "--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio",
    "--ignore-certificate-errors", // scripts/slow_network_serve.mjs's own certificate
    ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=localhost;127.0.0.1;[::1]"] : []),
  ],
});
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  });
  await context.addInitScript(() => {
    // "On mobile data?" answered No (the question loads the stage as Practice, without costumes, until it's answered);
    // the quality stays Auto: Light on a touch screen
    if (localStorage.getItem("live-viewer:data-saver") === null) localStorage.setItem("live-viewer:data-saver", "0");
    // the three moments, on the page's clock (ms from the navigation)
    const marks = (window.__loadMarks = { cover: null, models: null, sharp: null });
    let covered = false;
    const poll = () => {
      const s = window.__liveStage;
      if (s) {
        if (s.uploadBudgetMs === Infinity) covered = true;
        else if (covered && marks.cover === null) marks.cover = performance.now();
        const t = s.time;
        if (marks.cover !== null && marks.models === null && s.store?.isReady(t) && !s.pendingStageModels(t).length) marks.models = performance.now();
        if (marks.models !== null && marks.sharp === null && !s.topMipsPending?.()) marks.sharp = performance.now();
      }
      if (marks.sharp === null) setTimeout(poll, 100);
    };
    poll();
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  if (net) {
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false, latency: net.latency, downloadThroughput: (net.down * 1000) / 8, uploadThroughput: (net.up * 1000) / 8,
    });
  }
  if (cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });

  const urls = new Map();
  const done = []; // { kind, bytes, end (s from navigation) }
  let t0 = null;
  cdp.on("Network.requestWillBeSent", (e) => {
    if (t0 === null && e.type === "Document") t0 = e.timestamp;
    urls.set(e.requestId, e.request.url);
  });
  cdp.on("Network.loadingFinished", (e) => {
    const url = urls.get(e.requestId) ?? "";
    done.push({ kind: kindOf(url), bytes: e.encodedDataLength, end: t0 === null ? 0 : e.timestamp - t0, url });
  });
  await page.goto(args.url, { waitUntil: "commit" });
  const deadline = Date.now() + waitS * 1000;
  let marks = null;
  while (Date.now() < deadline) {
    marks = await page.evaluate(() => window.__loadMarks).catch(() => null);
    if (marks?.sharp !== null && marks?.sharp !== undefined) break;
    await page.waitForTimeout(500);
  }
  const s = (ms) => (ms === null || ms === undefined ? null : +(ms / 1000).toFixed(2));
  const at = { cover: s(marks?.cover), models: s(marks?.models), sharp: s(marks?.sharp) };
  const by = (until) => {
    const out = {};
    for (const r of done) if (until !== null && r.end <= until) out[r.kind] = (out[r.kind] ?? 0) + r.bytes;
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, +(v / 1e6).toFixed(2)]).sort((a, b) => b[1] - a[1]));
  };
  const result = { url: args.url, net: args.net ?? "4g", cpu, at, mb: { cover: by(at.cover), models: by(at.models), sharp: by(at.sharp) } };
  for (const k of ["cover", "models", "sharp"]) {
    const mb = result.mb[k];
    const total = Object.values(mb).reduce((a, b) => a + b, 0);
    console.log(`${k.padEnd(6)} ${at[k] === null ? "never" : `${at[k]} s`}  ${total.toFixed(2)} MB  ${Object.entries(mb).map(([n, v]) => `${n} ${v}`).join(", ")}`);
  }
  if (args.out) writeFileSync(args.out, JSON.stringify({ ...result, requests: done }, null, 1));
} finally {
  await browser.close();
}

function kindOf(url) {
  const path = url.split("?")[0];
  if (/_astc_lo\.glb$/.test(path)) return "costume lo";
  if (/_astc_lo256\.glb$/.test(path)) return "costume lo256";
  if (/_astc_(mip0|top256)\.glb$/.test(path)) return "costume top levels";
  if (/\/3d\/costume\/.*\.glb$/.test(path)) return "costume whole";
  if (/\/3d\/costume\//.test(path)) return "costume json";
  if (/\/stage\/.*\.glb$/.test(path)) return "venue";
  if (/\/(motion|lip|sub)\//.test(path)) return "motion chunks";
  if (/audio\.m4a$|\.m4a$/.test(path)) return "audio";
  if (/\.(js|css|html|tsx?|jsx?)$/.test(path) || /\/node_modules\/|\/src\/|\/@/.test(path)) return "code";
  return "other";
}

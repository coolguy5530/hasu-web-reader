#!/usr/bin/env node
// What the choreo viewer downloads again when it shows something it has shown before (#165; src/assetCache.ts,
// docs/choreo-viewer-performance.md, "Smaller, faster assets"): bytes over the network, from CDP's request log, for
//   loop      a song played as an A–B loop three times (bytes of passes 2 and 3)
//   seekback  playing a minute, then seeking back 30 s and playing on
//   reopen    the same link opened again after it was in (and how long the first and second loads took)
//   switch    live A, then B, then A again (bytes of the second A)
//   first     one first load (to compare load times over several runs)
//   node scripts/live_cache.mjs --site https://127.0.0.1:5293 --case reopen [--a fes-20260330 --b fes-20251031]
//     [--t 1100 --loop-end 1358] [--stage 1|0] [--http-cache 1|0] [--net none|4g|slow4g] [--cpu 4] [--shot dir] [--out run.json]
// Like scripts/live_load.mjs: headless Chrome through Playwright, a fresh context per run at an iPhone's 390×844 CSS px (DPR
// 3, touch, iPhone UA, "On mobile data?" answered No, so the quality is Light and costumes load around the playhead),
// and a CPU slowdown. `--http-cache 0` turns Chrome's HTTP cache off (Network.setCacheDisabled)
// for a browser that kept none of it: iPhone Safari's small cache, or the signer's next 6-day link window. The Cache API
// isn't the HTTP cache and stays on. Playback runs at 2×. Bytes are encodedDataLength (aborted downloads: what arrived),
// requests answered from the HTTP cache count nothing, and files the page reads from its own Cache API copies make no
// request at all. `--site` is a production build and its asset signer stand-in (scripts/slow_network_serve.mjs serves both
// from the local store, with the signer's redirects and the bucket's headers). Shape the link there (`--kbps 9000 --rtt 170`,
// DevTools' Fast 4G): unshaped, it writes a live's whole audio.m4a at once and the HTTP/2 connection fails, so `--net`
// (DevTools' throttling on top) defaults to none. It compresses each file the first time it's asked for (Brotli 11 for the
// GLBs the store keeps raw, seconds each) and can't take requests meanwhile: time nothing on a server that hasn't served
// the same loads once (a cold one held a first load's costumes back by 6-15 s, 2026-12-20). And read first-load times
// over several runs: the bucket's files are same-origin there, so Resource Timing sees them, and one that came out in the
// shaper's first burst can make slowConnection() pick the half-size costumes over the 256 px ones (members ~48 s instead of
// ~22 s; 5 of 29 loads on main, 2026-12-20). `--spki` is its certificate's key hash (`openssl x509 -in cert.pem -pubkey
// -noout | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64`). `--shot dir`: a PNG of each load once in.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdHeavyLock } from "./heavy_lock.mjs";

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  if (!argv[i].startsWith("--") || argv[i + 1] === undefined) {
    console.error(`bad argument ${argv[i]}`);
    process.exit(1);
  }
  args[argv[i].slice(2)] = argv[i + 1];
}
const CASES = ["loop", "seekback", "reopen", "switch", "first"];
if (!args.site || !CASES.includes(args.case)) {
  console.error(`usage: live_cache.mjs --site <origin> --case ${CASES.join("|")} [--a id --b id] [--t s --loop-end s] [--http-cache 1|0] [--net 4g|slow4g|none] [--cpu 4] [--shot dir] [--out run.json]`);
  process.exit(1);
}
const NETS = { "4g": { down: 9000, up: 1500, latency: 170 }, slow4g: { down: 1600, up: 750, latency: 562.5 }, none: null };
const net = NETS[args.net ?? "none"];
if (net === undefined) throw new Error(`--net: one of ${Object.keys(NETS).join(", ")}`);
const cpu = Number(args.cpu ?? 4);
const liveA = args.a ?? "fes-20260330";
const liveB = args.b ?? "fes-20251031";
// fes-20260330's 友達になれる場所 (1100-1358 s): five 60 s chunks, so the loop's start has left the viewer's memory by its end
const T = Number(args.t ?? 1100);
const LOOP_END = Number(args["loop-end"] ?? 1358);
const httpCache = (args["http-cache"] ?? "1") !== "0";
// the 3D stage on (phones open on Light without it), so the venue is in what's measured
const link = (id, t = T) => `${args.site.replace(/\/$/, "")}/live.html?live=${id}&t=${t}&stage=${args.stage ?? 1}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await holdHeavyLock("live_cache.mjs", { kind: "exclusive" }); // times the load, so it runs alone on the Mac
const { chromium } = await import("playwright");
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
// a profile on disk, so the HTTP cache is a desktop Chrome's (an incognito-like context keeps it in memory, and big files
// fall out of it before they're asked for again)
const profile = mkdtempSync(join(tmpdir(), "live-cache-"));
const result = { site: args.site, case: args.case, net: args.net ?? "none", cpu, httpCache, liveA, liveB, phases: {}, loads: {} };
const context = await chromium.launchPersistentContext(profile, {
  executablePath: args.chrome ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: [
    "--headless=new", "--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio",
    "--autoplay-policy=no-user-gesture-required",
    // scripts/slow_network_serve.mjs's own certificate, trusted by its key's hash (`--spki`): Chrome caches nothing from a
    // host whose certificate errors it ignores, which would leave no HTTP cache to measure against
    args.spki ? `--ignore-certificate-errors-spki-list=${args.spki}` : "--ignore-certificate-errors",
    ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=localhost;127.0.0.1;[::1]"] : []),
  ],
  // (`--desktop 1`: a 1280×720 desktop Chrome, whose GLTFLoader decodes a GLB's images with ImageBitmapLoader; the iPhone
  // profile takes TextureLoader's <img>, as iPhone Safari does)
  ...(args.desktop === "1"
    ? { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 }
    : {
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    }),
});
try {
  await context.addInitScript(() => {
    if (localStorage.getItem("live-viewer:data-saver") === null) localStorage.setItem("live-viewer:data-saver", "0");
    // as live_load.mjs: the cover lifting, every member on stage at t with her model, and with her top mip levels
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
  const page = context.pages()[0] ?? (await context.newPage());
  page.on("pageerror", (e) => console.warn("page error:", e.message.slice(0, 300)));
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.enable");
  if (!httpCache) await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  if (net) {
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false, latency: net.latency, downloadThroughput: (net.down * 1000) / 8, uploadThroughput: (net.up * 1000) / 8,
    });
  }
  if (cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });

  // bytes by phase and kind: each response's bytes go to the phase they arrived in
  let phase = "setup";
  const phases = [];
  const enter = (p) => {
    phase = p;
    if (!phases.includes(p)) phases.push(p);
  };
  const reqs = new Map(); // requestId -> { url, got, cached }
  const bytes = {}; // phase -> kind -> bytes
  const add = (url, n) => {
    if (!n) return;
    const k = kindOf(url);
    bytes[phase] ??= {};
    bytes[phase][k] = (bytes[phase][k] ?? 0) + n;
  };
  cdp.on("Network.requestWillBeSent", (e) => {
    const r = reqs.get(e.requestId);
    // a redirect reuses the id: the redirect's own response is finished here
    if (r && e.redirectResponse && !r.cached && !e.redirectResponse.fromDiskCache) add(r.url, e.redirectResponse.encodedDataLength ?? 0);
    reqs.set(e.requestId, { url: e.request.url, got: 0, cached: false });
  });
  cdp.on("Network.requestServedFromCache", (e) => {
    const r = reqs.get(e.requestId);
    if (r) r.cached = true;
  });
  // (answers from the HTTP cache don't always finish in the log: not open, for waiting until the network is quiet)
  const open = (r) => !r.cached && /^https?:/.test(r.url) && !/\.m4a(\?|$)/.test(r.url);
  cdp.on("Network.responseReceived", (e) => {
    const r = reqs.get(e.requestId);
    if (r && (e.response.fromDiskCache || e.response.fromPrefetchCache || e.response.fromServiceWorker)) r.cached = true;
  });
  cdp.on("Network.dataReceived", (e) => {
    const r = reqs.get(e.requestId);
    if (!r || r.cached) return;
    r.got += e.encodedDataLength;
    add(r.url, e.encodedDataLength);
  });
  cdp.on("Network.loadingFinished", (e) => {
    const r = reqs.get(e.requestId);
    if (!r || r.cached) return;
    add(r.url, Math.max(0, e.encodedDataLength - r.got)); // (headers, and what dataReceived didn't report)
    reqs.delete(e.requestId);
  });
  cdp.on("Network.loadingFailed", (e) => reqs.delete(e.requestId));

  const evaluate = (fn, arg) => page.evaluate(fn, arg).catch(() => null);
  const time = () => evaluate(() => window.__liveStage?.time ?? null);
  /** Open a link and wait for its members to be in and sharp; -> seconds from the navigation. */
  async function load(name, url, waitS = 240) {
    enter(name);
    const started = Date.now();
    await page.goto(url, { waitUntil: "commit" });
    const deadline = Date.now() + waitS * 1000;
    let marks = null;
    while (Date.now() < deadline) {
      marks = await evaluate(() => window.__loadMarks);
      if (marks?.sharp != null) break;
      await sleep(500);
    }
    const s = (ms) => (ms == null ? null : +(ms / 1000).toFixed(2));
    result.loads[name] = { url, cover: s(marks?.cover), models: s(marks?.models), sharp: s(marks?.sharp) };
    // then the venue (it comes after the members) and its late files (timed props, effects): until it's in and no request
    // but the audio's has been open for 3 s
    let quietSince = Date.now();
    while (Date.now() < deadline) {
      const venue = await evaluate(() => !window.__liveStage?.showStage || !!window.__liveStage?.venue);
      const busy = [...reqs.values()].some(open);
      if (busy || !venue) quietSince = Date.now();
      else if (Date.now() - quietSince > 3000) break;
      await sleep(250);
    }
    result.loads[name].settled = +((Date.now() - started) / 1000).toFixed(2);
    if (Date.now() >= deadline) console.warn(`${name}: never quiet; open: ${[...reqs.values()].filter(open).map((r) => r.url.slice(0, 120)).join(" ")}`);
    if (args.shot) {
      mkdirSync(args.shot, { recursive: true });
      await page.screenshot({ path: join(args.shot, `${args.case}-${name}.png`) });
    }
    console.log(`${name}: cover ${result.loads[name].cover} s, models ${result.loads[name].models} s, sharp ${result.loads[name].sharp} s, settled ${result.loads[name].settled} s`);
  }
  const key = (k, times = 1) => (async () => {
    for (let i = 0; i < times; i++) {
      await page.keyboard.press(k);
      await sleep(150);
    }
  })();
  /** Play at 2× (the viewer's fastest). */
  async function play() {
    await page.mouse.move(195, 300);
    await key("]", 3);
    await key(" ");
  }
  async function until(cond, what, ms) {
    const deadline = Date.now() + ms;
    for (;;) {
      const t = await time();
      if (t !== null && cond(t)) return t;
      if (Date.now() > deadline) throw new Error(`${what}: timed out at t=${t}`);
      await sleep(200);
    }
  }

  if (args.case === "loop") {
    await load("load", link(liveA));
    await key("a");
    enter("pass 1");
    await play();
    await until((t) => t >= LOOP_END, "pass 1", 600_000);
    await key("b");
    for (const p of ["pass 2", "pass 3"]) {
      await until((t) => t < T + 30, `${p} start`, 60_000);
      enter(p);
      await until((t) => t >= LOOP_END - 5, p, 600_000);
    }
    await until((t) => t < T + 30, "pass 3 end", 60_000);
    enter("after");
  } else if (args.case === "seekback") {
    await load("load", link(liveA));
    enter("play 60 s");
    await play();
    const t1 = await until((t) => t >= T + 60, "play", 300_000);
    enter("back 30 s, play 30 s");
    await key("ArrowLeft", 6); // 5 s each
    const t2 = await until((t) => t < t1 - 20, "seek", 30_000);
    await until((t) => t >= t2 + 30, "play on", 300_000);
    enter("after");
  } else if (args.case === "reopen") {
    await load("first", link(liveA));
    await load("again", link(liveA));
  } else if (args.case === "first") {
    await load("first", link(liveA));
  } else {
    await load("A", link(liveA));
    await load("B", link(liveB));
    await load("A again", link(liveA));
  }
  enter("after");
  result.storage = await evaluate(async () => {
    const est = await navigator.storage?.estimate?.();
    const keys = typeof caches === "undefined" ? [] : await (await caches.open("hasu-assets-v1")).keys();
    return { usage: est?.usage ?? null, quota: est?.quota ?? null, copies: keys.length };
  });
  for (const p of phases) bytes[p] ??= {}; // (a phase that downloaded nothing)
  for (const [p, kinds] of Object.entries(bytes)) {
    const mb = Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, +(v / 1e6).toFixed(2)]).sort((a, b) => b[1] - a[1]));
    const total = +Object.values(mb).reduce((a, b) => a + b, 0).toFixed(2);
    result.phases[p] = { total, mb };
    console.log(`${p.padEnd(22)} ${total.toFixed(2)} MB  ${Object.entries(mb).map(([n, v]) => `${n} ${v}`).join(", ")}`);
  }
  console.log(`storage: ${((result.storage?.usage ?? 0) / 1e6).toFixed(1)} MB in ${result.storage?.copies} copies`);
  if (args.out) writeFileSync(args.out, JSON.stringify(result, null, 1));
} finally {
  await context.close();
  rmSync(profile, { recursive: true, force: true });
}

function kindOf(url) {
  const path = url.split("?")[0];
  if (/\/3d\/costume\/.*\.glb$/.test(path)) return "costumes";
  if (/\/stage\/.*\.glb$/.test(path)) return "venue";
  if (/\/(motion|lip|sub)\/chunk_/.test(path)) return "chunks";
  if (/\.m4a$/.test(path)) return "audio";
  if (/\.(js|css|html|woff2?)$/.test(path)) return "page";
  return "other";
}

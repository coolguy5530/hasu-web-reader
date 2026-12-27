#!/usr/bin/env node
// What a story part downloads before its first line plays, on a phone (#196; docs/story-reader.md, "What a part
// downloads before its first line"):
//   node scripts/story_load.mjs --url "https://coolguy5530.github.io/hasu-web-reader/?story=105-ep6-part5" \
//     [--net 4g|slow4g|none] [--cpu 4] [--out run.json] [--override "substr=localfile" ...] [--override-encoding br]
//     [--warm <url> [--warm-wait 30] [--drop-http-cache 1]] [--spki <key hash>] [--profile out.cpuprofile]
//   node scripts/story_load.mjs --table run1.json run2.json ...     (a Markdown table of runs, by kind)
// Headless Chrome through Playwright (--no-sandbox, ANGLE/Metal, the session's HTTPS_PROXY; as story_capture.mjs) in a
// fresh context (empty cache), held at an iPhone's 390×844 CSS pixels (DPR 3, touch, iPhone UA), with Chrome DevTools'
// network throttling presets and a CPU slowdown. It opens the link, notes when line 1's stage is ready (the Next button's
// aria-busy clears: App's stageReady), taps "Click to start with sound" if the page shows it, and waits for line 1's
// voice to play (after the opening). Every request is logged with its bytes over the wire (CDP encodedDataLength:
// headers and the gzip body as sent) and its start and end, and the requests started by then are waited for. Add
// `&astc=0` to the URL for the plain GLBs. `--override` serves a local file for requests whose URL contains `substr` (a
// re-encoded costume tried before any bucket write). `--warm` first opens another link in the same browser, unthrottled,
// for `--warm-wait` seconds after its stage is in (a visit before: the next part, or the same one again), and
// `--drop-http-cache 1` then empties the browser's HTTP cache, not the site's own Cache API copies (a phone browser that
// dropped them, or the signer's 6-day link window rolled over), before the measured, throttled load.
//
// Each run also records the page's main thread (CDP Performance metrics: task, script, style and layout seconds, by the
// stage being ready and by the voice; its long tasks over 50 ms) and the CPU seconds of each of the browser's processes
// (ps: all threads, so image decoding and the network process's Brotli count, which the main thread's figures leave out;
// these aren't slowed by --cpu, which only stalls the page; ps's macOS time format). --table doesn't show these yet. `--profile <file>` writes the page's JS CPU profile up to
// the voice. `--spki` trusts scripts/slow_network_serve.mjs's certificate (a local store behind a stand-in signer).
//
// The table's cells are MB (requests) before the stage is ready → before the voice plays. "Before ready" counts what
// arrived by then and what started more than 0.15 s before and was still coming (a gate that timed out), not the
// downloads the stage starts as its gate settles (the cast the line doesn't show, the preloader).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve as resolvePath } from "node:path";
import { createServer } from "node:http";
import { brotliCompressSync, gzipSync, constants as zlibConstants } from "node:zlib";
import { holdHeavyLock } from "./heavy_lock.mjs";

const args = { override: [] };
const argv = process.argv.slice(2);
if (argv[0] === "--table") {
  table(argv.slice(1));
  process.exit(0);
}
for (let i = 0; i < argv.length; i += 2) {
  if (!argv[i].startsWith("--") || argv[i + 1] === undefined) {
    console.error(`bad argument ${argv[i]}`);
    process.exit(1);
  }
  const k = argv[i].slice(2);
  if (k === "override") args.override.push(argv[i + 1]);
  else args[k] = argv[i + 1];
}
if (!args.url) {
  console.error(
    'usage: story_load.mjs --url <reader ?story=…> [--net 4g|slow4g|none] [--cpu 4] [--out run.json] [--override "substr=file"] [--spki <hash>] [--profile <file>]\n' +
      "       [--override-encoding gzip|br]\n" +
      "       [--warm <url> [--warm-wait 30] [--drop-http-cache 1]]\n" +
      "       story_load.mjs --table run.json ..."
  );
  process.exit(1);
}
// Chrome DevTools' presets (kbit/s, ms)
const NETS = {
  "4g": { down: 9000, up: 1500, latency: 170 },
  slow4g: { down: 1600, up: 750, latency: 562.5 },
  none: null,
};
const net = NETS[args.net ?? "4g"];
if (net === undefined) {
  console.error(`--net: one of ${Object.keys(NETS).join(", ")}`);
  process.exit(1);
}
const cpu = Number(args.cpu ?? 4);
// overrides are served gzip-encoded (as the bucket stores GLB/JSON; `--override-encoding br` for Brotli) from a local
// server the matching requests are redirected to, so they go through the throttle and their bytes are counted like the
// bucket's. Encoded bodies are kept in the temp dir by path, size and mtime (Brotli q11 takes seconds per costume).
const encoding = args["override-encoding"] ?? "gzip";
if (!["gzip", "br"].includes(encoding)) {
  console.error("--override-encoding: gzip or br");
  process.exit(1);
}
const encode = (buf) =>
  encoding === "br"
    ? brotliCompressSync(buf, {
        params: {
          [zlibConstants.BROTLI_PARAM_QUALITY]: 11,
          [zlibConstants.BROTLI_PARAM_LGWIN]: 24,
          [zlibConstants.BROTLI_PARAM_SIZE_HINT]: buf.length,
        },
      })
    : gzipSync(buf, { level: 9 });
const encoded = (file) => {
  const st = statSync(file);
  const key = createHash("sha1").update(`${resolvePath(file)}\0${st.size}\0${st.mtimeMs}\0${encoding}`).digest("hex");
  const cached = join(tmpdir(), `story_load-${key}.${encoding}`);
  if (existsSync(cached)) return readFileSync(cached);
  const body = encode(readFileSync(file));
  writeFileSync(cached, body);
  return body;
};
const overrides = args.override.map((o, i) => {
  const at = o.indexOf("=");
  return { substr: o.slice(0, at), file: o.slice(at + 1), path: `/${i}`, body: encoded(o.slice(at + 1)) };
});
let overrideBase = null;
const overridden = []; // the URLs redirected to an override, by the redirect's ?n=
if (overrides.length) {
  const server = createServer((req, res) => {
    const o = overrides.find((x) => req.url.split("?")[0] === x.path);
    if (!o) return res.writeHead(404).end();
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Encoding": encoding,
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
    });
    res.end(o.body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.unref();
  overrideBase = `http://127.0.0.1:${server.address().port}`;
}

const { chromium } = await import("playwright");
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
await holdHeavyLock("story_load.mjs", { kind: "exclusive" }); // times the load, so it runs alone on the Mac
const browser = await chromium.launch({
  executablePath: args.chrome ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: [
    "--headless=new", "--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio",
    ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=localhost;127.0.0.1;[::1]"] : []),
    // scripts/slow_network_serve.mjs's own certificate, trusted by its key's hash (as live_cache.mjs's --spki)
    ...(args.spki ? [`--ignore-certificate-errors-spki-list=${args.spki}`] : []),
  ],
});
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
});
await context.addInitScript(() => {
  // the main thread's long tasks (over 50 ms: input waits behind them), on the page's clock
  window.__longTasks = [];
  try {
    new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__longTasks.push([e.startTime, e.duration])))
      .observe({ type: "longtask", buffered: true });
  } catch {
    // (no Long Tasks API)
  }
  // when a Next line button first stops being aria-busy (App's stageReady), on the page's clock
  window.__readyAt = null;
  const ready = () => {
    if (window.__readyAt === null && document.querySelector('button[aria-label="Next line"][aria-busy="false"]')) {
      window.__readyAt = performance.now();
    }
  };
  document.addEventListener("DOMContentLoaded", () =>
    new MutationObserver(ready).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-busy"] })
  );
  // when line voices start playing
  window.__voiceStarts = [];
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...a) {
    if (!this.__voiceWatched) {
      this.__voiceWatched = true;
      this.addEventListener("playing", () => {
        if (this.currentSrc.includes("/story/voice/")) window.__voiceStarts.push({ t: performance.now(), src: this.currentSrc });
      });
    }
    return play.apply(this, a);
  };
});
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
await cdp.send("Network.enable");
// (before the warm-up too, so the site's own cache stores the override, not the bucket's file)
if (overrides.length) {
  await cdp.send("Fetch.enable", { patterns: overrides.map((o) => ({ urlPattern: `*${o.substr}*`, requestStage: "Request" })) });
  cdp.on("Fetch.requestPaused", async (e) => {
    const o = overrides.find((x) => e.request.url.includes(x.substr));
    if (!o || e.request.url.startsWith(overrideBase)) return cdp.send("Fetch.continueRequest", { requestId: e.requestId });
    // (each redirect its own URL, so its download is credited to the request it stands in for)
    overridden.push(e.request.url);
    await cdp.send("Fetch.fulfillRequest", {
      requestId: e.requestId,
      responseCode: 302,
      responseHeaders: [
        { name: "Location", value: `${overrideBase}${o.path}?n=${overridden.length - 1}` },
        { name: "Access-Control-Allow-Origin", value: "*" },
      ],
    });
  });
}
if (args.warm) {
  await page.goto(args.warm, { waitUntil: "commit" });
  await page.waitForSelector('button[aria-label="Next line"][aria-busy="false"]', { timeout: 180000 }).catch(() => {
    console.warn("the warm-up link's stage wasn't in after 180 s");
  });
  await page.waitForTimeout(Number(args["warm-wait"] ?? 30) * 1000);
  await page.goto("about:blank");
  if (args["drop-http-cache"] === "1") await cdp.send("Network.clearBrowserCache");
}
if (net) {
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: net.latency,
    downloadThroughput: (net.down * 1000) / 8,
    uploadThroughput: (net.up * 1000) / 8,
  });
}
if (cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });

// requestId -> its latest hop (a redirect chain shares one requestId; each hop is logged as its own entry). Times are
// seconds from the navigation request, which is the page clock's zero within a few ms.
const reqs = new Map();
const log = [];
let t0 = null;
cdp.on("Network.requestWillBeSent", (e) => {
  if (t0 === null) t0 = e.timestamp;
  const prev = reqs.get(e.requestId);
  if (prev && e.redirectResponse) {
    prev.status = e.redirectResponse.status;
    prev.end = e.timestamp - t0;
    prev.bytes = e.redirectResponse.encodedDataLength ?? 0;
  }
  const r = { url: e.request.url, start: e.timestamp - t0, end: null, bytes: 0, status: null };
  // (an override's download counts as the file it stands in for)
  const n = overrideBase && e.request.url.startsWith(overrideBase) ? new URL(e.request.url).searchParams.get("n") : null;
  if (n !== null) r.overrideOf = overridden[Number(n)];
  reqs.set(e.requestId, r);
  log.push(r);
});
cdp.on("Network.responseReceived", (e) => {
  const r = reqs.get(e.requestId);
  if (r) r.status = e.response.status;
});
cdp.on("Network.loadingFinished", (e) => {
  const r = reqs.get(e.requestId);
  if (!r) return;
  r.end = e.timestamp - t0;
  r.bytes = e.encodedDataLength;
});
cdp.on("Network.loadingFailed", (e) => {
  const r = reqs.get(e.requestId);
  if (!r) return;
  r.end = e.timestamp - t0;
  r.failed = e.errorText;
});

const next = () => page.getByRole("button", { name: "Next line" }).first();
// (each poll gives up at once when the button isn't there, rather than after Playwright's 30 s)
const busy = async () => (await next().getAttribute("aria-busy", { timeout: 50 }).catch(() => "true")) !== "false";
const opening = async () => (await next().getAttribute("data-opening", { timeout: 50 }).catch(() => null)) === "true";
const sinceNav = async () => (await page.evaluate(() => performance.now())) / 1000;

// the renderer main thread's busy time (CDP Performance metrics: seconds of tasks, of which script, style and layout)
const mainThread = async () => {
  const m = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
  return { task: m.TaskDuration, script: m.ScriptDuration, style: m.RecalcStyleDuration, layout: m.LayoutDuration };
};
// CPU seconds of this browser's processes by type (ps: every thread, so image decoding and the network process's Brotli
// count too, which the main thread's metrics leave out; not slowed by the CPU throttling, which only stalls the page)
const cpuSeconds = () => {
  const procs = execFileSync("ps", ["-axo", "pid=,ppid=,time=,command="], { encoding: "utf8" }).split("\n")
    .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+([\d:.]+)\s+(.*)$/)).filter(Boolean)
    .map(([, pid, ppid, time, cmd]) => ({ pid: +pid, ppid: +ppid, s: time.split(":").reduce((a, x) => a * 60 + Number(x), 0), cmd }));
  const top = procs.find((p) => p.ppid === process.pid && p.cmd.includes("--remote-debugging-pipe"));
  if (!top) return null; // (Chrome not a child of this process: a wrapper given as --chrome)
  return [{ pid: top.pid, kind: "browser", s: top.s }, ...procs.filter((x) => x.ppid === top.pid).map((p) => {
    const type = p.cmd.match(/--type=([\w-]+)/)?.[1] ?? "other";
    return { pid: p.pid, s: p.s, kind: type === "utility" ? (p.cmd.match(/--utility-sub-type=([\w.]+)/)?.[1].split(".").pop() ?? "utility") : type };
  })];
};
// per process (by pid: one that exits meanwhile takes nothing away; one that starts counts from 0), summed by kind
const cpu0 = new Map((cpuSeconds() ?? []).map((p) => [p.pid, p.s]));
if (!cpu0.size) console.warn("Chrome's processes not found (ps): no CPU figures");
const cpuSince = () => {
  const out = {};
  for (const p of cpuSeconds() ?? []) out[p.kind] = +((out[p.kind] ?? 0) + p.s - (cpu0.get(p.pid) ?? 0)).toFixed(2);
  return out;
};
await page.goto(args.url, { waitUntil: "commit" });
// (from the navigation's commit, in the process the page landed in: one before it may have been another renderer's)
await cdp.send("Performance.enable", { timeDomain: "threadTicks" });
const main0 = await mainThread();
const since0 = (m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v - main0[k]]));
// --profile <file>: the page's JS CPU profile up to line 1's voice (chrome://inspect or speedscope opens it)
if (args.profile) {
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 1000 });
  await cdp.send("Profiler.start");
}
const ms = {};
const main = {};
for (let i = 0; i < 3600 && (await busy()); i++) await page.waitForTimeout(100);
ms.stageReady = ((await page.evaluate(() => window.__readyAt)) ?? (await page.evaluate(() => performance.now()))) / 1000;
// (sampled at the first poll that sees the stage ready, up to a few hundred ms after it at a slowed CPU: "by ready" includes that)
main.stageReady = since0(await mainThread());
const cpuReady = cpuSince();
const start = page.locator("#stageStart");
if (await start.waitFor({ timeout: 3000 }).then(() => true, () => false)) await start.click();
if (await opening()) {
  for (let i = 0; i < 6000 && (await opening()); i++) await page.waitForTimeout(100);
  ms.openingEnd = await sinceNav();
}
const voice = await page
  .waitForFunction(() => window.__voiceStarts[0]?.t, null, { polling: 50, timeout: 60000 })
  .then((h) => h.jsonValue(), () => null);
ms.voice = voice === null ? null : voice / 1000;
if (ms.voice === null) console.warn("line 1's voice didn't play within 60 s: the by-voice figures run to the timeout");
main.voice = since0(await mainThread());
const cpuVoice = cpuSince();
if (args.profile) writeFileSync(args.profile, JSON.stringify((await cdp.send("Profiler.stop")).profile));
// long tasks up to line 1's voice: how many, their time, and the blocking part (over 50 ms each, as Total Blocking Time)
const longTasks = (await page.evaluate(() => window.__longTasks)).filter(([t]) => t / 1000 <= (ms.voice ?? ms.stageReady));
main.longTasks = { count: longTasks.length, s: longTasks.reduce((a, [, d]) => a + d, 0) / 1000,
  blockingS: longTasks.reduce((a, [, d]) => a + Math.max(0, d - 50), 0) / 1000, longestS: Math.max(0, ...longTasks.map(([, d]) => d)) / 1000 };
// the requests started by then run to the end (their bytes count even when the gate gave up waiting for them)
const until = ms.voice ?? ms.stageReady;
for (let i = 0; log.some((r) => r.end === null && !r.url.startsWith("data:") && r.start <= until); i++) {
  if (i === 1800) {
    console.warn("requests still running after 180 s");
    break;
  }
  await page.waitForTimeout(100);
}
const astcGpu = await page.evaluate(() =>
  Boolean(document.createElement("canvas").getContext("webgl2")?.getExtension("WEBGL_compressed_texture_astc"))
);
await browser.close();

const run = {
  url: args.url,
  net: args.net ?? "4g",
  cpu,
  astcGpu,
  ...(overrides.length && { overrides: overrides.map((o) => `${o.substr}=${o.file}`), overrideEncoding: encoding }),
  milestones: ms,
  mainThread: main,
  cpuSeconds: { stageReady: cpuReady, voice: cpuVoice },
  requests: log,
};
writeFileSync(args.out ?? "story_load.json", JSON.stringify(run, null, 1));
const [ready, byVoice] = totals(run);
console.log(
  `${args.url}: stage ready ${ms.stageReady.toFixed(1)} s (${(ready / 1e6).toFixed(2)} MB), voice ${ms.voice?.toFixed(1) ?? "-"} s ` +
    `(${(byVoice / 1e6).toFixed(2)} MB), ASTC GPU ${astcGpu}; main thread busy ${main.voice.task.toFixed(1)} s (script ` +
    `${main.voice.script.toFixed(1)}), ${main.longTasks.count} long tasks, blocking ${main.longTasks.blockingS.toFixed(1)} s, ` +
    `longest ${(main.longTasks.longestS * 1000).toFixed(0)} ms`
);

/** What a request is, by its path (signed GCS URLs name the signer in their query, so the query is dropped). */
function kind(url) {
  const path = url.split("?")[0];
  const kinds = [
    ["signer redirects", /asset-signer/],
    ["costume", /\/3d\/costume\/.*\.glb$/],
    ["costume json (materials, cloth)", /\/3d\/costume\/.*_materials\.json$|\/live\/cloth\//],
    ["motion", /\/3d\/motions\//],
    ["expressions", /\/3d\/emotions\//],
    ["props and sets", /\/3d\/ppadv\//],
    ["tears", /\/3d\/tears\//],
    ["background, stills", /\/story\/(backgrounds|stills|scene)\//],
    ["voice", /\/story\/voice\//],
    ["BGM", /\/bgm\//],
    ["SE", /\/sound\/effects\//],
    ["reverbs", /\/story\/reverb\//],
    ["scenario", /\/data\/scenarios\//],
    ["catalog, index", /\/data\//],
    ["icons", /\/assets\/charaicon\/|\/activity_record\/|favicon|apple-touch/],
    ["fonts", /fonts\.(googleapis|gstatic)\.com|\.woff2$/],
    ["JS, CSS, HTML", /\.(js|css)$|\/$/],
  ];
  return kinds.find(([, re]) => re.test(path))?.[0] ?? "other";
}

/** Per kind, [bytes, requests] before the stage is ready and before the voice (see the header). */
function byKind(run) {
  const { stageReady: ready, voice } = run.milestones;
  const out = { ready: {}, voice: {} };
  for (const r of run.requests) {
    if (r.url.startsWith("blob:") || r.url.startsWith("data:")) continue;
    const add = (g) => {
      const e = (g[kind(r.overrideOf ?? r.url)] ??= [0, 0]);
      e[0] += r.bytes || 0;
      e[1] += 1;
    };
    if (r.start < ready - 0.15 || (r.end !== null && r.end <= ready)) add(out.ready);
    if (r.start <= (voice ?? ready)) add(out.voice);
  }
  return out;
}

function totals(run) {
  const g = byKind(run);
  const sum = (o) => Object.values(o).reduce((s, [b]) => s + b, 0);
  return [sum(g.ready), sum(g.voice)];
}

function table(files) {
  const runs = files.map((f) => ({ name: f.split("/").pop().replace(/\.json$/, ""), run: JSON.parse(readFileSync(f, "utf8")) }));
  for (const r of runs) r.g = byKind(r.run);
  const mb = (b) => (b / 1e6).toFixed(2);
  const kinds = [...new Set(runs.flatMap((r) => Object.keys(r.g.voice)))].sort(
    (a, b) => Math.max(...runs.map((r) => r.g.voice[b]?.[0] ?? 0)) - Math.max(...runs.map((r) => r.g.voice[a]?.[0] ?? 0))
  );
  const rows = [`| Kind | ${runs.map((r) => r.name).join(" | ")} |`, `|${" --- |".repeat(runs.length + 1)}`];
  for (const k of kinds) {
    const cells = runs.map(({ g }) => {
      const [a, n] = g.ready[k] ?? [0, 0];
      const [b, m] = g.voice[k] ?? [0, 0];
      return `${mb(a)} (${n})${b !== a ? ` → ${mb(b)} (${m})` : ""}`;
    });
    rows.push(`| ${k} | ${cells.join(" | ")} |`);
  }
  rows.push(`| **total MB** | ${runs.map(({ run }) => totals(run).map((t) => `**${mb(t)}**`).join(" → ")).join(" | ")} |`);
  const time = ({ milestones: m }) => `${m.stageReady.toFixed(1)} s` + (m.voice ? ` → ${m.voice.toFixed(1)} s` : "");
  rows.push(`| time (ready → voice) | ${runs.map(({ run }) => time(run)).join(" | ")} |`);
  console.log(rows.join("\n"));
}

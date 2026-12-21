#!/usr/bin/env node
// Checks src/assetCache.ts's budgets and its fallbacks in a real Chrome (#165):
//   chunks   past the chunks' budget (150 MB by their recorded sizes), the least recently used chunks go, to 120 MB;
//            also without navigator.storage.estimate (Safari before 17)
//   quota    past half the origin's quota (60 MB), the least recently used copies go, to a fifth under
//   full     a live loads with a 15 MB quota: copies stop when the storage is full, the live still loads
// The quotas are the page's: navigator.storage.estimate reports them and Cache.put refuses with QuotaExceededError past
// them (Chrome 150 ignores DevTools' Storage.overrideQuotaForOrigin: the quota stayed 10 GB, 2026-12-20).
//   nocache  a live loads without the Cache API (`caches` undefined) and with caches.open refusing (Firefox's private
//            windows), from the network
//   node scripts/asset_cache_check.mjs --site https://127.0.0.1:5293 --base https://127.0.0.1:5293/a [--live fes-20251031]
// `--site` is a production build whose VITE_ASSET_BASE_URL is `--base`, served with its signer stand-in by
// scripts/slow_network_serve.mjs. Exits 1 if a check fails.
import { holdHeavyLock } from "./heavy_lock.mjs";

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, "")] = argv[i + 1];
if (!args.site || !args.base) {
  console.error("usage: asset_cache_check.mjs --site <origin> --base <VITE_ASSET_BASE_URL> [--live id]");
  process.exit(1);
}
const site = args.site.replace(/\/$/, "");
const base = args.base.replace(/\/$/, "");
const live = args.live ?? "fes-20251031";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PRUNE_WAIT_MS = 36_000; // assetCache.ts PRUNE_DELAY_MS, and the tidying itself

await holdHeavyLock("asset_cache_check.mjs");
const { chromium } = await import("playwright");
const browser = await chromium.launch({
  executablePath: args.chrome ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: ["--headless=new", "--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio", "--ignore-certificate-errors"],
});
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};

/** A fresh phone-sized context and page; `init` runs before the page's scripts. */
async function open(init) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await context.addInitScript(() => localStorage.setItem("live-viewer:data-saver", "0"));
  if (Array.isArray(init)) await context.addInitScript(...init);
  else if (init) await context.addInitScript(init);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return { context, page, errors };
}

/** An init script: the origin's quota is `quota` bytes (estimate says so; a put past it is refused, as a full store's). */
const quotaOf = (quota) => [
  (quota) => {
    const estimate = StorageManager.prototype.estimate;
    StorageManager.prototype.estimate = async function () {
      return { ...(await estimate.call(this)), quota };
    };
    const put = Cache.prototype.put;
    window.__puts = { tried: 0, refused: 0 };
    Cache.prototype.put = async function (req, res) {
      window.__puts.tried++;
      if (((await estimate.call(navigator.storage)).usage ?? 0) > quota) {
        window.__puts.refused++;
        await res.body?.cancel();
        throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      }
      return put.call(this, req, res);
    };
  },
  quota,
];

/** Seed copies in the page's origin: `n` entries under `dir` of `bytes` random bytes each, last used in order (oldest first). */
const seed = (page, o) =>
  page.evaluate(async ({ base, dir, n, bytes, size }) => {
    const cache = await caches.open("hasu-assets-v1");
    const lastUsed = JSON.parse(localStorage.getItem("hasu-assets-v1.lastUsed") ?? "{}");
    const sizes = JSON.parse(localStorage.getItem("hasu-assets-v1.size") ?? "{}");
    for (let i = 0; i < n; i++) {
      const body = new Uint8Array(bytes);
      for (let o = 0; o < bytes; o += 65536) crypto.getRandomValues(body.subarray(o, Math.min(bytes, o + 65536)));
      const k = `${dir}/f_${String(i).padStart(4, "0")}.bin?v=check`;
      await cache.put(`${base}/${k}`, new Response(body, { headers: { "x-hasu-stored-at": String(1000 + i) } }));
      lastUsed[k] = 1000 + i;
      if (size) sizes[k] = size;
    }
    localStorage.setItem("hasu-assets-v1.lastUsed", JSON.stringify(lastUsed));
    localStorage.setItem("hasu-assets-v1.size", JSON.stringify(sizes));
  }, { base, ...o });

/** The copies left under `dir` (their indices), and the origin's usage. */
const left = (page, dir) =>
  page.evaluate(async ({ base, dir }) => {
    const keys = await (await caches.open("hasu-assets-v1")).keys();
    const idx = keys.map((r) => r.url.slice(base.length + 1)).filter((k) => k.startsWith(`${dir}/`)).map((k) => Number(/f_(\d+)/.exec(k)[1]));
    return { idx: idx.sort((a, b) => a - b), usage: (await navigator.storage.estimate()).usage };
  }, { base, dir });

/** Make the page open the cache (any kept file), which tidies PRUNE_DELAY_MS later. */
const touchCache = (page) => page.evaluate(() => fetch("/assets/live/fes-20251031/index.json").then((r) => r.ok));

try {
  {
    // chunks: 200 chunk copies recorded at 1 MB each (bodies are small; the budget goes by the recorded sizes)
    const { context, page } = await open();
    await page.goto(`${site}/live.html`);
    const dir = "live/check/motion";
    await seed(page, { dir, n: 200, bytes: 1024, size: 1e6 });
    await page.reload();
    await touchCache(page);
    await sleep(PRUNE_WAIT_MS);
    const { idx } = await left(page, dir);
    check(idx.length === 120 && idx[0] === 80 && idx.at(-1) === 199, `chunks: 200 MB of chunks -> the newest 120 left (left ${idx.length}, from ${idx[0]})`);
    await context.close();
  }
  {
    // no storage estimate (Safari before 17): the chunks' budget still holds, by their recorded sizes
    const { context, page } = await open(() => { delete StorageManager.prototype.estimate; });
    await page.goto(`${site}/live.html`);
    const dir = "live/check/sub";
    await seed(page, { dir, n: 200, bytes: 1024, size: 1e6 });
    await page.reload();
    await touchCache(page);
    await sleep(PRUNE_WAIT_MS);
    const { idx } = await page.evaluate(async ({ base, dir }) => {
      const keys = await (await caches.open("hasu-assets-v1")).keys();
      return { idx: keys.map((r) => r.url.slice(base.length + 1)).filter((k) => k.startsWith(`${dir}/`)) };
    }, { base, dir });
    check(idx.length === 120, `no estimate: 200 MB of chunks -> 120 left (left ${idx.length})`);
    await context.close();
  }
  {
    // quota: 6 files of 8 MB (random: they don't compress) under a 60 MB quota, so past half of it
    const { context, page } = await open(quotaOf(60e6));
    await page.goto(`${site}/live.html`);
    const dir = "3d/costume/check";
    await seed(page, { dir, n: 6, bytes: 8e6 });
    await page.reload();
    await touchCache(page);
    await sleep(PRUNE_WAIT_MS);
    const { idx, usage } = await left(page, dir);
    check(usage <= 24e6 && idx.length >= 1 && idx.length < 6 && idx.at(-1) === 5 && idx.every((v, i, a) => i === 0 || v === a[i - 1] + 1),
      `quota: 48 MB under a 60 MB quota -> ${(usage / 1e6).toFixed(1)} MB, the newest ${idx.length} left (${idx.join(",")})`);
    await context.close();
  }
  {
    // full: a 15 MB quota while the live loads (its first load stores ~15 MB at 900 s without the venue)
    const { context, page, errors } = await open(quotaOf(15e6));
    const ok = await loads(page, `${site}/live.html?live=${live}&t=900`);
    await sleep(5000);
    const puts = await page.evaluate(() => window.__puts);
    const { usage } = await left(page, "x");
    check(ok && !errors.length && puts.refused > 0 && usage <= 15e6 + 8e6,
      `full: 15 MB quota -> the live loads (${ok}), ${(usage / 1e6).toFixed(1)} MB stored, ${puts.tried} copies tried, ${puts.refused} refused, ${errors.length} page errors ${errors.slice(0, 2).join(" | ")}`);
    await context.close();
  }
  for (const [name, init] of [
    ["no caches", () => Object.defineProperty(window, "caches", { value: undefined, configurable: true })],
    ["caches.open refuses", () => { CacheStorage.prototype.open = () => Promise.reject(new DOMException("The operation is insecure.", "SecurityError")); }],
  ]) {
    const { context, page, errors } = await open(init);
    const ok = await loads(page, `${site}/live.html?live=${live}&t=900`);
    check(ok && !errors.length, `nocache (${name}): the live loads (${ok}), ${errors.length} page errors ${errors.slice(0, 2).join(" | ")}`);
    await context.close();
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);

/** Open a live and wait for every member on stage to have her model (live_load.mjs's "models"). */
async function loads(page, url) {
  await page.goto(url, { waitUntil: "commit" });
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const ok = await page.evaluate(() => {
      const s = window.__liveStage;
      return !!s && s.uploadBudgetMs !== Infinity && s.store?.isReady(s.time) && !s.pendingStageModels(s.time).length;
    }).catch(() => false);
    if (ok) return true;
    await sleep(500);
  }
  return false;
}

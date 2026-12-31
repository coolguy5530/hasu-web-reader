// Headless smoke test for CI: one story line and one live render with real assets, and the calendar page on a phone.
// Usage: node scripts/smoke.mjs [baseUrl]   (a `vite preview` or dev server; default http://localhost:4173)
// CI uses Playwright's own Chromium. Locally, where it isn't downloaded, `SMOKE_CHROME=1` runs the installed Google Chrome
// (or `SMOKE_CHROME=<path to a Chrome binary>`), through HTTPS_PROXY when it's set (the Claude session's proxy).
// Passes when each page shows its content, every .glb it asked for loaded, the canvas itself (overlays
// hidden) has an image rather than one flat colour, and the page logged no errors or failed loads.
import { chromium } from "playwright";
import { holdHeavyLock } from "./heavy_lock.mjs";

const base = (process.argv[2] ?? "http://localhost:4173").replace(/\/$/, "");
const TIMEOUT = 120_000;
/** For every .glb to arrive: the live page loads 56 (22 costumes; 75–95 s cold on CI). */
const SETTLE = 180_000;

const checks = [
  {
    name: "story 103-ep1-part1 line 12",
    url: `${base}/?story=103-ep1-part1&line=12`,
    ready: (page) => page.getByText(/^12 \/ \d+$/).first().waitFor({ timeout: TIMEOUT }),
    // the fade layer covers the stage (inside its border), not the page: it covered the whole window until 2026-12-16
    verify: (page) =>
      page.evaluate(() => {
        const stage = document.querySelector(".cleista-stage");
        const fade = document.querySelector(".story-fade");
        if (!stage || !fade) return `no ${stage ? ".story-fade" : ".cleista-stage"} on the page`;
        const s = stage.getBoundingClientRect();
        const f = fade.getBoundingClientRect();
        const want = [s.x + stage.clientLeft, s.y + stage.clientTop, stage.clientWidth, stage.clientHeight];
        const got = [f.x, f.y, f.width, f.height];
        return want.every((v, i) => Math.abs(v - got[i]) <= 1)
          ? null
          : `fade layer at ${got.map(Math.round)} instead of the stage's ${want.map(Math.round)}`;
      }),
  },
  {
    name: "live fes-20260330 at 21:11",
    url: `${base}/live.html?live=fes-20260330&t=1271`,
    // every costume the live wears loaded or failed, not just the ones on stage (LiveViewer's modelsLoading):
    // LiveStage.preload fetches the rest two at a time, with seconds between one .glb and the next while a
    // costume is set up, so a quiet network isn't a loaded page (CI settled with 3 of 22 costumes and failed on
    // one requested 14 s later, #157)
    ready: (page) =>
      page.waitForFunction(
        () => {
          const m = window.__liveStage?.loadedModels();
          return !!m && m.total > 0 && m.loaded + m.missing === m.total;
        },
        null,
        { timeout: SETTLE, polling: 500 },
      ),
    verify: (page) =>
      page.evaluate(() => window.__liveStage.loadedModels()).then((m) => (m.missing ? `${m.missing} of ${m.total} costumes didn't load` : null)),
    detail: (page) => page.evaluate(() => window.__liveStage.loadedModels()).then((m) => `${m.loaded}/${m.total} costumes`),
  },
];

/** What the app logs when a model, motion or prop doesn't load or a shader doesn't compile. */
const isAppFailure = (type, text) =>
  (type === "error" && !text.startsWith("Failed to load resource")) || // resources: checked through the .glb statuses
  (type === "warning" && /^\[(StageCanvas|live)\]/.test(text) && !text.includes("using the plain GLB"));

/** Standard deviation of the luminance of a screenshot, measured in the page (no image library). */
async function imageSpread(page, png) {
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = 160;
    c.height = Math.max(1, Math.round((160 * img.height) / img.width));
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const ys = [];
    for (let i = 0; i < d.length; i += 4) ys.push(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    const mean = ys.reduce((a, y) => a + y, 0) / ys.length;
    return Math.sqrt(ys.reduce((a, y) => a + (y - mean) ** 2, 0) / ys.length);
  }, png.toString("base64"));
}

async function run(browser, check) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  if (check.init) await page.addInitScript(check.init);
  const problems = [];
  /** Every .glb by full URL: "pending", its HTTP status, or why it failed (a failure is never overwritten). */
  const glbs = new Map();
  /** When each .glb was first requested, to tell one that hung from one the page asked for just now. */
  const requestedAt = new Map();
  /** The .glb that didn't load, by file name (no signature); a pending one with how long it's been waiting. */
  const glbProblem = () => {
    // (a costume without a lo GLB answers 404 and the viewers load its whole _astc.glb: deferredMip0.ts; a story prop
    // without an ASTC version, the sets with the venues' lightbake shaders, falls back to its plain GLB: export_astc.py)
    const optional = (u) => /_astc_lo(256)?\.glb(\?|$)/.test(u) || /\/3d\/ppadv\/[^?]*_astc\.glb(\?|$)/.test(u);
    const bad = [...glbs].filter(([u, s]) => s !== 200 && s !== 302 && !(s === 404 && optional(u)) && !(s === "pending" && isUpgrade(u)));
    const why = (u, s) => (s === "pending" ? `pending ${((Date.now() - requestedAt.get(u)) / 1000).toFixed(1)} s` : s);
    return bad.length ? `.glb not loaded: ${bad.map(([u, s]) => `${u.split("/").pop().split("?")[0]} (${why(u, s)})`).join(", ")}` : null;
  };
  const isGlb = (u) => /\.glb(\?|$)/.test(u);
  /**
   * A costume's or prop's top texture levels (deferredMip0.ts): an upgrade after the first frame, one texture an animation
   * frame, that goes on as long as the page is open (22 costumes' are ~220 MB on fes-20260330). One still downloading
   * isn't a failure; one that failed is. (How many start before the check follows the frame rate: with the cloth on WASM,
   * CI's SwiftShader got through all 22 and failed on one still queued, 2026-12-29.)
   */
  const isUpgrade = (u) => /_astc_mip0\.glb(\?|$)/.test(u);
  page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
  page.on("console", (m) => isAppFailure(m.type(), m.text()) && problems.push(`console ${m.type()}: ${m.text().slice(0, 300)}`));
  page.on("request", (r) => {
    if (!isGlb(r.url()) || glbs.has(r.url())) return;
    glbs.set(r.url(), "pending");
    requestedAt.set(r.url(), Date.now());
  });
  page.on("response", (r) => {
    if (!isGlb(r.url())) return;
    const prev = glbs.get(r.url());
    if (prev === "pending" || prev === undefined || prev === 200 || prev === 302) glbs.set(r.url(), r.status());
  });
  page.on("requestfailed", (r) => isGlb(r.url()) && glbs.set(r.url(), r.failure()?.errorText ?? "failed"));
  let timedOut = false;
  try {
    await page.goto(check.url, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    await check.ready(page);
    // settled: some model loaded and none still downloading, for 2 s in a row
    const deadline = Date.now() + SETTLE;
    let quietSince = 0;
    while (Date.now() < deadline) {
      const pending = [...glbs].filter(([u, s]) => s === "pending" && !isUpgrade(u)).length;
      const quiet = glbs.size > 0 && pending === 0;
      quietSince = quiet ? quietSince || Date.now() : 0;
      if (quietSince && Date.now() - quietSince > 2000) break;
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(1000);
    const checkProblem = await check.verify?.(page);
    if (checkProblem) problems.push(checkProblem);
    // the canvas alone: subtitles, pills and panels drawn over it mustn't count as a picture
    await page.addStyleTag({ content: "* { visibility: hidden !important } canvas { visibility: visible !important }" });
    // the biggest canvas is the stage; a clip, not locator.screenshot, which waits for the element to sit still
    const clip = await page.evaluate(() => {
      const r = [...document.querySelectorAll("canvas")].map((c) => c.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0];
      return r && { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    if (!clip?.width) throw new Error("no canvas on the page");
    const spread = await imageSpread(page, await page.screenshot({ clip, timeout: TIMEOUT }));
    if (glbs.size === 0) problems.push("no .glb was requested");
    const glb = glbProblem();
    if (glb) problems.push(glb);
    if (!(spread >= 8)) problems.push(`canvas looks blank (luminance spread ${spread.toFixed(1)})`);
    const detail = [`${glbs.size} .glb`, await check.detail?.(page), `spread ${spread.toFixed(1)}`].filter(Boolean).join(", ");
    return { problems, timedOut, detail };
  } catch (e) {
    timedOut = true;
    problems.unshift(String(e).split("\n")[0]);
    const glb = glbProblem(); // which model it was waiting for
    if (glb) problems.push(glb);
    return { problems, timedOut, detail: "" };
  } finally {
    await page.close();
  }
}

const chrome = process.env.SMOKE_CHROME;
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
await holdHeavyLock("smoke.mjs"); // its turn on the Mac (heavy_lock.mjs)
const browser = await chromium.launch({
  // (CI: SMOKE_CHROME unset, Playwright's Chromium and no proxy)
  ...(chrome ? (/^(1|true|yes)$/i.test(chrome) ? { channel: "chrome" } : { executablePath: chrome }) : {}),
  ...(chrome && proxy ? { proxy: { server: proxy, bypass: process.env.NO_PROXY || process.env.no_proxy } } : {}),
  // CI has no GPU (SwiftShader draws WebGL on the CPU); the Mac's installed Chrome uses Metal, as the other scripts do,
  // rather than burning CPU on every pre-PR run
  args: chrome ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"]
    : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
let failed = 0;
for (const check of checks) {
  let result = await run(browser, check);
  // the asset server is a network away: a timeout or a model that didn't arrive gets one more try
  // (shown, not hidden); app errors don't
  const network = result.timedOut || result.problems.every((p) => p.startsWith(".glb not loaded"));
  if (result.problems.length && network) {
    console.log(`retry ${check.name}\n  ${result.problems.join("\n  ")}`);
    result = await run(browser, check);
  }
  if (result.problems.length) {
    failed++;
    console.log(`FAIL ${check.name}\n  ${result.problems.join("\n  ")}`);
  } else {
    console.log(`ok   ${check.name} (${result.detail})`);
  }
}
// The calendar (no canvas): a phone's December 2025, Japan days in a browser on Los Angeles time, nothing off the edge.
// Beta only (vite.config.ts builds calendar.html with VITE_BETA=1): a build without it skips the check.
const calendarBuilt = await fetch(`${base}/calendar.html`)
  .then(async (r) => r.ok && /<title>Calendar/.test(await r.text()))
  .catch(() => false);
if (!calendarBuilt) console.log("skip calendar (not in this build: beta only)");
else {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "America/Los_Angeles" });
  const problems = [];
  page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && problems.push(`console: ${m.text().slice(0, 300)}`));
  try {
    await page.goto(`${base}/calendar.html?d=2025-12`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    await page.locator("[role=grid] button[data-day]").first().waitFor({ timeout: TIMEOUT });
    const r = await page.evaluate(() => ({
      days: document.querySelectorAll("[role=grid] button[data-day]").length,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      // Izumi's birthday banner opens 2025-11-30 15:00 UTC, 1 December in Japan
      first: document.getElementById(`day-${Date.UTC(2025, 11, 1) / 86400000}`)?.querySelector('a[href*="gacha.html?g=1050323"]') != null,
    }));
    if (r.days !== 31) problems.push(`${r.days} days in December`);
    if (r.overflow > 0) problems.push(`${r.overflow} px wider than the screen`);
    if (!r.first) problems.push("Izumi's birthday banner isn't on 1 December");
  } catch (e) {
    problems.push(String(e).split("\n")[0]);
  }
  await page.close();
  if (problems.length) {
    failed++;
    console.log(`FAIL calendar\n  ${problems.join("\n  ")}`);
  } else console.log("ok   calendar December 2025 (360 px, Los Angeles time)");
}

// The control: the same story page with every WebGL draw call turned off in this browser (the app is
// untouched), which must come out blank; if it doesn't, the blank-canvas check above proves nothing.
const control = await run(browser, {
  ...checks[0],
  init: () => {
    for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
      for (const m of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "drawRangeElements"]) {
        if (m in C.prototype) C.prototype[m] = () => {};
      }
    }
  },
});
if (control.problems.some((p) => p.startsWith("canvas looks blank"))) {
  console.log("ok   control: nothing drawn is caught as a blank canvas");
} else {
  failed++;
  console.log(`FAIL control: a page with no draw calls wasn't caught (${control.detail || control.problems.join("; ")})`);
}
await browser.close();
process.exit(failed ? 1 : 0);

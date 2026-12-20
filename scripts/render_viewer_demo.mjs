#!/usr/bin/env node
// The front page's 3D Viewer demo (docs/ui.md, "Tabs"): a screen recording of the character viewer's real UI, a
// fake cursor and tap rings showing each step, and the scene's link sampled against the video's clock, so a tap on
// the demo opens the scene on screen at that moment.
//   node scripts/render_viewer_demo.mjs [--site http://127.0.0.1:5399/] [--out dir] [--json file] [--work dir] [--crf 30]
// --site: a beta build of this branch (VITE_BETA=1: the page hook window.__characterLink is beta-only), best a dev
// server whose VITE_ASSET_BASE_URL is a local asset server over the main checkout's public/assets that lets the
// browser cache (the take's warm-up pass then loads every file once; through the session's proxy assets stall).
// Writes <out>/viewer-demo.mp4 and .webp (default: the main checkout's public/assets/live/clips/, the bucket's
// layout) and <json> (default public/data/home_viewer_demo.json), and keeps the take's frames in <work>.
//
// Headless system Chrome on the GPU (ANGLE/Metal) through Playwright at 1280x720, recorded with CDP
// Page.startScreencast (each frame acked before it's kept, in memory: writing JPEGs before the ack made Chrome wait,
// and the take hitched). The storyboard runs twice in one page profile: a warm-up pass (costumes, motions, pictures
// into the cache, shaders compiled), then a reload and the take.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { holdHeavyLock } from "./heavy_lock.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  if (!argv[i].startsWith("--") || argv[i + 1] === undefined) {
    console.error(`bad argument ${argv[i]}`);
    process.exit(1);
  }
  args[argv[i].slice(2)] = argv[i + 1];
}
const site = (args.site ?? "http://127.0.0.1:5399/").replace(/\/?$/, "/");
const out = resolve(args.out ?? join(process.env.HOME, "github/hasu-web-reader/public/assets/live/clips"));
const jsonPath = resolve(args.json ?? join(here, "../public/data/home_viewer_demo.json"));
const work = resolve(args.work ?? join(process.env.HOME, "github/hasu-web-reader/.inspect-tmp/home-viewer-demo/take"));
const crf = String(args.crf ?? 30);
const NAME = "viewer-demo";
/** The bucket path the files go to (live/clips/, beside the Lives montage's). */
const BUCKET_DIR = "live/clips";
const W = 1280, H = 720; // recorded
const CW = 960, CH = 540; // encoded, as the Lives clips
const FPS = 30;
const SAMPLE_MS = 200; // the link, five times a second
/** How far the cursor drags Kaho (CSS px): she lands about 1.15 m to the left (the take logs where). */
const DRAG_PX = Number(args.drag ?? 300);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The opening scene: Kaho (d) on her own in her own pose, with a view set by hand (not a shot, which would re-frame
 * on whoever is chosen and jump each time a member is added): world x 0.25 m in the middle of the picture, so the
 * three members end up on the left, clear of the panels on the right.
 */
const START = "characters.html?who=d&cam=0.25,0.82,0,0.25,0.92,4.7,31";

// ---- the page: cursor overlay, taps, drags

/** An arrow that follows the mouse and a ring on each press, drawn in the page so the screencast has them. */
function cursorOverlay() {
  const install = () => {
    if (document.getElementById("__demo_cursor")) return;
    const style = document.createElement("style");
    style.textContent = `
      #__demo_cursor{position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;
        transform:translate(-100px,-100px);filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))}
      .__demo_ring{position:fixed;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;
        border:3px solid rgba(255,214,64,.95);background:rgba(255,214,64,.30);z-index:2147483646;pointer-events:none;
        animation:__demo_ring .5s ease-out forwards}
      @keyframes __demo_ring{from{transform:scale(.4);opacity:1}to{transform:scale(1.25);opacity:0}}
      #beta-feedback{display:none!important}`;
    document.documentElement.appendChild(style);
    const c = document.createElement("div");
    c.id = "__demo_cursor";
    c.innerHTML = `<svg width="26" height="26" viewBox="0 0 22 22"><path d="M2 1 L2 18 L6.5 14 L9.5 21 L12.5 19.6 L9.6 13 L15.5 13 Z"
      fill="#fff" stroke="#000" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
    document.documentElement.appendChild(c);
    const move = (e) => { c.style.transform = `translate(${e.clientX - 2}px,${e.clientY - 1}px)`; };
    addEventListener("pointermove", move, true);
    addEventListener("pointerdown", (e) => {
      move(e);
      const r = document.createElement("div");
      r.className = "__demo_ring";
      r.style.left = `${e.clientX}px`;
      r.style.top = `${e.clientY}px`;
      document.documentElement.appendChild(r);
      setTimeout(() => r.remove(), 600);
    }, true);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", install);
  else install();
}

let mouse = { x: 1100, y: 640 };
const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);

/** The cursor glides to `to` over `ms`, time-based (the steps' cost doesn't stretch it). */
async function glide(page, to, ms = 550) {
  const from = { ...mouse };
  const t0 = Date.now();
  for (;;) {
    const k = Math.min(1, (Date.now() - t0) / ms);
    const e = ease(k);
    mouse = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e };
    await page.mouse.move(mouse.x, mouse.y);
    if (k >= 1) return;
    await sleep(12);
  }
}

async function centre(locator) {
  await locator.scrollIntoViewIfNeeded();
  const b = await locator.boundingBox();
  if (!b) throw new Error(`not on screen: ${locator}`);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Glide to an element and tap it. */
async function tap(page, locator, { ms = 550, hold = 250 } = {}) {
  await glide(page, await centre(locator), ms);
  await sleep(hold);
  await page.mouse.down();
  await sleep(90);
  await page.mouse.up();
}

/** A drag along f(k), k 0..1 over `ms` (eased), from wherever f(0) is. */
async function drag(page, f, ms, button = "left") {
  await glide(page, f(0), 450);
  await sleep(200);
  await page.mouse.down({ button });
  const t0 = Date.now();
  for (;;) {
    const k = Math.min(1, (Date.now() - t0) / ms);
    mouse = f(ease(k));
    await page.mouse.move(mouse.x, mouse.y);
    if (k >= 1) break;
    await sleep(12);
  }
  await sleep(120);
  await page.mouse.up({ button });
}

/** Scroll an element's box by wheel steps with the cursor over it (`dy` CSS px, in about `ms`). */
async function wheel(page, at, dy, ms = 700) {
  await glide(page, at, 400);
  const steps = Math.max(1, Math.round(ms / 25));
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, dy / steps);
    await sleep(25);
  }
}

/** Until `members` are on the stage and every one has her costume and motion on (each actor's status; `actors` is private in TS). */
async function settled(page, members = 1, timeout = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const ok = await page.evaluate((n) => {
      const s = window.__characterStage;
      return !!s && s.actors?.length >= n && s.actors.every((a) => a.status === "ready" && a.current);
    }, members);
    if (ok) return;
    await sleep(250);
  }
  throw new Error("the stage didn't settle");
}

const rail = (page, label) => page.locator("nav[aria-label=Sections]:visible button", { hasText: label });
const panel = (page) => page.locator("section[aria-label]").filter({ has: page.locator("h2") }).last();

/** Pick a story motion: open Motion, search, tap the row whose name is `name`. */
async function pickMotion(page, search, name) {
  await tap(page, rail(page, "Motion"), { ms: 450 });
  await sleep(550);
  await tap(page, page.getByLabel("Search motions"), { ms: 400, hold: 150 });
  await sleep(100);
  await page.keyboard.type(search, { delay: 120 });
  await sleep(550);
  await tap(page, panel(page).locator("button", { hasText: name }).first());
}

/** Add a member from the Member window: "Add member +", then her card (scrolled to when it's below). */
async function addMember(page, cardName) {
  await tap(page, page.getByRole("button", { name: "Add a member" }));
  await sleep(650);
  const card = panel(page).getByRole("button", { name: new RegExp(cardName) });
  const box = await card.boundingBox();
  const p = await panel(page).boundingBox();
  // the window keeps its scroll from before: wheel her card into the middle when it's not all in view (up or down)
  if (box && p && (box.y < p.y + 50 || box.y + box.height > p.y + p.height - 10)) {
    await wheel(page, { x: p.x + p.width / 2, y: p.y + p.height * 0.6 }, box.y + box.height / 2 - (p.y + p.height * 0.55), 600);
    await sleep(250);
  }
  await tap(page, card);
}

/** After a tap that adds a member: her costume loading, cut from the video but for its first 0.12 s. */
async function loadingCut(page, cut, members) {
  const from = Date.now() / 1000 + 0.12; // the tap's ring, then her
  await settled(page, members);
  await sleep(250); // her first frames drawn
  cut(from, Date.now() / 1000);
}

/**
 * The storyboard. `mark(label)` notes where a step starts (the front page's captions); `cut(from, to)` a stretch of
 * wall-clock time (s) left out of the video: while an added member's costume loads, the stage holds still for 2–4 s
 * (even after the warm-up: the parse and upload are per page) with a Loading pill, so the video jumps from the tap to
 * her on the stage. About 40 s:
 * Kaho alone -> Move, drag her left -> Motion: 大きく手を振る -> View: the cherry-blossom background (story_bg_image_002)
 * -> add Sayaka, Motion: 腕を伸ばしてピースサイン -> add Rurino, Motion: 喜ぶ（全身） -> close, turn the camera.
 */
async function storyboard(page, mark, cut) {
  await page.mouse.move(mouse.x, mouse.y);
  await sleep(1400);

  mark("Move her");
  await tap(page, page.getByRole("button", { name: "Move her" }));
  await sleep(700);
  // by her skirt, to about 1.15 m to her right (the screen's left)
  const kaho = await page.evaluate(() => {
    const s = window.__characterStage;
    const v = s.camera.position.clone().set(s.place.x, 0.45, s.place.z).project(s.camera);
    return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight };
  });
  await drag(page, (k) => ({ x: kaho.x - DRAG_PX * k, y: kaho.y }), 1500);
  console.log("  moved to", await page.evaluate(() => JSON.stringify(window.__characterStage.place)));
  await sleep(300);
  await tap(page, page.getByRole("button", { name: "Move her" }), { ms: 450 });
  await sleep(300);

  mark("Pick a motion");
  await pickMotion(page, "手を振", "大きく手を振る");
  await sleep(1700);

  mark("Change the background");
  await tap(page, rail(page, "View"));
  await sleep(700);
  const p = await panel(page).boundingBox();
  const bg = panel(page).getByRole("button", { name: "Background 002" });
  const b = await bg.boundingBox();
  await wheel(page, { x: p.x + p.width / 2, y: p.y + p.height * 0.6 }, b.y - (p.y + p.height * 0.45), 900);
  await sleep(250);
  await tap(page, bg);
  await sleep(1500);

  mark("Add members");
  await addMember(page, "さやか");
  await loadingCut(page, cut, 2);
  await sleep(500);
  await pickMotion(page, "ピース", "腕を伸ばしてピースサイン");
  await sleep(1300);
  await addMember(page, "瑠璃乃");
  await loadingCut(page, cut, 3);
  await sleep(500);
  await pickMotion(page, "喜ぶ", "喜ぶ（全身）");
  await sleep(1400);

  mark("Turn the camera");
  await tap(page, panel(page).getByRole("button", { name: "Close" }));
  await sleep(600);
  // a slow turn round them from an empty part of the stage, about 40° (OrbitControls: a canvas height of drag is a whole turn)
  await drag(page, (k) => ({ x: 980 - 80 * k, y: 470 - 6 * k }), 2600);
  await sleep(2000);
}

// ---- the take

async function main() {
  await holdHeavyLock("render_viewer_demo.mjs");
  const profile = mkdtempSync(join(tmpdir(), "viewer-demo-"));
  process.on("exit", () => rmSync(profile, { recursive: true, force: true }));
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const ctx = await chromium.launchPersistentContext(profile, {
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
    args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--no-sandbox", "--mute-audio"],
    proxy: proxy ? { server: proxy, bypass: "localhost,127.0.0.1" } : undefined,
    viewport: { width: W, height: H },
    deviceScaleFactor: 1,
  });
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    page.on("pageerror", (e) => console.warn("pageerror:", e.message));
    page.on("console", (m) => m.type() === "error" && console.warn("console:", m.text().slice(0, 200)));
    await page.addInitScript(cursorOverlay);

    // the warm-up pass
    await page.goto(new URL(START, site).toString(), { waitUntil: "load" });
    await settled(page);
    if (!(await page.evaluate(() => typeof window.__characterLink === "function")))
      throw new Error("no window.__characterLink: --site must be a beta build (VITE_BETA=1) of this branch");
    console.log("warm-up pass");
    await storyboard(page, () => {}, () => {});

    // the take, from a reload of the opening scene
    mouse = { x: 1100, y: 640 };
    await page.goto(new URL(START, site).toString(), { waitUntil: "load" });
    await settled(page);
    await sleep(2500); // the first frames' late textures, the loading pill's fade
    const cdp = await ctx.newCDPSession(page);
    const frames = [];
    cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
      frames.push({ data, t: metadata.timestamp });
    });
    await page.evaluate((ms) => {
      window.__demoLinks = [];
      const sample = () => {
        const l = window.__characterLink?.();
        if (l) window.__demoLinks.push([Date.now() / 1000, new URL(l).search]);
      };
      sample();
      window.__demoSampler = setInterval(sample, ms);
    }, SAMPLE_MS);
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
    const steps = [];
    const cuts = [];
    console.log("take");
    await storyboard(page, (label) => steps.push([Date.now() / 1000, label]), (from, to) => cuts.push([from, to]));
    await cdp.send("Page.stopScreencast");
    await sleep(300);
    const links = await page.evaluate(() => {
      clearInterval(window.__demoSampler);
      return window.__demoLinks;
    });
    if (frames.length < 2) throw new Error("no frames recorded");
    // the video's clock for a wall-clock time: from the first frame, less the cuts before it (a time inside one: its start)
    const t0 = frames[0].t;
    const vt = (t) => t - t0 - cuts.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(t, b) - a), 0);
    const inCut = (t) => cuts.some(([a, b]) => t > a && t < b);
    const kept = frames.filter((f) => !inCut(f.t));
    console.log(`cut ${cuts.map(([a, b]) => `${(b - a).toFixed(1)} s at ${vt(a).toFixed(1)}`).join(", ") || "nothing"}`);

    // the frames on disk, and their real durations for ffmpeg (the video keeps wall-clock time)
    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { recursive: true });
    let list = "";
    kept.forEach((f, i) => {
      const file = join(work, `f${String(i).padStart(5, "0")}.jpg`);
      writeFileSync(file, Buffer.from(f.data, "base64"));
      const d = i + 1 < kept.length ? vt(kept[i + 1].t) - vt(f.t) : 1 / FPS;
      list += `file '${file}'\nduration ${d.toFixed(4)}\n`;
    });
    list += `file '${join(work, `f${String(kept.length - 1).padStart(5, "0")}.jpg`)}'\n`;
    writeFileSync(join(work, "list.txt"), list);
    const duration = vt(kept.at(-1).t) + 1 / FPS;
    console.log(`${kept.length} frames over ${duration.toFixed(1)} s (${(kept.length / duration).toFixed(1)} fps)`);

    // H.264 at 960x540, silent, faststart; bounded (-t, -fs) as every ffmpeg output here is
    mkdirSync(out, { recursive: true });
    const mp4 = join(out, `${NAME}.mp4`);
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(work, "list.txt"),
      "-an", "-vf", `fps=${FPS},scale=${CW}:${CH}:flags=lanczos`, "-c:v", "libx264", "-preset", "slow", "-crf", crf,
      "-profile:v", "main", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
      "-t", (duration + 0.5).toFixed(2), "-fs", "20M", mp4]);
    // the poster: the finished scene (all three on the stage), shown under reduced motion and when the video fails
    const posterTime = Math.max(0, duration - 1);
    const png = join(work, "poster.png");
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", posterTime.toFixed(2), "-i", mp4, "-frames:v", "1", "-t", "1", "-fs", "10M", png]);
    const webp = join(out, `${NAME}.webp`);
    execFileSync("cwebp", ["-quiet", "-q", "78", png, "-o", webp]);

    // the link timeline: each distinct link from when it was first sampled, on the video's clock
    // (a sample inside a cut is the scene still loading: left out, the next one after the cut has it)
    const rel = (t) => Math.max(0, Number(vt(t).toFixed(2)));
    const timeline = [];
    for (const [t, q] of links) if (!inCut(t) && (!timeline.length || timeline.at(-1)[1] !== q)) timeline.push([rel(t), q]);
    if (timeline.length) timeline[0][0] = 0;
    const json = {
      // written by scripts/render_viewer_demo.mjs; docs/ui.md, "Tabs"
      video: `${BUCKET_DIR}/${NAME}.mp4`,
      poster: `${BUCKET_DIR}/${NAME}.webp`,
      posterTime: Number(posterTime.toFixed(2)),
      duration: Number(duration.toFixed(2)),
      width: CW,
      height: CH,
      steps: steps.map(([t, label]) => [rel(t), label]),
      links: timeline,
    };
    mkdirSync(dirname(jsonPath), { recursive: true });
    writeFileSync(jsonPath, `${JSON.stringify(json, null, 1).replace(/\[\n\s+([\d.]+),\n\s+("[^"]*")\n\s+\]/g, "[$1, $2]")}\n`);
    for (const f of [mp4, webp, jsonPath]) console.log(`${f}: ${statSync(f).size} bytes`);
    console.log(`${links.length} link samples, ${timeline.length} distinct`);
  } finally {
    await ctx.close().catch(() => {});
  }
}

main().then(
  () => process.exit(0),
  (e) => { console.error(e?.stack ?? String(e)); process.exit(1); },
);

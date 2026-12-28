#!/usr/bin/env node
// Render a Project Sekai MV from the site's player (live.html?mv=<id>, src/mv/) to an MP4 (docs/pjsk-mv.md, "Rendering
// an MV"):
//   node scripts/render_mv.mjs --mv 474 [--vocal sekai|<assetbundle>] [--cast <token>] [--from 0 --to 30]
//     [--size 1280x720] [--fps 30] [--crf 18] [--no-audio] [--site http://127.0.0.1:5173/] [--out <file.mp4>]
//
// Headless system Chrome (Playwright) loads the player, makes its stage exactly --size (the page's header and play bar
// are added to the window), then steps window.__mvStage frame by frame and pipes each frame to ffmpeg, which muxes the
// vocal. Frames are rendered at exact times, so the result doesn't depend on the machine's speed (KILLER, 111 s at
// 1280 x 720 / 30 fps: 42 s on this Mac, 2026-12-18).
//
// Without --site it starts a dev server (Vite, local assets: VITE_ASSET_BASE_URL empty) from this checkout and stops
// it after, so the MV must be packaged in public/assets/pjsk/mv/<id>/ (scripts/pjsk_mv_package.py). In a worktree,
// symlink the main checkout's public/assets first. Run with the sandbox off (Chrome).
// Defaults: the player's vocal (the unit's) and cast (cast.ts), the whole timeline, 1280 x 720, 30 fps; the output
// .inspect-tmp/pjsk-mv/renders/<id>-<vocal>[-<from>-<to>].mp4.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith("--")) continue;
  const key = a.slice(2);
  if (key === "no-audio") args[key] = true;
  else args[key] = argv[++i];
}
if (!args.mv) {
  console.error("usage: node scripts/render_mv.mjs --mv <id> [--vocal sekai|<assetbundle>] [--cast <token>] [--from s] [--to s] [--size WxH] [--fps n] [--crf n] [--no-audio] [--site url] [--out file]");
  process.exit(2);
}
const mv = String(args.mv).padStart(4, "0");
const [width, height] = (args.size ?? "1280x720").split("x").map(Number);
const fps = Number(args.fps ?? 30);
const crf = Number(args.crf ?? 18);
if (!(width > 0 && height > 0 && fps > 0)) throw new Error("bad --size or --fps");

const freePort = () => new Promise((res) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => res(port)); });
});

// the site: the one given, or a dev server of our own
let site = args.site;
let server = null;
if (!site) {
  const port = await freePort();
  server = spawn("npx", ["vite", "--port", String(port), "--strictPort", "--host", "127.0.0.1"], {
    cwd: ROOT, env: { ...process.env, VITE_ASSET_BASE_URL: "" }, stdio: "ignore", detached: true,
  });
  site = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(site)).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
}
if (!site.endsWith("/")) site += "/";
const stop = () => { try { if (server) process.kill(-server.pid); } catch {} };
process.on("exit", stop);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { stop(); process.exit(130); });

// the MV's data: the vocal by type or assetbundle name, and its length
const metaRes = await fetch(`${site}assets/pjsk/mv/${mv}/mv.json`);
if (!metaRes.ok) throw new Error(`MV ${mv} isn't packaged at ${site}assets/pjsk/mv/${mv}/ (HTTP ${metaRes.status}): scripts/pjsk_mv_package.py`);
const meta = await metaRes.json();
const vocal = !args.vocal ? null
  : meta.vocals.find((v) => v.assetbundleName === args.vocal) ?? meta.vocals.find((v) => v.type === args.vocal);
if (args.vocal && !vocal) throw new Error(`no vocal ${args.vocal}; MV ${mv} has ${meta.vocals.map((v) => `${v.type}:${v.assetbundleName}`).join(", ")}`);
const from = Math.max(0, Number(args.from ?? 0));
const to = Math.min(meta.duration, Number(args.to ?? meta.duration));
if (!(to > from)) throw new Error(`empty range ${from}–${to} (the MV is ${meta.duration.toFixed(2)} s)`);

const query = new URLSearchParams({ mv });
if (vocal) query.set("vocal", vocal.assetbundleName);
if (args.cast) query.set("cast", args.cast);
query.set("t", String(from));

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ["--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio"],
});
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => console.log("pageerror", e.message));
  await page.goto(`${site}live.html?${query}`);
  await page.waitForFunction(() => window.__mvStage && document.querySelector('button[aria-label="Dancers"]'), null, { timeout: 300000 });
  // the stage, not the page, is width x height: add what the header and play bar take
  const chrome = await page.evaluate(() => innerHeight - window.__mvStage.renderer.domElement.clientHeight);
  await page.setViewportSize({ width, height: height + chrome });
  await page.waitForTimeout(1000);
  const [cw, ch] = await page.evaluate(() => { const c = window.__mvStage.renderer.domElement; return [c.clientWidth, c.clientHeight]; });
  // dancers first on screen later than the gate covers load when needed (MvStage.ensure): dress all of the range's
  await page.evaluate(([a, b]) => window.__mvStage.whenDressed?.(a, b), [from, to]);
  const played = await page.evaluate(() => new URLSearchParams(location.search).get("vocal"));
  const cast = await page.evaluate(() => new URLSearchParams(location.search).get("cast"));
  const frames = Math.floor((to - from) * fps);
  const range = args.from || args.to ? `-${Math.round(from)}-${Math.round(to)}` : "";
  const out = resolve(args.out ?? join(ROOT, ".inspect-tmp", "pjsk-mv", "renders", `${mv}-${played ?? "novocal"}${range}.mp4`));
  mkdirSync(dirname(out), { recursive: true });
  console.log(`MV ${mv} ${meta.title ?? meta.name}: ${from.toFixed(2)}–${to.toFixed(2)} s, ${frames} frames at ${fps} fps, stage ${cw} x ${ch}, vocal ${played}, cast ${cast}`);
  if (cw !== width || ch !== height) console.log(`warning: the stage is ${cw} x ${ch}, not ${width} x ${height}`);

  // bounded output: -t the range's length, -fs 4 GB
  const audio = !args["no-audio"] && played ? ["-ss", String(from), "-i", `${site}assets/pjsk/mv/${mv}/vocal/${played}.m4a`] : [];
  const ff = spawn("ffmpeg", [
    "-v", "error", "-y",
    "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "-",
    ...audio,
    "-map", "0:v", ...(audio.length ? ["-map", "1:a", "-c:a", "aac", "-b:a", "192k"] : []),
    "-c:v", "libx264", "-preset", "medium", "-crf", String(crf), "-pix_fmt", "yuv420p",
    "-t", (to - from).toFixed(3), "-fs", "4G", "-movflags", "+faststart", out,
  ], { stdio: ["pipe", "inherit", "inherit"] });
  const ffDone = new Promise((res, rej) => ff.on("close", (code) => (code === 0 ? res() : rej(new Error(`ffmpeg exited ${code}`)))));

  const t0 = Date.now();
  for (let f = 0; f < frames; f++) {
    const b64 = await page.evaluate((t) => {
      const s = window.__mvStage;
      s.update(t);
      s.render();
      return s.renderer.domElement.toDataURL("image/jpeg", 0.93).split(",")[1];
    }, from + f / fps);
    if (!ff.stdin.write(Buffer.from(b64, "base64"))) await new Promise((r) => ff.stdin.once("drain", r));
    if (f % (fps * 10) === 0 && f) {
      const el = (Date.now() - t0) / 1000;
      console.log(`${(from + f / fps).toFixed(0)} s  ${f}/${frames} frames  ${el.toFixed(0)} s elapsed, ~${((el / f) * (frames - f)).toFixed(0)} s left`);
    }
  }
  ff.stdin.end();
  await ffDone;
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s: ${out}`);
} finally {
  await browser.close();
  stop();
}

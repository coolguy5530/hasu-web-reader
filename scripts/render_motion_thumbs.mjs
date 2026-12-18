#!/usr/bin/env node
// Render the character viewer's motion thumbnails: each story motion as a short loop, FRAMES frames across it in one
// WebP strip (3d/motion_thumbs/<id>.webp), with 3d/motion_thumbs/index.json giving each one's length (s), which the
// motion list plays it over. Rendered in the viewer itself (characters.html, window.__characterStage) in headless
// Chrome, on the member who uses the motion (the one its name starts with, else the first of the cast in its
// motions.json `characters`, Kaho first, else Kaho) in the outfit the viewer gives her, framed from her hips up
// (story motions are mostly gestures: a whole body is too small to read in a 48 px thumbnail) round every frame, from
// the front, over white, without the blink.
//   npx vite --port 5471 --host 127.0.0.1          (assets from the local store: VITE_ASSET_BASE_URL= if .env.local sets it)
//   node scripts/render_motion_thumbs.mjs --site http://127.0.0.1:5471/ [--ids mot_00_00010,…] [--limit 20] [--all]
// Writes into the main checkout's public/assets/3d/motion_thumbs/ (the local store, the bucket's layout; --out for
// another folder) and leaves out motions already there unless --all. Upload with
// scripts/upload_assets_gcs.sh 3d/motion_thumbs.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const FRAMES = 8;
const W = 96;
const H = 120;
/** Rendered this many times larger than a frame, then scaled down (smoother edges than the canvas's own antialiasing). */
const SCALE = 4;
/** The bones the shot is framed round: hips up, with the arms (bodyBox pads them 12 cm). */
const UPPER = ["Hips", "Spine", "Chest", "Neck", "Head", "LeftLowerArm", "RightLowerArm", "LeftHand", "RightHand"];

const args = { flags: new Set() };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--all") args.flags.add("all");
  else if (a.startsWith("--") && argv[i + 1] !== undefined) args[a.slice(2)] = argv[++i];
  else {
    console.error(`bad argument ${a}`);
    process.exit(1);
  }
}
if (!args.site) {
  console.error("usage: render_motion_thumbs.mjs --site <dev server> [--ids id1,id2] [--limit n] [--all] [--out dir] [--chrome path]");
  process.exit(1);
}
const site = args.site.endsWith("/") ? args.site : `${args.site}/`;
const store = join(homedir(), "github/hasu-web-reader/public/assets");
const out = args.out ?? join(store, "3d/motion_thumbs");
mkdirSync(out, { recursive: true });
const indexPath = join(out, "index.json");
const index = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, "utf8")) : {};

const motions = JSON.parse(readFileSync(join(store, "3d/metadata/motions.json"), "utf8"));
let todo = motions.filter((m) => existsSync(join(store, "3d/motions", `${m.id}.glb`)));
if (args.ids) {
  const ids = new Set(args.ids.split(",").map((x) => x.trim()));
  todo = todo.filter((m) => ids.has(m.id));
}
if (!args.flags.has("all")) todo = todo.filter((m) => !(m.id in index && existsSync(join(out, `${m.id}.webp`))));
if (args.limit) todo = todo.slice(0, Number(args.limit));
console.log(`${todo.length} motions to render`);

const browser = await chromium.launch({
  executablePath: args.chrome ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio"],
});
const page = await browser.newPage({ viewport: { width: W * SCALE, height: H * SCALE }, deviceScaleFactor: 1 });
page.on("pageerror", (e) => console.error(`page: ${e.message}`));

// the cast (who each motion goes on) from the app's own modules, through the dev server
await page.goto(`${site}characters.html`, { waitUntil: "domcontentloaded" });
const cast = await page.evaluate(async () => {
  const { CAST } = await import("/src/characters/cast.ts");
  const { letterOf } = await import("/src/live/castLetters.ts");
  return CAST.map((m) => ({ cid: m.cid, name: m.motionName, letter: letterOf(m.cid) }));
});
const byLength = [...cast].sort((a, b) => b.name.length - a.name.length);
const kaho = cast.find((m) => m.cid === 1031);
const memberFor = (m) =>
  byLength.find((c) => m.description?.startsWith(c.name)) ??
  (m.characters?.includes(kaho.name) ? kaho : cast.find((c) => m.characters?.includes(c.name))) ??
  kaho;

const groups = new Map();
for (const m of todo) {
  const c = memberFor(m);
  if (!groups.has(c)) groups.set(c, []);
  groups.get(c).push(m.id);
}

let done = 0;
let failed = 0;
const started = Date.now();
// her page, opened again when it went away (the dev server reloads it when a source file changes)
const open = async (member) => {
  await page.goto(`${site}characters.html?who=${member.letter}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__characterStage?.shown, null, { timeout: 120000 });
};
for (const [member, ids] of groups) {
  await open(member);
  for (const id of ids) {
    let r = null;
    for (let attempt = 0; attempt < 2 && !r; attempt++) {
      if (attempt || !(await page.evaluate(() => !!window.__characterStage?.shown).catch(() => false))) await open(member);
      r = await page
        .evaluate(
          async ({ id, frames, w, h, UPPER }) => {
            const s = window.__characterStage;
            s.setPaused(true);
            s.setBlink(false);
            await s.setMotion(id, { intro: true });
            const her = s.current;
            if (!her || s.motionId !== id || !s.source) return null;
            const duration = s.duration;
            const times = Array.from({ length: frames }, (_, i) => (duration * i) / frames);
            // the whole motion in the shot: her box from the hips up over every frame, room for her hair, from her front
            s.frame("full", "front");
            const dir = s.camera.position.clone().sub(s.controls.target).normalize();
            let box = null;
            for (const t of times) {
              s.pose(her, t);
              const b = s.bodyBox(her, UPPER);
              box = box ? box.union(b) : b.clone();
            }
            box.max.y += 0.12; // hair and hats over the head bone (bodyBox adds 0.2 to it)
            const V = box.min.constructor;
            const centre = box.getCenter(new V());
            const size = box.getSize(new V());
            const half = Math.tan(((s.camera.fov / 2) * Math.PI) / 180);
            const dist = Math.max(size.y / 2 / half, Math.max(size.x, size.z) / 2 / (half * s.camera.aspect)) * 1.06;
            s.controls.target.copy(centre);
            s.camera.position.copy(centre).addScaledVector(dir, dist);
            s.camera.lookAt(centre);
            s.controls.update();
            const strip = document.createElement("canvas");
            strip.width = w * frames;
            strip.height = h;
            const g = strip.getContext("2d");
            g.imageSmoothingQuality = "high";
            times.forEach((t, i) => {
              s.time = s.run = t;
              s.runClothUpTo(her, t); // poses her at t with the cloth as if it had been playing
              s.renderOnce({ matte: "white" });
              g.drawImage(s.renderer.domElement, i * w, 0, w, h);
            });
            return { url: strip.toDataURL("image/webp", 0.8), duration };
          },
          { id, frames: FRAMES, w: W, h: H, UPPER },
        )
        .catch((e) => {
          console.error(`${id}: ${e.message.split("\n")[0]}`);
          return null;
        });
    }
    done++;
    if (!r) {
      failed++;
      console.log(`${done}/${todo.length} ${id} failed`);
      continue;
    }
    writeFileSync(join(out, `${id}.webp`), Buffer.from(r.url.split(",")[1], "base64"));
    index[id] = Math.round(r.duration * 100) / 100;
    if (done % 25 === 0 || done === todo.length) {
      writeFileSync(indexPath, JSON.stringify(index));
      const per = (Date.now() - started) / done / 1000;
      console.log(`${done}/${todo.length} (${failed} failed), ${per.toFixed(2)} s each, ${Math.round((per * (todo.length - done)) / 60)} min left`);
    }
  }
}
writeFileSync(indexPath, JSON.stringify(index));
await browser.close();
console.log(`done: ${done - failed} rendered, ${failed} failed`);

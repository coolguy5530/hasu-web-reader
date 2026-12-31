#!/usr/bin/env node
// Render the character viewer's room tiles: each 3D room (the With×MEETS rooms, src/characters/room.ts ROOMS, and the
// story's sets, storySets.ts) as the viewer shows it, from the front at the full-body shot, without the member, at
// 256 x 144 like the 2D backgrounds' tiles (3d/room_thumbs/<room link id>.webp: 03, 139_courtyard). Rendered in the
// viewer itself (characters.html, window.__characterStage) in headless Chrome, 4x larger and scaled down.
//   npx vite --port 5471 --host 127.0.0.1          (assets from the local store: VITE_ASSET_BASE_URL= if .env.local sets it)
//   node scripts/render_room_thumbs.mjs --site http://127.0.0.1:5471/ [--ids 03,139_courtyard] [--all]
// Writes into the main checkout's public/assets/3d/room_thumbs/ (the local store; --out for another folder) and leaves
// out rooms already there unless --all or --ids. Upload with uv run scripts/upload_assets.py 3d/room_thumbs.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { holdHeavyLock } from "./heavy_lock.mjs";

const W = 256;
const H = 144;
const SCALE = 4;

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
  console.error("usage: render_room_thumbs.mjs --site <dev server> [--ids id1,id2] [--all] [--out dir]");
  process.exit(1);
}
const site = args.site.endsWith("/") ? args.site : `${args.site}/`;
const out = args.out ?? join(homedir(), "github/hasu-web-reader/public/assets/3d/room_thumbs");
mkdirSync(out, { recursive: true });

// the rooms' link ids, from the viewer's own lists
const src = (f) => readFileSync(new URL(`../src/characters/${f}`, import.meta.url), "utf8");
const rooms = [...src("room.ts").matchAll(/\{ id: "(\d\d)", name:/g)].map((m) => m[1]);
const sets = [...src("storySets.ts").matchAll(/id: "ppadv([^"]+)"/g)].map((m) => m[1]);
let todo = [...rooms, ...sets];
if (args.ids) {
  const ids = new Set(args.ids.split(","));
  todo = todo.filter((id) => ids.has(id));
} else if (!args.flags.has("all")) todo = todo.filter((id) => !existsSync(join(out, `${id}.webp`)));
console.log(`${todo.length} rooms to render`);

await holdHeavyLock("render_room_thumbs.mjs");
const browser = await chromium.launch({
  executablePath: args.chrome ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: ["--use-angle=metal"],
});
const page = await browser.newPage({ viewport: { width: W * SCALE / 2, height: H * SCALE / 2 }, deviceScaleFactor: 2 });
page.on("pageerror", (e) => console.warn("page error:", String(e)));
// a plain stage: no background picture, the default member
await page.goto(`${site}characters.html?bg=none`, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__characterStage?.shown, null, { timeout: 120000 });
let failed = 0;
for (const id of todo) {
  const url = await page.evaluate(async ([id, W, H]) => {
    const s = window.__characterStage;
    if (!(await s.setRoom(id))) return null;
    s.frame("full", "front");
    await new Promise((r) => setTimeout(r, 600)); // textures in, a frame drawn
    // the room alone: the members hidden for the one picture (their shadows follow their models' visibility)
    const models = s.actors.map((a) => a.current?.model).filter(Boolean);
    const was = models.map((m) => m.visible);
    models.forEach((m) => (m.visible = false));
    const tile = Object.assign(document.createElement("canvas"), { width: W, height: H });
    const g = tile.getContext("2d");
    g.imageSmoothingQuality = "high";
    // over a light grey (the tiles' own), not the stage's tint of the member's colour
    const plain = s.plainColor.clone();
    s.plainColor.set("#e6e9ee");
    try {
      s.renderOnce();
      const c = s.renderer.domElement;
      // the room's box on the canvas (a small room fills its tile), at the tile's shape, within the canvas
      // (three's classes from the stage's own objects: the page doesn't export them)
      const V = s.camera.position.constructor;
      let a = [Infinity, Infinity], z = [-Infinity, -Infinity];
      s.room.scene.updateMatrixWorld(true);
      s.room.scene.traverse((o) => {
        if (!o.isMesh || !o.visible) return;
        o.geometry.boundingBox ?? o.geometry.computeBoundingBox();
        const { min, max } = o.geometry.boundingBox;
        for (const cx of [min.x, max.x]) for (const cy of [min.y, max.y]) for (const cz of [min.z, max.z]) {
          const v = new V(cx, cy, cz).applyMatrix4(o.matrixWorld).project(s.camera);
          if (v.z > 1 || v.z < -1) continue; // behind the camera or past its far plane
          const px = ((v.x + 1) / 2) * c.width, py = ((1 - v.y) / 2) * c.height;
          a = [Math.min(a[0], px), Math.min(a[1], py)];
          z = [Math.max(z[0], px), Math.max(z[1], py)];
        }
      });
      let [x0, y0, x1, y1] = [0, 0, c.width, c.height];
      if (a[0] < z[0] && a[1] < z[1]) [x0, y0, x1, y1] = [Math.max(0, a[0]), Math.max(0, a[1]), Math.min(c.width, z[0]), Math.min(c.height, z[1])];
      // grown to the tile's shape about its middle (a little room round it), then kept on the canvas
      let w = (x1 - x0) * 1.06, h = (y1 - y0) * 1.06;
      if (w / h > W / H) h = (w * H) / W;
      else w = (h * W) / H;
      const k = Math.min(1, c.width / w, c.height / h);
      w *= k;
      h *= k;
      const cx = Math.min(Math.max((x0 + x1) / 2, w / 2), c.width - w / 2);
      const cy = Math.min(Math.max((y0 + y1) / 2, h / 2), c.height - h / 2);
      g.drawImage(c, cx - w / 2, cy - h / 2, w, h, 0, 0, W, H);
    } finally {
      s.plainColor.copy(plain);
      models.forEach((m, i) => (m.visible = was[i]));
    }
    return tile.toDataURL("image/webp", 0.8);
  }, [id, W, H]);
  if (!url) {
    failed++;
    console.warn(`[fail] ${id}`);
    continue;
  }
  writeFileSync(join(out, `${id}.webp`), Buffer.from(url.split(",")[1], "base64"));
  console.log(`${id}.webp`);
}
await browser.close();
console.log(`done, ${failed} failed`);

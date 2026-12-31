#!/usr/bin/env node
// Render the costume picker's Project SEKAI thumbnails (pjsk/thumb/<model id>.webp, the tiles of CastEditor.tsx's
// Project SEKAI tab) with the choreo viewer, as the Hasu costumes' are (scripts/costume_thumbs_driver.js; docs/live-viewer.md,
// "Thumbnails"): Kaho's slot at the same standing MC moment of 竜胆祭, the venue off, each model of pjsk/models.json standing
// in her place (LiveStage.setPjskCast, the stream's pose solved on the model's own Avatar). The costume driver's camera,
// so they're the Hasu tiles' size, backed off for the few too tall for it. A file of its own, not an option of the costume driver: check_costume_thumbs.mjs hashes that
// driver and its runner, and these pictures aren't recorded there.
//   npx vite --port 5173 --host 127.0.0.1        (serving the local store: public/assets)
//   node scripts/render_pjsk_thumbs.mjs --site http://127.0.0.1:5173/ [--ids 01ichika,…] [--out dir]
// It writes to the local store's pjsk/thumb/ (--out elsewhere to compare first).
// Then upload with scripts/upload_assets_gcs.sh pjsk/thumb.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launchChrome, sleep } from "./headless_chrome.mjs";

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  if (!argv[i].startsWith("--") || argv[i + 1] === undefined) {
    console.error(`bad argument ${argv[i]}`);
    process.exit(1);
  }
  args[argv[i].slice(2)] = argv[i + 1];
}
if (!args.site) {
  console.error("usage: render_pjsk_thumbs.mjs --site <dev server> [--ids id1,id2] [--out dir] [--chrome path]");
  process.exit(1);
}
// costume_thumbs_driver.js's moment and picture size
const live = "fes-20251031";
const t = 900;
const slot = 1031;
const size = [300, 400];
// the camera: the costume driver's (aimed 0.84 m up from 3.2 m), so the models come out the Hasu members' size, except
// that a model whose head comes within MARGIN px of the top (on 2026-12-31 Akito, Toya, Tsukasa, Rui, KAITO, 1.72–1.80 m)
// is framed from just far enough back to clear it
const MARGIN = 10;
// the shared local store (the main checkout's public/assets, CLAUDE.md "Workflow"), as upload_assets_gcs.sh finds it
const here = dirname(fileURLToPath(import.meta.url));
const store = execFileSync("git", ["-C", here, "worktree", "list", "--porcelain"], { encoding: "utf8" }).match(/^worktree (.+)$/m)?.[1] ?? join(here, "..");
const out = args.out ?? join(store, "public/assets/pjsk/thumb");
const ids = args.ids ? args.ids.split(",").map((x) => x.trim()).filter(Boolean) : null;
let cleanup = () => {};

// in the page: set the stage up once (as the costume driver does), then render(id) per model -> a WebP data URL
const setup = `(async () => {
  const stage = window.__liveStage;
  const draw = (at) => { stage.playback.playing = true; stage.update(at); };
  for (const m of stage.members.values()) stage.setVisible(m.cid, m.cid === ${slot});
  stage.setStage(false);
  for (const m of stage.members.values()) m.shadow?.object.removeFromParent();
  Object.assign(stage, { plain: false, faces: "all", subBones: true, cloth: true, cullMembers: false });
  stage.setResolution(1);
  stage.scene.background.set("#1c2230");
  const LEAD = 2;
  const from = ${t} - LEAD;
  const loaded = (at) => stage.store.isReady(at) && stage.lips.ready(at) && (!stage.subBones || stage.subs.ready(at));
  for (const start = performance.now(); ; await new Promise((r) => setTimeout(r, 250))) {
    draw(from);
    draw(${t});
    if (loaded(from) && loaded(${t})) break;
    if (performance.now() - start > 60000) throw new Error("the motion didn't load");
  }
  const crop = document.createElement("canvas");
  [crop.width, crop.height] = ${JSON.stringify(size)};
  window.__renderPjskThumb = async (id) => {
    stage.setPjskCast({ ${slot}: id });
    const m = stage.members.get(${slot});
    const start = performance.now();
    for (;;) {
      draw(${t});
      const rig = m.active;
      if (rig?.pjsk?.modelId === id && !stage.rigsLoading()) break;
      if (performance.now() - start > 90000) return null;
      await new Promise((r) => setTimeout(r, 250));
    }
    stage.floor.visible = false;
    stage.grid.visible = false;
    for (let i = 0; i < 3; i++) {
      draw(${t}); // textures upload, shaders compile
      await new Promise((r) => requestAnimationFrame(r));
    }
    for (let k = 0; k <= LEAD * 60; k++) draw(from + k / 60); // its spring bones, at 60 fps, ending at t
    const shoot = (fit) => {
      const target = m.hips.clone().setY(0.84 * fit);
      const a = stage.audience.clone().setY(0).normalize();
      stage.controls.target.copy(target);
      stage.camera.position.copy(target).addScaledVector(a, 3.2 * fit).add({ x: 0, y: 0.1, z: 0 });
      stage.controls.update();
      draw(${t});
      const src = stage.renderer.domElement; // read in the same task as the render (no preserveDrawingBuffer)
      const sw = (src.height * crop.width) / crop.height;
      crop.getContext("2d").drawImage(src, (src.width - sw) / 2, 0, sw, src.height, 0, 0, crop.width, crop.height);
      // her first and last rows off the backdrop (top === height: nothing drawn)
      const px = crop.getContext("2d").getImageData(0, 0, crop.width, crop.height).data;
      const bg = stage.scene.background.getHex(); // sRGB, as the canvas holds it
      const off = (y) => {
        for (let x = 0; x < crop.width; x++) {
          const i = (y * crop.width + x) * 4;
          if (Math.abs(px[i] - (bg >> 16)) + Math.abs(px[i + 1] - ((bg >> 8) & 255)) + Math.abs(px[i + 2] - (bg & 255)) > 30) return true;
        }
        return false;
      };
      let top = 0;
      while (top < crop.height && !off(top)) top++;
      let foot = crop.height - 1;
      while (foot > top && !off(foot)) foot--;
      return { top, foot };
    };
    // the Hasu tiles' camera; back off only as far as a tall model's head needs to clear the top, assuming her feet stay
    // about where they were (roughly: the camera scales about the hips' height on the floor, its 0.1 m lift doesn't). A
    // head cut off by the top shows less than it needs, and the feet move a little, so again until it clears
    let fit = 1;
    let r = shoot(fit);
    for (let n = 0; r.top < ${MARGIN} && r.foot > ${MARGIN} * 2 && n < 6; n++) {
      fit *= (r.foot - r.top) / (r.foot - ${MARGIN});
      r = shoot(fit);
    }
    // the next setPjskCast frees this one's GPU side; its parsed GLTF (images too) would stay cached for the page's life
    stage.pjskGltfs.clear();
    // nothing drawn, or a head that still reaches the top: a failure, not a picture
    if (r.top >= crop.height || r.top < ${MARGIN}) return null;
    return crop.toDataURL("image/webp", 0.85);
  };
  return true;
})()`;

async function main() {
  const browser = await launchChrome({ width: 1280, height: 720, ...(args.chrome ? { chrome: args.chrome } : {}) });
  ({ cleanup } = browser);
  const { send, evaluate, exited } = browser;
  await send("Page.navigate", { url: new URL(`live.html?live=${live}&t=${t}&stage=0`, args.site).toString() });
  const started = Date.now();
  for (;;) {
    await sleep(1000);
    // render_costume_thumbs.mjs's wait
    const ready = await Promise.race([exited, evaluate(`(() => { const s = window.__liveStage;
      if (!s) return false;
      const i = Math.floor(${t} / s.index.chunkSeconds);
      return s.store.isReady(${t}) && !s.pendingStageModels(${t}).length && s.stageReady && s.rigsLoading() === 0
        && !!s.lips.chunks.get(i) && (!s.subBones || !!s.subs.chunks.get(i)); })()`, 10000).catch(() => false)]);
    if (ready) break;
    if (Date.now() - started > 300000) throw new Error("timed out loading the live");
  }
  await sleep(3000); // the loading cover's fade
  await evaluate(setup, 90000);
  const todo = ids ?? (await evaluate(`fetch(${JSON.stringify(new URL("assets/pjsk/models.json", args.site).toString())}).then((r) => r.json()).then((m) => m.map((e) => e.id))`));
  mkdirSync(out, { recursive: true });
  const failed = [];
  for (const [n, id] of todo.entries()) {
    const url = await evaluate(`__renderPjskThumb(${JSON.stringify(id)})`, 150000);
    if (url?.startsWith("data:image/webp;base64,")) writeFileSync(join(out, `${id}.webp`), Buffer.from(url.slice(23), "base64"));
    else failed.push(id);
    console.log(`${n + 1}/${todo.length} ${id}${failed.at(-1) === id ? " FAILED" : ""}`);
  }
  console.log(JSON.stringify({ done: todo.length - failed.length, failed, out }));
  if (failed.length) process.exitCode = 1;
}

main().then(
  () => { cleanup(); process.exit(process.exitCode ?? 0); },
  (e) => { console.error(String(e.message ?? e)); cleanup(); process.exit(1); },
);

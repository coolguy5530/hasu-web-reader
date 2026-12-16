#!/usr/bin/env node
// The front page's clips: short silent loops of the choreo viewer at the moments in scripts/home_clips/moments.json
// (picked by hand) and withmeets_lines.json (one per With×MEETS, pick_withmeets_lines.py),
// rendered by the viewer's own MP4 export (window.__liveExport) in headless Chrome (scripts/headless_live.mjs), then
// re-encoded small with ffmpeg (x264, faststart: it plays while it downloads) with a poster of the first frame:
//   node scripts/render_home_clips.mjs --site http://localhost:5173/ [--only id1,id2] [--out dir] [--crf 32]
// --site needs a build with __liveExport (this branch on, or a dev server). Writes <out>/<id>.mp4 and <id>.webp,
// by default into the main checkout's public/assets/live/clips/ (the bucket's layout). docs/live-viewer.md,
// "Front page clips".
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launchChrome, openLiveAt, sleep } from "./headless_live.mjs";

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
if (!args.site) {
  console.error("usage: render_home_clips.mjs --site <url of the site, with __liveExport> [--only id,id] [--out dir]");
  process.exit(1);
}
// a base URL: "…/hasu-web-reader" would resolve live.html against its parent
const site = args.site.endsWith("/") ? args.site : `${args.site}/`;
const out = args.out ?? join(process.env.HOME, "github/hasu-web-reader/public/assets/live/clips");
const crf = String(args.crf ?? 32);
const only = args.only ? new Set(args.only.split(",")) : null;
const moments = ["moments.json", "withmeets_lines.json"]
  .flatMap((f) => JSON.parse(readFileSync(join(here, "home_clips", f), "utf8")).moments)
  .filter((m) => !only || only.has(m.id));
if (!moments.length) {
  console.error("no moments to render");
  process.exit(1);
}
mkdirSync(out, { recursive: true });

/** The export's size (rendered large, then scaled down by ffmpeg) and the clip's: 16:9 stages, 9:16 for the With×MEETS
 * streamed upright (index.json `portrait`; the 2023–24 streams were mostly landscape). The export sets the camera's
 * aspect itself, so one page size does for both. */
const SIZES = { landscape: { render: [1280, 720], clip: [960, 540] }, portrait: { render: [720, 1280], clip: [540, 960] } };
const FPS = 30;
const settleMs = 3000;
let browser = null;

async function main() {
  const work = mkdtempSync(join(tmpdir(), "home-clips-"));
  // on any exit, Ctrl-C too (launchChrome's handler exits without unwinding)
  process.on("exit", () => rmSync(work, { recursive: true, force: true }));
  try {
    browser = await launchChrome({ width: 1280, height: 720 });
    for (const m of moments) {
      const url = new URL("live.html", site);
      url.searchParams.set("live", m.live);
      url.searchParams.set("stage", "1"); // the venue: off by default in a fresh profile (a download of its own)
      if (m.view) url.searchParams.set("view", m.view);
      await openLiveAt(browser, url.toString(), m.t);
      // a venue that failed to load (a GLB served without its gzip encoding, a 404) draws the members on black: no clip
      if (await browser.evaluate("!!window.__liveStage.index.stage && !window.__liveStage.venue"))
        throw new Error(`${m.id}: the venue didn't load (the page's warnings above say why)`);
      await sleep(settleMs); // the loading cover's fade, eased cameras, late textures
      const shape = (await browser.evaluate("!!window.__liveStage.index.portrait")) ? "portrait" : "landscape";
      const [w, h] = SIZES[shape].render;
      const [cw, ch] = SIZES[shape].clip;
      const b64 = await browser.evaluate(
        `window.__liveExport({ start: ${m.t}, end: ${m.t + m.dur}, width: ${w}, height: ${h}, fps: ${FPS} })`,
        600000,
      );
      const raw = join(work, `${m.id}.mp4`);
      writeFileSync(raw, Buffer.from(b64, "base64"));
      const mp4 = join(out, `${m.id}.mp4`);
      // CRF 32 at 540p: about 1 MB for 6 s of a lit stage; Main profile and yuv420p play on every phone
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", raw, "-an", "-vf", `scale=${cw}:${ch}:flags=lanczos`,
        "-c:v", "libx264", "-preset", "slow", "-crf", crf, "-profile:v", "main", "-pix_fmt", "yuv420p",
        "-movflags", "+faststart", mp4]);
      const png = join(work, `${m.id}.png`);
      execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", mp4, "-frames:v", "1", png]);
      execFileSync("cwebp", ["-quiet", "-q", "78", png, "-o", join(out, `${m.id}.webp`)]);
      console.log(`${mp4} (${shape}, ${(statSync(mp4).size / 1e6).toFixed(2)} MB)`);
    }
  } finally {
    browser?.cleanup();
    browser = null;
  }
}

main().then(
  () => process.exit(0),
  (e) => { console.error(String(e.message ?? e)); browser?.cleanup(); process.exit(1); },
);

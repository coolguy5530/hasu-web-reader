/**
 * Offline story render: a part as the reader plays it on auto mode, rendered frame by frame in
 * headless Chromium (render.html, src/render/main.tsx) and muxed with ffmpeg, with the reader's own
 * subtitle overlay (fonts, furigana, typewriter) captured state by state and composited on top.
 * No real-time capture, so no stutter.
 *
 *   NO_HMR=1 npx vite --port 5287 --host 127.0.0.1   # a dev server for this checkout (no hot reload)
 *   node --experimental-strip-types scripts/render_story.ts 103-ep1-part1 \
 *     --cast 1031:05minori,1032:06haruka [--fps 60] [--from 30 --to 60] [--still 12.5,40] \
 *     [--url http://127.0.0.1:5287] [--out .inspect-tmp/renders] [--no-subs] [--reuse]
 *
 * Output: <out>/<tag>.mp4, from <tag>.h264 + <tag>.wav (the stage and its mix) and <tag>_subs/ (one
 * transparent PNG per typewriter state, timed by subs.ffconcat). --reuse keeps an existing .h264 /
 * .wav and only redoes the subtitles and the mux. --still writes PNG stills of the stage instead.
 *
 * The browser is the installed Google Chrome (H.264 and AAC for the story movies). Under Claude Code's macOS
 * sandbox Chromium's helper processes can't check in with launchd (MachPortRendezvousServer: Permission denied):
 * run it outside the sandbox.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium, type Page } from "playwright";

const argv = process.argv.slice(2);
const slug = argv.find((a) => !a.startsWith("--")) ?? "103-ep1-part1";
const opt = (name: string, def?: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : def;
};
const cast = opt("cast", "")!;
const fps = Number(opt("fps", "60"));
const url = opt("url", "http://127.0.0.1:5287")!;
const outDir = resolve(opt("out", ".inspect-tmp/renders")!);
const fromSec = opt("from") !== undefined ? Number(opt("from")) : undefined;
const toSec = opt("to") !== undefined ? Number(opt("to")) : undefined;
const stills = opt("still")?.split(",").map(Number);
const subs = !argv.includes("--no-subs");
const reuse = argv.includes("--reuse");
const WIDTH = 1920;
const HEIGHT = 1080;

mkdirSync(outDir, { recursive: true });
const tag = `${slug}${cast ? "_" + cast.replace(/\d+:/g, "").replace(/,/g, "-") : ""}${fromSec !== undefined || toSec !== undefined ? `_${fromSec ?? 0}-${toSec ?? "end"}` : ""}`;
const videoPath = join(outDir, `${tag}.h264`);
const audioPath = join(outDir, `${tag}.wav`);
const haveStage = reuse && existsSync(videoPath) && existsSync(audioPath);
if (!haveStage && !stills) for (const p of [videoPath, audioPath]) rmSync(p, { force: true });

// Google Chrome, not Playwright's bundled Chromium: that has no H.264 / AAC, so a story movie ([動画表示], an MP4)
// would neither show nor be heard. (The bundled headless shell also needed --single-process on macOS.)
const launch = () =>
  chromium.launch({
    headless: true,
    channel: "chrome",
    args: ["--use-angle=metal", "--autoplay-policy=no-user-gesture-required"],
  });
// with --single-process the browser holds one page at a time: a fresh one for each pass
let browser = await launch();

async function openPage(mode: "stage" | "subs"): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") console.log(`[page ${m.type()}] ${m.text()}`);
  });
  page.on("pageerror", (e) => console.log(`[page error] ${e.message}`));
  // no Vite client connection: an edit or a dev-server restart must not reload a page mid-render
  await page.addInitScript(() => {
    window.WebSocket = class {
      readyState = 0;
      addEventListener() {}
      removeEventListener() {}
      send() {}
      close() {}
    } as unknown as typeof WebSocket;
  });
  await page.exposeFunction("__sink", (kind: string, data: string) => {
    if (kind === "log") console.log(data);
    else if (kind === "video") appendFileSync(videoPath, Buffer.from(data, "base64"));
    else if (kind === "audio") appendFileSync(audioPath, Buffer.from(data, "base64"));
    else if (kind.startsWith("still:")) {
      const file = join(outDir, `${tag}_${kind.slice(6)}s.png`);
      writeFileSync(file, Buffer.from(data, "base64"));
      console.log(file);
    }
  });
  const q = new URLSearchParams({ slug, cast, w: String(WIDTH), h: String(HEIGHT), ...(mode === "subs" ? { mode } : {}) });
  await page.goto(`${url}/render.html?${q}`);
  await page.waitForFunction(() => Boolean(window.__render));
  const info = await page.evaluate(() => window.__render.prepare());
  if (info.undecoded.length) {
    // a voice that doesn't decode would change the line's timing (reading time) and drop its audio
    console.error(`can't decode: ${info.undecoded.join(", ")}`);
    await browser.close();
    process.exit(1);
  }
  console.log(`${mode}: ${info.lines} lines, ${info.totalSec.toFixed(2)} s`);
  return page;
}

const started = Date.now();
const secs = () => ((Date.now() - started) / 1000).toFixed(0);

// ---------------------------------------------------------------- the stage (video + audio)

if (!haveStage) {
  const page = await openPage("stage");
  const result = await page.evaluate((o) => window.__render.run(o), { fps, fromSec, toSec, stills });
  console.log(`rendered ${result.frames} frames (${secs()} s)`);
  await browser.close();
  if (stills) process.exit(0);
  if (subs) browser = await launch();
} else {
  console.log(`reusing ${videoPath} and ${audioPath}`);
}

// ---------------------------------------------------------------- subtitles (the reader's overlay)

const subsDir = join(outDir, `${tag}_subs`);
const concatPath = join(subsDir, "subs.ffconcat");
const creditPath = join(subsDir, "credit.png");
let subsTop = 0;
if (subs) {
  rmSync(subsDir, { recursive: true, force: true });
  mkdirSync(subsDir, { recursive: true });
  const page = await openPage("subs");
  const { states, endFrame, translation } = await page.evaluate((f) => window.__render.subtitleStates(f), fps);
  // one clip for every state: the strip from the highest overlay top (fully typed lines) down
  let top = HEIGHT;
  for (const turnIndex of new Set(states.flatMap((s) => (s.turnIndex === null ? [] : [s.turnIndex])))) {
    await page.evaluate((i) => window.__render.showSubtitle(i, 9999), turnIndex);
    const y = await page.evaluate(() => document.querySelector(".cleista-dialogue-overlay")!.getBoundingClientRect().top);
    top = Math.min(top, Math.floor(y));
  }
  subsTop = Math.max(0, top - 2) & ~1; // even, for yuv420p
  const clip = { x: 0, y: subsTop, width: WIDTH, height: HEIGHT - subsTop };

  const first = Math.round((fromSec ?? 0) * fps);
  const last = toSec !== undefined ? Math.round(toSec * fps) : endFrame;
  const entries: string[] = ["ffconcat version 1.0"];
  let n = 0;
  for (let i = 0; i < states.length; i++) {
    const s = states[i];
    const startF = Math.max(first, s.frame);
    const endF = Math.min(last, i + 1 < states.length ? states[i + 1].frame : endFrame);
    if (endF <= startF) continue;
    const file = `${String(++n).padStart(5, "0")}.png`;
    if (n === 1 && startF > first) {
      // nothing on screen before the first line: start the stream with an empty frame
      await page.evaluate(() => window.__render.showSubtitle(null, 0));
      await page.screenshot({ path: join(subsDir, "blank.png"), clip, omitBackground: true });
      entries.push(`file 'blank.png'`, `duration ${((startF - first) / fps).toFixed(6)}`);
    }
    await page.evaluate(([t, r]) => window.__render.showSubtitle(t, r), [s.turnIndex, s.revealed] as const);
    await page.screenshot({ path: join(subsDir, file), clip, omitBackground: true });
    entries.push(`file '${file}'`, `duration ${((endF - startF) / fps).toFixed(6)}`);
    if (n % 200 === 0) console.log(`subtitles: ${n} states (${secs()} s)`);
  }
  entries.push(entries[entries.length - 2]); // the concat demuxer needs the last file again
  writeFileSync(concatPath, entries.join("\n") + "\n");
  console.log(`subtitles: ${n} states captured (${secs()} s)`);

  // the translators' credit, top right for the first 8 s, in the reader's subtitle style
  await page.evaluate((text) => {
    window.__render.showSubtitle(null, 0);
    const el = document.createElement("div");
    el.id = "credit";
    el.textContent = text;
    el.className = "cleista-stroke font-semibold text-white";
    Object.assign(el.style, { position: "fixed", top: "24px", right: "30px", fontSize: "18px", opacity: "0.8" });
    document.body.appendChild(el);
  }, translation ? `English: ${translation.attribution}` : "");
  if (translation) await (await page.$("#credit"))!.screenshot({ path: creditPath, omitBackground: true });
}
await browser.close();

// ---------------------------------------------------------------- mux

const mp4 = join(outDir, `${tag}.mp4`);
const inputs = ["-framerate", String(fps), "-i", videoPath, "-i", audioPath];
let filter = "";
let vOut = "0:v";
if (subs) {
  inputs.push("-f", "concat", "-safe", "0", "-i", concatPath);
  filter = `[2:v]format=rgba[s];[0:v][s]overlay=0:${subsTop}:eof_action=pass:format=auto[v1]`;
  vOut = "[v1]";
  if (existsSync(creditPath)) {
    inputs.push("-loop", "1", "-framerate", String(fps), "-t", "8", "-i", creditPath);
    filter +=
      ";[3:v]format=rgba,fade=t=in:st=0:d=0.4:alpha=1,fade=t=out:st=7.4:d=0.6:alpha=1[c]" +
      `;[v1][c]overlay=W-w-30:24:eof_action=pass:format=auto[v2]`;
    vOut = "[v2]";
  }
}
const ff = spawnSync(
  "ffmpeg",
  [
    "-hide_banner", "-loglevel", "error", "-stats", "-y",
    ...inputs,
    ...(filter ? ["-filter_complex", filter, "-map", vOut, "-map", "1:a"] : []),
    "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-pix_fmt", "yuv420p", "-r", String(fps),
    "-c:a", "aac", "-b:a", "256k",
    "-movflags", "+faststart", "-shortest",
    mp4,
  ],
  { stdio: "inherit" }
);
if (ff.status !== 0) process.exit(ff.status ?? 1);
console.log(`${mp4} (${secs()} s)`);

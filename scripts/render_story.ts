/**
 * Offline story render: a part as the reader plays it on auto mode, rendered frame by frame in
 * headless Chromium (render.html, src/render/main.tsx) and muxed with ffmpeg, with the reader's
 * side-by-side subtitles burned in from an ASS file. No real-time capture, so no stutter.
 *
 *   NO_HMR=1 npx vite --port 5287 --host 127.0.0.1   # a dev server for this checkout (no hot reload)
 *   node --experimental-strip-types scripts/render_story.ts 103-ep1-part1 \
 *     --cast 1031:05minori,1032:06haruka [--height replaced|pjsk] [--fps 60] [--from 30 --to 60] [--still 12.5,40] \
 *     [--url http://127.0.0.1:5287] [--out .inspect-tmp/renders] [--no-subs]
 *
 * Output: <out>/<slug>[_<cast>].mp4 (plus the .ass, and video.h264 / audio.wav while it runs), or
 * PNG stills with --still. Subtitle fonts (Noto Sans JP, Inter, like the reader) are read from
 * .inspect-tmp/fonts/.
 *
 * On macOS, Claude Code's sandbox stops Chromium's helper processes from checking in with launchd
 * (MachPortRendezvousServer: Permission denied), so the browser runs with --single-process.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const argv = process.argv.slice(2);
const slug = argv.find((a) => !a.startsWith("--")) ?? "103-ep1-part1";
const opt = (name: string, def?: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : def;
};
const cast = opt("cast", "")!;
/** the cast swap's height mode: "replaced" (the replaced character's hip height) or "pjsk" (the model's own height) */
const castHeight = opt("height", "replaced")!;
const fps = Number(opt("fps", "60"));
const url = opt("url", "http://127.0.0.1:5287")!;
const outDir = resolve(opt("out", ".inspect-tmp/renders")!);
const fromSec = opt("from") !== undefined ? Number(opt("from")) : undefined;
const toSec = opt("to") !== undefined ? Number(opt("to")) : undefined;
const stills = opt("still")?.split(",").map(Number);
const subs = !argv.includes("--no-subs");
const WIDTH = 1920;
const HEIGHT = 1080;
const fontsDir = resolve(".inspect-tmp/fonts");

interface SubtitleLine {
  turnIndex: number;
  start: number;
  end: number;
  speakerJp: string;
  speakerEn: string;
  color: string | null;
  textJp: string;
  textEn: string;
}

mkdirSync(outDir, { recursive: true });
const tag = `${slug}${cast ? "_" + cast.replace(/\d+:/g, "").replace(/,/g, "-") : ""}${castHeight !== "replaced" ? "_h" + castHeight : ""}${fromSec !== undefined || toSec !== undefined ? `_${fromSec ?? 0}-${toSec ?? "end"}` : ""}`;
const videoPath = join(outDir, `${tag}.h264`);
const audioPath = join(outDir, `${tag}.wav`);
for (const p of [videoPath, audioPath]) rmSync(p, { force: true });

const browser = await chromium.launch({
  headless: true,
  args: [...(process.platform === "darwin" ? ["--single-process"] : []), "--use-angle=metal", "--autoplay-policy=no-user-gesture-required"],
});
const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
page.on("console", (m) => {
  if (m.type() === "error" || m.type() === "warning") console.log(`[page ${m.type()}] ${m.text()}`);
});
page.on("pageerror", (e) => console.log(`[page error] ${e.message}`));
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

const q = new URLSearchParams({ slug, cast, castHeight, w: String(WIDTH), h: String(HEIGHT) });
await page.goto(`${url}/render.html?${q}`);
await page.waitForFunction(() => Boolean(window.__render));
const started = Date.now();
const info = await page.evaluate(() => window.__render.prepare());
console.log(`prepared in ${((Date.now() - started) / 1000).toFixed(1)} s: ${info.lines} lines, ${info.totalSec.toFixed(2)} s`);
if (info.undecoded.length) {
  // a voice that doesn't decode would change the line's timing (reading time) and drop its audio
  console.error(`can't decode: ${info.undecoded.join(", ")}`);
  await browser.close();
  process.exit(1);
}
const result = await page.evaluate((o) => window.__render.run(o), { fps, fromSec, toSec, stills });
console.log(`rendered ${result.frames} frames in ${((Date.now() - started) / 1000).toFixed(0)} s`);
await browser.close();

if (stills) process.exit(0);

// ---------------------------------------------------------------- subtitles (the reader's overlay)

const assTime = (s: number) => {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const sec = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
};
/** #rrggbb -> ASS &HBBGGRR& */
const assColor = (hex: string | null) => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? "") ?? ["", "94", "a3", "b8"];
  return `&H${m[3]}${m[2]}${m[1]}&`.toUpperCase();
};
const esc = (s: string) => s.replace(/\\/g, "＼").replace(/[{}]/g, (c) => (c === "{" ? "｛" : "｝")).replace(/\r?\n/g, "\\N");

// App.tsx at 1920x1080: 1cqmin = 10.8 px; .cleista-dialogue-overlay padding 2.5rem 7% 5%, grid
// 1fr 1fr with a 4.2cqmin gap (translation left, Japanese right), 3cqmin text (line-height 1.55,
// at least 3 lines), speaker name above with a 1cqmin x 11rem bar in the character's colour.
const CQ = HEIGHT / 100;
const FONT = 3 * CQ;
const PAD_X = Math.round(WIDTH * 0.07);
const GAP = 4.2 * CQ;
const COL = (WIDTH - 2 * PAD_X - GAP) / 2;
const LINE_H = FONT * 1.55;
const textTop = HEIGHT - HEIGHT * 0.05 - 3 * LINE_H;
const barTop = textTop - 1.2 * CQ - CQ;
const nameTop = barTop - 0.35 * CQ - FONT * 1.25;
const overlayTop = nameTop - 40;
const cols = [PAD_X, PAD_X + COL + GAP];

/** Greedy wrap for Japanese (libass only breaks at spaces), keeping kinsoku characters off a line start. */
function wrapJp(text: string, width: number): string {
  const noStart = "、。，．・：；？！ー」』）】〕〉》ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ…‥～";
  const w = (c: string) => (/[\u0000-\u00ff]/.test(c) ? 0.55 : 1) * FONT;
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let line = "";
    let lw = 0;
    for (const c of para) {
      if (lw + w(c) > width && line && !noStart.includes(c)) {
        out.push(line);
        line = "";
        lw = 0;
      }
      line += c;
      lw += w(c);
    }
    out.push(line);
  }
  return out.join("\n");
}

function writeAss(lines: SubtitleLine[], file: string, credit: string | null) {
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: ${WIDTH}
PlayResY: ${HEIGHT}
WrapStyle: 1
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: En,Inter,${FONT.toFixed(1)},&H00FFFFFF,&H00FFFFFF,&H0A160E0A,&H26000000,0,0,0,0,100,100,0,0,1,2,2.2,7,0,0,0,1
Style: Jp,Noto Sans JP Medium,${FONT.toFixed(1)},&H00FFFFFF,&H00FFFFFF,&H0A160E0A,&H26000000,0,0,0,0,100,100,0,0,1,2,2.2,7,0,0,0,1
Style: Name,Noto Sans JP,${FONT.toFixed(1)},&H00FFFFFF,&H00FFFFFF,&H05160E0A,&H1A000000,-1,0,0,0,100,100,0,0,1,2,1.8,7,0,0,0,1
Style: Shape,Arial,10,&H00FFFFFF,&H00FFFFFF,&HFF000000,&HFF000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
Style: Credit,Inter,${(1.6 * CQ).toFixed(1)},&H40FFFFFF,&H00FFFFFF,&H40160E0A,&H80000000,0,0,0,0,100,100,0,0,1,1.2,0,9,0,30,24,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const ev: string[] = [];
  const first = lines[0]?.start ?? 0;
  const last = lines[lines.length - 1]?.end ?? 0;
  // bg-gradient-to-t from-slate-950/75 via-slate-950/35 to-transparent, as 24 bands
  const bands = 24;
  const gh = HEIGHT - overlayTop;
  for (let i = 0; i < bands; i++) {
    // whole-pixel bands that meet exactly (overlapping edges show as lines)
    const y0 = Math.round(overlayTop + (gh * i) / bands);
    const y1 = Math.round(overlayTop + (gh * (i + 1)) / bands);
    const k = 1 - (i + 0.5) / bands; // 1 at the top, 0 at the bottom
    const a = k > 0.5 ? 0.35 * (1 - (k - 0.5) * 2) : 0.35 + (0.75 - 0.35) * (1 - k * 2);
    const alpha = Math.round((1 - a) * 255).toString(16).padStart(2, "0").toUpperCase();
    ev.push(
      `Dialogue: 0,${assTime(first)},${assTime(last)},Shape,,0,0,0,,{\\pos(0,${y0})\\p1\\c&H170602&\\1a&H${alpha}&\\bord0\\shad0}m 0 0 l ${WIDTH} 0 ${WIDTH} ${y1 - y0} 0 ${y1 - y0}{\\p0}`
    );
  }
  const barW = Math.min(11 * 16, 15 * (WIDTH / 100));
  for (const l of lines) {
    const s = assTime(l.start);
    const e = assTime(l.end);
    const sides: [string, string, string, number][] = [
      [l.speakerEn, l.textEn, "En", cols[0]],
      [l.speakerJp, wrapJp(l.textJp, COL), "Jp", cols[1]],
    ];
    for (const [speaker, text, style, x] of sides) {
      const mr = Math.round(WIDTH - x - COL);
      if (speaker) {
        ev.push(`Dialogue: 2,${s},${e},Name,,${Math.round(x)},${mr},${Math.round(nameTop)},,${esc(speaker)}`);
        ev.push(
          `Dialogue: 1,${s},${e},Shape,,0,0,0,,{\\pos(${x.toFixed(1)},${barTop.toFixed(1)})\\p1\\c${assColor(l.color)}\\bord0\\shad1\\4a&HB0&}m 5 0 l ${barW - 5} 0 b ${barW + 1} 0 ${barW + 1} ${CQ.toFixed(1)} ${barW - 5} ${CQ.toFixed(1)} l 5 ${CQ.toFixed(1)} b -1 ${CQ.toFixed(1)} -1 0 5 0{\\p0}`
        );
      }
      ev.push(`Dialogue: 2,${s},${e},${style},,${Math.round(x)},${mr},${Math.round(textTop)},,${esc(text)}`);
    }
  }
  if (credit) ev.push(`Dialogue: 3,${assTime(first)},${assTime(Math.min(last, first + 8))},Credit,,0,0,0,,{\\fad(400,600)}${esc(credit)}`);
  writeFileSync(file, head + ev.join("\n") + "\n");
}

const assPath = join(outDir, `${tag}.ass`);
const origin = fromSec ?? 0;
const shifted = result.lines
  .map((l) => ({ ...l, start: l.start - origin, end: l.end - origin }))
  .filter((l) => l.end > 0)
  .map((l) => ({ ...l, start: Math.max(0, l.start) }));
const credit = result.translation ? `English: ${result.translation.attribution}` : null;
writeAss(shifted, assPath, credit);

// ---------------------------------------------------------------- mux

const mp4 = join(outDir, `${tag}.mp4`);
const vf = subs ? [`ass=${assPath.replace(/([:\\'])/g, "\\$1")}:fontsdir=${fontsDir.replace(/([:\\'])/g, "\\$1")}`] : [];
const ff = spawnSync(
  "ffmpeg",
  [
    "-hide_banner", "-y",
    "-framerate", String(fps), "-i", videoPath,
    "-i", audioPath,
    ...(vf.length ? ["-vf", vf[0]] : []),
    "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-pix_fmt", "yuv420p", "-r", String(fps),
    "-c:a", "aac", "-b:a", "256k",
    "-movflags", "+faststart", "-shortest",
    mp4,
  ],
  { stdio: "inherit" }
);
if (ff.status !== 0) process.exit(ff.status ?? 1);
if (existsSync(mp4)) console.log(mp4);

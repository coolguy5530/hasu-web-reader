// The gacha trailer's own sound: each cut's stretch of its take's recorded audio (takes/<take>/sound.webm, the page's
// AudioContext as gacha-takes.mjs tapped it) laid at the cut's place, with short fades at the cuts, as one WAV.
//   node capture/gacha-sound.mjs <out.wav> <seconds>       (render.mjs --comp GachaTrailer --sound runs it)
// A take's audio and its frames share the wall clock: the clip's second c is the audio's c + t0 - audioStartWall.
// On the fixed 120 BPM grid only (a music track replaces this sound rather than going under it).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.TRAILER_NAME ||= "trailer156";
const { OUT } = await import("./common.mjs");
const here = dirname(fileURLToPath(import.meta.url));
const [out, durArg] = process.argv.slice(2);
const dur = Number(durArg);
if (!out || !(dur > 0 && dur < 300)) throw new Error("usage: gacha-sound.mjs <out.wav> <seconds>");

// cuts.ts and the sections' lengths, bundled (they import each other without extensions, as Remotion's bundler allows)
const tmp = join(OUT, "tmp");
mkdirSync(tmp, { recursive: true });
const bundle = join(tmp, "gacha-cuts.mjs");
await build({
  stdin: { contents: 'export { CUTS } from "./src/gacha/cuts"; export { GACHA_SECTIONS } from "./src/gacha/beats";', resolveDir: join(here, ".."), loader: "ts" },
  bundle: true, format: "esm", platform: "node", outfile: bundle, logLevel: "warning",
});
const { CUTS, GACHA_SECTIONS } = await import(pathToFileURL(bundle).href + `?t=${Date.now()}`);

const SEC_PER_BEAT = 0.5;
const marks = JSON.parse(readFileSync(join(OUT, "public", "clips", "marks.json"), "utf8"));
const inputs = [];
const chains = [];
let beat = 0;
for (const s of GACHA_SECTIONS) {
  for (const c of CUTS[s.id] ?? []) {
    const vol = c.vol ?? 1;
    const dir = join(OUT, "takes", c.clip);
    const webm = join(dir, "sound.webm");
    const startWall = existsSync(join(dir, "sound.json")) ? JSON.parse(readFileSync(join(dir, "sound.json"), "utf8")).audioStartWall : null;
    if (!vol || !existsSync(webm) || !startWall || !marks[c.clip]?.t0) continue;
    const at = (beat + c.at) * SEC_PER_BEAT;
    const len = (c.until - c.at) * SEC_PER_BEAT;
    let src = c.from + marks[c.clip].t0 - startWall;
    // audio that began after this stretch's start: the gap stays silent
    const lead = Math.max(0, -src);
    src = Math.max(0, src);
    const l = len - lead;
    if (l <= 0.05) continue;
    const d = Math.round((at + lead) * 1000);
    const k = inputs.length / 2;
    inputs.push("-i", webm);
    chains.push(`[${k}:a]atrim=start=${src.toFixed(3)}:duration=${l.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,` +
      `afade=t=in:d=0.03,afade=t=out:st=${Math.max(0, l - 0.08).toFixed(3)}:d=0.08,volume=${vol},adelay=${d}|${d}[a${k}]`);
  }
  beat += s.beats;
}
if (!chains.length) throw new Error("no cut has sound");
const n = chains.length;
const mix = `${chains.join(";")};${Array.from({ length: n }, (_, i) => `[a${i}]`).join("")}amix=inputs=${n}:normalize=0:dropout_transition=0,` +
  `afade=t=out:st=${(dur - 1.5).toFixed(3)}:d=1.5,alimiter=limit=0.95,apad=whole_dur=${dur.toFixed(3)},atrim=duration=${dur.toFixed(3)}[out]`;
// bounded (-t, -fs): an unbounded apad once wrote a 394 GB WAV
execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...inputs, "-filter_complex", mix, "-map", "[out]", "-ac", "2", "-ar", "48000",
  "-t", dur.toFixed(3), "-fs", "100M", out], { stdio: "inherit" });
console.log(`sound: ${n} stretches -> ${out}`);

// The gacha trailer's soundtrack, from the game's own files in the local store (the main checkout's public/assets/gacha/,
// docs/gacha.md "Sound"): its BGMs under the sections (the top screen's for the banners and from the exchange on, the
// animation's for the pull, the result's for the results), looped at their loop points, crossfaded at the changes,
// faded out over the end card; the LR's start and get voices where the page played them (the pull take's events.json),
// the BGM ducked under them; the card page's ガチャ 2 voice, its first sentence, where the cursor clicks it.
//   node capture/gacha-sound.mjs <out.wav> <seconds>       (render.mjs --comp GachaTrailer --sound runs it)
// The mix is the game's (docs/gacha.md "The mix"): each BGM at its sheet's AcbVolume (sound.json), a mono voice at
// 0.707 a channel; the BGM ducks to ×0.7 under a VO_system voice (the card page), and, the user's call (2026-12-21),
// to ×0.2 under the LR's voices so they carry over the cut-in and its movie. The whole is then raised to -1 dBFS peak.
// On the fixed 120 BPM grid only (a music track replaces this sound).
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

process.env.TRAILER_NAME ||= "trailer156";
const { OUT } = await import("./common.mjs");
const here = dirname(fileURLToPath(import.meta.url));
const [out, durArg] = process.argv.slice(2);
const dur = Number(durArg);
if (!out || !(dur > 0 && dur < 300)) throw new Error("usage: gacha-sound.mjs <out.wav> <seconds>");
const STORE = process.env.HASU_STORE ?? join(homedir(), "github", "hasu-web-reader", "public", "assets", "gacha");

// cuts.ts, the sections' lengths and the soundtrack's plan, bundled (extensionless imports, as Remotion's bundler allows)
const tmp = join(OUT, "tmp");
mkdirSync(tmp, { recursive: true });
const bundle = join(tmp, "gacha-cuts.mjs");
await build({
  stdin: { contents: 'export { CUTS, SOUND } from "./src/gacha/cuts"; export { GACHA_SECTIONS } from "./src/gacha/beats";', resolveDir: join(here, ".."), loader: "ts" },
  bundle: true, format: "esm", platform: "node", outfile: bundle, logLevel: "warning",
});
const { CUTS, SOUND, GACHA_SECTIONS } = await import(pathToFileURL(bundle).href + `?t=${Date.now()}`);

const SEC = 0.5; // seconds a beat
const sec = {};
let b = 0;
for (const s of GACHA_SECTIONS) { sec[s.id] = { start: b * SEC, end: (b + s.beats) * SEC }; b += s.beats; }
const marks = JSON.parse(readFileSync(join(OUT, "public", "clips", "marks.json"), "utf8"));
const soundJson = JSON.parse(readFileSync(join(STORE, "sound.json"), "utf8"));

/** Where (trailer seconds) a moment of a take (seconds into its clip) is shown, or null if no cut shows it. */
function shown(clip, t) {
  for (const s of GACHA_SECTIONS) for (const c of CUTS[s.id] ?? []) {
    if (c.clip !== clip) continue;
    const a = sec[s.id].start + c.at * SEC, len = (c.until - c.at) * SEC;
    if (t >= c.from && t < c.from + len) return a + (t - c.from);
  }
  return null;
}
/** A take's logged event (events.json, wall clock) in its clip's seconds. */
function events(clip) {
  const ev = JSON.parse(readFileSync(join(OUT, "takes", clip, "events.json"), "utf8"));
  return ev.map((e) => ({ ...e, t: e.t - marks[clip].t0 }));
}

// every stream padded to the trailer's length before it's mixed: amix with streams that end at different times sometimes
// ended the whole mix with the first BGM (at 12.4 s; 2 of 4 runs on 2026-12-21)
const PAD = `,apad=whole_dur=${dur.toFixed(3)},atrim=duration=${dur.toFixed(3)}`;
const inputs = [];
const input = (file) => (inputs.push("-i", file), inputs.length / 2 - 1);
const chains = [];
const mixIn = [];

// the BGMs: each from its start, looped, crossfaded with the next over SOUND.xfade s
const xf = SOUND.xfade;
SOUND.bgm.forEach((seg, i) => {
  const info = soundJson.bgm[seg.bgm];
  const a = sec[seg.from].start, z = sec[seg.to].end;
  const t0 = i ? a - xf / 2 : 0;
  const t1 = i < SOUND.bgm.length - 1 ? z + xf / 2 : dur;
  const len = t1 - t0;
  const [ls, le] = info.loop;
  const reps = Math.max(0, Math.ceil((len - le) / (le - ls)));
  const k = input(join(STORE, "sound", `${seg.bgm}.webm`));
  const parts = 1 + reps;
  let c = `[${k}:a]aresample=48000,asplit=${parts}${Array.from({ length: parts }, (_, j) => `[b${i}p${j}]`).join("")};[b${i}p0]atrim=0:${le},asetpts=PTS-STARTPTS[b${i}q0]`;
  for (let j = 1; j < parts; j++) c += `;[b${i}p${j}]atrim=${ls}:${le},asetpts=PTS-STARTPTS[b${i}q${j}]`;
  c += `;${Array.from({ length: parts }, (_, j) => `[b${i}q${j}]`).join("")}concat=n=${parts}:v=0:a=1,atrim=0:${len.toFixed(3)},asetpts=PTS-STARTPTS,volume=${info.vol}`;
  if (i) c += `,afade=t=in:d=${xf}`;
  if (i < SOUND.bgm.length - 1) c += `,afade=t=out:st=${(len - xf).toFixed(3)}:d=${xf}`;
  else c += `,afade=t=out:st=${(sec[SOUND.fadeFrom].start - t0).toFixed(3)}:d=${(dur - sec[SOUND.fadeFrom].start).toFixed(3)}`;
  const d = Math.round(t0 * 1000);
  chains.push(`${c},adelay=${d}|${d}${PAD}[bgm${i}]`);
});

// the voices: the LR's two where the page played them; the card page's where it was clicked
const ducks = [];
// which logged start is which voice: by its file when the log has it, else by its length (the files' own)
const probeDur = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f], { encoding: "utf8" }));
const voiceDur = { 1: probeDur(join(STORE, "voice", `${SOUND.lr.series}_1.webm`)), 2: probeDur(join(STORE, "voice", `${SOUND.lr.series}_2.webm`)) };
const whichVoice = (e) => {
  if (e.url) return e.url.includes(`/voice/${SOUND.lr.series}_1.`) ? 1 : e.url.includes(`/voice/${SOUND.lr.series}_2.`) ? 2 : 0;
  return Math.abs(e.dur - voiceDur[1]) < 0.02 ? 1 : Math.abs(e.dur - voiceDur[2]) < 0.02 ? 2 : 0;
};
// (only within the LR's own cut, the one with its movies: an SR's voice can be about as long as its start voice)
const lrCut = CUTS[SOUND.lr.until].find((c) => c.clip === SOUND.lr.clip && c.movies);
const lr = events(SOUND.lr.clip).filter((e) => e.ev === "start" && e.t >= lrCut.from && whichVoice(e));
if (lr.length !== 2) throw new Error(`expected the LR's two voices in the take's log, found ${lr.length}`);
for (const e of lr) {
  const which = whichVoice(e);
  const at = shown(SOUND.lr.clip, e.t);
  if (at === null) { console.warn(`voice ${which} at ${e.t.toFixed(2)} s of the take isn't in a cut`); continue; }
  // the get voice: to its first line's end (SOUND.lr.getLine), faded out over 0.15 s into that pause
  let end = Math.min(sec[SOUND.lr.until].end, at + e.dur);
  let fade = 0.6;
  if (which === 2 && SOUND.lr.getLine) {
    const file = join(STORE, "voice", `${SOUND.lr.series}_2.webm`);
    const { minSpeech, pause } = SOUND.lr.getLine;
    const log = execFileSync("sh", ["-c", `ffmpeg -nostats -t 20 -i "${file}" -af silencedetect=noise=-38dB:d=${pause} -f null - 2>&1 | grep silence_start`], { encoding: "utf8" });
    const lineEnd = [...log.matchAll(/silence_start: ([\d.]+)/g)].map((m) => Number(m[1])).find((t) => t >= minSpeech);
    if (lineEnd === undefined) throw new Error("no pause after the get voice's first line");
    end = Math.min(end, at + lineEnd + 0.1);
    fade = 0.15;
    console.log(`LR get voice: first line ends ${lineEnd.toFixed(2)} s into the file`);
  }
  const len = end - at;
  const k = input(join(STORE, "voice", `${SOUND.lr.series}_${which}.webm`));
  const d = Math.round(at * 1000);
  chains.push(`[${k}:a]aresample=48000,atrim=0:${len.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=out:st=${Math.max(0, len - fade).toFixed(3)}:d=${fade},` +
    `pan=stereo|c0=0.707*c0|c1=0.707*c0,volume=VOICES,adelay=${d}|${d}${PAD}[v${k}]`);
  mixIn.push(`[v${k}]`);
  // the BGM stays down from the start voice through the cut-in and the whole get movie, to the section's end
  if (which === 1) ducks.push([at, sec[SOUND.lr.until].end, SOUND.lr.duck]);
  console.log(`LR voice ${which}: take ${e.t.toFixed(2)} s -> trailer ${at.toFixed(2)}-${end.toFixed(2)} s`);
}
{
  const cv = SOUND.cardVoice;
  const at = shown(cv.clip, marks[cv.clip].marks.find((m) => m.label === cv.mark).t + cv.lag);
  const file = join(STORE, "voice", `${cv.series}_${cv.n}.webm`);
  // the first sentence: up to the first pause longer than cv.pause s (0.35 by default) after the voice starts (bounded)
  const log = execFileSync("sh", ["-c", `ffmpeg -nostats -i "${file}" -af silencedetect=noise=-38dB:d=${cv.pause ?? 0.35} -f null - 2>&1 | grep silence_`], { encoding: "utf8" });
  const starts = [...log.matchAll(/silence_start: ([\d.]+)/g)].map((m) => Number(m[1]));
  const ends = [...log.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  const onset = ends.length && starts[0] < 0.05 ? ends[0] : 0;
  const stop = Math.min(6, starts.find((s) => s > onset + 0.3) ?? 6);
  const len = stop + 0.08;
  const k = input(file);
  const d = Math.round(at * 1000);
  chains.push(`[${k}:a]aresample=48000,atrim=0:${len.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=out:st=${(len - 0.08).toFixed(3)}:d=0.08,` +
    `pan=stereo|c0=0.707*c0|c1=0.707*c0,volume=VOICES,adelay=${d}|${d}${PAD}[cv]`);
  mixIn.push("[cv]");
  ducks.push([at + onset, at + stop, cv.duck]);
  console.log(`card voice: trailer ${at.toFixed(2)} s, first sentence ${onset.toFixed(2)}-${stop.toFixed(2)} s of the file`);
}

// the BGM bus, ducked: down over 0.3 s before a voice, back over 0.3 s after it (the game's ReactTable)
const r = 0.3;
const gain = ducks.map(([a, z, g]) => `(1-${1 - g}*clip((t-${(a - r).toFixed(3)})/${r},0,1)*clip((${(z + r).toFixed(3)}-t)/${r},0,1))`).join("*") || "1";
const nb = SOUND.bgm.length;
chains.push(`${Array.from({ length: nb }, (_, i) => `[bgm${i}]`).join("")}amix=inputs=${nb}:normalize=0:duration=first,volume='${gain}':eval=frame[bgm]`);
const mixAll = `${chains.join(";")};[bgm]${mixIn.join("")}amix=inputs=${1 + mixIn.length}:normalize=0:duration=first,` +
  `apad=whole_dur=${dur.toFixed(3)},atrim=duration=${dur.toFixed(3)}[mix]`;

// bounded (-t, -fs): an unbounded apad once wrote a 394 GB WAV
const mixdown = (file, voices) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...inputs, "-filter_complex", mixAll.replaceAll("VOICES", String(voices)),
  "-map", "[mix]", "-ac", "2", "-ar", "48000", "-c:a", "pcm_f32le", "-t", dur.toFixed(3), "-fs", "200M", file], { stdio: "inherit" });
const raw = join(tmp, "soundtrack-raw.wav");
mixdown(raw, 1);
// SOUND_STEMS=1: the ducked BGM alone too (<out>-bgm.wav, the voices at 0, the same gain), for checking the ducking
const stems = !!process.env.SOUND_STEMS;
const bgmStem = join(tmp, "soundtrack-bgm-raw.wav");
if (stems) mixdown(bgmStem, 0);
const peak = Number(/max_volume: (-?[\d.]+) dB/.exec(execFileSync("sh", ["-c", `ffmpeg -nostats -i "${raw}" -af volumedetect -f null - 2>&1`], { encoding: "utf8" }))[1]);
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", raw, "-af", `volume=${(-1 - peak).toFixed(2)}dB`, "-c:a", "pcm_s16le", "-t", dur.toFixed(3), "-fs", "100M", out], { stdio: "inherit" });
if (stems) execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", bgmStem, "-af", `volume=${(-1 - peak).toFixed(2)}dB`, "-c:a", "pcm_s16le", "-t", dur.toFixed(3), "-fs", "100M", out.replace(/\.wav$/, "-bgm.wav")], { stdio: "inherit" });
console.log(`soundtrack: ${nb} BGM stretches, ${mixIn.length} voices, raised ${(-1 - peak).toFixed(1)} dB -> ${out}`);

// The character viewer trailer's soundtrack, from the game's own files in the local store (the main checkout's
// public/assets/), as the gacha trailer's (the user, 2026-12-24: "the same gacha audio"): the gacha top screen's BGM
// (bgm_gacha_home_0001) under the whole trailer, looped at its loop points, faded out over the end card; her voice line
// in Light & voice where the take played it, the BGM ducked under it; the live's song under "Change it while it plays",
// from where the take had it (its `song` mark), the BGM crossfaded out into it and back after, so the song carries
// straight through the shot and stage changes.
//   node capture/sound.mjs <out.wav> <seconds>       (render.mjs --sound runs it)
// The mix as the gacha trailer's (capture/gacha-sound.mjs on trailer/gacha): the BGM at its sheet's AcbVolume
// (gacha/sound.json), a mono voice at 0.707 a channel, the BGM ducked to x0.3 under the voice; the whole raised to -1 dBFS.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { OUT } from "./common.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const [out, durArg] = process.argv.slice(2);
const dur = Number(durArg);
if (!out || !(dur > 0 && dur < 300)) throw new Error("usage: sound.mjs <out.wav> <seconds>");
const STORE = process.env.HASU_STORE ?? join(homedir(), "github", "hasu-web-reader", "public", "assets");

/** What plays where. */
const SOUND = {
  bgm: { file: "gacha/sound/bgm_gacha_home_0001.webm", sheet: "bgm_gacha_home_0001" },
  /** Her first story line in Light & voice: the take's line-0 click (its mark is 0.25 s after the click), the file the page played (from 0, 5.15 s: probed 2026-12-24). */
  voice: { file: "story/voice/vo_adv_10300101_0001_m1031_01@kaho.webm", mark: 22.6, lag: -0.25, len: 5.15, duck: 0.3 },
  /** The live's song: Fushigi to Kimi to Library in fes-20260330, its start in the live's audio (the setlist's). */
  song: { file: "live/fes-20260330/audio.m4a", songStart: 1657.95, fade: 0.8, gain: 0.35 }, // (the live's mastered song is ~11 dB over the BGM at its sheet volume: down 9 dB to sit with it and the voice)
};

// the sections' lengths and the clips' moments, bundled (extensionless imports, as Remotion's bundler allows)
const tmp = join(OUT, "tmp");
mkdirSync(tmp, { recursive: true });
const bundle = join(tmp, "trailer-plan.mjs");
await build({
  stdin: {
    contents: 'export { SECTIONS } from "./src/beats"; export { CLIPS } from "./src/clips";',
    resolveDir: join(here, ".."), loader: "ts",
  },
  bundle: true, format: "esm", platform: "node", outfile: bundle, logLevel: "warning",
});
const { SECTIONS, CLIPS } = await import(pathToFileURL(bundle).href + `?t=${Date.now()}`);

const SEC = 0.5; // a beat (s), on the fixed 120 BPM grid
const sec = {};
let b = 0;
for (const s of SECTIONS) {
  sec[s.id] = { start: b * SEC, end: (b + s.beats) * SEC };
  b += s.beats;
}
const sheet = JSON.parse(readFileSync(join(STORE, "gacha", "sound.json"), "utf8")).bgm[SOUND.bgm.sheet];

// every stream padded to the trailer's length before it's mixed (amix of streams that end at different times once
// ended the whole mix early: the gacha trailer, 2026-12-21)
const PAD = `apad=whole_dur=${dur.toFixed(3)},atrim=duration=${dur.toFixed(3)}`;
const chains = [];

// the BGM: from its start, then its loop over and over, at its sheet's volume, faded out over the end card
{
  const [ls, le] = sheet.loop;
  const reps = Math.max(0, Math.ceil((dur - le) / (le - ls)));
  const parts = 1 + reps;
  let c = `[0:a]aresample=48000,asplit=${parts}${Array.from({ length: parts }, (_, j) => `[p${j}]`).join("")};[p0]atrim=0:${le},asetpts=PTS-STARTPTS[q0]`;
  for (let j = 1; j < parts; j++) c += `;[p${j}]atrim=${ls}:${le},asetpts=PTS-STARTPTS[q${j}]`;
  c += `;${Array.from({ length: parts }, (_, j) => `[q${j}]`).join("")}concat=n=${parts}:v=0:a=1,atrim=0:${dur.toFixed(3)},asetpts=PTS-STARTPTS,volume=${sheet.vol}`;
  c += `,afade=t=out:st=${sec.end.start.toFixed(3)}:d=${(dur - sec.end.start).toFixed(3)}`;
  chains.push(`${c},${PAD}[bgm0]`);
}

// her voice line: where the take's click lands in Light & voice (its second clip: from line0 - 0.5 at beat 16, 1x)
const L = CLIPS.light;
const voiceAt = sec.lightVoice.start + 16 * SEC + (SOUND.voice.mark + SOUND.voice.lag - (L.line0 - 0.5));
{
  const d = Math.round(voiceAt * 1000);
  chains.push(`[1:a]aresample=48000,atrim=0:${SOUND.voice.len},asetpts=PTS-STARTPTS,afade=t=out:st=${(SOUND.voice.len - 0.08).toFixed(3)}:d=0.08,` +
    `pan=stereo|c0=0.707*c0|c1=0.707*c0,adelay=${d}|${d},${PAD}[voice]`);
}

// the live's song: the lives section plays the take's last (section's length) seconds at 1x (src/sections/Lives.tsx
// LIVES_FROM), and the take's song mark says where the song was
const C = CLIPS.customize;
const LIVES_FROM = C.end - (sec.lives.end - sec.lives.start);
const songAt = C.song.at + (LIVES_FROM - C.song.t); // song time at the section's first frame
const livesLen = sec.lives.end - sec.lives.start;
const f = SOUND.song.fade;
let songInput = [];
{
  const from = SOUND.song.songStart + songAt - f; // a fade's worth early, so it's up as the section starts
  const len = livesLen + 2 * f;
  const d = Math.round((sec.lives.start - f) * 1000);
  songInput = ["-ss", from.toFixed(3), "-t", len.toFixed(3), "-i", join(STORE, SOUND.song.file)]; // (seeked on the input: trimming the decoded 28 min was slow, and came out silent)
  chains.push(`[2:a]aresample=48000,asetpts=PTS-STARTPTS,volume=${SOUND.song.gain},` +
    `afade=t=in:d=${f},afade=t=out:st=${(len - f).toFixed(3)}:d=${f},adelay=${d}|${d},${PAD}[song]`);
}

// the BGM ducked: down under the voice (0.3 s each side, the game's ReactTable), out under the song (crossfaded)
const r = 0.3;
const dip = (a, z, g, ramp) => `(1-${1 - g}*clip((t-${(a - ramp).toFixed(3)})/${ramp},0,1)*clip((${(z + ramp).toFixed(3)}-t)/${ramp},0,1))`;
const gain = [dip(voiceAt, voiceAt + SOUND.voice.len, SOUND.voice.duck, r), dip(sec.lives.start, sec.lives.end, 0, f)].join("*");
chains.push(`[bgm0]volume='${gain}':eval=frame[bgm]`);
const mix = `${chains.join(";")};[bgm][voice][song]amix=inputs=3:normalize=0:duration=first,${PAD}[mix]`;

const inputs = ["-i", join(STORE, SOUND.bgm.file), "-i", join(STORE, SOUND.voice.file), ...songInput];
// bounded (-t, -fs): an unbounded apad once wrote a 394 GB WAV
const raw = join(tmp, "soundtrack-raw.wav");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...inputs, "-filter_complex", mix, "-map", "[mix]", "-ac", "2", "-ar", "48000",
  "-c:a", "pcm_f32le", "-t", dur.toFixed(3), "-fs", "200M", raw], { stdio: "inherit" });
const peak = Number(/max_volume: (-?[\d.]+) dB/.exec(execFileSync("sh", ["-c", `ffmpeg -nostats -i "${raw}" -af volumedetect -f null - 2>&1`], { encoding: "utf8" }))[1]);
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", raw, "-af", `volume=${(-1 - peak).toFixed(2)}dB`, "-c:a", "pcm_s16le",
  "-t", dur.toFixed(3), "-fs", "100M", out], { stdio: "inherit" });
console.log(`soundtrack: voice at ${voiceAt.toFixed(2)} s; song ${songAt.toFixed(2)} s in, under ${sec.lives.start}-${sec.lives.end} s; raised ${(-1 - peak).toFixed(1)} dB -> ${out}`);

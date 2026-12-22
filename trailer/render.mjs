// Render the trailer, holding the shared heavy-browser lock (Remotion runs a headless Chrome).
//   node render.mjs                         -> trailer161/trailer.mp4 + trailer-preview-360p.mp4 (silent)
//   node render.mjs --props music.json      -> the same, cut to the track's beat and with the track muxed in (README.md)
//   node render.mjs --still 450,900         -> frames as trailer161/stills/f450.png ...
//   node render.mjs --comp GachaTrailer --captions-only   -> its captions alone (frames-captions/), for caption_check.py
//   node render.mjs --reuse-frames          -> encode the last render's frames again, without drawing them
//   node render.mjs --comp GachaTrailer     -> the gacha trailer, in trailer156/ (src/gacha/); --sound adds its
//                                              in-game sound under the cuts (capture/gacha-sound.mjs) as trailer-sound.mp4
// Outputs go to ~/.cache/hasu-web-reader/<trailer>/ (never into git).
//
// This Mac's security policy kills Remotion's own bundled binaries (its ffmpeg, ffprobe and compositor exit with
// SIGKILL), so Remotion only draws the frames (an image sequence, videos decoded in the browser by @remotion/media) and
// the system ffmpeg encodes them and muxes the music.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { holdHeavyLock } from "../scripts/heavy_lock.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const FPS = 30;
const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
// which composition: the character viewer's (Trailer, trailer161/) or the gacha's (GachaTrailer, trailer156/)
const comp = opt("--comp") ?? "Trailer";
const NAME = process.env.TRAILER_NAME ?? (comp === "GachaTrailer" ? "trailer156" : "trailer161");
const OUT = join(homedir(), ".cache", "hasu-web-reader", NAME);
const PUBLIC = process.env.TRAILER_PUBLIC ?? join(OUT, "public");
// remotion.config.ts reads it: each trailer's clips are in its own folder
process.env.TRAILER_PUBLIC = PUBLIC;
const propsFile = opt("--props");
const still = opt("--still");
const out = opt("--out") ?? join(OUT, "trailer.mp4");
const bin = join(here, "node_modules", ".bin", "remotion");
const propArgs = propsFile ? [`--props=${propsFile}`] : [];
const music = propsFile ? JSON.parse(readFileSync(propsFile, "utf8")).music ?? null : null;

await holdHeavyLock();
// --captions-only: the gacha trailer's captions and overlays alone, as frames in frames-captions/, for
// capture/caption_check.py to hold every caption of the last render against
if (args.includes("--captions-only")) {
  const dir = join(OUT, "frames-captions");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(OUT, "tmp"), { recursive: true });
  const props = join(OUT, "tmp", "captions-only.json");
  writeFileSync(props, JSON.stringify({ music, captionsOnly: true }));
  execFileSync(bin, ["render", "src/index.ts", comp, dir, "--sequence", "--image-format=jpeg", "--jpeg-quality=95", `--props=${props}`], { cwd: here, stdio: "inherit" });
  process.exit(0);
}
if (still) {
  mkdirSync(join(OUT, "stills"), { recursive: true });
  for (const fr of still.split(",")) {
    execFileSync(bin, ["still", "src/index.ts", comp, join(OUT, "stills", `f${fr}.png`), `--frame=${fr}`, ...propArgs], { cwd: here, stdio: "inherit" });
  }
  process.exit(0);
}

const frames = join(OUT, "frames");
// --reuse-frames: encode the last render's frames again (after a refix, or for the sound version only)
if (!args.includes("--reuse-frames")) {
  rmSync(frames, { recursive: true, force: true });
  execFileSync(bin, ["render", "src/index.ts", comp, frames, "--sequence", "--image-format=jpeg", "--jpeg-quality=95", ...propArgs],
    { cwd: here, stdio: "inherit" });
  // the gacha trailer: frames with a dropped-out telop drawn again on their own (capture/refix.mjs)
  if (comp === "GachaTrailer") execFileSync("node", [join(here, "capture", "refix.mjs"), comp, frames, ...(propsFile ? [propsFile] : [])], { cwd: here, stdio: "inherit" });
}
const pattern = join(frames, "element-%04d.jpeg");
if (!existsSync(join(frames, "element-0000.jpeg"))) throw new Error(`no frames in ${frames}`);

const n = execFileSync("sh", ["-c", `ls "${frames}" | wc -l`], { encoding: "utf8" }).trim();
const dur = Number(n) / FPS;
if (!(dur > 10 && dur < 300)) throw new Error(`odd length ${dur} s`);
// every output bounded (-t, -fs): an unbounded ffmpeg once filled the disk
const enc = ["-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
if (music) {
  const src = isAbsolute(music.src) ? music.src : join(PUBLIC, music.src);
  const start = music.beats?.length ? music.beats[0] : music.offset ?? 0;
  const fade = music.fadeOut ?? 2;
  const vol = music.volume ?? 0.9;
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", pattern, "-ss", String(start), "-i", src,
    "-filter_complex", `[1:a]volume=${vol},afade=t=out:st=${(dur - fade).toFixed(3)}:d=${fade},apad=whole_dur=${dur.toFixed(3)},atrim=duration=${dur.toFixed(3)},asetpts=N/SR/TB[a]`,
    "-map", "0:v", "-map", "[a]", ...enc, "-c:a", "aac", "-b:a", "256k", "-t", dur.toFixed(3), "-fs", "1500M", out], { stdio: "inherit" });
} else {
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", pattern, ...enc, "-t", dur.toFixed(3), "-fs", "1500M", out], { stdio: "inherit" });
}
// the 640x360 preview
const preview = out.replace(/\.mp4$/, "-preview-360p.mp4");
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", out, "-vf", "scale=640:360:flags=lanczos", "-c:v", "libx264", "-crf", "24",
  "-preset", "medium", ...(music ? ["-c:a", "aac", "-b:a", "128k"] : []), "-movflags", "+faststart", "-t", dur.toFixed(3), "-fs", "200M", preview], { stdio: "inherit" });
console.log(`wrote ${out} and ${preview} (${dur.toFixed(2)} s)`);
// the gacha trailer with its own sound: the takes' recorded audio laid under the cuts (capture/gacha-sound.mjs)
if (args.includes("--sound") && comp === "GachaTrailer" && !music) {
  const bed = join(OUT, "sound-bed.wav");
  execFileSync("node", [join(here, "capture", "gacha-sound.mjs"), bed, dur.toFixed(3)], { cwd: here, stdio: "inherit", env: { ...process.env, TRAILER_NAME: NAME } });
  const withSound = out.replace(/\.mp4$/, "-sound.mp4");
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", out, "-i", bed, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "256k",
    "-t", dur.toFixed(3), "-fs", "1500M", withSound], { stdio: "inherit" });
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", withSound, "-vf", "scale=640:360:flags=lanczos", "-c:v", "libx264", "-crf", "24", "-preset", "medium",
    "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-t", dur.toFixed(3), "-fs", "200M", withSound.replace(/\.mp4$/, "-preview-360p.mp4")], { stdio: "inherit" });
  console.log(`wrote ${withSound}`);
}

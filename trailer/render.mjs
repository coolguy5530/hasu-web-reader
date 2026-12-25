// Render the trailer, holding the shared heavy-browser lock (Remotion runs a headless Chrome).
//   node render.mjs                         -> trailer161/trailer.mp4 + trailer-preview-360p.mp4 (silent)
//   node render.mjs --props music.json      -> the same, cut to the track's beat and with the track muxed in (README.md)
//   node render.mjs --still 450,900         -> frames as trailer161/stills/f450.png ...
// Outputs go to ~/.cache/hasu-web-reader/trailer161/ (never into git).
//
// This Mac's security policy kills Remotion's own bundled binaries (its ffmpeg, ffprobe and compositor exit with
// SIGKILL), so Remotion only draws the frames (an image sequence, videos decoded in the browser by @remotion/media) and
// the system ffmpeg encodes them and muxes the music.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { holdHeavyLock } from "../scripts/heavy_lock.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(homedir(), ".cache", "hasu-web-reader", "trailer161");
const PUBLIC = process.env.TRAILER_PUBLIC ?? join(OUT, "public");
const FPS = 30;
const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const propsFile = opt("--props");
const still = opt("--still");
const out = opt("--out") ?? join(OUT, "trailer.mp4");
const bin = join(here, "node_modules", ".bin", "remotion");
const propArgs = propsFile ? [`--props=${propsFile}`] : [];
const music = propsFile ? JSON.parse(readFileSync(propsFile, "utf8")).music ?? null : null;
// --sound: the game's own sound under it (capture/sound.mjs: the gacha BGM, her voice line, the live's song), muxed in;
// the silent cut is written beside it (<out>-silent.mp4)
const sound = args.includes("--sound");

await holdHeavyLock();
if (still) {
  mkdirSync(join(OUT, "stills"), { recursive: true });
  for (const fr of still.split(",")) {
    execFileSync(bin, ["still", "src/index.ts", "Trailer", join(OUT, "stills", `f${fr}.png`), `--frame=${fr}`, ...propArgs], { cwd: here, stdio: "inherit" });
  }
  process.exit(0);
}

const frames = join(OUT, "frames");
rmSync(frames, { recursive: true, force: true });
execFileSync(bin, ["render", "src/index.ts", "Trailer", frames, "--sequence", "--image-format=jpeg", "--jpeg-quality=95", ...propArgs],
  { cwd: here, stdio: "inherit" });
const pattern = join(frames, "element-%04d.jpeg");
if (!existsSync(join(frames, "element-0000.jpeg"))) throw new Error(`no frames in ${frames}`);

const n = execFileSync("sh", ["-c", `ls "${frames}" | wc -l`], { encoding: "utf8" }).trim();
const dur = Number(n) / FPS;
if (!(dur > 10 && dur < 300)) throw new Error(`odd length ${dur} s`);
// every output bounded (-t, -fs): an unbounded ffmpeg once filled the disk
const enc = ["-c:v", "libx264", "-preset", "slow", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
if (sound) {
  const wav = join(OUT, "tmp", "soundtrack.wav");
  execFileSync("node", [join(here, "capture", "sound.mjs"), wav, dur.toFixed(3)], { cwd: here, stdio: "inherit" });
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", pattern, ...enc, "-t", dur.toFixed(3), "-fs", "1500M",
    out.replace(/\.mp4$/, "-silent.mp4")], { stdio: "inherit" });
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", pattern, "-i", wav, "-map", "0:v", "-map", "1:a", ...enc,
    "-c:a", "aac", "-b:a", "256k", "-t", dur.toFixed(3), "-fs", "1500M", out], { stdio: "inherit" });
} else if (music) {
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
  "-preset", "medium", ...(music || sound ? ["-c:a", "aac", "-b:a", "128k"] : []), "-movflags", "+faststart", "-t", dur.toFixed(3), "-fs", "200M", preview], { stdio: "inherit" });
console.log(`wrote ${out} and ${preview} (${dur.toFixed(2)} s)`);

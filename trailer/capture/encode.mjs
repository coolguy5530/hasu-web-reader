// Takes (JPEG frames + concat list with real durations) -> 30 fps clips for Remotion, in
// ~/.cache/hasu-web-reader/trailer161/public/clips/<take>.mp4, and every take's marks in clips/marks.json.
//   node trailer/capture/encode.mjs [take ...]   (no names: every take folder)
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OUT } from "./common.mjs";

const TAKES = join(OUT, "takes");
const CLIPS = join(OUT, "public", "clips");
mkdirSync(CLIPS, { recursive: true });
const names = process.argv.slice(2).length ? process.argv.slice(2) : readdirSync(TAKES).filter((d) => existsSync(join(TAKES, d, "take.json")));
const marksFile = join(CLIPS, "marks.json");
const marks = existsSync(marksFile) ? JSON.parse(readFileSync(marksFile, "utf8")) : {};
for (const name of names) {
  const dir = join(TAKES, name);
  const info = JSON.parse(readFileSync(join(dir, "take.json"), "utf8"));
  const span = info.span;
  if (!(span > 0 && span < 600)) throw new Error(`${name}: odd span ${span}`);
  const out = join(CLIPS, `${name}.mp4`);
  // each JPEG read at a 1000 fps time base: plain concat reads images at image2's 25 fps one, rounding every frame's
  // time to 40 ms, so the 30 fps clip doubled one frame and dropped the next every few frames (2026-12-22, the
  // results' fly-in)
  const ms = join(dir, "list-ms.txt");
  writeFileSync(ms, "ffconcat version 1.0\n" + readFileSync(join(dir, "list.txt"), "utf8").replace(/^(file .*)$/gm, "$1\noption framerate 1000"));
  // bounded output (-t, -fs): docs memory "bounded ffmpeg outputs"
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", ms,
    "-vf", `fps=30,scale=${(info.size ?? [1920, 1080]).join(":")}:flags=lanczos,format=yuv420p`, "-c:v", "libx264", "-preset", "medium", "-crf", "15",
    "-g", "15", "-movflags", "+faststart", "-t", String(Math.ceil(span + 1)), "-fs", "2000M", out], { stdio: "inherit" });
  marks[name] = info;
  console.log(`${name}: ${span.toFixed(1)} s ->`, out);
}
writeFileSync(marksFile, JSON.stringify(marks, null, 2));

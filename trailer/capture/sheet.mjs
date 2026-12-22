// A sheet of frames from a video, to look at: node trailer/capture/sheet.mjs <video> <out.jpg> <every-seconds|t1,t2,...> [cols] [width]
// e.g. the trailer's contact sheet, one frame every 3 s: sheet.mjs trailer.mp4 contact.jpg 3 6 320
import { execFileSync } from "node:child_process";

const [video, out, when, cols = "4", width = "480"] = process.argv.slice(2);
if (!video || !out || !when) throw new Error("usage: sheet.mjs <video> <out.jpg> <every|t1,t2,...> [cols] [width]");
const dur = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video], { encoding: "utf8" }));
let times;
if (when.includes(",")) times = when.split(",").map(Number);
else {
  const step = Number(when);
  times = [];
  for (let t = step / 2; t < dur; t += step) times.push(+t.toFixed(2));
}
const rows = Math.ceil(times.length / Number(cols));
// one input per time (fast seeks), tiled with xstack
const inputs = times.flatMap((t) => ["-ss", String(t), "-i", video]);
const scaled = times.map((_, i) => `[${i}:v]trim=end_frame=1,scale=${width}:-2,drawtext=fontfile=/System/Library/Fonts/Supplemental/Arial.ttf:text='${times[i].toFixed(1)}s':x=6:y=6:fontsize=18:fontcolor=white:box=1:boxcolor=black@0.6[v${i}]`).join(";");
const h = Math.round(Number(width) * 9 / 16);
const layout = times.map((_, i) => `${(i % Number(cols)) * Number(width)}_${Math.floor(i / Number(cols)) * h}`).join("|");
const filter = times.length > 1
  ? `${scaled};${times.map((_, i) => `[v${i}]`).join("")}xstack=inputs=${times.length}:layout=${layout}:fill=black[out]`
  : `${scaled};[v0]null[out]`;
execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...inputs, "-filter_complex", filter, "-map", "[out]", "-frames:v", "1", "-fs", "40M", out], { stdio: "inherit" });
console.log(`${out}: ${times.length} frames, ${rows} rows`);

#!/usr/bin/env node
// Checks the Mac app (README "Building the Mac app"): once the Mac's heavy lock is ours (as run_unity.mjs), runs
// out/build/HasuCampus.app with -campus-smoke (CampusSmoke: the gate, the dorm hall and back, eight seconds of Otome
// Anthology), with none of the walk's variables set, so it can only read its own copy; then ffmpeg joins its frames into
// out/smoke.mp4. Exits with the app's code; its log is out/smoke.log.
//   node tools/smoke_mac.mjs [path/to/HasuCampus.app]
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const hasu = process.env.HASU_WEB_READER ?? resolve(homedir(), "github/hasu-web-reader");
const { holdHeavyLock } = await import(pathToFileURL(resolve(hasu, "scripts/heavy_lock.mjs")).href);

const project = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const app = resolve(process.argv[2] ?? resolve(project, "out", "build", "HasuCampus.app"));
const plist = readFileSync(resolve(app, "Contents", "Info.plist"), "utf8");
const exe = resolve(app, "Contents", "MacOS", plist.match(/<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/)[1]);
const frames = resolve(project, "out", "smoke");
const log = resolve(project, "out", "smoke.log");

const env = { ...process.env };
for (const k of Object.keys(env)) if (k.startsWith("HASU_") || k.startsWith("CAMPUS_")) delete env[k];

await holdHeavyLock("HasuCampus.app -campus-smoke");
// (an earlier run's frames go first: an app that dies before writing any mustn't leave its video to be taken for this one)
mkdirSync(frames, { recursive: true });
for (const f of readdirSync(frames)) if (/^\d{5}\.jpg$/.test(f)) rmSync(resolve(frames, f));
rmSync(resolve(project, "out", "smoke.mp4"), { force: true });
const child = spawn(exe, ["-campus-smoke", frames, "-logFile", log, "-screen-width", "1280", "-screen-height", "720", "-screen-fullscreen", "0"],
  { stdio: "inherit", env });
child.on("exit", (code, signal) => {
  console.log(`smoke_mac: the app exited ${code ?? signal} (log ${log})`);
  if (!readdirSync(frames).some((f) => /^\d{5}\.jpg$/.test(f))) {
    console.log("smoke_mac: it wrote no frames, so no video");
    process.exit(code || 1);
  }
  const ff = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", "30", "-i", resolve(frames, "%05d.jpg"),
    "-vf", "scale=1280:-2", "-pix_fmt", "yuv420p", resolve(project, "out", "smoke.mp4")], { stdio: "inherit" });
  if (ff.status === 0) console.log(`smoke_mac: ${resolve(project, "out", "smoke.mp4")}`);
  process.exit(code ?? 1);
});

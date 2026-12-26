#!/usr/bin/env node
// Runs Unity 2022.3.62f2 in batch mode on this project once the Mac's heavy lock is ours (hasu-web-reader's scripts/heavy_lock.mjs:
// one heavy job at a time across every session and agent; Unity counts, as Chrome does). Arguments go to Unity as they
// are; -projectPath defaults to this project. Exits with Unity's code.
//   node tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusWalkTest \
//     -testResults "$PWD/out/results.xml" -logFile "$PWD/out/unity.log"
// A Unity project opens in one process at a time: an agent on its own worktree runs its own copy.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { advice, metalErrors } from "./metal_cache.mjs";

// the Mac's heavy lock lives in the hasu-web-reader checkout (HASU_WEB_READER, else ~/github/hasu-web-reader)
const hasu = process.env.HASU_WEB_READER ?? resolve(homedir(), "github/hasu-web-reader");
const { holdHeavyLock } = await import(pathToFileURL(resolve(hasu, "scripts/heavy_lock.mjs")).href);

const here = dirname(fileURLToPath(import.meta.url));
const project = resolve(here, "..");
const editors = [
  process.env.UNITY_EDITOR,
  resolve(homedir(), "github/hasu-web-reader/.inspect-tmp/unity-2022.3.62f2/2022.3.62f2/Unity.app/Contents/MacOS/Unity"),
  "/Applications/Unity/Unity.app/Contents/MacOS/Unity",
].filter(Boolean);
const unity = editors.find((p) => existsSync(p));
if (!unity) {
  console.error("run_unity: no Unity 2022.3.62f2 found (set UNITY_EDITOR)");
  process.exit(2);
}
const args = process.argv.slice(2);
if (!args.includes("-projectPath")) args.unshift("-projectPath", project);
if (!args.includes("-batchmode")) args.unshift("-batchmode");
// Its own TMPDIR: Unity compiles with Roslyn's shared compiler server, whose socket is $TMPDIR/<pipe> and its name the
// same for every Unity from this install, so with the shared TMPDIR one session's compile went to a server another
// session's Unity had started, in that session's sandbox, and failed to write this worktree's Library ("Access to the
// path … is denied", 2026-12-22). Short, as a socket path can't pass 104 characters.
const projectPath = resolve(args[args.indexOf("-projectPath") + 1]);
const tmp = resolve(homedir(), ".cache/hasu-unity", createHash("sha1").update(projectPath).digest("hex").slice(0, 10));
mkdirSync(tmp, { recursive: true });
await holdHeavyLock(`Unity ${args.join(" ").slice(0, 80)}`);
// The TMPDIR isn't enough: the servers' pipe name is the same for every Unity from this install, and a server another
// session's Unity started still took this one's compiles and failed them (CS2012 "Cannot open …HasuCampus.dll for
// writing", 2026-12-23; the tests then ran the old assemblies). Holding the lock, no Unity run through this script is
// compiling, so any server left is idle: stop them now, so this run's compile starts its own, and again when it's done.
// Not while another Unity of this install runs (an editor the user has open, which the lock doesn't cover).
const roslyn = resolve(dirname(unity), "../DotNetSdkRoslyn/VBCSCompiler.dll");
const stopServers = () => {
  if (spawnSync("pgrep", ["-f", unity]).status === 0) {
    console.error("run_unity: another Unity is running; leaving the compiler servers alone");
    return;
  }
  spawnSync("pkill", ["-f", roslyn]);
};
stopServers();
const child = spawn(unity, args, { stdio: "inherit", env: { ...process.env, TMPDIR: `${tmp}/` } });
child.on("exit", (code) => {
  stopServers();
  // Shaders Metal couldn't compile (a cold cache in a Claude session, tools/metal_cache.mjs): say so, Unity's code stays.
  // Without -logFile, batch mode logs to ~/Library/Logs/Unity/Editor.log; "-logFile -" (stdout) can't be checked.
  const i = args.indexOf("-logFile");
  const log = i < 0 ? resolve(homedir(), "Library/Logs/Unity/Editor.log") : args[i + 1];
  if (!log || log === "-") console.error("run_unity: the log went to stdout, so it can't be checked for a cold Metal cache");
  const n = log && log !== "-" ? metalErrors(resolve(log)) : 0;
  if (n) console.error(`run_unity: ${advice(n, projectPath)}`);
  process.exit(code ?? 1);
});

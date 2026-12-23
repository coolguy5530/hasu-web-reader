#!/usr/bin/env node
// Runs Unity 2022.3.62f2 in batch mode on a campus walk project once the Mac's heavy lock is ours (scripts/heavy_lock.mjs:
// one heavy job at a time across every session and agent; Unity counts, as Chrome does). Arguments go to Unity as they
// are; -projectPath defaults to this project. Exits with Unity's code.
//   node unity/CampusWalk/tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusWalkTest \
//     -testResults unity/CampusWalk/out/results.xml -logFile unity/CampusWalk/out/unity.log
// A Unity project opens in one process at a time: an agent on its own worktree runs its own copy.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { holdHeavyLock } from "../../../scripts/heavy_lock.mjs";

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
await holdHeavyLock(`Unity ${args.join(" ").slice(0, 80)}`);
// Unity compiles with `csc /shared`: one Roslyn server (VBCSCompiler) per user and compiler, kept alive after the run
// that started it, and every Unity's compile goes to it. A server another session started writes with that session's
// rights, so its compiles into this worktree fail ("CS2012: Cannot open …HasuCampus.dll for writing", 2026-12-22).
// So the leftovers are stopped now, and ours when Unity's done, but only while no other Unity of this install runs (the
// lock covers runs through this script, not an editor the user has open, which would lose its compile).
const roslyn = resolve(dirname(unity), "../DotNetSdkRoslyn/VBCSCompiler.dll");
const stopServers = () => {
  if (spawnSync("pgrep", ["-f", unity]).status === 0) {
    console.error("run_unity: another Unity is running; leaving the compiler servers alone");
    return;
  }
  spawnSync("pkill", ["-f", roslyn]);
};
stopServers();
const child = spawn(unity, args, { stdio: "inherit" });
child.on("exit", (code) => {
  stopServers();
  process.exit(code ?? 1);
});

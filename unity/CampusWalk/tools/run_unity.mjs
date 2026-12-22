#!/usr/bin/env node
// Runs Unity 2022.3.62f2 in batch mode on a campus walk project once the Mac's heavy lock is ours (scripts/heavy_lock.mjs:
// one heavy job at a time across every session and agent; Unity counts, as Chrome does). Arguments go to Unity as they
// are; -projectPath defaults to this project. Exits with Unity's code.
//   node unity/CampusWalk/tools/run_unity.mjs -runTests -testPlatform PlayMode -testFilter CampusWalkTest \
//     -testResults unity/CampusWalk/out/results.xml -logFile unity/CampusWalk/out/unity.log
// A Unity project opens in one process at a time: an agent on its own worktree runs its own copy.
import { spawn } from "node:child_process";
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
const child = spawn(unity, args, { stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 1));

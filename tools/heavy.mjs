#!/usr/bin/env node
// Runs a heavy command that isn't Unity (a GPU pose pass, say) once the Mac's heavy lock is ours, as run_unity.mjs does
// for Unity (hasu-web-reader's scripts/heavy_lock.mjs). Exits with the command's code.
//   node tools/heavy.mjs uv run --python 3.14 tools/movie/landmarks.py --song hanasakeba /path/to/movie.mkv --device mps
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const hasu = process.env.HASU_WEB_READER ?? resolve(homedir(), "github/hasu-web-reader");
const { holdHeavyLock } = await import(pathToFileURL(resolve(hasu, "scripts/heavy_lock.mjs")).href);
const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error("heavy: no command");
  process.exit(2);
}
await holdHeavyLock(`${command} ${args.join(" ")}`.slice(0, 80), { kind: "exclusive" });
const child = spawn(command, args, { stdio: "inherit" });
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));

#!/usr/bin/env node
// Builds the Mac app (README "Building the Mac app"): the Unity player (HasuCampus.BuildMac.Build, through run_unity.mjs
// and the Mac's heavy lock), then tools/package_mac.py puts the game data it reads into its StreamingAssets. The app is
// out/build/HasuCampus.app (git-ignored: it's game data). Run it with the sandbox off, as any Unity run.
//   node tools/build_mac.mjs
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const project = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(project, "out");
const app = resolve(out, "build", "HasuCampus.app");
mkdirSync(out, { recursive: true });

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", cwd: project });
  if (r.status !== 0) {
    console.error(`build_mac: ${cmd} ${args.slice(0, 3).join(" ")}… failed (${r.status ?? r.signal})`);
    process.exit(r.status || 1);
  }
};

// Burst's AOT step (MagicaCloth's jobs) runs under Unity's own mono, which this Mac's Santa (Lockdown mode) kills while it's
// unapproved (2026-12-26). Without it the build fails, so it goes without Burst then: the cloth's jobs run as plain C#, slower.
const editor = process.env.UNITY_EDITOR ??
  resolve(homedir(), "github/hasu-web-reader/.inspect-tmp/unity-2022.3.62f2/2022.3.62f2/Unity.app/Contents/MacOS/Unity");
const mono = spawnSync(resolve(dirname(editor), "../MonoBleedingEdge/bin/mono"), ["--version"], { stdio: "ignore" });
const burst = mono.status === 0 ? [] : ["--burst-disable-compilation"];
if (burst.length) console.warn(`build_mac: Unity's mono won't run (${mono.signal ?? mono.status}: Santa?), so no Burst in this build`);

// Bee keeps the Burst step's result from the last build whatever the flag says, and deleting its output folder isn't
// enough: a build after one without Burst got none (2026-12-26). So the player build's graph and artifacts go each time,
// and Bee re-runs the player steps (not the script compiles, which are another graph; nor the shaders, in ShaderCache).
const bee = resolve(project, "Library", "Bee");
rmSync(resolve(bee, "artifacts", "MacStandalonePlayerBuildProgram"), { recursive: true, force: true });
for (const f of existsSync(bee) ? readdirSync(bee) : [])
  if (/^Player[0-9a-f]+[-.]/.test(f)) rmSync(resolve(bee, f), { recursive: true, force: true });

run("node", [
  resolve(project, "tools", "run_unity.mjs"),
  "-quit",
  "-executeMethod", "HasuCampus.BuildMac.Build",
  "-buildPath", app,
  "-logFile", resolve(out, "build.log"),
  ...burst,
]);
run("uv", ["run", "--with", "UnityPy==1.25.4", "python", "-I", resolve(project, "tools", "package_mac.py"), "--app", app]);
console.log(`build_mac: open ${app}`);

#!/usr/bin/env node
// Warms Metal's shader cache for the Claude sessions that follow (#90): run it from Terminal.app after a merge to main,
// a rebase or a new bundle group. A session's Unity can't compile a shader Metal hasn't compiled before
// (tools/metal_cache.mjs says why); this one, outside the session's sandbox, can. In each worktree given (default: the
// checkout this script is in) it runs the whole PlayMode suite with CAMPUS_HUD_SHOTS=1, which draws every shader the
// walk and its tests draw, through tools/run_unity.mjs (the Mac's heavy lock), then says what it warmed.
//   node tools/warm_metal.mjs [worktree…]
// Failing tests don't make a failed warm-up (their shaders were drawn all the same); shader compiles that failed do.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { metalErrors } from "./metal_cache.mjs";

// Inside a sandbox (a Claude session's, tools/metal_cache.mjs), applying another one fails: then nothing would be warmed.
if (spawnSync("/usr/bin/sandbox-exec", ["-p", "(version 1)(allow default)", "/usr/bin/true"]).status !== 0) {
  console.error("warm_metal: run this from Terminal.app: inside a Claude session Metal can't write its cache, so it warms nothing");
  process.exit(2);
}

const here = dirname(fileURLToPath(import.meta.url));
const worktrees = (process.argv.length > 2 ? process.argv.slice(2) : [resolve(here, "..")]).map((p) => resolve(p));
for (const wt of worktrees) {
  if (!existsSync(resolve(wt, "Assets/Campus"))) {
    console.error(`warm_metal: ${wt} isn't a hasu-campus checkout`);
    process.exit(2);
  }
}

const git = (wt, ...a) => (spawnSync("git", ["-C", wt, ...a], { encoding: "utf8" }).stdout ?? "").trim();
const runs = [];
for (const wt of worktrees) {
  mkdirSync(resolve(wt, "out"), { recursive: true });
  const results = resolve(wt, "out/warm-metal.xml");
  const log = resolve(wt, "out/warm-metal.log");
  const start = Date.now();
  console.log(`warm_metal: ${wt} (${git(wt, "branch", "--show-current") || "detached"} ${git(wt, "rev-parse", "--short", "HEAD")})`);
  const run = spawnSync(
    process.execPath,
    [resolve(here, "run_unity.mjs"), "-projectPath", wt, "-runTests", "-testPlatform", "PlayMode",
      "-testResults", results, "-logFile", log],
    { stdio: "inherit", env: { ...process.env, CAMPUS_HUD_SHOTS: "1" } },
  );
  // the run's own results (<test-run … total passed failed duration …>) and log, if it wrote them
  const fresh = existsSync(results) && statSync(results).mtimeMs >= start;
  const logFresh = existsSync(log) && statSync(log).mtimeMs >= start;
  const head = fresh ? (readFileSync(results, "utf8").match(/<test-run\b[^>]*>/) ?? [""])[0] : "";
  const attr = (k) => Number(head.match(new RegExp(`\\b${k}="([\\d.]+)"`))?.[1] ?? NaN);
  runs.push({ wt, code: run.status, fresh, total: attr("total"), passed: attr("passed"), failed: attr("failed"),
    errors: logFresh ? metalErrors(log) : 0, minutes: attr("duration") / 60, log });
}

console.log("\nwarm_metal: what it warmed");
for (const r of runs) {
  const tests = r.fresh
    ? `${r.total} tests, ${r.passed} passed, ${r.failed} failed, ${r.minutes.toFixed(1)} min`
    : `no results (Unity exited ${r.code})`;
  console.log(`  ${r.wt}: ${tests}; shader compiles that failed: ${r.errors}`);
  if (r.errors) console.log(`    the warm-up itself couldn't write Metal's cache: was it run from a session? (${r.log})`);
}
process.exit(runs.every((r) => r.fresh && !r.errors) ? 0 : 1);

#!/usr/bin/env node
// Counts the shader compiles a Unity run lost because Metal's cache was cold for it (#90): each is a log line
// "unable to open output file '…/com.apple.metalfe/…/monolithic_metal.pcm': 'Operation not permitted'", the rule
// CampusWalkTest's MetalCacheUnwritable reads too. A Claude session runs inside the Meta launcher's Seatbelt sandbox
// (META_3PAI_SANDBOX_RUNTIME=seatbelt; the Bash tool's sandbox switch doesn't lift it), every Unity it starts inherits
// it, and a sandboxed process can't issue the sandbox extension Metal's compiler service needs for Unity's cache folder
// ("sandbox_extension_issue_file failed … Operation not permitted" just before). So a session can only draw shaders
// Metal has already compiled: the user warms them with tools/warm_metal.mjs from Terminal.app.
//   node tools/metal_cache.mjs out/unity.log   (prints the count; exits 1 when it isn't 0)
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function metalErrors(log) {
  if (!existsSync(log)) return 0;
  return (readFileSync(log, "utf8").match(/^.*monolithic_metal\.pcm.*Operation not permitted.*$/gm) ?? []).length;
}

export const advice = (n, worktree) =>
  `${n} shader compile${n === 1 ? "" : "s"} failed: Metal's cache is cold for this run (a Claude session's sandbox ` +
  `can't write it). Stop and ask the user to run "node tools/warm_metal.mjs ${worktree}" from Terminal.app; ` +
  `magenta, black or failing pictures from this run aren't the change's.`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const log = process.argv[2];
  if (!log) {
    console.error("usage: node tools/metal_cache.mjs <unity.log>");
    process.exit(2);
  }
  if (!existsSync(log)) {
    console.error(`metal_cache: no ${log}`);
    process.exit(2);
  }
  const n = metalErrors(log);
  console.log(n);
  // the worktree the log is in (its out/), else this checkout
  const wt = [resolve(log, "../.."), resolve(fileURLToPath(import.meta.url), "../..")].find((p) => existsSync(resolve(p, "Assets/Campus")));
  if (n) console.error(`metal_cache: ${advice(n, wt)}`);
  process.exit(n ? 1 : 0);
}

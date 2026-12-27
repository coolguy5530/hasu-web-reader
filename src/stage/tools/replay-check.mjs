// Plays a live's record again in Node, Chrome and JavaScriptCore (Safari's engine), and says whether all three come to the LOVE the
// run had (#638: the Grand Prix service replays runs on Node; players play them in any browser):
//   node --experimental-strip-types src/stage/tools/replay-check.mjs <record.json from flow.mjs RECORD=…> …
// Playwright's own WebKit is killed on this Mac when it starts, so Safari's engine is macOS's jsc shell (the system's
// JavaScriptCore, which Safari uses), running src/stage/replay.ts bundled by esbuild.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";
import { createServer } from "vite";
import { holdHeavyLock } from "../../../scripts/heavy_lock.mjs";
import { replay } from "../replay.ts";

const JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc";
const bonus = { love: 0, fanLevels: {} };
const dir = mkdtempSync(join(tmpdir(), "replay-check-"));
await build({ entryPoints: [new URL("../replay.ts", import.meta.url).pathname], bundle: true, format: "iife", globalName: "R", outfile: join(dir, "replay.js"), logLevel: "warning" });
writeFileSync(join(dir, "run.js"), `load(arguments[0]); const run = JSON.parse(read(arguments[1]));
print(String(R.replay(run.set, ${JSON.stringify(bonus)}, run.log).score.total));`);

await holdHeavyLock();
const server = await createServer({ server: { port: 5296, host: "127.0.0.1", strictPort: false, hmr: false, watch: null }, logLevel: "error" });
await server.listen();
const browser = await chromium.launch({ channel: "chrome" });
let same = true;
try {
  const page = await browser.newPage();
  // (a module's own address: the same origin to import from, without starting any of the site's pages)
  await page.goto(`${server.resolvedUrls.local[0]}src/stage/replay.ts`);
  for (const file of process.argv.slice(2)) {
    const run = JSON.parse(readFileSync(file, "utf8"));
    const results = {
      recorded: run.love,
      node: String(replay(run.set, bonus, run.log).score.total),
      chrome: await page.evaluate(async ([r, b]) => String((await import("/src/stage/replay.ts")).replay(r.set, b, r.log).score.total), [run, bonus]),
      jsc: execFileSync(JSC, [join(dir, "run.js"), "--", join(dir, "replay.js"), file], { encoding: "utf8" }).trim(),
    };
    const ok = new Set(Object.values(results)).size === 1;
    same &&= ok;
    console.log(file, JSON.stringify(results), ok ? "all the same" : "they differ");
  }
} finally {
  await browser.close();
  await server.close();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(same ? 0 : 1);

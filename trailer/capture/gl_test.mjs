// A/B of Remotion's Chrome GL backend on a frame range (holding the heavy lock): node trailer/capture/gl_test.mjs <from>-<to> <gl> [concurrency]
// Writes ~/.cache/hasu-web-reader/trailer161/gltest/<gl>-c<n>/ for flicker_scan.py.
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { holdHeavyLock } from "../../scripts/heavy_lock.mjs";

const [range, gl, conc = "4"] = process.argv.slice(2);
const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(homedir(), ".cache", "hasu-web-reader", "trailer161", "gltest", `${gl}-c${conc}`);
rmSync(out, { recursive: true, force: true });
await holdHeavyLock();
const t0 = Date.now();
execFileSync(join(here, "node_modules", ".bin", "remotion"), ["render", "src/index.ts", "Trailer", out, "--sequence", "--image-format=jpeg",
  "--jpeg-quality=95", `--frames=${range}`, `--gl=${gl}`, `--concurrency=${conc}`], { cwd: here, stdio: ["ignore", "ignore", "inherit"] });
console.log(gl, conc, ((Date.now() - t0) / 1000).toFixed(0), "s ->", out);

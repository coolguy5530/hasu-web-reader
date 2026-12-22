// Re-draw the frames of a rendered image sequence that flicker_scan.py flags (part of the picture gone for a frame or
// two), each on its own in one browser: a frame drawn alone came out whole where the sequence render had dropped a
// telop's letters (2026-12-21, the gacha trailer's frame 1943, even with SwiftShader in one tab). Frames that are only
// fast motion (wipes, stamps) are flagged too; re-drawing them changes nothing.
//   node capture/refix.mjs <composition> <frames dir> [props.json]
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { openBrowser, renderStill, selectComposition } from "@remotion/renderer";

const here = dirname(fileURLToPath(import.meta.url));
const [comp, frames, propsFile] = process.argv.slice(2);
if (!comp || !frames) throw new Error("usage: refix.mjs <composition> <frames dir> [props.json]");
const inputProps = propsFile ? JSON.parse(readFileSync(propsFile, "utf8")) : { music: null };

const scan = () => {
  const out = execFileSync("uv", ["run", join(here, "flicker_scan.py"), frames], { encoding: "utf8" });
  return [...out.matchAll(/^frame (\d+)/gm)].map((m) => Number(m[1]));
};

const flagged = scan();
console.log(`refix: ${flagged.length} flagged frames`);
if (flagged.length) {
  const serveUrl = await bundle({ entryPoint: join(here, "..", "src", "index.ts"), publicDir: process.env.TRAILER_PUBLIC });
  const chromiumOptions = { gl: "swangle" };
  const browserExecutable = process.env.REMOTION_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const browser = await openBrowser("chrome", { browserExecutable, chromiumOptions });
  const composition = await selectComposition({ serveUrl, id: comp, inputProps, puppeteerInstance: browser, browserExecutable, chromiumOptions });
  for (const f of flagged) {
    await renderStill({ composition, serveUrl, frame: f, inputProps, imageFormat: "jpeg", jpegQuality: 95, puppeteerInstance: browser,
      browserExecutable, chromiumOptions, output: join(frames, `element-${String(f).padStart(4, "0")}.jpeg`), overwrite: true });
  }
  await browser.close({ silent: true });
  console.log(`refix: re-drew ${flagged.length}; still flagged after: ${scan().join(", ") || "none"}`);
}

// Remotion CLI config. The clips (and a music track) live outside git, in the trailer's cache folder:
// ~/.cache/hasu-web-reader/trailer161/public/{clips,music}/ (TRAILER_PUBLIC overrides it).
import { Config } from "@remotion/cli/config";
import { homedir } from "node:os";
import { join } from "node:path";

Config.setPublicDir(process.env.TRAILER_PUBLIC ?? join(homedir(), ".cache", "hasu-web-reader", "trailer161", "public"));
Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(92);
Config.setCodec("h264");
Config.setCrf(16);
Config.setPixelFormat("yuv420p");
// one tab: frames come out the same at any concurrency with SwiftShader, but 4 tabs gave one corrupted (tiled) capture
Config.setConcurrency(1);
// the Mac's own Chrome rather than a downloaded headless shell
Config.setBrowserExecutable(process.env.REMOTION_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
// SwiftShader, not the GPU: with "angle" (Metal) headless Chrome captured frames before some layers were rastered, so
// telop glyphs (each its own transformed, filtered layer) dropped out for single frames (2026-12-21, "Clips, ready to
// share" at 77 s; capture/flicker_scan.py, gl_test.mjs)
Config.setChromiumOpenGlRenderer("swangle");

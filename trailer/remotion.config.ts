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
Config.setConcurrency(4);
// the Mac's own Chrome rather than a downloaded headless shell
Config.setBrowserExecutable(process.env.REMOTION_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
Config.setChromiumOpenGlRenderer("angle");

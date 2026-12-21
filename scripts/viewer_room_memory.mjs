#!/usr/bin/env node
// Does the character viewer let go of a room or story set when another replaces it? (characters.html, beta lane; the
// 2026-12-21 out-of-memory crash on the beta site): opens the viewer, then cycles __characterStage.setRoom() through
// rooms and story sets for --rounds rounds, sampling after each round with story_memory.mjs's probe (JS heap +
// ArrayBuffers, WebGL textures and buffers allocated and not deleted, forced GC first).
//   node scripts/viewer_room_memory.mjs --url "http://localhost:4180/characters.html?who=d" [--rounds 3] [--desktop 1]
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { holdHeavyLock } from "./heavy_lock.mjs";

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, "")] = argv[i + 1];
const rooms = (args.rooms ?? "29,32,03,11,101_clubroom,106_clubroom,139_courtyard,104_clubroom").split(",");
// story_memory.mjs's gpuTracker, by its source (one probe for both)
const src = readFileSync(new URL("./story_memory.mjs", import.meta.url), "utf8");
const tracker = src.slice(src.indexOf("function gpuTracker()"));

await holdHeavyLock("viewer_room_memory.mjs");
const { chromium } = await import("playwright");
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const browser = await chromium.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: [
    "--headless=new", "--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio",
    ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=localhost;127.0.0.1;[::1]"] : []),
  ],
});
/** This browser's renderer and GPU processes' resident memory (ps; decoded images and drivers' copies included). */
const resident = () => {
  const procs = execFileSync("ps", ["-axo", "pid=,ppid=,rss=,command="], { encoding: "utf8" }).split("\n")
    .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean)
    .map(([, pid, ppid, rss, cmd]) => ({ pid: +pid, ppid: +ppid, mb: +rss / 1024, cmd }));
  const main = procs.find((p) => p.ppid === process.pid && p.cmd.includes("--remote-debugging-pipe"));
  const kids = procs.filter((p) => p.ppid === main?.pid);
  const sum = (type) => kids.filter((p) => p.cmd.includes(`--type=${type}`)).reduce((s, p) => s + p.mb, 0).toFixed(0);
  return `renderer ${sum("renderer")} MB, gpu process ${sum("gpu-process")} MB`;
};
try {
  const context = await browser.newContext(args.desktop === "0"
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  await context.addInitScript(`(${tracker})()`);
  const page = await context.newPage();
  page.on("pageerror", (e) => console.warn("pageerror:", e.message));
  const cdp = await context.newCDPSession(page);
  const sample = async (label) => {
    for (let i = 0; i < 3; i++) await cdp.send("HeapProfiler.collectGarbage");
    await page.waitForTimeout(500);
    const heap = await cdp.send("Runtime.getHeapUsage");
    const m = await page.evaluate(() => window.__memProbe());
    const js = (heap.usedSize + (heap.backingStorageSize ?? 0)) / 1e6;
    console.log(`${label}: total ${(js + m.gpuMB).toFixed(0)} MB = js ${js.toFixed(0)} + gpu ${m.gpuMB.toFixed(0)} (textures ${m.texMB.toFixed(0)} MB in ${m.textures}, uncompressed ${m.rawTexMB.toFixed(0)}); resident: ${resident()}`);
  };
  await page.goto(args.url);
  await page.waitForFunction(() => window.__characterStage, null, { timeout: 120000 });
  await page.waitForTimeout(15000);
  await sample("start");
  console.log("wearing", await page.evaluate(() => window.__characterStage.sel?.current?.key));
  if (args.each === "1") {
    // each room on its own, against the start
    for (const id of rooms) {
      await page.evaluate((id) => window.__characterStage.setRoom(id), id);
      await page.waitForTimeout(2500);
      await sample(`room ${id}`);
    }
  }
  // --costumes: the selected member's outfits (keys as CharacterStage.show takes them) cycled the same way
  const costumes = args.costumes?.split(",") ?? [];
  for (let r = 0; r < (costumes.length ? Number(args.rounds ?? 3) : 0); r++) {
    for (const key of costumes) {
      await page.evaluate((key) => window.__characterStage.show(key), key);
      await page.waitForTimeout(2500);
      if (r === 0) console.log(`outfit ${key}:`, await page.evaluate(() => window.__characterStage.sel?.status));
    }
    await sample(`after costume round ${r + 1} (${costumes.length} outfits)`);
  }
  for (let r = 0; r < (costumes.length ? 0 : Number(args.rounds ?? 3)); r++) {
    for (const id of rooms) {
      const ok = await page.evaluate((id) => window.__characterStage.setRoom(id), id);
      if (!ok) console.warn(`room ${id} failed`);
      await page.waitForTimeout(2500);
    }
    await sample(`after round ${r + 1} (${rooms.length} rooms)`);
  }
  await page.evaluate(() => window.__characterStage.setRoom(null));
  await page.waitForTimeout(2000);
  await sample("no room");
} finally {
  await browser.close();
}

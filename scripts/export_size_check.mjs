// The choreo viewer's MP4 export at a size and frame rate, with or without "Under 20 MB (Discord)", and what came
// out: the dialog's estimate and hint, the file's size, and its streams' bitrates (ffprobe). For measuring the
// encoder's overshoot (docs/asset-server.md, "Local capture & offline MP4 export").
// Usage: node scripts/export_size_check.mjs <baseUrl> <live> <from s> <to s> <size e.g. 1080p> <fps> <target 0|1>
//          <out.mp4> [codec label, e.g. HEVC]
// Runs the installed Google Chrome, headless, through HTTPS_PROXY when it's set (the Claude session's proxy: without
// it the live's index never loads). DRY=1 prints the dialog's estimate and hint without exporting.
// A small export arrives as a download; a big one streams to the save picker's file, stubbed to OPFS.
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { statSync, writeFileSync } from "node:fs";
import { holdHeavyLock } from "./heavy_lock.mjs";

const [base, live, from, to, sizeLabel, fps, target, out, codecLabel] = process.argv.slice(2);
if (!out) {
  console.error("usage: node scripts/export_size_check.mjs <baseUrl> <live> <from> <to> <size> <fps> <target 0|1> <out.mp4> [codec]");
  process.exit(2);
}
await holdHeavyLock("export_size_check.mjs");
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const browser = await chromium.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  args: [
    ...(proxy ? [`--proxy-server=${proxy}`, "--proxy-bypass-list=localhost;127.0.0.1;[::1]"] : []),
    "--no-sandbox", "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio",
  ],
});
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  await page.goto(`${base.replace(/\/$/, "")}/live.html?live=${live}&t=${from}`);
  await page.waitForFunction(
    () => {
      const m = window.__liveStage?.loadedModels();
      return !!m && m.total > 0 && m.loaded + m.missing === m.total;
    },
    null,
    { timeout: 300_000, polling: 500 },
  );
  await page.evaluate(() => {
    window.__seen = [];
    new MutationObserver(() => {
      // the status line, or the dialog's error box (an export that threw shows its message there)
      const m = /Exported[^\n]*/.exec(document.body.innerText)?.[0] ?? document.querySelector('[role="dialog"] .bg-rose-950\\/60')?.textContent;
      if (m && !window.__seen.includes(m)) window.__seen.push(m);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
    window.showSaveFilePicker = async () => (await navigator.storage.getDirectory()).getFileHandle("out.mp4", { create: true });
  });
  await page.getByRole("button", { name: "Export MP4" }).first().click({ timeout: 300_000 });
  const d = page.getByRole("dialog", { name: "Export video" });
  const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
  await d.getByRole("textbox", { name: "From" }).fill(fmt(+from));
  await d.getByRole("textbox", { name: "To" }).fill(fmt(+to));
  const sizes = await d.getByLabel("Size").locator("option").allInnerTexts();
  const size = sizes.find((o) => o.startsWith(`${sizeLabel} `));
  if (!size) throw new Error(`no size ${sizeLabel} (${sizes.join(", ")})`);
  await d.getByLabel("Size").selectOption({ label: size });
  await d.getByLabel("Frame rate").selectOption(String(fps));
  if (codecLabel) await d.getByLabel("Codec").selectOption({ label: codecLabel });
  const box = d.getByRole("checkbox", { name: /Discord/ });
  if ((await box.isChecked()) !== (target === "1")) await box.click();
  await page.waitForTimeout(1500);
  const text = await d.innerText();
  console.log(
    text.match(/Duration[^\n]*|Too long[^\n]*/)?.[0] ?? "(no estimate)",
    "|",
    text.match(/(Over|Close to|Soft|Try)[^\n]*(\n(?!Close)[^\n]*){0,2}/)?.[0]?.replace(/\n/g, " ") ?? "no hint",
  );
  if (!process.env.DRY) {

    const t0 = Date.now();
    const download = page.waitForEvent("download", { timeout: 1_500_000 }).catch(() => null);
    await d.getByRole("button", { name: "Export MP4" }).click();
    await page.waitForFunction(() => window.__seen.length > 0, null, { timeout: 1_500_000, polling: 250 });
    await page.waitForTimeout(1000);
    const seen = await page.evaluate(() => window.__seen);
    console.log("status:", seen.join(" | "), `(${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    if (!seen[0].startsWith("Exported")) throw new Error("export failed");
    const dl = await Promise.race([download, new Promise((r) => setTimeout(() => r(null), 5000))]);
    if (dl) {
      await dl.saveAs(out);
    } else {
      const b64 = await page.evaluate(async () => {
        const f = await (await (await navigator.storage.getDirectory()).getFileHandle("out.mp4")).getFile();
        const buf = new Uint8Array(await f.arrayBuffer());
        let s = "";
        for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        return btoa(s);
      });
      writeFileSync(out, Buffer.from(b64, "base64"));
    }
    const streams = execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height,bit_rate,duration", "-of", "csv=p=0", out],
      { encoding: "utf8" },
    );
    console.log(`${out}: ${(statSync(out).size / 1e6).toFixed(2)} MB`);
    console.log(streams.trim());
  }
} finally {
  await browser.close();
}

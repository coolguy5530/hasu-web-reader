// Capture helpers for the character viewer trailer: headless system Chrome on the Mac's GPU (ANGLE/Metal) against the
// dev server (port 5297, VITE_ASSET_BASE_URL= so every asset comes from the local store), a smooth fake cursor drawn in
// the page, and a CDP screencast recorder (ack first, frames kept in memory, written at the end).
// Adapted from the hasu-x-thread skill's common.mjs; takes go to ~/.cache/hasu-web-reader/trailer161/takes/<name>/.
import { chromium } from "playwright";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { holdHeavyLock } from "../../scripts/heavy_lock.mjs";

export const SITE = process.env.SITE ?? "http://127.0.0.1:5297/";
// which trailer: TRAILER_NAME=trailer156 for the gacha one (capture/gacha-takes.mjs sets it)
export const OUT = join(homedir(), ".cache", "hasu-web-reader", process.env.TRAILER_NAME ?? "trailer161");
export const W = 1920;
export const H = 1080;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A fresh profile per take, so the viewer doesn't come back to the last take's scene (characters:last). */
export async function launch(name, { width = W, height = H, dpr = 1, mobile = false, cursor = true, zoom = 1 } = {}) {
  const profile = join(OUT, "profiles", name);
  rmSync(profile, { recursive: true, force: true });
  await holdHeavyLock();
  const ctx = await chromium.launchPersistentContext(profile, {
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
    args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--no-sandbox", "--mute-audio",
      "--autoplay-policy=no-user-gesture-required", "--hide-scrollbars"],
    // the session's proxy for what isn't local (the page's Google Fonts: Inter, Noto Sans JP)
    proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "localhost,127.0.0.1" } : undefined,
    viewport: { width, height },
    deviceScaleFactor: dpr,
    // a phone take (the gacha trailer): touch and a phone's user agent, so the page lays out as it does on one
    ...(mobile ? { isMobile: true, hasTouch: true } : {}),
    userAgent: mobile
      ? "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
      : "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36",
    permissions: ["clipboard-read", "clipboard-write"],
    acceptDownloads: true,
  });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  page.on("pageerror", (e) => console.warn("pageerror:", e.message));
  page.on("crash", () => console.warn("PAGE CRASHED"));
  page.on("console", (m) => { if (m.type() === "error") console.warn("console:", m.text().slice(0, 200)); });
  page.on("response", (r) => { if (r.status() >= 400) console.warn("http", r.status(), r.url().slice(0, 160)); });
  page.on("requestfailed", (r) => { if (!/favicon/.test(r.url())) console.warn("failed:", r.url().slice(0, 160), r.failure()?.errorText); });
  // cursor: false (the gacha trailer) leaves the page bare; the trailer draws its own pointer from the logged input
  if (cursor) await page.addInitScript(cursorOverlay);
  // zoom: the page laid out for a viewport `zoom` times smaller, drawn `zoom` times larger (the root's CSS zoom, and
  // innerWidth / innerHeight as the smaller viewport's, which the gacha's game screens size themselves from). A CDP
  // screencast sends frames at the viewport's CSS size whatever the device scale factor, so this is how a take gets
  // 2x frames: 3840 x 2160 of a 1920 x 1080 layout. Pointer coordinates the page sees are the small viewport's.
  if (zoom !== 1) {
    await page.addInitScript((Z) => {
      for (const k of ["innerWidth", "innerHeight", "outerWidth", "outerHeight"]) {
        const d = Object.getOwnPropertyDescriptor(window, k) ?? Object.getOwnPropertyDescriptor(Window.prototype, k);
        Object.defineProperty(window, k, { configurable: true, get: () => Math.round(d.get.call(window) / Z) });
      }
      // and the page's own measurements in the same small viewport: element rects (the gacha centres its popups on the
      // game frame's getBoundingClientRect, which a zoomed root reports in the large viewport's px) and pointer
      // coordinates; the browser's own hit testing and Playwright's boxes (another world) keep the large ones
      const rect = Element.prototype.getBoundingClientRect;
      const small = (r) => new DOMRect(r.x / Z, r.y / Z, r.width / Z, r.height / Z);
      Element.prototype.getBoundingClientRect = function () { return small(rect.call(this)); };
      const rects = Element.prototype.getClientRects;
      Element.prototype.getClientRects = function () { return [...rects.call(this)].map(small); };
      for (const k of ["clientX", "clientY", "pageX", "pageY", "x", "y", "screenX", "screenY"]) {
        const d = Object.getOwnPropertyDescriptor(MouseEvent.prototype, k);
        if (d?.get) Object.defineProperty(MouseEvent.prototype, k, { configurable: true, get() { return d.get.call(this) / Z; } });
      }
      // one thing CSS still measures in the large viewport: vw. The gacha shifts its popups by
      // calc(var(--gacha-popup-x) - 50vw); its variable (the game frame's centre) is set in the small viewport's px, so
      // it's moved by the difference between the two viewports' half widths
      const setProp = CSSStyleDeclaration.prototype.setProperty;
      CSSStyleDeclaration.prototype.setProperty = function (name, value, ...rest) {
        if (name === "--gacha-popup-x" && /^-?[\d.]+px$/.test(value)) value = `${parseFloat(value) + (innerWidth * (Z - 1)) / 2}px`;
        return setProp.call(this, name, value, ...rest);
      };
      const set = () => (document.documentElement.style.zoom = String(Z));
      if (document.documentElement) set();
      else document.addEventListener("DOMContentLoaded", set);
    }, zoom);
  }
  return { ctx, page };
}

/** Open the viewer (a link's query only for the starting member/outfit; the rest is set through the UI). */
export async function open(page, query = "") {
  await page.goto(`${SITE}characters.html${query}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__characterStage, null, { timeout: 120000 });
  await waitReady(page);
}

/** Wait until nothing is loading: no spinner in the page, the stage's costumes and their textures in. */
export async function waitReady(page, { timeout = 180000, settle = 1500 } = {}) {
  const t0 = Date.now();
  let okSince = 0;
  while (Date.now() - t0 < timeout) {
    const s = await page.evaluate(() => {
      const spin = [...document.querySelectorAll(".animate-spin")].filter((e) => e.getBoundingClientRect().width > 0).length;
      const loadingText = /Loading/.test(document.body.innerText);
      const st = window.__characterStage;
      // the stage's own per-member state (private in TS, there at run time)
      const busy = !st || (st.actors ?? []).some((a) => a.status !== "ready" || a.livePending) || st.liveStageLoading;
      return { spin, loadingText, busy };
    }).catch(() => ({ spin: 1 }));
    const ok = !s.spin && !s.loadingText && !s.busy;
    if (ok) {
      okSince ||= Date.now();
      if (Date.now() - okSince >= settle) return;
    } else okSince = 0;
    await sleep(250);
  }
  console.warn("waitReady timed out");
}

// Drawn in the page so the screencast has it: an arrow that follows the mouse, a soft ring on each press.
function cursorOverlay() {
  const install = () => {
    if (document.getElementById("__demo_cursor")) return;
    const style = document.createElement("style");
    style.textContent = `
      #__demo_cursor{position:fixed;left:0;top:0;width:30px;height:30px;z-index:2147483647;pointer-events:none;
        transform:translate(-100px,-100px);filter:drop-shadow(0 2px 3px rgba(0,0,0,.45))}
      .__demo_ring{position:fixed;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;
        border:3px solid rgba(101,222,252,.95);background:rgba(147,138,255,.28);z-index:2147483646;pointer-events:none;
        animation:__demo_ring .5s ease-out forwards}
      @keyframes __demo_ring{from{transform:scale(.4);opacity:1}to{transform:scale(1.3);opacity:0}}`;
    document.documentElement.appendChild(style);
    const c = document.createElement("div");
    c.id = "__demo_cursor";
    c.innerHTML = `<svg width="30" height="30" viewBox="0 0 22 22"><path d="M2 1 L2 18 L6.5 14 L9.5 21 L12.5 19.6 L9.6 13 L15.5 13 Z"
      fill="#fff" stroke="#1b2230" stroke-width="1.3" stroke-linejoin="round"/></svg>`;
    document.documentElement.appendChild(c);
    const move = (e) => { c.style.transform = `translate(${e.clientX - 3}px,${e.clientY - 1}px)`; };
    addEventListener("pointermove", move, true);
    addEventListener("pointerdown", (e) => {
      move(e);
      if (window.__demoNoRing) return;
      const r = document.createElement("div");
      r.className = "__demo_ring";
      r.style.left = e.clientX + "px";
      r.style.top = e.clientY + "px";
      document.documentElement.appendChild(r);
      setTimeout(() => r.remove(), 550);
    }, true);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", install);
  else install();
}

export async function hideCursor(page, hide = true) {
  await page.evaluate((h) => {
    const c = document.getElementById("__demo_cursor");
    if (c) c.style.display = h ? "none" : "";
    window.__demoNoRing = h;
  }, hide);
}

let mouse = { x: W / 2, y: H / 2 };
/** Smooth eased mouse move (the overlay follows pointermove). */
export async function glide(page, to, ms = 450) {
  const from = { ...mouse };
  const steps = Math.max(8, Math.round(ms / 16));
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    await page.mouse.move(from.x + (to.x - from.x) * e, from.y + (to.y - from.y) * e);
    await sleep(ms / steps);
  }
  mouse = { ...to };
}

/** Glide to an element's middle (or a point inside its box) and click it. */
export async function clickOn(page, locator, { ms = 450, dx = 0.5, dy = 0.5, hold = 90, after = 250 } = {}) {
  const el = locator.first();
  await el.scrollIntoViewIfNeeded().catch(() => {});
  const b = await el.boundingBox();
  if (!b) throw new Error(`no box for ${locator}`);
  const p = { x: b.x + b.width * dx, y: b.y + b.height * dy };
  await glide(page, p, ms);
  await page.mouse.down();
  await sleep(hold);
  await page.mouse.up();
  await sleep(after);
  return p;
}

/** Time-based drag along a path f(k), k in 0..1, so the duration holds whatever a move costs. */
export async function dragPath(page, f, ms) {
  const p0 = f(0);
  await glide(page, p0, 300);
  await page.mouse.down();
  const t0 = Date.now();
  for (;;) {
    const k = Math.min(1, (Date.now() - t0) / ms);
    const p = f(k);
    await page.mouse.move(p.x, p.y);
    if (k >= 1) break;
    await sleep(8);
  }
  await page.mouse.up();
  mouse = f(1);
}

/** CDP screencast: every compositor frame as a JPEG with its timestamp. stop() writes them and an ffmpeg concat list. */
export async function startRecording(page, name, { maxWidth = W, maxHeight = H } = {}) {
  const dir = join(OUT, "takes", name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  // ack first, then write each JPEG in the background: holding a long take's frames in memory ran node out of heap
  // (60 fps x ~400 KB), and writing before the ack held the next frame back
  const raw = [];
  const writes = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    const file = join(dir, `f${String(raw.length).padStart(5, "0")}.jpg`);
    raw.push({ file, t: metadata.timestamp });
    writes.push(writeFile(file, Buffer.from(data, "base64")));
  });
  // every 2nd compositor frame: ~30 fps, what the trailer is cut at
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 93, maxWidth, maxHeight, everyNthFrame: 2 });
  const marks = [];
  // stepped capture (virtualOn): the screencast stopped, each frame a screenshot taken after the page's clock has moved
  // 1/30 s, on a timeline continuing the screencast's (vt, in the same wall-clock seconds)
  let vt = null;
  return {
    dir,
    /** A named moment in the take (seconds from its first frame, worked out at stop). */
    mark(label) { marks.push({ label, at: vt ?? Date.now() / 1000 }); },
    /** The take's clock: wall-clock seconds, or the stepped timeline's once virtualOn has been called. */
    now() { return vt ?? Date.now() / 1000; },
    /** Stop the screencast; frames come from vframe() from here on, 1/30 s apart. */
    async virtualOn() {
      await cdp.send("Page.stopScreencast").catch(() => {});
      await sleep(200);
      // on the 30 fps grid of the clip encode.mjs makes (its fps filter takes the frame nearest each 1/30 s): a frame
      // between two grid points can go to either, and doubles one and drops the next
      const t0 = raw[0]?.t ?? Date.now() / 1000;
      const from = Math.max(Date.now() / 1000, (raw[raw.length - 1]?.t ?? 0) + 1 / 30);
      vt = t0 + Math.ceil((from - t0) * 30) / 30;
      return vt;
    },
    /** One stepped frame: a fresh screenshot of the page as it is now, at the stepped timeline's next 1/30 s. */
    async vframe() {
      const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 93, captureBeyondViewport: false });
      const file = join(dir, `f${String(raw.length).padStart(5, "0")}.jpg`);
      raw.push({ file, t: vt });
      writeFileSync(file, Buffer.from(data, "base64"));
      vt += 1 / 30;
    },
    async stop() {
      // a still page sends few frames: keep the last one on screen until now
      const end = vt ?? Date.now() / 1000;
      await cdp.send("Page.stopScreencast").catch(() => {});
      await sleep(300);
      await Promise.all(writes);
      let list = "";
      raw.forEach(({ file, t }, i) => {
        const d = i + 1 < raw.length ? raw[i + 1].t - t : Math.max(1 / 30, end - t);
        list += `file '${file}'\nduration ${d.toFixed(6)}\n`;
      });
      if (raw.length) list += `file '${raw[raw.length - 1].file}'\n`;
      writeFileSync(join(dir, "list.txt"), list);
      const t0 = raw[0]?.t ?? end;
      const info = { frames: raw.length, span: end - t0, t0, size: [maxWidth, maxHeight], marks: marks.map((m) => ({ label: m.label, t: +(m.at - t0).toFixed(2) })) };
      writeFileSync(join(dir, "take.json"), JSON.stringify(info, null, 2));
      console.log(`${name}: ${raw.length} frames over ${info.span.toFixed(1)} s (${(raw.length / info.span).toFixed(1)} fps)`, info.marks);
      return info;
    },
  };
}

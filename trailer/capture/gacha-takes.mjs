// The gacha trailer's takes: real UI of gacha.html and the card view recorded from a dev server of agents/156-gacha.
//   node trailer/capture/gacha-takes.mjs [take ...]     (no names: all, in order)
// Dev server (a checkout of agents/156-gacha with public/assets linked to the local store, never `vite build` there):
//   VITE_BETA=1 VITE_ASSET_BASE_URL= npx vite --port 5298 --host 127.0.0.1     (SITE=http://127.0.0.1:5298/)
// Takes go to ~/.cache/hasu-web-reader/trailer156/takes/<name>/; encode.mjs (TRAILER_NAME=trailer156) makes clips.
// Phone takes are 430 x 932 at 2x (860 x 1864 frames); a pull take also records the page's own sound (sound.webm).
process.env.TRAILER_NAME ||= "trailer156";
process.env.SITE ||= "http://127.0.0.1:5298/";
const { OUT, SITE, clickOn, glide, launch, sleep, startRecording, dragPath } = await import("./common.mjs");
const { join } = await import("node:path");
const { mkdirSync, writeFileSync } = await import("node:fs");

const PHONE = { width: 430, height: 932, dpr: 2, mobile: true, cursor: false };
const PHONE_REC = { maxWidth: 860, maxHeight: 1864 };
// Desk takes at 2x: a 1920 x 1080 layout drawn into 3840 x 2160 (common.mjs launch's zoom; a deviceScaleFactor of 2
// doesn't reach a screencast, which sends CSS-size frames). The trailer zooms into them up to 2x: at 1x the page drew
// a 512 px card art into 75 px with speckled edges (its own rendering: a 1x screenshot shows the same), which the zoom
// magnified; at 2x the art is drawn at 150 px, clean. The trailer still places them in 1920 x 1080 coordinates.
const DESK = { cursor: false, width: 3840, height: 2160, dpr: 1, zoom: 2 };
const DESK_REC = { maxWidth: 3840, maxHeight: 2160 };
const DEBUG = join(OUT, "debug");
mkdirSync(DEBUG, { recursive: true });

// Hidden in every take: the beta's feedback tab (not part of the release).
async function prep(page) {
  // every pointer event the page gets (wall clock, CSS px), for the trailer's touch indicator (input.json); sent out as
  // it happens, so a navigation in the middle of a take loses none
  page.__input = [];
  await page.exposeFunction("__logInput", (e) => page.__input.push(e));
  await page.addInitScript(() => {
    // a page clock the capture can step (window.__v): off, the page runs on its own; on (__vstart), performance.now and
    // requestAnimationFrame stand still until __vstep(seconds) moves them, so a stepped capture gets every frame of a
    // rAF-driven animation (the result screen's) however long each screenshot takes
    const now = performance.now.bind(performance), raf = requestAnimationFrame.bind(window), caf = cancelAnimationFrame.bind(window);
    const v = (window.__v = { on: false, t: 0, wall: 0, q: new Map(), id: 1e7 });
    performance.now = () => (v.on ? v.t : now());
    window.requestAnimationFrame = (cb) => { if (!v.on) return raf(cb); v.q.set(++v.id, cb); return v.id; };
    window.cancelAnimationFrame = (id) => { v.q.delete(id); caf(id); };
    window.__vstart = (wall) => { v.t = now(); v.wall = wall; v.on = true; };
    window.__vstep = (dt) => { v.t += dt * 1000; v.wall += dt; const q = [...v.q.values()]; v.q.clear(); for (const cb of q) cb(v.t); };
    // after a step: React's render (its scheduler's tasks), then two real frames, so the screenshot has the new state
    window.__vsettle = () => new Promise((r) => setTimeout(() => raf(() => raf(r)), 0));
    for (const type of ["pointerdown", "pointermove", "pointerup"]) {
      addEventListener(type, (e) => {
        if (e.isPrimary === false) return;
        window.__logInput({ t: v.on ? v.wall : Date.now() / 1000, type: type.slice(7), x: e.clientX, y: e.clientY });
      }, true);
    }
  });
  await page.addInitScript(() => {
    const css = '[aria-label="Send feedback"]{display:none!important}';
    const add = () => { const s = document.createElement("style"); s.textContent = css; document.documentElement.appendChild(s); };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", add); else add();
    // forced draws: window.__force (a queue of 32-bit values for crypto.getRandomValues' one-word calls; null = random);
    // with window.__forceCards, only drawCard's calls take from it (by the call stack: the dev server's code keeps its
    // names), so a gift item draw or anything else calling it can't shift the cards (a take on 2026-12-21 lost its LR so)
    const orig = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = (a) => {
      const q = window.__force;
      if (q && q.length && a instanceof Uint32Array && a.length === 1 && (!window.__forceCards || /drawCard/.test(new Error().stack ?? ""))) {
        const v = q.shift(); if (v !== null && v !== undefined) { a[0] = v; return a; }
      }
      return orig(a);
    };
  });
}

// The page's own sound: everything reaching an AudioContext's destination, mirrored into a MediaRecorder.
async function tapAudio(page) {
  await page.addInitScript(() => {
    const orig = AudioNode.prototype.connect;
    window.__rec = { chunks: [], t0: 0 };
    AudioNode.prototype.connect = function (dest, ...rest) {
      const r = orig.call(this, dest, ...rest);
      try {
        if (dest instanceof AudioDestinationNode) {
          const c = this.context;
          if (!c.__tap) {
            c.__tap = c.createMediaStreamDestination();
            const mr = new MediaRecorder(c.__tap.stream, { mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 192000 });
            mr.ondataavailable = (e) => e.data.size && window.__rec.chunks.push(e.data);
            mr.start(250);
            window.__rec.t0 = Date.now();
            window.__rec.mr = mr;
          }
          orig.call(this, c.__tap);
        }
      } catch (e) { console.warn("tap", e); }
      return r;
    };
  });
}
async function saveAudio(page, dir) {
  const got = await page.evaluate(async () => {
    const r = window.__rec;
    if (!r?.mr) return null;
    await new Promise((res) => { r.mr.onstop = res; r.mr.stop(); });
    const blob = new Blob(r.chunks, { type: "audio/webm" });
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = ""; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { b64: btoa(s), t0: r.t0 };
  });
  if (!got) { console.warn("no audio recorded"); return null; }
  writeFileSync(join(dir, "sound.webm"), Buffer.from(got.b64, "base64"));
  return got.t0 / 1000;
}

/**
 * When the page plays what (events.json, wall-clock seconds like take.json's t0): every AudioBufferSourceNode.start with
 * the file its buffer came from (voices, BGMs, SEs), and each <video>'s playing / ended (the UR get movies), so the
 * trailer can put the game's own files at the moments the page played them.
 */
async function logPlayback(page) {
  await page.addInitScript(() => {
    window.__log = [];
    const ab = new WeakMap(), buf = new WeakMap();
    const arrayBuffer = Response.prototype.arrayBuffer;
    Response.prototype.arrayBuffer = async function () { const b = await arrayBuffer.call(this); ab.set(b, this.url); return b; };
    const decode = BaseAudioContext.prototype.decodeAudioData;
    BaseAudioContext.prototype.decodeAudioData = function (data, ...rest) {
      const url = ab.get(data);
      const p = decode.call(this, data, ...rest);
      p.then((b) => url && buf.set(b, url)).catch(() => {});
      return p;
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when = 0, offset = 0, ...rest) {
      window.__log.push({ t: Date.now() / 1000, ev: "start", url: buf.get(this.buffer) ?? null, dur: this.buffer?.duration, when, offset,
        now: this.context.currentTime, loop: this.loop });
      return start.call(this, when, offset, ...rest);
    };
    for (const ev of ["playing", "ended"]) {
      document.addEventListener(ev, (e) => {
        const v = e.target;
        if (v instanceof HTMLVideoElement) window.__log.push({ t: Date.now() / 1000, ev, src: v.currentSrc.slice(0, 80), dur: v.duration, loop: v.loop });
      }, true);
    }
  });
}

/** Seed the save (and sound on) before the page's code reads it. */
async function seed(page, save, path = "gacha.html") {
  await page.goto(SITE + path, { waitUntil: "domcontentloaded" });
  await page.evaluate((s) => { localStorage.clear(); if (s) localStorage.setItem("gacha:v1", JSON.stringify(s)); localStorage.setItem("gacha:sound", "1"); }, save);
}
const base = () => ({ v: 1, sisca: 0, paid: 0, tickets: {}, owned: {}, petal: 0, lb: {}, petalLb: {}, points: {}, exchanged: {}, plays: {}, prizes: {}, items: {}, prizeItems: 1, history: [] });
const ownedSave = (series, extra = {}) => {
  const s = base();
  const now = Date.now();
  series.forEach((id, i) => (s.owned[id] = now - i * 3600000));
  return { ...s, ...extra };
};
const btn = (page, name) => page.getByRole("button", { name, exact: false });
const wait = async (page, fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(150); } return false; };

const TAKES = {
  // 1. The top screen on a desktop: the banner's own movie, the strip of 215 banners, prev / next, search and filters.
  async g01_top_desk() {
    const { ctx, page } = await launch("g01", DESK);
    await prep(page);
    await tapAudio(page);
    await seed(page, null);
    await page.goto(SITE + "gacha.html?g=1050409", { waitUntil: "domcontentloaded" });
    await sleep(8000);
    await page.mouse.move(3400, 1800); // (desk takes: pointer px of the 3840 viewport)
    const rec = await startRecording(page, "g01_top_desk", DESK_REC);
    // each banner's movie from 2.6 s before its end (marked when it was seeked): its last shot, the members
    let mv = await topMovieEnding(page, ""); rec.mark("end0"); await sleep(2500); rec.mark("hold");
    for (let i = 0; i < 4; i++) {
      await clickOn(page, btn(page, "前のガチャ"), { ms: 380 }); rec.mark("step");
      mv = await topMovieEnding(page, mv.src); rec.mark(`end${i + 1}`); await sleep(2500);
    }
    // search: a member's name, the banner list narrowing to hers (from the top of the list: it was scrolled to the
    // banner on screen), held; then one of hers tapped, O.N.G.E.K.I. Re:Fresh, its movie's last shot on her UR
    await clickOn(page, btn(page, "検索"), { ms: 600 }); rec.mark("search"); await sleep(500);
    await page.keyboard.type("夕霧綴理", { delay: 160 });
    await page.evaluate(() => { const l = document.querySelector(".overflow-y-auto.overscroll-contain"); if (l) l.scrollTop = 0; });
    rec.mark("typed"); await sleep(1600); rec.mark("held");
    const prev = mv.src;
    await clickOn(page, page.locator('button:has(img[src*="banner/1050324."])'), { ms: 550 }); rec.mark("pick");
    mv = await topMovieEnding(page, prev, 3.0); rec.mark("her"); await sleep(2300); rec.mark("herHeld");
    await finish(page, rec); await ctx.close();
  },

  // 2. The top screen on a phone: the game's own top, its carousel swiped.
  async g02_top_phone() {
    const { ctx, page } = await launch("g02", PHONE);
    await prep(page);
    await tapAudio(page);
    await seed(page, null);
    await page.goto(SITE + "gacha.html?g=1050409", { waitUntil: "domcontentloaded" });
    await sleep(8000);
    const rec = await startRecording(page, "g02_top_phone", PHONE_REC);
    // the first banner held ~2 s on its movie's last shot, then two flicks (0.45 s each), each new banner left to settle
    // before the next
    let mv = await topMovieEnding(page, "", 5.0); rec.mark("end0");
    await sleep(1900); rec.mark("hold");
    for (let i = 0; i < 2; i++) {
      await dragPath(page, (k) => ({ x: 340 - 260 * k, y: 862 }), 450); rec.mark("swipe");
      mv = await topMovieEnding(page, mv.src, 3.0); rec.mark(`end${i + 1}`); await sleep(900);
    }
    await finish(page, rec); await ctx.close();
  },

  // 3. A 10-pull on a phone, with its sound: the pack, R and SR cards by rarity, the LR's cut-in and movie, the result
  //    with its game animations, then the gift bonus. Banner 1050320, slots 1-9 R/SR, slot 10 LR 1022702 (40000).
  async g03_pull_phone() {
    const { ctx, page } = await launch("g03", PHONE);
    await prep(page);
    await tapAudio(page);
    await logPlayback(page);
    await seed(page, null);
    await page.goto(SITE + "gacha.html?g=1050320", { waitUntil: "domcontentloaded" });
    await sleep(8000);
    await page.mouse.click(215, 200); // a first tap: lets sound start where autoplay doesn't
    await sleep(800);
    // R from 2,200,000 and SR from 400,000 (of 10^7) in this banner's tiers: spread over each range for different cards
    const R = (k) => 2200000 + k * 830000, SR = (k) => 400000 + k * 590000;
    await page.evaluate((q) => ((window.__force = q), (window.__forceCards = true)), [R(0), SR(0), R(2), R(5), SR(1), R(7), R(3), SR(2), R(9), 40000]);
    const rec = await startRecording(page, "g03_pull_phone", PHONE_REC);
    await sleep(1200);
    await clickOn(page, page.locator('button[aria-label^="10回"]'), { ms: 500 }); rec.mark("ten"); await sleep(1300);
    await clickOn(page, page.getByRole("button", { name: /^(引く|ガチャを引く)$/ }), { ms: 450 }); rec.mark("draw");
    await wait(page, async () => (await page.getByRole("button", { name: "Skip" }).count()) > 0, 60000); rec.mark("anim");
    await sleep(2600);
    // the pack torn open with a swipe across its top (the page opens it on the touch; the swipe is what a player does)
    await dragPath(page, (k) => ({ x: 95 + 240 * k, y: 300 - 12 * k }), 320); rec.mark("packTap");
    // each card waits on a tap once its info plate is up (the AwaitTapClip): tap a beat after it shows, as a player would;
    // the LR's cut-in and movie play by themselves, its loop then waits too
    const info = page.locator('img[src*="image_gacha_cardinfo_"]');
    for (let i = 0; i < 10; i++) {
      // the plate gone first (with the pull's files cached, the preloaded plates are still there when the pack opens)
      await wait(page, async () => (await info.count()) === 0, 8000);
      // the LR: on once its get movie's loop plays (its plate comes up far into the loop)
      const shown = i === 9
        ? await wait(page, async () => (await page.locator('video[loop][src^="blob:"]').count()) > 0, 70000)
        : await wait(page, async () => (await info.count()) > 0 && (await info.first().isVisible()), 20000);
      rec.mark(shown ? `card${i + 1}` : `card${i + 1}-noinfo`);
      // a reveal held a while (the trailer stays on them), the LR's loop a few seconds
      await sleep(i === 9 ? 3500 : 2600);
      // from the LR's last tap on, stepped: the screencast caught the result's fly-in at 17 fps (a 367 ms gap) while
      // the page itself drew it at a steady 60 (rAF deltas 16.7 ms, with or without a screencast running)
      if (i === 9) {
        // a tap to the loop if it isn't there yet, another to end the card: tapped until the result's ten cards are up
        await vstart(page, rec);
        const up = () => page.evaluate(() => document.querySelectorAll('img[src*="/assets/gacha/card/"]').length >= 10);
        for (let k = 0; k < 4 && !(await up()); k++) {
          await vclick(page, rec, { x: 215, y: 420 });
          for (let f = 0; f < 45 && !(await up()); f++) await vsteps(page, rec, 1);
        }
        rec.mark("resultIn");
        break;
      }
      await page.mouse.click(215, 420);
      await wait(page, async () => (await info.count()) === 0, 8000);
      if (await page.getByRole("button", { name: /^(次へ|OK)$/ }).count()) break;
    }
    // the result's fly-in, every 1/30 s, until 次へ shows; held 3.5 s; 次へ; the gifts 3.5 s
    for (let i = 0; i < 300 && !(await page.getByRole("button", { name: /^(次へ|OK)$/ }).count()); i++) await vsteps(page, rec, 1);
    rec.mark("result"); await vsteps(page, rec, 105);
    const next = page.getByRole("button", { name: /^次へ$/ });
    if (await next.count()) { await vclick(page, rec, next); rec.mark("gift"); await vsteps(page, rec, 105); }
    const t1 = await rec.stop();
    const at = await saveAudio(page, rec.dir);
    writeFileSync(join(rec.dir, "sound.json"), JSON.stringify({ audioStartWall: at }));
    writeFileSync(join(rec.dir, "events.json"), JSON.stringify(await page.evaluate(() => window.__log), null, 1));
    saveInput(page, rec.dir);
    const hist = await page.evaluate(() => JSON.parse(localStorage.getItem("gacha:v1") || "{}").history?.[0]);
    console.log("cards:", JSON.stringify(hist?.cards?.map?.((c) => c.series ?? c)));
    await ctx.close();
  },
};


/** Stop a take and keep the page's sound with it (sound.webm, and when it started: sound.json). */
async function finish(page, rec) {
  await rec.stop();
  const at = await saveAudio(page, rec.dir);
  writeFileSync(join(rec.dir, "sound.json"), JSON.stringify({ audioStartWall: at }));
  saveInput(page, rec.dir);
}
/** Stepped capture: the screencast off, the page's clock held (window.__v) from the take's own clock on. */
async function vstart(page, rec) {
  const wall = await rec.virtualOn();
  await page.evaluate((w) => window.__vstart(w), wall);
}
/** n stepped frames: the page's clock on 1/30 s, its rAF callbacks run, a moment for React to render, a screenshot. */
async function vsteps(page, rec, n) {
  for (let i = 0; i < n; i++) {
    await page.evaluate(async () => { window.__vstep(1 / 30); await window.__vsettle(); });
    await rec.vframe();
  }
}
/** A tap in stepped capture: the pointer glides there over 12 frames, presses for 3, releases. */
async function vclick(page, rec, target) {
  const p = typeof target.x === "number" ? target : await (async () => { const b = await target.first().boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })();
  const from = page.__vmouse ?? { x: p.x + 60, y: p.y + 90 };
  for (let k = 1; k <= 12; k++) {
    const e = k / 12 < 0.5 ? 4 * (k / 12) ** 3 : 1 - (-2 * (k / 12) + 2) ** 3 / 2;
    await page.mouse.move(from.x + (p.x - from.x) * e, from.y + (p.y - from.y) * e);
    await vsteps(page, rec, 1);
  }
  await page.mouse.down(); await vsteps(page, rec, 3);
  await page.mouse.up(); await vsteps(page, rec, 1);
  page.__vmouse = p;
}
/** The take's pointer events (input.json: wall-clock t like take.json's t0, CSS px, down / move / up). */
function saveInput(page, dir) {
  writeFileSync(join(dir, "input.json"), JSON.stringify(page.__input ?? []));
}
/**
 * Seek the top screen's movie to its ending (the members' art; it opens on a background), `left` s before its end,
 * once a new one is up: the trailer shows each banner's last shot. Returns the movie's length, or 0 with none.
 */
async function topMovieEnding(page, prevSrc, left = 2.6) {
  // the new banner's movie (a still banner has none: give up after 2 s), then every element playing it (on a desktop
  // the column's and the blurred one behind it) seeked together
  const ok = await wait(page, () => page.evaluate((prev) => {
    const v = [...document.querySelectorAll("video")].find((x) => /top-movie/.test(x.currentSrc) && x.offsetWidth > 0);
    return !!v && v.currentSrc !== prev && v.readyState >= 1 && v.duration > 0;
  }, prevSrc), 2000);
  if (!ok) return { src: prevSrc, dur: 0 };
  return page.evaluate((left) => {
    const vs = [...document.querySelectorAll("video")].filter((x) => /top-movie/.test(x.currentSrc) && x.offsetWidth > 0);
    const src = vs[0].currentSrc;
    for (const v of vs) if (v.currentSrc === src) v.currentTime = Math.max(0, v.duration - left);
    return { src, dur: vs[0].duration };
  }, left);
}
const shot = (page, name) => page.screenshot({ path: join(DEBUG, `${name}.png`) }).catch(() => {});
/** Click the first visible element whose accessible name matches, gliding the cursor to it. */
async function tap(page, re, opts = {}) {
  const loc = page.getByRole(opts.role ?? "button", { name: re });
  const n = await loc.count();
  for (let i = 0; i < n; i++) {
    const el = loc.nth(i);
    if (await el.isVisible().catch(() => false)) { await clickOn(page, el, opts); return true; }
  }
  console.warn("no visible", re.toString()); return false;
}
/** Click the first visible element showing exactly this text (the card page's toggles aren't plain buttons). */
async function tapText(page, text, opts = {}) {
  const loc = page.getByText(text, { exact: true });
  const n = await loc.count();
  for (let i = 0; i < n; i++) {
    const el = loc.nth(i);
    if (await el.isVisible().catch(() => false)) { await clickOn(page, el, opts); return true; }
  }
  console.warn("no visible text", text); return false;
}
// a pool of the banner 1050320's cards, for owned-card saves
async function poolOf(page, id) {
  return page.evaluate(async (id) => {
    const g = await (await fetch(`/data/gacha/${id}.json`)).json();
    return [...new Set(g.tiers.flatMap((t) => t.cards.map((c) => String(c[0]))))];
  }, id);
}

Object.assign(TAKES, {
  // 4. Exchange points: the row, the exchange list, a card's confirm, its reveal and result.
  async g04_exchange_desk() {
    const { ctx, page } = await launch("g04", DESK);
    await prep(page);
    await tapAudio(page);
    await seed(page, null);
    const pool = await poolOf(page, 1050320);
    await seed(page, ownedSave(pool.slice(0, 40), { points: { "1050320": 300 } }));
    await page.goto(SITE + "gacha.html?g=1050320", { waitUntil: "domcontentloaded" });
    await sleep(8000);
    await page.mouse.move(3400, 1800); // (desk takes: pointer px of the 3840 viewport)
    const rec = await startRecording(page, "g04_exchange_desk", DESK_REC);
    await sleep(1500);
    await tap(page, /ポイントで引き換える/, { ms: 600 }); rec.mark("list"); await sleep(2600); await shot(page, "g04-list");
    await page.mouse.move(1920, 1200); await page.mouse.wheel(0, 1000); await sleep(1400); await page.mouse.wheel(0, -1000); await sleep(800);
    await tap(page, /^引き換え$/, { ms: 600 }); rec.mark("confirm"); await sleep(2400); await shot(page, "g04-confirm");
    await tap(page, /^引き換える$/, { ms: 500 }); rec.mark("reveal"); await sleep(11000);
    for (let i = 0; i < 10 && !(await page.getByRole("button", { name: /^OK$/ }).count()); i++) { await page.mouse.click(960, 540); await sleep(1300); }
    rec.mark("result"); await sleep(3000); await shot(page, "g04-result");
    await finish(page, rec); await ctx.close();
  },

  // 5. Pull-count prizes: the row with its badge, the prize list, 受取, the received popup (banner 1050408).
  async g05_prize_desk() {
    const { ctx, page } = await launch("g05", DESK);
    await prep(page);
    await tapAudio(page);
    await seed(page, ownedSave([], { plays: { "1050408": 47 } }));
    await page.goto(SITE + "gacha.html?g=1050408", { waitUntil: "domcontentloaded" });
    await sleep(7000);
    await page.mouse.move(3400, 1800); // (desk takes: pointer px of the 3840 viewport)
    const rec = await startRecording(page, "g05_prize_desk", DESK_REC);
    await sleep(1500);
    await tap(page, /プライズ/, { ms: 600 }); rec.mark("list"); await sleep(2600); await shot(page, "g05-list");
    await tap(page, /^受取(?!済)/, { ms: 500 }); rec.mark("receive"); await sleep(2600); await shot(page, "g05-received");
    await page.keyboard.press("Escape"); await sleep(1200);
    await finish(page, rec); await ctx.close();
  },

  // 6. Select tickets: a ticket's entry among the banners (4030013, its own movie), the shop button, the exchange,
  //    one tap to take a ticket, its cards, the confirm and the card's reveal.
  async g06_ticket_desk() {
    const { ctx, page } = await launch("g06", DESK);
    await prep(page);
    await tapAudio(page);
    await seed(page, null);
    await page.goto(SITE + "gacha.html?g=4030013", { waitUntil: "domcontentloaded" });
    await sleep(8000);
    await page.mouse.move(3400, 1800); // (desk takes: pointer px of the 3840 viewport)
    const rec = await startRecording(page, "g06_ticket_desk", DESK_REC);
    await sleep(2500); await shot(page, "g06-entry");
    await tap(page, /セレクトチケットを購入/, { ms: 600 }); rec.mark("shop"); await sleep(2400); await shot(page, "g06-shop");
    await tap(page, /^受け取る/, { ms: 600 }); rec.mark("take"); await sleep(1600);
    await tap(page, /^選択$/, { ms: 500 }); rec.mark("cards"); await sleep(2500); await shot(page, "g06-cards");
    await tap(page, /^引き換え$/, { ms: 500 }); rec.mark("confirm"); await sleep(2200); await shot(page, "g06-confirm");
    await tap(page, /^引き換える$/, { ms: 500 }); rec.mark("reveal"); await sleep(9000);
    await shot(page, "g06-after");
    await finish(page, rec); await ctx.close();
  },

  // 7. The game-style menu, its shop list and the petal coin exchange: a member, a card, MAX, OK.
  async g07_menu_petal_desk() {
    const { ctx, page } = await launch("g07", DESK);
    await prep(page);
    await tapAudio(page);
    await seed(page, null);
    const pool = await poolOf(page, 1050320);
    await seed(page, ownedSave(pool.slice(0, 60), { petal: 180, lb: { [pool[0]]: 40, [pool[1]]: 80 } }));
    await page.goto(SITE + "gacha.html?g=1050409", { waitUntil: "domcontentloaded" });
    await sleep(8000);
    await page.mouse.move(3400, 1800); // (desk takes: pointer px of the 3840 viewport)
    const rec = await startRecording(page, "g07_menu_petal_desk", DESK_REC);
    await sleep(1200);
    await tap(page, /^メニュー$/, { ms: 600 }); rec.mark("menu"); await sleep(2600); await shot(page, "g07-menu");
    await tap(page, /ショップ/, { ms: 600 }); rec.mark("shops"); await sleep(2000); await shot(page, "g07-shops");
    await tap(page, /ペタルコイン交換所/, { ms: 600 }); rec.mark("petal"); await sleep(2400); await shot(page, "g07-petal");
    await tap(page, /^交換$/, { ms: 600 }); rec.mark("confirm"); await sleep(1600);
    await tap(page, /^MAX$/, { ms: 450 }); rec.mark("max"); await sleep(1500); await shot(page, "g07-max");
    await tap(page, /^OK$/, { ms: 450 }); rec.mark("done"); await sleep(2200); await shot(page, "g07-done");
    await finish(page, rec); await ctx.close();
  },

  // 8. The card view's list: every card, the game's filters.
  async g08_cards_desk() {
    const { ctx, page } = await launch("g08", DESK);
    await prep(page);
    await tapAudio(page);
    await seed(page, null, "cards.html");
    await page.goto(SITE + "cards.html", { waitUntil: "domcontentloaded" });
    await sleep(6000);
    await page.mouse.move(3400, 1800); // (desk takes: pointer px of the 3840 viewport)
    const rec = await startRecording(page, "g08_cards_desk", DESK_REC);
    // the list, then 絞り込み: LR picked, OK, the list narrowed (its count too), held
    await sleep(1800); rec.mark("list");
    await tap(page, /絞り込み/, { ms: 600 }); rec.mark("filter"); await sleep(1300);
    await clickOn(page, page.getByRole("radio", { name: "LR", exact: true }), { ms: 500 }); rec.mark("pick"); await sleep(900);
    await clickOn(page, page.getByRole("button", { name: "OK", exact: true }), { ms: 500 }); rec.mark("ok"); await sleep(3200); rec.mark("held");
    await shot(page, "g08-narrowed");
    await finish(page, rec); await ctx.close();
  },

  // 9. A card's page: before / after training, full screen and rotate, the home movie, the Get movie, a voice, the
  //    level slider, the skills (Dream Believers, Kozue).
  async g09_card_desk() {
    const { ctx, page } = await launch("g09", DESK);
    await prep(page);
    await tapAudio(page);
    await seed(page, null, "cards.html");
    await page.goto(SITE + "card/1021501.html", { waitUntil: "domcontentloaded" });
    await sleep(7000);
    await page.mouse.move(3400, 1800); // (desk takes: pointer px of the 3840 viewport)
    const rec = await startRecording(page, "g09_card_desk", DESK_REC);
    await sleep(1500); await shot(page, "g09-page");
    await tapText(page, "特訓後", { ms: 600 }); rec.mark("after"); await sleep(1800);
    await tapText(page, "特訓前", { ms: 500 }); rec.mark("before"); await sleep(1500);
    await tapText(page, "ホーム", { ms: 600 }); rec.mark("home"); await sleep(3500);
    await tapText(page, "獲得演出", { ms: 600 }); rec.mark("get"); await sleep(6000);
    await tapText(page, "イラスト", { ms: 500 }); await sleep(900);
    await tap(page, /拡大|Full screen/, { ms: 500 }); rec.mark("full"); await sleep(1500);
    await tap(page, /回転|Rotate/, { ms: 500 }); rec.mark("rotate"); await sleep(2000);
    await page.keyboard.press("Escape"); await sleep(900);
    const slider = page.locator('input[type="range"]').first();
    if (await slider.count()) {
      await slider.scrollIntoViewIfNeeded(); await sleep(700);
      const b = await slider.boundingBox();
      if (b) { await dragPath(page, (k) => ({ x: b.x + b.width * (0.98 - 0.8 * k), y: b.y + b.height / 2 }), 1400); rec.mark("level"); await sleep(1300); }
    }
    await tapText(page, "ガチャ 2", { ms: 500 }); rec.mark("voice"); await sleep(2500);
    await page.mouse.move(1920, 1400); for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 600); await sleep(300); } rec.mark("skills"); await sleep(1800);
    await shot(page, "g09-skills");
    await finish(page, rec); await ctx.close();
  },

  // 10. The same page on a phone.
  async g10_card_phone() {
    const { ctx, page } = await launch("g10", PHONE);
    await prep(page);
    await tapAudio(page);
    await seed(page, null, "cards.html");
    await page.goto(SITE + "card/1021501.html", { waitUntil: "domcontentloaded" });
    await sleep(7000);
    const rec = await startRecording(page, "g10_card_phone", PHONE_REC);
    await sleep(1800);
    await tapText(page, "ホーム", { ms: 500 }); rec.mark("home"); await sleep(3000);
    await dragPath(page, (k) => ({ x: 215, y: 760 - 420 * k }), 900); rec.mark("scroll"); await sleep(1800);
    await dragPath(page, (k) => ({ x: 215, y: 760 - 420 * k }), 900); await sleep(1800);
    await finish(page, rec); await ctx.close();
  },
});

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(TAKES);
for (const n of names) {
  if (!TAKES[n]) throw new Error(`no take ${n}`);
  console.log("take", n);
  await TAKES[n]();
}

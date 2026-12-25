// The trailer's takes: real UI of characters.html recorded from the dev server, one take per feature.
//   node trailer/capture/takes.mjs [take ...]      (no names: all of them, in order)
// Needs the dev server: VITE_ASSET_BASE_URL= npx vite --port 5297 --host 127.0.0.1 (public/assets -> the local store).
// Each take writes ~/.cache/hasu-web-reader/trailer161/takes/<name>/ (JPEG frames, list.txt, take.json with marks);
// encode.mjs turns them into clips. Downloads (Save) go to ~/.cache/hasu-web-reader/trailer161/public/save/.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  OUT, SITE, clickOn, dragPath, glide, hideCursor, launch, sleep, startRecording, waitReady,
} from "./common.mjs";

const SAVE_DIR = join(OUT, "public", "save");
const DEBUG = join(OUT, "debug");
mkdirSync(SAVE_DIR, { recursive: true });
mkdirSync(DEBUG, { recursive: true });

// --- stepped capture (the gacha trailer's: capture/gacha-takes.mjs on trailer/gacha) ----------------------------------

/**
 * A page clock the capture can step (window.__v): off, the page runs on its own; on (__vstart), performance.now and
 * requestAnimationFrame stand still until __vstep(seconds) moves them, so a stepped capture gets every frame.
 */
async function installVirtualClock(page) {
  if (page.__vclock) return;
  page.__vclock = true;
  await page.addInitScript(() => {
    const now = performance.now.bind(performance), raf = requestAnimationFrame.bind(window), caf = cancelAnimationFrame.bind(window);
    const v = (window.__v = { on: false, t: 0, wall: 0, q: new Map(), id: 1e7 });
    performance.now = () => (v.on ? v.t : now());
    window.requestAnimationFrame = (cb) => { if (!v.on) return raf(cb); v.q.set(++v.id, cb); return v.id; };
    window.cancelAnimationFrame = (id) => { v.q.delete(id); caf(id); };
    window.__vstart = (wall) => { v.t = now(); v.wall = wall; v.on = true; };
    window.__vstep = (dt) => { v.t += dt * 1000; v.wall += dt; const q = [...v.q.values()]; v.q.clear(); for (const cb of q) cb(v.t); };
    // after a step: React's render, then two real frames, so the screenshot has the new state
    window.__vsettle = () => new Promise((r) => setTimeout(() => raf(() => raf(r)), 0));
  });
}
/** n stepped frames: the page's clock on 1/30 s, its rAF callbacks run, a moment to render, a screenshot. */
async function vsteps(page, rec, n) {
  for (let i = 0; i < n; i++) {
    await page.evaluate(async () => { window.__vstep(1 / 30); await window.__vsettle(); });
    await rec.vframe();
  }
}
/** A click in stepped capture: the pointer glides there over 12 frames, presses for 3, releases. */
async function vclick(page, rec, target) {
  const el = target.first();
  await el.scrollIntoViewIfNeeded().catch(() => {});
  const b = await el.boundingBox();
  const p = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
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

// --- page helpers ---------------------------------------------------------------------------------------------------

const rail = (page) => page.getByRole("navigation", { name: "Sections" }).last();
const tabBtn = (page, name) => rail(page).getByRole("button", { name, exact: true });
const win = (page, label) => page.locator(`section[aria-label="${label}"]`);

async function openTab(page, name, opts) {
  const b = tabBtn(page, name);
  if ((await b.getAttribute("aria-pressed")) !== "true") await clickOn(page, b, opts);
  await sleep(400);
}
async function closeWindow(page, opts) {
  const x = page.locator("section[aria-label] button[aria-label=Close]");
  if (await x.count()) await clickOn(page, x, opts);
  await sleep(350);
}

/** A fresh start: no saved scene, favourites or looks; Kaho alone in the club room's doorway. */
async function fresh(page, query = "") {
  // leave first (the page keeps its scene on pagehide), then wipe the origin's storage
  await page.goto("about:blank");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Storage.clearDataForOrigin", { origin: new URL(SITE).origin, storageTypes: "local_storage,session_storage" });
  await cdp.detach();
  await page.goto(`${SITE}characters.html${query}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__characterStage, null, { timeout: 120000 });
  await waitReady(page, { settle: 2500 });
  await page.mouse.move(1900, 540);
}

/** Whether the controls over the stage are showing (the header's opacity). */
const chromeShown = (page) => page.evaluate(() => {
  const h = document.querySelector("header");
  return h ? getComputedStyle(h).opacity !== "0" : false;
});
/** Tap an empty part of the stage to hide (or show) the controls. */
async function setChrome(page, on, at = { x: 120, y: 760 }) {
  for (let i = 0; i < 3 && (await chromeShown(page)) !== on; i++) {
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await sleep(60);
    await page.mouse.up();
    await sleep(700);
  }
}

/** Where a point of the chosen member is on screen: her hips (or another humanoid bone), CSS px. */
const boneOnScreen = (page, bone = "Hips", actorIndex = null) => page.evaluate(([bone, idx]) => {
  const st = window.__characterStage;
  const a = idx === null ? st.sel : st.actors[idx];
  let obj = null;
  a.current.model.traverse((o) => { if (!obj && (o.name === bone || o.name.endsWith(`_${bone}`) || o.name.toLowerCase() === bone.toLowerCase())) obj = o; });
  if (!obj) {
    // the avatar's own mapping
    const b = a.bones?.get?.(bone);
    obj = b ?? a.current.model;
  }
  const v = obj.getWorldPosition(new obj.position.constructor()).project(st.camera);
  const el = st.renderer.domElement;
  return { x: (v.x + 1) / 2 * el.clientWidth, y: (1 - v.y) / 2 * el.clientHeight, name: obj.name };
}, [bone, actorIndex]);

const knob = (page, which) => page.evaluate((w) => window.__characterStage.knobOnScreen(w), which);

async function shot(page, name) {
  await page.screenshot({ path: join(DEBUG, `${name}.png`) });
}

/** The chosen member wears costume `id` (picked in the Outfit window, unrecorded set-up). */
async function wear(page, id) {
  await openTab(page, "Outfit", { ms: 150 });
  const tile = win(page, "Outfit").locator(`button[title$="(${id})"]`);
  await tile.first().scrollIntoViewIfNeeded();
  await tile.first().click();
  await waitReady(page);
  await closeWindow(page, { ms: 150 });
}

// --- the takes ------------------------------------------------------------------------------------------------------

const TAKES = {
  /** Any member: the Member window, three members picked one after another. */
  async t01_members(page) {
    await fresh(page);
    const rec = await startRecording(page, "t01_members");
    await sleep(800);
    await openTab(page, "Member");
    rec.mark("window");
    await sleep(900);
    for (const who of ["Kozue", "Ginko", "Rurino", "Izumi"]) {
      await clickOn(page, win(page, "Member").getByRole("button", { name: new RegExp(who) }), { ms: 500 });
      rec.mark(`${who}-click`);
      await waitReady(page, { settle: 300 });
      rec.mark(`${who}-ready`);
      await sleep(1600);
    }
    await closeWindow(page);
    rec.mark("closed");
    await sleep(1500);
    await rec.stop();
  },

  /** Any outfit: her own, then another member's with her own head and hair. */
  async t02_outfits(page) {
    await fresh(page);
    const rec = await startRecording(page, "t02_outfits");
    await sleep(600);
    await openTab(page, "Outfit");
    rec.mark("window");
    await sleep(700);
    const grid = win(page, "Outfit");
    // a wheel down the tiles, to the live costumes
    await glide(page, { x: 1460, y: 700 }, 400);
    for (let i = 0; i < 14; i++) { await page.mouse.wheel(0, 120); await sleep(45); }
    await sleep(500);
    for (const id of ["3d_costume_3027103108", "3d_costume_3014103107"]) {
      await clickOn(page, grid.locator(`button[title$="(${id})"]`), { ms: 550 });
      rec.mark(`${id}-click`);
      await waitReady(page, { settle: 300 });
      rec.mark(`${id}-ready`);
      await sleep(1700);
    }
    // whose: Sayaka's outfits on Kaho, her head and hair kept
    await clickOn(page, grid.getByRole("button", { name: /^Whose/ }), { ms: 500 });
    await sleep(500);
    await clickOn(page, grid.getByRole("group", { name: "Whose" }).getByRole("button", { name: /Sayaka/ }), { ms: 450 });
    rec.mark("sayaka-list");
    await sleep(900);
    for (const id of ["3d_costume_3033103211", "3d_costume_3024103208"]) {
      const tile = grid.locator(`button[title$="(${id})"]`);
      if (!(await tile.count())) { console.warn("no tile", id); continue; }
      await clickOn(page, tile, { ms: 550 });
      rec.mark(`${id}-click`);
      await waitReady(page, { settle: 300 });
      rec.mark(`${id}-ready`);
      await sleep(1800);
    }
    await closeWindow(page);
    rec.mark("closed");
    await sleep(1800);
    await rec.stop();
  },

  /** Several members: Add member +, Line up, the Everyone shot; then the live they dance (t04). */
  async t03_group(page) {
    await fresh(page);
    // everyone in Live costume 01 (the first live's dress, the same for all; new members come on in their own)
    const rec = await startRecording(page, "t03_group");
    await sleep(600);
    for (const who of ["Kozue", "Ginko"]) {
      await clickOn(page, page.getByRole("button", { name: "Add a member", exact: true }), { ms: 550 });
      await sleep(500);
      await clickOn(page, win(page, "Member").getByRole("button", { name: new RegExp(who) }), { ms: 500 });
      rec.mark(`${who}-add`);
      await waitReady(page, { settle: 300 });
      rec.mark(`${who}-ready`);
      await sleep(1200);
    }
    await closeWindow(page).catch(() => {});
    await openTab(page, "View");
    rec.mark("view");
    await sleep(600);
    await clickOn(page, win(page, "View").getByRole("button", { name: "Line up" }), { ms: 500 });
    rec.mark("lineup");
    await sleep(1600);
    await clickOn(page, win(page, "View").getByRole("button", { name: "Everyone", exact: true }), { ms: 500 });
    rec.mark("everyone");
    await sleep(1800);
    await closeWindow(page);
    rec.mark("closed");
    await sleep(2200);
    await rec.stop();
    await shot(page, "t03-end");
  },

  /** The showpiece: the three dance Fushigi to Kimi to Library on Bloom Garden Party's stage with the Stream camera. */
  async t04_live(page) {
    const n = await page.evaluate(() => window.__characterStage?.actors?.length ?? 0);
    if (n < 3) throw new Error("t04_live follows t03_group (its three members)");
    // set-up, unrecorded: all three in Bloom Garden Party's outfits, Kaho chosen
    await setChrome(page, true);
    for (const [who, id] of [["Kozue", "3d_costume_3033102111"], ["Ginko", "3d_costume_3033104104"], ["Kaho", "3d_costume_3033103110"]]) {
      await page.getByRole("group", { name: "On stage" }).getByRole("button", { name: new RegExp(`^${who}`) }).click();
      await sleep(400);
      await wear(page, id);
    }
    await page.mouse.move(1900, 540);
    await sleep(1000);
    const rec = await startRecording(page, "t04_live_ui");
    await sleep(500);
    await openTab(page, "Motion");
    await clickOn(page, win(page, "Motion").getByRole("tab", { name: "Lives" }), { ms: 450 });
    rec.mark("lives");
    await sleep(900);
    await clickOn(page, win(page, "Motion").getByRole("button", { name: /Bloom Garden Party/ }), { ms: 550 });
    rec.mark("live");
    await page.waitForSelector('section[aria-label="Motion"] >> text=Fushigi to Kimi to Library', { timeout: 60000 });
    await sleep(900);
    await clickOn(page, win(page, "Motion").getByRole("button", { name: /Fushigi to Kimi to Library/ }), { ms: 600 });
    rec.mark("song");
    await waitReady(page, { settle: 300 });
    rec.mark("dancing");
    await sleep(2500);
    await openTab(page, "View");
    await sleep(500);
    await clickOn(page, win(page, "View").getByRole("button", { name: "The live's stage" }), { ms: 600 });
    rec.mark("stage-click");
    await waitReady(page, { settle: 300 });
    rec.mark("stage-ready");
    await sleep(2200);
    await clickOn(page, win(page, "View").getByRole("button", { name: "Stream", exact: true }), { ms: 500 });
    rec.mark("stream");
    await sleep(2500);
    await closeWindow(page);
    await sleep(300);
    await hideCursor(page);
    await setChrome(page, false);
    rec.mark("clean");
    await sleep(4000);
    await rec.stop();
    await shot(page, "t04-ui-end");

    // clean takes of the stream camera: the song from a few places
    // the chosen member's selection outline off for the clean takes (it stays on with the controls hidden; a trailer
    // beauty shot without it, capture-only)
    await page.evaluate(() => { window.__characterStage.drawOutline = () => {}; });
    const song = { start: 1657.949, end: 1867.543 };
    for (const [i, at] of [[1, 18], [2, 62], [3, 120]]) {
      await page.evaluate((t) => window.__characterStage.seek(t), at);
      await sleep(300);
      await waitReady(page, { settle: 1200 });
      const r = await startRecording(page, `t04_live_stream${i}`);
      await sleep(16000);
      await r.stop();
    }
    void song;
  },

  /**
   * Change anything while it plays (the user's idea, 2026-12-23): the three dance Fushigi to Kimi to Library and the
   * song never stops while the shots and angles are picked (the camera swings round to each, then follows her as she
   * dances) and the stage under them changes: the live's own, the music hall, the beach (the user, 2026-12-24: on the station's gate they
   * looked out of place in front of its set, though the gate's own live stands them there). Recorded from the beta's
   * code (the framing glide, beta 397e5e4e), not the branch this script is on.
   */
  async t10_customize(page) {
    // stepped capture (as the gacha trailer's: capture/common.mjs virtualOn): the page's clock (performance.now, rAF)
    // moves 1/30 s a frame and each frame is a screenshot once it's drawn, so the live's stage being built mid-song
    // can't drop frames (the screencast caught 8-10 fps for 1.4 s after it came up, the page itself ~55). The live's
    // audio is blocked so the dance counts frames on that clock (the viewer's fallback when sound won't play); the
    // trailer lays the song back on from the take's song mark (capture/sound.mjs)
    await installVirtualClock(page);
    await page.route(/\/audio\.m4a(\?|$)/, (r) => r.abort());
    await fresh(page, "?c=333d10&live=fes-20260330&song=4&by=d&w=333a11~@a&w=333g4~@g&t=36");
    await page.waitForFunction(() => (window.__characterStage?.actors ?? []).filter((a) => a.source?.kind === "live").length === 3, null, { timeout: 120000 });
    await waitReady(page, { settle: 1500 });
    await setChrome(page, true);
    await openTab(page, "View");
    const view = (name) => win(page, "View").getByRole("button", { name, exact: true });
    // each stage with what says it's showing: the live's venue, or the room by its id
    const STAGES = [["The live's stage", "liveStage", null], ["音楽堂ライブステージ", "hall", "01"], ["Beach \u00b7 112", "beach", "112_beach"]];
    const shown = (room) => page.evaluate((r) => {
      const s = window.__characterStage;
      return r ? s.room?.id === r : !!s.setting?.venueShown;
    }, room);
    // set-up, unrecorded: each stage loaded once, then none again; everyone in the shot, from the front
    for (const [name, , room] of STAGES) {
      await view(name).click();
      await page.waitForFunction((r) => (r ? window.__characterStage.room?.id === r : !!window.__characterStage.setting?.venueShown), room, { timeout: 60000 });
      await waitReady(page, { settle: 600 });
    }
    await view("Beach \u00b7 112").click(); // a picked room's tile again leaves it
    await waitReady(page, { settle: 600 });
    await view("Everyone").click();
    await view("Front").click();
    await page.mouse.move(1900, 540);
    await sleep(2000);
    const rec = await startRecording(page, "t10_customize");
    await rec.virtualOn();
    await page.evaluate((w) => window.__vstart(w), rec.now());
    // where the song is, for the soundtrack (capture/sound.mjs): its time at the take's first mark
    rec.mark(`song@${(await page.evaluate(() => window.__characterStage.songTime)).toFixed(3)}`);
    await vsteps(page, rec, 27);
    for (const [label, mark, frames] of [["Full body", "full", 45], ["\u00be right", "right", 48], ["Everyone", "everyone", 33], ["Front", "front", 42]]) {
      await vclick(page, rec, view(label));
      rec.mark(mark);
      await vsteps(page, rec, frames);
    }
    // each stage clicked, then held a moment once it shows
    for (const [name, mark, room] of STAGES) {
      await vclick(page, rec, view(name));
      rec.mark(`${mark}-click`);
      for (let k = 0; k < 300 && !(await shown(room)); k++) await vsteps(page, rec, 1);
      rec.mark(mark);
      await vsteps(page, rec, 42);
    }
    await rec.stop();
    await page.unroute(/\/audio\.m4a(\?|$)/);
    await page.evaluate(() => (window.__v.on = false));
    await shot(page, "t10-end");
  },


  /**
   * One lit concert stage for the rooms section (the user, 2026-12-24: the dome, a still room without its show, came
   * out dark): 音楽堂ライブステージ(秋装飾Ver), picked from renders of every Fes×LIVE stage as a room. As t06_rooms
   * shoots each room: the controls hidden, then a slow turn of the view.
   */
  async t11_stage(page) {
    await fresh(page);
    await openTab(page, "View", { ms: 350 });
    const tile = win(page, "View").locator('button[title="音楽堂ライブステージ(秋装飾Ver)"]');
    await tile.first().scrollIntoViewIfNeeded();
    await tile.first().click();
    await page.waitForFunction(() => window.__characterStage?.room?.id === "18", null, { timeout: 60000 });
    await waitReady(page, { settle: 1500 });
    await closeWindow(page, { ms: 300 });
    await hideCursor(page);
    await setChrome(page, false, { x: 1600, y: 800 });
    await dragPath(page, (k) => ({ x: 1600 - 70 * k, y: 800 }), 500);
    const rec = await startRecording(page, "t11_stage");
    await sleep(300);
    rec.mark("clean");
    await dragPath(page, (k) => ({ x: 1530 + 150 * Math.sin(k * Math.PI / 2), y: 800 }), 4200);
    await sleep(500);
    rec.mark("done");
    await rec.stop();
  },

  /**
   * The rooms section's four places, each with another member in another outfit (the user, 2026-12-24): the club room
   * (Kaho), Kosuzu's room (Kosuzu, loungewear), the courtyard (Ginko, autumn coat), the Halloween stage (Rurino, Live
   * costume 27). One take each (t12_room_<n>), as t06_rooms shoots a room: the controls hidden, a slow turn of the view.
   */
  async t12_rooms(page) {
    const SHOTS = [
      // Kosuzu's room: the fullest of the With×MEETS rooms without a stream's props (Sayaka's showed bare shelves)
      ["", "03"], ["204h1", "29"], ["221g1", "139_courtyard"], ["331f1", "19"],
    ];
    for (const [i, [code, room]] of SHOTS.entries()) {
      await fresh(page, `?${code ? `c=${code}&` : ""}room=${room}`);
      await page.waitForFunction((r) => window.__characterStage?.room?.id === r, room, { timeout: 90000 });
      await waitReady(page, { settle: 1500 });
      await hideCursor(page);
      await setChrome(page, false, { x: 1600, y: 800 });
      await dragPath(page, (k) => ({ x: 1600 - 70 * k, y: 800 }), 500);
      const rec = await startRecording(page, `t12_room_${i + 1}`);
      await sleep(300);
      rec.mark("clean");
      await dragPath(page, (k) => ({ x: 1530 + 150 * Math.sin(k * Math.PI / 2), y: 800 }), 4200);
      await sleep(500);
      rec.mark("done");
      await rec.stop();
    }
  },

  /**
   * Your own background (the user, 2026-12-24): View → Your picture, a photo of the user's (trailer161/own/photo.jpeg,
   * theirs to show), she stands over it; the window closed, the controls hidden, held.
   */
  async t13_own(page) {
    await fresh(page);
    await openTab(page, "View", { ms: 350 });
    const tile = win(page, "View").locator("label", { hasText: "Your picture" });
    await tile.first().scrollIntoViewIfNeeded();
    await sleep(400);
    const rec = await startRecording(page, "t13_own");
    await sleep(700);
    const chooser = page.waitForEvent("filechooser");
    await clickOn(page, tile, { ms: 500 });
    await (await chooser).setFiles(join(OUT, "own", "photo.jpeg"));
    rec.mark("picked");
    await page.waitForFunction(() => !!window.__characterStage?.backdrop?.visible, null, { timeout: 30000 });
    rec.mark("shown");
    await sleep(1600);
    await closeWindow(page, { ms: 350 });
    await hideCursor(page);
    await setChrome(page, false, { x: 1600, y: 800 });
    rec.mark("clean");
    await sleep(3500);
    await rec.stop();
  },

  /** Story motions on her own clock, then Edit pose bending joints over the motion. */
  async t05_motion(page) {
    await fresh(page);
    const rec = await startRecording(page, "t05_motion");
    await sleep(500);
    await openTab(page, "Motion");
    rec.mark("window");
    await sleep(600);
    const w = win(page, "Motion");
    await clickOn(page, w.getByLabel("Search motions"), { ms: 450 });
    await page.keyboard.type("手を振る", { delay: 90 });
    await sleep(900);
    rec.mark("search");
    const rows = w.locator("ul li > button").filter({ hasText: "手を振る" });
    await clickOn(page, rows.first(), { ms: 500 });
    rec.mark("wave-click");
    await waitReady(page, { settle: 300 });
    rec.mark("wave");
    await sleep(3500);
    // back to a still pose for the bends to read: a standing motion (the window opened again if it closed)
    await openTab(page, "Motion", { ms: 300 });
    await clickOn(page, w.getByLabel("Search motions"), { ms: 350 });
    await page.keyboard.press("Meta+A");
    await page.keyboard.type("通常立ち", { delay: 60 });
    await sleep(700);
    await clickOn(page, w.locator("ul li > button").filter({ hasText: "通常立ち" }).first(), { ms: 450 });
    rec.mark("stand");
    await waitReady(page, { settle: 300 });
    await sleep(1200);
    await closeWindow(page);
    // a wave, set with the sliders: her right arm up and its elbow bent, her left arm a little out (the head left
    // alone: a bent neck looked wrong, the user's call 2026-12-21). Which of each joint's own axes does that (its frame
    // isn't the screen's) is tried on the stage first, by where her hand ends up.
    const wave = await page.evaluate(async () => {
      const st = window.__characterStage;
      const s = st.sel.current;
      const node = (h) => s.model.getObjectByName(s.av.nodes[s.av.bones[h]].name.replace(/\s/g, "_").replace(/[[\].:/]/g, ""));
      const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const yOf = (h) => { const n = node(h); return n.getWorldPosition(new n.position.constructor()).project(st.camera).y; };
      const best = async (base, bone, hand, mags) => {
        let out = null;
        for (const axis of [0, 1, 2]) for (const sign of [1, -1]) for (const m of mags) {
          const v = [0, 0, 0];
          v[axis] = m * sign;
          st.setEditedPose({ ...base, [bone]: v });
          await frame();
          const y = yOf(hand);
          if (!out || y > out.y) out = { axis, sign, m, y, v };
        }
        return out;
      };
      const arm = await best({}, "RightUpperArm", "RightHand", [90, 115, 140]);
      const elbow = await best({ RightUpperArm: arm.v }, "RightLowerArm", "RightHand", [60, 85]);
      const left = await best({ RightUpperArm: arm.v, RightLowerArm: elbow.v }, "LeftUpperArm", "LeftHand", [30]);
      st.setEditedPose({});
      await frame();
      return { arm, elbow, left };
    });
    console.log("wave", JSON.stringify(wave));
    // Edit pose: the bone button, then the joints with their sliders
    await clickOn(page, page.getByRole("button", { name: "Edit pose" }), { ms: 600 });
    rec.mark("pose");
    await sleep(1200);
    const p = win(page, "Edit pose");
    const pick = async (group, label) => {
      const g = p.locator("div", { has: page.locator("h4", { hasText: group }) }).last();
      await clickOn(page, g.getByRole("button", { name: label, exact: true }), { ms: 450 });
      await sleep(450);
    };
    const slide = async (aria, from, to, ms) => {
      const s = p.getByRole("slider", { name: aria });
      const b = await s.boundingBox();
      const x = (v) => b.x + 8 + (b.width - 16) * (v + 180) / 360;
      await dragPath(page, (k) => ({ x: x(from + (to - from) * k), y: b.y + b.height / 2 }), ms);
    };
    const axisName = (j) => "XYZ"[j.axis];
    await pick("Right arm", "Arm");
    rec.mark("arm");
    await slide(`Right arm ${axisName(wave.arm)}`, 0, wave.arm.m * wave.arm.sign, 1700);
    rec.mark("arm-up");
    await sleep(500);
    await pick("Right arm", "Elbow");
    rec.mark("elbow");
    await slide(`Right elbow ${axisName(wave.elbow)}`, 0, wave.elbow.m * wave.elbow.sign, 1200).catch(async () => {
      const names = await p.getByRole("slider").evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));
      console.warn("sliders:", names);
      await slide(names[wave.elbow.axis], 0, wave.elbow.m * wave.elbow.sign, 1200);
    });
    rec.mark("elbow-done");
    await sleep(500);
    await pick("Left arm", "Arm");
    rec.mark("left");
    const leftNames = await p.getByRole("slider").evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));
    await slide(leftNames[wave.left.axis], 0, wave.left.m * wave.left.sign, 1000);
    rec.mark("left-done");
    // the gizmo away (no joint picked would need a tap): close the window to show the pose clean
    await sleep(800);
    await closeWindow(page);
    rec.mark("closed");
    await sleep(2200);
    await shot(page, "t05-pose-end");
    await rec.stop();
  },

  /** Rooms: a With×MEETS room, story sets, concert stages, each with a slow turn of the view. */
  async t06_rooms(page) {
    await fresh(page);
    const rec = await startRecording(page, "t06_rooms");
    const rooms = [
      ["部室", "clubroom"],
      ["Courtyard", "courtyard"],
      ["撮影スタジオ", "studio"],
      ["Kaho's room · 201", "kahoroom"],
      ["八重咲ステージ2603", "stage39"],
      ["ドーム", "dome"],
    ];
    for (const [title, tag] of rooms) {
      await openTab(page, "View", { ms: 350 });
      const tile = win(page, "View").locator(`button[title="${title}"]`);
      await tile.first().scrollIntoViewIfNeeded();
      await sleep(300);
      await clickOn(page, tile, { ms: 450 });
      rec.mark(`${tag}-click`);
      await waitReady(page, { settle: 400 });
      rec.mark(`${tag}-ready`);
      await sleep(600);
      await closeWindow(page, { ms: 300 });
      await hideCursor(page);
      // the controls hidden (a tap on the stage away from her), then a slow turn of the view from ¾ left to ¾ right
      await setChrome(page, false, { x: 1600, y: 800 });
      await dragPath(page, (k) => ({ x: 1600 - 70 * k, y: 800 }), 500);
      rec.mark(`${tag}-clean`);
      await dragPath(page, (k) => ({ x: 1530 + 150 * Math.sin(k * Math.PI / 2), y: 800 }), 3200);
      await sleep(400);
      rec.mark(`${tag}-done`);
      await setChrome(page, true, { x: 1600, y: 800 });
      await hideCursor(page, false);
    }
    await rec.stop();
  },

  /** The game's lights, then a voice line with her mouth moving. */
  async t07_light_voice(page) {
    await fresh(page);
    await openTab(page, "View", { ms: 200 });
    await win(page, "View").getByRole("button", { name: "Upper body" }).click();
    await sleep(800);
    const rec = await startRecording(page, "t07_light_voice");
    await sleep(500);
    for (const l of ["Story", "Side light", "Backlit", "Concert", "Room", "Unshaded"]) {
      const b = win(page, "View").getByRole("button", { name: l, exact: true });
      await clickOn(page, b, { ms: 380 });
      rec.mark(`light-${l}`);
      await sleep(1300);
    }
    // her face close, for the voice's mouth
    await clickOn(page, win(page, "View").getByRole("button", { name: "Face", exact: true }), { ms: 450 });
    rec.mark("face-shot");
    await sleep(900);
    await openTab(page, "Face");
    await clickOn(page, win(page, "Face").getByRole("tab", { name: "Voice" }), { ms: 450 });
    rec.mark("voice-tab");
    await page.waitForSelector('section[aria-label="Face"] ul li button', { timeout: 60000 });
    await sleep(800);
    const lines = win(page, "Face").locator("ul li button");
    for (const i of [0, 3]) {
      await clickOn(page, lines.nth(i), { ms: 500 });
      rec.mark(`line-${i}`);
      await sleep(3600);
    }
    await rec.stop();
  },

  /** Save: a picture with her line in the game's message style, the turnaround sheet, a clip. */
  async t08_save(page) {
    await fresh(page);
    page.on("download", async (d) => {
      const f = join(SAVE_DIR, d.suggestedFilename());
      await d.saveAs(f);
      console.log("saved", f);
    });
    const rec = await startRecording(page, "t08_save");
    await sleep(500);
    await openTab(page, "Save");
    rec.mark("window");
    await sleep(700);
    const w = win(page, "Save");
    await clickOn(page, w.getByText("With a line", { exact: true }), { ms: 450 });
    rec.mark("line-on");
    await sleep(700);
    await clickOn(page, w.getByRole("button", { name: /Her lines from the story/ }), { ms: 450 });
    await sleep(1200);
    const lineRows = w.locator("ul li button");
    await lineRows.first().waitFor({ timeout: 60000 });
    await clickOn(page, lineRows.nth(2), { ms: 500 });
    rec.mark("line-picked");
    await sleep(2200);
    await clickOn(page, w.getByRole("button", { name: /Save PNG/ }), { ms: 500 });
    rec.mark("png");
    await sleep(2200);
    await clickOn(page, w.getByRole("button", { name: /Save turnaround/ }), { ms: 550 });
    rec.mark("turnaround");
    await waitReady(page, { settle: 300 });
    await sleep(1500);
    await clickOn(page, w.getByRole("button", { name: "A turn", exact: true }), { ms: 450 });
    await sleep(400);
    await clickOn(page, w.getByRole("button", { name: /Record/ }), { ms: 450 });
    rec.mark("record");
    await page.waitForFunction(() => !document.querySelector('[aria-label="Recording"]'), null, { timeout: 120000 }).catch(() => {});
    rec.mark("recorded");
    await sleep(2200);
    await rec.stop();
  },

  /** Small touches: Move with the rings, a favourite and a saved look, undo. */
  async t09_touches(page) {
    await fresh(page);
    const rec = await startRecording(page, "t09_touches");
    await sleep(500);
    await clickOn(page, page.getByRole("button", { name: "Move her" }), { ms: 550 });
    rec.mark("move-on");
    await sleep(900);
    const hips = await boneOnScreen(page, "Hips");
    console.log("hips", hips);
    // drag by her feet (a drag at her hips runs on the floor plane far behind them and throws her at the camera)
    const foot = await boneOnScreen(page, "LeftFoot");
    console.log("foot", foot);
    const y0 = foot.name.endsWith("LeftFoot") ? foot.y - 8 : hips.y + 300;
    await dragPath(page, (k) => ({ x: hips.x - 300 * Math.sin(k * Math.PI / 2), y: y0 }), 1500);
    rec.mark("moved");
    await sleep(700);
    const s = await knob(page, "slider");
    console.log("slide knob", s);
    if (s) {
      const r = 44;
      await dragPath(page, (k) => {
        const a = -Math.PI / 2 + k * Math.PI * 1.6;
        return { x: s.x + r * Math.cos(a), y: s.y + r * Math.sin(a) };
      }, 1800);
      rec.mark("turned");
    }
    await sleep(800);
    await clickOn(page, page.getByRole("button", { name: "Move her" }), { ms: 450 });
    // a favourite outfit and a saved look
    await openTab(page, "Outfit");
    await sleep(500);
    const w = win(page, "Outfit");
    const tile = w.locator("div.group").nth(3);
    await tile.hover();
    await sleep(300);
    await clickOn(page, tile.getByRole("button", { name: /star|favourite/i }).first(), { ms: 400 });
    rec.mark("star");
    await sleep(700);
    await clickOn(page, w.getByRole("button", { name: /Favourites/ }), { ms: 450 });
    rec.mark("favourites");
    await sleep(1000);
    await clickOn(page, w.getByRole("button", { name: /Save look/ }), { ms: 450 });
    rec.mark("look");
    await sleep(1200);
    await closeWindow(page);
    // undo: back to where she stood
    for (let i = 0; i < 5; i++) {
      const u = page.getByRole("button", { name: "Undo", exact: true });
      if (!(await u.count()) || (await u.isDisabled())) break;
      await clickOn(page, u, { ms: 400 });
      rec.mark(`undo-${i}`);
      await sleep(1000);
    }
    await sleep(800);
    await rec.stop();
  },
};

// --- run ------------------------------------------------------------------------------------------------------------

const wanted = process.argv.slice(2);
const order = wanted.length ? wanted : Object.keys(TAKES);
const { ctx, page } = await launch("takes");
try {
  for (const name of order) {
    if (!TAKES[name]) throw new Error(`no take ${name}`);
    console.log("==", name);
    const t0 = Date.now();
    try {
      await TAKES[name](page);
    } catch (e) {
      console.error(name, "failed:", e.message);
      await shot(page, `${name}-failed`).catch(() => {});
    }
    console.log("==", name, "done in", ((Date.now() - t0) / 1000).toFixed(0), "s");
  }
} finally {
  await ctx.close();
}

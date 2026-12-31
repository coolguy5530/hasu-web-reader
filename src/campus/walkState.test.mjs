// The campus walk's states, E and its keys (port plan item 18, walkState.ts):
//   node --experimental-strip-types --test src/campus/walkState.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { ACTS, WalkState, cantGo, startPlaceOf } from "./walkState.ts";

const act = (prompt, log, name) => ({ prompt: () => prompt, run: () => (log.push(name), true) });

test("busy while loading or held, and holds let go once", () => {
  const w = new WalkState();
  assert.equal(w.status, "loading");
  assert.ok(w.busy);
  w.setStatus("ready");
  assert.ok(!w.busy);
  const a = w.hold("moving"), b = w.hold("moving");
  a();
  a(); // (a second call does nothing)
  assert.ok(w.busy && w.isHeld("moving"));
  b();
  assert.ok(!w.busy && !w.isHeld("moving"));
});

test("the loading chip: loading, moving or switching, not a show", () => {
  const w = new WalkState();
  assert.ok(w.loading);
  w.setStatus("ready");
  const show = w.hold("performing");
  assert.ok(w.busy && !w.loading);
  show();
  const move = w.hold("moving");
  assert.ok(w.loading);
  move();
  assert.ok(!w.loading);
});

test("E does the first act that's here, in CampusBootstrap.Here's order", () => {
  assert.deepEqual([...ACTS], ["talk", "scene", "perform", "curtain", "door", "exit", "wardrobe"]);
  const w = new WalkState(), log = [];
  w.setStatus("ready");
  w.setAct("wardrobe", act("Open the wardrobe", log, "wardrobe"));
  w.setAct("door", act("To the school", log, "door"));
  w.setAct("talk", act(null, log, "talk"));
  assert.deepEqual(w.here(), { act: "door", prompt: "To the school" });
  w.setAct("talk", act("Talk to Ginko", log, "talk"));
  assert.equal(w.here().act, "talk");
  assert.ok(w.interact());
  w.setAct("talk", null);
  w.setAct("door", null);
  assert.ok(w.interact());
  assert.deepEqual(log, ["talk", "wardrobe"]);
});

test("a talk gives way to a door in its reach (hasu-campus #196)", () => {
  const w = new WalkState(), log = [];
  w.setStatus("ready");
  let atDoor = true;
  w.setAct("talk", { ...act("Talk to Kozue · Make tea", log, "talk"), yields: ["door", "exit"] });
  w.setAct("door", { prompt: () => (atDoor ? "Enter 2F hallway" : null), run: () => (log.push("door"), true) });
  // (the door it gives way to, not the next act in the order)
  w.setAct("perform", act("Start performance", log, "perform"));
  assert.deepEqual(w.here(), { act: "door", prompt: "Enter 2F hallway" });
  assert.ok(w.interact());
  // (out of the door's reach, still in hers: the talk)
  atDoor = false;
  w.setAct("perform", null);
  assert.deepEqual(w.here(), { act: "talk", prompt: "Talk to Kozue · Make tea" });
  assert.ok(w.interact());
  assert.deepEqual(log, ["door", "talk"]);
});

test("E does nothing while the walk is taken", () => {
  const w = new WalkState(), log = [];
  w.setAct("talk", act("Talk to Ginko", log, "talk"));
  assert.equal(w.here(), null); // (loading)
  w.setStatus("ready");
  const release = w.hold("performing");
  assert.equal(w.here(), null);
  release();
  const close = w.openLayer("talk");
  assert.ok(!w.interact());
  close();
  assert.ok(w.interact());
  w.setStatus("failed");
  assert.equal(w.here(), null);
  assert.deepEqual(log, ["talk"]);
});

test("keys go to the first layer open, the walk last", () => {
  const w = new WalkState(), got = [];
  let left = 0;
  w.onLeaveWalk = () => left++;
  w.walkKeys = (e) => (got.push(`walk ${e.code}`), true);
  w.key({ code: "KeyW" });
  const closeTalk = w.openLayer("talk", (e) => (got.push(`talk ${e.code}`), true));
  const closeMenu = w.openLayer("menu", (e) => (got.push(`menu ${e.code}`), true));
  assert.equal(left, 1); // (only leaving the walk lets her keys go)
  assert.equal(w.top, "menu");
  w.key({ code: "Escape" });
  closeMenu();
  closeMenu(); // (a second call does nothing)
  w.key({ code: "Space" });
  const closeShow = w.openLayer("show"); // (no keys of its own: it takes them)
  assert.equal(w.key({ code: "KeyE" }), false);
  closeShow();
  closeTalk();
  w.key({ code: "KeyE" });
  assert.deepEqual(got, ["walk KeyW", "menu Escape", "talk Space", "walk KeyE"]);
});

test("a stale close doesn't close a layer opened again", () => {
  const w = new WalkState();
  const first = w.openLayer("map");
  first();
  const second = w.openLayer("map");
  first();
  assert.ok(w.isOpen("map"));
  second();
  assert.equal(w.top, "walk");
});

test("the start-at-place link", () => {
  assert.equal(startPlaceOf("?place=school_foyer&as=3d_costume_1006103101"), "school_foyer");
  assert.equal(startPlaceOf("?place="), null);
  assert.equal(startPlaceOf("?as=x"), null);
  const w = new WalkState(), known = (id) => id === "campus" || id === "school_foyer";
  assert.equal(cantGo(w, "school_foyer", known, "campus"), "the walk is busy");
  w.setStatus("ready");
  assert.equal(cantGo(w, "nowhere", known, "campus"), "no such place");
  assert.equal(cantGo(w, "campus", known, "campus"), "she's there");
  assert.equal(cantGo(w, null, known, "campus"), "no place given");
  assert.equal(cantGo(w, "school_foyer", known, "campus"), null);
  w.setStatus("failed");
  assert.equal(cantGo(w, "school_foyer", known, "campus"), "the walk didn't load");
});

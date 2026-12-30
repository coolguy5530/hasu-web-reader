// The minigames' HUD state (hudStore.ts, a port of the Unity walk's MinigameHud.cs) and its words:
//   node --experimental-strip-types --test src/campus/minigames/hud/hud.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { FLASH_TIME, GAP, HudStore, TIP_TIME, countdown, key, number, stopwatch, words } from "./hudStore.ts";

const memory = () => {
  const m = new Map();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
};

test("numbers and times as the game writes them", () => {
  assert.equal(number(1240), "1,240");
  assert.equal(number(0), "0");
  assert.equal(number(1234567), "1,234,567");
  assert.equal(stopwatch(63.27), "1:03.2");
  assert.equal(stopwatch(59.97), "0:59.9");
  assert.equal(stopwatch(59.999), "0:59.9");
  assert.equal(stopwatch(60), "1:00.0");
  assert.equal(stopwatch(-3), "0:00.0");
  assert.equal(countdown(120), "2:00");
  assert.equal(countdown(0.2), "0:01", "the last second shows till it's gone");
  assert.equal(countdown(0), "0:00");
});

test("the prompt, the judgement and the result as words (the Unity HUD's tests read them so)", () => {
  const h = new HudStore(null);
  h.hint(words("Hold"), key("Space"), words("Pour"));
  assert.equal(h.hintText, "Hold [Space] Pour");
  h.hint(key("A"), key("D"), words("Guest"), GAP, key("Space"), words("Serve Kozue"));
  assert.equal(h.hintText, "[A] [D] Guest  [Space] Serve Kozue");
  h.hint();
  assert.equal(h.hintText, null);
  h.judge("perfect", 108);
  assert.equal(h.flashText, "PERFECT +108");
  h.judge("miss", 0, "40 ml over");
  assert.equal(h.flashText, "MISS / 40 ml over");
  h.shout("CAUGHT", "#1debc7", 299);
  assert.equal(h.flashText, "CAUGHT +299");
  h.showResult("A", "SCORE", number(518), number(450), true, [{ hantei: "perfect", value: "5" }, { hantei: "good", value: "0" }, { hantei: "miss", value: "1" }]);
  assert.equal(h.resultText, "A  SCORE 518  NEW RECORD!!  PERFECT 5  GOOD 0  MISS 1");
  h.showResult("B", "SCORE", "400", "518", false, []);
  assert.equal(h.resultText, "B  SCORE 400  BEST  518");
  h.showResultNote(null, "TIME", "3:00.0", "TIME UP", "#ff574c", [{ label: "LEFT", value: "42 m" }]);
  assert.equal(h.resultText, "TIME 3:00.0  TIME UP  LEFT 42 m");
  h.hideResult();
  assert.equal(h.resultText, null);
});

test("a change is drawn, a frame that changes nothing isn't", () => {
  const h = new HudStore(null);
  let n = 0;
  const off = h.subscribe(() => n++);
  h.score(100, 0);
  h.score(100, 0);
  h.counter("CUP 1 / 6");
  h.counter("CUP 1 / 6");
  h.clock("1:58");
  h.clock("1:58");
  h.hint(words("Hold"), key("Space"), words("Pour"));
  h.hint(words("Hold"), key("Space"), words("Pour"));
  for (let i = 0; i < 10; i++) h.tick(1 / 60);
  assert.equal(n, 4);
  h.hint(words("Hold"), key("Space", true), words("Pour")); // (a key that starts pulsing is a change)
  assert.equal(n, 5);
  off();
  h.score(200);
  assert.equal(n, 5);
});

test("a judgement and a callout go after their time; the same judgement again pops again", () => {
  const h = new HudStore(null);
  h.judge("good", 70);
  const first = h.get().flash.n;
  h.shout("CAUGHT", "#1debc7");
  assert.notEqual(h.get().flash.n, first, "a second in the same frame pops too");
  h.tick(FLASH_TIME - 0.1);
  assert.ok(h.get().flash);
  const second = h.get().flash.n;
  h.judge("good", 70);
  assert.notEqual(h.get().flash.n, second, "a new one, though its words are the same");
  h.tick(FLASH_TIME);
  assert.equal(h.get().flash, null);
  h.callout("BITE!", 1);
  h.tick(0.5);
  assert.equal(h.get().callout.word, "BITE!");
  h.tick(0.6);
  assert.equal(h.get().callout, null);
});

test("a tip shows once ever, and one that comes while another shows waits for it", () => {
  HudStore.forgetTips();
  const store = memory();
  const h = new HudStore(store);
  h.tip("tea.band", "Let go inside the bright band");
  assert.equal(h.get().tip.text, "Let go inside the bright band");
  h.tip("tea.numbers", "No ml readout from here");
  assert.equal(h.get().tip.text, "Let go inside the bright band", "the second waits");
  h.tick(TIP_TIME + 0.01);
  assert.equal(h.get().tip.text, "No ml readout from here");
  h.tick(TIP_TIME + 0.01);
  assert.equal(h.get().tip, null);
  h.tip("tea.band", "Let go inside the bright band");
  assert.equal(h.get().tip, null, "seen this visit");
  HudStore.forgetTips();
  const again = new HudStore(store);
  again.tip("tea.band", "Let go inside the bright band");
  assert.equal(again.get().tip, null, "seen on an earlier visit (remembered)");
  assert.equal(store.m.get("campus.tip.tea.band"), "1");
  // one that comes over the result waits for play, and is remembered only once it shows
  HudStore.forgetTips();
  const fresh = memory();
  const r = new HudStore(fresh);
  r.showResult("A", "SCORE", "500", null, true, []);
  r.tip("box.stack", "Singles left, doubles right");
  r.tick(TIP_TIME + 1);
  assert.equal(r.get().tip, null);
  assert.equal(fresh.m.has("campus.tip.box.stack"), false, "not shown: not seen");
  r.hideResult();
  r.tick(0.01);
  assert.equal(r.get().tip.text, "Singles left, doubles right");
  assert.equal(fresh.m.get("campus.tip.box.stack"), "1");
  HudStore.forgetTips();
  const blocked = new HudStore({ getItem: () => { throw new Error("SecurityError"); }, setItem: () => { throw new Error("SecurityError"); } });
  blocked.tip("tea.fade", "The tea hides past half now");
  assert.equal(blocked.get().tip.text, "The tea hides past half now", "blocked storage: shown, once this visit");
});

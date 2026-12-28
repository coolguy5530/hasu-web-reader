// The game's blink and switch-fade rules (faceTiming.ts; docs/live-viewer.md "Switch packets").
// node --experimental-strip-types --test src/live/faceTiming.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { expressionAt, storyBlinkAt, switchBlink } from "./faceTiming.ts";

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
const track = (rows) => ({
  t: rows.map((r) => r[0]),
  next: rows.map((r) => r[1]),
  last: rows.map((r) => r[2]),
  w: rows.map((r) => r[3]),
  switch: rows.map((r) => r[4]),
});
const always = () => true;

test("a switch packet blinks: 0.1 s OutQuad closing, 0.1 s opening, through EaseInOut", () => {
  const tr = track([[10, 1, 1, 0, true]]);
  near(switchBlink(tr, 9.99, always), 0);
  near(switchBlink(tr, 10, always), 0);
  near(switchBlink(tr, 10.05, always), 0.84375); // outQuad(0.5) = 0.75, smoothstep(0.75)
  near(switchBlink(tr, 10.1, always), 1);
  near(switchBlink(tr, 10.15, always), 1 - 0.84375);
  near(switchBlink(tr, 10.2, always), 0);
});

test("only switch packets whose two expressions allow it start a blink; another switch restarts it", () => {
  const tr = track([[10, 1, 1, 0, true], [10.15, 2, 1, 0, true], [11, 1, 2, 0.5, false]]);
  near(switchBlink(tr, 10.25, always), 1); // restarted at 10.15
  near(switchBlink(tr, 10.25, (next, last) => next !== 2 && last !== 2), 0); // 10.15 doesn't qualify; 10's is over
  near(switchBlink(tr, 10.12, (next, last) => next !== 2 && last !== 2), 0.704512); // 10's blink runs on, opening
  near(switchBlink(tr, 11.1, always), 0); // a weight packet never blinks
  near(switchBlink(track([[10, 1, 1, 0, false]]), 10.1, always), 0); // a track with no switch packet never blinks
});

test("a switch packet fades next in over 0.11 s whatever its weight; other packets set theirs", () => {
  const tr = track([[5, 3, 1, 0, true], [8, 1, 3, 0.5, false]]);
  const e = expressionAt(tr, 5.055);
  assert.equal(e.next, 3);
  assert.equal(e.last, 1);
  near(e.w, 0.75); // outQuad(0.5)
  near(expressionAt(tr, 6).w, 1);
  near(expressionAt(tr, 8.5).w, 0.5);
});

test("a switch packet at 0 is the state from before the video: no fade, no blink; one just before 0 still blinks", () => {
  const tr = track([[0, 2, 1, 0, true], [3, 1, 1, 0, true]]);
  near(switchBlink(tr, 0.1, always), 0);
  const e = expressionAt(tr, 0.05);
  assert.equal(e.next, 2);
  near(e.w, 1);
  near(switchBlink(tr, 3.1, always), 1);
  near(switchBlink(track([[-0.1, 1, 1, 0, true]]), 0, always), 1); // the game's blink, started 0.1 s before the video
  // the exporter's plain state at 0 (since #467) plays as the old flagged one: no ramp toward the next packet
  const plain = track([[0, 2, 1, 1, false], [0.4, 2, 1, 0.3, false]]);
  const flagged = track([[0, 2, 1, 0, true], [0.4, 2, 1, 0.3, false]]);
  near(expressionAt(plain, 0.2).w, 1);
  near(expressionAt(flagged, 0.2).w, 1);
  near(expressionAt(plain, 0.5).w, 0.3);
});

test("story mode's blink: every interval + close + stay + open, linear close, snap open", () => {
  const kaho = { BlinkInterval: 5, CloseTime: 0.1, CloseStayTime: 0.1, OpenFadeTime: 0.1 };
  near(storyBlinkAt(kaho, 4.99), 0);
  near(storyBlinkAt(kaho, 5.05), 0.5);
  near(storyBlinkAt(kaho, 5.15), 1);
  near(storyBlinkAt(kaho, 5.25), 0);
  near(storyBlinkAt(kaho, 10.35), 0.5); // the next one 5.3 s later
});

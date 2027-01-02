// The chat log on the viewer's clock (chat.ts ChatLog, #1042): records join as the clock passes them, the last 20 kept,
// a seek starts the log over from the new position, as the game's archive did, and playing on past a stall keeps what it
// passed; emoji codes in a message.
//   npx esbuild src/live/chat/chat.test.mjs --bundle --platform=node --format=esm --outfile=.inspect-tmp/chat.test.mjs
//   node --test .inspect-tmp/chat.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { ChatLog, LOG_MAX, parseBody } from "./chat.ts";

const rec = (t, id = `r${t}`) => ({ t, type: "comment", timeline_id: id, user_name: "a", name_color: "", text_color: "", background_color: "", body: "" });
const ids = (log) => log.log.map((r) => r.timeline_id);

test("records join as the clock passes them", () => {
  const log = new ChatLog([rec(0.2), rec(0.9), rec(5)]);
  log.update(0);
  assert.deepEqual(ids(log), []);
  assert.equal(log.update(0.5), true);
  assert.deepEqual(ids(log), ["r0.2"]);
  log.update(1.5);
  log.update(3);
  log.update(4.9);
  assert.deepEqual(ids(log), ["r0.2", "r0.9"]);
  log.update(5);
  assert.deepEqual(ids(log), ["r0.2", "r0.9", "r5"]);
  assert.equal(log.update(5.1), false);
});

test("the last 20 are kept", () => {
  const log = new ChatLog(Array.from({ length: 30 }, (_, i) => rec(i * 0.05, `r${i}`)));
  log.update(0);
  log.update(1.6);
  assert.equal(log.log.length, LOG_MAX);
  assert.equal(log.log[0].timeline_id, "r10");
  assert.equal(log.log.at(-1).timeline_id, "r29");
});

test("a seek clears the log and it fills from the new position", () => {
  const log = new ChatLog([rec(0.5), rec(10), rec(20), rec(30)]);
  log.update(0);
  log.update(1);
  log.update(2);
  assert.deepEqual(ids(log), ["r0.5"]);
  // a seek forward past 10 and 20: nothing from before the new position
  assert.equal(log.update(25, true), true);
  assert.deepEqual(ids(log), []);
  log.update(26);
  log.update(27.5);
  log.update(29);
  log.update(30.5);
  assert.deepEqual(ids(log), ["r30"]);
  // back to the start: the records at 0 play again
  log.update(0);
  assert.deepEqual(ids(log), []);
  log.update(1);
  assert.deepEqual(ids(log), ["r0.5"]);
});

test("playing on past a stall keeps what the clock passed", () => {
  const log = new ChatLog([rec(0.5), rec(3), rec(8)]);
  log.update(0);
  log.update(1);
  log.update(9); // 8 s later: a tab in the background, not a seek
  assert.deepEqual(ids(log), ["r0.5", "r3", "r8"]);
});

test("opening a link partway starts from there", () => {
  const log = new ChatLog([rec(0.5), rec(100.5)]);
  log.update(100);
  log.update(101);
  assert.deepEqual(ids(log), ["r100.5"]);
});

test("emoji codes are split out of a message; unknown ones stay text", () => {
  const index = new Map([["suki", 3], ["face_kozue_normal", 7]]);
  assert.deepEqual(parseBody(":face_kozue_normal:けっこんしよう！", index), [{ emoji: 7 }, { text: "けっこんしよう！" }]);
  assert.deepEqual(parseBody("a:suki::suki:b", index), [{ text: "a" }, { emoji: 3 }, { emoji: 3 }, { text: "b" }]);
  assert.deepEqual(parseBody("12:30 :nope: :", index), [{ text: "12:30 :nope: :" }]);
});

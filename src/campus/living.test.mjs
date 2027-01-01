// The living campus (living.ts, the Unity walk's CampusLiving): goals by the school day, walking, waiting, talking:
//   node --experimental-strip-types --test src/campus/living.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  AMBIENT_RANGE, ARRIVE_RADIUS, AUTO_DELAY_S, CHAT_COOLDOWN_S, CHAT_LINE_S, CampusLiving, LOD_BAND, STUCK_S, TALK_COOLDOWN_S, VIRTUAL_WALK_SPEED,
  lineSeconds, newAgent, storyGap,
} from "./living.ts";
import { CampusSchedule, SLOT_S } from "./schedule.ts";

/** A stage with no navmesh (straight lines), its members where `at` says, and a hand-moved player. */
function stage(at, { built = false, paths = null, exchange = null } = {}) {
  const residents = Object.entries(at).map(([cid, p]) => ({
    data: { cid: Number(cid) }, spot: { ...p }, yaw: 0, agent: newAgent(),
    member: built ? { position: { ...p }, wantYaw: 0, wantSpeed: 0, walkSpeed: 0.57, stopDistance: 0.11, get standing() { return this.wantSpeed === 0; } } : null,
  }));
  const host = {
    talkingTo: null,
    you: { x: 0, y: 0, z: 0 },
    residents: () => residents,
    talking: () => host.talkingTo,
    player: () => host.you,
    findPath: paths ?? (() => null),
    sampleFloor: () => null,
    openSpot: (p) => ({ ...p }),
    clock: 0,
    now: () => host.clock,
    pairExchange: exchange ?? (() => null),
    wantPair: () => {},
    placeAt: () => "gate",
    overhearing: () => true,
  };
  const schedule = new CampusSchedule();
  return { residents, host, schedule, living: new CampusLiving(host, schedule) };
}

const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

test("each one heads for her slot's spot, and gets there at the walk's speed while not built", () => {
  // Kaho 20 m from her Morning spot at the gate (6, −1.2, 46)
  const { residents, living, schedule } = stage({ 1031: { x: 6, y: -1.2, z: 26 } });
  const kaho = residents[0];
  living.tick(0.01);
  assert.equal(kaho.agent.slot, "Morning");
  assert.equal(kaho.agent.state, "walking");
  for (let i = 0; i < 20 / VIRTUAL_WALK_SPEED / 0.1 + 5; i++) living.tick(0.1);
  assert.equal(kaho.agent.state, "idle");
  assert.ok(flat(kaho.spot, { x: 6, z: 46 }) < 1e-6, JSON.stringify(kaho.spot));
  // facing Sayaka, 2.2 m to −x and 1 m to −z of her
  assert.ok(Math.abs(kaho.yaw - Math.atan2(-2.2, -1)) < 1e-6);
  void schedule;
});

test("a new slot sends her on", () => {
  const { residents, living, schedule } = stage({ 1031: { x: 6, y: -1.2, z: 46 } });
  living.tick(0.01);
  assert.equal(residents[0].agent.state, "idle"); // (already there)
  assert.equal(residents[0].yaw, residents[0].agent.goalYaw, "facing her partner from the start");
  schedule.time = 0.25; // Lunch
  living.tick(0.01);
  assert.equal(residents[0].agent.slot, "Lunch");
  assert.equal(residents[0].agent.state, "walking");
  // held at a slot: replanned at once
  schedule.setPinned("Night");
  living.replanAll();
  assert.equal(residents[0].agent.slot, "Night");
  // held from a room: planned on the next tick on the campus
  living.forget();
  assert.equal(residents[0].agent.slot, null);
  living.tick(0.01);
  assert.equal(residents[0].agent.slot, "Night");
});

test("a built member walks her corners on her own walk, and arrives", () => {
  const corners = [{ x: 6, y: -1.2, z: 30 }, { x: 10, y: -1.2, z: 30 }, { x: 6, y: -1.2, z: 46 }];
  const { residents, living } = stage({ 1031: { x: 6, y: -1.2, z: 30 } }, { built: true, paths: () => corners.map((c) => ({ ...c })) });
  const m = residents[0].member;
  living.tick(0.01);
  // towards the second corner (+x)
  assert.ok(Math.abs(m.wantYaw - Math.PI / 2) < 1e-6);
  assert.equal(m.wantSpeed, 0.57);
  // the stage moves her: through the second corner, then to the last
  Object.assign(m.position, { x: 10, z: 30 });
  living.tick(0.01);
  assert.ok(Math.abs(m.wantYaw - Math.atan2(-4, 16)) < 1e-6, "on to the last corner");
  Object.assign(m.position, { x: 6, z: 46 - ARRIVE_RADIUS / 2 });
  living.tick(0.01);
  assert.equal(residents[0].agent.state, "idle");
  assert.equal(m.wantSpeed, 0);
});

test("stuck: a new path, then she stands rather than walk in place", () => {
  let asked = 0;
  const { residents, living } = stage({ 1031: { x: 6, y: -1.2, z: 20 } }, { built: true, paths: (from, to) => (asked++, [{ ...from }, { ...to }]) });
  living.tick(0.01);
  const m = residents[0].member; // (she never moves: blocked)
  for (let i = 0; i < (STUCK_S / 0.1) * 4 + 4; i++) living.tick(0.1);
  assert.equal(residents[0].agent.state, "idle");
  assert.equal(m.wantSpeed, 0);
  assert.equal(asked, 4); // the first path and three more before the fourth stop
});

test("the one you talk to stops and faces you", () => {
  const { residents, living, host } = stage({ 1031: { x: 6, y: -1.2, z: 20 } }, { built: true });
  living.tick(0.01);
  host.talkingTo = residents[0];
  host.you = { x: 6, y: -1.2, z: 22 };
  living.tick(0.01);
  assert.equal(residents[0].member.wantSpeed, 0);
  assert.ok(Math.abs(residents[0].member.wantYaw) < 1e-6); // (+z, towards you)
  host.talkingTo = null;
  living.endTalk(residents[0]);
  living.tick(0.01);
  assert.equal(residents[0].member.wantSpeed, 0.57);
});

test("the clock runs with it", () => {
  const { living, schedule } = stage({});
  living.tick(SLOT_S);
  assert.equal(schedule.slot, "Lunch");
});

/** Kaho and Sayaka built 2 m apart at their Morning spots, with a three-line exchange of theirs. */
function meeting() {
  const talk = { p: 0, l: 1, at: "gate", lines: [["一", "one", null, 1031], ["二", "two", null, 1032], ["三", "three", null, 1031]] };
  const exchange = (a, b, place) => ({ talk, atPlace: place === "gate", data: { npcs: [] } });
  const st = stage({ 1031: { x: 6, y: -1.2, z: 46 }, 1032: { x: 3.8, y: -1.2, z: 45 } }, { built: true, exchange });
  return { ...st, talk };
}

test("two built members who meet chat, a line every 3.2 s, then wait 45 s", () => {
  const { residents, living, host } = meeting();
  const [kaho, sayaka] = residents;
  host.you = { x: 4, y: -1.2, z: 50 };
  living.tick(0.01);
  const chat = kaho.agent.chat;
  assert.ok(chat && sayaka.agent.chat === chat && chat.a === kaho, "they chat, kept on the lower id");
  assert.ok(chat.atPlace);
  // facing each other
  assert.ok(Math.abs(kaho.member.wantYaw - Math.atan2(-2.2, -1)) < 1e-6);
  assert.equal(living.overheard?.line[1], "one");
  for (let i = 0; i < CHAT_LINE_S / 0.1 + 1; i++) living.tick(0.1);
  assert.equal(living.overheard?.line[1], "two");
  for (let i = 0; i < (CHAT_LINE_S / 0.1 + 1) * 2; i++) living.tick(0.1);
  assert.equal(kaho.agent.chat, null);
  assert.equal(living.overheard, null);
  assert.equal(kaho.agent.chatCooldownUntil, host.clock + CHAT_COOLDOWN_S);
  living.tick(0.1);
  assert.equal(kaho.agent.chat, null, "not again before the cooldown");
  host.clock += CHAT_COOLDOWN_S + 1;
  living.tick(0.1);
  assert.ok(kaho.agent.chat, "again after it");
});

test("talked to mid-chat: it ends, and both wait 15 s", () => {
  const { residents, living, host } = meeting();
  living.tick(0.01);
  host.talkingTo = residents[1];
  living.tick(0.01);
  assert.equal(residents[0].agent.chat, null);
  assert.equal(residents[0].agent.chatCooldownUntil, host.clock + TALK_COOLDOWN_S);
});

test("overheard only within 10 m", () => {
  const { living, host } = meeting();
  host.you = { x: 40, y: 0, z: 40 };
  living.tick(0.01);
  assert.equal(living.overheard, null);
});

test("a new slot ends a chat, and they set off rather than start another", () => {
  const { residents, living, schedule } = meeting();
  living.tick(0.01);
  assert.ok(residents[0].agent.chat);
  schedule.time = 0.25; // Lunch
  living.tick(0.01);
  assert.equal(residents[0].agent.chat, null);
  assert.equal(residents[0].agent.state, "walking");
  living.tick(0.01);
  assert.equal(residents[0].agent.chat, null, "not straight into another");
});

test("a chat's line stays up for its voice and 0.8 s, as the reader's auto mode moves on", () => {
  const len = { a: 2.5, b: 4 };
  const seconds = (id) => len[id] ?? -1;
  const talk = (lines) => ({ p: 0, l: 1, lines });
  // its own clip; a part of a shared recording the next line goes on in (no wait); the recording's last part
  const t = talk([
    ["一", null, null, 1031, {}, "a"],
    ["二", null, null, 1032, {}, ["b", 0, 1.5]],
    ["三", null, null, 1032, {}, ["b", 1.5, null]],
  ]);
  assert.equal(lineSeconds(t, 0, seconds), 2.5 + AUTO_DELAY_S);
  assert.equal(lineSeconds(t, 1, seconds), 1.5);
  assert.equal(lineSeconds(t, 2, seconds), 2.5 + AUTO_DELAY_S);
  // no voice, or its length not known yet: 3.2 s; never before its last command (a voiceless flap: to its end)
  assert.equal(lineSeconds(talk([["一", null, null, 1031, {}, null]]), 0, seconds), CHAT_LINE_S);
  assert.equal(lineSeconds(talk([["一", null, null, 1031, {}, "c"]]), 0, seconds), CHAT_LINE_S);
  const late = talk([["一", null, null, 1031, { 1031: { ev: [[3, "e", "X", -1], [2, "l", 2, 0.1]] } }, "a"]]);
  assert.equal(lineSeconds(late, 0, seconds), 4);
});

/** A stager that records what it's asked (talkStaging.ts's part, in the living campus's terms). */
function stager() {
  const st = {
    on: new Map(), heard: null, volume: 0, waits: false, held: false, log: [],
    staged: (c) => st.on.has(c),
    stagedChats: () => [...st.on.keys()],
    begin: (c) => { st.on.set(c, [c.line, c.timer]); st.log.push(["begin", c.line, c.timer]); },
    at: (c) => st.on.set(c, [c.line, c.timer]),
    holding: () => st.waits,
    hear: (c, v) => { st.heard = c; st.volume = v; },
    hold: () => { st.held = true; },
    end: (c) => { st.on.delete(c); st.log.push(["end"]); },
  };
  return st;
}

test("a chat near you is staged, held while it loads, heard louder as you near it, and let go past the band", () => {
  const { residents, living, host } = meeting();
  const st = stager();
  Object.assign(host, { stager: st, nearLod: () => 18, voiceSeconds: () => -1 });
  // you 5 m from their middle (4.9, −1.2, 45.5)
  host.you = { x: 4.9, y: -1.2, z: 40.5 };
  living.tick(0.01);
  const chat = residents[0].agent.chat;
  assert.ok(st.staged(chat));
  assert.deepEqual(st.log[0], ["begin", 0, 0]);
  assert.equal(st.heard, chat);
  assert.ok(Math.abs(st.volume - (1 - 5 / AMBIENT_RANGE)) < 1e-6);
  // its clock waits while its line loads
  st.waits = true;
  for (let i = 0; i < 50; i++) living.tick(0.1);
  assert.equal(chat.line, 0);
  assert.equal(chat.timer, 0);
  st.waits = false;
  living.tick(0.1);
  assert.deepEqual(st.on.get(chat), [0, 0.1]);
  // out of hearing (past 10 m): staged, silent; past 18 m it stays until the band
  host.you = { x: 4.9, y: -1.2, z: 45.5 - 18 - LOD_BAND / 2 };
  living.tick(0.01);
  assert.ok(st.staged(chat));
  assert.equal(st.heard, null);
  host.you = { x: 4.9, y: -1.2, z: 45.5 - 18 - LOD_BAND - 0.1 };
  living.tick(0.01);
  assert.ok(!st.staged(chat), "let go past the band");
  host.you = { x: 4.9, y: -1.2, z: 40.5 };
  living.tick(0.01);
  assert.ok(st.staged(chat), "staged again, partway");
  assert.equal(st.log.at(-1)[1], 0);
  assert.ok(st.log.at(-1)[2] > 0.1);
});

test("a staged chat's lines go at their voices' pace, and its end lets it go", () => {
  const { residents, living, host, talk } = meeting();
  talk.lines = talk.lines.map((l, i) => [...l, {}, `v${i}`]);
  const st = stager();
  Object.assign(host, { stager: st, nearLod: () => 18, voiceSeconds: () => 1 });
  host.you = { x: 4.9, y: -1.2, z: 40.5 };
  living.tick(0.01);
  const chat = residents[0].agent.chat;
  assert.equal(chat.lineSeconds, 1 + AUTO_DELAY_S);
  for (let i = 0; i < 19; i++) living.tick(0.1);
  assert.equal(chat.line, 1);
  for (let i = 0; i < 40; i++) living.tick(0.1);
  assert.equal(residents[0].agent.chat, null);
  assert.equal(st.on.size, 0);
  assert.deepEqual(st.log.at(-1), ["end"]);
});

test("talked to mid-chat: its staging ends before the talk starts", () => {
  const { residents, living, host } = meeting();
  const st = stager();
  Object.assign(host, { stager: st, nearLod: () => 18 });
  host.you = { x: 4.9, y: -1.2, z: 40.5 };
  living.tick(0.01);
  assert.equal(st.on.size, 1);
  living.startTalk(residents[1]);
  assert.equal(st.on.size, 0);
  assert.equal(residents[0].agent.chatCooldownUntil, host.clock + TALK_COOLDOWN_S);
});

test("off the campus's clock, the chats wait and go silent", () => {
  const { living, host } = meeting();
  const st = stager();
  Object.assign(host, { stager: st, nearLod: () => 18 });
  host.you = { x: 4.9, y: -1.2, z: 40.5 };
  living.tick(0.01);
  assert.ok(st.heard);
  living.hold();
  assert.ok(st.held);
  assert.equal(st.heard, null);
});

test("the story's gap: each one's first pose in the shots, on the level", () => {
  const shot = (p) => ({ c: [0, 0, 0, 0, 0, 0, 10], d: 0, p });
  const talk = { p: 0, l: 1, lines: [["一", null, null, 1031, {}, null, shot({ 1031: [0, 0, 0, 0] })], ["二", null, null, 1032, {}, null, shot({ 1031: [5, 0, 5, 0], 1032: [0.6, 1, 0.8, 0] })]] };
  assert.equal(storyGap(talk, 1031, 1032), 1);
  assert.equal(storyGap(talk, 1031, 1033), null);
});

test("before its first line, the one walking closes to the gap the story stands them at; nothing's said till then", () => {
  const shot = { c: [0, 0, 0, 0, 0, 0, 10], d: 0, p: { 1031: [0, 0, 0, 0], 1032: [0.8, 0, 0, 0] } };
  const talk = { p: 0, l: 1, at: "gate", lines: [["一", "one", null, 1031, {}, null, shot], ["二", "two", null, 1032, {}, null, shot]] };
  const exchange = (a, b, place) => ({ talk, atPlace: place === "gate", data: { npcs: [] } });
  const { residents, living, host } = stage({ 1031: { x: 6, y: -1.2, z: 46 }, 1032: { x: 3.8, y: -1.2, z: 45 } }, { built: true, exchange });
  host.you = { x: 4.9, y: -1.2, z: 43 };
  const st = stager();
  Object.assign(host, { stager: st, nearLod: () => 18 });
  living.tick(0.01);
  const chat = residents[0].agent.chat;
  assert.ok(chat?.closing, "one of them closes");
  const walker = chat.closing.walker.member, other = (chat.closing.walker === chat.a ? chat.b : chat.a).member;
  assert.equal(living.overheard, null, "nothing said yet");
  assert.equal(st.on.size, 0, "nor staged");
  // she walks at her walk toward the other (moved here as the stage would)
  for (let i = 0; i < 100 && chat.closing; i++) {
    walker.position.x += Math.sin(walker.wantYaw) * walker.wantSpeed * 0.05;
    walker.position.z += Math.cos(walker.wantYaw) * walker.wantSpeed * 0.05;
    living.tick(0.05);
  }
  assert.equal(chat.closing, null);
  const d = Math.hypot(walker.position.x - other.position.x, walker.position.z - other.position.z);
  assert.ok(Math.abs(d - 0.8) < 0.15, `${d.toFixed(2)} m apart`);
  assert.equal(chat.line, 0);
  living.tick(0.01);
  assert.equal(living.overheard?.line[1], "one");
  assert.equal(st.on.size, 1);
});

test("closing, she stops after a second getting no nearer (something in her way)", () => {
  const shot = { c: [0, 0, 0, 0, 0, 0, 10], d: 0, p: { 1031: [0, 0, 0, 0], 1032: [0.8, 0, 0, 0] } };
  const talk = { p: 0, l: 1, lines: [["一", "one", null, 1031, {}, null, shot]] };
  const { residents, living } = stage({ 1031: { x: 6, y: -1.2, z: 46 }, 1032: { x: 3.8, y: -1.2, z: 45 } }, { built: true, exchange: () => ({ talk, atPlace: false, data: { npcs: [] } }) });
  living.tick(0.01);
  const chat = residents[0].agent.chat;
  assert.ok(chat.closing);
  for (let i = 0; i < 12; i++) living.tick(0.1); // (she doesn't move: blocked)
  assert.equal(chat.closing, null);
});

test("a watched chat stays staged however far you step, heard at full loudness, its turns not the walk's", () => {
  const { residents, living, host } = meeting();
  const st = stager();
  Object.assign(host, { stager: st, nearLod: () => 18 });
  host.you = { x: 4.9, y: -1.2, z: 40.5 };
  living.tick(0.01);
  const chat = residents[0].agent.chat;
  host.watched = () => chat;
  residents[0].member.wantYaw = 1.234;
  host.you = { x: 4.9, y: -1.2, z: 45.5 - 30 };
  living.tick(0.01);
  assert.ok(st.staged(chat));
  assert.equal(st.heard, chat);
  assert.equal(st.volume, 1);
  assert.equal(living.overheard?.chat, chat, "overheard from 30 m");
  assert.equal(residents[0].member.wantYaw, 1.234, "the camera's turns");
});

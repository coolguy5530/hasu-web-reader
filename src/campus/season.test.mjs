// The season / date setting (season.ts, a port of the Unity walk's CampusSeason) and the month and time-of-day lists:
//   node --experimental-strip-types --test src/campus/season.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { CampusCalendar, DEFAULT_SEASON, SEASONS, dressingOf, isNight, isSeasonal, isVersionOf, note, resolve } from "./season.ts";
import { clockItems, seasonItems } from "./lists/pickers.ts";

test("each place's version by month and the switch (CampusSeason.Resolve)", () => {
  const row = (id, bgp) => SEASONS.map((s) => resolve(id, s.season, bgp)).join(" ");
  // April, June, October, Halloween, December, February, March
  assert.equal(row("ongakudou", false), "01 01 18 19 22 25 01");
  assert.equal(row("dainiongakudou", false), "33 35 37 37 26 26 26");
  assert.equal(row("dainiongakudou", true), "39 39 39 39 39 39 39");
  assert.equal(row("dorm_lounge", false), "ppadv171_lounge ppadv171_lounge ppadv171_lounge ppadv180_lounge_night ppadv180_lounge_night ppadv180_lounge_night ppadv171_lounge");
  assert.equal(resolve("school_hall", "Spring", false), "ppadv141_hall");
  assert.equal(resolve("38", "Autumn", true), "38", "a place with one version passes through");
  assert.ok(isSeasonal("ongakudou") && isSeasonal("dainiongakudou") && !isSeasonal("classroom"));
  assert.ok(isVersionOf("dainiongakudou", "39") && isVersionOf("ongakudou", "22") && !isVersionOf("ongakudou", "26"));
});

test("what a month shows, its night and its dressing", () => {
  assert.equal(note("Autumn", false), "秋装飾Ver · 八重咲ステージ2510 · green");
  assert.equal(note("Autumn", true), "秋装飾Ver · green", "with Bloom Garden Party on, not the 2nd hall's version");
  assert.equal(note("SpringMar", false), "cherry blossom · the spring gate");
  assert.deepEqual(SEASONS.map((s) => isNight(s.season)), [false, false, false, true, true, true, false]);
  assert.deepEqual(SEASONS.map((s) => dressingOf(s.season)), ["Spring", "Green", "Green", "Green", "Winter", "Winter", "Spring"]);
  assert.equal(DEFAULT_SEASON, "WinterDec");
});

test("the month list: the months, then the switch; a pick changes the calendar", () => {
  const cal = new CampusCalendar();
  let changes = 0;
  cal.onChange(() => changes++);
  const items = seasonItems(cal);
  assert.deepEqual(items.map((i) => i.label), ["April", "June", "October", "Halloween", "December", "February", "March", "Bloom Garden Party"]);
  assert.equal(items.find((i) => i.on && i.key !== "bloom-garden-party").label, "December");
  assert.equal(items[2].sub, "10月  ·  秋装飾Ver · green");
  items[0].pick();
  assert.equal(cal.season, "Spring");
  items[0].pick();
  assert.equal(changes, 1, "the same month again changes nothing");
  items[7].pick();
  assert.equal(cal.bloomGardenParty, false);
  assert.equal(seasonItems(cal)[2].sub, "10月  ·  秋装飾Ver · 八重咲ステージ2510 · green");
  assert.match(seasonItems(cal)[7].sub, /^Off/);
  seasonItems(cal, () => true)[4].pick();
  assert.equal(cal.season, "Spring", "not while the walk is busy");
});

test("the time-of-day list: auto, a slot pinned, pause; each pick closes it", () => {
  const clock = {
    label: "After school", displayTime: "16:20", pinned: null, paused: false, dayMinutes: 64,
    setPinned(s) { this.pinned = s; }, setPaused(p) { this.paused = p; },
  };
  let closed = 0;
  let list = clockItems(clock, () => closed++);
  assert.equal(list.heading, "Time of day  ·  After school 16:20");
  assert.deepEqual(list.items.map((i) => i.label), ["Auto cycle (64 min/day)", "Morning", "Lunch", "After school", "Night", "Pause clock"]);
  assert.equal(list.items.find((i) => i.on).key, "auto");
  list.items[2].pick();
  assert.equal(clock.pinned, "Lunch");
  list = clockItems(clock, () => closed++);
  assert.equal(list.items.find((i) => i.on).key, "Lunch");
  list.items[5].pick();
  assert.equal(clock.paused, true);
  list = clockItems(clock, () => closed++);
  assert.equal(list.items[5].label, "Resume clock");
  list.items[0].pick();
  assert.deepEqual([clock.pinned, clock.paused], [null, false]);
  assert.equal(closed, 3);
});

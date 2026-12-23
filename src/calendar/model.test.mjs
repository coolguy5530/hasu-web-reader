// The calendar page's Japan-time days, lanes and school years (docs/ui.md "Calendar"):
//   node --experimental-strip-types --test src/calendar/model.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  alwaysOn, bannerSpan, dayOf, daysCovered, daysName, formatD, hiddenOn, jstDay, jstTime, monthLast, monthFirst, packDays, packLanes, parseD, placeTiles, period,
  termOfMonth, termStartingOn, termsIn, todayIn, weekday, weekSegments, weeksOf, ymd,
} from "./model.ts";

const cal = JSON.parse(readFileSync(new URL("../../public/data/gacha_calendar.json", import.meta.url)));
const banner = (id) => cal.banners.find((b) => b.id === id);
const month = (y, m) => y * 12 + m - 1;

test("Japan days", () => {
  // Izumi's birthday banner opens 2025-11-30 15:00 UTC: 1 December in Japan
  const izumi = banner(1050323);
  assert.equal(izumi.start, "2025-11-30T15:00:00Z");
  assert.deepEqual(ymd(jstDay(izumi.start)), [2025, 12, 1]);
  // a close at 02:59:59 UTC is 11:59:59 the same day in Japan
  assert.deepEqual(ymd(jstDay("2026-02-20T02:59:59Z")), [2026, 2, 20]);
  assert.equal(jstTime("2026-02-20T02:59:59Z"), "11:59");
  assert.equal(jstDay("2025-12-19T14:59:59Z") + 1, jstDay("2025-12-19T15:00:00Z"));
  assert.equal(weekday(dayOf(2025, 12, 20)), 6); // a Saturday
  assert.equal(weekday(dayOf(2025, 12, 21)), 0);
});

test("banner spans", () => {
  const never = cal.banners.find((b) => b.end === null);
  const [, end] = bannerSpan(never, cal.serviceEnd);
  assert.deepEqual(ymd(end), [2026, 6, 30]);
  assert.ok(alwaysOn(never));
  assert.ok(alwaysOn(banner(1000101))); // standard, closed 2025-03-31
  assert.ok(!alwaysOn(banner(1050323)));
  assert.equal(period(banner(1050404)), "10 Dec 12:00 – 20 Feb 11:59");
  assert.equal(period({ start: "2024-11-20T03:00:00Z", end: null }), "From 20 Nov 2024 12:00");
});

test("month grids", () => {
  assert.equal(monthLast(month(2024, 2)) - monthFirst(month(2024, 2)) + 1, 29);
  assert.equal(monthLast(month(2025, 2)) - monthFirst(month(2025, 2)) + 1, 28);
  const weeks = weeksOf(month(2025, 12));
  assert.deepEqual(ymd(weeks[0]), [2025, 11, 30]); // 1 December 2025 was a Monday
  assert.equal(weeks.length, 5);
  assert.ok(weeks.every((d) => weekday(d) === 0));
  assert.equal(weeksOf(month(2026, 2)).length, 4); // 1 February 2026 a Sunday, 28 days
});

test("lanes keep their row and count the overflow", () => {
  const d = (n) => dayOf(2025, 12, n);
  const mo = month(2025, 12);
  const items = [
    { item: "short", a: d(3), b: d(5) },
    { item: "long", a: d(3), b: d(20) },
    { item: "before", a: d(1) - 10, b: d(2) },
    { item: "after", a: d(6), b: d(9) },
    { item: "third", a: d(4), b: d(4) },
    { item: "outside", a: d(1) - 10, b: d(1) - 2 },
  ];
  const placed = packLanes(items, mo);
  const lane = (n) => placed.find((p) => p.item === n).lane;
  assert.equal(placed.length, 5);
  assert.equal(lane("before"), 0);
  assert.equal(lane("long"), 0); // longer first, and lane 0 is free from the 3rd
  assert.equal(lane("short"), 1);
  assert.equal(lane("third"), 2);
  assert.equal(lane("after"), 1);
  const week = (n) => weekSegments(placed, weeksOf(mo)[n], mo);
  // week of 30 Nov: before (row 0, to the 2nd), long (row 0 from the 3rd), short, third
  assert.deepEqual(week(0).map((s) => [s.p.item, s.row]), [["before", 0], ["long", 0], ["short", 1], ["after", 1], ["third", 2]]);
  assert.equal(hiddenOn(week(0), 4, 2), 1); // the 4th: "third" in row 2
  assert.equal(hiddenOn(week(0), 5, 2), 0);
  // the long one across week rows: cut at the week's edges, rounded only where it really starts and ends
  const long = placed.filter((p) => p.item === "long");
  const segs = weeksOf(mo).flatMap((w) => weekSegments(long, w, mo));
  assert.deepEqual(segs.map((s) => [s.col, s.span, s.first, s.last]), [[3, 4, true, false], [0, 7, false, false], [0, 7, false, true]]);
  // one from last month starts square on the 1st
  const before = weekSegments(placed.filter((p) => p.item === "before"), weeksOf(mo)[0], mo);
  assert.deepEqual(before.map((s) => [s.col, s.span, s.first, s.last]), [[1, 2, false, true]]);
  // a banner in a high month lane moves up a week later, into a row a closed one left
  const climb = packLanes([{ item: "x", a: d(1), b: d(8) }, { item: "y", a: d(1), b: d(20) }, { item: "z", a: d(8), b: d(20) }], mo);
  assert.equal(climb.find((p) => p.item === "z").lane, 2);
  assert.equal(weekSegments(climb, weeksOf(mo)[2], mo).find((s) => s.p.item === "z").row, 1);
});

test("school years at generations.tsv's times", () => {
  const t = cal.terms;
  assert.deepEqual(t.map((x) => x.name), ["103期", "104期", "105期"]);
  // 104期 from 2024-04-13 21:00 JST, 105期 from 2025-04-10 21:00 JST
  assert.equal(t[1].start, "2024-04-13T12:00:00Z");
  assert.equal(t[2].start, "2025-04-10T12:00:00Z");
  assert.equal(termStartingOn(t, dayOf(2024, 4, 13)).name, "104期");
  assert.equal(termStartingOn(t, dayOf(2025, 4, 10)).name, "105期");
  assert.equal(termStartingOn(t, dayOf(2024, 4, 1)), null);
  assert.deepEqual(termsIn(t, monthFirst(month(2024, 4)), monthLast(month(2024, 4))).map((x) => x.name), ["103期", "104期"]);
  assert.equal(termOfMonth(t, month(2024, 4)).name, "104期");
  assert.equal(termOfMonth(t, month(2024, 3)).name, "103期");
  assert.equal(termOfMonth(t, month(2026, 3)).name, "105期");
  // members in the game from characters.tsv's ShowSeasonFanLvStartTime: no Izumi in 2023, Megumi from August 2023
  assert.equal(cal.joined["1051"], "2025-04-09T15:00:00Z");
  assert.deepEqual(ymd(jstDay(cal.joined["1023"])), [2023, 8, 25]);
  // nothing after 105期 in the table
  assert.equal(termOfMonth(t, month(2026, 4)), null);
});

test("addresses and today", () => {
  assert.deepEqual(parseD("2025-12"), { month: month(2025, 12), day: null });
  assert.deepEqual(parseD("2025-12-20"), { month: month(2025, 12), day: dayOf(2025, 12, 20) });
  assert.deepEqual(parseD("2025-02-30"), { month: month(2025, 2), day: null });
  assert.equal(parseD("2025-13"), null);
  assert.equal(parseD("x"), null);
  assert.equal(formatD(month(2025, 12), dayOf(2025, 12, 5)), "2025-12-05");
  assert.equal(formatD(month(2024, 2), null), "2024-02");
  const first = dayOf(2023, 4, 17);
  const last = dayOf(2026, 6, 30);
  assert.deepEqual(ymd(todayIn([2026, 12, 19], first, last)), [2025, 12, 19]);
  assert.deepEqual(ymd(todayIn([2026, 5, 2], first, last)), [2026, 5, 2]);
  assert.deepEqual(ymd(todayIn([2027, 2, 29], first, last)), [2026, 3, 1]);
});

test("the front page's week strip", () => {
  assert.equal(daysName(dayOf(2025, 12, 19), dayOf(2025, 12, 25)), "19 – 25 Dec 2025");
  assert.equal(daysName(dayOf(2025, 2, 28), dayOf(2025, 3, 6)), "28 Feb – 6 Mar 2025");
  assert.equal(daysName(dayOf(2025, 12, 26), dayOf(2026, 1, 1)), "26 Dec 2025 – 1 Jan 2026");
  // the first banner or live to the end of service (a live past it counts)
  const { first, last } = daysCovered(cal, ["2023-04-01T10:00:00Z"]);
  assert.equal(first, Math.min(jstDay("2023-04-01T10:00:00Z"), ...cal.banners.map((b) => jstDay(b.start))));
  assert.equal(last, jstDay(cal.serviceEnd));
  assert.equal(daysCovered(cal, ["2026-07-02T10:00:00Z"]).last, dayOf(2026, 7, 2));
  // packed over any run of days, across a month's end: by the day shown from, longer first, each in the lowest lane free
  const lo = dayOf(2025, 12, 29);
  const items = [
    { item: "a", a: lo - 10, b: lo + 1 },
    { item: "b", a: lo + 2, b: lo + 20 },
    { item: "c", a: lo, b: lo + 6 },
    { item: "off", a: lo + 7, b: lo + 9 },
  ];
  assert.deepEqual(packDays(items, lo, lo + 6).map((p) => [p.item, p.lane]), [["c", 0], ["a", 1], ["b", 1]]);
});

test("the week strip's live tiles", () => {
  const at = (days) => placeTiles(days, 0, 6).map((t) => [t.day, t.a, t.lane]).sort((x, y) => x[0] - y[0]);
  // from their day on where they can
  assert.deepEqual(at([1, 4]), [[1, 1, 0], [4, 4, 0]]);
  // the last day's up to it; two days running side by side
  assert.deepEqual(at([6]), [[6, 5, 0]]);
  assert.deepEqual(at([2, 3]), [[2, 1, 0], [3, 3, 0]]);
  // one row where one row fits, though a greedy choice wouldn't (Thu and Sat; Mon, Wed and Thu)
  assert.deepEqual(at([4, 6]), [[4, 3, 0], [6, 5, 0]]);
  assert.equal(Math.max(...placeTiles([1, 3, 4], 0, 6).map((t) => t.lane)), 0);
  // four days running need two rows
  assert.equal(Math.max(...placeTiles([1, 2, 3, 4], 0, 6).map((t) => t.lane)), 1);
});

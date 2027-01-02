// The Places map's model and layout (atlas.ts, a port of the Unity walk's CampusAtlas):
//   node --experimental-strip-types --test src/campus/places/atlas.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_ZOOM, cardHint, fitSheet, listTitle, nameOnMap, panTo, placeLabels, spread, startSheet, toward } from "./atlas.ts";

const sheet = (nodes, id = "38") => ({
  id, title: id === "38" ? "Campus" : "Dorm corridor", picture: { url: "", width: 100, height: 100 },
  toUv: (x, z) => [x / 100, z / 100], nodes, arrowTurn: (y) => y,
});
const node = (label, at, more = {}) => ({ id: label.toLowerCase(), label, kind: "School", at, ...more });

test("nodes that would cover each other are pushed apart, the rest stay on their spots", () => {
  const s = sheet([node("A", [50, 50]), node("B", [51, 50]), node("C", [10, 90]), node("List only", null)]);
  const placed = spread(s.nodes, s, [1000, 1000]);
  assert.equal(placed.length, 3, "a node without a spot is in the list only");
  const [a, b, c] = placed;
  assert.ok(Math.hypot(b.px[0] - a.px[0], b.px[1] - a.px[1]) >= a.r + b.r + 8 - 1e-6, "apart by their radii and 8 px");
  assert.deepEqual(c.px, [100, 900], "one alone stays where it stands");
  assert.deepEqual(a.spot, [500, 500], "its spot kept, for the line back to it");
});

test("a name goes beside its node, away from the map's middle, clear of the others", () => {
  const s = sheet([node("Top", [50, 10]), node("Bottom", [50, 90]), node("Next to top", [56, 10])]);
  const placed = spread(s.nodes, s, [1000, 1000]);
  placeLabels(placed, [1000, 1000], () => [80, 28]);
  const [top, bottom] = placed;
  const box = (p) => ({ x: p.px[0] - p.r, y: p.px[1] - p.r, w: 2 * p.r, h: 2 * p.r });
  const area = (x, y) => Math.max(0, Math.min(x.x + x.w, y.x + y.w) - Math.max(x.x, y.x)) * Math.max(0, Math.min(x.y + x.h, y.y + y.h) - Math.max(x.y, y.y));
  for (const p of placed) assert.equal(area(p.label, box(p)), 0, "beside its node, not over it");
  assert.ok(bottom.label.y >= bottom.px[1], "in the map's bottom half: below its node");
  for (const p of placed) {
    const l = p.label;
    assert.ok(l.x >= 6 && l.y >= 6 && l.x + l.w <= 994 && l.y + l.h <= 994, "inside the map");
  }
  const [x, y] = [placed[0].label, placed[2].label];
  const covers = Math.max(0, Math.min(x.x + x.w, y.x + y.w) - Math.max(x.x, y.x)) * Math.max(0, Math.min(x.y + x.h, y.y + y.h) - Math.max(x.y, y.y));
  assert.equal(covers, 0, "two near names don't cover each other");
});

test("left and right go to the nearest node that way, across before up and down", () => {
  const s = sheet([node("Mid", [50, 50]), node("Right near", [60, 70]), node("Right level", [75, 50]), node("Left", [20, 52]), node("Listed", null)]);
  const placed = spread(s.nodes, s, [1000, 1000]);
  assert.equal(toward(placed, 0, 1), 2, "level and further beats nearer but lower (up and down count twice)");
  assert.equal(toward(placed, 0, -1), 3);
  assert.equal(toward(placed, 3, -1), null, "none further left");
  assert.equal(toward(placed, 4, 1), 0, "from the list only: the first on the map");
});

test("a sheet fits its frame whole, but fills a tall one's height and pans (hasu-campus #209)", () => {
  const aspect = 565 / 300; // the campus's sheet
  assert.deepEqual(fitSheet([856, 455], aspect), { w: 856, h: 856 / aspect, pans: false }, "a desktop: whole");
  const land = fitSheet([513, 300], aspect);
  assert.equal(land.pans, false, "a phone on its side: height-bound, whole");
  assert.ok(Math.abs(land.h - 513 / aspect) < 1e-9);
  const up = fitSheet([358, 380], aspect);
  assert.equal(up.pans, true, "a phone held upright: zoomed");
  assert.equal(up.h, 380, "to the frame's height");
  const narrow = fitSheet([200, 600], aspect);
  assert.equal(narrow.w, 200 * MAX_ZOOM, "no more than MAX_ZOOM times the frame's width");
  assert.deepEqual(fitSheet([0, 380], aspect), { w: 0, h: 0, pans: false }, "not laid out yet");
});

test("a panning sheet scrolls only to bring a node into view, inside its ends", () => {
  assert.equal(panTo(300, 100, 358, 716), 100, "already in view: stays");
  assert.equal(panTo(650, 100, 358, 716), 716 - 358, "off to the right: centred, but not past the end");
  assert.equal(panTo(500, 0, 358, 716), 500 - 179, "off to the right: centred");
  assert.equal(panTo(20, 300, 358, 716), 0, "off to the left: not before the start");
  assert.equal(panTo(300, null, 358, 716), 300 - 179, "opening: centred");
});

test("names, hints, titles and the sheet she starts on", () => {
  assert.equal(nameOnMap(node("Kaho's room", [0, 0], { mapLabel: "Kaho" })), "Kaho");
  assert.equal(nameOnMap(node("Dorm corridor", [0, 0], { area: true })), "Dorm corridor  ›");
  assert.equal(cardHint(node("Gym", [0, 0])), "Go here");
  assert.equal(cardHint(node("Gym", [0, 0], { here: true })), "You are here");
  assert.equal(cardHint(node("Gym", [0, 0], { closed: true })), "Not open yet");
  assert.equal(cardHint(node("Dorm", [0, 0], { area: true, here: true })), "You're in here · open its map");
  const campus = sheet([]), dorm = sheet([node("Kaho's room", [1, 1], { here: true })], "dorm");
  assert.equal(listTitle(campus, "38"), "Places on the campus");
  assert.equal(listTitle(dorm, "38"), "Places in the dorm corridor");
  assert.equal(startSheet([campus, dorm], "38"), dorm, "the building she's in");
  assert.equal(startSheet([campus, sheet([], "dorm")], "38"), campus);
});

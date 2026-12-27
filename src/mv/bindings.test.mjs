// MvBindings (bindings.ts): the insert copies and CharacterOverrideTracks, on cut-down copies of real MVs' mv.json.
//   node --experimental-strip-types --test src/mv/bindings.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { MvBindings } from "./bindings.ts";

const pos = (id, insert = false, loadInactive = false) => ({ id, prefabType: 0, isHeelOffset: 1, defaultHeelOffset: 0, motionType: 0, uniqueCharacterIds: [], insert, loadInactive });
const track = (position, start = 0, duration = 140) => ({ position, variant: null, kind: "motion", clips: [{ clip: `m${position}`, start, clipIn: 0, timeScale: 1, duration, pre: 1, post: 1 }] });

// 0681 星に一番近い場所: five main, a Honami copy (5) and four more copies; the band's own override clips leave a gap
// in which the copies dance at x −34.695 m (Unity; +34.695 in glTF) and the camera goes there
const mv0681 = {
  positions: [pos(3), pos(2), pos(1), pos(4), pos(23), pos(3, true), pos(2, true)],
  tracks: [0, 1, 2, 3, 4].map((n) => track(n)),
  insertTracks: [track(0, 23.68, 37.83), track(1, 31, 30.52)],
  overrides: [
    { track: 0, insert: false, formation: 0, clips: [{ start: 0, end: 26.68, model: 0, position: [0, 0, 0], hide: false }, { start: 79.03, end: 110.43, model: 0, position: [0, 0, 0], hide: false }] },
    { track: 0, insert: true, formation: 5, clips: [{ start: 33.37, end: 61.02, model: 5, position: [46, 0, 0], hide: false }] },
    { track: 1, insert: true, formation: 6, clips: [{ start: 26.68, end: 61.02, model: 6, position: [34.695, 0, 0], hide: false }] },
  ],
};

test("0681: the copies dance elsewhere while the band's own clips leave it hidden", () => {
  const b = new MvBindings(mv0681);
  assert.deepEqual(b.copyOf, [null, null, null, null, null, 0, 1]);
  const at = b.at(34.8);
  assert.equal(at[0].visible, false); // between its override clips
  assert.equal(at[1].visible, true); // no override track: as loaded
  assert.deepEqual(at[5], { key: "0_insert", offset: [46, 0, 0], visible: true, controlled: true });
  assert.deepEqual(at[6], { key: "1_insert", offset: [34.695, 0, 0], visible: true, controlled: true });
  const early = b.at(10);
  assert.equal(early[0].visible, true);
  assert.equal(early[5].visible, false); // a formation's own model, hidden by its track from the start
  assert.equal(b.formationModel(0, 10), 0);
  assert.deepEqual(b.nextSpan(5, 0), [33.37, 61.02]);
  assert.ok(b.dances(5));
});

test("a clip on another model takes the track from the formation's own (0585's swaps)", () => {
  const meta = {
    positions: [pos(1), pos(2), pos(3, true, true)],
    tracks: [track(0), track(1)],
    insertTracks: [],
    overrides: [{ track: 0, insert: false, formation: 0, clips: [{ start: 10, end: 20, model: 2, position: [0, 0, 0], hide: false }] }],
  };
  const b = new MvBindings(meta);
  const at = b.at(15);
  assert.deepEqual(at[2], { key: "0", offset: [0, 0, 0], visible: true, controlled: true });
  assert.equal(at[0].key, null);
  assert.equal(at[0].visible, false);
  assert.equal(b.formationModel(0, 15), 2);
  // before its first clip a model only a clip names keeps its load state (isLoadInActive here)
  assert.equal(b.at(5)[2].visible, false);
  assert.equal(b.at(5)[2].controlled, false);
  assert.equal(b.copyOf[2], null); // a character no main position has: cast on her own
});

test("muted or clipless override tracks aren't in mv.json, so main dancers stay as loaded (0277)", () => {
  const meta = { positions: [pos(25), pos(25, true)], tracks: [track(0)], insertTracks: [track(0, 19.8, 16.88)], overrides: [
    { track: 0, insert: true, formation: 1, clips: [{ start: 25.58, end: 36.68, model: 1, position: [151.6, 0, -82.7], hide: false }] },
  ] };
  const b = new MvBindings(meta);
  assert.equal(b.at(30)[0].visible, true);
  assert.equal(b.at(30)[0].controlled, false); // its MeshOff track decides
  assert.equal(b.at(30)[1].controlled, true); // the override outdoes the copy's whole-song MeshOff
  assert.equal(b.at(40)[1].visible, false);
});

test("an MV without overrides: every position as before", () => {
  const meta = { positions: [pos(1), pos(2)], tracks: [track(0), track(1)] };
  const b = new MvBindings(meta);
  assert.deepEqual(b.at(5).map((s) => [s.key, s.visible, s.controlled]), [["0", true, false], ["1", true, false]]);
  assert.deepEqual(b.spans[0], [[0, Infinity]]);
});

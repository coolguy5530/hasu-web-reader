// The campus walk's members data (public/data/campus, hasu-campus's make_campus_npcs.py --site) read as npcs.ts types it:
//   node --test src/campus/npcs.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const dir = new URL("../../public/data/campus/", import.meta.url);
const files = readdirSync(dir).filter((f) => /^npcs(-\d+)?\.json$/.test(f)).sort();
const read = (f) => JSON.parse(readFileSync(new URL(f, dir), "utf8"));
const PLACES = new Set(["gate", "front", "courtyard", "hall2", "gym", "cafeteria"]);
const num = (x) => typeof x === "number" && Number.isFinite(x);
const vec = (x) => Array.isArray(x) && x.length === 3 && x.every(num);
// each CampusEvent's shape, by its kind
const EVENTS = {
  m: (e) => e.length === 7 && typeof e[2] === "string" && [3, 4, 5].every((i) => num(e[i])) && (e[6] === null || num(e[6])),
  e: (e) => e.length === 4 && typeof e[2] === "string" && num(e[3]),
  l: (e) => e.length === 4 && num(e[2]) && num(e[3]),
  bl: (e) => e.length === 4 && num(e[2]) && num(e[3]),
  tr: (e) => e.length === 4 && num(e[2]) && num(e[3]),
};
// each CampusShotEvent's shape, by its kind
const dof = (d) => d === 0 || vec(d);
const SHOT_EVENTS = {
  m: (e) => (e.length === 5 || (e.length === 7 && (e[5] === null || vec(e[5])) && num(e[6]))) && vec(e[2]) && num(e[3]) && num(e[4]),
  z: (e) => e.length === 5 && num(e[2]) && num(e[3]) && num(e[4]),
  d: (e) => e.length === 4 && dof(e[2]) && num(e[3]),
  t: (e) => e.length === 4 && num(e[2]) && num(e[3]),
};
SHOT_EVENTS.r = SHOT_EVENTS.m;
const BUDS = [1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052];

function checkLine(line, where) {
  assert.ok(Array.isArray(line) && line.length >= 3 && line.length <= 7, `${where}: a line of 3-7`);
  assert.equal(typeof line[0], "string", where);
  const [, , , cid, cues, voice, shot] = line;
  if (line.length > 3) assert.ok(BUDS.includes(cid), `${where}: speaker ${cid}`);
  for (const [k, cue] of Object.entries(cues ?? {})) {
    assert.ok(BUDS.includes(Number(k)), `${where}: cue for ${k}`);
    for (const ev of cue.ev ?? []) assert.ok(num(ev[0]) && EVENTS[ev[1]]?.(ev), `${where}: event ${JSON.stringify(ev)}`);
    if (cue.m !== undefined) assert.equal(typeof cue.m, "string", where);
    if (cue.e !== undefined) assert.equal(typeof cue.e, "string", where);
    for (const k of ["p", "n", "t", "b", "et"]) if (cue[k] !== undefined) assert.ok(num(cue[k]), `${where}: ${k}`);
    if (cue.s !== undefined) assert.equal(cue.s, 1, where);
    if (cue.bl) assert.ok(cue.bl.length === 2 && cue.bl.every(num), where);
    if (cue.tr) assert.ok(cue.tr.length === 3 && num(cue.tr[0]) && num(cue.tr[1]) && Array.isArray(cue.tr[2]), where);
  }
  if (voice != null) assert.ok(typeof voice === "string" || (Array.isArray(voice) && typeof voice[0] === "string"), `${where}: voice`);
  if (shot) {
    assert.ok(shot.c?.length === 7 && shot.c.every(num) && dof(shot.d), `${where}: shot`);
    for (const p of Object.values(shot.p ?? {})) assert.ok(p.length === 4 && p.every(num), `${where}: shot pose`);
    for (const ev of shot.ev ?? []) assert.ok(num(ev[0]) && SHOT_EVENTS[ev[1]]?.(ev), `${where}: shot event ${JSON.stringify(ev)}`);
  }
}

function checkTalk(t, parts, where) {
  assert.ok(Number.isInteger(t.p) && t.p >= 0 && t.p < parts.length, `${where}: part ${t.p} of ${parts.length}`);
  assert.ok(Number.isInteger(t.l), where);
  if (t.at !== undefined) assert.ok(PLACES.has(t.at), `${where}: at ${t.at}`);
  assert.ok(t.lines.length > 0, where);
  t.lines.forEach((l, i) => checkLine(l, `${where} line ${i}`));
}

test("every file reads as npcs.ts types it", () => {
  assert.deepEqual(files, ["npcs-1031.json", "npcs-1032.json", "npcs-1033.json", "npcs-1041.json", "npcs-1042.json", "npcs-1043.json",
    "npcs-1051.json", "npcs-1052.json", "npcs.json"]);
  for (const f of files) {
    const d = read(f);
    assert.equal(d.live, "fes-20251228", f);
    for (const n of d.npcs) {
      assert.equal(n.at.length, 3, f);
      n.talks.forEach((t, i) => checkTalk(t, d.parts, `${f} ${n.name} talk ${i}`));
      if (f === "npcs.json" || n.cid === d.as) assert.equal(n.meet, undefined, `${f} ${n.name}: no meet`);
      for (const [i, t] of (n.meet ?? []).entries()) {
        checkTalk(t, d.parts, `${f} ${n.name} meet ${i}`);
        assert.ok(t.at, `${f} ${n.name} meet ${i}: a meeting has its place`);
        // the pair's exchange: both of them speak, nobody else
        const who = new Set(t.lines.map((l) => l[3]));
        assert.deepEqual([...who].sort(), [d.as, n.cid].sort(), `${f} ${n.name} meet ${i}`);
      }
    }
  }
});

test("each per-player file has every other member's meetings", () => {
  for (const cid of BUDS) {
    const d = read(`npcs-${cid}.json`);
    assert.equal(d.as, cid);
    const others = d.npcs.filter((n) => n.cid !== cid);
    assert.equal(others.length, 7);
    for (const n of others) assert.ok(Array.isArray(n.meet), `npcs-${cid} ${n.name}`);
    // up to two at each place
    for (const n of others) {
      const per = {};
      for (const t of n.meet) per[t.at] = (per[t.at] ?? 0) + 1;
      assert.ok(Object.values(per).every((c) => c <= 2), `npcs-${cid} ${n.name}: ${JSON.stringify(per)}`);
    }
  }
});

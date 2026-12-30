// The campus walk's members data (public/data/campus, hasu-campus's make_campus_npcs.py --site) read as npcs.ts types it:
//   node --test src/campus/npcs.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const dir = new URL("../../public/data/campus/", import.meta.url);
const files = readdirSync(dir).filter((f) => /^npcs(-\d+)?\.json$/.test(f)).sort();
const read = (f) => JSON.parse(readFileSync(new URL(f, dir), "utf8"));
const PLACES = new Set(["gate", "front", "courtyard", "hall2", "gym", "cafeteria"]);
const EVENTS = new Set(["m", "e", "l", "bl", "tr"]);
const BUDS = [1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052];

function checkLine(line, where) {
  assert.ok(Array.isArray(line) && line.length >= 3 && line.length <= 7, `${where}: a line of 3-7`);
  assert.equal(typeof line[0], "string", where);
  const [, , , cid, cues, voice, shot] = line;
  if (line.length > 3) assert.ok(BUDS.includes(cid), `${where}: speaker ${cid}`);
  for (const [k, cue] of Object.entries(cues ?? {})) {
    assert.ok(BUDS.includes(Number(k)), `${where}: cue for ${k}`);
    for (const ev of cue.ev ?? []) assert.ok(EVENTS.has(ev[1]), `${where}: event ${ev[1]}`);
    if (cue.bl) assert.equal(cue.bl.length, 2, where);
    if (cue.tr) assert.ok(cue.tr.length === 3 && Array.isArray(cue.tr[2]), where);
  }
  if (voice != null) assert.ok(typeof voice === "string" || (Array.isArray(voice) && typeof voice[0] === "string"), `${where}: voice`);
  if (shot) assert.ok(shot.c?.length === 7 && (shot.d === 0 || shot.d.length === 3), `${where}: shot`);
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
  // the generator's run on 2026-12-30: Kaho and Sayaka meet at all six places, Sayaka and Ceras at none
  const kaho = read("npcs-1031.json");
  assert.deepEqual(new Set(kaho.npcs.find((n) => n.cid === 1032).meet.map((t) => t.at)), PLACES);
  assert.deepEqual(read("npcs-1032.json").npcs.find((n) => n.cid === 1052).meet, []);
});

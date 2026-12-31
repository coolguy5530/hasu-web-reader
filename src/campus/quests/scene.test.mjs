// M8 PR 4: a quest step's scene in place: its lines (sceneLines.ts, against hasu-campus's make_campus_npcs.py's own
// output in public/data/campus), its frame (sceneFrame.ts, against the reference's rooms manifest in the private backup
// where it's here) and where each line stands the cast (sceneStage.ts linePoses):
//   node --test src/campus/quests/scene.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { CHAPTER_1_QUESTS, buildQuestPart } from "./model.ts";
import { lineCues, lineShot, lineVoice, motionTimes, sceneTalk } from "./sceneLines.ts";
import { ROOM_SETS, sceneFrame } from "./sceneFrame.ts";
import { fitWidth, linePoses } from "./sceneStage.ts";

const data = (path) => JSON.parse(readFileSync(new URL(`../../../public/data/${path}`, import.meta.url), "utf8"));
const parts = new Map();
const scenario = (slug) => parts.get(slug) ?? (parts.set(slug, data(`scenarios/${slug}.json`)), parts.get(slug));
const MANIFEST = `${homedir()}/.cache/hasu-campus/site-mirror-backup/site/preview/transitions/scene/interiors/manifest.json`;
const manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : null;

test("each campus talk line the tool made is made the same from its scenario", () => {
  const files = readdirSync(new URL("../../../public/data/campus/", import.meta.url)).filter((f) => /^npcs-\d+\.json$/.test(f));
  assert.ok(files.length >= 8);
  let lines = 0;
  for (const f of files) {
    const d = data(`campus/${f}`);
    for (const n of d.npcs) for (const t of [...n.talks, ...(n.meet ?? [])]) {
      const sc = scenario(d.parts[t.p][0]);
      const at = sc.turns.findIndex((x) => x.lineNumber === t.l);
      const keep = new Set([n.cid, d.as]), times = motionTimes(sc.turns);
      t.lines.forEach((l, k) => {
        const turn = sc.turns[at + k];
        assert.equal(turn.textJp, l[0], `${f} ${t.l + k}`);
        // (the tool keeps the two's non-empty cues, a shot's poses and turns theirs)
        const cues = Object.fromEntries(Object.entries(lineCues(turn, keep, times)).filter(([, v]) => Object.keys(v).length));
        assert.deepEqual(cues, l[4] ?? {}, `${f} line ${t.l + k}: cues`);
        if (l.length > 5 && l[5] !== null) assert.deepEqual(lineVoice(turn), l[5], `${f} line ${t.l + k}: voice`);
        if (l[6]) assert.deepEqual(lineShot(turn, keep), l[6], `${f} line ${t.l + k}: shot`);
        lines++;
      });
    }
  }
  assert.ok(lines > 3000, `${lines} lines`);
});

/** Chapter 1's 3D steps, with their part's scenario. */
const steps = CHAPTER_1_QUESTS.parts.flatMap((p) => {
  const sc = scenario(p.slug);
  return buildQuestPart(sc).steps.filter((s) => s.mode === "3d").map((s) => ({ sc, s, slug: p.slug }));
});

test("a step's talk: a line for each of its turns, every one with its shot, the cast's cues only", () => {
  for (const { sc, s, slug } of steps) {
    const t = sceneTalk(sc.turns, s);
    assert.equal(t.lines.length, s.turnCount, `${slug} step ${s.index}`);
    assert.equal(t.l, s.startLine);
    for (const l of t.lines) {
      assert.ok(l[6]?.c?.length === 7);
      for (const k of Object.keys(l[4])) assert.ok(s.cast.includes(Number(k)));
    }
  }
});

test("the set steps have a frame, the 2D ones none; every frame a turn about y", () => {
  const framed = steps.filter(({ sc, s }) => sceneFrame(sc.turns[s.startTurn], s.propSet, s.placeId));
  assert.deepEqual(framed.map(({ s }) => s.propSet).sort(), ["ppadv101_clubroom", "ppadv111_bath", "ppadv131_lessonroom", "ppadv141_hall", "ppadv201_kahoroom", "ppadv201_kahoroom"]);
  for (const { sc, s } of steps) if (!s.propSet) assert.equal(sceneFrame(sc.turns[s.startTurn], s.propSet, s.placeId), null);
  // (a set the place isn't: none)
  const room = steps.find(({ s }) => s.propSet === "ppadv201_kahoroom");
  assert.equal(sceneFrame(room.sc.turns[room.s.startTurn], room.s.propSet, "lessonroom"), null);
});

test("in the reference's rooms, everyone each line shows stands inside the room, on its floor", { skip: !manifest && "no backup of the reference here" }, () => {
  for (const { sc, s, slug } of steps) {
    const room = ROOM_SETS[s.propSet ?? ""];
    if (!room) continue;
    const { min, max } = manifest.scenes.find((x) => x.id === room).bounds;
    const frame = sceneFrame(sc.turns[s.startTurn], s.propSet, s.placeId);
    let poses = 0;
    for (const l of sceneTalk(sc.turns, s).lines) {
      for (const [cid, p] of linePoses(l[6], frame)) {
        // (Unity's space to the room's glTF: x negated)
        const x = -p.at.x, z = p.at.z;
        assert.ok(x > min[0] && x < max[0] && z > min[2] && z < max[2], `${slug} step ${s.index}: ${cid} at ${x.toFixed(2)}, ${z.toFixed(2)} outside ${room}`);
        // (on the floor; the story puts some seated motions' roots up to 0.25 m under it, or a chair's height over it)
        assert.ok(p.at.y > -0.3 && p.at.y < 0.7, `${slug} step ${s.index}: ${cid} at height ${p.at.y.toFixed(2)}`);
        poses++;
      }
    }
    assert.ok(poses > 0, `${slug} step ${s.index}: someone shown`);
  }
});

test("on a page narrower than 16:9 the shot keeps its width; wider, as it is", () => {
  assert.equal(fitWidth(10, 16 / 9), 10);
  assert.equal(fitWidth(10, 21 / 9), 10);
  // (the horizontal half-angle the same as at 16:9)
  const aspect = 390 / 844, f = fitWidth(10, aspect);
  const h = (v, a) => Math.atan(Math.tan((v / 2) * Math.PI / 180) * a);
  assert.ok(Math.abs(h(f, aspect) - h(10, 16 / 9)) < 1e-9);
});

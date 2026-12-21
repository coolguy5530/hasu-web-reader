import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyKaraokeFixes, applyToLine, firstMoraTime, fixLineText, formatKfix, parseKfix } from "./karaokeFix.ts";

const { cases } = JSON.parse(readFileSync(new URL("../../scripts/karaoke_fixes_cases.json", import.meta.url), "utf8"));

for (const c of cases) {
  // scripts/karaoke_fixes.py applies the same fixes to karaoke.json: both must give these lines
  test(`applyToLine: ${c.name}`, () => assert.deepEqual(applyToLine(c.line, c.fix), c.expect));
}

const file = () => ({
  version: 1,
  source: {},
  songs: [{ songId: 1, titleJa: "", titleEn: "", start: 200, end: 230, lines: [cases[0].line, { ...cases[0].line, s: 209, e: 212, runs: [{ k: "空", m: [{ t: 209.4, d: 0.5, r: "so", y: "そ" }] }] }] }],
});

test("applyKaraokeFixes: by start and text, the rest of the file shared", () => {
  const f = file();
  const out = applyKaraokeFixes(f, [{ s: 207.21, text: fixLineText(cases[0].line), kind: "time", to: 207.31 }]);
  assert.equal(firstMoraTime(out.songs[0].lines[0]), 207.31);
  assert.equal(out.songs[0].lines[1], f.songs[0].lines[1]);
  assert.equal(f.songs[0].lines[0].s, 207.21, "the input isn't changed");
});

test("applyKaraokeFixes: a fix for text that isn't there does nothing", () => {
  const f = file();
  assert.equal(applyKaraokeFixes(f, [{ s: 207.21, text: "違う", kind: "singers", c: [] }]).songs[0], f.songs[0]);
});

test("applyKaraokeFixes: applying a timing fix again changes nothing", () => {
  const fix = { s: 207.21, kind: "time", to: 208.0 };
  const once = applyKaraokeFixes(file(), [fix]);
  const again = applyKaraokeFixes(once, [{ ...fix, s: once.songs[0].lines[0].s }]);
  assert.deepEqual(again.songs[0].lines, once.songs[0].lines);
});

test("applyKaraokeFixes: a line moved past the next stays in order", () => {
  const out = applyKaraokeFixes(file(), [{ s: 209, kind: "time", to: 206 }]);
  assert.deepEqual(out.songs[0].lines.map((l) => l.s), [205.6, 207.21]);
});

test("kfix: parse and format", () => {
  const fixes = [{ s: 207.21, kind: "time", to: 207.31 }, { s: 101, kind: "singers", c: [1031, 1032] }, { s: 50.5, kind: "singers", c: [] }];
  assert.equal(formatKfix(fixes), "207.21:t207.31,101:c1031.1032,50.5:c");
  assert.deepEqual(parseKfix(formatKfix(fixes)), fixes);
  assert.deepEqual(parseKfix("207.21:x1,abc,1:t"), []);
  assert.deepEqual(parseKfix(null), []);
});

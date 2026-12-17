import test from "node:test";
import assert from "node:assert/strict";
import { activeKaraokeState, karaokeLineText, moraProgress, runProgress } from "./karaoke.ts";

const SAMPLE_FILE = {
  version: 1,
  source: { aligner: "test", verified: true },
  songs: [
    {
      songId: 502,
      titleJa: "Dream Believers",
      titleEn: "Dream Believers",
      start: 100,
      end: 130,
      lines: [
        {
          s: 101.0,
          e: 103.5,
          c: [1031],
          runs: [
            {
              k: "夢",
              pre: "「",
              post: "」",
              rSpace: true,
              m: [
                { t: 101.4, d: 0.4, y: "ゆ", r: "yu" },
                { t: 101.8, d: 0.4, y: "め", r: "me" },
              ],
            },
            {
              k: "へ",
              m: [{ t: 102.2, d: 0.5, r: "e" }],
            },
          ],
        },
        {
          s: 104.0,
          e: 106.5,
          c: [1021, 1031, 1041],
          runs: [{ k: "行こう", m: [{ t: 104.4, d: 0.5, y: "い", r: "i" }, { t: 104.9, d: 0.6, y: "こう", r: "kou" }] }],
        },
        {
          // Far after an instrumental break (> 3.5 s gap)
          s: 115.0,
          e: 118.0,
          c: [],
          runs: [{ k: "信じて", m: [{ t: 115.4, d: 0.6, y: "しん", r: "shin" }, { t: 116.0, d: 0.6, y: "じて", r: "jite" }] }],
        },
        {
          // Overlapping harmony on line 0
          s: 101.5,
          e: 103.0,
          c: [1032],
          role: 1,
          runs: [{ k: "Yeah!", m: [{ t: 101.7, d: 0.8, r: "Yeah!" }] }],
        },
      ],
    },
  ],
};

test("moraProgress and runProgress interpolate cleanly", () => {
  assert.equal(moraProgress(101.0, 101.4, 0.4), 0);
  assert.ok(Math.abs(moraProgress(101.6, 101.4, 0.4) - 0.5) < 1e-6);
  assert.equal(moraProgress(102.0, 101.4, 0.4), 1);

  const run = SAMPLE_FILE.songs[0].lines[0].runs[0];
  assert.equal(runProgress(101.4, run), 0);
  assert.ok(Math.abs(runProgress(101.6, run) - 0.25) < 1e-6);
  assert.ok(Math.abs(runProgress(101.8, run) - 0.5) < 1e-6);
  assert.ok(Math.abs(runProgress(102.0, run) - 0.75) < 1e-6);
  assert.equal(runProgress(102.5, run), 1);
});

test("karaokeLineText formats kana and romaji modes", () => {
  const line = SAMPLE_FILE.songs[0].lines[0];
  assert.equal(karaokeLineText(line, "kana"), "「夢」へ");
  assert.equal(karaokeLineText(line, "romaji"), '"yume" e');

  // Full-width Japanese punctuation maps to English punctuation with spacing in Romaji mode
  const punctLine = {
    s: 0,
    e: 2,
    c: [],
    runs: [
      { k: "寂しい", post: "。", m: [{ t: 0, d: 0.5, r: "sabishii" }] },
      { k: "あと", post: "、", m: [{ t: 0.5, d: 0.5, r: "ato" }] },
      { k: "もっと", post: "…！", m: [{ t: 1.0, d: 0.5, r: "motto" }] },
    ],
  };
  assert.equal(karaokeLineText(punctLine, "kana"), "寂しい。あと、もっと…！");
  assert.equal(karaokeLineText(punctLine, "romaji"), "sabishii. ato, motto...!");
});

test("activeKaraokeState alternates 2 rows, shows harmony, and hides preview before instrumental", () => {
  // Off mode returns empty
  const off = activeKaraokeState(SAMPLE_FILE, 102.0, "off");
  assert.equal(off.top, null);
  assert.equal(off.bottom, null);

  // During line 0 + overlapping harmony (102.0): line 0 in top, harmony in bottom
  const withHarmony = activeKaraokeState(SAMPLE_FILE, 102.0, "kana");
  assert.equal(withHarmony.top?.kind, "active");
  assert.equal(withHarmony.top?.line, SAMPLE_FILE.songs[0].lines[0]);
  assert.equal(withHarmony.bottom?.kind, "harmony");
  assert.equal(withHarmony.bottom?.line, SAMPLE_FILE.songs[0].lines[3]);

  // After harmony ends (103.2): line 0 stays in top, line 1 previews softly in bottom
  const withPreview = activeKaraokeState(SAMPLE_FILE, 103.2, "kana");
  assert.equal(withPreview.top?.kind, "active");
  assert.equal(withPreview.bottom?.kind, "preview");
  assert.equal(withPreview.bottom?.line, SAMPLE_FILE.songs[0].lines[1]);

  // During line 1 (105.0): line 1 is active in bottom (no jump!), top stays empty because line 2 is 8.5s away
  const beforeBreak = activeKaraokeState(SAMPLE_FILE, 105.0, "kana");
  assert.equal(beforeBreak.bottom?.kind, "active");
  assert.equal(beforeBreak.bottom?.line, SAMPLE_FILE.songs[0].lines[1]);
  assert.equal(beforeBreak.top, null);

  // Just before line 2 resumes (114.2, 0.8s before start): gentle anticipation preview in top (index 2 % 2 === 0)
  const anticipation = activeKaraokeState(SAMPLE_FILE, 114.2, "kana");
  assert.equal(anticipation.top?.kind, "preview");
  assert.equal(anticipation.top?.line, SAMPLE_FILE.songs[0].lines[2]);
  assert.equal(anticipation.bottom, null);
});

test("activeKaraokeState keeps an ending line wiping while the next line's lead-in overlaps it", () => {
  const line = (s, e) => ({ s, e, c: [], runs: [{ k: "あ", m: [{ t: s + 0.4, d: e - s - 0.8, r: "a" }] }] });
  const a = line(10, 12.3);
  const b = line(12.0, 14);
  const file = { version: 1, source: {}, songs: [{ titleJa: "", titleEn: "", start: 0, end: 20, lines: [a, b] }] };
  const st = activeKaraokeState(file, 12.1, "kana");
  assert.equal(st.top?.line, a);
  assert.equal(st.top?.kind, "active");
  assert.equal(st.bottom?.line, b);
  assert.equal(st.bottom?.kind, "active");
});

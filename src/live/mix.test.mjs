import test from "node:test";
import assert from "node:assert/strict";
import { activeMix, mixText, resolveSongMix, tokenCount } from "./mix.ts";
import { MIX_DATA, MIX_SOURCES } from "./mixData.ts";

/** A sung line: each character one syllable, spread over [t0, t1]; `s`/`e` padded and running on, as the aligner's. */
function line(text, t0, t1, extra = {}) {
  const chars = [...text];
  const d = (t1 - t0) / chars.length;
  return {
    s: t0 - 0.4,
    e: t1 + 2,
    c: [],
    runs: chars.map((k, i) => ({ k, m: [{ t: t0 + i * d, d, r: k }] })),
    ...extra,
  };
}

const r = (ja, romaji) => ({ ja, romaji });

const DATA = {
  defs: {
    std: { nameJa: "スタンダードMIX", nameEn: "Standard MIX", leadIn: r("うりゃおい しゃー", "uryaoi shaa"), rows: [r("タ イ ガ ー", "ta i ga a")] },
    sq: { nameJa: "広場", nameEn: "Square", rows: [r("ミョ ホン", "myo hon")] },
    wao: { nameJa: "ワオ", nameEn: "Wao", rows: [r("ワオ", "wao")] },
  },
  songs: {
    1: {
      titleJa: "テスト",
      state: "placements",
      placements: [
        { section: "0in", anchor: { intro: true }, mix: "sq", layer: "mix", tier: "established", sources: ["x"] },
        { section: "1in", anchor: { intro: true }, mix: "std", layer: "mix", tier: "established", sources: ["x"] },
        { section: "2in", anchor: { gapAfter: "あいう", nth: 2 }, dur: 1, mix: "wao", layer: "call", tier: "established", sources: ["x"] },
        { section: "2in", anchor: { gapAfter: "あいう", nth: 2 }, mix: "std", layer: "mix", tier: "established", sources: ["x"] },
        { section: "サビ", anchor: { word: "かき" }, rows: [r("かき！", "kaki!")], layer: "call", tier: "mainstream", sources: ["x"] },
        { section: "end", slot: "end", anchor: { outro: true }, rows: [r("ラ ラ", "la la")], layer: "call", tier: "mainstream", sources: ["x"] },
        { section: "end", slot: "end", anchor: { outro: true }, rows: [r("ジョーク", "joke")], layer: "mix", tier: "hardcore", sources: ["x"] },
        { section: "late", anchor: { gapAfter: "ないよ" }, mix: "wao", layer: "call", tier: "established", sources: ["x"] },
      ],
    },
    2: { titleJa: "静か", state: "no-call" },
    3: { titleJa: "版", state: "placements", version: "NEW", placements: [{ section: "1in", anchor: { intro: true }, mix: "wao", layer: "call", tier: "established", sources: ["x"] }] },
  },
};

const SONG = {
  songId: 1,
  titleJa: "テスト",
  titleEn: "Test",
  start: 100,
  end: 160,
  lines: [
    line("あいうえ", 112, 116),
    line("かきくけ", 116.5, 120),
    line("あいうお", 121, 124),
    line("はもり", 121, 123, { role: 1 }),
    line("さしかき", 130, 134),
    line("たちつて", 134, 138),
  ],
};
const FILE = { version: 1, source: {}, songs: [SONG, { songId: 2, titleJa: "静か", titleEn: "", start: 200, end: 260, lines: [line("しずか", 205, 210)] }] };

test("gaps come from the sung syllables, not the lines' padded windows", () => {
  const res = resolveSongMix(DATA, SONG, { mix: true });
  const wao = res.find((m) => m.placement.section === "2in" && m.nameJa === "ワオ");
  // the gap after the 2nd あいう line: its last syllable ends at 124, the next lead line (not the harmony) starts at 130
  assert.ok(Math.abs(wao.start - 124.15) < 1e-6);
  assert.ok(Math.abs(wao.end - 125.15) < 1e-6);
});

test("placements sharing a gap play in order: fixed seconds first, the rest by tokens, later lead-ins inline", () => {
  const res = resolveSongMix(DATA, SONG, { mix: true });
  const sq = res.find((m) => m.placement.section === "0in");
  const std = res.find((m) => m.placement.section === "1in");
  // intro [100, 112] less margins, shared 2 : 4+2 (the second placement says its lead-in inside the gap)
  assert.ok(Math.abs(sq.start - 100.15) < 1e-6);
  assert.ok(Math.abs(sq.end - std.start) < 1e-6);
  assert.ok(Math.abs((std.end - std.start) / (sq.end - sq.start) - 3) < 1e-6);
  assert.equal(std.rows[0].row.ja, "うりゃおい しゃー");
  assert.equal(std.leadIn, undefined);
  // the 2in chant follows the 1 s wao and has its lead-in inline too
  const std2 = res.find((m) => m.placement.section === "2in" && m.nameJa === "スタンダードMIX");
  assert.ok(Math.abs(std2.start - 125.15) < 1e-6);
  assert.ok(Math.abs(std2.end - 129.85) < 1e-6);
});

test("a word anchor lands on every sung occurrence", () => {
  const kaki = resolveSongMix(DATA, SONG, { mix: true }).filter((m) => m.placement.section === "サビ");
  assert.equal(kaki.length, 2);
  assert.ok(Math.abs(kaki[0].start - 116.5) < 1e-6);
  // short calls get at least 0.9 s
  assert.ok(kaki[0].end - kaki[0].start >= 0.9 - 1e-9);
  assert.ok(Math.abs(kaki[1].start - 132) < 1e-6);
});

test("slots pick the highest tier allowed; hardcore only when asked for", () => {
  const plain = resolveSongMix(DATA, SONG, { mix: true }).filter((m) => m.placement.slot === "end");
  assert.deepEqual(plain.map((m) => m.rows[0].row.ja), ["ラ ラ"]);
  const all = resolveSongMix(DATA, SONG, { mix: true, hardcore: true }).filter((m) => m.placement.slot === "end");
  assert.deepEqual(all.map((m) => m.rows[0].row.ja), ["ジョーク"]);
});

test("a cue the performance doesn't have (a shortened song) is reported, not drawn", () => {
  const misses = [];
  const res = resolveSongMix(DATA, SONG, { mix: true }, misses);
  assert.deepEqual(misses.map((p) => p.section), ["late"]);
  assert.ok(!res.some((m) => m.placement.section === "late"));
});

test("version-limited songs skip other versions", () => {
  const old = { ...SONG, songId: 3, titleJa: "版" };
  assert.equal(resolveSongMix(DATA, old, { mix: true }).length, 0);
  assert.equal(resolveSongMix(DATA, { ...old, titleJa: "版（NEW）" }, false).length, 1);
});

test("activeMix: chant rows wipe in turn, a lead-in before a lone chant, notes for quiet songs", () => {
  assert.equal(activeMix(DATA, FILE, 105, "off"), null);
  const sq = activeMix(DATA, FILE, 101, "mix");
  assert.equal(sq.kind, "chant");
  assert.equal(sq.nameJa, "広場");
  const later = activeMix(DATA, FILE, 111, "mix");
  assert.equal(later.row.ja, "タ イ ガ ー");
  // coming up: the next MIX is previewed (calls aren't), then the call plays
  const before = activeMix(DATA, FILE, 123.5, "mix");
  assert.equal(before.kind, "preview");
  assert.equal(before.nameJa, "スタンダードMIX");
  assert.equal(activeMix(DATA, FILE, 124.5, "mix").nameJa, "ワオ");
  const quiet = activeMix(DATA, FILE, 202, "mix");
  assert.equal(quiet.kind, "note");
  assert.equal(mixText(quiet, "romaji"), "Just listen: No calls");
  assert.equal(activeMix(DATA, FILE, 230, "mix"), null);
});

test("a chant alone in its window says its lead-in in the seconds before, and is previewed before that", () => {
  const data = {
    defs: DATA.defs,
    songs: { 1: { ...DATA.songs[1], placements: [{ section: "2in", anchor: { gapAfter: "あいう", nth: 2 }, mix: "std", layer: "mix", tier: "established", sources: ["x"] }] } },
  };
  const [m] = resolveSongMix(data, SONG, { mix: true });
  assert.ok(Math.abs(m.leadIn.end - m.start) < 1e-9);
  assert.ok(Math.abs(m.leadIn.start - (m.start - 3.2)) < 1e-9);
  const lead = activeMix(data, FILE, m.start - 1, "mix");
  assert.equal(lead.kind, "leadIn");
  assert.equal(lead.row.ja, "うりゃおい しゃー");
  const preview = activeMix(data, FILE, m.start - 5, "mix");
  assert.equal(preview.kind, "preview");
  assert.equal(preview.nameEn, "Standard MIX");
});

test("mixData: rows pair kana and romaji token for token, slugs and sources exist", () => {
  for (const [slug, def] of Object.entries(MIX_DATA.defs)) {
    for (const row of [def.leadIn, ...def.rows].filter(Boolean)) {
      assert.equal(tokenCount(row), row.romaji.trim().split(/\s+/).length, `${slug}: ${row.ja}`);
    }
  }
  for (const sm of Object.values(MIX_DATA.songs)) {
    assert.ok(["placements", "no-call", "ura-only", "unknown"].includes(sm.state), sm.titleJa);
    for (const p of sm.placements ?? []) {
      assert.ok(p.mix ? MIX_DATA.defs[p.mix] : p.rows?.length, `${sm.titleJa} ${p.section}: no chant`);
      assert.ok(p.sources.length && p.sources.every((s) => MIX_SOURCES[s]), `${sm.titleJa} ${p.section}: sources`);
      for (const row of [p.leadIn, ...(p.rows ?? [])].filter(Boolean)) {
        assert.equal(tokenCount(row), row.romaji.trim().split(/\s+/).length, `${sm.titleJa} ${p.section}: ${row.ja}`);
      }
    }
  }
});

test("an outro with `after` skips a performance cut short before that line", () => {
  const data = {
    defs: DATA.defs,
    songs: { 1: { titleJa: "テスト", state: "placements", placements: [{ section: "end", anchor: { outro: true, after: "たちつ" }, rows: [r("ラ", "la")], layer: "call", tier: "mainstream", sources: ["x"] }] } },
  };
  assert.equal(resolveSongMix(data, SONG, { mix: true }).length, 1);
  const cut = { ...SONG, lines: SONG.lines.slice(0, 3) };
  assert.equal(resolveSongMix(data, cut, { mix: true }).length, 0);
});

test("with no room before it, a chant says its lead-in inside its window", () => {
  const data = {
    defs: DATA.defs,
    songs: {
      1: {
        titleJa: "テスト",
        state: "placements",
        placements: [
          { section: "a", anchor: { at: { line: "あいうお", edge: "end" } }, dur: 5.5, mix: "wao", layer: "call", tier: "established", sources: ["x"] },
          { section: "b", anchor: { gapAfter: "あいうお" }, mix: "std", layer: "mix", tier: "established", sources: ["x"] },
        ],
      },
    },
  };
  const m = resolveSongMix(data, SONG, { mix: true }).find((x) => x.placement.section === "b");
  assert.equal(m.leadIn, undefined);
  assert.equal(m.rows[0].row.ja, "うりゃおい しゃー");
});

test("a short call stops where the next placement starts", () => {
  const data = {
    defs: DATA.defs,
    songs: {
      1: {
        titleJa: "テスト",
        state: "placements",
        placements: [
          { section: "a", anchor: { at: { line: "あいうお", edge: "end" } }, dur: 7, mix: "wao", layer: "call", tier: "established", sources: ["x"] },
          { section: "b", anchor: { word: "さし" }, rows: [r("さし", "sashi")], layer: "call", tier: "mainstream", sources: ["x"] },
        ],
      },
    },
  };
  const [a, b] = resolveSongMix(data, SONG, { mix: true });
  assert.ok(Math.abs(a.end - b.start) < 1e-9);
});

test("a song's offset moves the calls with its lyrics", () => {
  // karaoke.ts evaluates morae at t - offset: with offset -2, the かき sung at 132 shows at 130
  const file = { version: 1, source: {}, songs: [{ ...SONG, offset: -2 }] };
  const d = activeMix(DATA, file, 130.3, "mix");
  assert.equal(d.row.ja, "かき！");
  assert.ok(Math.abs(d.start - 130) < 1e-9);
});

test("Calls leaves out the MIX layer (chants, their lead-ins and previews); Calls + MIX has both", () => {
  const calls = resolveSongMix(DATA, SONG, { mix: false });
  assert.ok(calls.length > 0 && calls.every((m) => m.placement.layer === "call"));
  assert.equal(activeMix(DATA, FILE, 101, "calls"), null);
  assert.equal(activeMix(DATA, FILE, 117, "calls").row.ja, "かき！");
});

test("with the song's bpm, a counted MIX ends on the verse: a beat's rest, words on beats 2 and 4, the last one held", () => {
  const rb = (ja, romaji, beats) => ({ ja, romaji, beats });
  const data = {
    defs: {
      std: {
        nameJa: "スタンダードMIX",
        nameEn: "Standard MIX",
        leadIn: rb("うりゃおい×4 👏👏👏👏 しゃー行くぞ", "uryaoi×4 👏👏👏👏 shaa-ikuzo", [8, 4, 4]),
        rows: [{ ...rb("タ イ ガ ー", "ta i ga a", [2, 2, 2, 2]), rest: 1 }, rb("ダ バ ジャジャ", "da ba jaja", [2, 2, [1, 2]])],
      },
    },
    songs: { 1: { titleJa: "テスト", state: "placements", bpm: 120, placements: [{ section: "2in", anchor: { gapAfter: "あいう", nth: 2 }, mix: "std", layer: "mix", tier: "established", sources: ["x"] }] } },
  };
  const [m] = resolveSongMix(data, SONG, { mix: true });
  // 120 bpm: 0.5 s a beat. The next line starts at 130 (on the grid from the song's start at 100), so the chant's 16
  // beats are [122, 130]: a beat's rest, タ on 122.5 (beat 2), ... ジャ on 128.5 (the last bar's 2nd beat), its second
  // half held from 129 to 130. The lead-in takes the 16 beats before, over the singing.
  assert.ok(Math.abs(m.end - 130) < 1e-9);
  assert.ok(Math.abs(m.start - 122) < 1e-9);
  const round = (path) => path.map(([t, p]) => [+t.toFixed(3), +p.toFixed(3)]);
  assert.deepEqual(round(m.rows[0].path), [[122.5, 0], [123.5, 1], [124.5, 2], [125.5, 3], [126.5, 4]]);
  assert.deepEqual(round(m.rows[1].path), [[126.5, 0], [127.5, 1], [128.5, 2], [129, 2.5], [130, 3]]);
  assert.deepEqual(round(m.leadIn.path), [[114, 0], [118, 1], [120, 2], [122, 3]]);
  const lead = activeMix(data, FILE, 120.5, "mix");
  assert.equal(lead.kind, "leadIn");
  assert.deepEqual(round(lead.path), [[114, 0], [118, 1], [120, 2], [122, 3]]);
  // during the rest beat the first row is up, nothing filled yet
  const rest = activeMix(data, FILE, 122.2, "mix");
  assert.equal(rest.kind, "chant");
  assert.equal(rest.row.ja, "タ イ ガ ー");
  assert.ok(rest.path[0][0] > 122.2);
});

test("after the last line a counted chant goes forward: lead-in from the next beat, then the chant", () => {
  const rb = (ja, romaji, beats) => ({ ja, romaji, beats });
  const data = {
    defs: { z: { nameJa: "ゼンキョウ", nameEn: "Zenkyou", leadIn: rb("う 👏 しゃ", "u 👏 sha", [8, 4, 4]), rows: [rb("チャ ペ", "cha pe", [8, 8])] } },
    songs: { 1: { titleJa: "テスト", state: "placements", bpm: 120, placements: [{ section: "end", anchor: { outro: true }, mix: "z", layer: "mix", tier: "established", sources: ["x"] }] } },
  };
  const [m] = resolveSongMix(data, SONG, { mix: true });
  // the last line ends at 138, on a beat of the grid from the song's start (100, 0.5 s a beat): lead-in [138, 146],
  // chant [146, 154]
  assert.ok(Math.abs(m.leadIn.start - 138) < 1e-9);
  assert.ok(Math.abs(m.start - 146) < 1e-9);
  assert.ok(Math.abs(m.end - 154) < 1e-9);
});

test("a counted chant over sung lines ends at its window's end; in-word rests and multi-part words follow their beats", () => {
  const rb = (ja, romaji, beats, rest) => ({ ja, romaji, beats, ...(rest ? { rest } : {}) });
  const data = {
    defs: {
      chaos: {
        nameJa: "混沌MIX",
        nameEn: "World Chaos MIX",
        rows: [rb("諸 木 時 神", "a b c d", [[1, -1], [1, -1], [1, -1], 1], 1), rb("金剛山 翔襲叉", "k s", [[1, 1, 1], [1, 1, 2]], 1)],
      },
    },
    songs: { 1: { titleJa: "テスト", state: "placements", bpm: 120, placements: [{ section: "落ちサビ", anchor: { from: { line: "さしかき" }, to: { line: "たちつて" } }, mix: "chaos", layer: "mix", tier: "established", sources: ["x"] }] } },
  };
  const [m] = resolveSongMix(data, SONG, { mix: true });
  // window [130, 134], so 16 beats back from 134 (on the grid): [126, 134]
  assert.ok(Math.abs(m.start - 126) < 1e-9 && Math.abs(m.end - 134) < 1e-9);
  const round = (path) => path.map(([t, p]) => [+t.toFixed(3), +p.toFixed(3)]);
  // 諸 on beat 2 (126.5) for a beat, a beat's rest, 木 on beat 4 ...
  assert.deepEqual(round(m.rows[0].path), [[126.5, 0], [127, 1], [127.5, 1], [128, 2], [128.5, 2], [129, 3], [129.5, 3], [130, 4]]);
  // 金剛山 from the next bar's 2nd beat, a beat a syllable (thirds of the word), 翔襲叉 しゃ held two beats
  assert.deepEqual(round(m.rows[1].path), [[130.5, 0], [131, 0.333], [131.5, 0.667], [132, 1], [132.5, 1.333], [133, 1.667], [134, 2]]);
});

test("the real counted chants last whole bars (a typo in their beats would shift the chant and its lead-in)", () => {
  const len = (row) => (row.rest ?? 0) + row.beats.flat().reduce((n, p) => n + Math.abs(p), 0);
  const counted = (rows) => rows.every((r) => r.beats?.length === tokenCount(r));
  const lengths = {};
  for (const [slug, def] of Object.entries(MIX_DATA.defs)) {
    if (!counted(def.rows)) continue;
    lengths[slug] = +def.rows.reduce((n, r) => n + len(r), 0).toFixed(6);
    if (def.leadIn) assert.equal(+len(def.leadIn).toFixed(6), 16, `${slug}'s lead-in`);
  }
  assert.deepEqual(lengths, {
    standard: 16,
    "standard-fw": 20,
    japanese: 16,
    "ainu-zenkyou": 16,
    "world-chaos": 40,
    "world-chaos-short": 32,
    "kahen-3ren": 64,
  });
});

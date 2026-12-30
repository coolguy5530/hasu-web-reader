// A Live Grand Prix scored as the client of its time scored (rules.ts; docs/grand-prix.md, "Scoring by client version"):
//   node --experimental-strip-types --test src/stage/engine/rules.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Live } from "./live.ts";
import { RULES, rulesAt } from "./rules.ts";
import { DR, buildSet, canPlace, canPlay, notOutYet, sideSlots } from "../library.ts";
import { seededRng } from "../replay.ts";

const D = "../../../public/data/idol-stage/";
const json = (p) => JSON.parse(readFileSync(new URL(D + p, import.meta.url)));
const lib = { cards: json("cards.json"), songs: json("songs.json"), sections: json("sections.json") };
const gpData = json("grandprix.json");
const gps = gpData.grandPrix;
// their sections and live stages are their file's own, put with the library's as the page does (load.ts loadGrandPrix)
const at = lib.sections.sections.length;
lib.sections.sections.push(...gpData.sections);
Object.assign(lib.sections.lives, gpData.lives);
for (const g of gps) for (const s of g.series) for (const st of s.stages) st.sections = st.sections.map((i) => i + at);
const chart = (id) => json(`chart/${id}.json`);

test("each personal Grand Prix has the client out at its start", () => {
  const by = Object.fromEntries(gps.map((g) => [g.id, rulesAt(g.times[0])]));
  for (const g of gps) {
    const want = g.id <= 804110 ? "2.4.30" : g.id <= 805104 ? "2.4.40" : g.id <= 805106 ? "4.3.0" : g.id <= 805111 ? "4.7.0" : g.id <= 805112 ? "4.11.1" : "4.12.0";
    assert.equal(by[g.id], want, `${g.id} from ${g.times[0]}`);
  }
});

/** the deck's strongest cards by their stats, one of a series, no DR (the Grand Prix takes none) */
function strongest(term) {
  const taken = new Set();
  const stats = (c) => c.smile + c.pure + c.cool;
  const pick = (chara, side) => {
    const c = lib.cards.cards.filter((x) => x.rarity !== DR && !taken.has(x.series) && canPlace(lib, x, term, chara, side)).sort((a, b) => stats(b) - stats(a))[0];
    if (!c) return 0;
    taken.add(c.series);
    return c.id;
  };
  const slots = lib.cards.places[term].map(([, chara]) => [chara, chara > 8999 ? 0 : pick(chara, false), 0, 0]);
  for (const s of slots) for (let i = 0; i < sideSlots(term, s[0]); i++) s[2 + i] = pick(s[0], true);
  return { term, ace: 0, slots };
}
/** a Grand Prix's last stage of its first series, on auto, with what each collection added and the most hearts and level seen */
function run(gpId, rules, love = 0) {
  const g = gps.find((x) => x.id === gpId);
  const stage = g.series[0].stages.at(-1);
  const song = lib.songs.find((s) => canPlay(stage, s, g.times[0]));
  const set = { ...buildSet(lib, song, stage, chart(song.id), strongest(song.term), undefined, 0, g.times[0]), rules };
  const live = new Live(set, { love, fanLevels: {} }, seededRng(11));
  const got = [];
  let hearts = 0;
  let level = 0;
  live.on.love.subscribe((e) => got.push(e));
  live.start();
  for (let i = 1; live.state === "playing"; i++) {
    live.tick(i / 30);
    hearts = Math.max(hearts, live.hearts.count);
    level = Math.max(level, live.voltage.level);
  }
  return { live, got, hearts, level };
}

test("2.4.30: every collection stops at 2^31 - 1, at most 999 hearts, voltage levels 1 to 10", () => {
  // a LOVE bonus of ×1001 to reach the cap
  const { live, got, hearts, level } = run(803107, "2.4.30", 10000000);
  assert.ok(got.length > 0);
  assert.ok(got.every((e) => e.amount <= 2147483647n), "a collection over 2^31 - 1");
  assert.ok(got.some((e) => e.amount === 2147483647n), "this deck should reach the cap");
  assert.ok(hearts <= 999 && level <= 10, `${hearts} hearts, level ${level}`);
  assert.equal(live.voltageSetting(), undefined);
});

test("2.4.40: a normal collection's cap is the hearts' alone; the ones worth a fifth stop at 2^31 - 1", () => {
  const { got, hearts, level } = run(804112, "2.4.40");
  const caps = lib.cards.scoreCaps;
  for (const e of got) {
    if (e.lapsed) assert.ok(e.amount <= 2147483647n);
    else {
      const r = caps.find((x) => x[0] <= e.hearts && e.hearts <= x[1]);
      const cap = BigInt(Math.ceil(Number(BigInt(r[2] + r[3] * (e.hearts - r[0])) * 2147483647n) / 10000));
      assert.ok(e.amount <= cap, `${e.amount} for ${e.hearts} hearts over ${cap}`);
    }
  }
  assert.ok(hearts <= 9999 && level <= 10, `${hearts} hearts, level ${level}`);
});

test("before 4.3.0 the voltage level doesn't hold the heart rank down: level 2 with 100 hearts on stage is GREAT, not GOOD", () => {
  // the run's 26th collection: 8 hearts running out at 27.6 s, at level 2 with the stage full (100)
  const at = (rules) => run(803107, rules).got[25];
  assert.ok(at("2.4.30") && at("2.4.30").hearts === 8 && at("2.4.30").lapsed, "the collection this checks");
  assert.equal(at("2.4.30").rank, 2);
  assert.equal(at(undefined).rank, 1);
});

test("a set with no rules is 5.1.0's, which 4.11.1's scoring already was", () => {
  const latest = run(805112, undefined).live.score.total;
  assert.equal(run(805112, "4.11.1").live.score.total, latest);
  assert.ok(Object.values(RULES).every((r) => r.heartLimitMax <= 10000000));
});

test("a Grand Prix takes only the cards the game had: out on a banner by its start, with no effect its client lacked (#686)", () => {
  const g = gps.find((x) => x.id === 803107);
  const one = (c) => notOutYet(lib, { term: 0, ace: 0, slots: [[0, c.id]] }, 0, g.times[0]).length > 0;
  const later = lib.cards.cards.find((c) => c.rarity !== DR && c.since && c.since > g.times[0]);
  const earlier = lib.cards.cards.find((c) => c.rarity !== DR && c.since && c.since < "2023-07-01");
  assert.ok(one(later), `${later.name} came out ${later.since}`);
  assert.ok(!one(earlier), `${earlier.name} came out ${earlier.since}`);
  // a card no banner dates (an event's, say) is out only by its effects: some that 2.4.30 lacked, all of them in 2026's last
  const undated = lib.cards.cards.filter((c) => !c.since && c.rarity !== DR);
  const byEffect = undated.find((c) => one(c));
  assert.ok(byEffect, "an undated card with an effect 2.4.30 lacked");
  assert.equal(notOutYet(lib, { term: 0, ace: 0, slots: [[0, byEffect.id]] }, 0, "2026-05-02 03:00:00").length, 0);
  assert.ok(undated.some((c) => !one(c)), "undated cards with old effects stay in");
  // the lent card too
  assert.equal(notOutYet(lib, { term: 0, ace: 0, slots: [] }, later.id, g.times[0])[0]?.id, later.id);
});

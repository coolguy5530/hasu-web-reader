// Every card, song and stage of the game through the engine: that they load and play to the end without a rule missing.
//   node --experimental-strip-types --test src/stage/engine/library.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CardModel } from "./cards.ts";
import { Live } from "./live.ts";
import { buildSet, canPlace, canPlay, deckProblem, sideSlots } from "../library.ts";
import { seededRng } from "../replay.ts";

const D = "../../../public/data/idol-stage/";
const json = (p) => JSON.parse(readFileSync(new URL(D + p, import.meta.url)));
const lib = { cards: json("cards.json"), songs: json("songs.json"), sections: json("sections.json") };
const MODES = ["standard", "learning", "dream", "daily", "grade", "challenge"].map((m) => [m, json(`stages/${m}.json`).groups]);
const chart = (id) => json(`chart/${id}.json`);

/** a repeatable stand-in for UnityEngine.Random.Range: the runs' own (mulberry32) */
const rng = seededRng;

/** a deck of cards not used yet, where there are any, by the game's own slot rules */
function deckOf(term, left, random) {
  const taken = new Set();
  const pick = (chara, side) => {
    const fit = lib.cards.cards.filter((c) => !taken.has(c.series) && canPlace(lib, c, term, chara, side));
    const fresh = fit.filter((c) => left.has(c.id));
    const from = fresh.length ? fresh : fit;
    const c = from[random(from.length)];
    if (!c) return 0;
    taken.add(c.series);
    left.delete(c.id);
    return c.id;
  };
  const places = lib.cards.places[term];
  const slots = places.map(([, chara]) => [chara, chara > 8999 ? 0 : pick(chara, false), 0, 0]);
  for (const s of slots) for (let i = 0; i < sideSlots(term, s[0]); i++) s[2 + i] = pick(s[0], true);
  return { term, ace: 0, slots };
}
function play(set, seed, act) {
  const live = new Live(set, { love: 0, fanLevels: {} }, rng(seed));
  const ran = new Set();
  live.on.beforeUseSkill.subscribe((s) => s.effects.forEach((e) => ran.add(e.action)));
  live.start();
  for (let i = 1; live.state === "playing"; i++) {
    live.tick(i / 30);
    if (i % 90 === 0) act?.(live);
  }
  return { live, ran };
}
/** the special appeals too, and the deck's switch when it has been split */
const push = (live) => {
  for (const a of live.appeals) live.specialAppeal(a);
  if (live.hand.canSwitch) live.hand.switchDeck();
};

test("every song plays to its end, and between them every card is in a deck", () => {
  const random = rng(7);
  const left = new Set(lib.cards.cards.map((c) => c.id));
  const terms = new Set(lib.songs.map((s) => s.term));
  assert.deepEqual([...terms].filter((t) => !lib.cards.places[t]), []);
  const groups = MODES.find(([m]) => m === "learning")[1];
  for (const [i, song] of lib.songs.entries()) {
    const g = groups.find((x) => x.song === song.id);
    const stage = g.stages[g.stages.length - 1];
    const deck = deckOf(song.term, left, random);
    assert.equal(deckProblem(lib, deck), null);
    const { live } = play(buildSet(lib, song, stage, chart(song.id), deck, g), i, push);
    assert.equal(live.state, "finished", song.title);
    assert.ok(live.score.total > 0n, song.title);
    for (const v of [live.voltage.points, live.mental.value, live.ap.point, live.mood, Number(live.score.total)])
      assert.ok(Number.isFinite(v), `${song.title}: ${v}`);
    assert.ok(live.hand.cards.length >= 1 && live.hand.cards.length <= 9, `${song.title}: ${live.hand.cards.length} in hand`);
    assert.ok(live.deck.all.length <= 100);
  }
  assert.deepEqual([...left], []);
});

test("every stage of every mode loads with a song it allows", () => {
  const random = rng(3);
  let n = 0;
  for (const [mode, groups] of MODES)
    for (const g of groups)
      for (const s of g.stages) {
        const song = lib.songs.find((m) => canPlay(s, m));
        assert.ok(song, `${mode} ${s.id}: no song`);
        const set = buildSet(lib, song, s, [], deckOf(song.term, new Set(), random), g);
        new Live(set, { love: 0 }, random);
        n++;
      }
  assert.equal(n, 3289);
});

test("a Live Grand Prix offers only the songs out by its start where it names none, and every stage keeps one", () => {
  let fewer = 0;
  for (const gp of json("grandprix.json").grandPrix)
    for (const series of gp.series)
      for (const s of series.stages) {
        const from = gp.times[0];
        const songs = lib.songs.filter((m) => canPlay(s, m, from));
        assert.ok(songs.length, `${gp.id} ${s.id}: no song`);
        assert.ok(songs.every((m) => m.since <= from || [1, 2].includes(s.songs[0])), `${gp.id} ${s.id}: a later song`);
        // (no song from a later term: the dump dates songs no closer than that)
        assert.ok(songs.every((m) => m.term > 1000 || m.term <= gp.term || [1, 2].includes(s.songs[0])), `${gp.id} ${s.id}: a later term's`);
        if (songs.length < lib.songs.filter((m) => canPlay(s, m)).length) fewer++;
      }
  assert.equal(fewer, 64); // of 408 (2026-12-27)
});

test("the rental decks follow the game's own deck rules", () => {
  for (const d of json("rental.json")) assert.equal(deckProblem(lib, d), null, d.name);
});

/** a live of the first stage, and a card in it with an ability of its own */
function withCard(ability, skill = null) {
  const [, groups] = MODES[0];
  const song = lib.songs.find((s) => canPlay(groups[0].stages[0], s));
  const set = buildSet(lib, song, groups[0].stages[0], chart(song.id), deckOf(song.term, new Set(), rng(3)), groups[0]);
  const live = new Live(set, { love: 0, fanLevels: {} }, rng(3));
  return { live, card: new CardModel(live, { ...lib.cards.cards.find((c) => c.skill), ability, ...(skill ? { skill } : {}) }) };
}

test("an effect for as long as a card's in the hand is over when it's gone, though its deck was switched away and back", () => {
  const { live, card } = withCard("30335020:1");
  const before = live.ap.upTime.value;
  card.triggerInHand();
  assert.notEqual(live.ap.upTime.value, before);
  card.untriggerAll();
  assert.equal(live.ap.upTime.value, before);
  card.triggerInHand();
  card.inHand.end();
  assert.equal(live.ap.upTime.value, before);
});

test("an ability on leaving the stage runs as a waiting card goes to the discards, every seventh time", () => {
  const { live, card } = withCard(lib.cards.cards.find((c) => c.id === 10515094).ability);
  const ran = [];
  live.on.skillEffect.subscribe((e) => ran.push(e.action));
  for (let i = 1; i <= 7; i++) {
    card.setAfterUse(7);
    card.setBoard(5);
    card.finishUse(); // to the stage
    assert.equal(card.board, 7);
    const n = card.ability.effects.filter((e) => e.action === 908).map((e) => e.child.runs);
    assert.deepEqual(n, [0, 0], `before leaving the ${i}th time`);
    card.finishUse(); // and off it
    if (i < 7) assert.equal(card.board, 3);
  }
  assert.deepEqual(card.ability.effects.filter((e) => e.action === 908).map((e) => e.child.runs), [1, 1]);
});

test("a support card joins the deck: any card, even one it has, with no member's stats or AP slot of its own", () => {
  const random = rng(11);
  const [song] = lib.songs;
  const g = MODES.find(([m]) => m === "learning")[1].find((x) => x.song === song.id);
  const deck = deckOf(song.term, new Set(), random);
  const own = deck.slots.find((s) => s[1])[1];
  const live = (support) => new Live(buildSet(lib, song, g.stages[0], chart(song.id), { ...deck, ace: own }, g, support), { love: 0, fanLevels: {} }, rng(5));
  const [without, with_] = [live(0), live(own)];
  assert.equal(with_.allCards.length, without.allCards.length + 1);
  assert.deepEqual(with_.singers, without.singers);
  assert.equal(with_.allCards.filter((c) => c.isAce).length, 1);
  assert.equal(with_.deckMax - without.deckMax, song.term <= 103 ? 3 : 2);
  assert.equal(with_.allCards.filter((c) => c.def.id === own).length, 2);
});

test("changing decks: the hand is out 0.3 s, and no card is played until the other's in place", () => {
  const random = rng(4);
  const song = lib.songs.find((s) => s.term === 105) ?? lib.songs[0];
  const g = MODES.find(([m]) => m === "learning")[1].find((x) => x.song === song.id);
  const live = new Live(buildSet(lib, song, g.stages[0], chart(song.id), deckOf(song.term, new Set(), random), g), { love: 0, fanLevels: {} }, rng(5));
  live.auto.skills = live.auto.collect = false;
  live.start();
  const series = 987654;
  live.deck.cards.slice(0, 8).forEach((c) => (c.def.tokenSeries = [series]));
  live.hand.split([series]);
  let t = 0;
  const run = (s) => { for (const end = t + s; t < end - 1e-9;) live.tick((t += 1 / 60)); };
  run(0.2);
  assert.ok(live.deck.isSplit && live.hand.canSwitch);
  const before = [...live.hand.cards];
  live.hand.switchDeck();
  assert.equal(live.hand.canSwitch, false);
  run(0.25);
  assert.deepEqual([...live.hand.cards], before);
  assert.equal(live.hand.ready, false);
  run(0.1);
  assert.equal(live.deck.side, 1);
  assert.equal(live.hand.ready, false);
  run(0.3);
  assert.ok(live.hand.ready && live.hand.canSwitch);
});

test("an EX special appeal can be used once from any place in the deck", () => {
  const random = rng(8);
  const byId = new Map(lib.cards.cards.map((c) => [c.id, c]));
  const ex = lib.cards.cards.find((c) => c.sa && lib.cards.skills[c.sa].ex && c.fits === 3);
  const song = lib.songs.find((s) => s.term === 103 && s.center !== ex.chara && lib.cards.places[103].some(([, m]) => canPlace(lib, ex, 103, m, true)));
  const g = MODES.find(([m]) => m === "learning")[1].find((x) => x.song === song.id);
  const deck = deckOf(103, new Set(), random);
  for (const s of deck.slots) for (const i of [1, 2, 3]) if (byId.get(s[i])?.series === ex.series) s[i] = i === 1 ? s[i] : 0;
  const slot = deck.slots.find((s) => canPlace(lib, ex, 103, s[0], true) && s[0] !== song.center);
  slot[2] = ex.id;
  const live = new Live(buildSet(lib, song, g.stages[0], chart(song.id), deck, g), { love: 0, fanLevels: {} }, rng(5));
  const [mine] = live.moreAppeals.filter((a) => a.card.def.id === ex.id);
  assert.ok(mine && live.listsAppeals && live.appeals[0] === live.appeal);
  live.start();
  live.tick(1);
  live.ap.point = 99;
  assert.ok(live.specialAppeal(mine));
  assert.equal(live.specialAppeal(mine), false);
  assert.equal(live.appeal.used, false);
});

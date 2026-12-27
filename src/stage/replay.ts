/**
 * A live's record and its replay (#638, phase 3): the seed of its draws and everything the player did, frame by frame, so the same
 * Live can be played again elsewhere (the Grand Prix service, docs/grand-prix.md) and come to the same LOVE. The engine is the same
 * given the same set, draws and calls (engine/live.ts); a frame's song time is kept to a tenth of a millisecond, which the live is
 * given too, so the record holds exactly what it played. No DOM.
 */
import type { LiveBonus, StageSet } from "./engine/data.ts";
import type { Rng } from "./engine/deck.ts";
import { Live } from "./engine/live.ts";

/** what the player did, after how many frames: started, collected hearts, used the hand's i-th card, used a special appeal (its
 *  place in Live.appeals; -1 the center's own, -2 none), switched decks, or changed the auto switches */
export type Act =
  | [frame: number, "start"]
  | [frame: number, "collect"]
  | [frame: number, "use", index: number]
  | [frame: number, "appeal", index: number]
  | [frame: number, "switch"]
  | [frame: number, "auto", skills: boolean, collect: boolean, collectAt: number];

export interface RunLog {
  v: 1;
  seed: number;
  /** each frame's song time in tenths of a millisecond, as the step from the frame before */
  ticks: number[];
  acts: Act[];
}

/** the draws: mulberry32, seeded (the engine's tests use the same) */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return (n) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

/** a seed for a run played here (the Grand Prix service hands out its own) */
export const newSeed = (): number => crypto.getRandomValues(new Uint32Array(1))[0];

const autoOf = (live: Live): Act => [0, "auto", live.auto.skills, live.auto.collect, live.auto.collectAt];

/**
 * Keeps a live's record as it's played: its inputs are wrapped, so whatever calls them (the hand, the buttons, the menus, the
 * skip) is kept; what the live calls itself during a frame (its auto play using cards and collecting) isn't, as the replay's live
 * does that again. The auto switches are fields the page sets; they're looked at before each frame.
 */
export function record(live: Live, seed: number): RunLog {
  const log: RunLog = { v: 1, seed, ticks: [], acts: [] };
  let at = 0;
  let auto = "";
  let framing = false;
  const act = (a: Act) => framing || log.acts.push([log.ticks.length, ...a.slice(1)] as Act);
  const tick = live.tick.bind(live);
  live.tick = (songTime: number) => {
    const now = autoOf(live);
    if (JSON.stringify(now) !== auto) {
      auto = JSON.stringify(now);
      act(now);
    }
    const q = Math.round(songTime * 10000);
    log.ticks.push(q - at);
    at = q;
    framing = true;
    try {
      tick(q / 10000);
    } finally {
      framing = false;
    }
  };
  const start = live.start.bind(live);
  live.start = () => (act([0, "start"]), start());
  const collect = live.collect.bind(live);
  live.collect = () => (act([0, "collect"]), collect());
  const use = live.use.bind(live);
  live.use = (index: number) => (act([0, "use", index]), use(index));
  const appeal = live.specialAppeal.bind(live);
  live.specialAppeal = (a = live.appeal) => (act([0, "appeal", a === null ? -2 : a === live.appeal ? -1 : live.appeals.indexOf(a)]), appeal(a));
  const switchDeck = live.hand.switchDeck.bind(live.hand);
  live.hand.switchDeck = () => (act([0, "switch"]), switchDeck());
  return log;
}

/** Plays a record again: the same set and bonus, its seed, its calls between its frames. */
export function replay(set: StageSet, bonus: LiveBonus, log: RunLog): Live {
  if (log.v !== 1) throw new Error(`a version ${log.v} record`);
  const live = new Live(set, bonus, seededRng(log.seed));
  let next = 0;
  let at = 0;
  const apply = (frame: number) => {
    for (; next < log.acts.length && log.acts[next][0] === frame; next++) {
      const a = log.acts[next];
      if (a[1] === "start") live.start();
      else if (a[1] === "collect") live.collect();
      else if (a[1] === "use") live.use(a[2]);
      else if (a[1] === "appeal") live.specialAppeal(a[2] === -2 ? null : a[2] === -1 ? live.appeal : live.appeals[a[2]] ?? null);
      else if (a[1] === "switch") live.hand.switchDeck();
      else Object.assign(live.auto, { skills: a[2], collect: a[3], collectAt: a[4] });
    }
  };
  log.ticks.forEach((d, i) => {
    apply(i);
    at += d;
    live.tick(at / 10000);
  });
  apply(log.ticks.length);
  return live;
}

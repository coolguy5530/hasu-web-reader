/**
 * When the site runs each Live Grand Prix (docs/grand-prix.md, "The site's run of them"; the user, 2026-12-27): every personal Grand Prix
 * on the anniversary of its own days, one 期 a year in turn from 2027 (103期, then 104期, 105期, and round again), and a day from 04:00
 * to 03:59 JST (R8). Test events run one early, on dates and a clock the admin site sets (testSeason). No DOM: the page and the service share it.
 */
import type { GrandPrix } from "../library.ts";

/** the first year of the anniversaries, and the terms they take in turn */
export const FIRST_YEAR = 2027;
export const TERMS = [103, 104, 105];
const DAY = 24 * 3600_000;
/** ServerTime.DATE_CHANGE_TIME_HOUR: a game day starts at 04:00 JST (UTC+9), 19:00 UTC the day before; a moment's game day is the
 *  UTC date of it plus 5 h */
const OFFSET = (9 - 4) * 3600_000;

/** a masterdata time (UTC, "2023-07-13 01:00:00") in ms */
export const masterTime = (s: string): number => Date.parse(`${s.replace(" ", "T")}Z`);
/** the game day a moment falls on, as its JST date ("2027-01-10"): 04:00 JST to 03:59 the next morning */
export const gameDay = (ms: number): string => new Date(ms + OFFSET).toISOString().slice(0, 10);
/** when a game day starts, in ms */
export const dayStart = (day: string): number => Date.parse(`${day}T00:00:00Z`) - OFFSET;

export interface Season {
  /** what its runs and rankings are kept under: the Grand Prix and its year ("803107-2027"), or a preview's day ("803107-p2026-12-27") */
  key: string;
  gp: GrandPrix;
  preview: boolean;
  /** when it's announced until its results come down, and when it runs (ms) */
  info: [number, number];
  times: [number, number];
  /** its game days, in order */
  days: string[];
  /** a test event's: its clock moved by this many ms, and whether it's taken off the banner (testSeason) */
  offset?: number;
  off?: boolean;
}
export type Status = "notice" | "open" | "results" | "next";

function season(gp: GrandPrix, key: string, shift: (ms: number) => number, preview: boolean): Season {
  const info: [number, number] = [shift(masterTime(gp.info[0])), shift(masterTime(gp.info[1]))];
  const times: [number, number] = [shift(masterTime(gp.times[0])), shift(masterTime(gp.times[1]))];
  const days: string[] = [];
  for (let d = gameDay(times[0]); dayStart(d) < times[1]; d = gameDay(dayStart(d) + DAY)) days.push(d);
  return { key, gp, preview, info, times, days };
}

/** the term a year's anniversaries are of */
export const termOf = (year: number): number | null => (year < FIRST_YEAR ? null : TERMS[(year - FIRST_YEAR) % TERMS.length]);

/** A year's Grand Prix: its term's, each on its own month and day that year (a start on 29 February moves to 1 March) */
export function seasonsOf(year: number, all: GrandPrix[]): Season[] {
  const term = termOf(year);
  return all.filter((g) => g.term === term).map((g) => {
    const years = year - new Date(masterTime(g.times[0])).getUTCFullYear();
    const shift = (ms: number) => {
      const d = new Date(ms);
      return Date.UTC(d.getUTCFullYear() + years, d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
    };
    return season(g, `${g.id}-${year}`, shift, false);
  }).sort((a, b) => a.times[0] - b.times[0]);
}

/** A preview ("803107@2026-12-27"): that Grand Prix moved by whole days so its first day is that one */
export function previewSeason(spec: string | undefined, all: GrandPrix[]): Season | null {
  const m = /^(\d+)@(\d{4}-\d\d-\d\d)$/.exec(spec ?? "");
  const gp = m && all.find((g) => g.id === Number(m[1]));
  if (!m || !gp) return null;
  const by = dayStart(m[2]) - dayStart(gameDay(masterTime(gp.times[0])));
  return season(gp, `${gp.id}-p${m[2]}`, (ms) => ms + by, true);
}

/** the most a test event's clock is moved, either way */
export const CLOCK_MAX_MS = 60 * DAY;

/**
 * A test event (events.json in the Grand Prix service's bucket, scheduled from the admin site's Grand Prix tab; docs/grand-prix.md): a Grand
 * Prix moved by whole days so its first day is `first` (JST), its scores its own (`<id>-p<first>`), with its own clock moved by `offsetMs`
 * (to see its later days and results without waiting). `off` takes it off the banner; its rankings stay readable.
 */
export interface TestEvent { gp: number; first: string; offsetMs?: number; off?: boolean }
export function testSeason(e: TestEvent, all: GrandPrix[]): Season | null {
  const s = previewSeason(`${e.gp}@${e.first}`, all);
  const off = Number(e.offsetMs) || 0;
  return s && { ...s, offset: Math.abs(off) <= CLOCK_MAX_MS ? off : 0, off: !!e.off };
}

/** The time a season runs on: a test event's may be moved (its `offset`); every other season runs on the real time */
export const seasonNow = (s: Season, now: number): number => (s.preview ? now + (s.offset ?? 0) : now);

/**
 * The Grand Prix the banner shows at `now`: a real one announced, running or showing its results; else the newest test event that's up (on
 * its own moved time); else the next to come; with the time it runs on. A test event never hides a real Grand Prix.
 */
export function currentSeason(all: GrandPrix[], now: number, tests: Season[] = []): { season: Season; status: Status; now: number } | null {
  const year = new Date(now).getUTCFullYear();
  const real = [year - 1, year, year + 1, year + 2].flatMap((y) => seasonsOf(y, all));
  const shown = tests.filter((t) => !t.off);
  const up = (s: Season) => {
    const t = seasonNow(s, now);
    return s.info[0] <= t && t < Math.max(s.info[1], s.times[1]);
  };
  const on = real.find(up) ?? [...shown].reverse().find(up);
  if (on) {
    const t = seasonNow(on, now);
    return { season: on, status: t < on.times[0] ? "notice" : t < on.times[1] ? "open" : "results", now: t };
  }
  const next = [...shown, ...real].filter((s) => s.info[0] > seasonNow(s, now)).sort((a, b) => a.info[0] - b.info[0] || a.times[0] - b.times[0])[0];
  return next ? { season: next, status: "next", now: seasonNow(next, now) } : null;
}

/** A season's status at `now`, on its own time */
export function statusOf(s: Season, now: number): Status | "over" {
  const t = seasonNow(s, now);
  return t < s.info[0] ? "next" : t < s.times[0] ? "notice" : t < s.times[1] ? "open" : t < Math.max(s.info[1], s.times[1]) ? "results" : "over";
}

/** a season by its key, at any time (the service checks a run's season with it); test events too, off or not */
export function seasonByKey(key: string, all: GrandPrix[], tests: Season[] = []): Season | null {
  const t = tests.find((x) => x.key === key);
  if (t) return t;
  const m = /^(\d+)-(\d{4})$/.exec(key);
  return m ? seasonsOf(Number(m[2]), all).find((s) => s.gp.id === Number(m[1])) ?? null : null;
}

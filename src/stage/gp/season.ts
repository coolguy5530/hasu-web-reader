/**
 * When the site runs each Live Grand Prix (docs/grand-prix.md, "The site's run of them"; the user, 2026-12-27): every personal Grand Prix
 * on the anniversary of its own days, one 期 a year in turn from 2027 (103期, then 104期, 105期, and round again), and a day from 04:00
 * to 03:59 JST (R8). The beta can also run one now as a preview (GP_PREVIEW on the service). No DOM: the page and the service share it.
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

/** The time a season runs on: a preview's may be moved by `offset` ms, for testers to see its later days (the admin site's Grand Prix
 *  tab; docs/grand-prix.md); every other season runs on the real time */
export const seasonNow = (s: Season, now: number, offset = 0): number => (s.preview ? now + offset : now);

/**
 * The Grand Prix the banner shows at `now`: the preview while it's up (on its own moved time), else the one announced, running or showing
 * its results, else the next to come; with the time it runs on.
 */
export function currentSeason(all: GrandPrix[], now: number, preview?: string, offset = 0): { season: Season; status: Status; now: number } | null {
  const year = new Date(now).getUTCFullYear();
  const candidates = [previewSeason(preview, all), ...[year - 1, year, year + 1, year + 2].flatMap((y) => seasonsOf(y, all))]
    .filter((s): s is Season => !!s);
  const up = (s: Season) => {
    const t = seasonNow(s, now, offset);
    return s.info[0] <= t && t < Math.max(s.info[1], s.times[1]);
  };
  // a real Grand Prix that's up comes first: a preview, however its clock is moved, never hides one
  const on = candidates.find((s) => !s.preview && up(s)) ?? candidates.find(up);
  if (on) {
    const t = seasonNow(on, now, offset);
    return { season: on, status: t < on.times[0] ? "notice" : t < on.times[1] ? "open" : "results", now: t };
  }
  const next = candidates.filter((s) => s.info[0] > seasonNow(s, now, offset)).sort((a, b) => a.info[0] - b.info[0])[0];
  return next ? { season: next, status: "next", now: seasonNow(next, now, offset) } : null;
}

/** a season by its key, at any time (the service checks a run's season with it) */
export function seasonByKey(key: string, all: GrandPrix[], preview?: string): Season | null {
  const p = previewSeason(preview, all);
  if (p?.key === key) return p;
  const m = /^(\d+)-(\d{4})$/.exec(key);
  return m ? seasonsOf(Number(m[2]), all).find((s) => s.gp.id === Number(m[1])) ?? null : null;
}

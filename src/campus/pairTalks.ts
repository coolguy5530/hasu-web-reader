import type { CampusData, CampusPlace, CampusTalk } from "./npcs";

/**
 * What two members say when they meet on the campus (the Unity walk's CampusTalks.LoadPairExchange): one of their
 * exchanges in the story at the campus place they meet at (their `meet`, then their talks marked `at` it), else one of
 * their school exchanges from anywhere, each pool taken in turn. A pair's exchanges are in either one's per-player file
 * (npcs-<cid>.json, the lower id's first); a file is fetched once, when it's first wanted (`want`), and the pair has
 * nothing to say until it's in.
 */
export interface PairExchange {
  talk: CampusTalk;
  /** Whether it's from the place they're at (else from elsewhere at school). */
  atPlace: boolean;
  /** The file it came from (its parts, for the speakers' names and the reader's link). */
  data: CampusData;
}

interface Pools {
  meet: CampusTalk[];
  talks: CampusTalk[];
  data: CampusData;
}

/** A failed file is tried again this long after (ms). */
const RETRY_MS = 20000;

export class PairTalks {
  private files = new Map<number, CampusData | null | "loading">();
  private cursors = new Map<string, number>();

  private load: (cid: number) => Promise<CampusData | null>;

  /** `load(cid)`: npcs-<cid>.json (null: none). The player's own file can be given at once (`known`). */
  constructor(load: (cid: number) => Promise<CampusData | null>, known?: CampusData) {
    this.load = load;
    if (known?.as) this.files.set(known.as, known);
  }

  /** The player's own file (Walk as brings a new one): its pairs read at once; the others already in are kept. */
  know(d: CampusData) {
    if (d.as) this.files.set(d.as, d);
  }

  /** Start fetching the file a pair's exchanges are in (the lower id's, else the higher's), if it isn't in or coming. */
  want(a: number, b: number) {
    const [lo, hi] = a < b ? [a, b] : [b, a];
    const first = this.files.get(lo);
    if (first === undefined) return this.fetch(lo);
    // (the lower id's file is in but has none of theirs, or isn't there at all: the higher's)
    if (first !== "loading" && !this.poolsIn(first, hi)) this.fetch(hi);
  }

  private fetch(cid: number) {
    if (this.files.has(cid)) return;
    this.files.set(cid, "loading");
    void this.load(cid).then(
      (d) => this.files.set(cid, d),
      // (a fetch that failed on a patchy link is tried again when next wanted, a little later)
      () => {
        this.files.set(cid, null);
        setTimeout(() => this.files.get(cid) === null && this.files.delete(cid), RETRY_MS);
      },
    );
  }

  /** A partner's pools in one file, or null where it has none of hers. */
  private poolsIn(d: CampusData | null, partner: number): Pools | null {
    const n = d?.npcs.find((x) => x.cid === partner);
    const meet = n?.meet ?? [], talks = n?.talks ?? [];
    return d && (meet.length || talks.length) ? { meet, talks, data: d } : null;
  }

  /** A pair's pools, from the first of their two files that has any (null: neither is in yet). */
  private pools(a: number, b: number): Pools | null {
    const [lo, hi] = a < b ? [a, b] : [b, a];
    for (const [file, partner] of [[lo, hi], [hi, lo]]) {
      const d = this.files.get(file);
      const p = d && d !== "loading" ? this.poolsIn(d, partner) : null;
      if (p) return p;
    }
    return null;
  }

  /** Their next exchange for meeting at `place` (null: not at a campus place), or null when they have none (yet). */
  next(a: number, b: number, place: CampusPlace | null): PairExchange | null {
    if (a <= 0 || b <= 0 || a === b) return null;
    const p = this.pools(a, b);
    if (!p) return null;
    let pool: CampusTalk[] = [];
    let atPlace = false;
    if (place) {
      // (a talk can be in both lists: once)
      const seen = new Set<string>();
      pool = [...p.meet, ...p.talks].filter((t) => t.at === place && !seen.has(`${t.p}:${t.l}`) && !!seen.add(`${t.p}:${t.l}`));
      atPlace = pool.length > 0;
    }
    if (!atPlace) pool = p.talks.length ? p.talks : p.meet;
    if (!pool.length) return null;
    const key = `${Math.min(a, b)}-${Math.max(a, b)}-${atPlace ? place : ""}`;
    const i = this.cursors.get(key) ?? 0;
    this.cursors.set(key, (i + 1) % pool.length);
    return { talk: pool[i % pool.length], atPlace, data: p.data };
  }
}

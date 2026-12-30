/**
 * A Live Grand Prix's rankings (docs/grand-prix.md, R5, approved by the user 2026-12-27): each day each series (ステージA/B/C) ranks its
 * players by their best Pt. on it that day; a rank earns points from GrandPrixDailyPoints; a player's day is the three series' points
 * added (個人ランキングスコア), the event the days' added. The game's ranking kinds: TodayPersonal, YesterdayPersonal,
 * DailyPersonalStageA/B/C, PersonalPoint. No DOM: the service ranks with it, the page shows what it sends.
 */

/** one player's day: their best run on each series that day (Pt. and LOVE as decimal strings: they're bigints) */
export interface DayEntry {
  name: string;
  series: Record<string, { pt: string; love: string; stage: number; song: number; at: number; run: string }>;
}
/** a day's bests, by player id */
export type DayBoard = Record<string, DayEntry>;
export interface Ranked { user: string; name: string; rank: number; value: string }

/** GrandPrixDailyPoints rows: [CalculationType, from rank, to rank, BasePoint, AdditionalPoint] */
export type DailyPoints = number[][];

/**
 * The points a series rank earns: BasePoint + (to − rank) × AdditionalPoint of its row. Ranks past the first ladder's last (1,000)
 * go by the second ladder on their share of the players, per 10,000 (rounded up).
 */
export function dailyPoint(table: DailyPoints, rank: number, players: number): number {
  const first = table.filter((r) => r[0] === 1);
  const last = Math.max(...first.map((r) => r[2]));
  const [ladder, at] = rank <= last ? [first, rank] : [table.filter((r) => r[0] === 2), Math.max(1, Math.ceil((rank * 10000) / players))];
  const row = ladder.find((r) => r[1] <= at && at <= r[2]);
  return row ? row[3] + (row[2] - at) * row[4] : 0;
}

/** A series' ranking for a day: by best Pt., the one who got there first ahead on a tie; ranks 1, 2, 3… */
export function stageRanking(board: DayBoard, series: string, hidden: Set<string> = new Set()): Ranked[] {
  return Object.entries(board)
    .filter(([user, e]) => e.series[series] && !hidden.has(user))
    .map(([user, e]) => ({ user, name: e.name, pt: BigInt(e.series[series].pt), at: e.series[series].at }))
    .sort((a, b) => (a.pt === b.pt ? a.at - b.at : a.pt > b.pt ? -1 : 1))
    .map((r, i) => ({ user: r.user, name: r.name, rank: i + 1, value: String(r.pt) }));
}

/** Each player's ranking score for a day: the points their rank on each series earns, added */
export function dayScores(board: DayBoard, series: string[], table: DailyPoints, hidden: Set<string> = new Set()): Map<string, { name: string; score: number }> {
  const out = new Map<string, { name: string; score: number }>();
  for (const s of series) {
    const ranked = stageRanking(board, s, hidden);
    for (const r of ranked) {
      const e = out.get(r.user) ?? { name: r.name, score: 0 };
      e.score += dailyPoint(table, r.rank, ranked.length);
      out.set(r.user, e);
    }
  }
  return out;
}

/** Players ranked by a score (a day's, or the event's: its days' added), the higher first, then by name for a steady order */
export function scoreRanking(days: Map<string, { name: string; score: number }>[]): Ranked[] {
  const total = new Map<string, { name: string; score: number }>();
  for (const d of days)
    for (const [user, e] of d) {
      const t = total.get(user) ?? { name: e.name, score: 0 };
      t.score += e.score;
      t.name = e.name;
      total.set(user, t);
    }
  return [...total].sort((a, b) => b[1].score - a[1].score || (a[1].name < b[1].name ? -1 : 1))
    .map(([user, e], i) => ({ user, name: e.name, rank: i + 1, value: String(e.score) }));
}

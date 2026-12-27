// The Live Grand Prix's bucket (gs://hasu-archive-gp, written by services/gp/; docs/grand-prix.md) as the admin site's Grand Prix tab reads
// it: each season's days, who's on each day's board with their best Pt. on each series, and moderation.json's hidden players, which the
// tab edits (the service leaves them off the rankings within 15 seconds), and events.json, the test events it schedules (likewise). The
// boards are days/<season>/<day>.json, apart from the runs.

const BOARDS_TTL_MS = 60_000;
const READS_AT_ONCE = 16;

export function createGpStore(storage, { clock = () => Date.now() } = {}) {
  let boards = null;
  async function hidden() {
    const got = await storage.getJson("moderation.json");
    return { list: got?.data?.hidden ?? [], data: got?.data ?? {}, generation: got?.generation ?? "0" };
  }
  async function readBoards() {
    const files = (await storage.list("days/", { max: 100_000 })).map((o) => /^days\/([^/]+)\/(\d{4}-\d\d-\d\d)\.json$/.exec(o.name)).filter(Boolean);
    const seasons = new Map();
    for (let i = 0; i < files.length; i += READS_AT_ONCE) {
      await Promise.all(files.slice(i, i + READS_AT_ONCE).map(async ([name, key, day]) => {
        const board = (await storage.getJson(name))?.data ?? {};
        const players = Object.entries(board).map(([user, e]) => ({
          user, name: e.name, series: Object.fromEntries(Object.entries(e.series ?? {}).map(([id, b]) => [id, b.pt])),
        }));
        // the highest Pt. first: the scores worth a look
        const top = (p) => Object.values(p.series).reduce((m, v) => (BigInt(v) > m ? BigInt(v) : m), 0n);
        players.sort((a, b) => (top(a) === top(b) ? 0 : top(a) > top(b) ? -1 : 1));
        (seasons.get(key) ?? seasons.set(key, []).get(key)).push({ day, players });
      }));
    }
    return [...seasons].map(([key, days]) => ({ key, days: days.sort((a, b) => (a.day < b.day ? 1 : -1)) }))
      .sort((a, b) => (a.days[0].day < b.days[0].day ? 1 : -1));
  }
  return {
    /** -> { seasons: [{ key, days: [{ day, players: [{ user, name, series: { <series id>: pt } }] }] }] newest first, hidden: [ids] };
     *  the boards kept a minute, the hidden list read each time */
    async overview() {
      if (!boards || clock() - boards.at > BOARDS_TTL_MS) boards = { at: clock(), seasons: await readBoards() };
      return { seasons: boards.seasons, hidden: (await hidden()).list };
    },
    /** The test events (events.json: { events: [{ gp, first, offsetMs, off }] }; src/stage/gp/season.ts testSeason) */
    async events() {
      return (await storage.getJson("events.json"))?.data?.events ?? [];
    },
    /** Changes the test events with `edit(events) -> events` (it may throw, with a status, to refuse); a lost race is read again */
    async editEvents(edit) {
      for (let attempt = 0; ; attempt++) {
        const got = await storage.getJson("events.json");
        const events = edit(got?.data?.events ?? []);
        try {
          await storage.put("events.json", JSON.stringify({ ...got?.data, events }), "application/json", { ifGenerationMatch: got?.generation ?? "0" });
          return events;
        } catch (e) {
          if (e.status !== 412 || attempt >= 2) throw e;
        }
      }
    },
    /** Leaves a player off the rankings, or puts them back; a lost race with another edit is read again and retried (as betaStore's) */
    async setHidden(user, hide) {
      for (let attempt = 0; ; attempt++) {
        const h = await hidden();
        const list = hide ? [...new Set([...h.list, user])] : h.list.filter((u) => u !== user);
        try {
          await storage.put("moderation.json", JSON.stringify({ ...h.data, hidden: list }), "application/json", { ifGenerationMatch: h.generation });
          return list;
        } catch (e) {
          if (e.status !== 412 || attempt >= 2) throw e;
        }
      }
    },
  };
}

// The Live Grand Prix's bucket (gs://hasu-archive-gp, written by services/gp/; docs/grand-prix.md) as the admin site's Grand Prix tab reads
// it: each season's days, who's on each day's board with their best Pt. on each series, and moderation.json's hidden players, which the
// tab edits (the service leaves them off the rankings within 15 seconds).

export function createGpStore(storage) {
  async function hidden() {
    const got = await storage.getJson("moderation.json");
    return { list: got?.data?.hidden ?? [], data: got?.data ?? {}, generation: got?.generation ?? "0" };
  }
  return {
    /** -> { seasons: [{ key, days: [{ day, players: [{ user, name, series: { <series id>: pt } }] }] }] newest first, hidden: [ids] } */
    async overview() {
      const files = (await storage.list("seasons/")).map((o) => /^seasons\/([^/]+)\/days\/(\d{4}-\d\d-\d\d)\.json$/.exec(o.name)).filter(Boolean);
      const seasons = new Map();
      await Promise.all(files.map(async ([name, key, day]) => {
        const board = (await storage.getJson(name))?.data ?? {};
        const players = Object.entries(board).map(([user, e]) => ({
          user, name: e.name, series: Object.fromEntries(Object.entries(e.series ?? {}).map(([id, b]) => [id, b.pt])),
        })).sort((a, b) => (a.name < b.name ? -1 : 1));
        (seasons.get(key) ?? seasons.set(key, []).get(key)).push({ day, players });
      }));
      return {
        seasons: [...seasons].map(([key, days]) => ({ key, days: days.sort((a, b) => (a.day < b.day ? 1 : -1)) }))
          .sort((a, b) => (a.days[0].day < b.days[0].day ? 1 : -1)),
        hidden: (await hidden()).list,
      };
    },
    /** Leaves a player off the rankings, or puts them back; a lost race with another edit is read again and retried */
    async setHidden(user, hide) {
      for (let tries = 0; ; tries++) {
        const h = await hidden();
        const list = hide ? [...new Set([...h.list, user])] : h.list.filter((u) => u !== user);
        try {
          await storage.put("moderation.json", JSON.stringify({ ...h.data, hidden: list }), "application/json", { ifGenerationMatch: h.generation });
          return list;
        } catch (e) {
          if (e.status !== 412 || tries >= 3) throw e;
        }
      }
    },
  };
}

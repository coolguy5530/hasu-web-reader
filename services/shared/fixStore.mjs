// Viewers' karaoke fixes (#113; docs/live-viewer.md, "Fixes from viewers") in their private bucket (gs://hasu-archive-fixes,
// FIXES_BUCKET), used by the signer (services/asset-signer/karaokeFix.mjs: adds reports; its account may only create
// objects) and the admin site (services/admin/: lists them and records the review):
//   karaoke/<id>.json   one report; <id> starts with its UTC time, so names sort oldest first
// scripts/karaoke_fixes.py reads the accepted ones, applies them, and marks them applied.
//
// A report: { id, createdAt, live, songId, songStart, title, line: { s, e, t0, c, text, n }, kind: "time" | "singers",
// to | c, t, note, names: { <id>: name }, device, os, build, status, reviewedAt, reviewedBy, final, mergedInto }.
// status: "new" (to review), "accepted", "rejected", "merged" (another report on the same line and kind was accepted),
// "applied" (in karaoke.json; set by the script).
import { randomBytes } from "node:crypto";

const PREFIX = "karaoke/";
export const FIX_ID_RE = /^\d{8}T\d{6}Z-[0-9a-f]{8}$/;
export const STATUSES = ["new", "accepted", "rejected", "merged", "applied"];

/** Reports on the same line and of the same kind: the admin groups them, and accepting one merges the rest. */
export const lineKey = (r) => `${r.live}|${r.songId}@${r.songStart}|${r.line?.n}|${r.line?.text}`;

export function createFixStore(storage, { clock = () => Date.now() } = {}) {
  async function all({ max = 2000 } = {}) {
    const names = (await storage.list(PREFIX, { max: 100_000 })).map((o) => o.name).filter((n) => n.endsWith(".json"));
    const newest = names.sort().reverse().slice(0, max);
    const out = new Array(newest.length);
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(16, newest.length) }, async () => {
        while (next < newest.length) {
          const i = next++;
          out[i] = (await storage.getJson(newest[i]))?.data;
        }
      })
    );
    return { reports: out.filter(Boolean), total: names.length };
  }

  /** Read-modify-write of one report, retried if another write got in between. Null if there's no such report. */
  async function update(id, change) {
    if (!FIX_ID_RE.test(id)) return null;
    for (let attempt = 0; ; attempt++) {
      const got = await storage.getJson(`${PREFIX}${id}.json`);
      if (!got) return null;
      const next = change({ ...got.data });
      try {
        await storage.put(`${PREFIX}${id}.json`, JSON.stringify(next), "application/json", { ifGenerationMatch: got.generation });
        return next;
      } catch (e) {
        if (e.status !== 412 || attempt >= 2) throw e;
      }
    }
  }

  return {
    /** Stores a new report (create only: the signer's account can't overwrite); returns its id. */
    async add(report) {
      const id = `${new Date(clock()).toISOString().replace(/[-:]|\.\d+/g, "")}-${randomBytes(4).toString("hex")}`;
      const full = { id, createdAt: new Date(clock()).toISOString(), ...report, status: "new" };
      await storage.put(`${PREFIX}${id}.json`, JSON.stringify(full), "application/json", { ifGenerationMatch: 0 });
      return id;
    },

    /** The newest `max` reports, newest first, and how many there are in all. */
    reports: all,

    /**
     * The admin's verdict on a report: `accept` (with `to` to adjust a timing fix first), `reject`, or `reopen` (back to
     * new; not once applied). Accepting merges the other new reports on the same line and of the same kind into it
     * (`group`: the ids the admin shows with it, each checked; else every report is looked through); reopening puts
     * the ones it merged back to review. Returns the report, null if there's none, or throws 409 for a change its
     * status doesn't allow and 400 for a time outside the line's bounds.
     */
    async review(id, { action, to, by = "", group = null }) {
      const at = new Date(clock()).toISOString();
      const refuse = (msg) => Object.assign(new Error(msg), { status: 409 });
      const report = await update(id, (r) => {
        if (r.status === "applied") throw refuse("Already applied.");
        if (action === "reopen") {
          const { final: _f, mergedInto: _m, reviewedAt: _a, reviewedBy: _b, ...rest } = r;
          return { ...rest, status: "new" };
        }
        if (action === "reject") return { ...r, status: "rejected", reviewedAt: at, reviewedBy: by };
        if (action !== "accept") throw Object.assign(new Error("Unknown action."), { status: 400 });
        const final = r.kind === "time" ? { to: Number.isFinite(to) ? Math.round(to * 100) / 100 : r.to } : { c: r.c };
        const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
        if (r.kind === "time") {
          if (Math.abs(final.to - r.line.t0) > 3) throw bad("That moves the line more than 3 s.");
          // the script won't move a line past the same words sung again (karaoke_fixes.py apply_fixes)
          const { prevSame, nextSame } = r.line;
          if ((prevSame != null && final.to <= prevSame) || (nextSame != null && final.to >= nextSame)) throw bad("That's where the same words are sung again.");
        }
        return { ...r, status: "accepted", final, reviewedAt: at, reviewedBy: by };
      });
      if (report?.status === "accepted") {
        const key = lineKey(report);
        const others = Array.isArray(group) ? group.filter((g) => g !== id) : (await all()).reports.filter((o) => o.id !== id && o.status === "new").map((o) => o.id);
        for (const other of others) {
          await update(other, (r) => (r.status === "new" && r.kind === report.kind && lineKey(r) === key ? { ...r, status: "merged", mergedInto: id, reviewedAt: at, reviewedBy: by } : r));
        }
      } else if (report && action === "reopen") {
        const others = Array.isArray(group) ? group.filter((g) => g !== id) : (await all()).reports.filter((o) => o.mergedInto === id).map((o) => o.id);
        for (const other of others) {
          await update(other, (r) => {
            if (r.status !== "merged" || r.mergedInto !== id) return r;
            const { mergedInto: _m, reviewedAt: _a, reviewedBy: _b, ...rest } = r;
            return { ...rest, status: "new" };
          });
        }
      }
      return report;
    },
  };
}

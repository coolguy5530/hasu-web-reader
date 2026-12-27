// The beta lane's data in its private bucket (docs/beta.md), used by the beta site (services/beta/: reads the
// tester list, writes reports) and the admin site (services/admin/: edits both):
//   site/...            the built `beta` branch (services/beta/deploy-site.sh)
//   testers.json        { testers: [{ id, name, token, added }] }: who's let in, each by their own invite link
//                       (?invite=<token>); the bucket is private, and the tokens show only on the admin site (and
//                       in hasu-beta's request logs, docs/beta.md)
//   reports/<id>.json   one feedback report; <id> starts with its UTC time, so names sort oldest first
//   reports/<id>.jpg    its screenshot, if it has one
import { randomBytes } from "node:crypto";

export const SITE_PREFIX = "site/";
const TESTERS = "testers.json";
const REPORTS = "reports/";
export const REPORT_ID_RE = /^\d{8}T\d{6}Z-[0-9a-f]{8}$/;
const NAME_MAX = 40;

/** A tester's name as the admin typed it, trimmed, runs of spaces made one; "" if that's empty or too long. */
export function cleanName(name) {
  const n = String(name || "").trim().replace(/\s+/g, " ");
  return n.length <= NAME_MAX ? n : "";
}

export function createBetaStore(storage, { clock = () => Date.now() } = {}) {
  async function testers() {
    const got = await storage.getJson(TESTERS);
    return { testers: got?.data?.testers ?? [], generation: got?.generation ?? "0" };
  }

  return {
    async testers() {
      return (await testers()).testers;
    },

    /**
     * Adds a tester by name (a new id and invite token) or removes one by id; returns the list. Removing someone and
     * adding them again replaces a link that got passed around: the new id also ends the old link's sessions. A
     * name already on the list is a 409. Read-modify-write, retried if another write got in between.
     */
    async editTesters({ add, remove }) {
      for (let attempt = 0; ; attempt++) {
        const { testers: list, generation } = await testers();
        let next = list.filter((t) => t.id !== remove);
        if (add) {
          const name = cleanName(add);
          if (!name) throw Object.assign(new Error(`Give a name of 1 to ${NAME_MAX} characters.`), { status: 400 });
          if (next.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
            throw Object.assign(new Error(`${name} is already on the list.`), { status: 409 });
          }
          let id;
          do id = randomBytes(4).toString("hex");
          while (list.some((t) => t.id === id)); // a session signs only the id: two testers can't share one
          next = [...next, { id, name, token: randomBytes(24).toString("base64url"), added: new Date(clock()).toISOString() }];
        }
        try {
          await storage.put(TESTERS, JSON.stringify({ testers: next }), "application/json", { ifGenerationMatch: generation });
          return next;
        } catch (e) {
          if (e.status !== 412 || attempt >= 2) throw e;
        }
      }
    },

    /** A new report's id (its time and a random tail): picked before it's stored, so its GitHub issue can name it. */
    newReportId() {
      return `${new Date(clock()).toISOString().replace(/[-:]|\.\d+/g, "")}-${randomBytes(4).toString("hex")}`;
    },

    /**
     * Stores a report (and its JPEG); returns its id. A report filed as a GitHub issue carries its link (`issueUrl`)
     * from the start: the beta's service account can only add objects, not rewrite them.
     */
    async addReport(report, jpeg, id = this.newReportId()) {
      if (!REPORT_ID_RE.test(id)) throw new Error("bad report id");
      if (jpeg) await storage.put(`${REPORTS}${id}.jpg`, jpeg, "image/jpeg", { ifGenerationMatch: 0 });
      const full = { id, ...report, screenshot: Boolean(jpeg), blocker: false, resolved: false, issueUrl: String(report.issueUrl || "").slice(0, 300) };
      await storage.put(`${REPORTS}${id}.json`, JSON.stringify(full), "application/json", { ifGenerationMatch: 0 });
      return id;
    },

    /**
     * The newest `max` reports, newest first, and how many there are in all (the admin says when it shows fewer).
     * Read 16 at a time: a beta's few testers make tens to hundreds.
     */
    async reports({ max = 1000 } = {}) {
      const names = (await storage.list(REPORTS, { max: 100_000 })).map((o) => o.name).filter((n) => n.endsWith(".json"));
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
    },

    /**
     * Sets the admin's fields on a report: blocker, resolved, issueUrl. Null if there's no such report. Read-modify-
     * write, retried if another write got in between (two quick toggles on one report).
     */
    async updateReport(id, patch) {
      if (!REPORT_ID_RE.test(id)) return null;
      for (let attempt = 0; ; attempt++) {
        const got = await storage.getJson(`${REPORTS}${id}.json`);
        if (!got) return null;
        const next = { ...got.data };
        if (typeof patch.blocker === "boolean") next.blocker = patch.blocker;
        if (typeof patch.resolved === "boolean") next.resolved = patch.resolved;
        if (typeof patch.issueUrl === "string") next.issueUrl = patch.issueUrl.slice(0, 300);
        try {
          await storage.put(`${REPORTS}${id}.json`, JSON.stringify(next), "application/json", { ifGenerationMatch: got.generation });
          return next;
        } catch (e) {
          if (e.status !== 412 || attempt >= 2) throw e;
        }
      }
    },

    /** The screenshot's Response (to stream), or null. */
    screenshot(id) {
      return REPORT_ID_RE.test(id) ? storage.get(`${REPORTS}${id}.jpg`) : null;
    },
  };
}

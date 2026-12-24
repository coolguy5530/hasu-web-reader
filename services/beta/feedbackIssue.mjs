// A GitHub issue for each beta feedback report (docs/beta.md, "Feedback"), made as the admin's Make issue button makes
// one (services/admin/public/app.js issueLink): the text, the page, the device, the build and recent errors, never the
// tester's name (the repo is public) or the picture (it stays in the bucket: it can show a tester's own photo). URLs
// lose what could let someone in or fetch an asset (an invite token, a signed link's query), and the tester's words
// mention nobody and link no issue (`inert`). Labelled beta-feedback
// and needs-check, with the page's area; a report on a page with a parent issue (the character viewer's re-release,
// #464) goes under it as a sub-issue.

const API = "https://api.github.com";
/** A page's area label, by its path (CLAUDE.md, "Workflow": the issue labels). Other pages get none: triage picks. */
const AREAS = { "/characters.html": "character-viewer", "/live.html": "live" };
/** A page URL's parameters that could let someone in or fetch something signed. */
const SECRET_PARAM = /^(invite|token|key|keyname|sig|signature|expires|urlprefix|x-goog-.*)$/i;

/** A page's URL without secret parameters (the rest, a viewer's state, is what a fix needs). */
export function scrubUrl(u) {
  try {
    const url = new URL(u);
    for (const k of [...url.searchParams.keys()]) if (SECRET_PARAM.test(k)) url.searchParams.delete(k);
    return url.toString();
  } catch {
    return "";
  }
}

/** An error line with every URL's query cut (signed asset links end up in fetch errors) and any signature left blanked. */
export function scrubError(line) {
  return String(line)
    .replace(/(https?:\/\/[^\s?#"'()<>]+)\?[^\s"'()<>]*/g, "$1?…")
    .replace(/\b(Signature|X-Goog-Signature|X-Goog-Credential|URLPrefix|Expires|KeyName|token|invite)=[^&\s"']*/gi, "$1=…");
}

/**
 * A tester's words as GitHub shows them without acting on them: `@name` would notify someone and `#N` link an issue
 * (a zero-width space after each keeps the text and drops the mention or link).
 */
export function inert(text) {
  return String(text).replace(/([@#])(?=[\w-])/g, "$1\u200b");
}

const BODY_MAX = 6000;

/** The issue for a report: { title, body, labels, path } (path: the page's, for its parent). Null for one with no text. */
export function issueFor(report) {
  const text = (report.text || "").trim();
  if (!text) return null; // a picture alone says nothing in public: the Feedback tab has it
  const c = report.context || {};
  const v = c.viewport || {};
  const url = scrubUrl(c.url || "");
  let path = "";
  try {
    path = new URL(url).pathname;
  } catch {}
  // in a four-backtick fence, with no run of four in them, so a line can't close it
  const errors = (c.errors || []).slice(-8).map((e) => inert(scrubError(e).replace(/`{4,}/g, "```").slice(0, 300)));
  const rest = [
    "",
    `**Page:** ${url || "?"}`,
    `**Device:** ${c.ua || "?"} · ${v.w ?? "?"}×${v.h ?? "?"}, dpr ${v.dpr ?? "?"}${c.net ? ` · ${c.net}` : ""}`,
    `**Build:** beta ${c.build || "?"}`,
    ...(errors.length ? ["", "**Recent errors:**", "````", ...errors, "````"] : []),
    "",
    `Filed automatically from beta feedback report \`${report.id}\` (${report.screenshot ? "with a screenshot, " : ""}on the admin site's Feedback tab).`,
  ].join("\n");
  // the text gives way, so the errors' fence closes and the report's id stays
  const said = inert(text);
  const body = (said.length + rest.length + 1 > BODY_MAX ? `${said.slice(0, BODY_MAX - rest.length - 2)}…` : said) + "\n" + rest;
  const labels = ["beta-feedback", "needs-check", ...(AREAS[path] ? [AREAS[path]] : [])];
  return { title: `Beta: ${inert(text.split("\n")[0].slice(0, 70))}`, body, labels, path };
}

/**
 * Pages' parent issues from "path=number,…" (BETA_FEEDBACK_PARENTS: "/characters.html=464"), as a Map.
 */
export function parseParents(spec) {
  const out = new Map();
  for (const part of String(spec || "").split(",")) {
    const m = /^\s*(\/[\w.-]+)\s*=\s*(\d+)\s*$/.exec(part);
    if (m) out.set(m[1], Number(m[2]));
  }
  return out;
}

/**
 * A filer: `file(report)` makes a report's issue and returns `{ url, attached }`, url "" when it made none or GitHub
 * failed (the report is stored either way, and Make issue still works for it), `attached` the sub-issue link under its
 * page's parent, running while the report is stored. `withdraw(url)` closes an issue whose report couldn't be stored.
 * The tester waits for the issue: it gets `timeoutMs` (a slow answer may still have made it, and then Make issue
 * would make another: so it's long). Null without a token (a local run, or before the secret exists).
 */
export function createIssueFiler({ token, repo, parents = new Map(), fetchImpl = fetch, timeoutMs = 8000, log = () => {} }) {
  if (!token || !repo) return null;
  const call = async (path, body, method = "POST") => {
    const res = await fetchImpl(`${API}/repos/${repo}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
        "User-Agent": "hasu-beta",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`GitHub ${path}: ${res.status}`);
    return res.json();
  };
  async function file(report) {
    const issue = issueFor(report);
    if (!issue) return { url: "", attached: Promise.resolve() };
    let made;
    try {
      made = await call("/issues", { title: issue.title, body: issue.body, labels: issue.labels });
    } catch (e) {
      log("WARNING", `beta feedback issue failed: ${e.message}`, { event: "beta-feedback-issue-failed", id: report.id, error: e.message });
      return { url: "", attached: Promise.resolve() };
    }
    const parent = parents.get(issue.path) ?? null;
    log("NOTICE", `beta feedback issue #${made.number}`, { event: "beta-feedback-issue", id: report.id, issue: made.number, parent });
    // the issue stands without its parent: a failure here only leaves it unattached
    const attached = parent
      ? call(`/issues/${parent}/sub_issues`, { sub_issue_id: made.id }).then(
          () => {},
          (e) => log("WARNING", `beta feedback sub-issue failed: ${e.message}`, { event: "beta-feedback-issue-failed", id: report.id, parent, error: e.message })
        )
      : Promise.resolve();
    return { url: String(made.html_url || ""), attached };
  }
  /** Closes the issue at `url` (its report couldn't be stored, and the tester will send again). */
  async function withdraw(url) {
    const n = /\/issues\/(\d+)$/.exec(url)?.[1];
    if (!n) return;
    await call(`/issues/${n}`, { state: "closed", state_reason: "not_planned" }, "PATCH").catch((e) =>
      log("WARNING", `beta feedback issue not withdrawn: ${e.message}`, { event: "beta-feedback-issue-failed", issue: Number(n), error: e.message })
    );
  }
  return { file, withdraw };
}

// A GitHub issue for each beta feedback report (docs/beta.md, "Feedback"), made as the admin's Make issue button makes
// one (services/admin/public/app.js issueLink): the text, the page, the device, the build and recent errors, never the
// tester's name (the repo is public) or the picture (it stays in the bucket: it can show a tester's own photo). URLs
// lose what could let someone in or fetch an asset (an invite token, a signed link's query). Labelled beta-feedback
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
  const errors = (c.errors || []).slice(-8).map(scrubError);
  const body = [
    text,
    "",
    `**Page:** ${url || "?"}`,
    `**Device:** ${c.ua || "?"} · ${v.w ?? "?"}×${v.h ?? "?"} @${v.dpr ?? "?"}x${c.net ? ` · ${c.net}` : ""}`,
    `**Build:** beta ${c.build || "?"}`,
    ...(errors.length ? ["", "**Recent errors:**", "```", ...errors, "```"] : []),
    "",
    `Filed automatically from beta feedback report \`${report.id}\` (${report.screenshot ? "with a screenshot, " : ""}on the admin site's Feedback tab).`,
  ].join("\n").slice(0, 6000);
  const labels = ["beta-feedback", "needs-check", ...(AREAS[path] ? [AREAS[path]] : [])];
  return { title: `Beta: ${text.split("\n")[0].slice(0, 70)}`, body, labels, path };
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
 * A function that files a report's issue and returns its URL ("" when it made none, or GitHub failed: the report is
 * stored either way, and Make issue still works for it). Each request gives up after `timeoutMs`: the tester waits
 * for it. Null without a token (a local run, or before the secret exists).
 */
export function createIssueFiler({ token, repo, parents = new Map(), fetchImpl = fetch, timeoutMs = 5000, log = () => {} }) {
  if (!token || !repo) return null;
  const call = async (path, body) => {
    const res = await fetchImpl(`${API}/repos/${repo}${path}`, {
      method: "POST",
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
  return async function fileIssue(report) {
    const issue = issueFor(report);
    if (!issue) return "";
    let made;
    try {
      made = await call("/issues", { title: issue.title, body: issue.body, labels: issue.labels });
    } catch (e) {
      log("WARNING", `beta feedback issue failed: ${e.message}`, { event: "beta-feedback-issue-failed", id: report.id, error: e.message });
      return "";
    }
    const parent = parents.get(issue.path);
    if (parent) {
      // the issue stands without its parent: a failure here only leaves it unattached
      await call(`/issues/${parent}/sub_issues`, { sub_issue_id: made.id }).catch((e) =>
        log("WARNING", `beta feedback sub-issue failed: ${e.message}`, { event: "beta-feedback-issue-failed", id: report.id, parent, error: e.message })
      );
    }
    log("NOTICE", `beta feedback issue #${made.number}`, { event: "beta-feedback-issue", id: report.id, issue: made.number, parent: parent ?? null });
    return String(made.html_url || "");
  };
}

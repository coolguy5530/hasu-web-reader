// node services/beta/feedbackIssue.test.mjs: the GitHub issue a beta feedback report becomes (feedbackIssue.mjs)
import assert from "node:assert/strict";
import { createIssueFiler, inert, issueFor, parseParents, scrubError, scrubUrl } from "./feedbackIssue.mjs";

// secrets out of URLs: invite tokens and signed links' queries; a viewer's own state kept
assert.equal(scrubUrl("https://beta.example/characters.html?c=301b1&invite=abc123&m=00_20440"), "https://beta.example/characters.html?c=301b1&m=00_20440");
assert.equal(scrubUrl("https://cdn.example/a.glb?URLPrefix=aHR0&Expires=1&KeyName=k&Signature=s"), "https://cdn.example/a.glb");
assert.equal(scrubUrl("not a url"), "");
assert.equal(
  scrubError("Failed to fetch https://storage.googleapis.com/b/x.glb?X-Goog-Signature=abc&X-Goog-Credential=y (index.js:3)"),
  "Failed to fetch https://storage.googleapis.com/b/x.glb?… (index.js:3)"
);
assert.equal(scrubError("bad token=abc123 in Signature=zz"), "bad token=… in Signature=…");

// the issue: no tester name, no picture, the page's area label
const report = {
  id: "20261223T010203Z-0a1b2c3d",
  text: "The skirt pokes through\nwhen she sits",
  screenshot: true,
  tester: "Hana",
  context: {
    url: "https://beta.example/characters.html?c=301b1&invite=secret",
    ua: "Safari",
    viewport: { w: 390, h: 844, dpr: 3 },
    net: "4g",
    build: "abc1234",
    errors: ["GET https://cdn.example/x.glb?Signature=s 403"],
  },
};
const issue = issueFor(report);
assert.equal(issue.title, "Beta: The skirt pokes through");
assert.deepEqual(issue.labels, ["beta-feedback", "needs-check", "character-viewer"]);
assert.equal(issue.path, "/characters.html");
assert.ok(!issue.body.includes("Hana"));
assert.ok(!issue.body.includes("secret"));
assert.ok(!issue.body.includes("Signature=s"));
assert.ok(issue.body.includes("**Page:** https://beta.example/characters.html?c=301b1"));
assert.ok(issue.body.includes("20261223T010203Z-0a1b2c3d"));
assert.deepEqual(issueFor({ ...report, context: { url: "https://beta.example/live.html?live=x" } }).labels, ["beta-feedback", "needs-check", "live"]);
assert.deepEqual(issueFor({ ...report, context: { url: "https://beta.example/?tab=story" } }).labels, ["beta-feedback", "needs-check"]);
assert.equal(issueFor({ ...report, text: "   " }), null); // a picture alone isn't filed
// nobody mentioned, no issue linked: the tester's words, the screen's ratio, an error that tries to leave its fence
assert.equal(inert("like @hana said, #464 again; a@b 5 # x"), "like @\u200bhana said, #\u200b464 again; a@\u200bb 5 # x");
const loud = issueFor({ ...report, text: "@someone see #464", context: { ...report.context, errors: ["````\n@user [x](http://evil)"] } });
assert.ok(!/@[\w-]/.test(loud.body) && !/#\d/.test(loud.body) && !/@\w/.test(loud.title));
assert.ok(loud.body.includes("dpr 3") && !loud.body.includes("@3x"));
assert.ok(!/`{4,}\n@/.test(loud.body.split("**Recent errors:**")[1].split("\n").slice(2, -3).join("\n")));
// a long report gives way in its text: the fence closes and the report's id stays
const long = issueFor({ ...report, text: "x".repeat(4000), context: { ...report.context, errors: Array(8).fill("e".repeat(500)) } });
assert.ok(long.body.length <= 6000);
assert.ok(long.body.endsWith("on the admin site's Feedback tab)."));
assert.equal(long.body.split("````").length, 3);

assert.deepEqual([...parseParents("/characters.html=464, /live.html=12,junk")], [["/characters.html", 464], ["/live.html", 12]]);
assert.equal(createIssueFiler({ token: "", repo: "o/r" }), null);

// filing: the issue, then the sub-issue under its page's parent
const calls = [];
const ok = (json) => ({ ok: true, status: 201, json: async () => json });
const logs = [];
let filer = createIssueFiler({
  token: "t",
  repo: "o/r",
  parents: parseParents("/characters.html=464"),
  log: (...a) => logs.push(a),
  fetchImpl: async (url, init) => {
    calls.push([url, JSON.parse(init.body), init.headers.Authorization]);
    return url.endsWith("/issues") ? ok({ id: 9001, number: 470, html_url: "https://github.com/o/r/issues/470" }) : ok({});
  },
});
let filed = await filer.file(report);
await filed.attached;
assert.equal(filed.url, "https://github.com/o/r/issues/470");
assert.equal(calls[0][0], "https://api.github.com/repos/o/r/issues");
assert.deepEqual(calls[0][1].labels, ["beta-feedback", "needs-check", "character-viewer"]);
assert.equal(calls[0][2], "Bearer t");
assert.deepEqual([calls[1][0], calls[1][1]], ["https://api.github.com/repos/o/r/issues/464/sub_issues", { sub_issue_id: 9001 }]);
assert.equal(logs.find((l) => l[2].event === "beta-feedback-issue")[2].issue, 470);
// a report that couldn't be stored: its issue is closed
await filer.withdraw("https://github.com/o/r/issues/470");
assert.deepEqual([calls.at(-1)[0], calls.at(-1)[1]], ["https://api.github.com/repos/o/r/issues/470", { state: "closed", state_reason: "not_planned" }]);

// GitHub down: no URL, nothing thrown (the report is stored without one); a failed sub-issue keeps the issue
filer = createIssueFiler({ token: "t", repo: "o/r", log: (...a) => logs.push(a), fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) }) });
assert.equal((await filer.file(report)).url, "");
assert.equal(logs.at(-1)[2].event, "beta-feedback-issue-failed");
filer = createIssueFiler({
  token: "t",
  repo: "o/r",
  parents: parseParents("/characters.html=464"),
  log: (...a) => logs.push(a),
  fetchImpl: async (url) => (url.endsWith("/issues") ? ok({ id: 1, number: 471, html_url: "https://github.com/o/r/issues/471" }) : { ok: false, status: 422, json: async () => ({}) }),
});
filed = await filer.file(report);
await filed.attached;
assert.equal(filed.url, "https://github.com/o/r/issues/471");
filer = createIssueFiler({ token: "t", repo: "o/r", fetchImpl: async () => Promise.reject(new Error("network")) });
assert.equal((await filer.file(report)).url, "");

console.log("feedbackIssue: ok");
